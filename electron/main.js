const { app, BrowserWindow, ipcMain, dialog, Menu, shell, clipboard, Notification } = require('electron');
const { startUpdateChecker, runUpdateCheck } = require('./updateChecker');
const { readOnlyCommandProblem } = require('./readOnlyCommand');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { execSync, spawn, execFile } = require('child_process');

// Fix PATH on macOS and Windows when launched as a GUI app (so it can find cloudflared, docker, etc.)
if (process.platform === 'darwin') {
  const defaultPaths = ['/opt/homebrew/bin', '/usr/local/bin'];
  const currentPaths = (process.env.PATH || '').split(path.delimiter);
  const updatedPaths = [...currentPaths];
  for (const p of defaultPaths) {
    if (!currentPaths.includes(p) && fs.existsSync(p)) {
      updatedPaths.unshift(p);
    }
  }
  process.env.PATH = updatedPaths.join(path.delimiter);
} else if (process.platform === 'win32') {
  const defaultPaths = [
    'C:\\Program Files (x86)\\cloudflared',
    'C:\\Program Files\\cloudflared',
    path.join(process.env.USERPROFILE || '', 'AppData\\Local\\Microsoft\\WinGet\\Links'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\WinGet\\Links'),
  ];
  const currentPaths = (process.env.PATH || '').split(path.delimiter);
  const updatedPaths = [...currentPaths];
  for (const p of defaultPaths) {
    if (!currentPaths.includes(p) && fs.existsSync(p)) {
      updatedPaths.unshift(p);
    }
  }
  process.env.PATH = updatedPaths.join(path.delimiter);
}

/**
 * Logs + app state live under Electron userData (Linux: usually ~/.config/server-operator).
 * That path is outside the .deb payload (/opt/Serop/…). Reinstalling or upgrading
 * the package only replaces files under /opt and the /usr/bin wrapper; it does not remove
 * userData, so saved servers, proxy settings, and dummy-root files persist.
 */
function getLogPath() {
  try {
    const dir = app.getPath('userData');
    return path.join(dir, 'server-operator.log');
  } catch (_) {
    return path.join(process.cwd(), 'server-operator.log');
  }
}

// Keep secrets out of the log file. Keys that hold secrets are replaced outright,
// keys that hold command output or SQL are cut short, and secret-looking text is scrubbed.
const SECRET_KEY_RE = /pass(word|wd)?|pwd|secret|token|api_?key|private_?key|authorization|credential/i;
const LONG_TEXT_KEYS = new Set(['stdout', 'stderr', 'data', 'lastStatement', 'sql', 'query', 'command', 'cmd']);
const LOG_TEXT_LIMIT = 200;

function scrubText(text) {
  return String(text)
    .replace(/(:\/\/[^\s:@\/]+):[^\s@\/]+@/g, '$1:[redacted]@')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]+/gi, '$1 [redacted]')
    .replace(/(\b[A-Za-z_]*(?:pass(?:word|wd)?|pwd|secret|token|api_?key)[A-Za-z_]*\b\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1[redacted]')
    .replace(/(\s-p)(?=\S)\S+/g, '$1[redacted]')
    .replace(/(--password[= ])\S+/gi, '$1[redacted]');
}

function logReplacer(key, value) {
  if (key && SECRET_KEY_RE.test(key) && value != null && typeof value !== 'boolean') return '[redacted]';
  if (typeof value === 'string') {
    const clean = scrubText(value);
    if (LONG_TEXT_KEYS.has(key) && clean.length > LOG_TEXT_LIMIT) {
      return clean.slice(0, LOG_TEXT_LIMIT) + `... [${clean.length - LOG_TEXT_LIMIT} more chars cut]`;
    }
    return clean;
  }
  return value;
}

function log(message, detail) {
  const ts = new Date().toISOString();
  const safeMessage = scrubText(message);
  const line = detail != null ? `${ts} ${safeMessage} ${JSON.stringify(detail, logReplacer)}` : `${ts} ${safeMessage}`;
  console.error('[server-operator]', line);
  try {
    fs.appendFileSync(getLogPath(), line + '\n');
  } catch (e) {
    console.error('[server-operator] log write failed', e);
  }
}

// Log crashes so .deb installs can be debugged (e.g. ~/.config/server-operator/server-operator.log)
function setupCrashLogging() {
  const crashLog = (label, err) => {
    try {
      const p = getLogPath();
      const line = `${new Date().toISOString()} ${label} ${scrubText(err && (err.stack || err.message || err))}\n`;
      fs.appendFileSync(p, line);
    } catch (_) {}
    console.error('[server-operator]', label, scrubText(err && (err.stack || err.message || err)));
  };
  process.on('uncaughtException', (err) => {
    crashLog('uncaughtException', err);
  });
  process.on('unhandledRejection', (reason, promise) => {
    crashLog('unhandledRejection', { reason, promise: String(promise) });
  });
}
setupCrashLogging();

// ----- Initialize SQLite Database for Deployment History -----
let db;
try {
  const sqlite3 = require('sqlite3').verbose();
  const dbPath = path.join(app.getPath('userData'), 'alerts.db');
  db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
      log('SQLite connection error', { error: err.message });
    } else {
      log('SQLite database opened successfully', { path: dbPath });
    }
  });

  db.serialize(() => {
    db.run(`
      CREATE TABLE IF NOT EXISTS deployment_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        serverId TEXT NOT NULL,
        serverName TEXT NOT NULL,
        projectDir TEXT NOT NULL,
        branch TEXT NOT NULL,
        commitHash TEXT,
        triggeredCommand TEXT NOT NULL,
        status TEXT NOT NULL,
        output TEXT,
        timestamp TEXT NOT NULL
      )
    `, (err) => {
      if (err) {
        log('SQLite deployment_history table create error', { error: err.message });
      } else {
        log('SQLite deployment_history table initialized');
      }
    });

    db.run(`
      CREATE TABLE IF NOT EXISTS terminal_snippets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT,
        command TEXT NOT NULL,
        timestamp TEXT NOT NULL
      )
    `, (err) => {
      if (err) {
        log('SQLite terminal_snippets table create error', { error: err.message });
      } else {
        log('SQLite terminal_snippets table initialized');
        db.get('SELECT COUNT(*) as count FROM terminal_snippets', (err, row) => {
          if (!err && row && row.count === 0) {
            const defaultSnippets = [
              {
                title: 'Docker Logs',
                description: 'Tail the last 100 lines of logs for a compose service',
                command: 'docker compose logs -f --tail=100 {{service_name}}'
              },
              {
                title: 'Reload Nginx Service',
                description: 'Safely test and reload Nginx configurations',
                command: 'sudo nginx -t && sudo systemctl reload nginx'
              },
              {
                title: 'Check Disk Space',
                description: 'Show mounted filesystems disk space usage',
                command: 'df -h'
              },
              {
                title: 'Process Check by Port',
                description: 'Find processes listening on a specific port',
                command: 'sudo netstat -tulpn | grep {{port}}'
              },
              {
                title: 'Memory Usage Info',
                description: 'Show system memory (RAM) usage in human-readable format',
                command: 'free -h'
              },
              {
                title: 'Docker System Prune',
                description: 'Remove all unused containers, networks, and images',
                command: 'docker system prune -a --volumes -f'
              }
            ];
            const stmt = db.prepare('INSERT INTO terminal_snippets (title, description, command, timestamp) VALUES (?, ?, ?, ?)');
            const ts = new Date().toISOString();
            defaultSnippets.forEach(s => {
              stmt.run(s.title, s.description, s.command, ts);
            });
            stmt.finalize();
            log('Seeded terminal snippets table with defaults');
          }
        });
      }
    });

    db.run(`
      CREATE TABLE IF NOT EXISTS scheduled_commands (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        serverId TEXT NOT NULL,
        serverName TEXT NOT NULL,
        command TEXT NOT NULL,
        runAt TEXT NOT NULL,
        marker TEXT NOT NULL,
        status TEXT NOT NULL,
        logPath TEXT,
        createdAt TEXT NOT NULL
      )
    `, (err) => {
      if (err) {
        log('SQLite scheduled_commands table create error', { error: err.message });
      } else {
        log('SQLite scheduled_commands table initialized');
      }
    });
  });
} catch (e) {
  log('SQLite module load error', { error: String(e) });
}

// Allow running on Linux without SUID chrome-sandbox (e.g. when not installed as root)
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('no-sandbox');
  // Avoid GPU crashes on some Linux setups (e.g. headless, VMs, older drivers)
  app.commandLine.appendSwitch('disable-gpu-compositing');
}

const isDev = process.env.ELECTRON_DEV === '1';

const { createHostVerifier, registerHostKeyHandlers } = require('./hostKeys');
const secrets = require('./secrets');
const { registerThemeHandlers } = require('./themes');

let mainWindow;
let launchLocalFolder = null;

function parseLaunchLocalFolder(argv) {
  const args = Array.isArray(argv) ? argv.slice(1) : [];
  for (const arg of args) {
    if (!arg || String(arg).startsWith('-')) continue;
    const candidate = path.resolve(String(arg));
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch (_) {}
  }
  return null;
}

launchLocalFolder = parseLaunchLocalFolder(process.argv);

async function promptLocalFolderAndNotify() {
  try {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    const picked = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: 'Open local workspace folder',
    });
    if (picked.canceled || !picked.filePaths?.[0]) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('open-local-folder', { folderPath: picked.filePaths[0] });
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  } catch (e) {
    log('open-local-folder failed', { error: errMsg(e) });
  }
}

// Use a Chrome-like user agent so Web Speech API (voice input) has a better chance to reach Google's service.
// In many Electron setups speech still fails; then use the app in Chrome (e.g. http://localhost:5173) for voice.
const CHROME_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function getAppIconPath() {
  if (process.platform !== 'linux' && process.platform !== 'win32') return null;
  const candidates = [
    path.join(process.cwd(), 'build/icons/256x256.png'),
    path.join(app.getAppPath(), 'build/icons/256x256.png'),
    path.join(__dirname, '../build/icons/256x256.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function installApplicationMenu() {
  // The renderer already renders its own File/Edit/View/Help menus inside the
  // app window (src/components/TitleBar.tsx). On macOS remove the native
  // application menu entirely so those options don't also appear in the system
  // menu bar at the top of the screen. Keyboard shortcuts are handled by the
  // renderer instead (see TitleBar keydown handler).
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : [
          {
            label: 'File',
            submenu: [
              {
                label: 'Open Local Folder…',
                accelerator: 'CmdOrCtrl+O',
                click: () => promptLocalFolderAndNotify(),
              },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac ? [{ role: 'pasteAndMatchStyle' }] : []),
        { role: 'delete' },
        { type: 'separator' },
        { role: 'selectAll' },
      ],
    },
    ...(isMac
      ? [{ role: 'windowMenu' }]
      : [
          {
            label: 'View',
            submenu: [{ role: 'togglefullscreen' }],
          },
          {
            label: 'Window',
            submenu: [{ role: 'minimize' }, { role: 'close' }],
          },
        ]),
    {
      label: 'Help',
      submenu: [
        {
          label: 'Check for Updates…',
          click: () => runUpdateCheck(() => mainWindow, true),
        },
        { type: 'separator' },
        {
          label: 'View on GitHub',
          click: () => shell.openExternal('https://github.com/everest1508/server-operator'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * Registers a global right-click context menu listener for all webContents/windows created.
 * Provides standard OS edit actions (Cut, Copy, Paste, Select All, Undo, Redo),
 * link actions (Open Link, Copy Link), and Developer Inspect Element.
 */
function setupGlobalContextMenu() {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('context-menu', (_event, params) => {
      const { editFlags, isEditable, selectionText, linkURL, x, y } = params;
      const menuTemplate = [];

      if (isEditable) {
        menuTemplate.push(
          { role: 'undo', enabled: editFlags.canUndo },
          { role: 'redo', enabled: editFlags.canRedo },
          { type: 'separator' },
          { role: 'cut', enabled: editFlags.canCut },
          { role: 'copy', enabled: editFlags.canCopy },
          { role: 'paste', enabled: editFlags.canPaste },
          { role: 'selectAll', enabled: editFlags.canSelectAll }
        );
      } else {
        const hasSelection = Boolean(selectionText && selectionText.trim().length > 0);
        if (hasSelection || editFlags.canCopy) {
          menuTemplate.push({ role: 'copy', enabled: editFlags.canCopy || hasSelection });
        }
        menuTemplate.push({ role: 'selectAll', enabled: editFlags.canSelectAll });
      }

      if (linkURL && linkURL.trim().length > 0) {
        if (menuTemplate.length > 0) menuTemplate.push({ type: 'separator' });
        menuTemplate.push(
          {
            label: 'Open Link in Browser',
            click: () => {
              shell.openExternal(linkURL);
            },
          },
          {
            label: 'Copy Link Address',
            click: () => {
              clipboard.writeText(linkURL);
            },
          }
        );
      }

      if (menuTemplate.length > 0) menuTemplate.push({ type: 'separator' });
      menuTemplate.push({
        label: 'Inspect Element',
        click: () => {
          contents.inspectElement(x, y);
        },
      });

      const menu = Menu.buildFromTemplate(menuTemplate);
      const targetWindow = BrowserWindow.fromWebContents(contents);
      if (targetWindow) {
        menu.popup({ window: targetWindow });
      } else {
        menu.popup();
      }
    });
  });
}

ipcMain.handle('app:get-launch-context', async () => ({
  localFolder: launchLocalFolder,
}));

function createWindow() {
  const appIconPath = getAppIconPath();
  const isMac = process.platform === 'darwin';
  const windowOpts = {
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    transparent: true,
    frame: isMac,
    titleBarStyle: isMac ? 'hidden' : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
    icon: appIconPath || undefined,
    show: false,
  };
  mainWindow = new BrowserWindow(windowOpts);

  if (!isMac) {
    mainWindow.setMenuBarVisibility(false);
  }

  // Set Chrome user agent before load to improve chance of Web Speech API (mic) working
  mainWindow.webContents.setUserAgent(CHROME_UA);

  if (isDev) {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL || `http://localhost:${process.env.PORT || 5173}`;
    mainWindow.loadURL(devServerUrl);
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}

registerHostKeyHandlers();
secrets.registerSecretHandlers();
registerThemeHandlers(log);

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.server-operator.app'); // matches build.appId; needed for Windows notifications
  log('started', { logFile: getLogPath() });

  // Set macOS Dock icon (works in both dev and packaged)
  if (process.platform === 'darwin' && app.dock) {
    const iconCandidates = [
      path.join(process.cwd(), 'build/icons/512x512.png'),
      path.join(process.cwd(), 'build/icons/256x256.png'),
      path.join(app.getAppPath(), 'build/icons/512x512.png'),
      path.join(__dirname, '../build/icons/512x512.png'),
    ];
    for (const candidate of iconCandidates) {
      if (fs.existsSync(candidate)) {
        try { app.dock.setIcon(candidate); } catch (_) {}
        break;
      }
    }
  }

  installApplicationMenu();
  setupGlobalContextMenu();
  createWindow();
  registerShellHandlers();
  startUpdateChecker(() => mainWindow);
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

// Use Tor/SOCKS proxy when proxy is enabled globally. Per-server "Use proxy" can opt out (false = direct).
// When enabled, missing host/port are defaulted to 127.0.0.1:9050 in the Socks client.
function useProxy(connection, proxy) {
  if (!proxy || !proxy.enabled) return false;
  if (connection.useProxy === false) return false;
  return true;
}

function isLocalConnection(connection) {
  return connection && connection.connectionType === 'local';
}

// ----- Dummy (local) server: use local dummy-root folder, no SSH -----
function isDummy(connection) {
  return connection && (connection.id === 'dummy' || (connection.host && String(connection.host).trim() === 'dummy'));
}

function isLocalWorkspace(connection) {
  return isDummy(connection) || isLocalConnection(connection);
}

function getDummyRoot() {
  const base = isDev ? process.cwd() : app.getPath('userData');
  return path.join(base, 'dummy-root');
}

function getLocalWorkspaceRoot(connection) {
  if (isLocalConnection(connection)) {
    return path.resolve(String(connection.projectPath || connection.cwd || '.'));
  }
  return getDummyRoot();
}

function resolveDummyPath(connection, fileOrDirPath) {
  const base = getLocalWorkspaceRoot(connection);
  const realBase = path.resolve(base);
  const rawPath = (fileOrDirPath || '.').trim();
  
  if (!rawPath || rawPath === '.') return realBase;
  
  // If input is already absolute and inside realBase
  if (path.isAbsolute(rawPath)) {
    const norm = path.resolve(rawPath);
    if (norm.toLowerCase().startsWith(realBase.toLowerCase())) {
      return norm;
    }
  }

  // Strip leading dot-slashes or slashes
  const cleanPath = rawPath.replace(/^[.\/\\]+/, '');
  const resolved = path.resolve(realBase, cleanPath);
  
  // Prevent directory traversal escape
  if (resolved.toLowerCase().startsWith(realBase.toLowerCase())) {
    return resolved;
  }
  return realBase;
}

function ensureDummyRoot() {
  const root = getDummyRoot();
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
    log('dummy-root created', { root });
  }
}

function ensureLocalWorkspace(connection) {
  if (isDummy(connection)) ensureDummyRoot();
  const root = getLocalWorkspaceRoot(connection);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Local folder not found: ${root}`);
  }
  return root;
}

ipcMain.handle('server:pick-local-folder', async () => {
  try {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    const picked = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: 'Choose local workspace folder',
    });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: true, canceled: true };
    return { ok: true, folderPath: picked.filePaths[0] };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

function formatLsLine(name, stat) {
  const isDir = stat.isDirectory();
  const mode = isDir ? 'drwxr-xr-x' : '-rw-r--r--';
  const size = stat.size || 0;
  const mtime = stat.mtime;
  const month = mtime ? mtime.toLocaleString('en-US', { month: 'short' }) : 'Jan';
  const day = mtime ? mtime.getDate() : 1;
  const time = mtime ? mtime.toTimeString().slice(0, 5) : '00:00';
  return `${mode} 1 user group ${String(size).padStart(8)} ${month} ${day} ${time} ${name}`;
}

function listDirDummy(connection, dirPath) {
  ensureDummyRoot();
  const resolved = resolveDummyPath(connection, dirPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return { ok: false, error: 'No such file or directory' };
  }
  const names = fs.readdirSync(resolved);
  const lines = names
    .filter((n) => n !== '.' && n !== '..')
    .map((name) => {
      const full = path.join(resolved, name);
      const stat = fs.statSync(full);
      return formatLsLine(name, stat);
    })
    .sort((a, b) => a.localeCompare(b));
  return { ok: true, stdout: lines.join('\n'), stderr: '' };
}

function errMsg(e) {
  if (e && typeof e === 'object') {
    const msg = 'message' in e ? String(e.message || '').trim() : '';
    if (msg) return msg;
    // Some socket/SSH errors carry no .message at all (just a .code/.level/.syscall) —
    // fall back to those instead of surfacing a blank string to the user.
    const code = e.code || e.level || e.syscall;
    if (code) return `Connection failed (${code})`;
    return 'Connection failed (no further details available)';
  }
  return String(e != null ? e : 'Unknown error');
}

// Resolve key path: relative paths try app path first, then cwd (so "creds" works with npm run electron:dev)
function resolveKeyPath(relativeOrAbsolutePath) {
  const p = String(relativeOrAbsolutePath).trim();
  if (!p) return p;
  if (path.isAbsolute(p)) return p;
  const fromApp = path.join(app.getAppPath(), p);
  if (fs.existsSync(fromApp)) return fromApp;
  const fromCwd = path.join(process.cwd(), p);
  if (fs.existsSync(fromCwd)) return fromCwd;
  return fromApp; // prefer app path for error message
}

function connectSSH(connection, proxy) {
  return new Promise((resolve, reject) => {
    if (!connection || typeof connection !== 'object') {
      reject(new Error('No connection config'));
      return;
    }
    const host = connection.host && String(connection.host).trim();
    if (!host) {
      reject(new Error('Server host is required'));
      return;
    }
    const username = connection.username && String(connection.username).trim();
    if (!username) {
      reject(new Error('SSH username is required'));
      return;
    }
    const { Client } = require('ssh2');
    const conn = new Client();

    // ── Cloudflare Tunnel SSH ──────────────────────────────────────────────
    if (connection.connectionType === 'cloudflare') {
      const { spawn } = require('child_process');
      // cloudflared access ssh --hostname <host> acts exactly like ProxyCommand
      log('Cloudflare Tunnel connect', { host });
      const cf = spawn('cloudflared', ['access', 'ssh', '--hostname', host], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      cf.on('error', (e) => {
        const msg = errMsg(e);
        log('cloudflared spawn error', { host, error: msg });
        const hint = /ENOENT/.test(msg)
          ? process.platform === 'win32'
            ? ' Make sure cloudflared is installed and in PATH (e.g. winget install Cloudflare.cloudflared).'
            : process.platform === 'darwin'
              ? ' Make sure cloudflared is installed and in PATH (brew install cloudflare/cloudflare/cloudflared).'
              : ' Make sure cloudflared is installed and in PATH.'
          : '';
        reject(new Error('cloudflared: ' + msg + hint));
      });
      cf.stderr.on('data', (data) => {
        log('cloudflared stderr', { host, data: String(data).trim() });
      });

      const config = {
        username,
        port: 22,
        readyTimeout: 30000,
        keepaliveInterval: 10000,
        keepaliveCountMax: 3,
        hostHash: 'sha256',
        hostVerifier: createHostVerifier(() => mainWindow, host, 22, log),
        // Use the cloudflared subprocess as the transport socket.
        sock: (() => {
          const duplex = new (require('stream').Transform)({
            transform(chunk, _enc, cb) { cb(null, chunk); },
          });
          duplex.pipe = (dest) => { cf.stdout.pipe(dest); return dest; };
          duplex.write = (chunk, enc, cb) => cf.stdin.write(chunk, enc, cb);
          duplex.end = (chunk, enc, cb) => cf.stdin.end(chunk, enc, cb);
          cf.stdout.on('data', (d) => duplex.push(d));
          cf.stdout.on('end', () => duplex.push(null));
          cf.on('close', (code) => {
            if (code !== 0 && code !== null) {
              duplex.destroy(new Error(`cloudflared exited with code ${code}`));
            }
          });
          return duplex;
        })(),
      };
      // SSH auth layer on top of the cloudflared tunnel: password takes priority, then SSH key.
      // With a key, `password` is the key's passphrase (if any), not a login password.
      const cfPassword = !connection.privateKeyPath && connection.password && connection.password.length > 0;
      if (cfPassword) {
        config.password = connection.password;
        config.tryKeyboard = true;
      } else if (connection.privateKeyPath) {
        try {
          const keyPath = resolveKeyPath(connection.privateKeyPath);
          if (fs.existsSync(keyPath)) config.privateKey = fs.readFileSync(keyPath, 'utf8');
          if (connection.password && !passphraseExpired(connection)) config.passphrase = connection.password;
        } catch (_) {}
      }
      conn.on('ready', () => {
        log('SSH (Cloudflare Tunnel) connected', { host });
        resolve(conn);
      }).on('error', (e) => {
        const msg = errMsg(e);
        log('SSH (Cloudflare Tunnel) error', { host, error: msg });
        try { cf.kill(); } catch (_) {}
        reject(new Error(msg));
      });
      if (cfPassword) {
        conn.on('keyboard-interactive', (_name, _inst, _lang, prompts, finish) => {
          finish([connection.password]);
        });
      }
      conn.connect(config);
      return;
    }


    // ── Standard SSH (password / EC2 key) ─────────────────────────────────
    const usePassword = !connection.privateKeyPath && (connection.connectionType === 'password' || connection.password) && typeof connection.password === 'string' && connection.password.length > 0;
    const viaProxy = useProxy(connection, proxy);
    const config = {
      username,
      port: 22,
      // Tor adds high latency; allow up to 2.5 min for handshake when via proxy
      readyTimeout: viaProxy ? 150000 : 20000,
      keepaliveInterval: 10000,
      keepaliveCountMax: 3,
      hostHash: 'sha256',
      hostVerifier: createHostVerifier(() => mainWindow, host, 22, log),
    };
    if (usePassword) {
      config.password = connection.password;
      config.tryKeyboard = true;
    } else if (connection.privateKeyPath) {
      try {
        const keyPath = resolveKeyPath(connection.privateKeyPath);
        log('SSH key path', { original: connection.privateKeyPath, resolved: keyPath });
        if (!fs.existsSync(keyPath)) {
          reject(new Error(`SSH key file not found: ${keyPath}`));
          return;
        }
        config.privateKey = fs.readFileSync(keyPath, 'utf8');
        if (passphraseExpired(connection)) {
          reject(new Error('Key passphrase expired (30 days). Edit the server and enter it again.'));
          return;
        }
        if (connection.password) config.passphrase = connection.password; // key passphrase
      } catch (e) {
        reject(new Error('Invalid key path: ' + errMsg(e)));
        return;
      }
    } else {
      reject(new Error('No password or SSH key path configured for this server'));
      return;
    }
    conn.on('ready', () => {
      log('SSH connected', { host: connection.host, viaProxy });
      resolve(conn);
    }).on('error', (e) => {
      const msg = errMsg(e);
      log('SSH error', { host: connection.host, viaProxy, error: msg });
      reject(new Error(msg));
    });
    if (usePassword) {
      conn.on('keyboard-interactive', (_name, _inst, _lang, prompts, finish) => {
        finish([connection.password]);
      });
    }
    log('SSH connect attempt', { host: connection.host, viaProxy, proxy: viaProxy ? { host: proxy.host, port: proxy.port } : null });
    if (viaProxy) {
      const { SocksClient } = require('socks');
      const proxyHost = String(proxy.host || '').trim() || '127.0.0.1';
      const proxyPort = Number(proxy.port) || 9050;
      SocksClient.createConnection({
        proxy: { host: proxyHost, port: proxyPort, type: 5 },
        command: 'connect',
        destination: { host, port: 22 },
        timeout: 90000, // Tor can be very slow to establish the tunnel
      }).then(({ socket }) => {
        log('SOCKS tunnel established', { host });
        conn.connect({ ...config, sock: socket });
      }).catch((e) => {
        const msg = errMsg(e);
        log('SOCKS proxy error', { host, proxy: { host: proxy.host, port: proxy.port }, error: msg });
        let hint = '';
        if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND/.test(msg)) {
          hint = ' Is the proxy (e.g. Tor) running on ' + (proxy.host || '127.0.0.1') + ':' + (proxy.port ?? 9050) + '?';
        } else if (/rejected|Failure/i.test(msg)) {
          hint = ' Check that Tor (or your SOCKS5 proxy) is running. System Tor uses port 9050; Tor Browser uses 9150. If the server is a clearnet IP, try connecting without proxy.';
        }
        reject(new Error('Proxy: ' + msg + hint));
      });
    } else {
      conn.connect({ ...config, host });
    }
  });
}

// Reuse one SSH connection per server+proxy so folder clicks don't reconnect every time.
const SSH_POOL_IDLE_MS = 5 * 60 * 1000; // 5 min idle then close
const connectionPool = new Map(); // key -> { conn, lastUsed }
const connectionInFlight = new Map(); // key -> Promise<Client>

function poolKey(connection, proxy) {
  if (!connection || !connection.id) return null;
  const p = proxy && proxy.enabled ? `${String(proxy.host || '').trim() || '127.0.0.1'}:${Number(proxy.port) || 9050}` : 'direct';
  return `ssh:${connection.id}:${p}`;
}

async function getOrCreateConnection(connection, proxy) {
  const key = poolKey(connection, proxy);
  if (!key) return connectSSH(connection, proxy);

  const entry = connectionPool.get(key);
  if (entry && entry.conn) {
    if (Date.now() - entry.lastUsed > SSH_POOL_IDLE_MS) {
      try { entry.conn.end(); } catch (_) {}
      connectionPool.delete(key);
      connectionQueues.delete(key);
    } else {
      entry.lastUsed = Date.now();
      return entry.conn;
    }
  }

  let promise = connectionInFlight.get(key);
  if (promise) return promise;

  promise = connectSSH(connection, proxy).then((conn) => {
    connectionInFlight.delete(key);
    conn.on('close', () => {
      connectionPool.delete(key);
      connectionQueues.delete(key);
    });
    conn.on('error', () => {
      connectionPool.delete(key);
      connectionQueues.delete(key);
    });
    connectionPool.set(key, { conn, lastUsed: Date.now() });
    return conn;
  });
  connectionInFlight.set(key, promise);
  return promise;
}

// Queue of execution promises per connection key to enforce sequential command runs
const connectionQueues = new Map(); // key -> Promise

function findPoolKey(conn) {
  for (const [key, entry] of connectionPool.entries()) {
    if (entry.conn === conn) return key;
  }
  return null;
}

function execCommandRaw(conn, command, cwd) {
  return new Promise((resolve, reject) => {
    const fullCmd = cwd ? `cd "${String(cwd).replace(/"/g, '\\"')}" && ${command}` : command;
    conn.exec(fullCmd, (err, stream) => {
      if (err) {
        reject(err);
        return;
      }
      let stdout = '';
      let stderr = '';
      stream.on('data', (data) => { stdout += data.toString(); });
      stream.stderr.on('data', (data) => { stderr += data.toString(); });
      stream.on('close', (code) => {
        resolve({ stdout, stderr, code: code ?? null });
      });
    });
  });
}

function execCommand(conn, command, cwd) {
  const key = findPoolKey(conn);
  if (!key) {
    return execCommandRaw(conn, command, cwd);
  }

  // Get current queue chain or start with resolved Promise
  let currentQueue = connectionQueues.get(key) || Promise.resolve();

  // Chain the next command execution sequentially
  const nextQueue = currentQueue.then(() => {
    return execCommandRaw(conn, command, cwd);
  }).catch((err) => {
    // Propagate the rejection but do not block the queue
    return Promise.reject(err);
  });

  // Keep the queue state healthy without unhandled promise rejections on map reference
  connectionQueues.set(key, nextQueue.catch(() => {}));

  return nextQueue;
}

const DOCKER_PREFIX_CACHE_TTL_MS = 60 * 1000;
const dockerPrefixCache = new Map(); // key -> { prefix, checkedAt }

function dockerPrefixCacheKey(connection, proxy) {
  const key = poolKey(connection, proxy);
  if (key) return key;
  const host = connection && connection.host ? String(connection.host).trim() : '';
  const user = connection && connection.username ? String(connection.username).trim() : '';
  return `ssh:${host}:${user}:docker-prefix`;
}

function commandMentionsDocker(command) {
  return /\bdocker\b/.test(String(command || ''));
}

function dockerPermissionDenied(output) {
  const text = String(output || '').toLowerCase();
  return (
    text.includes('permission denied while trying to connect to the docker daemon socket') ||
    (text.includes('got permission denied') && text.includes('docker')) ||
    (text.includes('/var/run/docker.sock') && text.includes('permission denied'))
  );
}

function sudoNeedsPassword(output) {
  const text = String(output || '').toLowerCase();
  return (
    text.includes('a password is required') ||
    text.includes('sudo: no tty present') ||
    text.includes('sudo: a terminal is required') ||
    text.includes('sudo: a password is required')
  );
}

function withDockerPrefix(command, prefix) {
  const cmd = String(command || '');
  if (!cmd || prefix === 'docker') return cmd;
  if (/\bsudo\s+(-n\s+)?docker\b/.test(cmd)) return cmd;
  return cmd.replace(/\bdocker\b/g, prefix);
}

async function resolveDockerPrefix(conn, connection, proxy, cwd, forceRefresh = false) {
  const key = dockerPrefixCacheKey(connection, proxy);
  const cached = dockerPrefixCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.checkedAt < DOCKER_PREFIX_CACHE_TTL_MS) {
    return { prefix: cached.prefix };
  }

  const direct = await execCommand(conn, 'docker info >/dev/null 2>&1', cwd);
  if (direct.code === 0) {
    dockerPrefixCache.set(key, { prefix: 'docker', checkedAt: Date.now() });
    return { prefix: 'docker' };
  }

  const directOut = `${direct.stderr || ''}\n${direct.stdout || ''}`;
  if (!dockerPermissionDenied(directOut)) {
    dockerPrefixCache.set(key, { prefix: 'docker', checkedAt: Date.now() });
    return { prefix: 'docker' };
  }

  const sudo = await execCommand(conn, 'sudo -n docker info >/dev/null 2>&1', cwd);
  if (sudo.code === 0) {
    dockerPrefixCache.set(key, { prefix: 'sudo -n docker', checkedAt: Date.now() });
    return { prefix: 'sudo -n docker' };
  }

  const sudoOut = `${sudo.stderr || ''}\n${sudo.stdout || ''}`;
  if (sudoNeedsPassword(sudoOut)) {
    return {
      prefix: 'docker',
      error:
        'Docker permission denied for this SSH user. Add the user to the docker group (`sudo usermod -aG docker $USER` then reconnect), or allow passwordless sudo for docker commands.',
    };
  }

  return { prefix: 'docker' };
}

async function execDockerAwareCommand(conn, command, cwd, connection, proxy) {
  const result = await execCommand(conn, command, cwd);
  if (result.code === 0 || !commandMentionsDocker(command)) return result;

  const combined = `${result.stderr || ''}\n${result.stdout || ''}`;
  if (!dockerPermissionDenied(combined)) return result;

  const resolved = await resolveDockerPrefix(conn, connection, proxy, cwd, true);
  if (resolved.error) {
    return { stdout: result.stdout || '', stderr: resolved.error, code: 1 };
  }
  if (resolved.prefix === 'docker') return result;

  const retried = await execCommand(conn, withDockerPrefix(command, resolved.prefix), cwd);
  if (retried.code === 0) return retried;
  const retriedOut = `${retried.stderr || ''}\n${retried.stdout || ''}`;
  if (sudoNeedsPassword(retriedOut)) {
    return {
      stdout: retried.stdout || '',
      stderr:
        'Docker command needs sudo password, but non-interactive SSH cannot prompt for it. Add the user to the docker group or configure passwordless sudo for docker.',
      code: 1,
    };
  }
  return retried;
}

const shells = new Map();

function sendShellOutput(shellId, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('shell-output', { shellId, data });
  }
}

function sendShellStatus(shellId, status) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('shell-status', { shellId, status });
  }
}

// Session-only colours for remote shells, sent with the init line (nothing on the server is changed):
// coloured ls/grep when the server has GNU tools, and a coloured prompt only when the current prompt has no colours
// of its own, so custom prompts (Ubuntu's colour prompt, oh-my-zsh, starship) are left alone.
const SHELL_COLOR_INIT = [
  "export COLORTERM=truecolor CLICOLOR=1",
  "{ alias ls >/dev/null 2>&1 || { ls --color=auto -d . >/dev/null 2>&1 && alias ls='ls --color=auto'; }; } 2>/dev/null",
  "{ alias grep >/dev/null 2>&1 || alias grep='grep --color=auto'; } 2>/dev/null",
  "if [ -n \"$BASH_VERSION\" ]; then case \"$PS1\" in *'\\['*|*'\\e['*|*'\\033'*) ;; *) PS1='\\[\\e[1;36m\\]\\u\\[\\e[0m\\]@\\[\\e[1;33m\\]\\h\\[\\e[0m\\] \\[\\e[1;34m\\]\\w\\[\\e[0m\\] \\[\\e[1;31m\\]\\$\\[\\e[0m\\] ';; esac; fi",
  "if [ -n \"$ZSH_VERSION\" ]; then case \"$PROMPT\" in *'%F'*|*'%{'*) ;; *) PROMPT='%B%F{cyan}%n%f%b@%B%F{yellow}%m%f%b %B%F{blue}%~%f%b %F{red}%#%f ';; esac; fi",
].join('; ');

// Prints an invisible marker at every prompt so the app knows a command has finished (see ProjectTerminal).
// Runs alongside the user's own prompt hooks and keeps $? intact for them.
const SHELL_IDLE_MARKER_INIT = [
  "_s(){ _r=$?; printf '\\033]777;i\\007'; return $_r; }",
  "if [ -n \"$ZSH_VERSION\" ]; then eval 'precmd_functions+=(_s)'; else PROMPT_COMMAND=\"_s${PROMPT_COMMAND:+;$PROMPT_COMMAND}\"; fi",
].join('; ');

function registerShellHandlers() {
  ipcMain.handle('server:open-shell', async (_, { connection, proxy, cols, rows }) => {
    try {
      if (isLocalWorkspace(connection)) {
        const cwd = ensureLocalWorkspace(connection);
        return await new Promise((resolve) => {
          const shellBin = process.platform === 'win32' ? 'cmd.exe' : (process.env.SHELL || '/bin/bash');
          const shellArgs = process.platform === 'win32' ? [] : ['-l'];
          // No PTY here, so ask tools to colour their output anyway.
          const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', CLICOLOR: '1', CLICOLOR_FORCE: '1', FORCE_COLOR: '1' };
          const proc = spawn(shellBin, shellArgs, { cwd, env });
          const shellId = 'shell-' + Date.now() + '-' + Math.random().toString(36).slice(2);
          shells.set(shellId, { local: true, proc });
          proc.stdout.on('data', (data) => sendShellOutput(shellId, data.toString()));
          proc.stderr.on('data', (data) => sendShellOutput(shellId, data.toString()));
          proc.on('close', () => {
            shells.delete(shellId);
            sendShellOutput(shellId, '\r\n[Shell closed]\r\n');
            sendShellStatus(shellId, 'closed');
          });
          proc.on('error', (err) => {
            shells.delete(shellId);
            sendShellOutput(shellId, `\r\n[Shell error] ${err.message}\r\n`);
            sendShellStatus(shellId, 'closed');
          });
          resolve({ ok: true, shellId });
        });
      }
      const conn = await connectSSH(connection, proxy);

      // Check docker permissions via a silent non-PTY exec BEFORE opening the PTY shell,
      // so nothing pollutes the terminal display.
      const dockerAlias = await new Promise((resolve) => {
        conn.exec('if ! docker info >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then echo __sudo__; fi', (err, s) => {
          if (err || !s) { resolve(''); return; }
          let out = '';
          s.stdout.on('data', (d) => { out += d.toString(); });
          s.on('close', () => resolve(out.includes('__sudo__') ? "alias docker='sudo -n docker'" : ''));
        });
      });

      return new Promise((resolve, reject) => {
        // Without a terminal type ssh2 asks for "vt100", so servers turn colours off. Also start at the real panel size.
        const ptyWindow = { term: 'xterm-256color', cols: Number(cols) > 0 ? Number(cols) : 80, rows: Number(rows) > 0 ? Number(rows) : 24 };
        conn.shell(ptyWindow, (err, stream) => {
          if (err) {
            conn.end();
            reject(err);
            return;
          }
          const shellId = 'shell-' + Date.now() + '-' + Math.random().toString(36).slice(2);
          shells.set(shellId, { conn, stream });
          stream.on('data', (data) => sendShellOutput(shellId, data.toString()));
          stream.on('close', () => {
            shells.delete(shellId);
            conn.end();
            sendShellOutput(shellId, '\r\n[Shell closed]\r\n');
            sendShellStatus(shellId, 'closed');
          });
          stream.on('error', () => {
            shells.delete(shellId);
            conn.end();
            sendShellOutput(shellId, '\r\n[Shell closed]\r\n');
            sendShellStatus(shellId, 'closed');
          });
          conn.on('close', () => {
            shells.delete(shellId);
            if (stream && !stream.writableEnded) stream.end();
            sendShellStatus(shellId, 'closed');
          });
          conn.on('error', () => {
            shells.delete(shellId);
            if (stream && !stream.writableEnded) stream.end();
            sendShellStatus(shellId, 'closed');
          });
          stream.stderr.on('data', (data) => sendShellOutput(shellId, data.toString()));
          const cwd = connection.cwd || connection.projectPath;
          // Build a single silent init line: cd + optional alias, then clear.
          // 'clear' is the only thing the PTY echoes, and it immediately wipes itself.
          const parts = [];
          if (cwd) parts.push('cd "' + String(cwd).replace(/"/g, '\\"') + '" 2>/dev/null || true');
          if (dockerAlias) parts.push(dockerAlias);
          parts.push(SHELL_COLOR_INIT);
          parts.push(SHELL_IDLE_MARKER_INIT);
          parts.push('clear');
          stream.write(parts.join('; ') + '\n');
          resolve({ ok: true, shellId });
        });
      });
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
  });
  // Keep the remote terminal size in step with the panel, so full-screen tools and long lines wrap correctly.
  ipcMain.handle('server:shell-resize', (_, { shellId, cols, rows }) => {
    const s = shells.get(shellId);
    if (!s || s.local || !s.stream || !(cols > 0) || !(rows > 0)) return;
    try { s.stream.setWindow(rows, cols, 0, 0); } catch (_) {}
  });
  ipcMain.handle('server:shell-write', (_, { shellId, data }) => {
    const s = shells.get(shellId);
    if (!s) return;
    if (s.local) {
      if (s.proc && !s.proc.killed) s.proc.stdin.write(data);
      return;
    }
    if (s.stream && !s.stream.writableEnded) s.stream.write(data);
  });
  ipcMain.handle('server:close-shell', (_, { shellId }) => {
    const s = shells.get(shellId);
    if (s) {
      if (s.local) {
        if (s.proc && !s.proc.killed) s.proc.kill();
        shells.delete(shellId);
        return;
      }
      if (s.stream && !s.stream.writableEnded) s.stream.end();
      s.conn.end();
      shells.delete(shellId);
    }
  });
  log('shell handlers registered', { openShell: true });
}

ipcMain.handle('server:test-connection', async (_, { connection, proxy }) => {
  if (!connection) return { ok: false, error: 'No server config' };
  if (isLocalConnection(connection)) {
    try {
      ensureLocalWorkspace(connection);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
  }
  if (isDummy(connection)) {
    ensureDummyRoot();
    return { ok: true };
  }
  log('test-connection', { name: connection.name, host: connection.host, proxyEnabled: !!proxy?.enabled });
  const useProxy = proxy && proxy.enabled && proxy.host && proxy.port;
  const timeoutMs = useProxy ? 120000 : 25000; // 2 min via proxy, 25s direct
  let conn;
  try {
    conn = await Promise.race([
      connectSSH(connection, proxy),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Connection timed out. ' + (useProxy ? 'If using Tor, ensure it is running and the host is reachable.' : 'Check host and network.'))), timeoutMs)),
    ]);
    const result = await execCommand(conn, 'echo connected', connection.cwd || connection.projectPath || undefined);
    const ok = result.code === 0;
    if (!ok) {
      try { conn.end(); } catch (_) {}
      log('test-connection failed (echo)', { host: connection.host, stderr: result.stderr, stdout: result.stdout });
      return { ok, error: result.stderr || result.stdout || 'Connection failed' };
    }
    // Reuse this connection for listDir, readFile, deploy, etc. (put in pool instead of closing)
    const key = poolKey(connection, proxy);
    if (key) {
      conn.on('close', () => {
        connectionPool.delete(key);
        connectionQueues.delete(key);
      });
      conn.on('error', () => {
        connectionPool.delete(key);
        connectionQueues.delete(key);
      });
      connectionPool.set(key, { conn, lastUsed: Date.now() });
    } else {
      try { conn.end(); } catch (_) {}
    }
    return { ok: true };
  } catch (e) {
    const err = errMsg(e);
    log('test-connection error', { host: connection.host, error: err });
    return { ok: false, error: err };
  }
});

const passphraseExpired = (c) => !!c.password && !(Date.now() - (c.passphraseSavedAt || 0) < 30 * 864e5);

ipcMain.handle('server:run-command', async (_, { host, username, privateKeyPath, command, cwd, connection, proxy }) => {
  try {
    if (connection && isLocalWorkspace(connection)) {
      const root = ensureLocalWorkspace(connection);
      // Return '.' for pwd so the frontend never gets the full path and never sends it as a prefix
      const trimmedCmd = (command || '').trim();
      if (trimmedCmd === 'pwd' || trimmedCmd === 'pwd;') return { ok: true, stdout: root, stderr: '', code: 0 };
      const workDir = cwd && String(cwd).trim() && String(cwd).trim() !== '.' ? resolveDummyPath(connection, cwd) : root;
      return execLocalCommand(command, workDir);
    }
    if (connection) {
      const conn = await getOrCreateConnection(connection, proxy ?? null);
      const result = await execDockerAwareCommand(conn, command, cwd || connection.cwd, connection, proxy ?? null);
      return { ok: true, stdout: result.stdout, stderr: result.stderr, code: result.code };
    }
    const conn = await connectSSH(
      { host, username, privateKeyPath, connectionType: 'ec2' },
      undefined
    );
    try {
      const result = await execDockerAwareCommand(conn, command, cwd, { host, username, id: `${username}@${host}` }, undefined);
      return { ok: true, stdout: result.stdout, stderr: result.stderr, code: result.code };
    } finally {
      conn.end();
    }
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:get-docker-ps', async (_, { connection, proxy }) => {
  try {
    if (isLocalWorkspace(connection)) {
      const cwd = ensureLocalWorkspace(connection);
      const result = execLocalCommand('docker ps -a --format "{{json .}}"', cwd);
      if (!result.ok) return { ok: false, error: result.stderr || result.stdout || 'Failed to fetch containers' };
      const lines = result.stdout.trim().split('\n').filter(Boolean);
      const containers = lines.map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
      return { ok: true, containers };
    }
    const conn = await getOrCreateConnection(connection, proxy);
    const result = await execDockerAwareCommand(conn, 'docker ps -a --format "{{json .}}"', connection.cwd, connection, proxy);
    if (result.code !== 0) {
      return { ok: false, error: result.stderr || result.stdout || 'Failed to fetch containers' };
    }
    const lines = result.stdout.trim().split('\n').filter(Boolean);
    const containers = lines.map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    }).filter(Boolean);
    return { ok: true, containers };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

function envMapFromContainer(container) {
  const env = {};
  for (const entry of container?.Config?.Env || []) {
    const idx = String(entry).indexOf('=');
    if (idx > 0) env[entry.slice(0, idx)] = entry.slice(idx + 1);
  }
  return env;
}

function firstContainerIp(container) {
  const networks = container?.NetworkSettings?.Networks || {};
  for (const network of Object.values(networks)) {
    if (network?.IPAddress) return network.IPAddress;
  }
  return '';
}

function detectDockerDbType(container, env) {
  const text = [
    container?.Name,
    container?.Config?.Image,
    container?.Config?.Hostname,
    ...(container?.Config?.Cmd || []),
  ].join(' ').toLowerCase();

  if (text.includes('postgres') || text.includes('postgis') || text.includes('timescale') || env.POSTGRES_DB || env.POSTGRES_USER) {
    return 'postgres';
  }
  if (text.includes('mariadb') || text.includes('mysql') || env.MYSQL_DATABASE || env.MARIADB_DATABASE || env.MYSQL_ROOT_PASSWORD || env.MARIADB_ROOT_PASSWORD) {
    return 'mysql';
  }
  if (text.includes('redis') || env.REDIS_PASSWORD) {
    return 'redis';
  }
  return null;
}

function dockerDbDefaults(dbType, env) {
  if (dbType === 'postgres') {
    return {
      port: '5432',
      username: env.POSTGRES_USER || 'postgres',
      password: env.POSTGRES_PASSWORD || '',
      database: env.POSTGRES_DB || env.POSTGRES_USER || 'postgres',
    };
  }
  if (dbType === 'mysql') {
    const rootPassword = env.MYSQL_ROOT_PASSWORD || env.MARIADB_ROOT_PASSWORD || '';
    return {
      port: '3306',
      username: env.MYSQL_USER || env.MARIADB_USER || 'root',
      password: env.MYSQL_PASSWORD || env.MARIADB_PASSWORD || rootPassword,
      database: env.MYSQL_DATABASE || env.MARIADB_DATABASE || '',
    };
  }
  return {
    port: '6379',
    username: '',
    password: env.REDIS_PASSWORD || '',
    database: '0',
  };
}

function dockerDbEndpoint(container, defaultPort) {
  const ports = container?.NetworkSettings?.Ports || {};
  const bindings = ports[`${defaultPort}/tcp`] || [];
  const published = Array.isArray(bindings) ? bindings.find((b) => b?.HostPort) : null;
  if (published?.HostPort) {
    return { host: '127.0.0.1', port: String(published.HostPort), source: 'published-port' };
  }

  const ip = firstContainerIp(container);
  if (ip) {
    return { host: ip, port: String(defaultPort), source: 'container-ip' };
  }

  return { host: '127.0.0.1', port: String(defaultPort), source: 'default-port' };
}

function dockerDatabasePreset(container) {
  const env = envMapFromContainer(container);
  const dbType = detectDockerDbType(container, env);
  if (!dbType) return null;

  const defaults = dockerDbDefaults(dbType, env);
  const endpoint = dockerDbEndpoint(container, defaults.port);
  const name = String(container?.Name || '').replace(/^\//, '') || container?.Id?.slice(0, 12) || 'database';

  return {
    id: container?.Id || name,
    name,
    image: container?.Config?.Image || '',
    state: container?.State?.Status || '',
    status: container?.State?.Running ? 'running' : (container?.State?.Status || ''),
    dbType,
    host: endpoint.host,
    port: endpoint.port,
    username: defaults.username,
    password: defaults.password,
    database: defaults.database,
    source: endpoint.source,
  };
}

// List local Docker containers in a shell-agnostic way (works on cmd.exe on
// Windows AND bash/sh on macOS/Linux). Uses plain `docker` subcommands with no
// bash-isms like `$(...)` or `[ -z ]` which break under cmd.exe.
function execLocalDockerListContainers(cwd, context) {
  const base = context ? `docker --context "${context}"` : 'docker';
  const idsRes = execLocalCommand(`${base} ps -a -q`, cwd);
  if (!idsRes.ok) return { ok: false, error: idsRes.stderr || idsRes.stdout || 'docker ps failed' };
  const ids = (idsRes.stdout || '').trim();
  if (!ids) return { ok: true, containers: [] };
  const idsList = ids.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join(' ');
  const inspectRes = execLocalCommand(`${base} inspect ${idsList}`, cwd);
  if (!inspectRes.ok) return { ok: false, error: inspectRes.stderr || inspectRes.stdout || 'docker inspect failed' };
  try {
    const parsed = JSON.parse(inspectRes.stdout || '[]');
    return { ok: true, containers: Array.isArray(parsed) ? parsed : [] };
  } catch (e) {
    return { ok: false, error: 'Failed to parse docker inspect output' };
  }
}

ipcMain.handle('server:get-docker-databases', async (_, { connection, proxy }) => {
  try {
    if (isLocalWorkspace(connection)) {
      const cwd = ensureLocalWorkspace(connection);
      let currentCtx = 'default';
      try {
        currentCtx = String(execSync('docker context show', { encoding: 'utf8', shell: true }) || 'default').trim();
      } catch (_) {}
      const fallbackContexts = ['default', 'desktop-linux'].filter((ctx) => ctx !== currentCtx);
      const allContexts = [currentCtx, ...fallbackContexts];
      let containers = [];
      let lastError = null;
      for (const ctx of allContexts) {
        const res = execLocalDockerListContainers(cwd, ctx);
        if (res.ok && res.containers.length > 0) {
          containers = res.containers;
          break;
        }
        if (!res.ok) lastError = res.error;
      }
      const databases = containers.map(dockerDatabasePreset).filter(Boolean);
      return { ok: true, databases };
    }
    const conn = await getOrCreateConnection(connection, proxy);
    const cwd = connection.cwd || connection.projectPath;
    const cmd = 'ids=$(docker ps -a -q); if [ -z "$ids" ]; then echo "[]"; else docker inspect $ids; fi';
    const result = await execDockerAwareCommand(conn, cmd, cwd, connection, proxy);
    if (result.code !== 0) {
      return { ok: false, error: result.stderr || result.stdout || 'Failed to inspect Docker containers', databases: [] };
    }

    const containers = JSON.parse(result.stdout || '[]');
    const databases = (Array.isArray(containers) ? containers : [])
      .map(dockerDatabasePreset)
      .filter(Boolean);

    return { ok: true, databases };
  } catch (e) {
    return { ok: false, error: errMsg(e), databases: [] };
  }
});

function isComposeFilePath(p) {
  const lower = (p || '').toLowerCase();
  return lower.endsWith('.yml') || lower.endsWith('.yaml');
}

// Quote a compose file/dir path for the local shell. Windows cmd.exe does NOT
// understand single-quote escaping (''\''' etc.), so use double quotes there.
function composePathFlag(composePath, type) {
  const p = String(composePath || '').trim();
  if (!p) return '';
  const flag = type === 'project' ? '--project-directory' : '-f';
  if (process.platform === 'win32') {
    return `${flag} "${p.replace(/"/g, '\\"')}"`;
  }
  return `${flag} '${p.replace(/'/g, "'\\''")}'`;
}

ipcMain.handle('server:get-docker-compose-services', async (_, { connection, composePath, proxy }) => {
  try {
    if (isLocalWorkspace(connection)) {
      const cwd = ensureLocalWorkspace(connection);
      const composeFlag = composePath
        ? isComposeFilePath(composePath)
          ? composePathFlag(composePath, 'file')
          : composePathFlag(composePath, 'project')
        : '';
      const cmd = composeFlag
        ? `docker compose ${composeFlag} config --services`
        : 'docker compose config --services';
      try {
        const out = execSync(cmd, { cwd, encoding: 'utf8', shell: true });
        const services = (out || '').trim().split(/\n/).map((s) => s.trim()).filter(Boolean);
        return { ok: true, services };
      } catch {
        return { ok: false, error: 'No compose file found or docker not available.', services: [] };
      }
    }
    const conn = await getOrCreateConnection(connection, proxy);
    const cwd = connection.cwd || connection.projectPath;
    const pathEsc = (composePath || '').replace(/'/g, "'\\''");
    const cmd = pathEsc
      ? isComposeFilePath(composePath)
        ? `docker compose -f '${pathEsc}' config --services`
        : `docker compose --project-directory '${pathEsc}' config --services`
      : 'docker compose config --services';
    const result = await execDockerAwareCommand(conn, cmd, cwd, connection, proxy);
    const out = (result.stdout + result.stderr).trim();
    if (result.code !== 0) {
      const friendly = /no configuration file|not found/i.test(out)
        ? `No compose file found at "${composePath || 'default'}". Check the path.`
        : out || 'Failed to list services';
      return { ok: false, error: friendly, services: [] };
    }
    const services = result.stdout.trim().split(/\n/).map((s) => s.trim()).filter(Boolean);
    return { ok: true, services };
  } catch (e) {
    return { ok: false, error: errMsg(e), services: [] };
  }
});

ipcMain.handle('server:get-docker-compose-logs', async (_, { connection, service, tail, proxy, composePath }) => {
  try {
    if (isLocalWorkspace(connection)) {
      const cwd = ensureLocalWorkspace(connection);
      const composeFlag = composePath
        ? isComposeFilePath(composePath)
          ? composePathFlag(composePath, 'file') + ' '
          : composePathFlag(composePath, 'project') + ' '
        : '';
      const cmd = service
        ? `docker compose ${composeFlag}logs --tail=${tail || 500} ${service}`
        : `docker compose ${composeFlag}logs --tail=${tail || 500}`;
      const result = execLocalCommand(cmd, cwd);
      const out = `${result.stdout || ''}${result.stderr || ''}`.trim();
      if (!result.ok) {
        const friendly = /no configuration file|not found/i.test(out)
          ? (composePath ? `No compose file at "${composePath}".` : 'No docker-compose.yml (or docker-compose.yaml) found in the current local workspace.')
          : out || 'Docker Compose command failed';
        return { ok: false, error: friendly };
      }
      return { ok: true, logs: result.stdout + result.stderr };
    }
    const conn = await getOrCreateConnection(connection, proxy);
    const cwd = connection.cwd || connection.projectPath;
    const pathEsc = (composePath || '').replace(/'/g, "'\\''");
    const composeFlag = pathEsc
      ? isComposeFilePath(composePath)
        ? `-f '${pathEsc}' `
        : `--project-directory '${pathEsc}' `
      : '';
    const cmd = service
      ? `docker compose ${composeFlag}logs --tail=${tail || 500} ${service}`
      : `docker compose ${composeFlag}logs --tail=${tail || 500}`;
    const result = await execDockerAwareCommand(conn, cmd, cwd, connection, proxy);
    const out = (result.stdout + result.stderr).trim();
    if (result.code !== 0) {
      const friendly = /no configuration file|not found/i.test(out)
        ? (composePath ? `No compose file at "${composePath}".` : 'No docker-compose.yml (or docker-compose.yaml) found in the server\'s working directory. Add a compose file there, or use the Terminal tab to run docker commands.')
        : out || 'Docker Compose command failed';
      return { ok: false, error: friendly };
    }
    return { ok: true, logs: result.stdout + result.stderr };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

const logStreams = new Map();

function sendComposeLogsData(streamId, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('compose-logs-data', { streamId, data });
  }
}

ipcMain.handle('server:start-compose-logs-stream', async (event, { streamId, connection, composePath, service, tail, proxy }) => {
  try {
    if (isLocalWorkspace(connection)) {
      const cwd = ensureLocalWorkspace(connection);
      const composeFlag = composePath
        ? isComposeFilePath(composePath)
          ? composePathFlag(composePath, 'file') + ' '
          : composePathFlag(composePath, 'project') + ' '
        : '';
      const servicePart = service ? ` ${service}` : '';
      const fullCmd = `docker compose ${composeFlag}logs -f --tail=${tail || 500}${servicePart}`;
      const shellBin = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
      const args = process.platform === 'win32' ? ['/d', '/s', '/c', fullCmd] : ['-c', fullCmd];
      const proc = spawn(shellBin, args, { cwd, shell: true });
      logStreams.set(streamId, { proc, local: true });
      proc.stdout.on('data', (data) => sendComposeLogsData(streamId, data.toString().replace(/\r?\n/g, '\r\n')));
      proc.stderr.on('data', (data) => sendComposeLogsData(streamId, data.toString().replace(/\r?\n/g, '\r\n')));
      proc.on('close', () => {
        logStreams.delete(streamId);
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('compose-logs-stream-ended', { streamId });
      });
      return { ok: true };
    }
    const cwd = connection.cwd || connection.projectPath;
    const pathEsc = (composePath || '').replace(/'/g, "'\\''");
    const composeFlag = pathEsc
      ? isComposeFilePath(composePath)
        ? `-f '${pathEsc}' `
        : `--project-directory '${pathEsc}' `
      : '';
    const servicePart = service ? ` ${service}` : '';
    const conn = await connectSSH(connection, proxy);
    const resolved = await resolveDockerPrefix(conn, connection, proxy, cwd);
    if (resolved.error) {
      conn.end();
      return { ok: false, error: resolved.error };
    }
    const dockerPrefix = resolved.prefix || 'docker';
    const fullCmd = cwd
      ? `cd "${String(cwd).replace(/"/g, '\\"')}" && ${dockerPrefix} compose ${composeFlag}logs -f --tail=${tail || 200}${servicePart}`
      : `${dockerPrefix} compose ${composeFlag}logs -f --tail=${tail || 200}${servicePart}`;
    return new Promise((resolve, reject) => {
      conn.exec(fullCmd, (err, stream) => {
        if (err) {
          conn.end();
          reject(err);
          return;
        }
        logStreams.set(streamId, { conn, stream });
        stream.on('data', (data) => sendComposeLogsData(streamId, data.toString()));
        stream.stderr.on('data', (data) => sendComposeLogsData(streamId, data.toString()));
        stream.on('close', (code) => {
          logStreams.delete(streamId);
          conn.end();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('compose-logs-stream-ended', { streamId });
          }
        });
        resolve({ ok: true });
      });
    });
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

// Generic log tail (docker logs / journalctl / tail -F). Output goes out on the compose-logs-* events keyed by streamId,
// and is stopped with server:stop-compose-logs-stream. `__DOCKER__` in the command becomes the docker command that works on that server.
ipcMain.handle('server:start-log-stream', async (_, { streamId, connection, command, proxy }) => {
  const ended = () => {
    logStreams.delete(streamId);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('compose-logs-stream-ended', { streamId });
  };
  try {
    if (isLocalWorkspace(connection)) {
      const cwd = ensureLocalWorkspace(connection);
      const full = String(command).replace(/__DOCKER__/g, 'docker');
      const shellBin = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
      const args = process.platform === 'win32' ? ['/d', '/s', '/c', full] : ['-c', full];
      const proc = spawn(shellBin, args, { cwd, shell: true });
      logStreams.set(streamId, { proc, local: true });
      proc.stdout.on('data', (d) => sendComposeLogsData(streamId, d.toString()));
      proc.stderr.on('data', (d) => sendComposeLogsData(streamId, d.toString()));
      proc.on('close', ended);
      return { ok: true };
    }
    const conn = await connectSSH(connection, proxy);
    let full = String(command);
    if (full.includes('__DOCKER__')) {
      const resolved = await resolveDockerPrefix(conn, connection, proxy, connection.cwd || connection.projectPath);
      if (resolved.error) { conn.end(); return { ok: false, error: resolved.error }; }
      full = full.replace(/__DOCKER__/g, resolved.prefix || 'docker');
    }
    return await new Promise((resolve) => {
      conn.exec(full, (err, stream) => {
        if (err) { conn.end(); resolve({ ok: false, error: errMsg(err) }); return; }
        logStreams.set(streamId, { conn, stream });
        stream.on('data', (d) => sendComposeLogsData(streamId, d.toString()));
        stream.stderr.on('data', (d) => sendComposeLogsData(streamId, d.toString()));
        stream.on('close', () => { conn.end(); ended(); });
        resolve({ ok: true });
      });
    });
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:stop-compose-logs-stream', async (_, { streamId }) => {
  const s = logStreams.get(streamId);
  if (s) {
    if (s.local) {
      if (s.proc && !s.proc.killed) s.proc.kill();
      logStreams.delete(streamId);
      return;
    }
    if (s.stream && !s.stream.writableEnded) s.stream.destroy();
    s.conn.end();
    logStreams.delete(streamId);
  }
});

// A project connection (opened from a CRM project) may only touch paths inside its project folder.
// Relative paths resolve against the folder; `..` and absolute paths outside it are refused.
function assertInProjectScope(connection, target) {
  const lock = connection && connection.projectLock;
  if (!lock) return;
  const root = path.posix.normalize(String(connection.projectPath || '/')).replace(/\/+$/, '') || '/';
  const raw = String(target == null || target === '' ? '.' : target).replace(/\\/g, '/');
  const abs = path.posix.normalize(raw.startsWith('/') ? raw : path.posix.join(root, raw));
  if (abs !== root && !abs.startsWith(root + '/')) {
    throw new Error('Outside the project folder.');
  }
}

ipcMain.handle('server:read-file', async (_, { connection, filePath, proxy, useSudo, sudoPassword }) => {
  try {
    assertInProjectScope(connection, filePath);
    if (isLocalWorkspace(connection)) {
      const resolved = resolveDummyPath(connection, filePath);
      const buf = fs.readFileSync(resolved);
      const isBinary = isBinaryBuffer(buf, filePath);
      const stat = fs.statSync(resolved);
      return {
        ok: true,
        isBinary,
        content: isBinary ? buf.toString('base64') : buf.toString('utf8'),
        encoding: isBinary ? 'base64' : 'utf8',
        mtime: stat.mtimeMs,
        size: stat.size,
      };
    }

    if (useSudo) {
      const conn = await getOrCreateConnection(connection, proxy);
      const pathEsc = filePath.replace(/"/g, '\\"');
      const cwd = connection.cwd || connection.projectPath;
      const sudoCmd = sudoPassword
        ? `echo ${JSON.stringify(sudoPassword)} | sudo -S cat "${pathEsc}"`
        : `sudo -n cat "${pathEsc}"`;
      const result = await execCommand(conn, sudoCmd, cwd);
      if (result.code !== 0) {
        const out = `${result.stderr || ''}\n${result.stdout || ''}`;
        if (sudoNeedsPassword(out)) {
          return { ok: false, error: sudoFilePermissionMessage('read') };
        }
        return { ok: false, error: result.stderr || result.stdout || 'Failed to read file' };
      }
      const buf = Buffer.from(result.stdout || '', 'utf8');
      const isBinary = isBinaryBuffer(buf, filePath);
      return {
        ok: true,
        isBinary,
        content: isBinary ? buf.toString('base64') : buf.toString('utf8'),
        encoding: isBinary ? 'base64' : 'utf8',
        mtime: Date.now(),
        size: buf.length,
      };
    }

    const sftp = await getOrCreateSftp(connection, proxy);
    const cwd = connection.cwd || connection.projectPath;
    const remoteTarget = filePath.startsWith('/') ? filePath : path.posix.join(cwd || '.', filePath);
    const stats = await sftpStat(sftp, remoteTarget).catch(() => ({ mtime: Math.floor(Date.now() / 1000), size: 0 }));

    let buf;
    if (stats.size > 5 * 1024 * 1024) {
      buf = await sftpReadStreamBuffer(sftp, remoteTarget);
    } else {
      buf = await sftpReadFileBuffer(sftp, remoteTarget);
    }

    const isBinary = isBinaryBuffer(buf, filePath);
    const mtimeMs = stats.mtime ? stats.mtime * 1000 : Date.now();
    return {
      ok: true,
      isBinary,
      content: isBinary ? buf.toString('base64') : buf.toString('utf8'),
      encoding: isBinary ? 'base64' : 'utf8',
      mtime: mtimeMs,
      size: stats.size || buf.length,
    };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

function escapeSingleQuotes(s) {
  return s.replace(/'/g, "'\\''");
}

function sudoFilePermissionMessage(action) {
  return `Need elevated permissions to ${action} this file. Run one of these on the server: add this SSH user to a group with access, or allow passwordless sudo for this user.`;
}

ipcMain.handle('server:write-file', async (_, { connection, filePath, content, proxy, useSudo, sudoPassword }) => {
  try {
    assertInProjectScope(connection, filePath);
    if (isLocalWorkspace(connection)) {
      ensureLocalWorkspace(connection);
      const resolved = resolveDummyPath(connection, filePath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.writeFileSync(resolved, content, 'utf8');
      return { ok: true };
    }
    const pathEsc = escapeSingleQuotes(filePath);
    const conn = await getOrCreateConnection(connection, proxy);
    const sudoPrefix = sudoPassword ? `echo ${JSON.stringify(sudoPassword)} | sudo -S` : 'sudo -n';
    let result;
    if (content === '') {
      result = await execCommand(conn, useSudo ? `${sudoPrefix} touch '${pathEsc}'` : `touch '${pathEsc}'`, connection.cwd);
    } else {
      const b64 = Buffer.from(content, 'utf8').toString('base64');
      const delim = 'EOS' + Math.random().toString(36).slice(2);
      await execCommand(conn, `cat > /tmp/so-write.b64 << '${delim}'\n${b64}\n${delim}`, connection.cwd);
      if (useSudo) {
        result = await execCommand(conn, `base64 -d /tmp/so-write.b64 | ${sudoPrefix} tee '${pathEsc}' > /dev/null && rm -f /tmp/so-write.b64`, connection.cwd);
      } else {
        result = await execCommand(conn, `base64 -d /tmp/so-write.b64 > '${pathEsc}' && rm -f /tmp/so-write.b64`, connection.cwd);
      }
    }
    const out = `${result.stderr || ''}\n${result.stdout || ''}`;
    if (useSudo && sudoNeedsPassword(out)) {
      await execCommand(conn, 'rm -f /tmp/so-write.b64', connection.cwd);
      return { ok: false, error: sudoFilePermissionMessage('write') };
    }
    return result.code === 0 ? { ok: true } : { ok: false, error: result.stderr || 'Write failed' };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:list-dir', async (_, { connection, dirPath, proxy }) => {
  try {
    assertInProjectScope(connection, dirPath);
    if (isLocalWorkspace(connection)) {
      return listDirDummy(connection, dirPath);
    }
    const sftp = await getOrCreateSftp(connection, proxy);
    const cwd = connection.cwd || connection.projectPath;
    const remoteTarget = (dirPath || '.').startsWith('/')
      ? (dirPath || '.')
      : path.posix.join(cwd || '.', dirPath || '.');

    const list = await sftpReaddir(sftp, remoteTarget);
    const items = list
      .filter((entry) => entry.filename !== '.' && entry.filename !== '..')
      .map((entry) => ({
        name: entry.filename,
        isDir: entry.attrs ? entry.attrs.isDirectory() : false,
        isSymlink: entry.attrs ? entry.attrs.isSymbolicLink() : false,
        size: entry.attrs ? entry.attrs.size : 0,
        mtime: entry.attrs ? entry.attrs.mtime * 1000 : Date.now(),
      }));

    return { ok: true, items, stdout: '' }; // stdout: '' kept only for legacy compatibility
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:stat-file', async (_, { connection, filePath, proxy }) => {
  try {
    assertInProjectScope(connection, filePath);
    if (isLocalWorkspace(connection)) {
      const resolved = resolveDummyPath(connection, filePath);
      if (!fs.existsSync(resolved)) return { ok: false, error: 'File not found' };
      const stat = fs.statSync(resolved);
      return { ok: true, mtime: stat.mtimeMs, size: stat.size };
    }
    const sftp = await getOrCreateSftp(connection, proxy);
    const cwd = connection.cwd || connection.projectPath;
    const remoteTarget = filePath.startsWith('/') ? filePath : path.posix.join(cwd || '.', filePath);
    const stats = await sftpStat(sftp, remoteTarget);
    return { ok: true, mtime: (stats.mtime || 0) * 1000, size: stats.size || 0 };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:mkdir', async (_, { connection, dirPath, proxy }) => {
  try {
    assertInProjectScope(connection, dirPath);
    if (isLocalWorkspace(connection)) {
      ensureLocalWorkspace(connection);
      const resolved = resolveDummyPath(connection, dirPath);
      fs.mkdirSync(resolved, { recursive: true });
      return { ok: true };
    }
    const pathEsc = escapeSingleQuotes(dirPath);
    const conn = await getOrCreateConnection(connection, proxy);
    const result = await execCommand(conn, `mkdir -p '${pathEsc}'`, connection.cwd);
    return result.code === 0 ? { ok: true } : { ok: false, error: result.stderr || 'mkdir failed' };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:deletePath', async (_, { connection, filePath, proxy }) => {
  try {
    assertInProjectScope(connection, filePath);
    if (isLocalWorkspace(connection)) {
      ensureLocalWorkspace(connection);
      const resolved = resolveDummyPath(connection, filePath);
      if (fs.existsSync(resolved)) fs.rmSync(resolved, { recursive: true });
      return { ok: true };
    }
    const pathEsc = escapeSingleQuotes(filePath);
    const conn = await getOrCreateConnection(connection, proxy);
    const result = await execCommand(conn, `rm -rf '${pathEsc}'`, connection.cwd);
    return result.code === 0 ? { ok: true } : { ok: false, error: result.stderr || 'Delete failed' };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

function joinRemoteRelative(remoteDir, fileName) {
  const dir = (remoteDir || '.').trim().replace(/\/+$/, '') || '.';
  const base = String(fileName || '').replace(/^\/+/, '');
  if (!base) return null;
  return dir === '.' ? base : `${dir}/${base}`;
}

function openSftp(conn) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(sftp);
    });
  });
}

async function getOrCreateSftp(connection, proxy) {
  const key = poolKey(connection, proxy);
  const conn = await getOrCreateConnection(connection, proxy);

  if (!key) {
    return openSftp(conn);
  }

  const entry = connectionPool.get(key);
  if (entry && entry.sftp) {
    return entry.sftp;
  }

  const sftp = await openSftp(conn);

  const cleanup = () => {
    if (entry && entry.sftp === sftp) {
      entry.sftp = null;
    }
  };

  sftp.on('close', cleanup);
  sftp.on('error', cleanup);

  if (entry) {
    entry.sftp = sftp;
  }

  return sftp;
}

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'pdf', 'zip', 'gz', 'tar', '7z', 'rar',
  'mp3', 'mp4', 'mov', 'avi', 'exe', 'dll', 'so', 'dylib', 'bin', 'dat', 'db', 'sqlite'
]);

function isBinaryBuffer(buf, filePath = '') {
  if (!buf || buf.length === 0) return false;
  const ext = path.extname(filePath).slice(1).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return true;

  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function sftpReaddir(sftp, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.readdir(remotePath, (err, list) => {
      if (err) return reject(err);
      resolve(list || []);
    });
  });
}

function sftpStat(sftp, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.stat(remotePath, (err, stats) => {
      if (err) return reject(err);
      resolve(stats);
    });
  });
}

function sftpReadFileBuffer(sftp, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.readFile(remotePath, (err, buffer) => {
      if (err) return reject(err);
      resolve(buffer);
    });
  });
}

function sftpReadStreamBuffer(sftp, remotePath) {
  return new Promise((resolve, reject) => {
    const stream = sftp.createReadStream(remotePath);
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', (err) => reject(err));
  });
}

function sftpFastPut(sftp, localPath, remotePath) {
  return new Promise((resolve, reject) => {
    sftp.fastPut(localPath, remotePath, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

function sftpRealpath(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.realpath(p, (err, absPath) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(absPath);
    });
  });
}

function sftpMkdir(sftp, p) {
  return new Promise((resolve, reject) => {
    sftp.mkdir(p, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

async function ensureRemoteDirSftp(sftp, dirPath) {
  const normalized = path.posix.normalize(dirPath || '.');
  const parts = normalized.split('/').filter(Boolean);
  let current = normalized.startsWith('/') ? '/' : '';
  for (const part of parts) {
    current = current === '/' ? `/${part}` : (current ? `${current}/${part}` : part);
    try {
      await sftpMkdir(sftp, current);
    } catch (e) {
      const msg = errMsg(e);
      if (!/failure|exists|file already exists/i.test(msg)) throw e;
    }
  }
}

// Copy one local file into remoteDir (relative to the project folder, like the file tree).
async function uploadLocalFileTo(connection, proxy, remoteDir, localPath) {
  const baseName = path.basename(localPath);
  const remoteFile = joinRemoteRelative(remoteDir, baseName);
  if (!remoteFile) throw new Error('Invalid destination path');
  if (isLocalWorkspace(connection)) {
    ensureLocalWorkspace(connection);
    const resolved = resolveDummyPath(connection, remoteFile);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.copyFileSync(localPath, resolved);
    return remoteFile;
  }
  const conn = await getOrCreateConnection(connection, proxy);
  const cwd = connection.cwd || connection.projectPath;
  const sftp = await openSftp(conn);
  try {
    const base = cwd && String(cwd).trim() ? String(cwd).trim() : '.';
    const remoteTarget = remoteFile.startsWith('/')
      ? remoteFile
      : path.posix.join(base, remoteFile);
    const remoteAbs = await sftpRealpath(sftp, path.posix.dirname(remoteTarget))
      .then((absParent) => path.posix.join(absParent, path.posix.basename(remoteTarget)))
      .catch(async () => {
        const home = await sftpRealpath(sftp, '.').catch(() => '.');
        const candidate = remoteTarget.startsWith('/') ? remoteTarget : path.posix.join(home, remoteTarget);
        await ensureRemoteDirSftp(sftp, path.posix.dirname(candidate));
        return candidate;
      });
    await sftpFastPut(sftp, localPath, remoteAbs);
  } finally {
    try { sftp.end(); } catch (_) {}
  }
  return remoteFile;
}

ipcMain.handle('server:upload-local-file', async (_, { connection, proxy, remoteDir }) => {
  try {
    assertInProjectScope(connection, remoteDir);
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    const picked = await dialog.showOpenDialog(win, {
      title: 'Upload file to server',
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths?.[0]) {
      return { ok: true, canceled: true };
    }
    const remotePath = await uploadLocalFileTo(connection, proxy, remoteDir, picked.filePaths[0]);
    return { ok: true, canceled: false, remotePath };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

// Files dropped onto the file tree from Finder / Explorer. Folders are skipped (not uploaded) and reported back.
ipcMain.handle('server:upload-local-paths', async (_, { connection, proxy, remoteDir, localPaths }) => {
  try {
    assertInProjectScope(connection, remoteDir);
  } catch (e) {
    return { ok: false, uploaded: [], skipped: [], failed: [{ error: errMsg(e) }] };
  }
  const uploaded = [];
  const skipped = [];
  const failed = [];
  for (const localPath of Array.isArray(localPaths) ? localPaths : []) {
    try {
      const stat = fs.statSync(localPath);
      if (!stat.isFile()) { skipped.push(path.basename(localPath)); continue; }
      uploaded.push(await uploadLocalFileTo(connection, proxy, remoteDir, localPath));
    } catch (e) {
      failed.push({ name: path.basename(String(localPath)), error: errMsg(e) });
    }
  }
  return { ok: failed.length === 0, uploaded, skipped, failed };
});

// Every file under the project folder, for quick open (Cmd/Ctrl+P). Skips dependency and build folders,
// stops at a limit so a huge tree cannot stall the app.
const FIND_SKIP_DIRS = ['node_modules', '.git', 'vendor', 'dist', 'build', '.next', '.nuxt', '__pycache__', '.cache', 'venv', '.venv', 'target', '.terraform'];
const FIND_LIMIT = 20000;
ipcMain.handle('server:find-files', async (_, { connection, proxy }) => {
  try {
    if (isLocalWorkspace(connection)) {
      const root = ensureLocalWorkspace(connection);
      const files = [];
      const walk = (dir, rel) => {
        if (files.length >= FIND_LIMIT) return;
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
        for (const ent of entries) {
          if (files.length >= FIND_LIMIT) return;
          const childRel = rel ? `${rel}/${ent.name}` : ent.name;
          if (ent.isDirectory()) {
            if (!FIND_SKIP_DIRS.includes(ent.name)) walk(path.join(dir, ent.name), childRel);
          } else if (ent.isFile()) {
            files.push(childRel);
          }
        }
      };
      walk(root, '');
      return { ok: true, files, truncated: files.length >= FIND_LIMIT };
    }
    const conn = await getOrCreateConnection(connection, proxy);
    const cwd = connection.cwd || connection.projectPath;
    const prune = FIND_SKIP_DIRS.map((d) => `-name '${d}'`).join(' -o ');
    // head stops find early once the limit is reached
    const cmd = `find . \\( ${prune} \\) -prune -o -type f -print 2>/dev/null | head -n ${FIND_LIMIT + 1}`;
    const res = await execCommandRaw(conn, cmd, cwd);
    const files = String(res.stdout || '')
      .split('\n')
      .map((l) => l.replace(/^\.\//, '').trim())
      .filter(Boolean);
    const truncated = files.length > FIND_LIMIT;
    return { ok: true, files: truncated ? files.slice(0, FIND_LIMIT) : files, truncated };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:download-remote-file', async (event, { connection, proxy, remoteFilePath }) => {
  const id = crypto.randomUUID();
  const name =
    String(remoteFilePath || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean)
      .pop() || 'download';
  let report = () => {};
  try {
    assertInProjectScope(connection, remoteFilePath);
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    const save = await dialog.showSaveDialog(win, {
      title: 'Save file from server',
      defaultPath: name,
    });
    if (save.canceled || !save.filePath) {
      return { ok: true, canceled: true };
    }
    const localOut = save.filePath;
    report = (data) => {
      if (!event.sender.isDestroyed()) event.sender.send('download-progress', { id, name, ...data });
    };
    report({ status: 'progress', done: 0, total: 0 });
    if (isLocalWorkspace(connection)) {
      ensureLocalWorkspace(connection);
      const resolved = resolveDummyPath(connection, remoteFilePath);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        throw new Error('File not found');
      }
      fs.copyFileSync(resolved, localOut);
    } else {
      const conn = await getOrCreateConnection(connection, proxy);
      const key = poolKey(connection, proxy);
      const cwd = connection.cwd || connection.projectPath;
      const remoteTarget = remoteFilePath.startsWith('/') ? remoteFilePath : path.posix.join(cwd || '.', remoteFilePath);
      // Download beside the target and rename at the end, so a failure never leaves
      // a half-written file or destroys the one being replaced.
      const partPath = `${localOut}.${id}.part`;
      // Own SFTP channel, so a long transfer does not hold up the command queue or file browsing.
      const sftp = await openSftp(conn);
      try {
        let lastSent = 0;
        await new Promise((resolve, reject) => {
          sftp.fastGet(remoteTarget, partPath, {
            step: (done, _chunk, total) => {
              const now = Date.now();
              if (now - lastSent < 150 && done < total) return;
              lastSent = now;
              // Keeps the pool from treating this connection as idle during a long download.
              const entry = key && connectionPool.get(key);
              if (entry) entry.lastUsed = now;
              report({ status: 'progress', done, total });
            },
          }, (err) => (err ? reject(err) : resolve()));
        });
        fs.renameSync(partPath, localOut);
      } finally {
        sftp.end();
        fs.rmSync(partPath, { force: true });
      }
    }
    report({ status: 'done', savedTo: localOut });
    return { ok: true, canceled: false, savedTo: localOut };
  } catch (e) {
    report({ status: 'error', error: errMsg(e) });
    return { ok: false, error: errMsg(e) };
  }
});

function execCommandStreamRaw(conn, command, cwd, onData) {
  return new Promise((resolve) => {
    const fullCmd = cwd ? `cd "${String(cwd).replace(/"/g, '\\"')}" && ${command}` : command;
    conn.exec(fullCmd, (err, stream) => {
      if (err) {
        onData(`Error: ${err.message}\r\n`);
        resolve({ code: 1, output: err.message });
        return;
      }
      let output = '';
      stream.on('data', (data) => {
        const str = data.toString();
        output += str;
        onData(str);
      });
      stream.stderr.on('data', (data) => {
        const str = data.toString();
        output += str;
        onData(str);
      });
      stream.on('close', (code) => {
        resolve({ code: code ?? 0, output });
      });
    });
  });
}

function execCommandStream(conn, command, cwd, onData) {
  const key = findPoolKey(conn);
  if (!key) {
    return execCommandStreamRaw(conn, command, cwd, onData);
  }

  let currentQueue = connectionQueues.get(key) || Promise.resolve();

  const nextQueue = currentQueue.then(() => {
    return execCommandStreamRaw(conn, command, cwd, onData);
  }).catch((err) => {
    return Promise.reject(err);
  });

  connectionQueues.set(key, nextQueue.catch(() => {}));

  return nextQueue;
}

function execLocalCommandStream(command, cwd, onData) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const args = process.platform === 'win32' ? ['/d', '/s', '/c', command] : ['-c', command];
    
    const proc = spawn(shell, args, { cwd });
    let output = '';
    
    proc.stdout.on('data', (data) => {
      const str = data.toString();
      output += str;
      onData(str);
    });
    
    proc.stderr.on('data', (data) => {
      const str = data.toString();
      output += str;
      onData(str);
    });
    
    proc.on('close', (code) => {
      resolve({ code: code ?? 0, output });
    });
    
    proc.on('error', (err) => {
      onData(`Local execute error: ${err.message}\r\n`);
      resolve({ code: 1, output: err.message });
    });
  });
}

function execLocalCommand(command, cwd) {
  try {
    const out = execSync(command, { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 10 * 1024 * 1024, shell: true });
    return { ok: true, stdout: out || '', stderr: '', code: 0 };
  } catch (e) {
    return { ok: false, stdout: e.stdout || '', stderr: e.stderr || errMsg(e), code: e.status ?? 1 };
  }
}

log('ipc handlers registered', { deletePath: true, uploadLocalFile: true, downloadRemoteFile: true });

ipcMain.handle('server:deploy', async (_, { connection, deployCommand, proxy, cwd }) => {
  try {
    if (isLocalWorkspace(connection)) {
      const root = ensureLocalWorkspace(connection);
      const workDir = cwd && cwd.trim() && cwd !== '.' ? resolveDummyPath(connection, cwd) : root;
      return execLocalCommand(deployCommand, workDir);
    }
    const conn = await getOrCreateConnection(connection, proxy);
    const workDir = cwd && cwd.trim() ? cwd : (connection.cwd || connection.projectPath);
    const result = await execDockerAwareCommand(conn, deployCommand, workDir, connection, proxy);
    return { ok: true, stdout: result.stdout, stderr: result.stderr, code: result.code };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

// ---- Background deploy jobs ----
// Jobs run in the main process on their own SSH exec channel (or local child process), not inside a terminal
// shell, so closing a terminal, switching servers or leaving the Deploy screen does not stop them.
// They end only when the command finishes, the user cancels, or the app quits. Output goes to a log file.
const deployJobs = new Map(); // id -> job record (with a private _cancel hook)
const MAX_DEPLOY_JOBS = 50;

function deployLogsDir() {
  const dir = path.join(app.getPath('userData'), 'deploy-logs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function publicDeployJob(job) {
  // drop private fields (_cancel hook, log buffer, flush timer): they are not serializable over IPC
  return Object.fromEntries(Object.entries(job).filter(([k]) => !k.startsWith('_')));
}

function emitDeployJob(channel, job, extra) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, { job: publicDeployJob(job), ...(extra || {}) });
  }
}

function createDeployJob({ connection, name, cmd, cwd }) {
  const id = 'job-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const serverName = connection?.name || '';
  const job = {
    id,
    serverId: connection?.id,
    serverName,
    production: !!connection?.production,
    name: serverName ? `${serverName} · ${name || 'deploy'}` : (name || 'deploy'),
    cmd,
    cwd,
    status: 'running',
    startedAt: Date.now(),
    exitCode: null,
    logPath: path.join(deployLogsDir(), id + '.log'),
  };
  try { fs.writeFileSync(job.logPath, `$ ${cmd}\n`); } catch (e) { log('deploy job log create failed', { error: String(e) }); }
  deployJobs.set(id, job);
  // keep memory bounded: drop the oldest finished jobs (their log files stay on disk)
  if (deployJobs.size > MAX_DEPLOY_JOBS) {
    for (const [jid, j] of deployJobs) {
      if (deployJobs.size <= MAX_DEPLOY_JOBS) break;
      if (j.status !== 'running') deployJobs.delete(jid);
    }
  }
  emitDeployJob('deploy:job-started', job);
  return job;
}

function appendDeployJobLog(job, data) {
  try { fs.appendFileSync(job.logPath, data); } catch (_) {}
  // Stream to the UI in ~200ms batches so a chatty build does not flood IPC.
  job._pending = (job._pending || '') + data;
  if (!job._flushTimer) job._flushTimer = setTimeout(() => flushDeployJobLog(job), 200);
}

function flushDeployJobLog(job) {
  clearTimeout(job._flushTimer);
  job._flushTimer = null;
  if (!job._pending) return;
  const data = job._pending;
  job._pending = '';
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('deploy:job-log', { jobId: job.id, data });
  }
}

// System notification when a job ends while Serop is not the focused window. Clicking it brings the window
// forward and opens that job's output in the deploy dock.
function notifyDeployJobDone(job) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFocused() || !Notification.isSupported()) return;
  const title =
    job.status === 'cancelled' ? 'Deploy cancelled'
    : job.status === 'error' ? 'Deploy failed'
    : job.exitCode === 0 || job.exitCode == null ? 'Deploy finished'
    : `Deploy exited with code ${job.exitCode}`;
  const n = new Notification({ title, body: job.status === 'error' && job.error ? `${job.name}\n${job.error}` : job.name });
  n.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    emitDeployJob('deploy:job-focus', job);
  });
  n.show();
}

function finishDeployJob(job, { code, error }) {
  if (job.status !== 'running') return;
  job.finishedAt = Date.now();
  job.exitCode = code ?? null;
  if (job.cancelRequested) {
    job.status = 'cancelled';
    appendDeployJobLog(job, '\n[cancelled]\n');
    flushDeployJobLog(job);
    emitDeployJob('deploy:job-cancelled', job);
  } else if (error) {
    job.status = 'error';
    job.error = error;
    appendDeployJobLog(job, `\n[error] ${error}\n`);
    flushDeployJobLog(job);
    emitDeployJob('deploy:job-error', job, { error });
  } else {
    job.status = 'finished';
    appendDeployJobLog(job, `\n[exit ${job.exitCode}]\n`);
    flushDeployJobLog(job);
    emitDeployJob('deploy:job-finished', job);
  }
  notifyDeployJobDone(job);
}

// Stop the pooled SSH connection being closed for "idle" while a long command is still running on it.
function keepPoolConnectionAlive(conn) {
  const timer = setInterval(() => {
    const key = findPoolKey(conn);
    if (key) connectionPool.get(key).lastUsed = Date.now();
  }, 60000);
  return () => clearInterval(timer);
}

function runDeployJobLocal(job, command, cwd) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const args = process.platform === 'win32' ? ['/d', '/s', '/c', command] : ['-c', command];
    const proc = spawn(shell, args, { cwd });
    job._cancel = () => { try { proc.kill(); } catch (_) {} };
    if (job.cancelRequested) job._cancel();
    proc.stdout.on('data', (d) => appendDeployJobLog(job, d.toString()));
    proc.stderr.on('data', (d) => appendDeployJobLog(job, d.toString()));
    proc.on('close', (code) => resolve({ code: code ?? 0 }));
    proc.on('error', (err) => resolve({ code: 1, error: err.message }));
  });
}

function runDeployJobRemote(job, conn, command, cwd) {
  return new Promise((resolve) => {
    const full = cwd ? `cd "${String(cwd).replace(/"/g, '\\"')}" && ${command}` : command;
    // Own exec channel, deliberately not queued behind other commands on this connection.
    conn.exec(full, (err, stream) => {
      if (err) { resolve({ code: 1, error: err.message }); return; }
      // ponytail: best-effort cancel (TERM then close channel); a server that ignores signals may keep the process.
      job._cancel = () => {
        try { stream.signal('TERM'); } catch (_) {}
        try { stream.close(); } catch (_) {}
      };
      if (job.cancelRequested) job._cancel(); // cancelled while still connecting
      stream.on('data', (d) => appendDeployJobLog(job, d.toString()));
      stream.stderr.on('data', (d) => appendDeployJobLog(job, d.toString()));
      stream.on('close', (code) => resolve({ code: code ?? 0 }));
    });
  });
}

async function runDeployJob(job, connection, proxy, cwd, cmd) {
  let stopKeepAlive = () => {};
  try {
    let result;
    if (isLocalWorkspace(connection)) {
      const root = ensureLocalWorkspace(connection);
      const workDir = cwd && cwd.trim() && cwd !== '.' ? resolveDummyPath(connection, cwd) : root;
      result = await runDeployJobLocal(job, cmd, workDir);
    } else {
      const conn = await getOrCreateConnection(connection, proxy);
      stopKeepAlive = keepPoolConnectionAlive(conn);
      result = await runDeployJobRemote(job, conn, cmd, cwd);
    }
    finishDeployJob(job, { code: result.code, error: result.error });
  } catch (e) {
    finishDeployJob(job, { error: errMsg(e) });
  } finally {
    stopKeepAlive();
  }
}

ipcMain.handle('project:check-commands', (_, { commands, projectPath }) => ({
  ok: true,
  problems: (Array.isArray(commands) ? commands : []).map((c) => readOnlyCommandProblem(c, projectPath)),
}));

ipcMain.handle('deploy:start-bg', async (_, { cwd, cmd, name, connection, proxy }) => {
  if (!connection || !String(cmd || '').trim()) return { ok: false, error: 'A server and a command are required.' };
  if (connection.projectLock) {
    const problem = readOnlyCommandProblem(cmd, connection.projectPath);
    if (problem) return { ok: false, error: `Blocked: ${problem}. Project connections can only run inspection, git pull and docker compose commands.` };
  }
  const job = createDeployJob({ connection, name, cmd: String(cmd).trim(), cwd });
  runDeployJob(job, connection, proxy, cwd, job.cmd); // not awaited: it keeps running in the background
  return { ok: true, jobId: job.id, logPath: job.logPath };
});

ipcMain.handle('deploy:list', () => ({
  ok: true,
  jobs: [...deployJobs.values()].map(publicDeployJob).sort((a, b) => b.startedAt - a.startedAt),
}));

ipcMain.handle('deploy:status', (_, { jobId }) => {
  const job = deployJobs.get(jobId);
  return job ? { ok: true, job: publicDeployJob(job) } : { ok: false, error: 'Job not found' };
});

ipcMain.handle('deploy:cancel', (_, { jobId }) => {
  const job = deployJobs.get(jobId);
  if (!job) return { ok: false, error: 'Job not found' };
  if (job.status !== 'running') return { ok: true, alreadyDone: true };
  if (job.noCancel) return { ok: false, error: 'This job cannot be cancelled from here.' };
  job.cancelRequested = true;
  if (job._cancel) job._cancel(); // otherwise it is still connecting; the runner checks cancelRequested
  return { ok: true };
});

ipcMain.handle('deploy:read-log', (_, { jobId, logPath, maxBytes, offset }) => {
  try {
    const dir = deployLogsDir();
    const file = path.resolve(jobId && deployJobs.get(jobId) ? deployJobs.get(jobId).logPath : String(logPath || ''));
    if (!file.startsWith(dir + path.sep)) return { ok: false, error: 'Log not found' }; // only our own log folder
    const size = fs.statSync(file).size;
    const start = Math.max(0, Number(offset) || 0);
    const len = Math.max(0, Math.min(Number(maxBytes) || 200000, size - start));
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, start); } finally { fs.closeSync(fd); }
    return { ok: true, content: buf.toString('utf8'), size, offset: start + len, bytesRead: len, truncated: start + len < size };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

// ---- Git panel: read-only status for the server's project folder, plus a few safe actions ----
const shQuote = (a) => `'${String(a).replace(/'/g, `'\\''`)}'`;
const GIT_MAX_OUTPUT = 400000; // diffs are cut here so a huge one cannot stall the UI

// Run git with arguments (never a shell string): over SSH with each argument quoted, or locally with execFile.
async function runGit(connection, proxy, dir, args, env) {
  if (isLocalWorkspace(connection)) {
    const root = ensureLocalWorkspace(connection);
    const cwd = dir && dir.trim() && dir !== '.' ? resolveDummyPath(connection, dir) : root;
    return new Promise((resolve) => {
      execFile('git', args, { cwd, env: { ...process.env, ...env }, maxBuffer: 20 * 1024 * 1024, timeout: 60000 }, (err, stdout, stderr) => {
        resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || (err && !stdout ? err.message : '')) });
      });
    });
  }
  const conn = await getOrCreateConnection(connection, proxy);
  const cwd = dir && dir.trim() ? dir.trim() : (connection.cwd || connection.projectPath);
  // GIT_TERMINAL_PROMPT=0: fail instead of waiting for a password that can never be typed here
  const res = await execCommandRaw(conn, `GIT_TERMINAL_PROMPT=0 git ${args.map(shQuote).join(' ')}`, cwd);
  return { code: res.code ?? 0, stdout: String(res.stdout || ''), stderr: String(res.stderr || '') };
}

// Prints one line per folder: "B<tab>branch", "D<tab>commit" when no branch is checked out, or "E<tab>reason".
// LC_ALL=C keeps git's messages in English, so "not a git repository" can be recognised.
const GIT_BRANCHES_SCRIPT = `export LC_ALL=C
for d do
  if o=$( { cd "$d" && git symbolic-ref -q --short HEAD; } 2>/dev/null ); then k=B
  elif o=$( { cd "$d" && git rev-parse --short HEAD; } 2>/dev/null ); then k=D
  else k=E; o=$( { cd "$d" && git rev-parse HEAD; } 2>&1 ); fi
  printf '%s\\t%s\\n' "$k" "$(printf '%s' "$o" | tr '\\n\\t' '  ' | cut -c1-400)"
done`;

function parseGitBranch(kind, text) {
  if (kind === 'B') return { branch: text };
  if (kind === 'D') return { commit: text };
  return /not a git repository/i.test(text) ? {} : { error: text || 'git could not read this folder' };
}

// Checked-out branch of several folders at once, for the labels next to project names.
// poll: a background refresh, which must never open a new SSH connection by itself.
ipcMain.handle('git:branches', async (_, { connection, proxy, dirs, poll }) => {
  try {
    const list = [...new Set((dirs || []).map((d) => String(d).trim()).filter(Boolean))].slice(0, 100);
    if (!list.length) return { ok: true, branches: {} };
    if (isLocalWorkspace(connection)) {
      const read = async (dir) => {
        const env = { LC_ALL: 'C' };
        const head = await runGit(connection, proxy, dir, ['symbolic-ref', '-q', '--short', 'HEAD'], env);
        if (head.code === 0) return parseGitBranch('B', head.stdout.trim());
        const commit = await runGit(connection, proxy, dir, ['rev-parse', '--short', 'HEAD'], env);
        if (commit.code === 0) return parseGitBranch('D', commit.stdout.trim());
        // execFile reports a missing folder and a missing git the same way
        if (/ENOENT/.test(commit.stderr)) return { error: fs.existsSync(resolveDummyPath(connection, dir)) ? 'git is not installed' : 'Folder not found' };
        return parseGitBranch('E', commit.stderr.trim().replace(/\s+/g, ' '));
      };
      return { ok: true, branches: Object.fromEntries(await Promise.all(list.map(async (dir) => [dir, await read(dir)]))) };
    }
    if (poll && !connectionPool.has(poolKey(connection, proxy))) return { ok: false, error: 'Not connected' };
    const conn = await getOrCreateConnection(connection, proxy);
    const args = list.map((d) => (d === '~' ? '"$HOME"' : d.startsWith('~/') ? `"$HOME"/${shQuote(d.slice(2))}` : shQuote(d)));
    const res = await execCommandRaw(conn, `sh -c ${shQuote(GIT_BRANCHES_SCRIPT)} sh ${args.join(' ')}`);
    const lines = String(res.stdout || '').split('\n').filter((l) => /^[BDE]\t/.test(l));
    if (lines.length !== list.length) return { ok: false, error: String(res.stderr || '').trim() || 'Could not read the branches' };
    return { ok: true, branches: Object.fromEntries(list.map((dir, i) => [dir, parseGitBranch(lines[i][0], lines[i].slice(2).trim())])) };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('git:status', async (_, { connection, proxy, dir }) => {
  try {
    const inside = await runGit(connection, proxy, dir, ['rev-parse', '--is-inside-work-tree']);
    if (inside.code !== 0 || inside.stdout.trim() !== 'true') {
      const reason = /not found|No such file|command not found/i.test(inside.stderr) ? inside.stderr.trim() : '';
      return { ok: true, isRepo: false, reason };
    }
    const [branch, upstream, counts, status, log, top] = await Promise.all([
      runGit(connection, proxy, dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
      runGit(connection, proxy, dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']),
      runGit(connection, proxy, dir, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']),
      runGit(connection, proxy, dir, ['status', '--porcelain=v1', '-uall']),
      runGit(connection, proxy, dir, ['log', '-n', '40', '--pretty=format:%h%x09%an%x09%cr%x09%s']),
      runGit(connection, proxy, dir, ['rev-parse', '--show-toplevel']),
    ]);
    const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
    const files = status.stdout.split('\n').filter(Boolean).slice(0, 1000).map((line) => {
      const code = line.slice(0, 2);
      let file = line.slice(3);
      if (file.includes(' -> ')) file = file.split(' -> ').pop(); // renames show "old -> new"
      if (file.startsWith('"') && file.endsWith('"')) { try { file = JSON.parse(file); } catch (_) {} }
      return { code, path: file, untracked: code === '??' };
    });
    const commits = log.stdout.split('\n').filter(Boolean).map((line) => {
      const [hash, author, when, ...subject] = line.split('\t');
      return { hash, author, when, subject: subject.join('\t') };
    });
    return {
      ok: true,
      isRepo: true,
      branch: branch.stdout.trim(),
      upstream: upstream.code === 0 ? upstream.stdout.trim() : '',
      ahead: ahead || 0,
      behind: behind || 0,
      root: top.stdout.trim(),
      files,
      commits,
    };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

// Diff for one changed file, or the full patch of a commit.
ipcMain.handle('git:diff', async (_, { connection, proxy, dir, file, untracked, commit }) => {
  try {
    let res;
    if (commit) {
      if (!/^[0-9a-f]{4,40}$/i.test(String(commit))) return { ok: false, error: 'Invalid commit' };
      res = await runGit(connection, proxy, dir, ['show', '--stat', '--patch', '--no-color', String(commit)]);
    } else if (untracked) {
      // a new file has no diff yet: compare it with nothing so its whole content shows as added
      res = await runGit(connection, proxy, dir, ['diff', '--no-color', '--no-index', '--', '/dev/null', String(file)]);
      if (res.code === 1) res.code = 0; // --no-index exits 1 when there are differences
    } else {
      res = await runGit(connection, proxy, dir, ['diff', '--no-color', 'HEAD', '--', String(file)]);
    }
    if (res.code !== 0) return { ok: false, error: res.stderr.trim() || `git exited with code ${res.code}` };
    const truncated = res.stdout.length > GIT_MAX_OUTPUT;
    return { ok: true, diff: truncated ? res.stdout.slice(0, GIT_MAX_OUTPUT) : res.stdout, truncated };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

// The few actions the panel offers. Each is a fixed git command; the renderer confirms the risky ones first.
ipcMain.handle('git:action', async (_, { connection, proxy, dir, action, file, untracked }) => {
  try {
    let args;
    if (action === 'fetch') args = ['fetch', '--prune'];
    else if (action === 'pull') args = ['pull', '--ff-only'];
    else if (action === 'stash') args = ['stash', 'push', '--include-untracked', '-m', `Stashed by Serop ${new Date().toISOString()}`];
    else if (action === 'discard' && file) args = untracked ? ['clean', '-f', '--', String(file)] : ['checkout', 'HEAD', '--', String(file)];
    else return { ok: false, error: 'Unknown action' };
    const res = await runGit(connection, proxy, dir, args);
    const output = `${res.stdout}${res.stderr}`.trim();
    return res.code === 0 ? { ok: true, output } : { ok: false, error: output || `git exited with code ${res.code}` };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:run-deploy-pipeline', async (_, { connection, shellId, projectDir, branch, depType, migType, restartType, serviceName, proxy }) => {
  const serverId = connection.id;
  const serverName = connection.name;

  // The branch name is filled in from the repo on the server and goes into a shell command below.
  if (!branch || /^-|[\s"'`$\\;&|<>()%!]/.test(branch)) {
    return { ok: false, notStarted: true, error: branch ? `"${branch}" cannot be used as a branch name here.` : 'Choose a branch to deploy.' };
  }
  
  const cmds = [];
  cmds.push(`echo "🚀 Starting Git-based deployment pipeline..."`);
  cmds.push(`git pull origin "${branch}"`);
  
  if (depType === 'auto') {
    cmds.push(`if [ -f package.json ]; then echo "↳ Found package.json. Running npm install..." && npm install; elif [ -f requirements.txt ]; then echo "↳ Found requirements.txt. Running pip install..." && pip install -r requirements.txt; else echo "↳ No package.json or requirements.txt found. Skipping dependencies."; fi`);
  } else if (depType === 'npm') {
    cmds.push(`npm install`);
  } else if (depType === 'pip') {
    cmds.push(`pip install -r requirements.txt`);
  }
  
  if (migType === 'auto') {
    cmds.push(`if [ -f package.json ] && grep -q '"migrate"' package.json; then echo "↳ Found 'migrate' script. Running npm run migrate..." && npm run migrate; elif [ -f manage.py ]; then echo "↳ Found manage.py. Running python manage.py migrate..." && python manage.py migrate; else echo "↳ No migration scripts detected."; fi`);
  } else if (migType === 'npm') {
    cmds.push(`npm run migrate`);
  } else if (migType === 'pip') {
    cmds.push(`python manage.py migrate`);
  }
  
  if (restartType === 'pm2') {
    cmds.push(`pm2 restart "${serviceName || 'app'}"`);
  } else if (restartType === 'systemd') {
    cmds.push(`sudo systemctl restart "${serviceName || 'app'}" || systemctl restart "${serviceName || 'app'}"`);
  }
  
  const fullCommand = cmds.join(' && ');
  const timestamp = new Date().toISOString();
  
  // Also tracked as a background job, so progress and logs stay visible after the terminal closes or you switch servers.
  const job = createDeployJob({ connection, name: `Git deploy (${branch})`, cmd: fullCommand, cwd: projectDir });
  job.noCancel = true; // runs through the serialized pipeline path, which has no cancel hook
  const onData = (data) => {
    appendDeployJobLog(job, data);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('shell-output', { shellId, data: data.replace(/\r?\n/g, '\r\n') });
    }
  };
  let stopKeepAlive = () => {};
  
  try {
    let result;
    let workDir = projectDir;
    
    if (isLocalWorkspace(connection)) {
      const root = ensureLocalWorkspace(connection);
      workDir = projectDir && projectDir.trim() && projectDir !== '.' ? resolveDummyPath(connection, projectDir) : root;
      result = await execLocalCommandStream(fullCommand, workDir, onData);
    } else {
      const conn = await getOrCreateConnection(connection, proxy);
      stopKeepAlive = keepPoolConnectionAlive(conn);
      result = await execCommandStream(conn, fullCommand, projectDir, onData);
    }
    finishDeployJob(job, { code: result.code });
    
    let commitHash = '';
    const status = result.code === 0 ? 'success' : 'failure';
    
    if (result.code === 0) {
      try {
        let gitRes;
        if (isLocalWorkspace(connection)) {
          gitRes = await execLocalCommandStream('git rev-parse HEAD', workDir, () => {});
        } else {
          const conn = await getOrCreateConnection(connection, proxy);
          gitRes = await execCommandStream(conn, 'git rev-parse HEAD', projectDir, () => {});
        }
        commitHash = gitRes.output.trim();
      } catch (e) {
        log('Error getting git commit hash', { error: String(e) });
      }
    }
    
    db.run(`
      INSERT INTO deployment_history (serverId, serverName, projectDir, branch, commitHash, triggeredCommand, status, output, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [serverId, serverName, projectDir, branch, commitHash, fullCommand, status, result.output, timestamp], (err) => {
      if (err) {
        log('SQLite save deployment_history error', { error: err.message });
      }
    });
    
    if (result.code === 0) {
      onData(`\r\n✨ Deployment completed successfully! Commit: ${commitHash || 'Unknown'}\r\n`);
      return { ok: true, commitHash, output: result.output };
    } else {
      onData(`\r\n❌ Deployment failed with exit code ${result.code}.\r\n`);
      return { ok: false, error: `Command chain exited with code ${result.code}`, output: result.output };
    }
  } catch (e) {
    finishDeployJob(job, { error: errMsg(e) });
    onData(`\r\n❌ Deployment exception: ${errMsg(e)}\r\n`);
    return { ok: false, error: errMsg(e) };
  } finally {
    stopKeepAlive();
  }
});

ipcMain.handle('server:rollback-deploy', async (_, { connection, shellId, projectDir, commitHash, restartType, serviceName, proxy }) => {
  const serverId = connection.id;
  const serverName = connection.name;
  
  const cmds = [];
  cmds.push(`echo "🔄 Starting rollback process..."`);
  cmds.push(`git checkout "${commitHash}"`);
  
  if (restartType === 'pm2') {
    cmds.push(`pm2 restart "${serviceName || 'app'}"`);
  } else if (restartType === 'systemd') {
    cmds.push(`sudo systemctl restart "${serviceName || 'app'}" || systemctl restart "${serviceName || 'app'}"`);
  }
  
  const fullCommand = cmds.join(' && ');
  const timestamp = new Date().toISOString();
  
  const onData = (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('shell-output', { shellId, data: data.replace(/\r?\n/g, '\r\n') });
    }
  };
  
  try {
    let result;
    let workDir = projectDir;
    
    if (isLocalWorkspace(connection)) {
      const root = ensureLocalWorkspace(connection);
      workDir = projectDir && projectDir.trim() && projectDir !== '.' ? resolveDummyPath(connection, projectDir) : root;
      result = await execLocalCommandStream(fullCommand, workDir, onData);
    } else {
      const conn = await getOrCreateConnection(connection, proxy);
      result = await execCommandStream(conn, fullCommand, projectDir, onData);
    }
    
    const status = result.code === 0 ? 'success' : 'failure';
    const triggeredCommand = `Rollback to ${commitHash}`;
    
    db.run(`
      INSERT INTO deployment_history (serverId, serverName, projectDir, branch, commitHash, triggeredCommand, status, output, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [serverId, serverName, projectDir, 'rollback', commitHash, triggeredCommand, status, result.output, timestamp], (err) => {
      if (err) {
        log('SQLite save deployment_history rollback error', { error: err.message });
      }
    });
    
    if (result.code === 0) {
      onData(`\r\n✨ Rollback successful! Switched to commit: ${commitHash}\r\n`);
      return { ok: true };
    } else {
      onData(`\r\n❌ Rollback failed with exit code ${result.code}.\r\n`);
      return { ok: false, error: `Rollback command exited with code ${result.code}` };
    }
  } catch (e) {
    onData(`\r\n❌ Rollback exception: ${errMsg(e)}\r\n`);
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('server:get-deploy-history', async (_, { serverId, projectDir }) => {
  return new Promise((resolve) => {
    db.all(`
      SELECT * FROM deployment_history 
      WHERE serverId = ? AND projectDir = ? 
      ORDER BY id DESC 
      LIMIT 100
    `, [serverId, projectDir], (err, rows) => {
      if (err) {
        log('SQLite select deployment_history error', { error: err.message });
        resolve([]);
      } else {
        resolve(rows || []);
      }
    });
  });
});

ipcMain.handle('snippets:get', async () => {
  return new Promise((resolve) => {
    if (!db) {
      resolve([]);
      return;
    }
    db.all('SELECT * FROM terminal_snippets ORDER BY title ASC', (err, rows) => {
      if (err) {
        log('SQLite select terminal_snippets error', { error: err.message });
        resolve([]);
      } else {
        resolve(rows || []);
      }
    });
  });
});

ipcMain.handle('snippets:save', async (_, { id, title, description, command }) => {
  const timestamp = new Date().toISOString();
  return new Promise((resolve) => {
    if (!db) {
      resolve({ ok: false, error: 'Database not initialized' });
      return;
    }
    if (id) {
      db.run(
        'UPDATE terminal_snippets SET title = ?, description = ?, command = ?, timestamp = ? WHERE id = ?',
        [title, description, command, timestamp, id],
        function (err) {
          if (err) {
            log('SQLite update snippet error', { error: err.message });
            resolve({ ok: false, error: err.message });
          } else {
            resolve({ ok: true, id });
          }
        }
      );
    } else {
      db.run(
        'INSERT INTO terminal_snippets (title, description, command, timestamp) VALUES (?, ?, ?, ?)',
        [title, description, command, timestamp],
        function (err) {
          if (err) {
            log('SQLite insert snippet error', { error: err.message });
            resolve({ ok: false, error: err.message });
          } else {
            resolve({ ok: true, id: this.lastID });
          }
        }
      );
    }
  });
});

ipcMain.handle('snippets:delete', async (_, { id }) => {
  return new Promise((resolve) => {
    if (!db) {
      resolve({ ok: false, error: 'Database not initialized' });
      return;
    }
    db.run('DELETE FROM terminal_snippets WHERE id = ?', [id], function (err) {
      if (err) {
        log('SQLite delete snippet error', { error: err.message });
        resolve({ ok: false, error: err.message });
      } else {
        resolve({ ok: true });
      }
    });
  });
});

// ── Scheduled Commands ──────────────────────────────────────────────────
// Bookkeeping only (SQLite CRUD). The actual one-time OS-level job
// (self-deleting crontab line / schtasks task) is built and installed by the
// renderer via the existing `server:run-command` IPC — same as how
// ServerToolsView.tsx's crontab editor already builds shell command strings
// client-side. This keeps the "how to build a cron line for this OS" logic
// in one place (the renderer) instead of duplicated between main and preload.
ipcMain.handle('schedule:list', async (_, { serverId } = {}) => {
  return new Promise((resolve) => {
    if (!db) {
      resolve([]);
      return;
    }
    const sql = serverId
      ? 'SELECT * FROM scheduled_commands WHERE serverId = ? ORDER BY runAt ASC'
      : 'SELECT * FROM scheduled_commands ORDER BY runAt ASC';
    const params = serverId ? [serverId] : [];
    db.all(sql, params, (err, rows) => {
      if (err) {
        log('SQLite select scheduled_commands error', { error: err.message });
        resolve([]);
      } else {
        resolve(rows || []);
      }
    });
  });
});

ipcMain.handle('schedule:create', async (_, { serverId, serverName, command, runAt, marker, logPath }) => {
  const createdAt = new Date().toISOString();
  return new Promise((resolve) => {
    if (!db) {
      resolve({ ok: false, error: 'Database not initialized' });
      return;
    }
    db.run(
      'INSERT INTO scheduled_commands (serverId, serverName, command, runAt, marker, status, logPath, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [serverId, serverName, command, runAt, marker, 'scheduled', logPath || null, createdAt],
      function (err) {
        if (err) {
          log('SQLite insert scheduled_commands error', { error: err.message });
          resolve({ ok: false, error: err.message });
        } else {
          resolve({ ok: true, id: this.lastID });
        }
      }
    );
  });
});

ipcMain.handle('schedule:update-status', async (_, { id, status }) => {
  return new Promise((resolve) => {
    if (!db) {
      resolve({ ok: false, error: 'Database not initialized' });
      return;
    }
    db.run('UPDATE scheduled_commands SET status = ? WHERE id = ?', [status, id], function (err) {
      if (err) {
        log('SQLite update scheduled_commands error', { error: err.message });
        resolve({ ok: false, error: err.message });
      } else {
        resolve({ ok: true });
      }
    });
  });
});

ipcMain.handle('schedule:delete', async (_, { id }) => {
  return new Promise((resolve) => {
    if (!db) {
      resolve({ ok: false, error: 'Database not initialized' });
      return;
    }
    db.run('DELETE FROM scheduled_commands WHERE id = ?', [id], function (err) {
      if (err) {
        log('SQLite delete scheduled_commands error', { error: err.message });
        resolve({ ok: false, error: err.message });
      } else {
        resolve({ ok: true });
      }
    });
  });
});

ipcMain.handle('app:open-devtools', async () => {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.openDevTools();
      return { ok: true };
    }
    return { ok: false, error: 'Main window is not available' };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('app:inspect-element', async (_event, opts) => {
  try {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    if (win && !win.isDestroyed()) {
      win.webContents.inspectElement(opts?.x || 0, opts?.y || 0);
      return { ok: true };
    }
    return { ok: false, error: 'Window is not available' };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('app:get-log-file-path', async () => {
  try {
    return getLogPath();
  } catch (e) {
    return '';
  }
});

ipcMain.handle('app:read-log-file', async () => {
  try {
    const logPath = getLogPath();
    if (fs.existsSync(logPath)) {
      const stats = fs.statSync(logPath);
      const maxSize = 256 * 1024; // 256KB limit to keep it fast
      if (stats.size > maxSize) {
        const fd = fs.openSync(logPath, 'r');
        const buffer = Buffer.alloc(maxSize);
        fs.readSync(fd, buffer, 0, maxSize, stats.size - maxSize);
        fs.closeSync(fd);
        return { ok: true, content: '... [Truncated due to size, showing last 256KB] ...\n' + buffer.toString('utf8') };
      }
      return { ok: true, content: fs.readFileSync(logPath, 'utf8') };
    }
    return { ok: true, content: 'No log file found.' };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

ipcMain.handle('app:clear-log-file', async () => {
  try {
    const logPath = getLogPath();
    fs.writeFileSync(logPath, '', 'utf8');
    log('Log file cleared');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

// ----- Database Tunneling and Queries Handling -----
const activeDbConnections = new Map(); // serverId -> { tunnelServer, dbClient, dbType, localPort, databaseName }
const net = require('net');

function createTunnel(sshConn, remoteHost, remotePort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      sshConn.forwardOut(
        '127.0.0.1', 
        server.address().port, 
        remoteHost, 
        remotePort, 
        (err, stream) => {
          if (err) {
            log('Tunnel forwarding error', { error: err.message });
            socket.destroy();
            return;
          }
          socket.pipe(stream).pipe(socket);
          
          socket.on('error', (e) => {
            log('Tunnel socket error', { error: e.message });
            stream.destroy();
          });
          stream.on('error', (e) => {
            log('Tunnel stream error', { error: e.message });
            socket.destroy();
          });
        }
      );
    });

    server.listen(0, '127.0.0.1', () => {
      resolve(server);
    });

    server.on('error', (err) => {
      reject(err);
    });
  });
}

async function closeDbConnection(serverId) {
  const connInfo = activeDbConnections.get(serverId);
  if (!connInfo) return;

  log('Closing database connection and tunnel', { serverId, dbType: connInfo.dbType });
  
  try {
    if (connInfo.sqliteDb) {
      await new Promise((resolve) => connInfo.sqliteDb.close(() => resolve()));
    }
    if (connInfo.localTmp) {
      try { fs.unlinkSync(connInfo.localTmp); } catch (_) {}
    }
  } catch (e) {
    log('Error closing SQLite local db', { serverId, error: e.message });
  }

  try {
    if (connInfo.dbClient) {
      if (connInfo.dbType === 'mysql') {
        await connInfo.dbClient.end();
      } else if (connInfo.dbType === 'postgres') {
        await connInfo.dbClient.end();
      } else if (connInfo.dbType === 'redis') {
        connInfo.dbClient.disconnect();
      }
    }
  } catch (e) {
    log('Error closing DB client', { serverId, error: e.message });
  }

  try {
    if (connInfo.tunnelServer) {
      await new Promise((resolve) => {
        connInfo.tunnelServer.close(() => resolve());
      });
    }
  } catch (e) {
    log('Error closing tunnel TCP server', { serverId, error: e.message });
  }

  activeDbConnections.delete(serverId);
}

async function runSqliteCommand(sshConn, filePath, args) {
  const escapedPath = filePath.replace(/'/g, "'\\''");
  const escapedArgs = args.map(a => `'${a.replace(/'/g, "'\\''")}'`).join(' ');
  return new Promise((resolve, reject) => {
    sshConn.exec(`sqlite3 '${escapedPath}' ${escapedArgs} 2>&1`, (err, stream) => {
      if (err) { reject(err); return; }
      let stdout = '';
      let stderr = '';
      stream.on('data', (d) => { stdout += d.toString(); });
      stream.stderr.on('data', (d) => { stderr += d.toString(); });
      stream.on('close', (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(stderr || stdout || `sqlite3 exited with code ${code}`));
      });
    });
  });
}

ipcMain.handle('database:connect', async (_, { connection, proxy, dbType, config }) => {
  const serverId = connection.id;
  await closeDbConnection(serverId);

  try {
    if (isLocalWorkspace(connection)) {
      if (dbType === 'sqlite') {
        const filePath = config.filePath;
        if (!filePath) return { ok: false, error: 'SQLite file path is required' };
        const sqlite3 = require('sqlite3').verbose();
        const sqliteDb = await new Promise((resolve, reject) => {
          const db = new sqlite3.Database(filePath, (err) => err ? reject(err) : resolve(db));
        });
        activeDbConnections.set(serverId, {
          dbType: 'sqlite',
          filePath,
          sqliteDb,
          connection,
          proxy,
        });
        return { ok: true, localPort: 0 };
      }

      let dbClient = null;
      if (dbType === 'mysql') {
        const mysql = require('mysql2/promise');
        dbClient = await mysql.createConnection({
          host: config.host || '127.0.0.1',
          port: Number(config.port) || 3306,
          user: config.username,
          password: config.password,
          database: config.database,
          connectTimeout: 10000,
        });
        await dbClient.query('SELECT 1');
      } else if (dbType === 'postgres') {
        const { Client: PgClient } = require('pg');
        dbClient = new PgClient({
          host: config.host || '127.0.0.1',
          port: Number(config.port) || 5432,
          user: config.username,
          password: config.password,
          database: config.database,
          connectionTimeoutMillis: 10000,
        });
        await dbClient.connect();
        await dbClient.query('SELECT 1');
      } else if (dbType === 'redis') {
        const Redis = require('ioredis');
        dbClient = new Redis({
          host: config.host || '127.0.0.1',
          port: Number(config.port) || 6379,
          password: config.password || undefined,
          db: Number(config.database) || 0,
          connectTimeout: 10000,
          lazyConnect: true,
        });
        await dbClient.connect();
        await dbClient.ping();
      }

      activeDbConnections.set(serverId, {
        dbClient,
        dbType,
        localPort: Number(config.port) || 0,
        databaseName: config.database || (dbType === 'redis' ? '0' : 'database'),
        username: config.username,
        password: config.password,
        remoteHost: config.host || '127.0.0.1',
        remotePort: Number(config.port) || 0,
        connection,
        proxy,
      });
      return { ok: true, localPort: Number(config.port) || 0 };
    }

    const sshConn = await getOrCreateConnection(connection, proxy);

    if (dbType === 'sqlite') {
      const filePath = config.filePath;
      if (!filePath) {
        return { ok: false, error: 'SQLite file path is required' };
      }
      // Download remote .db file to a local temp path and open with local sqlite3 module
      const os = require('os');
      const localTmp = path.join(os.tmpdir(), `serop-sqlite-${serverId}-${Date.now()}.db`);
      const sftp = await openSftp(sshConn);
      await new Promise((resolve, reject) => {
        sftp.fastGet(filePath, localTmp, (err) => err ? reject(err) : resolve());
      });
      sftp.end();

      const sqlite3 = require('sqlite3').verbose();
      const sqliteDb = await new Promise((resolve, reject) => {
        const db = new sqlite3.Database(localTmp, (err) => err ? reject(err) : resolve(db));
      });

      activeDbConnections.set(serverId, {
        dbType: 'sqlite',
        filePath,
        localTmp,
        sqliteDb,
        sshConn,
        connection,
        proxy,
      });

      log('SQLite database opened via SFTP', { serverId, filePath, localTmp });
      return { ok: true, localPort: 0 };
    }

    const remoteHost = config.host || '127.0.0.1';
    let defaultPort = 3306;
    if (dbType === 'postgres') defaultPort = 5432;
    else if (dbType === 'redis') defaultPort = 6379;
    const remotePort = Number(config.port) || defaultPort;

    const tunnelServer = await createTunnel(sshConn, remoteHost, remotePort);
    const localPort = tunnelServer.address().port;

    let dbClient = null;
    
    if (dbType === 'mysql') {
      const mysql = require('mysql2/promise');
      dbClient = await mysql.createConnection({
        host: '127.0.0.1',
        port: localPort,
        user: config.username,
        password: config.password,
        database: config.database,
        connectTimeout: 10000,
      });
      await dbClient.query('SELECT 1');
      
    } else if (dbType === 'postgres') {
      const { Client: PgClient } = require('pg');
      dbClient = new PgClient({
        host: '127.0.0.1',
        port: localPort,
        user: config.username,
        password: config.password,
        database: config.database,
        connectionTimeoutMillis: 10000,
      });
      await dbClient.connect();
      await dbClient.query('SELECT 1');
      
    } else if (dbType === 'redis') {
      const Redis = require('ioredis');
      dbClient = new Redis({
        host: '127.0.0.1',
        port: localPort,
        password: config.password || undefined,
        db: Number(config.database) || 0,
        connectTimeout: 10000,
        lazyConnect: true,
      });
      await dbClient.connect();
      await dbClient.ping();
    } else {
      throw new Error(`Unsupported database type: ${dbType}`);
    }

    activeDbConnections.set(serverId, {
      tunnelServer,
      dbClient,
      dbType,
      localPort,
      databaseName: config.database || (dbType === 'redis' ? '0' : 'database'),
      username: config.username,
      password: config.password,
      remoteHost: config.host || '127.0.0.1',
      remotePort,
      connection,
      proxy,
    });

    log('Database connection and tunnel established', { serverId, dbType, localPort });
    return { ok: true, localPort };

  } catch (err) {
    log('Database connection failed', { serverId, error: err.message });
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('database:disconnect', async (_, { serverId }) => {
  await closeDbConnection(serverId);
  return { ok: true };
});

ipcMain.handle('database:query', async (_, { serverId, query }) => {
  const connInfo = activeDbConnections.get(serverId);
  if (!connInfo) {
    return { ok: false, error: 'No active database connection' };
  }

  try {
    const { dbType } = connInfo;
    
    if (dbType === 'mysql') {
      if (!connInfo.dbClient) return { ok: false, error: 'DB client not available' };
      const [rows] = await connInfo.dbClient.query(query);
      return { ok: true, result: rows };
      
    } else if (dbType === 'postgres') {
      if (!connInfo.dbClient) return { ok: false, error: 'DB client not available' };
      const res = await connInfo.dbClient.query(query);
      return { ok: true, result: res.rows };
      
    } else if (dbType === 'redis') {
      if (!connInfo.dbClient) return { ok: false, error: 'DB client not available' };
      const parts = query.trim().split(/\s+/);
      const cmd = parts[0];
      const args = parts.slice(1);
      const res = await connInfo.dbClient.call(cmd, ...args);
      return { ok: true, result: res };

    } else if (dbType === 'sqlite') {
      const rows = await new Promise((resolve, reject) => {
        connInfo.sqliteDb.all(query, [], (err, rows) => err ? reject(err) : resolve(rows));
      });
      return { ok: true, result: rows || [] };
    }
    
    return { ok: false, error: `Unknown database type: ${dbType}` };
  } catch (err) {
    log('Database query execution error', { serverId, error: err.message });
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('database:get-schema', async (_, { serverId }) => {
  const connInfo = activeDbConnections.get(serverId);
  if (!connInfo) {
    return { ok: false, error: 'No active database connection' };
  }

  try {
    const { dbType } = connInfo;
    
    if (dbType === 'mysql') {
      if (!connInfo.dbClient) return { ok: false, error: 'DB client not available' };
      const [tablesRows] = await connInfo.dbClient.query('SHOW TABLES');
      const tables = tablesRows.map(row => Object.values(row)[0]);
      return { ok: true, tables };
      
    } else if (dbType === 'postgres') {
      if (!connInfo.dbClient) return { ok: false, error: 'DB client not available' };
      const res = await connInfo.dbClient.query(`
        SELECT table_name 
        FROM information_schema.tables 
        WHERE table_schema = 'public' 
        ORDER BY table_name;
      `);
      const tables = res.rows.map(row => row.table_name);
      return { ok: true, tables };
      
    } else if (dbType === 'redis') {
      if (!connInfo.dbClient) return { ok: false, error: 'DB client not available' };
      const keys = await connInfo.dbClient.call('KEYS', '*');
      return { ok: true, keys: keys || [] };

    } else if (dbType === 'sqlite') {
      const rows = await new Promise((resolve, reject) => {
        connInfo.sqliteDb.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name", [], (err, r) => err ? reject(err) : resolve(r));
      });
      return { ok: true, tables: rows.map(r => r.name) };
    }
    
    return { ok: false, error: `Unknown database type: ${dbType}` };
  } catch (err) {
    log('Database schema fetch error', { serverId, error: err.message });
    return { ok: false, error: err.message || String(err) };
  }
});

function sqlComment(text) {
  return `-- ${String(text).replace(/\r?\n/g, ' ')}\n`;
}

function timestampForFilename() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function mysqlIdent(name) {
  return `\`${String(name).replace(/`/g, '``')}\``;
}

function pgIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function sqlValue(value, dialect) {
  if (value === null || value === undefined) return 'NULL';
  if (Buffer.isBuffer(value)) {
    const hex = value.toString('hex');
    return dialect === 'postgres' ? `decode('${hex}', 'hex')` : `X'${hex}'`;
  }
  if (value instanceof Date) return `'${value.toISOString().replace(/'/g, "''")}'`;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return dialect === 'postgres' ? (value ? 'TRUE' : 'FALSE') : (value ? '1' : '0');
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `'${str.replace(/'/g, "''")}'`;
}

async function mysqlTables(dbClient) {
  const [rows] = await dbClient.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
  return rows.map((row) => Object.values(row)[0]).filter(Boolean);
}

async function exportMysqlSchema(dbClient, tables) {
  const chunks = [];
  for (const table of tables) {
    const [rows] = await dbClient.query(`SHOW CREATE TABLE ${mysqlIdent(table)}`);
    const createSql = rows?.[0]?.['Create Table'];
    if (createSql) chunks.push(`${createSql};\n`);
  }
  return chunks.join('\n');
}

async function exportMysqlData(dbClient, tables) {
  const chunks = [];
  for (const table of tables) {
    const [rows] = await dbClient.query(`SELECT * FROM ${mysqlIdent(table)}`);
    chunks.push(sqlComment(`Data for ${table}`));
    if (!rows.length) {
      chunks.push('\n');
      continue;
    }
    for (const row of rows) {
      const columns = Object.keys(row);
      const names = columns.map(mysqlIdent).join(', ');
      const values = columns.map((column) => sqlValue(row[column], 'mysql')).join(', ');
      chunks.push(`INSERT INTO ${mysqlIdent(table)} (${names}) VALUES (${values});\n`);
    }
    chunks.push('\n');
  }
  return chunks.join('');
}

async function pgTables(dbClient) {
  const res = await dbClient.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name;
  `);
  return res.rows.map((row) => row.table_name);
}

async function exportPostgresSequences(dbClient) {
  const chunks = [];
  let rows;
  try {
    const res = await dbClient.query(`
      SELECT sequence_name, data_type, start_value, increment, minimum_value, maximum_value, cycle_option
      FROM information_schema.sequences
      WHERE sequence_schema = 'public'
      ORDER BY sequence_name
    `);
    rows = res.rows;
  } catch (_) {
    try {
      const res = await dbClient.query(`
        SELECT
          c.relname AS sequence_name,
          'bigint' AS data_type,
          s.seqstart AS start_value,
          s.seqincrement AS increment,
          s.seqmin AS minimum_value,
          s.seqmax AS maximum_value,
          CASE s.seqcycle WHEN true THEN 'YES' ELSE 'NO' END AS cycle_option
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_sequence s ON s.seqrelid = c.oid
        WHERE c.relkind = 'S' AND n.nspname = 'public'
        ORDER BY c.relname
      `);
      rows = res.rows;
    } catch (_2) {
      const res = await dbClient.query(
        `SELECT relname FROM pg_class WHERE relkind = 'S' AND relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public') ORDER BY relname`
      );
      rows = res.rows.map((r) => ({ sequence_name: r.relname, data_type: 'bigint', start_value: 1, increment: 1, minimum_value: 1, maximum_value: 9223372036854775807, cycle_option: 'NO' }));
    }
  }
  for (const seq of rows) {
    const seqName = pgIdent(seq.sequence_name);
    const seqType = seq.data_type === 'bigint' ? 'BIGINT' : (seq.data_type || '').includes('bigint') ? 'BIGINT' : 'INTEGER';
    chunks.push(
      `CREATE SEQUENCE ${pgIdent('public')}.${seqName} AS ${seqType} START WITH ${seq.start_value} INCREMENT BY ${seq.increment} MINVALUE ${seq.minimum_value} MAXVALUE ${seq.maximum_value} ${seq.cycle_option === 'YES' ? 'CYCLE' : 'NO CYCLE'};\n`
    );
  }
  if (chunks.length) chunks.unshift('\n');
  return chunks.join('');
}

async function exportPostgresEnums(dbClient) {
  const rows = [];
  try {
    const res = await dbClient.query(`
      SELECT t.typname AS enum_name, n.nspname AS enum_schema, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS enum_values
      FROM pg_type t
      JOIN pg_enum e ON t.oid = e.enumtypid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
      WHERE t.oid IN (
        SELECT a.atttypid
        FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace n2 ON n2.oid = c.relnamespace
        WHERE n2.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
      )
      GROUP BY t.typname, n.nspname
      ORDER BY n.nspname, t.typname
    `);
    rows.push(...res.rows);
  } catch (_) {}
  if (!rows.length) return '';
  const chunks = [];
  for (const r of rows) {
    let arr = r.enum_values;
    if (!arr) continue;
    if (typeof arr === 'string') {
      arr = arr.replace(/^{|}$/g, '').split(',').filter(Boolean);
    }
    if (!Array.isArray(arr) || !arr.length) continue;
    const vals = arr.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(', ');
    chunks.push(`CREATE TYPE ${pgIdent(r.enum_schema)}.${pgIdent(r.enum_name)} AS ENUM (${vals});\n`);
  }
  chunks.push('\n');
  return chunks.join('');
}

async function exportPostgresSchema(dbClient, tables) {
  const enumsOut = await exportPostgresEnums(dbClient);
  const tablesOut = [];
  const pkUniqueConstraints = [];
  const otherConstraints = [];
  const indexesOut = [];

  for (const table of tables) {
    const columns = await dbClient.query(`
      SELECT
        a.attname AS column_name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
        a.attnotnull AS not_null,
        pg_get_expr(d.adbin, d.adrelid) AS column_default
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE n.nspname = 'public'
        AND c.relname = $1
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY a.attnum;
    `, [table]);

    const columnDefs = columns.rows.map((column) => {
      const parts = [`  ${pgIdent(column.column_name)}`, column.data_type];
      if (column.column_default) parts.push(`DEFAULT ${column.column_default}`);
      if (column.not_null) parts.push('NOT NULL');
      return parts.join(' ');
    });

    tablesOut.push(`CREATE TABLE ${pgIdent('public')}.${pgIdent(table)} (\n${columnDefs.join(',\n')}\n);\n`);

    const constraints = await dbClient.query(`
      SELECT conname, contype, pg_get_constraintdef(oid) AS definition
      FROM pg_catalog.pg_constraint
      WHERE conrelid = (
        SELECT c.oid
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = $1
      )
      ORDER BY conname;
    `, [table]);

    for (const constraint of constraints.rows) {
      const line = `ALTER TABLE ONLY ${pgIdent('public')}.${pgIdent(table)} ADD CONSTRAINT ${pgIdent(constraint.conname)} ${constraint.definition};\n`;
      if (constraint.contype === 'p' || constraint.contype === 'u') {
        pkUniqueConstraints.push(line);
      } else {
        otherConstraints.push(line);
      }
    }

    const indexes = await dbClient.query(`
      SELECT indexname, indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = $1
        AND indexname NOT IN (
          SELECT conname
          FROM pg_catalog.pg_constraint
          WHERE conrelid = (
            SELECT c.oid
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = $2
          )
        )
      ORDER BY indexname;
    `, [table, table]);

    for (const index of indexes.rows) {
      indexesOut.push(`${index.indexdef};\n`);
    }
  }

  tablesOut.push('\n');
  pkUniqueConstraints.push('\n');
  otherConstraints.push('\n');
  indexesOut.push('\n');

  return enumsOut + tablesOut.join('') + pkUniqueConstraints.join('') + otherConstraints.join('') + indexesOut.join('');
}

async function pgTopologicalSort(dbClient, tables) {
  const sorted = [];
  const visited = {};
  const inProgress = {};
  const adj = {};

  for (const t of tables) adj[t] = [];

  try {
    const res = await dbClient.query(`
      SELECT
        cl.relname AS source_table,
        cr.relname AS target_table
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class cl ON cl.oid = c.conrelid
      JOIN pg_catalog.pg_class cr ON cr.oid = c.confrelid
      JOIN pg_catalog.pg_namespace nl ON nl.oid = cl.relnamespace
      JOIN pg_catalog.pg_namespace nr ON nr.oid = cr.relnamespace
      WHERE c.contype = 'f'
        AND nl.nspname = 'public'
        AND nr.nspname = 'public'
    `);
    for (const row of res.rows) {
      if (adj[row.source_table]) adj[row.source_table].push(row.target_table);
    }
  } catch (_) {}

  function dfs(table) {
    if (visited[table]) return;
    if (inProgress[table]) return;
    inProgress[table] = true;
    for (const dep of (adj[table] || [])) {
      if (!visited[dep]) dfs(dep);
    }
    visited[table] = true;
    sorted.push(table);
  }

  for (const t of tables) {
    if (!visited[t]) dfs(t);
  }

  for (const t of tables) {
    if (!sorted.includes(t)) sorted.push(t);
  }

  return sorted;
}

async function exportPostgresData(dbClient, tables) {
  const ordered = await pgTopologicalSort(dbClient, tables);
  const chunks = [];
  for (const table of ordered) {
    const res = await dbClient.query(`SELECT * FROM ${pgIdent('public')}.${pgIdent(table)}`);
    chunks.push(sqlComment(`Data for public.${table}`));
    if (!res.rows.length) {
      chunks.push('\n');
      continue;
    }
    for (const row of res.rows) {
      const columns = Object.keys(row);
      const names = columns.map(pgIdent).join(', ');
      const values = columns.map((column) => sqlValue(row[column], 'postgres')).join(', ');
      chunks.push(`INSERT INTO ${pgIdent('public')}.${pgIdent(table)} (${names}) VALUES (${values});\n`);
    }
    chunks.push('\n');
  }
  return chunks.join('');
}

function buildDockerDumpCommand(images, dumpTool, mode, dbName, user, pass) {
  const modeFlag = dumpTool === 'pg_dump'
    ? (mode === 'schema' ? '--schema-only' : mode === 'data' ? '--data-only' : '')
    : (mode === 'schema' ? '--no-data' : mode === 'data' ? '--no-create-info' : '');
  const escape = (s) => String(s || '').replace(/'/g, "'\\''");
  const imgFilter = images.split(',').map((i) => `--filter "ancestor=${i.trim()}"`).join(' ');
  if (dumpTool === 'pg_dump') {
    return `C=$(docker ps -q ${imgFilter} --filter "status=running" --format "{{.Names}}" 2>/dev/null | head -1); if [ -n "$C" ]; then docker exec "$C" pg_dump -U '${escape(user)}' -d '${escape(dbName)}' --no-owner --no-acl ${modeFlag} 2>/dev/null; fi`;
  } else {
    return `C=$(docker ps -q ${imgFilter} --filter "status=running" --format "{{.Names}}" 2>/dev/null | head -1); if [ -n "$C" ]; then docker exec "$C" mysqldump -u '${escape(user)}' -p'${escape(pass)}' '${escape(dbName)}' --skip-comments --no-tablespaces --skip-add-drop-table --skip-add-locks ${modeFlag} 2>/dev/null; fi`;
  }
}

ipcMain.handle('database:export-sql', async (_, { serverId, mode }) => {
  const connInfo = activeDbConnections.get(serverId);
  if (!connInfo) {
    return { ok: false, error: 'No active database connection' };
  }

  // SQLite: generate SQL export from local copy of the db
  if (connInfo.dbType === 'sqlite') {
    try {
      const sqliteDb = connInfo.sqliteDb;
      const dbAll = (q) => new Promise((res, rej) => sqliteDb.all(q, [], (e, r) => e ? rej(e) : res(r)));

      const schemaRows = await dbAll("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rootpage");
      const schemaSql = schemaRows.map(r => r.sql + ';').join('\n');

      let dataSql = '';
      if (mode !== 'schema') {
        const tables = await dbAll("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
        for (const { name } of tables) {
          const rows = await dbAll(`SELECT * FROM "${name.replace(/"/g, '""')}"`);
          for (const row of rows) {
            const cols = Object.keys(row).map(c => `"${c.replace(/"/g, '""')}"`).join(', ');
            const vals = Object.values(row).map(v => v === null ? 'NULL' : typeof v === 'number' ? v : `'${String(v).replace(/'/g, "''")}'`).join(', ');
            dataSql += `INSERT INTO "${name.replace(/"/g, '""')}" (${cols}) VALUES (${vals});\n`;
          }
        }
      }

      const sql = mode === 'schema' ? schemaSql : mode === 'data' ? dataSql : schemaSql + '\n' + dataSql;
      const safeBase = connInfo.filePath.split('/').pop().replace(/[^a-z0-9_.-]+/gi, '_') || 'sqlite';
      const filename = `${safeBase}-${mode}-${timestampForFilename()}.sql`;
      return { ok: true, sql, filename };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  }

  if (!connInfo.dbClient) {
    return { ok: false, error: 'No active database connection' };
  }

  try {
    const { dbClient, dbType, databaseName, localPort, username, password } = connInfo;
    if (dbType === 'redis') {
      return { ok: false, error: 'Redis does not support .sql schema or data exports.' };
    }
    if (mode !== 'schema' && mode !== 'data' && mode !== 'full') {
      return { ok: false, error: 'Unknown export mode' };
    }

    const safeDbName = String(databaseName || 'database').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || 'database';
    const header = [
      `-- Server Operator ${mode} export`,
      `-- Database: ${databaseName || 'database'}`,
      `-- Engine: ${dbType}`,
      `-- Generated: ${new Date().toISOString()}`,
      '',
    ].join('\n');

    let body = '';
    let toolOk = false;

    // 1. Try remote docker exec dump via SSH
    try {
      const dumpCmd = dbType === 'postgres'
        ? buildDockerDumpCommand('postgres', 'pg_dump', mode, databaseName, username, password)
        : buildDockerDumpCommand('mysql,mariadb', 'mysqldump', mode, databaseName, username, password);
      if (dumpCmd) {
        const sshConn = await getOrCreateConnection(connection, proxy);
        if (sshConn) {
          const execResult = await execCommand(sshConn, dumpCmd, '');
          if (execResult.code === 0 && execResult.stdout && execResult.stdout.trim().length > 100) {
            body = execResult.stdout;
            toolOk = true;
            log('Export via SSH docker exec succeeded', { serverId, dbType });
          }
        }
      }
    } catch (e) {
      log('SSH docker export failed, trying local tools', { serverId, error: e.message });
    }

    // 2. Try local pg_dump / mysqldump
    if (!toolOk && dbType === 'postgres') {
      try {
        const pgDumpArgs = [
          '-h', '127.0.0.1',
          '-p', String(localPort),
          '-U', username,
          '-d', databaseName,
          '--no-owner',
          '--no-acl',
        ];
        if (mode === 'schema') pgDumpArgs.push('--schema-only');
        else if (mode === 'data') pgDumpArgs.push('--data-only');
        const env = { ...process.env, PGPASSWORD: password || '' };
        const out = execSync('pg_dump', pgDumpArgs, { env, encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 });
        body = out;
        toolOk = true;
      } catch (e) {
        log('pg_dump not available locally', { serverId, error: e.message });
      }
    }
    if (!toolOk && dbType === 'mysql') {
      try {
        const myArgs = [
          '-h', '127.0.0.1',
          '-P', String(localPort),
          '-u', username,
          `-p${password || ''}`,
          databaseName,
          '--skip-comments',
          '--no-tablespaces',
          '--skip-add-drop-table',
          '--skip-add-locks',
          '--skip-set-charset',
        ];
        if (mode === 'schema') myArgs.push('--no-data');
        else if (mode === 'data') myArgs.push('--no-create-info');
        const out = execSync('mysqldump', myArgs, { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 });
        body = out;
        toolOk = true;
      } catch (e) {
        log('mysqldump not available locally', { serverId, error: e.message });
      }
    }

    // 3. Fallback to manual export
    if (!toolOk) {
      const tables = dbType === 'mysql' ? await mysqlTables(dbClient) : await pgTables(dbClient);
      if (dbType === 'mysql') {
        if (mode === 'schema') {
          body = await exportMysqlSchema(dbClient, tables);
        } else if (mode === 'data') {
          body = await exportMysqlData(dbClient, tables);
        } else {
          body = [
            await exportMysqlSchema(dbClient, tables),
            '\n',
            '-- Data export\n',
            await exportMysqlData(dbClient, tables),
          ].join('');
        }
      } else if (dbType === 'postgres') {
        if (mode === 'schema') {
          body = [
            await exportPostgresSequences(dbClient),
            await exportPostgresSchema(dbClient, tables),
          ].join('');
        } else if (mode === 'data') {
          body = await exportPostgresData(dbClient, tables);
        } else {
          body = [
            await exportPostgresSequences(dbClient),
            '\n',
            await exportPostgresSchema(dbClient, tables),
            '\n',
            '-- Data export\n',
            await exportPostgresData(dbClient, tables),
          ].join('');
        }
      }
    }

    return {
      ok: true,
      sql: header + '\n' + body,
      filename: `${safeDbName}-${mode}-${timestampForFilename()}.sql`,
    };
  } catch (err) {
    log('Database SQL export error', { serverId, error: err.message });
    return { ok: false, error: err.message || String(err) };
  }
});

function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let single = false;
  let double = false;
  let backtick = false;
  let lineComment = false;
  let blockComment = false;
  let dollarTag = null;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (lineComment) {
      current += ch;
      if (ch === '\n') lineComment = false;
      continue;
    }

    if (blockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += next;
        i++;
        blockComment = false;
      }
      continue;
    }

    if (dollarTag) {
      current += ch;
      if (sql.startsWith(dollarTag, i)) {
        current += dollarTag.slice(1);
        i += dollarTag.length - 1;
        dollarTag = null;
      }
      continue;
    }

    if (!single && !double && !backtick) {
      if (ch === '-' && next === '-') {
        current += ch + next;
        i++;
        lineComment = true;
        continue;
      }
      if (ch === '/' && next === '*') {
        current += ch + next;
        i++;
        blockComment = true;
        continue;
      }
      if (ch === '$') {
        const match = sql.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
        if (match) {
          dollarTag = match[0];
          current += dollarTag;
          i += dollarTag.length - 1;
          continue;
        }
      }
    }

    if (ch === "'" && !double && !backtick) {
      current += ch;
      if (single && next === "'") {
        current += next;
        i++;
      } else {
        single = !single;
      }
      continue;
    }

    if (ch === '"' && !single && !backtick) {
      current += ch;
      if (double && next === '"') {
        current += next;
        i++;
      } else {
        double = !double;
      }
      continue;
    }

    if (ch === '`' && !single && !double) {
      current += ch;
      backtick = !backtick;
      continue;
    }

    if (ch === ';' && !single && !double && !backtick) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      continue;
    }

    current += ch;
  }

  const trimmed = current.trim();
  if (trimmed) statements.push(trimmed);
  return statements;
}

function isSqlImportNoop(statement) {
  const compact = statement
    .replace(/--[^\n]*(?:\n|$)/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
  return !compact;
}

ipcMain.handle('database:import-sql', async (event, { serverId, sql }) => {
  const connInfo = activeDbConnections.get(serverId);
  if (!connInfo) {
    return { ok: false, error: 'No active database connection' };
  }

  let executed = 0;
  let lastStatement = '';

  try {
    const { dbClient, dbType } = connInfo;
    if (dbType === 'redis') {
      return { ok: false, error: 'Redis does not support .sql imports.' };
    }

    // SQLite: run statements on local db copy, then upload back to server
    if (dbType === 'sqlite') {
      const statements = splitSqlStatements(String(sql || '')).filter((s) => !isSqlImportNoop(s));
      if (!statements.length) return { ok: false, error: 'No SQL statements found in the selected file.' };
      event.sender.send('import-progress', { serverId, type: 'start', total: statements.length });
      for (const statement of statements) {
        lastStatement = statement.slice(0, 120);
        await new Promise((res, rej) => connInfo.sqliteDb.run(statement, [], (e) => e ? rej(e) : res()));
        executed++;
        if (executed % 50 === 0) event.sender.send('import-progress', { serverId, type: 'progress', executed, total: statements.length });
      }
      // Upload modified db back to server
      const sftp = await openSftp(connInfo.sshConn);
      await sftpFastPut(sftp, connInfo.localTmp, connInfo.filePath);
      sftp.end();
      event.sender.send('import-progress', { serverId, type: 'complete', executed });
      return { ok: true, statements: executed };
    }

    const statements = splitSqlStatements(String(sql || '')).filter((statement) => !isSqlImportNoop(statement));
    if (!statements.length) {
      return { ok: false, error: 'No SQL statements found in the selected file.' };
    }

    log('SQL import: executing', { serverId, totalStatements: statements.length });
    event.sender.send('import-progress', { serverId, type: 'start', total: statements.length });

    if (dbType === 'postgres') {
      await dbClient.query('SET session_replication_role = replica');
      await dbClient.query('BEGIN');
    }
    try {
      for (const statement of statements) {
        lastStatement = statement.slice(0, 120);
        await dbClient.query(statement);
        executed++;
        if (executed % 50 === 0) {
          log('SQL import progress', { serverId, executed, total: statements.length });
          event.sender.send('import-progress', { serverId, type: 'progress', executed, total: statements.length });
        }
      }
      if (dbType === 'postgres') await dbClient.query('COMMIT');
      log('SQL import: completed', { serverId, statements: executed });
      event.sender.send('import-progress', { serverId, type: 'complete', executed });
    } catch (err) {
      log('SQL import: statement failed', { serverId, executed, error: err.message, lastStatementLength: String(lastStatement || '').length });
      event.sender.send('import-progress', { serverId, type: 'error', error: err.message, lastStatement });
      if (dbType === 'postgres') {
        try { await dbClient.query('ROLLBACK'); } catch (_) {}
      }
      throw err;
    } finally {
      if (dbType === 'postgres') {
        try { await dbClient.query('SET session_replication_role = origin'); } catch (_) {}
      }
    }

    return { ok: true, statements: executed };
  } catch (err) {
    log('Database SQL import error', { serverId, error: err.message });
    return { ok: false, error: err.message || String(err), lastStatement };
  }
});

ipcMain.handle('database:import-sql-full', async (event, { serverId, sql }) => {
  const connInfo = activeDbConnections.get(serverId);
  if (!connInfo) {
    return { ok: false, error: 'No active database connection' };
  }

  let executed = 0;
  let lastStatement = '';

  try {
    const { dbClient, dbType, databaseName } = connInfo;
    if (dbType === 'redis') {
      return { ok: false, error: 'Redis does not support SQL imports.' };
    }

    // SQLite: drop all user tables, then replay statements on local db, upload back
    if (dbType === 'sqlite') {
      const dbRun = (q) => new Promise((res, rej) => connInfo.sqliteDb.run(q, [], (e) => e ? rej(e) : res()));
      const dbAll = (q) => new Promise((res, rej) => connInfo.sqliteDb.all(q, [], (e, r) => e ? rej(e) : res(r)));
      const existingTables = (await dbAll("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")).map(r => r.name);
      event.sender.send('import-progress', { serverId, type: 'start', stage: 'prepare' });
      for (const t of existingTables) {
        await dbRun(`DROP TABLE IF EXISTS "${t.replace(/"/g, '""')}"`);
      }
      const statements = splitSqlStatements(String(sql || '')).filter((s) => !isSqlImportNoop(s));
      if (!statements.length) return { ok: false, error: 'No SQL statements found in the selected file.' };
      event.sender.send('import-progress', { serverId, type: 'start', total: statements.length });
      for (const statement of statements) {
        lastStatement = statement.slice(0, 120);
        await dbRun(statement);
        executed++;
        if (executed % 50 === 0) event.sender.send('import-progress', { serverId, type: 'progress', executed, total: statements.length, lastStatement });
      }
      const sftp = await openSftp(connInfo.sshConn);
      await sftpFastPut(sftp, connInfo.localTmp, connInfo.filePath);
      sftp.end();
      event.sender.send('import-progress', { serverId, type: 'complete', executed });
      return { ok: true, statements: executed };
    }

    if (!dbClient) return { ok: false, error: 'No active database connection' };

    log('Full import started', { serverId, dbType });
    event.sender.send('import-progress', { serverId, type: 'start', stage: 'prepare' });

    if (dbType === 'mysql') {
      log('Full import: dropping all MySQL tables', { serverId });
      const [rows] = await dbClient.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
      const tableNames = rows.map((r) => Object.values(r)[0]).filter(Boolean);
      if (tableNames.length > 0) {
        await dbClient.query('SET FOREIGN_KEY_CHECKS = 0');
        for (const t of tableNames) {
          await dbClient.query(`DROP TABLE IF EXISTS \`${t}\``);
        }
        await dbClient.query('SET FOREIGN_KEY_CHECKS = 1');
      }
      log('Full import: tables dropped, starting import', { serverId });
    } else if (dbType === 'postgres') {
      log('Full import: DROP SCHEMA public CASCADE', { serverId });
      await dbClient.query('DROP SCHEMA public CASCADE');
      await dbClient.query('CREATE SCHEMA public');
      await dbClient.query('SET session_replication_role = replica');
      log('Full import: schema recreated, FK enforcement disabled', { serverId });
    }

    const statements = splitSqlStatements(String(sql || '')).filter((s) => !isSqlImportNoop(s));
    if (!statements.length) {
      log('Full import: no SQL statements found', { serverId });
      return { ok: false, error: 'No SQL statements found in the selected file.' };
    }

    log('Full import: executing', { serverId, totalStatements: statements.length });
    event.sender.send('import-progress', { serverId, type: 'start', total: statements.length });

    if (dbType === 'postgres') await dbClient.query('BEGIN');
    try {
      for (const statement of statements) {
        lastStatement = statement.slice(0, 120);
        await dbClient.query(statement);
        executed++;
        if (executed % 50 === 0) {
          log('Full import progress', { serverId, executed, total: statements.length });
          event.sender.send('import-progress', { serverId, type: 'progress', executed, total: statements.length, lastStatement });
        }
      }
      if (dbType === 'postgres') await dbClient.query('COMMIT');
      log('Full import: completed', { serverId, statements: executed });
      event.sender.send('import-progress', { serverId, type: 'complete', executed });
    } catch (err) {
      log('Full import: statement failed', { serverId, executed, error: err.message, lastStatementLength: String(lastStatement || '').length });
      event.sender.send('import-progress', { serverId, type: 'error', error: err.message, lastStatement });
      if (dbType === 'postgres') {
        try { await dbClient.query('ROLLBACK'); } catch (_) {}
      }
      throw err;
    } finally {
      if (dbType === 'postgres') {
        try { await dbClient.query('SET session_replication_role = origin'); } catch (_) {}
      }
    }

    return { ok: true, statements: executed };
  } catch (err) {
    log('Database full import error', { serverId, error: err.message });
    return { ok: false, error: err.message || String(err), lastStatement };
  }
});

function getFeaturesConfigPath() {
  try {
    return path.join(app.getPath('userData'), 'features.json');
  } catch (_) {
    return path.join(process.cwd(), 'features.json');
  }
}

// ── Generic port-forward tunnels (for RDP, VNC, etc.) ─────────────────────
const activeTunnels = new Map(); // tunnelId -> { server, serverId }

ipcMain.handle('tunnel:open', async (_, { connection, proxy, remoteHost, remotePort }) => {
  try {
    const sshConn = await getOrCreateConnection(connection, proxy);
    const server = await createTunnel(sshConn, remoteHost, Number(remotePort));
    const localPort = server.address().port;
    const tunnelId = `${connection.id}:${remoteHost}:${remotePort}`;
    activeTunnels.set(tunnelId, { server, serverId: connection.id });
    log('Port tunnel opened', { tunnelId, localPort });
    return { ok: true, localPort, tunnelId };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('tunnel:close', async (_, { tunnelId }) => {
  const t = activeTunnels.get(tunnelId);
  if (!t) return { ok: true };
  await new Promise((resolve) => t.server.close(() => resolve()));
  activeTunnels.delete(tunnelId);
  return { ok: true };
});

// API tester: requests go out from the main process, so there is no browser CORS and self-signed certs can be allowed.
ipcMain.handle('api:request', async (_, opts) => {
  const { method = 'GET', url, headers = {}, body, timeoutMs = 30000, allowInsecure = false } = opts || {};
  let u;
  try {
    u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
  } catch {
    return { ok: false, error: 'That URL does not look right. Start it with http:// or https://' };
  }
  const MAX = 5 * 1024 * 1024;
  const started = Date.now();
  return new Promise((resolve) => {
    const lib = u.protocol === 'https:' ? require('https') : http;
    const req = lib.request(u, { method, headers, rejectUnauthorized: !allowInsecure, timeout: timeoutMs }, (res) => {
      const chunks = [];
      let size = 0;
      let truncated = false;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX) { truncated = true; res.destroy(); return; }
        chunks.push(c);
      });
      const done = () => resolve({
        ok: true,
        status: res.statusCode,
        statusText: res.statusMessage || '',
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        size,
        truncated,
        ms: Date.now() - started,
      });
      res.on('end', done);
      res.on('close', () => { if (truncated) done(); });
    });
    req.on('timeout', () => req.destroy(new Error('No answer after ' + Math.round(timeoutMs / 1000) + ' seconds')));
    req.on('error', (e) => resolve({ ok: false, error: friendlyApiError(e), ms: Date.now() - started }));
    if (body && method !== 'GET' && method !== 'HEAD') req.write(body);
    req.end();
  });
});

function friendlyApiError(e) {
  const c = e && e.code;
  if (c === 'ECONNREFUSED') return 'Nothing is listening at that address. Is the app running, and is the port right?';
  if (c === 'ENOTFOUND') return 'Could not find that host. Check the spelling of the domain.';
  if (c === 'ECONNRESET') return 'The server closed the connection.';
  if (c === 'CERT_HAS_EXPIRED' || c === 'DEPTH_ZERO_SELF_SIGNED_CERT' || c === 'SELF_SIGNED_CERT_IN_CHAIN' || c === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || c === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    return 'The HTTPS certificate is not trusted. Turn on "Allow untrusted certificate" if you trust this server.';
  }
  return (e && e.message) || 'Request failed';
}

ipcMain.handle('features:load', async () => {
  try {
    const p = getFeaturesConfigPath();
    if (fs.existsSync(p)) {
      const data = fs.readFileSync(p, 'utf8');
      return JSON.parse(data);
    }
  } catch (e) {
    log('Failed to load features config', { error: String(e) });
  }
  return null;
});

ipcMain.handle('features:save', async (_, config) => {
  try {
    const p = getFeaturesConfigPath();
    fs.writeFileSync(p, JSON.stringify(config, null, 2), 'utf8');
    log('Saved features config');
    return { ok: true };
  } catch (e) {
    log('Failed to save features config', { error: String(e) });
    return { ok: false, error: String(e) };
  }
});

// Window control handlers
ipcMain.handle('window:minimize', async () => {
  if (mainWindow) mainWindow.minimize();
});
ipcMain.handle('window:maximize', async () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});
ipcMain.handle('window:close', async () => {
  if (mainWindow) mainWindow.close();
});
ipcMain.handle('window:isMaximized', async () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});
ipcMain.handle('window:set-opacity', async (_, opacity) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setOpacity(Math.max(0.6, Math.min(1, opacity)));
  }
});
// Native edit commands for the focused element. On macOS there is no native Edit menu (the app draws its own),
// so Cmd+C/X/V/Z/A come here instead of document.execCommand, which Chromium blocks for paste.
// Open a link clicked in a terminal in the system browser. Only web links: the text comes from server output.
ipcMain.handle('shell:open-url', async (_, url) => {
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Only http and https links can be opened.' };
    await shell.openExternal(u.toString());
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
});

const EDIT_COMMANDS = new Set(['copy', 'cut', 'paste', 'pasteAndMatchStyle', 'selectAll', 'undo', 'redo']);
ipcMain.handle('edit:command', (event, command) => {
  if (!EDIT_COMMANDS.has(command)) return false;
  event.sender[command]();
  return true;
});

ipcMain.handle('app:quit', async () => {
  app.quit();
});

// ── CRM OAuth Sign-In ────────────────────────────────────────────────────
// Loopback-redirect flow: open the CRM's login page in the system browser,
// catch the redirect on a temporary local HTTP server, then exchange the
// code for a token server-to-server. Same pattern gcloud/AWS CLI/VS Code use —
// no OS protocol-handler registration needed, identical on all 3 platforms.
let crmLoginAttempt = null; // { cancel, url } while a sign-in is waiting for the browser
ipcMain.handle('auth:crm-login-cancel', () => { crmLoginAttempt?.cancel(); });
ipcMain.handle('auth:crm-login-reopen', () => { if (crmLoginAttempt?.url) return shell.openExternal(crmLoginAttempt.url); });

ipcMain.handle('auth:crm-login', async (_event, { baseUrl }) => {
  crmLoginAttempt?.cancel();
  return new Promise((resolve, reject) => {
    const state = crypto.randomBytes(16).toString('hex');
    let settled = false;
    let timeoutId;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      server.close();
      if (crmLoginAttempt === attempt) crmLoginAttempt = null;
      fn(value);
    };
    const attempt = { cancel: () => finish(reject, new Error('CRM sign-in cancelled.')), url: null };
    crmLoginAttempt = attempt;

    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }

      const code = url.searchParams.get('code');
      const returnedState = url.searchParams.get('state');

      if (!code || returnedState !== state) {
        res.writeHead(400, { 'Content-Type': 'text/html' }).end('<p>Sign-in failed: invalid state. You can close this tab.</p>');
        finish(reject, new Error('CRM sign-in failed: state mismatch.'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Signed in. You can close this tab and return to Serop.</p>');

      try {
        const tokenRes = await fetch(`${baseUrl}/oauth/token/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, client_id: 'serop' }),
        });
        const data = await tokenRes.json();
        if (!tokenRes.ok || data.ok === false) {
          finish(reject, new Error(data.error || `CRM token exchange failed (${tokenRes.status})`));
          return;
        }
        finish(resolve, { token: data.token, user: data.user });
        // Bring Serop back in front of the browser.
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          app.focus({ steal: true });
        }
      } catch (e) {
        finish(reject, new Error(`Could not reach CRM at ${baseUrl}: ${String(e.message || e)}`));
      }
    });

    server.listen(0, '127.0.0.1', async () => {
      // Any HTTP answer will do. Without this a CRM that is down leaves the user on a dead browser page.
      try {
        await fetch(baseUrl, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
      } catch (e) {
        finish(reject, new Error(`Could not reach CRM at ${baseUrl}: ${String(e.message || e)}`));
      }
      if (settled) return;
      const { port } = server.address();
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      const authorizeUrl = `${baseUrl.replace(/\/$/, '')}/oauth/authorize/?${new URLSearchParams({
        client_id: 'serop',
        redirect_uri: redirectUri,
        state,
      })}`;
      attempt.url = authorizeUrl;
      shell.openExternal(authorizeUrl).catch((e) => finish(reject, e));
    });

    timeoutId = setTimeout(() => {
      finish(reject, new Error('CRM sign-in timed out.'));
    }, 5 * 60 * 1000);

    server.on('error', (e) => finish(reject, e));
  });
});

// ── Cloudinary Backup/Restore IPC Handlers ──────────────────────────
function getCloudinaryConfigPath() {
  try {
    return path.join(app.getPath('userData'), 'cloudinary-config.json');
  } catch (_) {
    return path.join(process.cwd(), 'cloudinary-config.json');
  }
}

function loadCloudinaryConfig() {
  try {
    const p = getCloudinaryConfigPath();
    if (fs.existsSync(p)) {
      const stored = JSON.parse(fs.readFileSync(p, 'utf8'));
      const wasPlain = typeof stored.apiSecret === 'string' && stored.apiSecret && !stored.apiSecret.startsWith('enc:v1:');
      if (wasPlain && secrets.canEncrypt()) {
        // Encrypt a secret saved by an older version.
        fs.writeFileSync(p, JSON.stringify({ ...stored, apiSecret: secrets.protect(stored.apiSecret) }, null, 2), 'utf8');
      }
      return { ...stored, apiSecret: secrets.reveal(stored.apiSecret) };
    }
  } catch (e) {
    log('Failed to load Cloudinary config', { error: String(e) });
  }
  return null;
}

function getCloudinary() {
  const config = loadCloudinaryConfig();
  if (!config || !config.cloudName || !config.apiKey || !config.apiSecret) {
    return null;
  }
  const cloudinary = require('cloudinary').v2;
  cloudinary.config({
    cloud_name: config.cloudName,
    api_key: config.apiKey,
    api_secret: config.apiSecret,
  });
  return cloudinary;
}

ipcMain.handle('cloudinary:save-config', async (_, config) => {
  try {
    const p = getCloudinaryConfigPath();
    const toSave = { ...config, apiSecret: secrets.protect(config.apiSecret) };
    fs.writeFileSync(p, JSON.stringify(toSave, null, 2), 'utf8');
    log('Cloudinary config saved');
    return { ok: true };
  } catch (e) {
    log('Failed to save Cloudinary config', { error: String(e) });
    return { ok: false, error: String(e) };
  }
});

ipcMain.handle('cloudinary:load-config', async () => {
  try {
    const config = loadCloudinaryConfig();
    if (config) {
      return { ok: true, config: { cloudName: config.cloudName, apiKey: config.apiKey, apiSecret: '••••••' } };
    }
    return { ok: false, error: 'No Cloudinary config found' };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

ipcMain.handle('cloudinary:upload-backup', async (_, { sql, filename, serverName, dbType, dbName }) => {
  try {
    const cloudinary = getCloudinary();
    if (!cloudinary) {
      return { ok: false, error: 'Cloudinary not configured. Set your Cloudinary credentials in Settings.' };
    }
    const safeName = (serverName || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;
    const publicId = `server-operator-backups/${safeName}/backup_${dateStr}`;
    const result = await cloudinary.uploader.upload(`data:text/plain;base64,${Buffer.from(sql, 'utf8').toString('base64')}`, {
      public_id: publicId,
      resource_type: 'raw',
      tags: 'server-operator-backup',
      context: `server=${serverName || ''}|dbType=${dbType || ''}|dbName=${dbName || ''}|filename=${filename || ''}`,
      use_filename: true,
      unique_filename: false,
      overwrite: true,
    });
    log('Cloudinary backup uploaded', { publicId: result.public_id, url: result.secure_url });
    return { ok: true, publicId: result.public_id, url: result.secure_url };
  } catch (e) {
    log('Cloudinary upload error', { error: String(e) });
    return { ok: false, error: String(e.message || e) };
  }
});

ipcMain.handle('cloudinary:list-backups', async () => {
  try {
    const cloudinary = getCloudinary();
    if (!cloudinary) {
      return { ok: false, error: 'Cloudinary not configured.' };
    }
    const result = await cloudinary.search
      .expression('tags:server-operator-backup AND resource_type:raw')
      .sort_by('created_at', 'desc')
      .max_results(100)
      .execute();
    const backups = (result.resources || []).map((r) => {
      const ctx = r.context?.custom || '';
      const ctxMap = {};
      ctx.split('|').forEach((pair) => {
        const [k, v] = pair.split('=');
        if (k && v) ctxMap[k] = v;
      });
      return {
        publicId: r.public_id,
        filename: ctxMap.filename || r.filename || r.public_id.split('/').pop() || 'backup.sql',
        createdAt: r.created_at,
        size: r.bytes,
        serverName: ctxMap.server || '',
        dbType: ctxMap.dbType || '',
        dbName: ctxMap.dbName || '',
      };
    });
    return { ok: true, backups };
  } catch (e) {
    log('Cloudinary list error', { error: String(e) });
    return { ok: false, error: String(e.message || e) };
  }
});

ipcMain.handle('cloudinary:download-backup', async (_, { publicId }) => {
  try {
    const cloudinary = getCloudinary();
    if (!cloudinary) {
      return { ok: false, error: 'Cloudinary not configured.' };
    }
    const result = await cloudinary.api.resource(publicId, { resource_type: 'raw' });
    const url = result.secure_url;
    const response = await fetch(url);
    const sql = await response.text();
    return { ok: true, sql };
  } catch (e) {
    log('Cloudinary download error', { error: String(e) });
    return { ok: false, error: String(e.message || e) };
  }
});

ipcMain.handle('cloudinary:delete-backup', async (_, { publicId }) => {
  try {
    const cloudinary = getCloudinary();
    if (!cloudinary) {
      return { ok: false, error: 'Cloudinary not configured.' };
    }
    await cloudinary.uploader.destroy(publicId, { resource_type: 'raw' });
    return { ok: true };
  } catch (e) {
    log('Cloudinary delete error', { error: String(e) });
    return { ok: false, error: String(e.message || e) };
  }
});

app.on('will-quit', async () => {
  for (const id of activeDbConnections.keys()) {
    await closeDbConnection(id);
  }
});
