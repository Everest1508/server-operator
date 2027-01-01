/**
 * File explorer backend. Every operation takes the same `{ connection, proxy, ... }` and works on a local folder or over
 * SSH. Rules that hold everywhere:
 *  - paths become absolute first, so listing, writing and deleting can never disagree about the folder they act on;
 *  - nothing is overwritten unless the caller says so, and what is replaced goes to the trash, not away;
 *  - a project connection stays inside its project folder.
 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const TRASH_DIR = '.serop-trash';
const SEARCH_SKIP = ['node_modules', '.git', 'vendor', 'dist', 'build', '.next', '.nuxt', '__pycache__', '.cache', 'venv', '.venv', 'target', '.terraform', TRASH_DIR];
const SEARCH_LIMIT = 2000;

/** Quote for a POSIX shell. */
const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const newId = () => `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
const isNotFound = (e) => e && (e.code === 'ENOENT' || e.code === 2);
const isDenied = (e) => e && (e.code === 'EACCES' || e.code === 'EPERM' || e.code === 3 || /permission denied/i.test(e.message || ''));

/** `name (copy).ext`, `name (copy 2).ext`... */
function copyName(name, n) {
  const dot = name.lastIndexOf('.');
  const tag = n === 1 ? ' (copy)' : ` (copy ${n})`;
  return dot > 0 && !/^\.[^.]*$/.test(name) ? `${name.slice(0, dot)}${tag}${name.slice(dot)}` : `${name}${tag}`;
}

function registerFileOps(deps) {
  const {
    ipcMain, dialog, getWindow, errMsg, isLocalWorkspace, ensureLocalWorkspace, assertInProjectScope,
    getOrCreateConnection, getOrCreateSftp, openSftp, keepAlive, isBinaryBuffer, isSandboxed,
  } = deps;

  // --- One interface over a local folder and a server -----------------------------------------------------------

  function localFs(connection) {
    const root = path.resolve(ensureLocalWorkspace(connection));
    const inside = (p) => p === root || p.startsWith(root + path.sep);
    const abs = (p) => {
      const given = String(p || '.');
      const full = given === '~' || given.startsWith('~/') ? path.join(os.homedir(), given.slice(1)) : path.resolve(root, given);
      // A full path may point anywhere on this computer, as in the terminal. "../" never leaves the folder by accident,
      // and the sample workspace stays closed.
      if (!inside(full) && (isSandboxed(connection) || !(path.isAbsolute(given) || given.startsWith('~')))) throw new Error('Outside the open folder.');
      return full;
    };
    const lstat = (p) => fsp.lstat(p).catch((e) => { if (isNotFound(e)) return null; throw e; });
    /** Rename, or copy and remove when the target is on another disk. */
    const move = async (from, to) => {
      try { await fsp.rename(from, to); } catch (e) {
        if (e.code !== 'EXDEV') throw e;
        await fsp.cp(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
        await fsp.rm(from, { recursive: true, force: true });
      }
    };
    return {
      local: true, root, abs, join: path.join, dirname: path.dirname, basename: path.basename, move,
      home: os.homedir(),
      exists: async (p) => !!(await lstat(p)),
      isDir: async (p) => fsp.stat(p).then((s) => s.isDirectory(), () => false),
      mkdirp: (p) => fsp.mkdir(p, { recursive: true }),
      mkdir: (p) => fsp.mkdir(p),
      createFile: async (p) => { await (await fsp.open(p, 'wx')).close(); },
      copy: (from, to) => fsp.cp(from, to, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false, verbatimSymlinks: true }),
      remove: (p) => fsp.rm(p, { recursive: true, force: true }),
      readText: (p) => fsp.readFile(p, 'utf8'),
      writeText: (p, s) => fsp.writeFile(p, s),
      async list(dir) {
        const names = await fsp.readdir(dir);
        const out = await Promise.all(names.map(async (name) => {
          const full = path.join(dir, name);
          const s = await lstat(full);
          if (!s) return null; // removed meanwhile
          const link = s.isSymbolicLink();
          const t = link ? await fsp.stat(full).catch(() => null) : s;
          return {
            name, isDir: !!t && t.isDirectory(), isSymlink: link, broken: link && !t || undefined,
            size: (t || s).size, mtime: (t || s).mtimeMs, mode: process.platform === 'win32' ? undefined : ((t || s).mode & 0o7777).toString(8).padStart(3, '0'),
            owner: process.platform === 'win32' ? undefined : String((t || s).uid), group: process.platform === 'win32' ? undefined : String((t || s).gid),
          };
        }));
        return out.filter(Boolean);
      },
      chmod: async (p, mode, recursive) => (recursive ? runLocal('chmod', ['-R', mode, '--', p]) : fsp.chmod(p, parseInt(mode, 8))),
      chown: (p, owner, recursive) => runLocal('chown', [...(recursive ? ['-R'] : []), owner, '--', p]),
    };
  }

  function runLocal(bin, args, opts = {}) {
    return new Promise((resolve, reject) => {
      execFile(bin, args, { maxBuffer: 64 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') reject(new Error(`"${bin}" is not installed on this computer.`));
        else if (err) reject(Object.assign(new Error((stderr || err.message).trim()), { code: isDenied({ message: stderr }) ? 'EACCES' : err.code }));
        else resolve(stdout);
      });
    });
  }

  /** Runs a command over SSH, optionally feeding it `input`. Large data goes through stdin: one argument is limited to 128 KB. */
  function exec(conn, command, input) {
    return new Promise((resolve, reject) => {
      conn.exec(command, (err, stream) => {
        if (err) return reject(err);
        let stdout = '';
        let stderr = '';
        // Decoded as a stream, so a character split between two packets stays whole.
        stream.setEncoding('utf8');
        stream.stderr.setEncoding('utf8');
        stream.on('data', (d) => { stdout += d; });
        stream.stderr.on('data', (d) => { stderr += d; });
        stream.on('error', reject);
        stream.on('close', (code) => resolve({ stdout, stderr, code: code ?? null }));
        stream.end(input);
      });
    });
  }

  // --- Root access -----------------------------------------------------------------------------------------------
  // The password stays in this process, in memory, for 15 minutes after its last use. It is never written down or
  // sent back to the window.

  const SUDO_KEEP_MS = 15 * 60 * 1000;
  const sudoPasswords = new Map(); // connection id -> { password, timer }

  function rememberSudo(id, password) {
    clearTimeout(sudoPasswords.get(id)?.timer);
    const timer = setTimeout(() => sudoPasswords.delete(id), SUDO_KEEP_MS);
    timer.unref?.();
    sudoPasswords.set(id, { password, timer });
  }

  const needsPassword = () => Object.assign(new Error('Enter your sudo password to work as root here.'), { needsPassword: true });

  /** Runs shell code as root through `run`. Returns the raw result. */
  async function asRoot(connection, run, code, input) {
    // Servers that allow sudo without a password never need one.
    if ((await run('sudo -n true')).code === 0) return run(`sudo -n sh -c ${q(code)}`, input);
    const known = sudoPasswords.get(connection.id);
    if (!known) throw needsPassword();
    rememberSudo(connection.id, known.password);
    // -k makes sudo always read the password line, so it can never end up in the command's own input.
    const line = Buffer.from(`${known.password}\n`);
    const r = await run(`sudo -k -S -p '' sh -c ${q(code)}`, input === undefined ? line : Buffer.concat([line, Buffer.from(input)]));
    if (r.code !== 0 && /incorrect password|try again|password is required/i.test(r.stderr)) {
      sudoPasswords.delete(connection.id);
      throw needsPassword();
    }
    return r;
  }

  /** The same as exec(), on this computer. */
  function execLocal(command, input) {
    return new Promise((resolve, reject) => {
      const p = spawn('/bin/sh', ['-c', command], { env: { ...process.env, LC_ALL: 'C' } });
      let stdout = '';
      let stderr = '';
      p.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
      p.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
      p.on('error', reject);
      p.on('close', (code) => resolve({ stdout, stderr, code }));
      p.stdin.on('error', () => {}); // the command may finish without reading its input
      p.stdin.end(input);
    });
  }

  const places = new WeakMap(); // connection object -> { [cwd]: { root, home } }

  /** A file system reached through shell commands: a server over SSH, or this computer as root. */
  async function shellFs(connection, proxy, sudo) {
    const here = isLocalWorkspace(connection);
    if (here && process.platform === 'win32') throw new Error('Opening files as root is not available on Windows.');
    const conn = here ? connection : await getOrCreateConnection(connection, proxy);
    const run = here ? execLocal : (command, input) => exec(conn, command, input);
    const cwd = String(connection.cwd || connection.projectPath || '').trim();
    const known = places.get(conn) ?? {};
    places.set(conn, known);
    if (!known[cwd]) {
      const target = cwd === '~' ? '"$HOME"' : cwd.startsWith('~/') ? `"$HOME"/${q(cwd.slice(2))}` : q(cwd || '.');
      const r = await run(`cd ${target} && printf '%s\\n%s' "$(pwd)" "$HOME"`);
      const [root, home] = r.stdout.split('\n');
      if (r.code !== 0 || !root || !root.startsWith('/')) throw new Error(r.stderr.trim() || `Could not open ${cwd || 'the home folder'}`);
      known[cwd] = { root, home: home || root };
    }
    const { root, home } = known[cwd];
    const abs = (p) => {
      const s = String(p || '.');
      return path.posix.resolve(root, s === '~' ? home : s.startsWith('~/') ? path.posix.join(home, s.slice(2)) : s);
    };
    /** Runs shell code and returns its output, or throws what went wrong. */
    const raw = (code, input) => (sudo ? asRoot(connection, run, code, input) : run(code, input));
    const sh = async (code, input) => {
      const r = await raw(code, input);
      if (r.code !== 0) {
        const text = (r.stderr || r.stdout).trim();
        throw Object.assign(new Error(text || `Command failed (${r.code})`), { code: isDenied({ message: text }) ? 'EACCES' : r.code });
      }
      return r.stdout;
    };
    const test = async (flag, p) => (await sh(`if [ ${flag} ${q(p)} ]; then echo y; fi`)).trim() === 'y';
    return {
      local: false, root, home, abs, conn, sh, raw, sudo,
      join: path.posix.join, dirname: path.posix.dirname, basename: path.posix.basename,
      sftp: () => getOrCreateSftp(connection, proxy),
      exists: async (p) => (await sh(`if [ -e ${q(p)} ] || [ -L ${q(p)} ]; then echo y; fi`)).trim() === 'y',
      isDir: (p) => test('-d', p),
      mkdirp: (p) => sh(`mkdir -p -- ${q(p)}`),
      mkdir: (p) => sh(`mkdir -- ${q(p)}`),
      createFile: (p) => sh(`set -C; : > ${q(p)}`), // noclobber: fails instead of emptying a file that appeared meanwhile
      copy: (from, to) => sh(`cp -a -- ${q(from)} ${q(to)}`),
      move: (from, to) => sh(`mv -- ${q(from)} ${q(to)}`),
      remove: (p) => sh(`rm -rf -- ${q(p)}`),
      readText: (p) => sh(`cat -- ${q(p)}`),
      writeText: (p, s) => sh(`cat > ${q(p)}`, s),
      async list(dir) {
        if (sudo) {
          const out = await sh(`cd ${q(dir)} && find . -mindepth 1 -maxdepth 1 -printf '%y\\t%Y\\t%s\\t%T@\\t%m\\t%u\\t%g\\t%f\\0'`);
          return out.split('\0').filter(Boolean).map((line) => {
            const [type, target, size, mtime, mode, owner, group, ...name] = line.split('\t');
            return { name: name.join('\t'), isDir: target === 'd', isSymlink: type === 'l', broken: type === 'l' && target === 'N' || undefined, size: Number(size), mtime: Number(mtime) * 1000, mode, owner, group };
          });
        }
        const sftp = await getOrCreateSftp(connection, proxy);
        const list = await new Promise((resolve, reject) => sftp.readdir(dir, (e, l) => (e ? reject(e) : resolve(l || []))));
        return Promise.all(list.filter((e) => e.filename !== '.' && e.filename !== '..').map(async (e) => {
          const link = e.attrs.isSymbolicLink();
          const t = link ? await new Promise((resolve) => sftp.stat(path.posix.join(dir, e.filename), (err, s) => resolve(err ? null : s))) : e.attrs;
          const a = t || e.attrs;
          const [, , owner, group] = String(e.longname || '').split(/\s+/);
          return { name: e.filename, isDir: !!t && t.isDirectory(), isSymlink: link, broken: link && !t || undefined, size: a.size, mtime: a.mtime * 1000, mode: (a.mode & 0o7777).toString(8).padStart(3, '0'), owner, group };
        }));
      },
      chmod: (p, mode, recursive) => sh(`chmod ${recursive ? '-R ' : ''}${mode} -- ${q(p)}`),
      chown: (p, owner, recursive) => sh(`chown ${recursive ? '-R ' : ''}${owner} -- ${q(p)}`),
    };
  }

  /** `paths` are checked against the project lock here, so no handler can forget to. */
  async function open({ connection, proxy, sudo }, paths = []) {
    if (sudo && connection.projectLock) throw new Error('A project connection cannot use sudo.');
    paths.forEach((p) => assertInProjectScope(connection, p));
    if (sudo && isSandboxed(connection)) throw new Error('The sample workspace cannot use sudo.');
    return isLocalWorkspace(connection) && !sudo ? localFs(connection) : shellFs(connection, proxy, !!sudo);
  }

  /** Refuses the open folder, the home folder and everything above them: deleting a parent would take them along. */
  const guardTop = (f, p) => {
    const sep = f.local ? path.sep : '/';
    const holds = (inner) => inner === p || inner.startsWith(p.endsWith(sep) ? p : p + sep);
    if (holds(f.root) || holds(f.home)) throw new Error('This folder cannot be moved or deleted from here.');
  };

  // --- Trash ----------------------------------------------------------------------------------------------------
  // ~/.serop-trash/<id>/ holds `item` and `path` (where it came from).

  const trashRoot = (f) => f.join(f.home, TRASH_DIR);

  async function toTrash(f, p, origin = p) {
    guardTop(f, p);
    if (p === trashRoot(f) || p.startsWith(trashRoot(f) + (f.local ? path.sep : '/'))) throw new Error('This is already in the trash.');
    const id = newId();
    const dir = f.join(trashRoot(f), id);
    if (f.local) {
      await fsp.mkdir(trashRoot(f), { recursive: true, mode: 0o700 });
      await fsp.mkdir(dir, { mode: 0o700 });
      await fsp.writeFile(path.join(dir, 'path'), origin);
      try { await f.move(p, path.join(dir, 'item')); } catch (e) { await fsp.rm(dir, { recursive: true, force: true }); throw e; }
    } else {
      await f.sh(`umask 077; mkdir -p ${q(trashRoot(f))} && mkdir ${q(dir)} && printf %s ${q(origin)} > ${q(`${dir}/path`)} && { mv -- ${q(p)} ${q(`${dir}/item`)} || { rm -rf ${q(dir)}; exit 1; }; }`);
    }
    return { id, path: origin };
  }

  const checkId = (id) => { if (!/^\d+-[0-9a-f]+$/.test(String(id))) throw new Error('Unknown trash item.'); return id; };

  async function trashEntries(f, connection) {
    const root = trashRoot(f);
    let rows;
    if (f.local) {
      const ids = await fsp.readdir(root).catch(() => []);
      rows = await Promise.all(ids.map(async (id) => {
        const origin = await fsp.readFile(path.join(root, id, 'path'), 'utf8').catch(() => null);
        const s = await fsp.stat(path.join(root, id, 'item')).catch(() => null);
        return origin && s ? { id, path: origin, isDir: s.isDirectory(), size: s.isDirectory() ? null : s.size } : null;
      }));
      // The local trash is shared by every folder opened on this computer: show only this folder's items.
      rows = rows.filter((r) => r && r.path.startsWith(f.root + path.sep));
    } else {
      const out = await f.sh(`cd ${q(root)} 2>/dev/null || exit 0; for d in */; do d=\${d%/}; [ -f "$d/path" ] || continue; if [ -d "$d/item" ]; then t=d; else t=f; fi; printf '%s\\0%s\\0%s\\0%s\\0' "$d" "$t" "$(du -sk "$d/item" 2>/dev/null | cut -f1)" "$(cat "$d/path")"; done`);
      const parts = out.split('\0');
      rows = [];
      for (let i = 0; i + 3 < parts.length; i += 4) rows.push({ id: parts[i], isDir: parts[i + 1] === 'd', size: Number(parts[i + 2] || 0) * 1024, path: parts[i + 3] });
    }
    return rows
      .filter((r) => { try { checkId(r.id); assertInProjectScope(connection, r.path); return true; } catch (_) { return false; } })
      .map((r) => ({ ...r, at: Number(r.id.split('-')[0]) }))
      .sort((a, b) => b.at - a.at);
  }

  // --- Copy and move --------------------------------------------------------------------------------------------

  async function freeName(f, dir, name) {
    for (let n = 1; ; n++) {
      const p = f.join(dir, copyName(name, n));
      if (!(await f.exists(p))) return p;
    }
  }

  /** Puts `make(target)` at `to`. An existing item is set aside first and comes back if that fails; then it goes to the trash. */
  async function replaceWith(f, to, make) {
    const aside = `${to}.serop-old-${newId()}`;
    await f.move(to, aside);
    try {
      await make(to);
    } catch (e) {
      await f.remove(to).catch(() => {});
      await f.move(aside, to);
      throw e;
    }
    return toTrash(f, aside, to);
  }

  /** conflict: 'ask' reports what is in the way and changes nothing; 'replace' | 'rename' | 'skip' decide it. */
  async function transferWithin(f, { paths, targetDir, action, conflict = 'ask' }) {
    const dir = f.abs(targetDir);
    if (!(await f.isDir(dir))) throw new Error('The target folder does not exist.');
    const sep = f.local ? path.sep : '/';
    const plan = [];
    for (const p of paths) {
      const from = f.abs(p);
      if (action === 'move') guardTop(f, from);
      if (dir === from || dir.startsWith(from + sep)) throw new Error('A folder cannot go into itself.');
      let to = f.join(dir, f.basename(from));
      if (to === from) {
        if (action === 'move') continue; // already there
        to = await freeName(f, dir, f.basename(from)); // copying beside itself always makes a second one
      }
      plan.push({ from, to, exists: await f.exists(to) });
    }
    const conflicts = plan.filter((x) => x.exists).map((x) => f.basename(x.to));
    if (conflicts.length && conflict === 'ask') return { ok: false, conflicts };
    const done = [];
    const trashed = [];
    for (const { from, to: wanted, exists } of plan) {
      let to = wanted;
      const act = (t) => (action === 'move' ? f.move(from, t) : f.copy(from, t));
      if (exists && conflict === 'skip') continue;
      if (exists && conflict === 'replace') trashed.push(await replaceWith(f, to, act));
      else {
        if (exists) to = await freeName(f, dir, f.basename(from));
        await act(to);
      }
      done.push({ from, to });
    }
    return { ok: true, done, trashed };
  }

  // --- Transfers between this computer and a server -------------------------------------------------------------

  const cancelled = new Map(); // transfer id -> abort function, or true once cancelled

  function startTransfer(sender, label, direction) {
    const id = newId();
    const t = { id, doneFiles: 0, totalFiles: 0, done: 0, total: 0, sent: 0 };
    cancelled.set(id, null);
    const report = (status, extra = {}) => {
      if (!sender.isDestroyed()) sender.send('file-transfer', { id, label, direction, status, doneFiles: t.doneFiles, totalFiles: t.totalFiles, done: t.done, total: t.total, ...extra });
    };
    t.check = () => { if (cancelled.get(id) === true) throw Object.assign(new Error('Cancelled'), { cancelled: true }); };
    t.onAbort = (fn) => { if (cancelled.get(id) !== true) cancelled.set(id, fn); };
    t.progress = (force) => {
      const now = Date.now();
      if (!force && now - t.sent < 150) return;
      t.sent = now;
      report('progress');
    };
    t.finish = (status, extra) => { cancelled.delete(id); report(status, extra); };
    t.progress(true);
    return t;
  }

  /** Runs `work(t)` with progress, turning a cancel into a normal result. */
  async function withTransfer(sender, label, direction, work) {
    const t = startTransfer(sender, label, direction);
    try {
      const result = await work(t);
      t.finish('done', { savedTo: result && result.savedTo });
      return { ok: true, ...result };
    } catch (e) {
      if (cancelled.get(t.id) === true || e.cancelled) { t.finish('cancelled'); return { ok: false, canceled: true }; }
      t.finish('error', { error: errMsg(e) });
      throw e;
    }
  }

  async function walkLocal(root) {
    const files = [];
    const dirs = [];
    const walk = async (p, rel) => {
      const s = await fsp.lstat(p);
      if (s.isSymbolicLink()) return; // following links could loop or leave the folder
      if (s.isDirectory()) {
        dirs.push(rel);
        for (const n of await fsp.readdir(p)) await walk(path.join(p, n), rel ? `${rel}/${n}` : n);
      } else if (s.isFile()) files.push({ path: p, rel, size: s.size });
    };
    await walk(root, '');
    return { files, dirs };
  }

  const step = (t, base, done) => { t.done = base + done; t.progress(); };

  /** Copies local files and folders into `dir`. Folders merge; a file in the way goes to the trash or is kept, per `conflict`. */
  async function uploadInto(f, access, dir, localPaths, conflict, t) {
    const jobs = [];
    for (const lp of localPaths) {
      const { files, dirs } = await walkLocal(lp);
      jobs.push({ name: path.basename(lp), files, dirs });
      t.totalFiles += files.length;
      t.total += files.reduce((n, x) => n + x.size, 0);
    }
    t.progress(true);
    const sftp = f.local ? null : await openSftp(f.conn);
    if (sftp) t.onAbort(() => sftp.end());
    const uploaded = [];
    try {
      for (const job of jobs) {
        let target = f.join(dir, job.name);
        const isFolder = job.dirs.length > 0;
        const there = await f.exists(target);
        if (there && conflict === 'skip') { t.doneFiles += job.files.length; t.done += job.files.reduce((n, x) => n + x.size, 0); continue; }
        if (there && conflict === 'rename') target = await freeName(f, dir, job.name);
        if (isFolder) {
          if (there && target === f.join(dir, job.name) && !(await f.isDir(target))) await toTrash(f, target);
          for (const d of job.dirs) { t.check(); await f.mkdirp(d ? f.join(target, d) : target); }
        }
        for (const file of job.files) {
          t.check();
          const to = file.rel ? f.join(target, file.rel) : target;
          const part = `${to}.serop-part-${newId()}`;
          const base = t.done;
          try {
            if (f.local) await fsp.copyFile(file.path, part);
            else await new Promise((resolve, reject) => sftp.fastPut(file.path, part, { step: (done) => { keepAlive(access.connection, access.proxy); step(t, base, done); } }, (e) => (e ? reject(e) : resolve())));
            if (await f.exists(to)) await replaceWith(f, to, () => f.move(part, to));
            else await f.move(part, to);
          } catch (e) {
            await f.remove(part).catch(() => {});
            throw e;
          }
          t.doneFiles += 1;
          t.done = base + file.size;
          t.progress();
        }
        uploaded.push(target);
      }
    } finally {
      if (sftp) try { sftp.end(); } catch (_) { /* closed by cancel */ }
    }
    return uploaded;
  }

  /** A server decides these names, so one like "../x" must not leave the folder being saved to. */
  const safeLocalName = (name) => {
    if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name)) throw new Error(`Unsafe file name: ${name}`);
    return process.platform === 'win32' ? name.replace(/[<>:"|?*]/g, '_') : name;
  };

  async function freeLocal(dir, name) {
    let p = path.join(dir, name);
    for (let n = 1; fs.existsSync(p); n++) p = path.join(dir, copyName(name, n));
    return p;
  }

  async function downloadInto(f, access, paths, localDir, t) {
    const files = [];
    const saved = [];
    const sftp = f.local ? null : await openSftp(f.conn);
    if (sftp) t.onAbort(() => sftp.end());
    try {
      const walk = async (p, out, entry) => {
        t.check();
        if (entry.isDir) {
          await fsp.mkdir(out, { recursive: true });
          for (const e of await f.list(p)) if (!e.isSymlink) await walk(f.join(p, e.name), path.join(out, safeLocalName(e.name)), e);
        } else {
          files.push({ p, out, size: entry.size || 0 });
          t.totalFiles += 1;
          t.total += entry.size || 0;
          t.progress();
        }
      };
      for (const p of paths) {
        const name = f.basename(p);
        const entry = (await f.list(f.dirname(p))).find((e) => e.name === name);
        if (!entry) throw new Error(`${name} no longer exists.`);
        const out = await freeLocal(localDir, safeLocalName(name));
        saved.push(out);
        await walk(p, out, entry);
      }
      for (const file of files) {
        t.check();
        const base = t.done;
        const part = `${file.out}.part`;
        try {
          if (f.local) await fsp.copyFile(file.p, part);
          else await new Promise((resolve, reject) => sftp.fastGet(file.p, part, { step: (done) => { keepAlive(access.connection, access.proxy); step(t, base, done); } }, (e) => (e ? reject(e) : resolve())));
          await fsp.rename(part, file.out);
        } catch (e) {
          await fsp.rm(part, { force: true });
          throw e;
        }
        t.doneFiles += 1;
        t.done = base + file.size;
        t.progress();
      }
    } finally {
      if (sftp) try { sftp.end(); } catch (_) { /* closed by cancel */ }
    }
    return saved;
  }

  const describe = (paths) => (paths.length === 1 ? String(paths[0]).split(/[\\/]/).filter(Boolean).pop() : `${paths.length} items`);

  // --- Handlers -------------------------------------------------------------------------------------------------

  const handle = (name, fn) => ipcMain.handle(`files:${name}`, async (event, opts) => {
    try {
      return await fn(opts || {}, event);
    } catch (e) {
      return { ok: false, error: errMsg(e), denied: isDenied(e) || undefined, needsPassword: e.needsPassword || undefined };
    }
  });

  handle('list', async (o) => {
    const f = await open(o, [o.dir]);
    const dir = f.abs(o.dir);
    return { ok: true, dir, entries: await f.list(dir) };
  });

  handle('create', async (o) => {
    const f = await open(o, [o.path]);
    const p = f.abs(o.path);
    if (await f.exists(p)) return { ok: false, error: `"${f.basename(p)}" already exists here.`, exists: true };
    await f.mkdirp(f.dirname(p));
    await (o.kind === 'folder' ? f.mkdir(p) : f.createFile(p));
    return { ok: true, path: p };
  });

  handle('rename', async (o) => {
    const name = String(o.name || '').trim();
    if (!name || name === '.' || name === '..' || /[/\0]/.test(name)) throw new Error('A name cannot be empty or contain /.');
    const f = await open(o, [o.path]);
    const from = f.abs(o.path);
    guardTop(f, from);
    const to = f.join(f.dirname(from), name);
    if (to === from) return { ok: true, from, to };
    // A change of case only is the same file on macOS and Windows, not a conflict.
    if (await f.exists(to) && !(f.local && to.toLowerCase() === from.toLowerCase())) return { ok: false, error: `"${name}" already exists here.` };
    await f.move(from, to);
    return { ok: true, from, to };
  });

  handle('transfer', async (o) => {
    const f = await open(o, [...o.paths, o.targetDir]);
    return transferWithin(f, o);
  });

  handle('trash', async (o) => {
    const f = await open(o, o.paths);
    const trashed = [];
    try {
      for (const p of o.paths) trashed.push(await toTrash(f, f.abs(p)));
    } catch (e) {
      return { ok: false, error: errMsg(e), trashed };
    }
    return { ok: true, trashed };
  });

  handle('delete', async (o) => {
    const f = await open(o, o.paths);
    for (const p of o.paths) {
      const full = f.abs(p);
      guardTop(f, full);
      await f.remove(full);
    }
    return { ok: true };
  });

  handle('trash-list', async (o) => ({ ok: true, items: await trashEntries(await open(o), o.connection) }));

  handle('trash-restore', async (o) => {
    const f = await open(o);
    const wanted = new Set(o.ids.map(checkId));
    const restored = [];
    for (const item of (await trashEntries(f, o.connection)).filter((x) => wanted.has(x.id))) {
      if (await f.exists(item.path)) throw new Error(`"${f.basename(item.path)}" exists again in its old place. Rename that one first.`);
      await f.mkdirp(f.dirname(item.path));
      await f.move(f.join(trashRoot(f), item.id, 'item'), item.path);
      await f.remove(f.join(trashRoot(f), item.id));
      restored.push(item.path);
    }
    if (!restored.length) throw new Error('This is no longer in the trash.');
    return { ok: true, restored };
  });

  handle('trash-empty', async (o) => {
    const f = await open(o);
    const items = await trashEntries(f, o.connection);
    const ids = o.ids ? new Set(o.ids.map(checkId)) : null;
    for (const item of items) if (!ids || ids.has(item.id)) await f.remove(f.join(trashRoot(f), item.id));
    return { ok: true };
  });

  handle('permissions', async (o) => {
    const f = await open(o, [o.path]);
    const p = f.abs(o.path);
    if (o.mode !== undefined) {
      if (!/^[0-7]{3,4}$/.test(o.mode)) throw new Error('Use three or four digits from 0 to 7, such as 644.');
      await f.chmod(p, o.mode, !!o.recursive);
    }
    if (o.owner !== undefined) {
      if (!/^[A-Za-z0-9_][\w.-]*(:[A-Za-z0-9_][\w.-]*)?$/.test(o.owner)) throw new Error('Use a user, or user:group.');
      await f.chown(p, o.owner, !!o.recursive);
    }
    return { ok: true };
  });

  /** Whether root access would work right now without asking for a password. */
  handle('sudo-ready', async (o) => {
    if (o.connection.projectLock || isSandboxed(o.connection)) return { ok: true, ready: false };
    if (sudoPasswords.has(o.connection.id)) return { ok: true, ready: true };
    const r = isLocalWorkspace(o.connection) ? await execLocal('sudo -n true') : await exec(await getOrCreateConnection(o.connection, o.proxy), 'sudo -n true');
    return { ok: true, ready: r.code === 0 };
  });

  handle('sudo-unlock', async (o) => {
    assertInProjectScope(o.connection, '.');
    if (o.connection.projectLock || isSandboxed(o.connection)) throw new Error('This connection cannot use sudo.');
    const password = String(o.password || '');
    if (!password || /[\r\n]/.test(password)) throw new Error('Enter your password.');
    const command = "sudo -k -S -p '' true";
    const r = isLocalWorkspace(o.connection) ? await execLocal(command, `${password}\n`) : await exec(await getOrCreateConnection(o.connection, o.proxy), command, `${password}\n`);
    if (r.code !== 0) return { ok: false, error: /not in the sudoers|not allowed/i.test(r.stderr) ? 'This user is not allowed to use sudo.' : 'That password was not accepted.' };
    rememberSudo(o.connection.id, password);
    return { ok: true };
  });

  handle('read', async (o) => {
    const f = await open(o, [o.path]);
    const p = f.abs(o.path);
    let buf;
    let mtime;
    if (f.local) {
      const s = await fsp.stat(p);
      if (s.isDirectory()) throw new Error('This is a folder.');
      buf = await fsp.readFile(p);
      mtime = s.mtimeMs;
    } else if (f.sudo) {
      // base64, because root's files can be binary and this channel carries text.
      const out = await f.sh(`[ ! -d ${q(p)} ] || { echo 'This is a folder.' >&2; exit 1; }; stat -c %Y -- ${q(p)} && base64 < ${q(p)}`);
      const nl = out.indexOf('\n');
      mtime = Number(out.slice(0, nl)) * 1000;
      buf = Buffer.from(out.slice(nl + 1), 'base64');
    } else {
      const sftp = await f.sftp();
      const s = await new Promise((resolve, reject) => sftp.stat(p, (e, v) => (e ? reject(e) : resolve(v))));
      if (s.isDirectory()) throw new Error('This is a folder.');
      buf = await new Promise((resolve, reject) => sftp.readFile(p, (e, v) => (e ? reject(e) : resolve(v))));
      mtime = s.mtime * 1000;
    }
    const isBinary = isBinaryBuffer(buf, p);
    return { ok: true, isBinary, content: buf.toString(isBinary ? 'base64' : 'utf8'), mtime, size: buf.length };
  });

  handle('write', async (o) => {
    const f = await open(o, [o.path]);
    const p = f.abs(o.path);
    const buf = Buffer.from(String(o.content), 'utf8');
    const mtimeOf = async () => {
      if (f.local) return fsp.stat(p).then((s) => s.mtimeMs, () => null);
      const out = await f.sh(`stat -c %Y -- ${q(p)} 2>/dev/null || stat -f %m ${q(p)} 2>/dev/null || true`);
      return Number(out.trim()) ? Number(out.trim()) * 1000 : null;
    };
    if (o.expectedMtime) {
      const now = await mtimeOf();
      if (now !== null && Math.abs(now - o.expectedMtime) >= 1000) return { ok: false, conflict: true, error: 'This file changed on the server after you opened it.' };
    }
    if (f.local) {
      await fsp.mkdir(path.dirname(p), { recursive: true });
      await fsp.writeFile(p, buf);
    } else {
      // Received in full under a private name first, then written in place: that keeps owner, mode and links,
      // and a dropped connection cannot leave half a file.
      await f.sh(`t=$(umask 077; mktemp) || exit 1; trap 'rm -f "$t"' EXIT; cat > "$t" && [ "$(wc -c < "$t")" -eq ${buf.length} ] && cat "$t" > ${q(p)}`, buf);
    }
    return { ok: true, mtime: await mtimeOf() };
  });

  handle('search', async (o) => {
    const query = String(o.query || '');
    if (!query) return { ok: true, matches: [], truncated: false };
    const f = await open(o, [o.dir]);
    const dir = f.abs(o.dir);
    const matches = [];
    const add = (file, line, text) => { matches.push({ path: file, line, text: text.length > 300 ? `${text.slice(0, 300)}…` : text }); };
    if (f.local) {
      let re;
      try {
        re = new RegExp(o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), o.matchCase ? '' : 'i');
      } catch (_) { throw new Error('This is not a valid regular expression.'); }
      const walk = async (d, rel) => {
        for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
          if (matches.length >= SEARCH_LIMIT) return;
          const r = rel ? `${rel}/${e.name}` : e.name;
          const full = path.join(d, e.name);
          if (e.isDirectory()) { if (!SEARCH_SKIP.includes(e.name)) await walk(full, r); continue; }
          if (!e.isFile()) continue;
          const s = await fsp.stat(full).catch(() => null);
          if (!s || s.size > 2 * 1024 * 1024) continue;
          const buf = await fsp.readFile(full).catch(() => null);
          if (!buf || buf.subarray(0, 8000).includes(0)) continue;
          const lines = buf.toString('utf8').split('\n');
          for (let i = 0; i < lines.length && matches.length < SEARCH_LIMIT; i++) if (re.test(lines[i])) add(r, i + 1, lines[i].replace(/\r$/, ''));
        }
      };
      await walk(dir, '');
    } else {
      const skip = SEARCH_SKIP.map((d) => `--exclude-dir=${q(d)}`).join(' ');
      const r = await f.raw(`cd ${q(dir)} && { grep -rnIHZ ${o.regex ? '-E' : '-F'} ${o.matchCase ? '' : '-i '}${skip} -e ${q(query)} . ; echo "$?" >&2; } | head -c 3000000`);
      const code = r.stderr.trim().split('\n').pop();
      if (code === '2' && !r.stdout) throw new Error(o.regex ? 'The search failed. Check the regular expression.' : r.stderr.split('\n')[0] || 'The search failed.');
      for (const m of r.stdout.matchAll(/([^\0\n]+)\0(\d+):([^\n]*)\n/g)) {
        if (matches.length >= SEARCH_LIMIT) break;
        add(m[1].replace(/^\.\//, ''), Number(m[2]), m[3]);
      }
    }
    return { ok: true, matches, truncated: matches.length >= SEARCH_LIMIT };
  });

  handle('git-status', async (o) => {
    const f = await open(o, [o.dir]);
    const dir = f.abs(o.dir);
    let prefix;
    let out;
    try {
      if (f.local) {
        prefix = (await runLocal('git', ['rev-parse', '--show-prefix'], { cwd: dir })).trim();
        out = await runLocal('git', ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--', '.'], { cwd: dir });
      } else {
        const text = await f.sh(`cd ${q(dir)} && git rev-parse --show-prefix && git --no-optional-locks status --porcelain=v1 -z -- .`);
        const nl = text.indexOf('\n');
        prefix = text.slice(0, nl);
        out = text.slice(nl + 1);
      }
    } catch (_) {
      return { ok: true, repo: false, files: {} }; // not a repository, or no git
    }
    const files = {};
    const parts = out.split('\0');
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].length < 4) continue;
      const xy = parts[i].slice(0, 2);
      const p = parts[i].slice(3).replace(/\/$/, '');
      if (/[RC]/.test(xy)) i++; // the old name follows
      if (p.startsWith(prefix)) files[p.slice(prefix.length)] = xy === '??' ? 'new' : /U|AA|DD/.test(xy) ? 'conflict' : xy.includes('D') ? 'deleted' : /[AR]/.test(xy) ? 'added' : 'changed';
    }
    return { ok: true, repo: true, files };
  });

  handle('archive', async (o) => {
    const f = await open(o, [...o.paths, o.dir]);
    const dir = f.abs(o.dir);
    const names = o.paths.map((p) => f.abs(p)).map((p) => { if (f.dirname(p) !== dir) throw new Error('Select items from one folder.'); return `./${f.basename(p)}`; });
    const stem = names.length === 1 ? names[0].slice(2) : f.basename(dir) || 'archive';
    const ext = o.format === 'zip' ? '.zip' : '.tar.gz';
    let out = f.join(dir, stem + ext);
    for (let n = 2; await f.exists(out); n++) out = f.join(dir, `${stem}-${n}${ext}`);
    const args = o.format === 'zip' ? ['-qr', out, ...names] : ['-czf', out, ...names];
    const bin = o.format === 'zip' ? 'zip' : 'tar';
    try {
      if (f.local) await runLocal(bin, args, { cwd: dir });
      else await f.sh(`command -v ${bin} >/dev/null || { echo "${bin} is not installed on this server." >&2; exit 1; }; cd ${q(dir)} && ${bin} ${args.map(q).join(' ')}`);
    } catch (e) { await f.remove(out).catch(() => {}); throw e; }
    return { ok: true, path: out };
  });

  handle('extract', async (o) => {
    const f = await open(o, [o.path]);
    const file = f.abs(o.path);
    const m = /^(.*?)\.(tar\.gz|tgz|tar\.bz2|tar\.xz|tar|zip)$/i.exec(f.basename(file));
    if (!m) throw new Error('Only .zip and .tar archives can be extracted.');
    // Always into a new folder, so an archive cannot scatter files over existing ones.
    let out = f.join(f.dirname(file), m[1] || 'archive');
    for (let n = 2; await f.exists(out); n++) out = f.join(f.dirname(file), `${m[1]}-${n}`);
    await f.mkdir(out);
    const zip = m[2].toLowerCase() === 'zip' && !(f.local && process.platform === 'win32');
    const bin = zip ? 'unzip' : 'tar';
    const args = zip ? ['-q', file, '-d', out] : ['-xf', file, '-C', out];
    try {
      if (f.local) await runLocal(bin, args);
      else await f.sh(`command -v ${bin} >/dev/null || { echo "${bin} is not installed on this server." >&2; exit 1; }; ${bin} ${args.map(q).join(' ')}`);
    } catch (e) { await f.remove(out).catch(() => {}); throw e; }
    return { ok: true, path: out };
  });

  handle('upload', async (o, event) => {
    const f = await open(o, [o.targetDir]);
    let localPaths = o.localPaths;
    if (!localPaths) {
      const picked = await dialog.showOpenDialog(getWindow(), { title: o.folders ? 'Upload folders' : 'Upload files', properties: [o.folders ? 'openDirectory' : 'openFile', 'multiSelections'] });
      if (picked.canceled || !picked.filePaths.length) return { ok: true, canceled: true };
      localPaths = picked.filePaths;
    }
    const dir = f.abs(o.targetDir);
    if (!o.conflict || o.conflict === 'ask') {
      const conflicts = [];
      for (const p of localPaths) if (await f.exists(f.join(dir, path.basename(p)))) conflicts.push(path.basename(p));
      if (conflicts.length) return { ok: false, conflicts, localPaths };
    }
    return withTransfer(event.sender, describe(localPaths), 'upload', async (t) => ({ uploaded: await uploadInto(f, o, dir, localPaths, o.conflict, t) }));
  });

  handle('download', async (o, event) => {
    const f = await open(o, o.paths);
    const picked = await dialog.showOpenDialog(getWindow(), { title: `Save ${describe(o.paths)} to`, buttonLabel: 'Save here', properties: ['openDirectory', 'createDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return { ok: true, canceled: true };
    return withTransfer(event.sender, describe(o.paths), 'download', async (t) => {
      const saved = await downloadInto(f, o, o.paths.map((p) => f.abs(p)), picked.filePaths[0], t);
      return { savedTo: saved.length === 1 ? saved[0] : picked.filePaths[0] };
    });
  });

  // Between two servers: down to a private temporary folder, then up. The servers never need to reach each other.
  handle('copy-between', async (o, event) => {
    const from = await open(o.from, o.from.paths);
    const to = await open(o, [o.targetDir]);
    const dir = to.abs(o.targetDir);
    const paths = o.from.paths.map((p) => from.abs(p));
    if (!o.conflict || o.conflict === 'ask') {
      const conflicts = [];
      for (const p of paths) if (await to.exists(to.join(dir, from.basename(p)))) conflicts.push(from.basename(p));
      if (conflicts.length) return { ok: false, conflicts };
    }
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'serop-'));
    try {
      return await withTransfer(event.sender, describe(paths), 'copy', async (t) => {
        const saved = await downloadInto(from, o.from, paths, tmp, t);
        return { uploaded: await uploadInto(to, o, dir, saved, o.conflict, t) };
      });
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  });

  ipcMain.handle('files:cancel', (_, { id }) => {
    if (!cancelled.has(id)) return;
    const abort = cancelled.get(id);
    cancelled.set(id, true);
    if (typeof abort === 'function') try { abort(); } catch (_) { /* already closed */ }
  });
}

module.exports = { registerFileOps };
