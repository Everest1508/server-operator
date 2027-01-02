/**
 * Lets Claude use Serop. Claude starts mcp-bridge.js, which passes each call on to the running app over a private channel:
 * a socket file only this user can open, or a named pipe on Windows. There is no network port, and every call carries a
 * token from a file only this user can read. The calls themselves are carried out, and approved, in the window.
 */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const MAX_BODY = 2 * 1024 * 1024;

function registerMcp({ app, ipcMain, getWindow, Notification, log }) {
  const dir = app.getPath('userData');
  const file = path.join(dir, 'mcp.json');
  // A socket path may not be longer than about 100 characters, which a user's data folder can exceed.
  const id = crypto.createHash('sha256').update(dir).digest('hex').slice(0, 16);
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\serop-mcp-${id}` : path.join(os.tmpdir(), `serop-mcp-${process.getuid()}`, `${id}.sock`);
  const config = { enabled: false, token: '', address };
  try { Object.assign(config, JSON.parse(fs.readFileSync(file, 'utf8')), { address }); } catch { /* never switched on */ }
  const save = () => { fs.writeFileSync(file, JSON.stringify(config), { mode: 0o600 }); if (process.platform !== 'win32') fs.chmodSync(file, 0o600); };

  let server = null;
  let error = '';
  const waiting = new Map(); // call id -> how to answer it

  const allowed = (header) => {
    const a = crypto.createHash('sha256').update(String(header || '')).digest();
    const b = crypto.createHash('sha256').update(`Bearer ${config.token}`).digest();
    return !!config.token && crypto.timingSafeEqual(a, b);
  };
  const handle = (req, res) => {
    const reply = (code, body) => { if (!res.writableEnded) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); } };
    if (!allowed(req.headers.authorization)) return reply(401, { error: 'Not allowed' });
    if (req.method !== 'POST' || req.url !== '/call') return reply(404, { error: 'Not found' });
    let size = 0;
    const parts = [];
    req.on('data', (d) => { size += d.length; if (size > MAX_BODY) { reply(413, { error: 'Too large' }); req.destroy(); } else parts.push(d); });
    req.on('end', () => {
      const win = getWindow();
      if (!win || win.isDestroyed()) return reply(503, { error: 'The Serop window is not open.' });
      let call;
      try { call = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return reply(400, { error: 'Not JSON' }); }
      const callId = crypto.randomUUID();
      waiting.set(callId, (result) => reply(200, result));
      // Claude gave up, or was stopped: what is not approved yet must not run any more.
      res.on('close', () => { if (waiting.delete(callId) && !win.isDestroyed()) win.webContents.send('mcp-cancel', { id: callId }); });
      win.webContents.send('mcp-call', { id: callId, name: String(call.name), args: call.args && typeof call.args === 'object' ? call.args : {} });
    });
  };

  const stop = () => new Promise((resolve) => {
    if (!server) return resolve();
    const s = server;
    server = null;
    s.close(() => resolve());
    s.closeAllConnections();
  });
  const start = async () => {
    await stop();
    error = '';
    if (!config.enabled) return;
    if (process.platform !== 'win32') {
      const folder = path.dirname(address);
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const s = fs.lstatSync(folder);
      // Someone else may have made the folder first, to listen in.
      if (!s.isDirectory() || s.uid !== process.getuid() || (s.mode & 0o077)) { error = `${folder} is not safe to use: it belongs to or is open to another user.`; return; }
      fs.rmSync(address, { force: true });
    }
    await new Promise((resolve) => {
      const s = http.createServer(handle);
      s.requestTimeout = 0; // an approval can take a while
      s.on('error', (e) => { error = e.message; server = null; log('mcp not started', { error: e.message }); resolve(); });
      s.listen(address, () => { if (process.platform !== 'win32') fs.chmodSync(address, 0o600); server = s; resolve(); });
    });
  };

  const state = () => ({
    enabled: config.enabled, running: !!server, error,
    // The app itself can run the bridge, so nobody has to install Node.
    command: process.execPath, args: [path.join(__dirname, 'mcp-bridge.js'), file], env: { ELECTRON_RUN_AS_NODE: '1' },
  });
  ipcMain.handle('mcp:state', () => state());
  ipcMain.handle('mcp:enable', async (_, { enabled }) => {
    config.enabled = !!enabled;
    // A new token each time, so switching it off and on shuts out whatever knew the old one.
    config.token = enabled ? crypto.randomBytes(32).toString('hex') : '';
    save();
    await start();
    return state();
  });
  ipcMain.handle('mcp:result', (_, { id: callId, result }) => { const answer = waiting.get(callId); waiting.delete(callId); answer?.(result); });
  ipcMain.handle('mcp:attention', (_, { text }) => {
    const win = getWindow();
    if (!win || win.isDestroyed() || win.isFocused()) return;
    win.flashFrame(true);
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: 'Claude needs your OK', body: String(text).slice(0, 200) });
    n.on('click', () => { if (win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
    n.show();
  });
  app.on('will-quit', () => { void stop(); if (process.platform !== 'win32') fs.rmSync(address, { force: true }); });
  void start();
}

module.exports = { registerMcp };
