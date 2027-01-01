/**
 * Saves a database to a file with the database's own dump tool, run where the database is. The text is compressed
 * there, sent as one stream and written as it arrives, so size is limited by the disk and not by memory.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { Transform, PassThrough } = require('stream');
const { pipeline } = require('stream/promises');

const sq = (s) => `'${String(s ?? '').replace(/'/g, "'\\''")}'`;
const isHere = (host) => !host || ['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(host);
const FAILED = '__serop_dump_failed__';
const NO_TOOL = '__serop_no_tool__';
/** The dump tells its process number, because ending `docker exec` does not end what it started in the container. */
const PID = '__serop_pid__';

/** The password comes in on the first line of input, so it never shows in the server's process list. */
function dumpScript({ dbType, host, port, username, database, container }, mode) {
  const pg = dbType === 'postgres';
  const secret = pg ? 'PGPASSWORD' : 'MYSQL_PWD';
  const tools = pg ? 'pg_dump' : 'mysqldump mariadb-dump';
  const address = pg ? `-h ${sq(host || '127.0.0.1')} -p ${sq(port || 5432)}` : `-h ${sq(host || '127.0.0.1')} -P ${sq(port || 3306)}`;
  const options = pg
    ? ['-U', sq(username), '-d', sq(database), '--no-owner', '--no-acl', mode === 'schema' && '--schema-only', mode === 'data' && '--data-only', mode !== 'schema' && '$ROWS']
    : ['-u', sq(username), '--single-transaction', '--quick', '--no-tablespaces', '--hex-blob', '--skip-add-drop-table', '--skip-add-locks', mode === 'data' ? '--no-create-info --skip-triggers' : '--routines --triggers', mode === 'schema' && '--no-data', sq(database)];
  const named = `sh -c 'echo "${PID} $$" >&2; exec "$0" "$@"' $T`;
  return [
    `IFS= read -r ${secret}; export ${secret}`,
    'D=docker',
    `if ! docker ps >/dev/null 2>&1; then if sudo -n --preserve-env=${secret} docker ps >/dev/null 2>&1; then D="sudo -n --preserve-env=${secret} docker"; else D="sudo -n docker"; fi; fi`,
    // Exactly the container that was picked, or the one that owns the port. Never "the first Postgres found".
    `C=${container ? sq(container) : isHere(host) ? `$($D ps -q --filter publish=${Number(port) || 0} 2>/dev/null | head -n 1)` : ''}`,
    'T=; IN=',
    `if [ -n "$C" ]; then for t in ${tools}; do if $D exec "$C" $t --version >/dev/null 2>&1; then T=$t; IN=1; break; fi; done; fi`,
    container ? '' : `if [ -z "$T" ]; then for t in ${tools}; do if command -v $t >/dev/null 2>&1; then T=$t; break; fi; done; fi`,
    container ? `if [ -z "$T" ]; then $D exec "$C" true || exit 1; fi` : '',
    `if [ -z "$T" ]; then echo ${NO_TOOL} >&2; exit 1; fi`,
    `echo "${PID}in $IN $C" >&2`,
    // INSERT lines instead of COPY, so any client can run the file. Many rows per line keeps it small and quick.
    pg && mode !== 'schema' ? `ROWS=--inserts; if { if [ -n "$IN" ]; then $D exec "$C" pg_dump --help; else pg_dump --help; fi; } 2>/dev/null | grep -q rows-per-insert; then ROWS=--rows-per-insert=500; fi` : '',
    'Z=cat; command -v gzip >/dev/null 2>&1 && Z="gzip -c"',
    `{ if [ -n "$IN" ]; then $D exec -e ${secret} "$C" ${named} ${options.filter(Boolean).join(' ')}; else ${named} ${address} ${options.filter(Boolean).join(' ')}; fi || echo ${FAILED} >&2; } | $Z`,
  ].filter(Boolean).join('\n');
}

/** Ends the dump that `errors` names, wherever it runs. */
function killScript(errors) {
  const pid = new RegExp(`${PID} (\\d+)`).exec(errors)?.[1];
  if (!pid) return '';
  const container = new RegExp(`${PID}in 1 (\\S+)`).exec(errors)?.[1];
  return container ? `docker exec ${sq(container)} sh -c 'kill ${pid}' 2>/dev/null || sudo -n docker exec ${sq(container)} sh -c 'kill ${pid}' 2>/dev/null; true` : `kill ${pid} 2>/dev/null; true`;
}

function registerDbExport({ ipcMain, dialog, getWindow, isLocalWorkspace, getOrCreateConnection, keepAlive, log }) {
  const jobs = new Map();
  const send = (id, data) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send('db-export-progress', { id, ...data }); };

  /** Starts the script and gives its output, its error text and a way to stop it. */
  async function start(connection, proxy, script, password) {
    if (isLocalWorkspace(connection)) {
      if (process.platform === 'win32') throw Object.assign(new Error('Not available on Windows for local databases.'), { noTool: true });
      const proc = spawn('/bin/sh', ['-c', script], { stdio: ['pipe', 'pipe', 'pipe'], detached: true });
      proc.stdin.on('error', () => {});
      proc.stdin.end(`${password || ''}\n`);
      return { out: proc.stdout, err: proc.stderr, done: new Promise((resolve, reject) => { proc.on('close', resolve); proc.on('error', reject); }), stop: () => { try { process.kill(-proc.pid); } catch { /* gone */ } proc.stdout.destroy(); } };
    }
    const conn = await getOrCreateConnection(connection, proxy);
    return new Promise((resolve, reject) => conn.exec(`sh -c ${sq(script)}`, (e, stream) => {
      if (e) { reject(e); return; }
      const done = new Promise((r) => stream.on('close', r));
      stream.end(`${password || ''}\n`);
      resolve({ out: stream, err: stream.stderr, done, stop: () => { try { stream.close(); } catch { /* gone */ } stream.destroy(); } });
    }));
  }

  async function dump({ id, connection, proxy, target, mode }, file) {
    const job = { cancelled: false, stop: () => {} };
    jobs.set(id, job);
    const part = `${file}.part`;
    let received = 0;
    let written = 0;
    let tail = Buffer.alloc(0);
    let errors = '';
    const began = Date.now();
    let recent = [[began, 0]];
    const report = () => {
      const now = Date.now();
      recent = [...recent.filter(([t]) => now - t < 5000), [now, received]];
      send(id, { received, written, speed: (received - recent[0][1]) / Math.max(1, (now - recent[0][0]) / 1000) });
    };
    const timer = setInterval(report, 400);
    const alive = setInterval(() => keepAlive(connection, proxy), 30000);
    try {
      const run = await start(connection, proxy, dumpScript(target, mode), target.password);
      job.stop = () => {
        job.stop = () => {};
        const kill = killScript(errors);
        if (kill) start(connection, proxy, kill, '').then((k) => { k.out.resume(); k.err.resume(); }, () => {});
        run.stop();
      };
      if (job.cancelled) job.stop();
      // The first lines say where the dump runs; the last ones what went wrong.
      run.err.on('data', (d) => { errors += d; if (errors.length > 20000) errors = errors.slice(0, 2000) + errors.slice(-10000); });

      // Servers without gzip send plain text; the first two bytes tell which it is.
      const first = await new Promise((resolve, reject) => {
        const onData = (c) => { run.out.pause(); run.out.off('data', onData); resolve(c); };
        run.out.on('data', onData);
        run.out.once('end', () => resolve(null));
        run.out.once('close', () => resolve(null));
        run.out.once('error', reject);
      });
      if (first) {
        const source = new PassThrough();
        source.write(first);
        run.out.once('error', (e) => source.destroy(e));
        // A dropped connection closes the stream without ending it.
        run.out.once('close', () => source.end());
        run.out.pipe(source);
        const packed = first[0] === 0x1f && first[1] === 0x8b;
        const count = new Transform({ transform(c, _e, cb) { received += c.length; cb(null, c); } });
        const look = new Transform({ transform(c, _e, cb) { tail = Buffer.concat([tail, c]).subarray(-4096); written += c.length; cb(null, c); } });
        await pipeline([source, count, ...(packed ? [zlib.createGunzip()] : []), look, ...(file.endsWith('.gz') ? [zlib.createGzip()] : []), fs.createWriteStream(part)]);
      }
      await Promise.race([run.done, new Promise((r) => { const t = setInterval(() => { if (job.cancelled) { clearInterval(t); r(); } }, 200); run.done.finally(() => clearInterval(t)); })]);
      if (job.cancelled) throw new Error('Cancelled');
      const problem = errors.split('\n').filter((l) => !l.startsWith('__serop_')).join('\n').trim();
      if (errors.includes(NO_TOOL)) throw Object.assign(new Error(`${target.dbType === 'postgres' ? 'pg_dump' : 'mysqldump'} was not found ${target.container ? 'in the container' : 'on the server'}.`), { noTool: true });
      if (errors.includes(FAILED) || !written) throw new Error(problem || 'The dump tool gave no output.');
      // Both tools end with this line. Without it the file stops halfway.
      if (!/database dump complete|Dump completed/.test(tail.toString())) throw new Error(`The connection ended before the backup was complete.${problem ? ` ${problem}` : ''}`);
      fs.renameSync(part, file);
      report();
      log('Database exported', { dbType: target.dbType, mode, received, written, ms: Date.now() - began });
      return { ok: true, file, received, written, ms: Date.now() - began };
    } catch (err) {
      fs.rmSync(part, { force: true });
      job.stop();
      if (job.cancelled) return { ok: false, cancelled: true };
      log('Database export failed', { dbType: target.dbType, error: err.message });
      return { ok: false, error: err.message || String(err), noTool: !!err.noTool };
    } finally {
      clearInterval(timer);
      clearInterval(alive);
      jobs.delete(id);
    }
  }

  ipcMain.handle('db-export:save', async (_, opts) => {
    const base = String(opts.target.database || 'database').replace(/[^\w.-]+/g, '_');
    const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', '-').replace(':', '');
    const picked = await dialog.showSaveDialog(getWindow(), {
      title: 'Save database backup',
      defaultPath: `${base}-${opts.mode === 'full' ? '' : `${opts.mode}-`}${stamp}.sql`,
      filters: [{ name: 'SQL', extensions: ['sql'] }, { name: 'Compressed SQL', extensions: ['gz'] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
    return dump(opts, picked.filePath);
  });

  /** The same backup as text, for uploading. */
  ipcMain.handle('db-export:text', async (_, opts) => {
    const file = path.join(os.tmpdir(), `serop-backup-${Date.now()}.sql`);
    const r = await dump(opts, file);
    if (!r.ok) return r;
    try {
      return { ok: true, sql: fs.readFileSync(file, 'utf8') };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  ipcMain.handle('db-export:cancel', (_, { id }) => {
    const job = jobs.get(id);
    if (job) { job.cancelled = true; job.stop(); }
  });

  return { dump };
}

module.exports = { registerDbExport, dumpScript };
