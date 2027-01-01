import type { ProxySettings, ServerConnection } from '../types';

export interface FileEntry {
  name: string;
  isDir: boolean;
  isSymlink?: boolean;
  /** A link whose target is missing. */
  broken?: boolean;
  size: number;
  mtime: number;
  /** Octal permissions, such as "644". Missing on Windows. */
  mode?: string;
  owner?: string;
  group?: string;
}

export type Conflict = 'ask' | 'replace' | 'rename' | 'skip';
export type GitState = 'new' | 'added' | 'changed' | 'deleted' | 'conflict';
export interface TrashItem { id: string; path: string; isDir: boolean; size: number | null; at: number }
export interface SearchMatch { path: string; line: number; text: string }

export type Result<T = object> = { ok: boolean; error?: string; denied?: boolean; canceled?: boolean } & Partial<T>;
type Trashed = { trashed: { id: string; path: string }[] };

/** Where an operation runs. `sudo` acts as root, for servers that allow it without a password. */
export interface Access { connection: ServerConnection; proxy?: ProxySettings; sudo?: boolean }

let askPassword: ((access: Access) => Promise<boolean>) | null = null;
/** Set by dialogs.tsx: asks for the sudo password and resolves true once it was accepted. */
export const onSudoPassword = (ask: typeof askPassword) => { askPassword = ask; };
let asking: Promise<boolean> | null = null;

/** Runs an operation. When root access needs a password, asks once and tries again. */
const call = async <T>(op: string, access: Access, opts: object = {}): Promise<Result<T>> => {
  const r = await invoke<T>(op, access, opts);
  if (!(r as { needsPassword?: boolean }).needsPassword || !askPassword) return r;
  asking ??= askPassword(access).finally(() => { asking = null; });
  return (await asking) ? invoke<T>(op, access, opts) : { ...r, canceled: true };
};

const invoke = async <T>(op: string, access: Access, opts: object = {}): Promise<Result<T>> => {
  const fn = window.serverOperator?.files?.[op];
  if (!fn) return { ok: false, error: 'Files need the desktop app. Restart it if you just updated.' } as Result<T>;
  try {
    return await fn({ ...access, ...opts });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) } as Result<T>;
  }
};

export const fileApi = {
  list: (a: Access, dir: string) => call<{ dir: string; entries: FileEntry[] }>('list', a, { dir }),
  create: (a: Access, path: string, kind: 'file' | 'folder') => call<{ path: string }>('create', a, { path, kind }),
  rename: (a: Access, path: string, name: string) => call<{ from: string; to: string }>('rename', a, { path, name }),
  transfer: (a: Access, o: { paths: string[]; targetDir: string; action: 'copy' | 'move'; conflict?: Conflict }) =>
    call<{ conflicts: string[]; done: { from: string; to: string }[] } & Trashed>('transfer', a, o),
  trash: (a: Access, paths: string[]) => call<Trashed>('trash', a, { paths }),
  remove: (a: Access, paths: string[]) => call('delete', a, { paths }),
  trashList: (a: Access) => call<{ items: TrashItem[] }>('trash-list', a),
  trashRestore: (a: Access, ids: string[]) => call<{ restored: string[] }>('trash-restore', a, { ids }),
  trashEmpty: (a: Access, ids?: string[]) => call('trash-empty', a, { ids }),
  permissions: (a: Access, o: { path: string; mode?: string; owner?: string; recursive?: boolean }) => call('permissions', a, o),
  sudoUnlock: (a: Access, password: string) => invoke('sudo-unlock', a, { password }),
  sudoReady: (a: Access) => invoke<{ ready: boolean }>('sudo-ready', a),
  read: (a: Access, path: string) => call<{ content: string; isBinary: boolean; mtime: number; size: number }>('read', a, { path }),
  write: (a: Access, o: { path: string; content: string; expectedMtime?: number }) => call<{ mtime: number | null; conflict: boolean }>('write', a, o),
  search: (a: Access, o: { dir: string; query: string; regex: boolean; matchCase: boolean }) => call<{ matches: SearchMatch[]; truncated: boolean }>('search', a, o),
  gitStatus: (a: Access, dir: string) => call<{ repo: boolean; files: Record<string, GitState> }>('git-status', a, { dir }),
  archive: (a: Access, o: { paths: string[]; dir: string; format: 'zip' | 'tar.gz' }) => call<{ path: string }>('archive', a, o),
  extract: (a: Access, path: string) => call<{ path: string }>('extract', a, { path }),
  upload: (a: Access, o: { targetDir: string; localPaths?: string[]; folders?: boolean; conflict?: Conflict }) => call<{ conflicts: string[]; localPaths: string[] }>('upload', a, o),
  download: (a: Access, paths: string[]) => call<{ savedTo: string }>('download', a, { paths }),
  copyBetween: (a: Access, o: { from: Access & { paths: string[] }; targetDir: string; conflict?: Conflict }) => call<{ conflicts: string[] }>('copy-between', a, o),
  cancel: (id: string) => window.serverOperator?.files?.cancel?.({ id }),
};

// --- Paths. The explorer uses "/" everywhere; "." is the folder it was opened on. ---

export const joinPath = (dir: string, name: string) => (dir === '.' || dir === '' ? name : dir === '/' ? `/${name}` : `${dir}/${name}`);
export const parentOf = (p: string) => {
  const i = p.lastIndexOf('/');
  return i < 0 ? '.' : i === 0 ? '/' : p.slice(0, i);
};
export const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1) || p;
export const isInside = (p: string, dir: string) => p === dir || dir === '.' || p.startsWith(dir === '/' ? '/' : `${dir}/`);
/** Drops paths that sit inside another path of the list, so a folder and its files are not handled twice. */
export const topMost = (paths: string[]) => paths.filter((p) => !paths.some((o) => o !== p && isInside(p, o)));

export const formatSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`;
export const formatDate = (ms: number) => {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
};
