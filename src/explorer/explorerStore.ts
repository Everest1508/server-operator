import { createStore, useStore, type Store } from '../workbench/store';
import { fileApi, isInside, joinPath, nameOf, parentOf, type Access, type FileEntry, type GitState } from './fileApi';

/** One folder being browsed on one server. Kept outside React, so it survives closing the panel or switching servers. */
export interface TreeState {
  entries: Record<string, FileEntry[]>;
  errors: Record<string, { message: string; denied?: boolean }>;
  loading: Set<string>;
  open: Set<string>;
  selected: Set<string>;
  /** The row the keyboard acts from, and where a Shift selection starts. */
  focus: string | null;
  anchor: string | null;
  git: Record<string, GitState>;
}

export interface ExplorerPrefs {
  hidden: boolean;
  details: boolean;
  sort: 'name' | 'size' | 'mtime' | 'type';
  descending: boolean;
  autoRefresh: boolean;
}

const DEFAULTS: ExplorerPrefs = { hidden: true, details: false, sort: 'name', descending: false, autoRefresh: true };
export const explorerPrefs = createStore<ExplorerPrefs>(DEFAULTS, 'serop-explorer-prefs', (raw) => ({ ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) }));

/** Cut or copied items. Works across panels and servers. */
export interface FileClipboard { access: Access; paths: string[]; absolute: string[]; action: 'cut' | 'copy' }
export const fileClipboard = createStore<FileClipboard | null>(null);

const trees = new Map<string, Store<TreeState>>();
const openKey = (key: string) => `serop-open-folders:${key}`;

export const treeKey = (serverId: string, root: string, sudo: boolean) => `${serverId}|${root}${sudo ? '|sudo' : ''}`;

export function getTree(key: string): Store<TreeState> {
  let t = trees.get(key);
  if (!t) {
    let open: string[] = [];
    try {
      const v = JSON.parse(localStorage.getItem(openKey(key)) || '[]');
      if (Array.isArray(v)) open = v.filter((x): x is string => typeof x === 'string').slice(0, 200);
    } catch { /* start closed */ }
    t = createStore<TreeState>({ entries: {}, errors: {}, loading: new Set(), open: new Set(open), selected: new Set(), focus: null, anchor: null, git: {} });
    trees.set(key, t);
  }
  return t;
}
export const useTree = (key: string) => useStore(getTree(key));

const patch = (key: string, change: Partial<TreeState> | ((s: TreeState) => Partial<TreeState>)) =>
  getTree(key).set((s) => ({ ...s, ...(typeof change === 'function' ? change(s) : change) }));
export const patchTree = patch;

const same = (a: FileEntry[] | undefined, b: FileEntry[]) =>
  !!a && a.length === b.length && a.every((x, i) => x.name === b[i].name && x.mtime === b[i].mtime && x.size === b[i].size && x.isDir === b[i].isDir && x.mode === b[i].mode && x.owner === b[i].owner);

const latest = new Map<string, number>();
let requests = 0;

/** Reads one folder. An answer that a newer request has overtaken is dropped. */
export async function loadFolder(key: string, access: Access, dir: string, quiet = false) {
  const slot = `${key}\n${dir}`;
  const id = ++requests;
  latest.set(slot, id);
  if (!quiet) patch(key, (s) => ({ loading: new Set(s.loading).add(dir) }));
  const r = await fileApi.list(access, dir);
  if (latest.get(slot) !== id) return;
  latest.delete(slot);
  patch(key, (s) => {
    const loading = new Set(s.loading);
    loading.delete(dir);
    const errors = { ...s.errors };
    if (!r.ok || !r.entries) {
      // A background check that fails (a short disconnect) keeps what is on screen.
      if (quiet && s.entries[dir]) return { loading };
      errors[dir] = { message: r.error || 'Could not read this folder', denied: r.denied };
      const entries = { ...s.entries };
      delete entries[dir];
      return { loading, errors, entries };
    }
    delete errors[dir];
    if (same(s.entries[dir], r.entries)) return { loading, errors };
    return { loading, errors, entries: { ...s.entries, [dir]: r.entries } };
  });
}

const visibleFolders = (s: TreeState, root: string) => [root, ...[...s.open].filter((d) => d !== root && [...ancestors(d, root)].every((a) => a === root || s.open.has(a)))];

export function* ancestors(path: string, root: string) {
  for (let p = parentOf(path); p !== path && isInside(p, root); path = p, p = parentOf(p)) {
    yield p;
    if (p === root) return;
  }
}

export async function refreshTree(key: string, access: Access, root: string, quiet = false) {
  await Promise.all(visibleFolders(getTree(key).get(), root).map((d) => loadFolder(key, access, d, quiet)));
}

export async function refreshGit(key: string, access: Access, root: string) {
  const r = await fileApi.gitStatus(access, root);
  if (r.ok && JSON.stringify(getTree(key).get().git) !== JSON.stringify(r.files ?? {})) patch(key, { git: r.files ?? {} });
}

export function setOpen(key: string, access: Access, dir: string, on: boolean) {
  patch(key, (s) => {
    const open = new Set(s.open);
    if (on) open.add(dir); else open.delete(dir);
    try { localStorage.setItem(openKey(key), JSON.stringify([...open])); } catch { /* storage unavailable */ }
    return { open };
  });
  if (on && !getTree(key).get().entries[dir]) void loadFolder(key, access, dir);
}

export function collapseAll(key: string) {
  patch(key, { open: new Set() });
  try { localStorage.removeItem(openKey(key)); } catch { /* storage unavailable */ }
}

export const selectOnly = (key: string, path: string | null) => patch(key, { selected: new Set(path ? [path] : []), focus: path, anchor: path });

/** Opens every folder above a path and selects it. */
export async function reveal(key: string, access: Access, root: string, path: string, select = true) {
  if (!isInside(path, root)) return;
  for (const dir of [...ancestors(path, root)].reverse()) {
    if (!getTree(key).get().entries[dir]) await loadFolder(key, access, dir, true);
    if (dir !== root) setOpen(key, access, dir, true);
  }
  if (select) selectOnly(key, path);
}

/** After items moved: fold state and selection follow them. */
export function movedInTree(key: string, moves: { from: string; to: string }[]) {
  const map = (p: string) => {
    const m = moves.find((x) => isInside(p, x.from));
    return m ? m.to + p.slice(m.from.length) : p;
  };
  patch(key, (s) => ({ open: new Set([...s.open].map(map)), selected: new Set([...s.selected].map(map)), focus: s.focus && map(s.focus), anchor: s.anchor && map(s.anchor) }));
}

export interface Row { path: string; name: string; depth: number; entry?: FileEntry; kind: 'item' | 'loading' | 'error' | 'empty'; note?: string; denied?: boolean }

export function sortEntries(list: FileEntry[], p: ExplorerPrefs): FileEntry[] {
  const byName = (a: FileEntry, b: FileEntry) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  const ext = (n: string) => (n.lastIndexOf('.') > 0 ? n.slice(n.lastIndexOf('.') + 1).toLowerCase() : '');
  const by = {
    name: byName,
    size: (a: FileEntry, b: FileEntry) => a.size - b.size || byName(a, b),
    mtime: (a: FileEntry, b: FileEntry) => a.mtime - b.mtime || byName(a, b),
    type: (a: FileEntry, b: FileEntry) => ext(a.name).localeCompare(ext(b.name)) || byName(a, b),
  }[p.sort];
  return [...list].sort((a, b) => Number(b.isDir) - Number(a.isDir) || (p.descending ? -by(a, b) : by(a, b)));
}

/** The tree as the flat list of rows on screen. With a filter, only loaded items whose name matches, and their folders. */
export function flatten(s: TreeState, root: string, prefs: ExplorerPrefs, filter: string): Row[] {
  const rows: Row[] = [];
  const f = filter.trim().toLowerCase();
  const walk = (dir: string, depth: number): boolean => {
    const list = s.entries[dir];
    if (!list) {
      const err = s.errors[dir];
      if (!f && err) rows.push({ path: `${dir}\0error`, name: '', depth, kind: 'error', note: err.message, denied: err.denied });
      else if (!f && s.loading.has(dir)) rows.push({ path: `${dir}\0loading`, name: '', depth, kind: 'loading' });
      return false;
    }
    let any = false;
    // .git is never edited by hand, and a slip in it can break the repository.
    const shown = sortEntries(list.filter((e) => e.name !== '.git' && (prefs.hidden || !e.name.startsWith('.')) && !/\.serop-(part|old)-/.test(e.name)), prefs);
    for (const entry of shown) {
      const path = joinPath(dir, entry.name);
      const at = rows.length;
      rows.push({ path, name: entry.name, depth, entry, kind: 'item' });
      const inner = entry.isDir && (f ? !!s.entries[path] : s.open.has(path)) ? walk(path, depth + 1) : false;
      if (f && !inner && !entry.name.toLowerCase().includes(f)) rows.length = at;
      else any = true;
    }
    if (!f && !shown.length) rows.push({ path: `${dir}\0empty`, name: '', depth, kind: 'empty', note: list.length ? 'Only hidden files here' : 'Empty folder' });
    return any;
  };
  walk(root, 0);
  return rows;
}

/** Git state for a row. A folder shows that something inside it changed. */
export function gitOf(git: Record<string, GitState>, path: string, root: string, isDir: boolean): GitState | undefined {
  const rel = root === '.' ? path : path.slice(root.length + 1);
  if (git[rel]) return git[rel];
  for (const p in git) {
    if (git[p] === 'new' && rel.startsWith(`${p}/`)) return 'new';
    if (isDir && p.startsWith(`${rel}/`)) return git[p] === 'conflict' ? 'conflict' : 'changed';
  }
  return undefined;
}

export { nameOf };
