import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Cloud, Database, Download, Eye, KeyRound, Loader2, MoreHorizontal, Plus, RefreshCw, SquareTerminal, Table2, Unplug, X, Search } from 'lucide-react';
import { useMonaco } from '@monaco-editor/react';
import EyeIcon from './icons/EyeIcon';
import EyeOffIcon from './icons/EyeOffIcon';
import type { ServerConnection, ProxySettings } from '../types';
import { Select } from './Select';
import { Field, Message, Section } from './ui/view';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { confirmDialog } from '../utils/confirm';
import { showMenu, type MenuEntry } from '../workbench/Menu';
import { dbApi, quoteTable, saveText, tableKey, type DbType, type Filter, type Overview, type TableRef } from '../database/dbApi';
import { cancelExport, runExport, size, useExportJob } from '../database/exportJob';
import { TableTab } from '../database/TableTab';
import { SqlTab } from '../database/SqlTab';
import { KeyTab } from '../database/KeyTab';

type ExportMode = 'schema' | 'data' | 'full';
interface Target { dbType: DbType; host: string; port: string; username: string; password: string; database: string; filePath: string; /** The Docker container it runs in, when picked from the list. */ container?: string }
interface DockerDatabaseTarget extends Omit<Target, 'filePath'> { id: string; name: string; image: string; state?: string; status?: string; source: 'published-port' | 'container-ip' | 'default-port' }
type Tab = { id: string; kind: 'table' | 'key'; table: TableRef; filters?: Filter[] } | { id: string; kind: 'sql'; title: string; initial?: string };

const ENGINES: Record<DbType, { label: string; port: string; user: string; database: string }> = {
  mysql: { label: 'MySQL or MariaDB', port: '3306', user: 'root', database: '' },
  postgres: { label: 'PostgreSQL', port: '5432', user: 'postgres', database: '' },
  redis: { label: 'Redis', port: '6379', user: '', database: '0' },
  sqlite: { label: 'SQLite file', port: '', user: '', database: '' },
};
const blank = (dbType: DbType): Target => ({ dbType, host: '127.0.0.1', port: ENGINES[dbType].port, username: ENGINES[dbType].user, password: '', database: ENGINES[dbType].database, filePath: '' });
const describe = (t: Omit<Target, 'password'>) => (t.dbType === 'sqlite' ? t.filePath : `${t.username ? `${t.username}@` : ''}${t.host}:${t.port}${t.database ? `/${t.database}` : ''}`);

const SLOW_NOTE = (type: DbType) => (type === 'postgres' ? 'It is slow, and it leaves out views, functions, triggers and every schema except public.' : 'It is slow, and it leaves out views, routines and triggers.');

/** Databases used on a server, without passwords. */
const recentKey = (serverId: string) => `serop-db-recent:${serverId}`;
function readRecent(serverId: string): Omit<Target, 'password'>[] {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(serverId)) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

interface DatabaseViewProps {
  currentServer: ServerConnection;
  proxy: ProxySettings;
  activeView?: string;
  connectedSqlitePath?: string | null;
  onSqliteDisconnect?: () => void;
}

export function DatabaseView({ currentServer, proxy, activeView, connectedSqlitePath, onSqliteDisconnect }: DatabaseViewProps) {
  const serverId = currentServer.id;
  const [form, setForm] = useState<Target>(() => blank('mysql'));
  const [showPassword, setShowPassword] = useState(false);
  const [recent, setRecent] = useState(() => readRecent(serverId));
  /** The database in use. Null: none. */
  const [conn, setConn] = useState<Target | null>(null);
  const [connecting, setConnecting] = useState('');
  const [error, setError] = useState('');

  const [docker, setDocker] = useState<DockerDatabaseTarget[]>([]);
  const [dockerLoading, setDockerLoading] = useState(false);
  const [dockerError, setDockerError] = useState('');
  /** The connect page: what is typed in its search, the type shown, and whether the form is open. */
  const [find, setFind] = useState('');
  const [only, setOnly] = useState<DbType | ''>('');
  const [formOpen, setFormOpen] = useState(false);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState('');
  const [reading, setReading] = useState(false);
  const [search, setSearch] = useState('');

  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeTab, setActiveTab] = useState('');
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const nextSql = useRef(1);

  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [working, setWorking] = useState('');
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const importFullFileInputRef = useRef<HTMLInputElement | null>(null);
  const [cloudBackups, setCloudBackups] = useState<any[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState('');

  const scope = conn ? `${serverId}:${conn.dbType}:${(conn.dbType === 'sqlite' ? conn.filePath : conn.database) || 'default'}` : '';

  const refresh = async () => {
    setReading(true);
    const r = await dbApi.overview(serverId);
    setReading(false);
    setOverviewError(r.ok ? '' : r.error);
    if (r.ok) setOverview(r);
  };

  const newQuery = (initial?: string, title?: string) => {
    const n = nextSql.current++;
    const id = `sql-${n}`;
    setTabs((t) => [...t, { id, kind: 'sql', title: title ?? (n === 1 ? 'Query' : `Query ${n}`), initial }]);
    setActiveTab(id);
  };
  const start = (target: Target) => {
    setConn(target);
    setConnecting('');
    setError('');
    setFormOpen(false);
    setFind('');
    setNotice(null);
    setOverview(null);
    setSearch('');
    setDirty({});
    nextSql.current = 2;
    setTabs([{ id: 'sql-1', kind: 'sql', title: target.dbType === 'redis' ? 'Commands' : 'Query' }]);
    setActiveTab('sql-1');
    void refresh();
  };

  const attempt = useRef(0);
  const connect = async (target: Target, name: string) => {
    if (!window.serverOperator || connecting) return;
    const mine = ++attempt.current;
    setConnecting(name);
    setError('');
    setForm(target);
    const { dbType, filePath, container: _container, ...rest } = target;
    const late = new Promise<{ ok: false; error: string }>((resolve) => setTimeout(() => resolve({ ok: false, error: 'No answer after 20 seconds. Check the address and that the database is running.' }), 20000));
    const r = await Promise.race([
      window.serverOperator.connectDatabase({ connection: currentServer, proxy, dbType, config: dbType === 'sqlite' ? { filePath } : rest }),
      late,
    ]).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    if (mine !== attempt.current) return;
    setConnecting('');
    if (!r.ok) { setConn(null); setTabs([]); setError(r.error || 'Could not connect'); return; }
    const { password: _, container: _c, ...safe } = target;
    const list = [safe, ...readRecent(serverId).filter((x) => describe(x) !== describe(safe) || x.dbType !== safe.dbType)].slice(0, 6);
    try { localStorage.setItem(recentKey(serverId), JSON.stringify(list)); } catch { /* storage full */ }
    setRecent(list);
    start(target);
  };

  const unsaved = Object.values(dirty).filter(Boolean).length;
  const mayLeave = async () => !unsaved || confirmDialog('Some tables have unsaved changes. Discard them?', { confirmLabel: 'Discard', server: null });
  const reset = () => { attempt.current++; setConn(null); setConnecting(''); setTabs([]); setOverview(null); setNotice(null); setDirty({}); };
  const disconnect = async () => {
    if (!await mayLeave()) return;
    const wasFile = conn?.dbType === 'sqlite';
    reset();
    await window.serverOperator?.disconnectDatabase({ serverId });
    if (wasFile) onSqliteDisconnect?.();
  };

  // A SQLite file opened from the file explorer is already connected.
  useEffect(() => {
    if (connectedSqlitePath) start({ ...blank('sqlite'), filePath: connectedSqlitePath });
  }, [connectedSqlitePath]); // eslint-disable-line react-hooks/exhaustive-deps

  const findDocker = async () => {
    if (!window.serverOperator?.getDockerDatabases) return;
    setDockerLoading(true);
    const r = await window.serverOperator.getDockerDatabases({ connection: currentServer, proxy }).catch((e) => ({ ok: false as const, error: String(e), databases: undefined }));
    setDockerLoading(false);
    setDockerError(r.ok ? '' : r.error || 'Could not look for containers');
    setDocker((r.databases as DockerDatabaseTarget[]) || []);
  };
  // The view stays mounted while hidden, so it only looks once it is opened.
  const looked = useRef('');
  useEffect(() => {
    if (activeView !== 'database' || looked.current === serverId) return;
    looked.current = serverId;
    void findDocker();
  }, [serverId, activeView]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another server: let go of the database on the one before.
  const previous = useRef(serverId);
  useEffect(() => {
    if (previous.current === serverId) return;
    void window.serverOperator?.disconnectDatabase({ serverId: previous.current });
    previous.current = serverId;
    reset();
    setDocker([]);
    setError('');
    setFind('');
    setOnly('');
    setFormOpen(false);
    setRecent(readRecent(serverId));
  }, [serverId]);

  // Table and column names while typing SQL.
  const monaco = useMonaco();
  useEffect(() => {
    if (!monaco || !overview || conn?.dbType === 'redis') return;
    const kinds = monaco.languages.CompletionItemKind;
    const provider = monaco.languages.registerCompletionItemProvider('sql', {
      triggerCharacters: ['.'],
      provideCompletionItems: (model, position) => {
        const word = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
        const text = model.getValue();
        const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
        const names = Object.keys(overview.columns);
        const owner = before.match(/["`]?(\w+)["`]?\.$/)?.[1];
        // `o.` after `orders o` offers the columns of orders.
        const alias = owner && text.match(new RegExp(`["\`]?([\\w.]+)["\`]?\\s+(?:as\\s+)?${owner}\\b`, 'i'))?.[1];
        const used = owner ? names.filter((n) => n === owner || n === alias) : names.filter((n) => new RegExp(`\\b${n.replace(/[^\w.]/g, '\\$&')}\\b`, 'i').test(text));
        const columns = [...new Map(used.flatMap((t) => overview.columns[t].map((c) => [c, t] as const)))];
        return {
          suggestions: [
            ...columns.map(([label, table]) => ({ label, kind: kinds.Field, insertText: label, detail: table, sortText: `0${label}`, range })),
            ...(owner ? [] : overview.tables.map((t) => ({ label: tableKey(t), kind: kinds.Class, insertText: tableKey(t), detail: t.view ? 'view' : 'table', sortText: `1${t.name}`, range }))),
            ...(owner ? [] : ['SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT JOIN', 'ON', 'GROUP BY', 'ORDER BY', 'LIMIT', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'AND', 'OR', 'NOT', 'NULL', 'COUNT(*)', 'DISTINCT', 'HAVING', 'AS', 'DESC'].map((k) => ({ label: k, kind: kinds.Keyword, insertText: k, sortText: `2${k}`, range }))),
          ],
        };
      },
    });
    return () => provider.dispose();
  }, [monaco, overview, conn?.dbType]);

  const openTable = (table: TableRef, filters: Filter[] = []) => {
    const known = overview?.tables.find((t) => tableKey(t) === tableKey(table)) ?? table;
    const id = `${conn?.dbType === 'redis' ? 'key' : 'table'}:${tableKey(table)}${filters.length ? `?${JSON.stringify(filters)}` : ''}`;
    setTabs((t) => (t.some((x) => x.id === id) ? t : [...t, { id, kind: conn?.dbType === 'redis' ? 'key' : 'table', table: known, filters }]));
    setActiveTab(id);
  };
  const closeTab = async (id: string) => {
    if (dirty[id] && !await confirmDialog('This table has unsaved changes. Discard them?', { confirmLabel: 'Discard', server: null })) return;
    setDirty(({ [id]: _, ...rest }) => rest);
    const i = tabs.findIndex((t) => t.id === id);
    const rest = tabs.filter((t) => t.id !== id);
    setTabs(rest);
    if (activeTab === id) setActiveTab(rest[Math.min(i, rest.length - 1)]?.id ?? '');
  };

  const exportNow = useExportJob();
  /** Saves a backup with the database's own tool. Reading it table by table is only offered when there is no such tool. */
  const download = async (target: Target, mode: ExportMode, name: string) => {
    setNotice(null);
    if (target.dbType !== 'sqlite') {
      const r = await runExport<{ file: string; written: number; received: number; ms: number }>('save', { connection: currentServer, proxy, target, mode }, name);
      if (r.cancelled) return;
      if (r.ok) { setNotice({ tone: 'success', text: `Saved ${name} to ${r.file} (${size(r.written)}, ${Math.max(1, Math.round(r.ms / 1000))} s).` }); return; }
      const isOpen = conn && describe(conn) === describe(target) && conn.dbType === target.dbType;
      if (!r.noTool || !isOpen) { setNotice({ tone: 'error', text: `${name} was not saved. ${r.error}${r.noTool ? ' Open the database first to save it the slow way.' : ''}` }); return; }
      if (!await confirmDialog(`${r.error}\n\nServer Operator can read every table itself instead. ${SLOW_NOTE(target.dbType)}`, { title: 'Save the slow way?', confirmLabel: 'Save anyway', danger: false })) return;
    }
    setWorking('Reading every table…');
    const res = await window.serverOperator!.exportDatabaseSql({ serverId, mode }).catch((e) => ({ ok: false as const, error: String(e), sql: undefined, filename: undefined }));
    setWorking('');
    if (res.ok && res.sql !== undefined) saveText(res.sql, res.filename || `${name}.sql`, 'application/sql');
    else setNotice({ tone: 'error', text: res.error || 'SQL export failed' });
  };

  const handleImportSqlFile = async (file: File | null) => {
    if (!file || !currentServer || !window.serverOperator?.importDatabaseSql) return;
    setWorking('Importing…');
    setNotice(null);

    try {
      const sql = await file.text();
      const res = await window.serverOperator.importDatabaseSql({ serverId: currentServer.id, sql });
      if (res.ok) {
        setNotice({ tone: 'success', text: `Imported ${res.statements || 0} SQL statements from ${file.name}` });
        await refresh();
      } else {
        const extra = res.lastStatement ? `\n\nFailed on: ${res.lastStatement}` : '';
        setNotice({ tone: 'error', text: (res.error || 'SQL import failed') + extra });
      }
    } catch (err: any) {
      setNotice({ tone: 'error', text: err.message || String(err) });
    } finally {
      setWorking('');
      if (importFileInputRef.current) importFileInputRef.current.value = '';
    }
  };

  const handleImportFullSqlFile = async (file: File | null) => {
    if (!file || !currentServer || !window.serverOperator?.importFullDatabaseSql) return;
    if (!await confirmDialog(`Wipe the current database and import "${file.name}"?\n\nEverything in the database now will be deleted first. This cannot be undone.`, { confirmLabel: 'Delete' })) {
      if (importFullFileInputRef.current) importFullFileInputRef.current.value = '';
      return;
    }
    setWorking('Importing…');
    setNotice(null);

    try {
      const sql = await file.text();
      const res = await window.serverOperator.importFullDatabaseSql({ serverId: currentServer.id, sql });
      if (res.ok) {
        setNotice({ tone: 'success', text: `Imported ${res.statements || 0} SQL statements from ${file.name} (full wipe + import)` });
        await refresh();
      } else {
        const extra = res.lastStatement ? `\n\nFailed on: ${res.lastStatement}` : '';
        setNotice({ tone: 'error', text: (res.error || 'Full import failed') + extra });
      }
    } catch (err: any) {
      setNotice({ tone: 'error', text: err.message || String(err) });
    } finally {
      setWorking('');
      if (importFullFileInputRef.current) importFullFileInputRef.current.value = '';
    }
  };

  const loadCloudinaryBackups = async () => {
    if (!window.serverOperator?.cloudinaryListBackups) return;
    setCloudLoading(true);
    setCloudError('');
    try {
      const res = await window.serverOperator.cloudinaryListBackups();
      if (res.ok) {
        setCloudBackups(res.backups || []);
      } else {
        setCloudError(res.error || 'Failed to list Cloudinary backups');
      }
    } catch (err: any) {
      setCloudError(err.message || String(err));
    } finally {
      setCloudLoading(false);
    }
  };

  const handleBackupToCloudinary = async () => {
    if (!window.serverOperator?.cloudinaryUploadBackup || !window.serverOperator?.exportDatabaseSql) return;
    setWorking('Backing up…');
    setNotice(null);
    try {
      let exportRes: { ok: boolean; sql?: string; filename?: string; error?: string; cancelled?: boolean; noTool?: boolean } = conn!.dbType === 'sqlite' ? { ok: false, noTool: true } : await runExport<{ sql: string }>('text', { connection: currentServer, proxy, target: conn!, mode: 'full' }, conn!.database);
      if (exportRes.cancelled) return;
      if (exportRes.noTool && (conn!.dbType === 'sqlite' || await confirmDialog(`${exportRes.error}\n\nServer Operator can read every table itself instead. ${SLOW_NOTE(conn!.dbType)}`, { title: 'Back up the slow way?', confirmLabel: 'Back up anyway', danger: false }))) {
        exportRes = await window.serverOperator.exportDatabaseSql({ serverId: currentServer!.id, mode: 'full' });
      }
      if (!exportRes.ok || !exportRes.sql) {
        setNotice({ tone: 'error', text: exportRes.error || 'Export failed' });
        return;
      }
      const filename = exportRes.filename || `database-backup-${Date.now()}.sql`;
      const uploadRes = await window.serverOperator.cloudinaryUploadBackup({
        sql: exportRes.sql,
        filename,
        serverName: currentServer?.name || '',
        dbType: conn?.dbType || '',
        dbName: conn?.database || '',
      });
      if (uploadRes.ok) {
        setNotice({ tone: 'success', text: 'Backed up to Cloudinary.' });
        loadCloudinaryBackups();
      } else {
        setNotice({ tone: 'error', text: uploadRes.error || 'Upload failed' });
      }
    } catch (err: any) {
      setNotice({ tone: 'error', text: err.message || String(err) });
    } finally {
      setWorking('');
    }
  };

  const handleRestoreFromCloudinary = async (publicId: string) => {
    if (!window.serverOperator?.cloudinaryDownloadBackup || !window.serverOperator?.importDatabaseSql) return;
    const name = cloudBackups.find((b) => b.publicId === publicId)?.filename || 'this backup';
    if (!await confirmDialog(`Restore "${name}" into the connected database?\n\nIts SQL runs against your data and may overwrite existing rows.`)) return;
    setWorking('Restoring…');
    setNotice(null);
    try {
      const downloadRes = await window.serverOperator.cloudinaryDownloadBackup({ publicId });
      if (!downloadRes.ok || !downloadRes.sql) {
        setNotice({ tone: 'error', text: downloadRes.error || 'Download failed' });
        return;
      }
      const importRes = await window.serverOperator.importDatabaseSql({ serverId: currentServer!.id, sql: downloadRes.sql });
      if (importRes.ok) {
        setNotice({ tone: 'success', text: `Restored. ${importRes.statements || 0} statements ran.` });
        await refresh();
      } else {
        setNotice({ tone: 'error', text: importRes.error || 'Import failed' });
      }
    } catch (err: any) {
      setNotice({ tone: 'error', text: err.message || String(err) });
    } finally {
      setWorking('');
    }
  };

  const downloadMenu = (target: Target, name: string): MenuEntry[] => [
    { heading: `Download ${name}` },
    { label: 'Everything…', disabled: !!exportNow, run: () => download(target, 'full', name) },
    { label: 'Tables only, no rows…', disabled: !!exportNow, run: () => download(target, 'schema', name) },
    { label: 'Rows only…', disabled: !!exportNow, run: () => download(target, 'data', name) },
  ];
  const databaseMenu = (): MenuEntry[] => [
    { label: 'Back up to Cloudinary', disabled: !!working || !!exportNow, run: handleBackupToCloudinary },
    'sep',
    { heading: 'Import' },
    { label: 'Run a .sql file…', disabled: !!working, run: () => importFileInputRef.current?.click() },
    { label: 'Empty the database, then run a .sql file…', danger: true, disabled: !!working, run: () => importFullFileInputRef.current?.click() },
  ];

  const sidebar = document.getElementById('database-sidebar-panel');
  const found = (overview?.tables ?? []).filter((t) => tableKey(t).toLowerCase().includes(search.toLowerCase()));
  // Postgres schemas other than the usual one. Named only when there are any.
  const schemas = [...new Set((overview?.tables ?? []).filter((t) => t.schema && !t.view).map((t) => t.schema!))];
  const groups = [
    { title: conn?.dbType === 'redis' ? 'Keys' : schemas.length ? 'Tables · public' : 'Tables', items: found.filter((t) => !t.view && !t.schema) },
    ...schemas.map((s) => ({ title: `Tables · ${s}`, items: found.filter((t) => t.schema === s && !t.view) })),
    { title: 'Views', items: found.filter((t) => t.view) },
  ].filter((g) => g.items.length);
  const current = tabs.find((t) => t.id === activeTab);
  const field = (key: keyof Target) => ({ id: `db-${key}`, size: 'sm' as const, value: form[key], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value }) });

  // --- The connect page ---
  const isUp = (d: DockerDatabaseTarget) => !d.state || d.state === 'running';
  const fits = (type: DbType, ...words: string[]) => (!only || only === type) && words.some((w) => w.toLowerCase().includes(find.trim().toLowerCase()));
  const boxes = docker.filter((d) => fits(d.dbType, d.name, d.database, d.port)).sort((a, b) => a.name.localeCompare(b.name));
  const up = boxes.filter(isUp);
  const down = boxes.filter((d) => !isUp(d));
  const recentShown = recent.filter((r) => fits(r.dbType, describe(r)));
  const types = (Object.keys(ENGINES) as DbType[]).filter((t) => docker.some((d) => d.dbType === t) || recent.some((r) => r.dbType === t));
  const connectForm = (
    <form onSubmit={(e) => { e.preventDefault(); void connect(form, 'form'); }}>
      <Section id="db-connection" title="New connection" note={currentServer.connectionType === 'local' ? undefined : 'The connection goes through SSH, so the database port can stay closed to the internet.'}>
        <Field label="Type"><Select size="sm" value={form.dbType} onChange={(v) => setForm(blank(v as DbType))} options={Object.entries(ENGINES).map(([value, e]) => ({ value, label: e.label }))} /></Field>
        {form.dbType === 'sqlite' ? <Field label="File" htmlFor="db-filePath"><Input {...field('filePath')} placeholder="/var/data/app.db" className="font-mono" /></Field> : (
          <>
            <Field label="Host and port" htmlFor="db-host"><span className="flex gap-1.5"><Input {...field('host')} /><Input {...field('port')} aria-label="Port" className="w-20 shrink-0" /></span></Field>
            {form.dbType !== 'redis' && <Field label="User" htmlFor="db-username"><Input {...field('username')} /></Field>}
            <Field label="Password" htmlFor="db-password">
              <span className="relative flex items-center">
                <Input {...field('password')} type={showPassword ? 'text' : 'password'} className="pr-8" />
                <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'} title={showPassword ? 'Hide' : 'Show'} className="wb-icon-btn absolute right-0">{showPassword ? <EyeOffIcon size={13} /> : <EyeIcon size={13} />}</button>
              </span>
            </Field>
            <Field label={form.dbType === 'redis' ? 'Number' : 'Database'} htmlFor="db-database"><Input {...field('database')} placeholder={form.dbType === 'redis' ? '0' : 'Leave empty to choose after connecting'} /></Field>
          </>
        )}
        <Field label=""><Button size="sm" type="submit" loading={connecting === 'form'} disabled={!!connecting || (form.dbType === 'sqlite' && !form.filePath.trim())}>{form.dbType === 'sqlite' ? 'Open' : 'Connect'}</Button></Field>
      </Section>
    </form>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg-primary text-text-primary">
      {activeView === 'database' && sidebar && createPortal(
        !conn ? <p className="wb-note p-3">Tables are listed here once you connect.</p> : (
          <div className="flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 items-center gap-0.5 border-b border-border py-1 pl-2 pr-1">
              {overview && overview.databases.length > 1
                ? <Select size="sm" containerClassName="min-w-0 flex-1" value={overview.current ?? ''} onChange={async (database) => { if (database !== overview.current && await mayLeave()) void connect({ ...conn, database }, database); }} options={[...(overview.current ? [] : [{ value: '', label: 'Choose a database…' }]), ...overview.databases.map((d) => ({ value: d, label: d }))]} />
                : <span className="min-w-0 flex-1 truncate pl-1 text-xs" title={describe(conn)}>{conn.dbType === 'sqlite' ? conn.filePath.split(/[\\/]/).pop() : overview?.current || describe(conn)}</span>}
              <button type="button" className="wb-icon-btn" title="Read the list again" aria-label="Reload the list" disabled={reading} onClick={() => void refresh()}><RefreshCw size={12} className={reading ? 'animate-spin' : ''} /></button>
              {conn.dbType !== 'redis' && <button type="button" className="wb-icon-btn" title="Download the database" aria-label="Download the database" aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'Download', downloadMenu({ ...conn, database: overview?.current || conn.database }, overview?.current || conn.database || 'database'))}><Download size={13} /></button>}
              {conn.dbType !== 'redis' && <button type="button" className="wb-icon-btn" title="Import and backup" aria-label="Database menu" aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'Database', databaseMenu())}><MoreHorizontal size={14} /></button>}
              <button type="button" className="wb-icon-btn" title="Disconnect" aria-label="Disconnect" onClick={() => void disconnect()}><Unplug size={13} /></button>
            </div>
            <div className="shrink-0 px-2 py-1.5"><Input size="sm" placeholder={conn.dbType === 'redis' ? 'Find a key' : 'Find a table'} aria-label={conn.dbType === 'redis' ? 'Find a key' : 'Find a table'} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) openTable(found[0]); if (e.key === 'Escape') setSearch(''); }} /></div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {overviewError && <div className="p-2"><Message>{overviewError}</Message></div>}
              {groups.map((g) => (
                <Section key={g.title} id={`db-list-${g.title}`} title={g.title} count={g.items.length} flush>
                  {g.items.slice(0, 1000).map((t) => (
                    <button
                      key={tableKey(t)}
                      type="button"
                      className="wb-list-row"
                      title={tableKey(t)}
                      aria-current={!!current && current.kind !== 'sql' && tableKey(current.table) === tableKey(t)}
                      onClick={() => openTable(t)}
                      onContextMenu={conn.dbType === 'redis' ? undefined : (e) => showMenu(e, t.name, [
                        { label: 'Open', run: () => openTable(t) },
                        { label: 'New query on this table', run: () => newQuery(`SELECT *\nFROM ${quoteTable(conn.dbType, t)}\nLIMIT 100;`, t.name) },
                        { label: 'Copy name', run: () => void navigator.clipboard.writeText(tableKey(t)) },
                      ])}
                    >
                      {conn.dbType === 'redis' ? <KeyRound size={13} strokeWidth={1.75} /> : t.view ? <Eye size={13} strokeWidth={1.75} /> : <Table2 size={13} strokeWidth={1.75} />}
                      <span className="truncate">{t.name}</span>
                      {t.rows !== undefined && t.rows > 0 && <span className="end tabular-nums" title="About this many rows">{Intl.NumberFormat('en', { notation: 'compact' }).format(t.rows)}</span>}
                    </button>
                  ))}
                </Section>
              ))}
              {overview && !groups.length && <p className="wb-note px-3 py-2">{search ? 'Nothing matches.' : conn.dbType === 'redis' ? 'No keys.' : 'No tables yet.'}</p>}
              {(overview?.more || groups.some((g) => g.items.length > 1000)) && <p className="wb-note px-3 py-2">The list is cut short. Search to find the rest, or read a key in Commands.</p>}
              {conn.dbType !== 'redis' && (
                <Section id="db-cloudinary" title="Cloudinary backups" count={cloudBackups.length || undefined} startFolded flush actions={<button type="button" onClick={loadCloudinaryBackups} disabled={cloudLoading} className="wb-icon-btn" title="Load the list" aria-label="Load Cloudinary backups"><RefreshCw size={12} className={cloudLoading ? 'animate-spin' : ''} /></button>}>
                  {cloudError && <div className="px-3 pb-1.5"><Message>{cloudError}</Message></div>}
                  {!cloudBackups.length && !cloudError && <p className="wb-note px-3">Press the reload button to list them. Set up Cloudinary in Settings first.</p>}
                  {cloudBackups.map((b) => (
                    <div key={b.publicId} className="wb-list-row" title={[b.filename, b.serverName, b.dbType, b.dbName, b.createdAt && new Date(b.createdAt).toLocaleString(), b.size && `${(b.size / 1024).toFixed(1)} KB`].filter(Boolean).join('\n')}>
                      <Cloud size={13} strokeWidth={1.75} /><span className="truncate">{b.filename}</span>
                      <span className="end"><Button variant="outline" size="sm" disabled={!!working} onClick={() => handleRestoreFromCloudinary(b.publicId)}>Restore</Button></span>
                    </div>
                  ))}
                </Section>
              )}
            </div>
          </div>
        ),
        sidebar,
      )}

      {exportNow && (
        <div role="status" className="flex h-8 shrink-0 items-center gap-3 border-b border-border bg-bg-secondary px-3 text-xs">
          <Loader2 size={13} className="shrink-0 animate-spin text-accent" />
          <span className="truncate">{exportNow.received ? 'Saving' : 'Preparing'} {exportNow.name}</span>
          {exportNow.received > 0 && <span className="tabular-nums text-text-muted">{size(exportNow.written)} ({size(exportNow.received)} sent), {size(exportNow.speed)}/s</span>}
          <Button variant="outline" size="sm" className="ml-auto" onClick={cancelExport}>Cancel</Button>
        </div>
      )}
      {(working || notice) && <div className="flex items-start gap-1 p-2"><div className="min-w-0 flex-1"><Message tone={working ? 'info' : notice!.tone}>{working || notice!.text}</Message></div>{!working && <button type="button" className="wb-icon-btn" title="Close" aria-label="Close message" onClick={() => setNotice(null)}><X size={12} /></button>}</div>}
      {!conn ? (
        <ConnectPage
          error={error}
          onEdit={() => { setError(''); setFormOpen(true); }}
          bar={
            <>
              <Input size="sm" className="w-56" leftIcon={<Search />} value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setFind(''); }} placeholder="Find a database" aria-label="Find a database" />
              {types.length > 1 && (
                <div role="group" aria-label="Type" className="wb-segmented text-xs">
                  {['' as const, ...types].map((t) => <button key={t || 'all'} type="button" aria-pressed={only === t} onClick={() => setOnly(t)}>{t ? SHORT[t] : 'All'}</button>)}
                </div>
              )}
              <span className="ml-auto flex items-center gap-1.5">
                <button type="button" onClick={() => void findDocker()} disabled={dockerLoading} className="wb-icon-btn" title="Look for containers again" aria-label="Look for databases again"><RefreshCw size={13} className={dockerLoading ? 'animate-spin' : ''} /></button>
                <Button size="sm" variant={formOpen ? 'outline' : 'primary'} aria-expanded={formOpen} onClick={() => { setFormOpen(!formOpen); if (!formOpen) setForm(blank(form.dbType)); }}>{formOpen ? 'Close form' : <><Plus size={13} />New connection</>}</Button>
              </span>
            </>
          }
        >
          {formOpen && connectForm}
          {recentShown.length > 0 && (
            <Section id="db-recent" title="Used before" flush>
              {recentShown.map((r) => {
                // Passwords are not kept, so one from a running container is used, or it is asked for.
                const box = docker.find((d) => d.dbType === r.dbType && d.host === r.host && d.port === r.port && d.username === r.username && isUp(d));
                const target = { ...r, password: box?.password ?? '', container: box?.id };
                const name = r.dbType === 'sqlite' ? r.filePath.split(/[\\/]/).pop()! : box?.name ?? r.database ?? r.host;
                return (
                  <DatabaseRow key={r.dbType + describe(r)} type={r.dbType} name={name || r.host} detail={describe(r)} busy={connecting === describe(r)} disabled={!!connecting}
                    onConnect={() => { if (r.dbType === 'sqlite' || box) void connect(target, describe(r)); else { setForm(target); setFormOpen(true); setTimeout(() => document.getElementById('db-password')?.focus()); } }}>
                    <button type="button" className="wb-icon-btn" title="Forget" aria-label={`Forget ${describe(r)}`} onClick={() => { const list = recent.filter((x) => x !== r); localStorage.setItem(recentKey(serverId), JSON.stringify(list)); setRecent(list); }}><X size={12} /></button>
                  </DatabaseRow>
                );
              })}
            </Section>
          )}
          <Section id="db-docker" title="Running in Docker" count={up.length || undefined} flush>
            {dockerError ? <div className="px-3"><Message>{dockerError}</Message></div>
              : !up.length ? <p className="wb-note px-3">{dockerLoading ? 'Looking for databases…' : find || only ? 'None matches.' : 'No database container is running here.'}</p>
                : up.map(({ id, name, image, source, state: _s, status: _t, ...t }) => {
                  const target: Target = { ...t, filePath: '', container: id };
                  return (
                    <DatabaseRow key={id} type={t.dbType} name={name} detail={t.dbType === 'redis' ? '' : t.database} port={t.port} busy={connecting === name} disabled={!!connecting} onConnect={() => void connect(target, name)}
                      title={`${image.startsWith('sha256:') ? '' : `${image}\n`}${describe(target)}${source === 'container-ip' ? '\nThrough the container’s own address' : ''}`}>
                      {t.dbType !== 'redis' && <button type="button" className="wb-icon-btn" title="Download" aria-label={`Download ${name}`} aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'Download', downloadMenu(target, t.database || name))}><Download size={13} /></button>}
                    </DatabaseRow>
                  );
                })}
          </Section>
          {down.length > 0 && (
            <Section id="db-docker-stopped" title="Stopped" count={down.length} startFolded flush note="Start a container in Docker to connect to it.">
              {down.map((d) => <DatabaseRow key={d.id} type={d.dbType} name={d.name} detail={d.dbType === 'redis' ? '' : d.database} stopped />)}
            </Section>
          )}
        </ConnectPage>
      ) : (
        <>
          <input ref={importFileInputRef} type="file" accept=".sql,application/sql,text/sql,text/plain" className="hidden" onChange={(e) => handleImportSqlFile(e.target.files?.[0] || null)} />
          <input ref={importFullFileInputRef} type="file" accept=".sql,application/sql,text/sql,text/plain" className="hidden" onChange={(e) => handleImportFullSqlFile(e.target.files?.[0] || null)} />
          <div className="wb-filebar text-xs">
            <div role="tablist" aria-label="Open tables and queries" className="wb-filetabs">
              {tabs.map((t) => {
                const Icon = t.kind === 'sql' ? SquareTerminal : t.kind === 'key' ? KeyRound : Table2;
                const name = t.kind === 'sql' ? t.title : t.table.name;
                return (
                  <div key={t.id} role="tab" tabIndex={0} aria-selected={t.id === activeTab} title={t.kind === 'sql' ? undefined : tableKey(t.table) + (t.filters?.length ? '\nFiltered' : '')} onClick={() => setActiveTab(t.id)} onAuxClick={(e) => { if (e.button === 1) void closeTab(t.id); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveTab(t.id); } }}>
                    <Icon size={13} strokeWidth={1.75} /><span className="truncate">{name}</span>
                    <button type="button" aria-label={`Close ${name}`} data-dirty={dirty[t.id] || undefined} onClick={(e) => { e.stopPropagation(); void closeTab(t.id); }}><X size={12} /></button>
                  </div>
                );
              })}
            </div>
            <span className="flex items-center pr-1"><button type="button" className="wb-icon-btn" title="New query" aria-label="New query" onClick={() => newQuery()}><Plus size={14} /></button></span>
          </div>
          {tabs.map((t) => (t.kind === 'sql'
            ? <SqlTab key={`${scope}:${t.id}`} serverId={serverId} dbType={conn.dbType} scope={scope} draftKey={`serop-db-draft:${scope}:${t.id}`} initial={t.initial} visible={t.id === activeTab} onWrote={() => void refresh()} />
            : t.kind === 'key' ? <KeyTab key={`${scope}:${t.id}`} serverId={serverId} name={t.table.name} visible={t.id === activeTab} />
              : <TableTab key={`${scope}:${t.id}`} serverId={serverId} dbType={conn.dbType} table={t.table} startFilters={t.filters} visible={t.id === activeTab} onDirty={(d) => setDirty((all) => ({ ...all, [t.id]: d }))} onOpenTable={openTable} />))}
          {!tabs.length && <p className="p-3 text-xs text-text-muted">Pick a table on the left, or start a new query with +.</p>}
        </>
      )}
    </div>
  );
}

const SHORT: Record<DbType, string> = { mysql: 'MySQL', postgres: 'PostgreSQL', redis: 'Redis', sqlite: 'SQLite' };
const TINT: Record<DbType, string> = { mysql: '#e08a2e', postgres: '#4a8fd6', redis: '#d9534f', sqlite: '#3f9c8f' };

function ConnectPage({ error, onEdit, bar, children }: { error: string; onEdit: () => void; bar: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-bg-secondary px-3 py-1">{bar}</div>
      <div className="wb-page">
        {error && <div className="flex items-start gap-2 p-3 pb-1"><div className="min-w-0 flex-1"><Message>{error}</Message></div><Button size="sm" variant="outline" onClick={onEdit}>Check the details</Button></div>}
        {children}
      </div>
    </>
  );
}

/** One database that can be opened: its type, its name, what is in it, and the actions at the end. */
function DatabaseRow({ type, name, detail, port, title, stopped, busy, disabled, onConnect, children }: { type: DbType; name: string; detail: string; port?: string; title?: string; stopped?: boolean; busy?: boolean; disabled?: boolean; onConnect?: () => void; children?: ReactNode }) {
  return (
    <div className="wb-list-row db-row group" data-stopped={stopped || undefined}>
      <button type="button" className="db-row-main" title={title} disabled={disabled || stopped} onClick={onConnect}>
        <span className="flex min-w-0 items-center gap-2"><Database size={14} strokeWidth={1.75} className="shrink-0" style={{ color: stopped ? undefined : TINT[type] }} /><span className="truncate">{name}</span></span>
        <span className="text-text-muted">{SHORT[type]}</span>
        <span className="truncate text-text-muted">{detail}</span>
        <span className="tabular-nums text-text-muted">{port}</span>
      </button>
      <span className="flex w-28 shrink-0 items-center justify-end gap-1">
        {children}
        {!stopped && <Button size="sm" variant="outline" tabIndex={-1} disabled={disabled} onClick={onConnect}>{busy ? 'Opening…' : 'Connect'}</Button>}
      </span>
    </div>
  );
}
