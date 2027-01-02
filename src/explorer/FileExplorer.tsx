import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, CaseSensitive, ChevronDown, ChevronRight, Filter, FilePlus, Folder, FolderOpen, FolderPlus, Link, Loader2, MoreHorizontal, Regex, RotateCw, Search, X } from 'lucide-react';
import type { ProxySettings, ServerConnection } from '../types';
import { showMenu, type MenuEntry } from '../workbench/Menu';
import { findCommand, isMac, runCommand } from '../workbench/commands';
import { useStore } from '../workbench/store';
import { logActivity } from '../workbench/activityLog';
import { select } from '../workbench/selection';
import { confirmDialog, promptDialog } from '../utils/confirm';
import { fileApi, formatDate, formatSize, isInside, joinPath, nameOf, parentOf, topMost, type Access, type SearchMatch } from './fileApi';
import { collapseAll, explorerPrefs, fileClipboard, flatten, gitOf, loadFolder, movedInTree, patchTree, refreshGit, refreshTree, reveal, selectOnly, setOpen, treeKey, useTree, getTree, type Row } from './explorerStore';
import { fileIcon } from './fileIcon';
import { Button } from '../components/ui/Button';
import { explainConnection } from '../utils/connectionError';
import { compareDialog, conflictDialog, trashDialog } from './dialogs';
import { offerUndo, undoLast } from './FileToasts';

const ROW = 22;
const BIG_FILE = 5 * 1024 * 1024;
const REFRESH_MS = 15000;
const DRAG_TYPE = 'application/x-serop-files';
const GIT_LETTER = { new: 'U', added: 'A', changed: 'M', deleted: 'D', conflict: '!' };
const GIT_WORD = { new: 'New, not in git yet', added: 'Added', changed: 'Changed', deleted: 'Deleted', conflict: 'Merge conflict' };
/** The rows being dragged. The browser hides drag data until the drop, but targets need it earlier. */
let dragged: { key: string; access: Access; absolute: string[] } | null = null;

export interface FileExplorerProps {
  server: ServerConnection;
  proxy: ProxySettings;
  /** "." for the open folder, or an absolute folder. */
  root?: string;
  /** In the bar, in place of the folder's name. */
  title?: string;
  /** Lets the user browse elsewhere on the server. */
  canGoElsewhere?: boolean;
  /** Open files, and the one in front. */
  openFiles: string[];
  activeFile: string | null;
  onOpenFile: (path: string, opts?: { useSudo?: boolean; line?: number }) => void;
  /** Absolute paths, so open files can follow. */
  onMoved: (moves: { from: string; to: string }[]) => void;
  onRemoved: (paths: string[]) => void;
  onOpenTerminal?: (dir: string) => void;
  onAddAsProject?: (path: string) => void;
  onInitRepo?: (path: string) => void;
  onAddToLogs?: (path: string) => void;
}

interface Place { root: string; sudo: boolean }
const placeKey = (id: string) => `serop-explorer-place:${id}`;
const bookmarkKey = (id: string) => `serop-explorer-bookmarks:${id}`;
const readJson = <T,>(key: string, fallback: T): T => { try { return (JSON.parse(localStorage.getItem(key) || 'null') as T) ?? fallback; } catch { return fallback; } };
const writeJson = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } };

type Editing = { mode: 'rename'; path: string } | { mode: 'create'; dir: string; kind: 'file' | 'folder' };

export function FileExplorer(props: FileExplorerProps) {
  const { server, proxy, root: home = '.', canGoElsewhere, activeFile, openFiles, onOpenFile, onMoved, onRemoved } = props;
  const local = server.connectionType === 'local' || server.id === 'dummy';
  const windows = local && window.serverOperator?.platform === 'win32';
  const free = !!canGoElsewhere && !server.projectLock && server.id !== 'dummy';
  const [place, setPlace] = useState<Place>(() => (free ? { root: readJson(placeKey(server.id), home), sudo: false } : { root: home, sudo: false }));
  const { root, sudo } = place;
  const key = treeKey(server.id, root, sudo);
  const access = useMemo<Access>(() => ({ connection: server, proxy, sudo: sudo || undefined }), [server, proxy, sudo]);
  const tree = useTree(key);
  const prefs = useStore(explorerPrefs);
  const clip = useStore(fileClipboard);
  const [mode, setMode] = useState<'tree' | 'filter' | 'search'>('tree');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [alert, setAlert] = useState('');
  const [busy, setBusy] = useState(false);
  const [dropDir, setDropDir] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 400 });
  const baseRef = useRef('');
  const mod = isMac ? '⌘' : 'Ctrl+';

  // --- Absolute paths and back ---
  const toAbs = useCallback((p: string) => {
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return p;
    return p === '.' ? baseRef.current : `${baseRef.current}/${p}`;
  }, []);
  const toTree = useCallback((abs: string) => {
    const p = abs.replace(/\\/g, '/');
    const base = baseRef.current;
    return root === '.' && (p === base || p.startsWith(`${base}/`)) ? p.slice(base.length + 1) || '.' : p;
  }, [root]);

  const refresh = useCallback(async (quiet = false) => {
    await Promise.all([refreshTree(key, access, root, quiet), refreshGit(key, access, root)]);
  }, [key, access, root]);

  useEffect(() => {
    let live = true;
    setAlert('');
    setEditing(null);
    void (async () => {
      const r = await fileApi.list(access, root);
      if (!live) return;
      if (r.dir) baseRef.current = r.dir.replace(/\\/g, '/').replace(/\/$/, '');
      await refresh(!!getTree(key).get().entries[root]);
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, server.id]);

  // Changes made elsewhere (a terminal, a deploy) show up on their own, only while the panel can be seen.
  useEffect(() => {
    if (!prefs.autoRefresh) return;
    const tick = () => { if (!document.hidden && treeRef.current?.offsetParent && !dragged) void refresh(true); };
    const t = setInterval(tick, REFRESH_MS);
    window.addEventListener('focus', tick);
    window.addEventListener('serop-files-changed', tick);
    return () => { clearInterval(t); window.removeEventListener('focus', tick); window.removeEventListener('serop-files-changed', tick); };
  }, [refresh, prefs.autoRefresh]);

  // The tree follows the file in front of the editor.
  useEffect(() => {
    if (activeFile && !activeFile.includes('://') && isInside(activeFile, root) && (root === '.' ? !activeFile.startsWith('/') : true)) void reveal(key, access, root, activeFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile, key]);

  useEffect(() => {
    const onReveal = (e: Event) => {
      const detail = (e as CustomEvent<{ path: string; folder?: boolean }>).detail;
      const path = String(detail?.path || '').replace(/\/+$/, '');
      if (!path) return;
      if (path === '.') { if (free && root !== home) void goTo(home, false); return; }
      const abs = path.startsWith('/');
      if (root === '.' ? abs : !abs || !isInside(path, root)) {
        // Somewhere else: go there, in the panel that can.
        if (free) void goTo(!abs ? home : detail.folder ? path : parentOf(path), abs && sudo);
        return;
      }
      void reveal(key, access, root, path).then(() => setOpen(key, access, path, !!findEntry(path)?.isDir));
    };
    const onRefresh = () => void refresh();
    window.addEventListener('serop-reveal-folder', onReveal);
    window.addEventListener('serop-explorer-refresh', onRefresh);
    return () => { window.removeEventListener('serop-reveal-folder', onReveal); window.removeEventListener('serop-explorer-refresh', onRefresh); };
  });

  // --- Rows ---
  const rows = useMemo(() => {
    const list = flatten(tree, root, prefs, mode === 'filter' ? query : '');
    if (editing?.mode === 'create') {
      const at = editing.dir === root ? 0 : list.findIndex((r) => r.path === editing.dir) + 1;
      const depth = editing.dir === root ? 0 : (list[at - 1]?.depth ?? -1) + 1;
      list.splice(at, 0, { path: '\0new', name: '', depth, kind: 'item', entry: { name: '', isDir: editing.kind === 'folder', size: 0, mtime: 0 } });
    }
    return list;
  }, [tree, root, prefs, mode, query, editing]);
  const items = useMemo(() => rows.filter((r) => r.kind === 'item' && r.path !== '\0new'), [rows]);
  const findEntry = (path: string) => getTree(key).get().entries[parentOf(path)]?.find((e) => e.name === nameOf(path)) ?? getTree(key).get().entries[root]?.find((e) => joinPath(root, e.name) === path);

  useEffect(() => {
    const el = treeRef.current;
    if (!el) return;
    const measure = () => setView((v) => (v.height === el.clientHeight ? v : { ...v, height: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode === 'search']);

  // Keep the keyboard row, or the name field, on screen.
  const focusIndex = editing?.mode === 'create' ? rows.findIndex((r) => r.path === '\0new') : rows.findIndex((r) => r.path === tree.focus);
  useEffect(() => {
    const el = treeRef.current;
    if (!el || focusIndex < 0) return;
    const top = focusIndex * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
  }, [focusIndex, editing]);

  const from = Math.max(0, Math.floor(view.top / ROW) - 8);
  const windowed = rows.slice(from, from + Math.ceil(view.height / ROW) + 16);

  // --- Selection ---
  const picked = useMemo(() => items.filter((r) => tree.selected.has(r.path)).map((r) => r.path), [items, tree.selected]);
  const targetDir = () => {
    const p = tree.focus;
    if (!p || !tree.selected.has(p)) return root;
    return findEntry(p)?.isDir ? p : parentOf(p);
  };
  const describe = (paths: string[]) => (paths.length === 1 ? nameOf(paths[0]) : `${paths.length} items`);
  const whereName = (dir: string) => (dir === root ? (nameOf(baseRef.current) || '/') : nameOf(dir));

  const clickRow = (r: Row, e: React.MouseEvent) => {
    treeRef.current?.focus({ preventScroll: true });
    if (e.shiftKey && tree.anchor) {
      const a = items.findIndex((x) => x.path === tree.anchor);
      const b = items.findIndex((x) => x.path === r.path);
      if (a >= 0) patchTree(key, { selected: new Set(items.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.path)), focus: r.path });
      return;
    }
    if (isMac ? e.metaKey : e.ctrlKey) {
      patchTree(key, (s) => { const selected = new Set(s.selected); if (!selected.delete(r.path)) selected.add(r.path); return { selected, focus: r.path, anchor: r.path }; });
      return;
    }
    selectOnly(key, r.path);
    if (r.entry!.isDir) setOpen(key, access, r.path, !tree.open.has(r.path));
    else void openFile(r.path);
    select({ kind: 'file', path: r.path, isDir: r.entry!.isDir, sudo: sudo || undefined });
  };

  const openFile = async (path: string, line?: number) => {
    const entry = findEntry(path);
    if (entry?.broken) return setAlert(`“${entry.name}” is a link to something that no longer exists.`);
    if (entry && entry.size > BIG_FILE && !openFiles.includes(path)) {
      const ok = await confirmDialog(`“${entry.name}” is ${formatSize(entry.size)}.\n\nOpening it can take a while and use a lot of memory. For logs, the terminal or Server Logs is faster.`, { title: 'Open a large file', confirmLabel: 'Open anyway', danger: false, server: null });
      if (!ok) return;
    }
    onOpenFile(path, { useSudo: sudo || undefined, line });
  };

  // --- Actions ---
  /** Runs one action, shows its problem in place, and refreshes. The tree itself always stays on screen. */
  const act = async (what: string, work: () => Promise<{ ok: boolean; error?: string; canceled?: boolean } | null>) => {
    setAlert('');
    setBusy(true);
    try {
      const r = await work();
      if (r && !r.ok && !r.canceled) {
        setAlert(r.error || `${what} failed`);
        logActivity('error', 'Files', `${what} failed`, r.error);
      } else if (r?.ok && !r.canceled) logActivity('success', 'Files', what);
      return !!r?.ok && !r.canceled;
    } finally {
      setBusy(false);
      void refresh(true);
    }
  };

  const afterMove = (moves: { from: string; to: string }[]) => {
    onMoved(moves.map((m) => ({ from: m.from.replace(/\\/g, '/'), to: m.to.replace(/\\/g, '/') })));
    movedInTree(key, moves.map((m) => ({ from: toTree(m.from), to: toTree(m.to) })));
  };

  const restore = async (ids: string[]) => {
    const r = await fileApi.trashRestore(access, ids);
    if (!r.ok) setAlert(r.error ?? 'Could not put it back');
    await refresh(true);
  };

  const trash = async (paths: string[]) => {
    const list = topMost(paths);
    if (!list.length) return;
    if (server.production && !(await confirmDialog(`Move ${describe(list)} to the trash on ${server.name}?`, { title: 'Move to trash', confirmLabel: 'Move to trash' }))) return;
    await act(`Moved ${describe(list)} to the trash`, async () => {
      const r = await fileApi.trash(access, list);
      if (r.trashed?.length) {
        onRemoved(r.trashed.map((t) => t.path.replace(/\\/g, '/')));
        patchTree(key, { selected: new Set(), focus: null });
        const ids = r.trashed.map((t) => t.id);
        offerUndo(`Moved ${describe(list)} to the trash`, () => restore(ids));
      }
      return r;
    });
  };

  const removeForGood = async (paths: string[]) => {
    const list = topMost(paths);
    if (!list.length || !(await confirmDialog(`Delete ${describe(list)} for good?\n\nThis skips the trash and cannot be undone.`, { title: 'Delete for good', confirmLabel: 'Delete' }))) return;
    const absolute = list.map(toAbs);
    if (await act(`Deleted ${describe(list)}`, () => fileApi.remove(access, list))) onRemoved(absolute);
  };

  /** Tries, asks about names already taken, and tries again with the answer. */
  const resolving = async <R extends { ok: boolean; error?: string; canceled?: boolean; conflicts?: string[]; localPaths?: string[] }>(dir: string, attempt: (conflict?: 'replace' | 'rename' | 'skip', first?: R) => Promise<R>) => {
    const r = await attempt();
    if (r.ok || !r.conflicts?.length) return r;
    const answer = await conflictDialog(r.conflicts, whereName(dir));
    if (!answer) return { ...r, canceled: true };
    // Replacing on production is as final as deleting there.
    if (answer === 'replace' && server.production && !(await confirmDialog(`Replace ${describe(r.conflicts)} on ${server.name}?`, { title: 'Replace files', confirmLabel: 'Replace' }))) return { ...r, canceled: true };
    return attempt(answer, r);
  };

  const place_ = async (source: { access: Access; absolute: string[] }, dir: string, action: 'copy' | 'move') => {
    const paths = topMost(source.absolute);
    const sameServer = source.access.connection.id === server.id;
    const word = action === 'move' ? 'Moved' : 'Copied';
    if (action === 'move' && paths.every((p) => parentOf(p) === toAbs(dir))) return;
    if (action === 'move' && server.production && !(await confirmDialog(`Move ${describe(paths)} to ${whereName(dir)} on ${server.name}?`, { title: 'Move files', confirmLabel: 'Move' }))) return;
    await act(`${word} ${describe(paths)} to ${whereName(dir)}`, () => resolving(dir, async (conflict) => {
      if (!sameServer) {
        const r = await fileApi.copyBetween(access, { from: { ...source.access, paths }, targetDir: dir, conflict });
        if (r.ok && !r.canceled && action === 'move') await fileApi.trash(source.access, paths);
        return r;
      }
      const r = await fileApi.transfer(access, { paths, targetDir: dir, action, conflict });
      if (r.ok && r.done?.length) {
        const { done, trashed = [] } = r;
        if (action === 'move') afterMove(done);
        if (dir !== root) setOpen(key, access, dir, true);
        offerUndo(`${word} ${describe(paths)} to ${whereName(dir)}`, async () => {
          if (action === 'copy') await fileApi.trash(access, done.map((d) => d.to));
          else for (const d of done) {
            const back = await fileApi.transfer(access, { paths: [d.to], targetDir: parentOf(d.from.replace(/\\/g, '/')), action: 'move' });
            if (back.ok && nameOf(d.to) !== nameOf(d.from)) await fileApi.rename(access, joinPath(parentOf(d.from), nameOf(d.to)), nameOf(d.from));
            if (back.ok) afterMove([{ from: d.to, to: d.from }]);
            else setAlert(back.error ?? 'Could not move it back');
          }
          if (trashed.length) await restore(trashed.map((t) => t.id));
          await refresh(true);
        });
      }
      return r;
    }));
  };

  const copy = (paths: string[], action: 'cut' | 'copy') => {
    if (paths.length) fileClipboard.set({ access, paths, absolute: topMost(paths).map(toAbs), action });
  };
  const paste = async (dir: string) => {
    const c = fileClipboard.get();
    if (!c) return;
    await place_(c, dir, c.action === 'cut' ? 'move' : 'copy');
    if (c.action === 'cut') fileClipboard.set(null);
  };
  const duplicate = async (paths: string[]) => {
    for (const p of topMost(paths)) await act(`Duplicated ${nameOf(p)}`, () => fileApi.transfer(access, { paths: [p], targetDir: parentOf(p) === '.' && root !== '.' ? root : parentOf(p), action: 'copy' }));
  };
  const upload = (dir: string, o: { localPaths?: string[]; folders?: boolean }) =>
    act(`Uploaded to ${whereName(dir)}`, () => resolving(dir, (conflict, first) => fileApi.upload(access, { targetDir: dir, ...o, localPaths: first?.localPaths ?? o.localPaths, conflict })));
  const download = (paths: string[]) => act(`Downloaded ${describe(paths)}`, () => fileApi.download(access, topMost(paths)));
  const archive = (paths: string[], format: 'zip' | 'tar.gz') => act(`Compressed ${describe(paths)}`, async () => {
    const r = await fileApi.archive(access, { paths, dir: parentOf(paths[0]) === '.' ? root : parentOf(paths[0]), format });
    if (r.path) { await loadFolder(key, access, parentOf(paths[0]) === '.' ? root : parentOf(paths[0]), true); selectOnly(key, toTree(r.path)); }
    return r;
  });
  const extract = (path: string) => act(`Extracted ${nameOf(path)}`, async () => {
    const r = await fileApi.extract(access, path);
    if (r.path) { await loadFolder(key, access, parentOf(path) === '.' ? root : parentOf(path), true); selectOnly(key, toTree(r.path)); }
    return r;
  });
  const startCreate = (kind: 'file' | 'folder', dir = targetDir()) => {
    setMode('tree');
    if (dir !== root) setOpen(key, access, dir, true);
    setEditing({ mode: 'create', dir, kind });
  };

  /** Returns a problem to show under the field, or nothing when it is done. */
  const submitName = async (name: string): Promise<string | void> => {
    if (!editing) return;
    if (!name.trim()) return void setEditing(null);
    if (editing.mode === 'rename') {
      if (name === nameOf(editing.path)) return void setEditing(null);
      const r = await fileApi.rename(access, editing.path, name);
      if (!r.ok) return r.error;
      afterMove([{ from: r.from!, to: r.to! }]);
      const oldName = nameOf(editing.path);
      offerUndo(`Renamed ${oldName} to ${name}`, async () => {
        const back = await fileApi.rename(access, r.to!, oldName);
        if (back.ok) afterMove([{ from: back.from!, to: back.to! }]); else setAlert(back.error ?? 'Could not rename it back');
        await refresh(true);
      });
      selectOnly(key, toTree(r.to!));
    } else {
      const path = joinPath(editing.dir, name.replace(/^\/+|\/+$/g, ''));
      const r = await fileApi.create(access, path, editing.kind);
      if (!r.ok) return r.error;
      await reveal(key, access, root, path);
      if (editing.kind === 'file') onOpenFile(path, { useSudo: sudo || undefined });
      else setOpen(key, access, path, true);
    }
    setEditing(null);
    void refresh(true);
    treeRef.current?.focus({ preventScroll: true });
  };

  // --- Places ---
  const goTo = async (path: string, asRoot = sudo) => {
    if (path === home && !asRoot) { setPlace({ root: home, sudo: false }); writeJson(placeKey(server.id), home); return; }
    const a: Access = { ...access, sudo: asRoot || undefined };
    const r = await fileApi.list(a, path);
    if (!r.ok || !r.dir) return setAlert(r.error ?? 'Could not open that folder');
    const dir = path === '.' ? '.' : r.dir;
    setPlace({ root: dir, sudo: asRoot });
    writeJson(placeKey(server.id), dir);
    setMode('tree');
    setQuery('');
  };
  const placeMenu = (): MenuEntry[] => {
    const marks = readJson<string[]>(bookmarkKey(server.id), []);
    const here = root === '.' ? baseRef.current : root;
    const marked = marks.includes(here);
    return [
      { label: 'Open folder', icon: FolderOpen, checked: root === home && !sudo, run: () => goTo(home, false) },
      ...(marks.length ? [{ heading: 'Bookmarks' }, ...marks.map((m) => ({ label: m, checked: root === m, run: () => goTo(m) }))] : []),
      ...(windows ? [] : [{ heading: local ? 'On this computer' : 'On this server' }, ...['~', '/', '/etc', '/var/log', '/var/www'].map((p) => ({ label: p === '~' ? 'Home folder' : p, checked: root === p, run: () => goTo(p) }))]),
      'sep',
      { label: 'Go to folder…', run: async () => { const p = await promptDialog({ title: 'Go to folder', label: 'Folder path', initial: here, confirmLabel: 'Go' }); if (p) await goTo(p); } },
      { label: 'Up one level', disabled: here === '/' || !here, run: () => goTo(parentOf(here)) },
      { label: marked ? 'Remove bookmark' : 'Bookmark this folder', run: () => writeJson(bookmarkKey(server.id), marked ? marks.filter((m) => m !== here) : [...marks, here]) },
      ...(windows ? [] : ['sep' as const, { label: 'Browse as root (sudo)', checked: sudo, run: () => goTo(root === '.' ? here : root, !sudo) }]),
    ];
  };

  // --- Menus ---
  const setPref = (p: Partial<typeof prefs>) => explorerPrefs.set((v) => ({ ...v, ...p }));
  const viewMenu = (): MenuEntry[] => [
    { label: 'Reload', run: () => refresh() },
    { label: 'Close all folders', run: () => collapseAll(key) },
    'sep',
    { label: 'Hidden files', checked: prefs.hidden, run: () => setPref({ hidden: !prefs.hidden }) },
    { label: 'Size and date', checked: prefs.details, run: () => setPref({ details: !prefs.details }) },
    { label: 'Refresh on its own', checked: prefs.autoRefresh, run: () => setPref({ autoRefresh: !prefs.autoRefresh }) },
    { heading: 'Sort by' },
    ...([['name', 'Name'], ['type', 'Type'], ['size', 'Size'], ['mtime', 'Date changed']] as const).map(([id, label]) => ({ label, checked: prefs.sort === id, run: () => setPref({ sort: id }) })),
    { label: 'Largest or newest first', checked: prefs.descending, run: () => setPref({ descending: !prefs.descending }) },
    'sep',
    { label: 'Upload files…', run: () => upload(targetDir(), {}) },
    { label: 'Upload folders…', run: () => upload(targetDir(), { folders: true }) },
    { label: 'Open trash…', run: async () => { if (await trashDialog(access)) await refresh(true); } },
  ];

  const fromTemplate = findCommand('view.templates')?.enabled ? [{ label: 'New from template…', run: () => runCommand('view.templates') }] : [];
  const rowMenu = (paths: string[]): MenuEntry[] => {
    const one = paths.length === 1 ? paths[0] : null;
    const entry = one ? findEntry(one) : undefined;
    const isDir = !!entry?.isDir;
    const dir = one ? (isDir ? one : parentOf(one) === '.' ? root : parentOf(one)) : root;
    const siblings = new Set(paths.map(parentOf)).size === 1;
    const files = paths.filter((p) => !findEntry(p)?.isDir);
    return [
      ...(one && !isDir ? [{ label: 'Open', run: () => openFile(one) }] : []),
      ...(one ? [{ label: 'New file…', run: () => startCreate('file', dir) }, { label: 'New folder…', run: () => startCreate('folder', dir) }, ...fromTemplate, 'sep' as const] : []),
      { label: 'Cut', shortcut: `${mod}X`, run: () => copy(paths, 'cut') },
      { label: 'Copy', shortcut: `${mod}C`, run: () => copy(paths, 'copy') },
      { label: 'Paste', shortcut: `${mod}V`, disabled: !clip, run: () => paste(dir) },
      { label: 'Duplicate', run: () => duplicate(paths) },
      'sep',
      ...(one ? [{ label: 'Rename', shortcut: 'F2', run: () => setEditing({ mode: 'rename', path: one }) }] : []),
      { label: 'Move to trash', shortcut: isMac ? '⌘⌫' : 'Del', danger: true, run: () => trash(paths) },
      'sep',
      { label: paths.length > 1 ? 'Copy paths' : 'Copy path', run: () => navigator.clipboard.writeText(paths.map(toAbs).join('\n')) },
      { label: paths.length > 1 ? 'Copy relative paths' : 'Copy relative path', run: () => navigator.clipboard.writeText(paths.map((p) => (root === '.' ? p : p.slice(root.length + 1))).join('\n')) },
      ...(one && props.onOpenTerminal ? [{ label: 'Open terminal here', run: () => props.onOpenTerminal!(toAbs(dir)) }] : []),
      ...(one && isDir ? [{ label: 'Search in this folder…', run: () => { setMode('search'); setSearchDir(one); } }] : []),
      ...(paths.length === 2 && files.length === 2 ? [{ label: 'Compare these files', run: () => compareDialog(access, [paths[0], paths[1]]) }] : []),
      'sep',
      { label: 'Download…', disabled: sudo, run: () => download(paths) },
      ...(one && isDir ? [{ label: 'Upload files here…', disabled: sudo, run: () => upload(one, {}) }, { label: 'Upload folders here…', disabled: sudo, run: () => upload(one, { folders: true }) }] : []),
      { label: 'Compress to .tar.gz', disabled: !siblings, run: () => archive(paths, 'tar.gz') },
      { label: 'Compress to .zip', disabled: !siblings, run: () => archive(paths, 'zip') },
      ...(one && !isDir && /\.(zip|tar|tgz|tar\.(gz|bz2|xz))$/i.test(one) ? [{ label: 'Extract', run: () => extract(one) }] : []),
      ...(one && isDir && (props.onAddAsProject || props.onInitRepo) ? ['sep' as const, ...(props.onAddAsProject ? [{ label: 'Add as project', run: () => props.onAddAsProject!(one) }] : []), ...(props.onInitRepo ? [{ label: 'Make git repo', run: () => props.onInitRepo!(one) }] : [])] : []),
      ...(one && /(^|\/)(docker-)?compose\.ya?ml$/i.test(one) && props.onAddToLogs ? ['sep' as const, { label: 'Add to Compose Logs', run: () => props.onAddToLogs!(one) }] : []),
    ];
  };
  const backgroundMenu = (): MenuEntry[] => [
    { label: 'New file…', run: () => startCreate('file', root) },
    { label: 'New folder…', run: () => startCreate('folder', root) },
    ...fromTemplate,
    { label: 'Paste', shortcut: `${mod}V`, disabled: !clip, run: () => paste(root) },
    'sep',
    ...(props.onOpenTerminal ? [{ label: 'Open terminal here', run: () => props.onOpenTerminal!(toAbs(root)) }] : []),
    { label: 'Upload files…', disabled: sudo, run: () => upload(root, {}) },
    { label: 'Upload folders…', disabled: sudo, run: () => upload(root, { folders: true }) },
    { label: 'Open trash…', run: async () => { if (await trashDialog(access)) await refresh(true); } },
  ];

  // --- Keyboard ---
  const typed = useRef({ text: '', at: 0 });
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const m = isMac ? e.metaKey : e.ctrlKey;
    const i = items.findIndex((r) => r.path === tree.focus);
    const row = items[i];
    const go = (n: number) => {
      const next = items[Math.max(0, Math.min(items.length - 1, n))];
      if (!next) return;
      if (e.shiftKey) {
        const a = Math.max(0, items.findIndex((r) => r.path === (tree.anchor ?? next.path)));
        const b = items.indexOf(next);
        patchTree(key, { focus: next.path, selected: new Set(items.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.path)) });
      } else selectOnly(key, next.path);
    };
    const page = Math.max(1, Math.floor(view.height / ROW) - 1);
    const k = e.key;
    if (m && !e.shiftKey && !e.altKey && ['a', 'c', 'x', 'v', 'z'].includes(k.toLowerCase())) {
      const c = k.toLowerCase();
      if (c === 'a') patchTree(key, { selected: new Set(items.map((r) => r.path)) });
      else if (c === 'c') copy(picked, 'copy');
      else if (c === 'x') copy(picked, 'cut');
      else if (c === 'v') void paste(targetDir());
      else void undoLast();
    } else if (k === 'Delete' || (isMac && m && k === 'Backspace')) void (e.shiftKey ? removeForGood(picked) : trash(picked));
    else if (m || e.altKey) return;
    else if (k === 'ArrowDown') go(i + 1);
    else if (k === 'ArrowUp') go(i < 0 ? 0 : i - 1);
    else if (k === 'Home') go(0);
    else if (k === 'End') go(items.length - 1);
    else if (k === 'PageDown') go(i + page);
    else if (k === 'PageUp') go(i - page);
    else if (k === 'ArrowRight' && row?.entry!.isDir) { if (tree.open.has(row.path)) go(i + 1); else setOpen(key, access, row.path, true); }
    else if (k === 'ArrowLeft' && row) { if (row.entry!.isDir && tree.open.has(row.path)) setOpen(key, access, row.path, false); else { const up = items.findIndex((r) => r.path === parentOf(row.path)); if (up >= 0) go(up); } }
    else if (k === 'Enter' && row) { if (row.entry!.isDir) setOpen(key, access, row.path, !tree.open.has(row.path)); else void openFile(row.path); }
    else if (k === 'F2' && row) setEditing({ mode: 'rename', path: row.path });
    else if (k === 'Escape') { if (clip?.action === 'cut') fileClipboard.set(null); else patchTree(key, { selected: new Set() }); }
    else if (k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) {
      const el = treeRef.current?.querySelector<HTMLElement>('[data-focus]') ?? treeRef.current!;
      showMenu(el, 'File actions', picked.length ? rowMenu(picked) : backgroundMenu());
    } else if (k.length === 1 && k !== ' ') {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + k.toLowerCase(), at: now };
      const start = typed.current.text.length === 1 ? i + 1 : Math.max(0, i);
      const hit = [...items.slice(start), ...items.slice(0, start)].find((r) => r.name.toLowerCase().startsWith(typed.current.text));
      if (hit) selectOnly(key, hit.path);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // --- Drag and drop: rows inside the app, files from the desktop ---
  const accepts = (e: React.DragEvent) => !!dragged || (!sudo && e.dataTransfer.types.includes('Files'));
  const dirUnder = (e: React.DragEvent) => {
    const path = (e.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path;
    if (!path) return root;
    return findEntry(path)?.isDir ? path : parentOf(path) === '.' ? root : parentOf(path);
  };
  const hover = useRef<{ dir: string; at: number }>({ dir: '', at: 0 });
  const onDragOver = (e: React.DragEvent) => {
    if (!accepts(e)) return;
    const dir = dirUnder(e);
    if (dragged?.key === key && dragged.absolute.some((p) => isInside(toAbs(dir), p))) { setDropDir(null); return; }
    e.preventDefault();
    const copying = !dragged || dragged.access.connection.id !== server.id || (isMac ? e.altKey : e.ctrlKey);
    e.dataTransfer.dropEffect = copying ? 'copy' : 'move';
    if (hover.current.dir !== dir) hover.current = { dir, at: Date.now() };
    // Waiting over a closed folder opens it.
    else if (dir !== root && !tree.open.has(dir) && Date.now() - hover.current.at > 700) setOpen(key, access, dir, true);
    if (dir !== dropDir) setDropDir(dir);
  };
  const onDrop = (e: React.DragEvent) => {
    const dir = dropDir;
    setDropDir(null);
    if (!dir || !accepts(e)) return;
    e.preventDefault();
    if (dragged) {
      const source = dragged;
      dragged = null;
      void place_(source, dir, source.access.connection.id !== server.id || (isMac ? e.altKey : e.ctrlKey) ? 'copy' : 'move');
      return;
    }
    const localPaths = [...e.dataTransfer.files].map((f) => window.serverOperator?.getPathForFile?.(f) ?? '').filter(Boolean);
    if (localPaths.length) void upload(dir, { localPaths });
  };

  const [searchDir, setSearchDir] = useState<string | null>(null);
  const title = props.title ?? (root === home ? (nameOf(baseRef.current) || server.name) : root);
  // The folder itself could not be read. When only the rights are missing, its row offers root instead.
  const failed = rows.length === 1 && rows[0].kind === 'error' && !rows[0].denied ? rows[0].note ?? 'This folder could not be read.' : null;

  return (
    <div className="fx">
      <div className="fx-bar">
        {free
          ? <button type="button" className="fx-place" aria-haspopup="menu" title={`${toAbs(root)}${sudo ? ' (as root)' : ''}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); showMenu({ clientX: r.left, clientY: r.bottom + 2, preventDefault() {}, stopPropagation() {} } as unknown as React.MouseEvent, 'Places', placeMenu()); }}><span className="truncate">{title}{sudo && ' (root)'}</span><ChevronDown size={12} /></button>
          : <span className="fx-place" title={toAbs(root)}><span className="truncate">{title}</span></span>}
        {busy && <Loader2 size={13} className="mx-1 shrink-0 animate-spin text-text-muted" aria-label="Working" />}
        <button type="button" className="wb-icon-btn" title="New file" aria-label="New file" onClick={() => startCreate('file')}><FilePlus size={14} strokeWidth={1.75} /></button>
        <button type="button" className="wb-icon-btn" title="New folder" aria-label="New folder" onClick={() => startCreate('folder')}><FolderPlus size={14} strokeWidth={1.75} /></button>
        <button type="button" className="wb-icon-btn" title="Filter by name" aria-label="Filter by name" aria-pressed={mode === 'filter'} onClick={() => { setQuery(''); setMode(mode === 'filter' ? 'tree' : 'filter'); }}><Filter size={13} strokeWidth={1.75} /></button>
        <button type="button" className="wb-icon-btn" title="Search in files" aria-label="Search in files" aria-pressed={mode === 'search'} onClick={() => { setSearchDir(null); setMode(mode === 'search' ? 'tree' : 'search'); }}><Search size={13} strokeWidth={1.75} /></button>
        <button type="button" className="wb-icon-btn" title="View, sort, upload and trash" aria-label="Explorer options" aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'Explorer options', viewMenu())}><MoreHorizontal size={14} /></button>
      </div>

      {alert && <div role="alert" className="fx-alert"><span className="flex-1 select-text">{alert}</span><button type="button" className="wb-icon-btn" aria-label="Dismiss" onClick={() => setAlert('')}><X size={12} /></button></div>}

      {mode === 'search' ? (
        <FileSearch access={access} dir={searchDir ?? root} dirName={whereName(searchDir ?? root)} onOpen={(p, line) => void openFile(p, line)} onClose={() => setMode('tree')} />
      ) : (
        <>
          {mode === 'filter' && (
            <label className="fx-field"><Filter size={12} aria-hidden />
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name contains" aria-label="Filter by name" onKeyDown={(e) => { if (e.key === 'Escape') { setMode('tree'); treeRef.current?.focus(); } if (e.key === 'ArrowDown') { e.preventDefault(); if (items[0]) selectOnly(key, items[0].path); treeRef.current?.focus(); } }} />
              <button type="button" className="wb-icon-btn" aria-label="Close filter" onClick={() => setMode('tree')}><X size={12} /></button>
            </label>
          )}
          {prefs.details && (
            <div className="fx-head">
              {([['name', 'Name', 'flex-1'], ['size', 'Size', 'fx-size justify-end'], ['mtime', 'Changed', 'fx-date justify-end']] as const).map(([id, label, cls]) => (
                <button key={id} type="button" className={cls} onClick={() => setPref(prefs.sort === id ? { descending: !prefs.descending } : { sort: id, descending: id !== 'name' })}>{label}{prefs.sort === id && <ArrowDownUp size={10} aria-label={prefs.descending ? 'descending' : 'ascending'} />}</button>
              ))}
            </div>
          )}
          <div
            ref={treeRef}
            role="tree"
            tabIndex={0}
            data-autofocus
            data-tree-row
            aria-label={`Files in ${title}`}
            aria-multiselectable="true"
            aria-activedescendant={focusIndex >= 0 ? `${key}-${focusIndex}` : undefined}
            className="fx-tree"
            data-drop={dropDir === root}
            onKeyDown={onKeyDown}
            onScroll={(e) => { const top = e.currentTarget.scrollTop; setView((v) => (Math.abs(v.top - top) < ROW ? v : { ...v, top })); }}
            onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.space) patchTree(key, { selected: new Set(), focus: null }); }}
            onContextMenu={(e) => showMenu(e, 'File actions', backgroundMenu())}
            onDragOver={onDragOver}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropDir(null); }}
            onDrop={onDrop}
          >
            {failed && (
              <div className="space-y-2 p-3 text-xs">
                <p className="text-text-primary">{explainConnection(failed) ?? 'This folder could not be read.'}</p>
                <p className="wb-note select-text">{failed}</p>
                <Button variant="outline" size="sm" onClick={() => void refresh()}><RotateCw size={12} />Try again</Button>
              </div>
            )}
            <div data-space style={{ height: rows.length * ROW, minHeight: failed ? undefined : '100%', position: 'relative' }}>
              {!failed && windowed.map((r, n) => {
                const index = from + n;
                const style = { top: index * ROW, paddingLeft: 6 + r.depth * 12 };
                if (r.kind !== 'item') {
                  return (
                    <div key={r.path} className="fx-row text-text-muted" style={{ ...style, paddingLeft: 24 + r.depth * 12 }} title={r.note}>
                      {r.kind === 'loading' ? <><Loader2 size={12} className="animate-spin" />Loading…</> : <span className={`truncate ${r.kind === 'error' ? 'text-error' : ''}`}>{r.note}</span>}
                      {r.denied && free && !windows && !sudo && <button type="button" className="shrink-0 text-accent" onClick={() => goTo(toAbs(r.path.split('\0')[0]), true)}>Open as root</button>}
                    </div>
                  );
                }
                const entry = r.entry!;
                const isNew = r.path === '\0new';
                const open = tree.open.has(r.path) || (mode === 'filter' && !!query && entry.isDir);
                const Icon = entry.isDir ? (open && !isNew ? FolderOpen : Folder) : fileIcon(entry.name);
                const git = isNew ? undefined : gitOf(tree.git, r.path, root, entry.isDir);
                const naming = isNew || (editing?.mode === 'rename' && editing.path === r.path);
                return (
                  <div
                    key={r.path}
                    id={`${key}-${index}`}
                    role="treeitem"
                    aria-level={r.depth + 1}
                    aria-selected={tree.selected.has(r.path)}
                    aria-expanded={entry.isDir ? open : undefined}
                    data-path={r.path}
                    data-focus={tree.focus === r.path || undefined}
                    data-open={r.path === activeFile || undefined}
                    data-git={git}
                    data-cut={clip?.action === 'cut' && clip.access.connection.id === server.id && clip.absolute.includes(toAbs(r.path)) || undefined}
                    data-drop={dropDir === r.path && entry.isDir || undefined}
                    title={naming ? undefined : `${toAbs(r.path)}${git ? `\n${GIT_WORD[git]}` : ''}${entry.isSymlink ? (entry.broken ? '\nBroken link' : '\nLink') : ''}`}
                    className="fx-row"
                    style={style}
                    draggable={!naming}
                    onDragStart={(e) => {
                      const paths = tree.selected.has(r.path) ? topMost(picked) : [r.path];
                      dragged = { key, access, absolute: paths.map(toAbs) };
                      e.dataTransfer.effectAllowed = 'copyMove';
                      e.dataTransfer.setData(DRAG_TYPE, '');
                      e.dataTransfer.setData('text/plain', paths.map(toAbs).join('\n'));
                    }}
                    onDragEnd={() => { dragged = null; setDropDir(null); }}
                    onClick={(e) => { e.stopPropagation(); if (!naming) clickRow(r, e); }}
                    onContextMenu={(e) => {
                      if (naming) return;
                      const paths = tree.selected.has(r.path) ? picked : [r.path];
                      if (!tree.selected.has(r.path)) selectOnly(key, r.path);
                      showMenu(e, 'File actions', rowMenu(paths));
                    }}
                  >
                    <ChevronRight size={12} className={`text-text-muted transition-transform duration-100 ${open ? 'rotate-90' : ''} ${entry.isDir ? '' : 'invisible'}`} />
                    <Icon size={14} strokeWidth={1.75} className={git ? '' : 'text-text-secondary'} />
                    {naming ? <NameField initial={isNew ? '' : entry.name} onSubmit={submitName} onCancel={() => { setEditing(null); treeRef.current?.focus({ preventScroll: true }); }} /> : (
                      <>
                        <span className="fx-name"><Marked text={entry.name} find={mode === 'filter' ? query : ''} /></span>
                        {entry.isSymlink && <Link size={10} className={entry.broken ? 'text-error' : 'text-text-muted'} aria-label={entry.broken ? 'Broken link' : 'Link'} />}
                        {prefs.details && <><span className="fx-meta fx-size">{entry.isDir ? '' : formatSize(entry.size)}</span><span className="fx-meta fx-date !ml-0">{formatDate(entry.mtime)}</span></>}
                        {git && <span className={`fx-git ${prefs.details ? '' : 'ml-auto'}`} aria-label={GIT_WORD[git]}>{entry.isDir ? '•' : GIT_LETTER[git]}</span>}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {mode === 'filter' && query && !items.length && <p className="wb-palette-empty absolute inset-x-0 top-0">No open folder has a name like that. Go to File ({mod}P) looks everywhere.</p>}
          </div>
          {picked.length > 1 && <p className="fx-note shrink-0 border-t border-border">{picked.length} selected</p>}
        </>
      )}
    </div>
  );
}

function Marked({ text, find }: { text: string; find: string }) {
  const i = find ? text.toLowerCase().indexOf(find.toLowerCase()) : -1;
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark>{text.slice(i, i + find.length)}</mark>{text.slice(i + find.length)}</>;
}

function NameField({ initial, onSubmit, onCancel }: { initial: string; onSubmit: (name: string) => Promise<string | void>; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState('');
  const state = useRef<'idle' | 'busy' | 'done'>('idle');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // After the menu that started this has given focus back.
    const t = setTimeout(() => {
      const dot = initial.lastIndexOf('.');
      ref.current?.focus();
      ref.current?.setSelectionRange(0, dot > 0 ? dot : initial.length);
    }, 30);
    return () => clearTimeout(t);
  }, [initial]);
  const submit = async () => {
    if (state.current !== 'idle') return;
    state.current = 'busy';
    const problem = await onSubmit(name.trim());
    state.current = problem ? 'idle' : 'done';
    if (problem) { setError(problem); ref.current?.focus(); }
  };
  return (
    <>
      <input
        ref={ref}
        value={name}
        spellCheck={false}
        aria-label="Name"
        aria-invalid={!!error || undefined}
        onChange={(e) => { setName(e.target.value); setError(''); }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void submit(); else if (e.key === 'Escape') { state.current = 'done'; onCancel(); } }}
        // Leaving the field keeps a finished name, as file managers do. After an error, leaving gives up.
        onBlur={() => { if (state.current !== 'idle') return; if (error || !name.trim() || name === initial) onCancel(); else void submit(); }}
      />
      {error && <span role="alert" className="fx-row-error">{error}</span>}
    </>
  );
}

function FileSearch({ access, dir, dirName, onOpen, onClose }: { access: Access; dir: string; dirName: string; onOpen: (path: string, line: number) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [regex, setRegex] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [state, setState] = useState<{ busy: boolean; error?: string; matches?: SearchMatch[]; truncated?: boolean }>({ busy: false });
  const [closed, setClosed] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (query.length < 2) return setState({ busy: false });
    let live = true;
    setState((s) => ({ ...s, busy: true, error: undefined }));
    const t = setTimeout(async () => {
      const r = await fileApi.search(access, { dir, query, regex, matchCase });
      if (live) setState({ busy: false, error: r.ok ? undefined : r.error, matches: r.matches, truncated: r.truncated });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [query, regex, matchCase, dir, access]);

  const groups = useMemo(() => {
    const m = new Map<string, SearchMatch[]>();
    state.matches?.forEach((x) => m.set(x.path, [...(m.get(x.path) ?? []), x]));
    return [...m];
  }, [state.matches]);
  const mark = (text: string) => {
    const t = text.trimStart();
    try {
      const re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? '' : 'i');
      const hit = re.exec(t);
      if (!hit || !hit[0]) return t;
      const start = Math.max(0, hit.index - 8);
      return <>{start > 0 && '…'}{t.slice(start, hit.index)}<mark>{hit[0]}</mark>{t.slice(hit.index + hit[0].length)}</>;
    } catch { return t; }
  };

  return (
    <>
      <label className="fx-field"><Search size={12} aria-hidden />
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} placeholder={`Search in ${dirName}`} aria-label="Search in files" spellCheck={false} />
        {state.busy && <Loader2 size={12} className="animate-spin" />}
        <button type="button" className="wb-icon-btn fx-chip" title="Match case" aria-label="Match case" aria-pressed={matchCase} onClick={() => setMatchCase((v) => !v)}><CaseSensitive size={14} /></button>
        <button type="button" className="wb-icon-btn fx-chip" title="Regular expression" aria-label="Regular expression" aria-pressed={regex} onClick={() => setRegex((v) => !v)}><Regex size={12} /></button>
        <button type="button" className="wb-icon-btn" aria-label="Close search" onClick={onClose}><X size={12} /></button>
      </label>
      <p className="fx-note shrink-0" role="status">
        {state.error ? <span className="text-error">{state.error}</span>
          : state.matches ? (state.matches.length ? `${state.matches.length}${state.truncated ? '+' : ''} matches in ${groups.length} file${groups.length === 1 ? '' : 's'}` : 'No matches')
            : 'Type at least two characters. Skips node_modules, .git and build folders.'}
      </p>
      <div className="min-h-0 flex-1 overflow-auto pb-2">
        {groups.map(([path, list]) => {
          const Icon = fileIcon(nameOf(path));
          const open = !closed.has(path);
          return (
            <div key={path}>
              <button type="button" className="fx-hit-file" aria-expanded={open} title={path} onClick={() => setClosed((c) => { const n = new Set(c); if (!n.delete(path)) n.add(path); return n; })}>
                <ChevronRight size={12} className={open ? 'rotate-90' : ''} /><Icon size={14} strokeWidth={1.75} className="shrink-0 text-text-secondary" />
                <span className="shrink-0">{nameOf(path)}</span><span className="truncate text-text-muted">{path.includes('/') && parentOf(path)}</span><span className="ml-auto text-text-muted">{list.length}</span>
              </button>
              {open && list.slice(0, 100).map((m) => <button key={m.line} type="button" className="fx-hit" title={m.text.trim()} onClick={() => onOpen(joinPath(dir, path), m.line)}><i>{m.line}</i><span className="truncate">{mark(m.text)}</span></button>)}
            </div>
          );
        })}
      </div>
    </>
  );
}
