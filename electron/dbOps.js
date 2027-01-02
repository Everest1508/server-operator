/**
 * Browsing and changing databases: MySQL, PostgreSQL, SQLite and Redis behind one set of channels.
 *
 * Values go to the driver as parameters, never glued into SQL. Edits from the grid run in one transaction, and each must
 * touch exactly one row or nothing is kept.
 */
const READS = /^\s*(select|explain|values|show|describe|desc|with|pragma\s+\w+\s*(\(|$))/i;
const PG_NUMERIC = new Set([20, 21, 23, 26, 700, 701, 1700]);
const MY_NUMERIC = new Set([0, 1, 2, 3, 4, 5, 8, 9, 13, 246]);
const REDIS_LIMIT = 5000;

const stripComments = (sql) => sql.replace(/--[^\n]*(\n|$)/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim();

/** Node buffers and dates do not survive the trip to the window in a readable form. */
function plain(value) {
  if (value === undefined) return null;
  if (Buffer.isBuffer(value)) return { binary: true, size: value.length, hex: value.subarray(0, 64).toString('hex') };
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return String(value);
  return value;
}

/** Splits a Redis command the way a shell would, so quoted values may hold spaces. */
function redisWords(line) {
  const words = [];
  const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    words.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c] ?? c) : m[2] ?? m[3]);
  }
  return words;
}

function registerDbOps({ ipcMain, connections, splitSqlStatements, isNoop, openSftp, log }) {
  const quote = (type, name) => (type === 'mysql' ? `\`${String(name).replace(/`/g, '``')}\`` : `"${String(name).replace(/"/g, '""')}"`);
  const tableName = (type, t) => (t.schema ? `${quote(type, t.schema)}.` : '') + quote(type, t.name);

  /** Runs one statement and returns its columns, its rows as arrays, and how many rows it changed. */
  async function exec(c, sql, params = []) {
    if (c.dbType === 'postgres') {
      // Everything but true/false arrives as the text Postgres itself prints, so no digit or microsecond is lost.
      const types = { getTypeParser: (oid) => (oid === 16 ? (v) => v === 't' : (v) => v) };
      const r = await c.dbClient.query({ text: sql, values: params.length ? params : undefined, rowMode: 'array', types });
      return { columns: (r.fields || []).map((f) => ({ name: f.name, numeric: PG_NUMERIC.has(f.dataTypeID) })), rows: r.rows || [], affected: r.rowCount };
    }
    if (c.dbType === 'mysql') {
      // JSON as text: parsed, its long numbers would be rounded.
      const typeCast = (field, next) => (field.type === 'JSON' ? field.string('utf8') : ['DATE', 'NEWDATE', 'DATETIME', 'DATETIME2', 'TIMESTAMP', 'TIMESTAMP2', 'LONGLONG', 'DECIMAL', 'NEWDECIMAL'].includes(field.type) ? field.string() : next());
      const [rows, fields] = await c.dbClient.query({ sql, values: params, rowsAsArray: true, typeCast });
      if (!Array.isArray(rows)) return { columns: [], rows: [], affected: rows.affectedRows };
      return { columns: (fields || []).map((f) => ({ name: f.name, numeric: MY_NUMERIC.has(f.columnType ?? f.type) })), rows: rows.map((r) => r.map(plain)), affected: rows.length };
    }
    const before = await sqliteAll(c, 'SELECT total_changes() AS n');
    const rows = await sqliteAll(c, sql, params);
    const after = await sqliteAll(c, 'SELECT total_changes() AS n');
    const names = rows[0] ? Object.keys(rows[0]) : [];
    return {
      columns: names.map((name) => ({ name, numeric: rows.some((r) => typeof r[name] === 'number') })),
      rows: rows.map((r) => names.map((n) => plain(r[n]))),
      affected: names.length ? rows.length : after[0].n - before[0].n,
    };
  }
  const sqliteAll = (c, sql, params = []) => new Promise((resolve, reject) => c.sqliteDb.all(sql, params, (e, rows) => (e ? reject(e) : resolve(rows || []))));
  const objects = async (c, sql, params) => { const r = await exec(c, sql, params); return r.rows.map((row) => Object.fromEntries(r.columns.map((col, i) => [col.name, row[i]]))); };

  /** One connection serves the whole view. Taking turns keeps a table refresh out of the middle of a transaction. */
  const turn = (c, work) => {
    const run = (c.queue || Promise.resolve()).then(work, work);
    c.queue = run.catch(() => {});
    return run;
  };
  const handle = (channel, work, { queued = true } = {}) => ipcMain.handle(channel, async (_, opts) => {
    const c = connections.get(opts.serverId);
    if (!c) return { ok: false, error: 'Not connected to a database' };
    try {
      return { ok: true, ...(await (queued ? turn(c, () => work(c, opts)) : work(c, opts))) };
    } catch (err) {
      log('Database error', { channel, error: err.message });
      const hint = err.code === '25P02' ? ' Run ROLLBACK to leave the failed transaction.' : '';
      return { ok: false, error: (err.message || String(err)) + hint };
    }
  });

  // --- SQLite files on a server: the app works on a copy, so a change has to be sent back. ---
  const sftpStat = (sftp, file) => new Promise((resolve) => sftp.stat(file, (e, s) => resolve(e ? null : { mtime: s.mtime, size: s.size })));
  async function rememberSqlite(c) {
    if (!c.localTmp) return;
    const sftp = await openSftp(c.sshConn);
    c.remoteStat = await sftpStat(sftp, c.filePath);
    sftp.end();
  }
  async function pushSqlite(c) {
    if (!c.localTmp) return;
    const sftp = await openSftp(c.sshConn);
    try {
      const now = await sftpStat(sftp, c.filePath);
      const wal = await sftpStat(sftp, `${c.filePath}-wal`);
      if (wal && wal.size > 0) throw new Error('Not saved: a program on the server is using this file right now. Stop it, connect again and repeat the change.');
      if (c.remoteStat && (!now || now.mtime !== c.remoteStat.mtime || now.size !== c.remoteStat.size)) throw new Error('Not saved: the file changed on the server since you opened it. Connect again to load the new version, then repeat the change.');
      const tmp = `${c.filePath}.serop-${Date.now()}`;
      await new Promise((resolve, reject) => sftp.fastPut(c.localTmp, tmp, (e) => (e ? reject(e) : resolve())));
      // Written through the existing file, so its owner and permissions stay as they are.
      const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
      await new Promise((resolve, reject) => c.sshConn.exec(`cat ${q(tmp)} > ${q(c.filePath)}; r=$?; rm -f ${q(tmp)}; exit $r`, (e, stream) => {
        if (e) return reject(e);
        let text = '';
        stream.on('data', () => {});
        stream.stderr.on('data', (d) => { text += d; });
        stream.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Not saved on the server: ${text.trim() || `exit ${code}`}`))));
      }));
      c.remoteStat = await sftpStat(sftp, c.filePath);
    } finally {
      sftp.end();
    }
  }

  // --- What is in the database ---
  handle('db:overview', async (c) => {
    if (c.dbType === 'redis') {
      const keys = [];
      let cursor = '0';
      // SCAN, not KEYS: KEYS stops a busy server until it has read every name.
      do {
        const [next, found] = await c.dbClient.scan(cursor, 'COUNT', 500);
        cursor = next;
        keys.push(...found);
      } while (cursor !== '0' && keys.length < REDIS_LIMIT);
      return { tables: [...new Set(keys)].sort().slice(0, REDIS_LIMIT).map((name) => ({ name })), more: cursor !== '0', databases: [], columns: {} };
    }
    if (c.dbType === 'sqlite') {
      const tables = await objects(c, "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name");
      const columns = {};
      for (const t of tables) columns[t.name] = (await objects(c, `PRAGMA table_info(${quote('sqlite', t.name)})`)).map((x) => x.name);
      return { tables: tables.map((t) => ({ name: t.name, view: t.type === 'view' })), databases: [], columns };
    }
    const columns = {};
    const pg = c.dbType === 'postgres';
    const tables = await objects(c, pg
      ? `SELECT n.nspname AS "schema", c.relname AS "name", c.relkind IN ('v','m') AS "view", c.reltuples::bigint AS "rows" FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind IN ('r','p','v','m','f') AND NOT c.relispartition AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' ORDER BY n.nspname <> 'public', 1, 2`
      : 'SELECT TABLE_NAME AS name, TABLE_TYPE = \'VIEW\' AS view, TABLE_ROWS AS `rows` FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY 1');
    for (const r of await objects(c, pg
      ? "SELECT table_schema AS s, table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1, 2, ordinal_position LIMIT 20000"
      : 'SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY 1, ORDINAL_POSITION LIMIT 20000')) {
      const key = pg && r.s !== 'public' ? `${r.s}.${r.t}` : r.t;
      (columns[key] ||= []).push(r.c);
    }
    const databases = (await objects(c, pg ? 'SELECT datname AS name FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY 1' : 'SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA ORDER BY 1')).map((d) => d.name);
    const [{ name: current }] = await objects(c, pg ? 'SELECT current_database() AS name' : 'SELECT DATABASE() AS name');
    // Postgres says -1 for a table it has never counted.
    return { tables: tables.map((t) => ({ schema: pg && t.schema !== 'public' ? t.schema : undefined, name: t.name, view: !!Number(t.view), rows: Number(t.rows) >= 0 && t.rows !== null ? Number(t.rows) : undefined })), databases, current, columns };
  });

  async function structure(c, table) {
    if (c.dbType === 'sqlite') {
      const id = quote('sqlite', table.name);
      const cols = await objects(c, `PRAGMA table_info(${id})`);
      const indexes = [];
      for (const i of await objects(c, `PRAGMA index_list(${id})`)) indexes.push({ name: i.name, unique: !!i.unique, columns: (await objects(c, `PRAGMA index_info(${quote('sqlite', i.name)})`)).map((x) => x.name) });
      return {
        columns: cols.map((x) => ({ name: x.name, type: x.type || '', nullable: !x.notnull && !x.pk, default: x.dflt_value, key: x.pk > 0 })),
        indexes,
        links: (await objects(c, `PRAGMA foreign_key_list(${id})`)).map((f) => ({ column: f.from, table: { name: f.table }, to: f.to })),
      };
    }
    if (c.dbType === 'mysql') {
      const cols = await objects(c, `SHOW COLUMNS FROM ${tableName('mysql', table)}`);
      const byIndex = new Map();
      if (!table.view) for (const r of await objects(c, `SHOW INDEX FROM ${tableName('mysql', table)}`)) {
        if (!byIndex.has(r.Key_name)) byIndex.set(r.Key_name, { name: r.Key_name, unique: !Number(r.Non_unique), columns: [] });
        byIndex.get(r.Key_name).columns.push(r.Column_name);
      }
      return {
        columns: cols.map((x) => ({ name: x.Field, type: String(x.Type), nullable: x.Null === 'YES', default: x.Default, key: x.Key === 'PRI', auto: /auto_increment|generated/i.test(x.Extra || ''), values: /^enum\(/i.test(x.Type) ? [...String(x.Type).matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'")) : undefined })),
        indexes: [...byIndex.values()],
        links: (await objects(c, 'SELECT COLUMN_NAME AS c, REFERENCED_TABLE_NAME AS t, REFERENCED_COLUMN_NAME AS r FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL', [table.name])).map((f) => ({ column: f.c, table: { name: f.t }, to: f.r })),
      };
    }
    const id = tableName('postgres', table);
    const cols = await objects(c, `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS "default", a.attidentity <> '' OR a.attgenerated <> '' AS auto,
      (SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid) AS "values",
      EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY(i.indkey)) AS key
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [id]);
    const indexes = await objects(c, `SELECT i.relname AS name, x.indisunique AS "unique", array_to_json(ARRAY(SELECT pg_get_indexdef(x.indexrelid, k, true) FROM generate_series(1, x.indnkeyatts) k)) AS columns
      FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid WHERE x.indrelid = $1::regclass ORDER BY NOT x.indisprimary, 1`, [id]);
    const links = await objects(c, `SELECT a.attname AS c, n.nspname AS s, t.relname AS t, b.attname AS r FROM pg_constraint k JOIN pg_class t ON t.oid = k.confrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1] JOIN pg_attribute b ON b.attrelid = k.confrelid AND b.attnum = k.confkey[1]
      WHERE k.contype = 'f' AND k.conrelid = $1::regclass AND array_length(k.conkey, 1) = 1`, [id]);
    return { columns: cols.map((x) => ({ ...x, values: x.values ? JSON.parse(x.values) : undefined })), indexes: indexes.map((i) => ({ ...i, columns: JSON.parse(i.columns) })), links: links.map((f) => ({ column: f.c, table: { schema: f.s === 'public' ? undefined : f.s, name: f.t }, to: f.r })) };
  }
  handle('db:structure', (c, { table }) => structure(c, table));

  /** Filters as SQL with its parameters. `at` is how many parameters come before. */
  function where(c, filters, at = 0) {
    const params = [];
    const mark = (v) => { params.push(v); return c.dbType === 'postgres' ? `$${at + params.length}` : '?'; };
    const parts = (filters || []).map(({ column, op, value }) => {
      const col = quote(c.dbType, column);
      const like = (v) => {
        const text = v.replace(/[!%_]/g, '!$&');
        return c.dbType === 'postgres' ? `CAST(${col} AS text) ILIKE ${mark(op === 'starts' ? `${text}%` : `%${text}%`)} ESCAPE '!'` : `${col} LIKE ${mark(op === 'starts' ? `${text}%` : `%${text}%`)} ESCAPE '!'`;
      };
      switch (op) {
        case 'null': return `${col} IS NULL`;
        case 'notnull': return `${col} IS NOT NULL`;
        case 'contains': case 'starts': return like(String(value));
        case '=': case '<>': case '>': case '>=': case '<': case '<=': return `${col} ${op} ${mark(value)}`;
        default: throw new Error(`Unknown filter: ${op}`);
      }
    });
    return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
  }

  handle('db:rows', async (c, { table, filters, sort, keys, limit, offset }) => {
    const w = where(c, filters);
    // The primary key comes last, so equal rows keep their place and no row shows up on two pages.
    const by = [...(sort ? [`${quote(c.dbType, sort.column)} ${sort.desc ? 'DESC' : 'ASC'}`] : []), ...(keys || []).filter((k) => k !== sort?.column).map((k) => quote(c.dbType, k))];
    const order = by.length ? ` ORDER BY ${by.join(', ')}` : '';
    const n = Math.min(Math.max(1, Number(limit) || 100), 1000);
    const r = await exec(c, `SELECT * FROM ${tableName(c.dbType, table)}${w.sql}${order} LIMIT ${n + 1} OFFSET ${Math.max(0, Number(offset) || 0)}`, w.params);
    return { columns: r.columns, rows: r.rows.slice(0, n), more: r.rows.length > n };
  });
  handle('db:count', async (c, { table, filters }) => {
    const w = where(c, filters);
    const r = await exec(c, `SELECT COUNT(*) FROM ${tableName(c.dbType, table)}${w.sql}`, w.params);
    return { count: Number(r.rows[0][0]) };
  });

  /** One edited, new or deleted row as SQL. */
  function changeSql(c, table, change) {
    const params = [];
    const mark = (v) => { params.push(v); return c.dbType === 'postgres' ? `$${params.length}` : '?'; };
    const name = tableName(c.dbType, table);
    const match = () => Object.entries(change.where).map(([col, v]) => {
      const id = quote(c.dbType, col);
      if (v === null) return `${id} IS NULL`;
      // Without a primary key every column is compared, and some Postgres types (json) can only be compared as text.
      return c.dbType === 'postgres' && change.asText ? `CAST(${id} AS text) = ${mark(String(v))}` : `${id} = ${mark(v)}`;
    }).join(' AND ');
    if (change.type === 'insert') {
      const cols = Object.keys(change.values);
      if (!cols.length) return { sql: `INSERT INTO ${name} ${c.dbType === 'mysql' ? '() VALUES ()' : 'DEFAULT VALUES'}`, params };
      return { sql: `INSERT INTO ${name} (${cols.map((x) => quote(c.dbType, x)).join(', ')}) VALUES (${cols.map((x) => mark(change.values[x])).join(', ')})`, params };
    }
    if (!Object.keys(change.where || {}).length) throw new Error('This row cannot be told apart from the others.');
    if (change.type === 'delete') return { sql: `DELETE FROM ${name} WHERE ${match()}`, params };
    const set = Object.entries(change.values).map(([col, v]) => `${quote(c.dbType, col)} = ${mark(v)}`).join(', ');
    return { sql: `UPDATE ${name} SET ${set} WHERE ${match()}`, params };
  }
  handle('db:apply', async (c, { table, changes }) => {
    await exec(c, 'BEGIN');
    try {
      for (const change of changes) {
        const { sql, params } = changeSql(c, table, change);
        const { affected } = await exec(c, sql, params);
        if (affected !== 1) {
          throw new Error(affected === 0
            ? 'Nothing was saved: a row was changed or removed by someone else. Reload and try again.'
            : `Nothing was saved: ${affected} identical rows would change. The table has no primary key to tell them apart.`);
        }
      }
      await exec(c, 'COMMIT');
    } catch (err) {
      await exec(c, 'ROLLBACK').catch(() => {});
      throw err;
    }
    await pushSqlite(c);
    return { saved: changes.length };
  });

  // --- The SQL tab ---
  handle('db:run', async (c, { sql, limit }) => {
    if (c.dbType === 'redis') {
      const results = [];
      for (const line of sql.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) {
        const started = Date.now();
        const [cmd, ...args] = redisWords(line);
        const reply = await c.dbClient.call(cmd, ...args);
        const rows = Array.isArray(reply) ? reply.map((v, i) => [i + 1, plain(Array.isArray(v) ? JSON.stringify(v) : v)]) : [[plain(reply)]];
        results.push({ sql: line, columns: Array.isArray(reply) ? [{ name: '#', numeric: true }, { name: 'value' }] : [{ name: 'reply' }], rows, ms: Date.now() - started });
      }
      return { results };
    }
    const statements = splitSqlStatements(sql, c.dbType === 'mysql').filter((s) => !isNoop(s));
    const results = [];
    let wrote = false;
    let began = false;
    let error;
    for (const statement of statements) {
      const bare = stripComments(statement);
      const started = Date.now();
      // Read one row more than asked for, to know whether there are more.
      const capped = limit > 0 && /^(select|with)\b/i.test(bare) && !/\b(limit|fetch|into|insert|update|delete|for\s+(update|share))\b/i.test(bare);
      try {
        const r = await exec(c, capped ? `${statement.replace(/;\s*$/, '')}\nLIMIT ${limit + 1}` : statement);
        const isRead = READS.test(bare);
        if (!isRead || (r.affected > 0 && !r.columns.length)) wrote = true;
        results.push({ sql: statement, columns: r.columns, rows: capped ? r.rows.slice(0, limit) : r.rows, more: capped && r.rows.length > limit, affected: r.columns.length || isRead ? undefined : r.affected, ms: Date.now() - started });
      } catch (err) {
        error = { message: err.message || String(err), sql: statement, position: err.position ? Number(err.position) : undefined, hint: err.hint };
        if (began) { await exec(c, 'ROLLBACK').catch(() => {}); error.hint = [err.hint, 'The transaction was rolled back.'].filter(Boolean).join(' '); }
        break;
      }
      if (/^(begin|start\s+transaction)\b/i.test(bare)) began = true;
      if (/^(commit|rollback|end)\b/i.test(bare)) began = false;
    }
    if (wrote) await pushSqlite(c);
    return { results, failed: error, wrote };
  });

  /** Stops what is running, from a second connection where the database needs that. */
  handle('db:stop', async (c) => {
    if (c.sqliteDb) { c.sqliteDb.interrupt(); return {}; }
    const address = { host: c.tunnelServer ? '127.0.0.1' : c.remoteHost, port: c.localPort, user: c.username, password: c.password };
    if (c.dbType === 'postgres') {
      const { Client } = require('pg');
      const other = new Client({ ...address, database: c.databaseName, connectionTimeoutMillis: 8000 });
      await other.connect();
      try { await other.query('SELECT pg_cancel_backend($1)', [c.dbClient.processID]); } finally { await other.end(); }
    } else if (c.dbType === 'mysql') {
      const other = await require('mysql2/promise').createConnection({ ...address, connectTimeout: 8000 });
      try { await other.query(`KILL QUERY ${Number(c.dbClient.connection?.threadId ?? c.dbClient.threadId)}`); } finally { await other.end(); }
    }
    return {};
  }, { queued: false });

  handle('db:key', async (c, { key }) => {
    const r = c.dbClient;
    const type = await r.type(key);
    const ttl = await r.ttl(key);
    const pairs = (flat) => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; };
    const cols = (...names) => names.map((name) => ({ name }));
    switch (type) {
      case 'string': return { type, ttl, columns: cols('value'), rows: [[await r.get(key)]] };
      case 'hash': return { type, ttl, columns: cols('field', 'value'), rows: pairs((await r.hscan(key, 0, 'COUNT', 1000))[1]) };
      case 'list': return { type, ttl, columns: cols('index', 'value'), rows: (await r.lrange(key, 0, 999)).map((v, i) => [i, v]) };
      case 'set': return { type, ttl, columns: cols('member'), rows: (await r.sscan(key, 0, 'COUNT', 1000))[1].map((v) => [v]) };
      case 'zset': return { type, ttl, columns: cols('member', 'score'), rows: pairs(await r.zrange(key, 0, 999, 'WITHSCORES')) };
      case 'stream': return { type, ttl, columns: cols('id', 'fields'), rows: (await r.xrange(key, '-', '+', 'COUNT', 1000)).map(([id, f]) => [id, JSON.stringify(Object.fromEntries(pairs(f)))]) };
      case 'none': throw new Error('This key no longer exists.');
      default: return { type, ttl, columns: cols('note'), rows: [[`Values of type ${type} cannot be shown here.`]] };
    }
  });

  return { rememberSqlite, pushSqlite };
}

module.exports = { registerDbOps, redisWords };
