import { useState, useRef, useEffect, Fragment } from 'react';
import {
  Trash2,
  Server as ServerIcon,
  ChevronRight,
  Folder,
  FileCode,
  Loader2,
  RefreshCw,
  FilePlus,
  FolderPlus,
  ChevronsUp,
  GitBranch,
  FolderGit2,
  FileText,
  Box,
  Upload,
  Pencil,
  Scissors,
  Copy,
  ClipboardPaste,
  CopyPlus,
  Eye,
  EyeOff,
  HardDrive,
  Cloud,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldOff,
  Search,
  Download,
} from 'lucide-react';
import type { ServerConnection, ViewId, FileTreeClipboard, ProxySettings, DockerContainer } from '../types';
import { parseLsLine } from '../utils/parseLs';
import { Tooltip } from './Tooltip';
import { NotesSidebar } from './NotesSidebar';
import { DeploySidebar } from './DeploySidebar';
import { createPortal } from 'react-dom';
import { confirmDialog } from '../utils/confirm';
import { useRunningDeployServers } from './DeployJobsDock';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

interface FileTreeMenuState {
  kind: 'entry' | 'background';
  x: number;
  y: number;
  /** Entry path when kind === 'entry' */
  path?: string;
  isDir?: boolean;
  /** Target folder for paste when kind === 'background' */
  targetDir?: string;
}

const NO_SERVER_QUIPS = [
  'This tree has no roots yet. Connect a server and it will grow.',
  'Your files are on a server you have not called yet.',
  '404: forest not found.',
  'rm -rf has nothing to fear here.',
  'Even ls needs something to list.',
  'It is quiet. Too quiet. Open a server.',
  'No server, no files. Just vibes.',
];

/** Shown in the Files sidebar when no server is connected: a terminal that fails, with a joke. */
function NoServerTree() {
  const [quip] = useState(() => NO_SERVER_QUIPS[Math.floor(Math.random() * NO_SERVER_QUIPS.length)]);
  return (
    <div className="px-3 pt-1 pb-3 select-none">
      <div className="rounded-xl border border-border/30 bg-bg-primary/60 overflow-hidden">
        <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-border/20">
          <span className="w-2 h-2 rounded-full bg-error/70" />
          <span className="w-2 h-2 rounded-full bg-warning/70" />
          <span className="w-2 h-2 rounded-full bg-success/70" />
        </div>
        <div className="p-3 font-mono text-[11px] leading-relaxed text-text-secondary">
          <p><span className="text-success">$</span> ls ~</p>
          <p className="text-error/90">ls: cannot access '~': no server connected</p>
          <p className="mt-1"><span className="text-success">$</span> <span className="inline-block w-1.5 h-3 align-[-2px] bg-text-primary animate-pulse" /></p>
        </div>
      </div>
      <p className="text-xs text-text-muted text-center mt-3 px-2">{quip}</p>
    </div>
  );
}

interface SidebarProps {
  /** Containers on the connected server, listed in the Docker sidebar. */
  dockerContainers?: DockerContainer[];
  /** Path of the file open in the editor, highlighted in the tree. */
  activeFilePath?: string | null;
  activeView: ViewId;
  servers: ServerConnection[];
  currentServer: ServerConnection | null;
  connectingTo: string | null;
  connectionError: string | null;
  onSelectServer: (s: ServerConnection | null) => void;
  onRemoveServer: (id: string) => void;
  /** Turn production mode on or off for a server (manual, from the server row). */
  onSetProduction?: (server: ServerConnection, on: boolean) => void;
  /** Servers open in a tab, shown with a dot. */
  openServerIds?: string[];
  onDismissError: () => void;
  treeListings?: Record<string, string>;
  openFolders?: Set<string>;
  loadingPaths?: Set<string>;
  filesError?: string | null;
  currentPath?: string;
  basePath?: string;
  onToggleFolder?: (path: string) => void;
  onOpenFile?: (path: string) => void;
  onLoadDir?: (path: string, forceRefresh?: boolean) => void;
  onCreateFile?: (name: string) => Promise<{ ok: boolean; error?: string }>;
  onCreateFolder?: (name: string) => Promise<{ ok: boolean; error?: string }>;
  /** Create a file inside a specific folder (from the right-click menu). */
  onCreateFileAt?: (dirPath: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  /** Create a folder inside a specific folder (from the right-click menu). */
  onCreateFolderAt?: (dirPath: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteEntry?: (path: string) => Promise<{ ok: boolean; error?: string }>;
  onCollapseAll?: () => void;
  onMakeGitRepo?: (path: string) => Promise<{ ok: boolean; error?: string }>;
  onAddAsProject?: (path: string) => Promise<{ ok: boolean; error?: string }>;
  onAddToLogs?: (filePath: string) => void;
  /** Pick a local file and upload into the current browse directory (Electron). */
  onUploadLocalFile?: () => void | Promise<void>;
  /** Files dropped onto the tree from Finder / Explorer, to upload into targetDir. */
  onUploadDroppedFiles?: (targetDir: string, files: File[]) => void | Promise<void>;
  uploadBusy?: boolean;
  fileTreeClipboard?: FileTreeClipboard | null;
  onFileTreeCopyPaths?: (paths: string[]) => void;
  onFileTreeCutPaths?: (paths: string[]) => void;
  onFileTreePasteInto?: (targetDir: string) => Promise<{ ok: boolean; error?: string }>;
  onFileTreeRenamePath?: (path: string) => Promise<{ ok: boolean; error?: string }>;
  onFileTreeDuplicatePath?: (path: string, isDir: boolean) => Promise<{ ok: boolean; error?: string }>;
  onFileTreeActionMessage?: (message: string | null) => void;
  onDownloadRemoteFile?: (remoteFilePath: string) => Promise<{ ok: boolean; canceled?: boolean; error?: string }>;
  selectedGuideId?: string;
  onSelectGuideId?: (id: string) => void;
  proxy?: ProxySettings;
  deployProjectPaths?: string[];
  deploySelectedProjectPath?: string;
  onDeploySelectProject?: (path: string) => void;
  deployContextText?: string;
  onDeployContextTextChange?: (text: string) => void;
  deployContextLoading?: boolean;
  deployContextError?: string | null;
}

function serverTypeIcon(s: ServerConnection) {
  const t = s.connectionType ?? (s.privateKeyPath ? 'ec2' : 'password');
  if (t === 'local') return HardDrive;
  if (t === 'cloudflare') return Cloud;
  if (t === 'password') return Lock;
  if (t === 'ec2') return KeyRound;
  return ServerIcon;
}

/** Saved servers: search, a Production group, connection-type icons, live deploy spinner, and per-row actions. */
function ServerList({
  servers,
  currentServer,
  connectingTo,
  openServerIds,
  intro,
  onSelectServer,
  onRemoveServer,
  onSetProduction,
}: {
  servers: ServerConnection[];
  currentServer: ServerConnection | null;
  connectingTo: string | null;
  openServerIds: string[];
  intro?: string;
  onSelectServer: (s: ServerConnection | null) => void;
  onRemoveServer: (id: string) => void;
  onSetProduction?: (server: ServerConnection, on: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const deploying = useRunningDeployServers();

  if (servers.length === 0) {
    return (
      <p className="px-6 py-4 text-xs text-text-muted text-center">
        No servers yet. Use “Open server” in the title bar to add one.
      </p>
    );
  }

  const q = query.trim().toLowerCase();
  const visible = q
    ? servers.filter((s) => [s.name, s.host, s.projectPath ?? ''].some((v) => v.toLowerCase().includes(q)))
    : servers;
  const prod = visible.filter((s) => s.production);
  const groups = prod.length
    ? [
        { label: 'Production', items: prod, prod: true },
        { label: 'Other servers', items: visible.filter((s) => !s.production), prod: false },
      ].filter((g) => g.items.length)
    : [{ label: '', items: visible, prod: false }];

  const remove = async (s: ServerConnection) => {
    const ok = await confirmDialog(
      `Remove "${s.name}" from your saved servers?\n\nThis only removes it from Serop. Nothing on the server changes.`,
      { title: 'Remove server', confirmLabel: 'Remove', server: { name: s.name, production: s.production } },
    );
    if (ok) onRemoveServer(s.id);
  };

  return (
    <div className="px-3 pb-4">
      {intro && <p className="px-3 pb-1.5 text-xs font-semibold text-text-secondary">{intro}</p>}
      {servers.length > 5 && (
        <label className="relative flex items-center mb-2">
          <Search size={12} className="absolute left-2.5 text-text-muted pointer-events-none" />
          <Input size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="Search servers"
            aria-label="Search servers" className="pl-7 pr-2.5"
          />
        </label>
      )}
      {visible.length === 0 && <p className="px-3 py-3 text-xs text-text-muted">No servers match “{query}”.</p>}
      {groups.map((g) => (
        <div key={g.label || 'all'} className="mb-2 last:mb-0">
          {g.label && (
            <p className={`flex items-center gap-1.5 px-3 pt-1 pb-1 text-[11px] font-semibold ${g.prod ? 'text-error' : 'text-text-muted'}`}>
              {g.prod && <ShieldAlert size={11} />}
              {g.label}
              <span className="font-normal text-text-muted">{g.items.length}</span>
            </p>
          )}
          <ul className="space-y-0.5">
            {g.items.map((s) => {
              const isSelected = currentServer?.id === s.id;
              const isOpen = openServerIds.includes(s.id);
              const isDeploying = deploying.has(s.id);
              const Icon = serverTypeIcon(s);
              const state = isSelected ? 'Active' : isOpen ? 'Open in a tab' : 'Not connected';
              return (
                <li key={s.id} className="group relative rounded-xl">
                  <button
                    type="button"
                    onClick={() => onSelectServer(isSelected ? null : s)}
                    disabled={connectingTo !== null}
                    aria-current={isSelected ? 'true' : undefined}
                    className={`relative w-full min-w-0 flex items-center gap-2.5 pl-3 pr-3 py-2 rounded-xl text-left text-xs transition-colors disabled:opacity-60 ${
                      isSelected ? 'bg-bg-tertiary/75 text-accent font-semibold' : 'text-text-primary hover:bg-bg-tertiary/35'
                    }`}
                  >
                    {(s.color || s.production) && <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-error/80" style={s.color ? { background: s.color } : undefined} />}
                    <span className="relative shrink-0 flex items-center justify-center w-6 h-6 rounded-lg bg-bg-primary/40 border border-border/30" title={state}>
                      <Icon size={12} className={s.production ? 'text-error' : isSelected ? 'text-accent' : 'text-text-secondary'} />
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border-2 border-bg-secondary ${
                          isSelected ? 'bg-success' : isOpen ? 'bg-success/50' : 'bg-text-muted/50'
                        }`}
                      />
                    </span>
                    <span className="min-w-0 flex-1 flex flex-col">
                      <span className="truncate">{connectingTo === s.id ? 'Connecting…' : s.name}</span>
                      <span className="truncate text-[11px] font-normal text-text-muted font-mono">
                        {s.connectionType === 'local' ? (s.projectPath || s.host) : s.host}
                      </span>
                    </span>
                    {isDeploying && (
                      <span className="shrink-0 flex items-center gap-1 text-[10px] font-medium text-accent group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">
                        <Loader2 size={11} className="animate-spin" />
                        Deploying
                      </span>
                    )}
                    <span className="sr-only">{`, ${state}${s.production ? ', production' : ''}${isDeploying ? ', deploying' : ''}`}</span>
                  </button>
                  <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 pl-6 rounded-r-xl bg-gradient-to-l from-bg-secondary from-60% to-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                    {onSetProduction && (
                      <Tooltip content={s.production ? 'Turn off production mode' : 'Mark as production'} position="top">
                        <button
                          type="button"
                          onClick={() => onSetProduction(s, !s.production)}
                          aria-pressed={!!s.production}
                          aria-label={s.production ? `Turn off production mode for ${s.name}` : `Mark ${s.name} as production`}
                          className={`p-1.5 rounded-lg transition-colors ${
                            s.production ? 'text-error hover:bg-error/15' : 'text-text-muted hover:bg-bg-tertiary hover:text-error'
                          }`}
                        >
                          {s.production ? <ShieldOff size={13} /> : <ShieldAlert size={13} />}
                        </button>
                      </Tooltip>
                    )}
                    <Tooltip content="Remove server" position="top">
                      <button
                        type="button"
                        onClick={() => remove(s)}
                        aria-label={`Remove ${s.name}`}
                        className="p-1.5 rounded-lg text-text-muted hover:bg-error/15 hover:text-error transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </Tooltip>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function buildPath(prefix: string, name: string): string {
  const p = (prefix || '.').trim() || '.';
  return p === '.' ? name : `${p}/${name}`;
}

export function Sidebar({
  dockerContainers = [],
  activeFilePath = null,
  activeView,
  servers,
  currentServer,
  connectingTo,
  connectionError,
  onSelectServer,
  onRemoveServer,
  onSetProduction,
  openServerIds = [],
  onDismissError,
  treeListings = {},
  openFolders = new Set(),
  loadingPaths = new Set(),
  filesError = null,
  currentPath = '.',
  basePath = '.',
  onToggleFolder,
  onOpenFile,
  onLoadDir,
  onCreateFile,
  onCreateFolder,
  onCreateFileAt,
  onCreateFolderAt,
  onDeleteEntry,
  onCollapseAll,
  onMakeGitRepo,
  onAddAsProject,
  onAddToLogs,
  onUploadLocalFile,
  onUploadDroppedFiles,
  uploadBusy = false,
  fileTreeClipboard = null,
  onFileTreeCopyPaths,
  onFileTreeCutPaths,
  onFileTreePasteInto,
  onFileTreeRenamePath,
  onFileTreeDuplicatePath,
  onFileTreeActionMessage,
  onDownloadRemoteFile,
  selectedGuideId,
  onSelectGuideId,
  proxy = { enabled: false, host: '127.0.0.1', port: 9050 },
  deployProjectPaths = [],
  deploySelectedProjectPath = '',
  onDeploySelectProject,
  deployContextText = '',
  onDeployContextTextChange,
  deployContextLoading = false,
  deployContextError = null,
}: SidebarProps) {
  const [creatingType, setCreatingType] = useState<'file' | 'folder' | null>(null);
  const [creatingName, setCreatingName] = useState('');
  const [creatingTargetDir, setCreatingTargetDir] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [fileTreeMenu, setFileTreeMenu] = useState<FileTreeMenuState | null>(null);
  const [contextMenuAction, setContextMenuAction] = useState<string | null>(null);
  const [showDotfiles, setShowDotfiles] = useState(false);
  // Folder the user is dragging files over (null when not dragging).
  const [dropDir, setDropDir] = useState<string | null>(null);
  const createInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!fileTreeMenu) return;
    const close = () => setFileTreeMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [fileTreeMenu]);

  useEffect(() => {
    if (creatingType) {
      setCreatingName('');
      setCreateError(null);
      requestAnimationFrame(() => createInputRef.current?.focus());
    }
  }, [creatingType, creatingTargetDir]);

  const handleCreateSubmit = async () => {
    const name = creatingName.trim();
    if (!name) {
      setCreatingType(null);
      setCreatingTargetDir(null);
      return;
    }
    if (name.includes('/')) {
      setCreateError('Name cannot contain /');
      return;
    }
    const type = creatingType;
    const targetDir = creatingTargetDir;
    setCreating(true);
    try {
      let res: { ok: boolean; error?: string } | undefined;
      if (type === 'file') {
        if (targetDir != null && onCreateFileAt) {
          res = await onCreateFileAt(targetDir, name);
        } else if (onCreateFile) {
          res = await onCreateFile(name);
        }
      } else if (type === 'folder') {
        if (targetDir != null && onCreateFolderAt) {
          res = await onCreateFolderAt(targetDir, name);
        } else if (onCreateFolder) {
          res = await onCreateFolder(name);
        }
      }
      if (res && !res.ok) {
        setCreateError(res.error || 'Failed to create');
        return;
      }
      setCreatingType(null);
      setCreatingTargetDir(null);
      setCreateError(null);
    } finally {
      setCreating(false);
    }
  };

  const handleCreateKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleCreateSubmit();
    } else if (e.key === 'Escape') {
      setCreatingType(null);
      setCreatingTargetDir(null);
      setCreateError(null);
    }
  };

  /** Start creating a file/folder inside `dirPath`. Opens the folder so the inline input is visible. */
  const startCreate = (dirPath: string, type: 'file' | 'folder') => {
    const key = (dirPath || '.').trim() || '.';
    setCreatingTargetDir(key);
    setCreatingType(type);
    if (key !== '.' && !openFolders.has(key) && onToggleFolder) onToggleFolder(key);
  };

  const pathDisplay = currentPath === '.' || currentPath === '' ? basePath || '/' : `${basePath}/${currentPath}`.replace(/^\.\//, '');
  const showFileBrowser = activeView === 'files' && currentServer && onToggleFolder && onOpenFile && onLoadDir;
  const canCreate = showFileBrowser && (onCreateFile || onCreateFolder || onCreateFileAt || onCreateFolderAt);
  const rootLoading = loadingPaths.has('.');
  const canPasteFiles =
    Boolean(
      fileTreeClipboard &&
      currentServer &&
      fileTreeClipboard.paths.length > 0 &&
      fileTreeClipboard.serverId === currentServer.id
    ) && Boolean(onFileTreePasteInto);

  const renderTree = (pathKey: string, depth: number): React.ReactNode => {
    const listing = treeListings[pathKey];
    const loading = loadingPaths.has(pathKey);
    const isOpen = openFolders.has(pathKey);
    const lines = (listing || '').trim().split('\n').filter(Boolean);
    const sortedEntries = lines
      .map((line) => parseLsLine(line))
      .filter((p): p is NonNullable<typeof p> => p != null)
      .filter((p) => showDotfiles || !p.name.startsWith('.'));
    sortedEntries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

    if (pathKey === '.' && loading && !listing) {
      return (
        <div className="flex items-center gap-2 py-1 rounded" style={{ paddingLeft: 8 }}>
          <Loader2 size={14} className="animate-spin shrink-0 text-text-secondary" />
          <span className="text-text-secondary text-xs">Loading…</span>
        </div>
      );
    }

    // For root we only render children (no row for '.'). For subfolders always show the folder row; children only when isOpen.
    return (
      <>
        {pathKey === '.' ? null : (
          <div
            data-tree-row
            data-drop-dir={pathKey}
            className={`group flex items-center gap-0 rounded-md min-w-0 w-full ${dropDir === pathKey ? 'bg-accent/15 ring-1 ring-inset ring-accent/50' : ''}`}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setFileTreeMenu({ kind: 'entry', x: e.clientX, y: e.clientY, path: pathKey, isDir: true });
            }}
          >
            <button
              type="button"
              onClick={() => onToggleFolder?.(pathKey)}
              className="flex-1 min-w-0 text-left rounded-md hover:bg-bg-tertiary/60 text-text-primary truncate flex items-center gap-1.5 text-[13px]"
              aria-expanded={isOpen}
              style={{ paddingLeft: depth * 12 + 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4 }}
              title={pathKey}
            >
              <ChevronRight size={14} className={`shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
              <Folder size={14} className="shrink-0 text-accent/80" />
              <span className="truncate">{pathKey.split('/').pop() || pathKey}</span>
            </button>
            {onDeleteEntry && (
              <button
                type="button"
                onClick={async (e) => {
                  e.stopPropagation();
                  const name = pathKey.split('/').pop() || pathKey;
                  if (await confirmDialog(`Delete folder "${name}"?\n\nThis cannot be undone.`, { confirmLabel: 'Delete' })) {
                    onDeleteEntry(pathKey);
                  }
                }}
                className="p-1.5 rounded-md text-text-secondary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-error/20 hover:text-error transition-opacity shrink-0"
                title={`Delete folder "${pathKey}"`}
                aria-label={`Delete folder ${pathKey.split('/').pop() || pathKey}`}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        )}
        {creatingTargetDir === pathKey && creatingType && (
          <>
            <div className="flex items-center gap-2 rounded min-w-0 w-full py-1" style={{ paddingLeft: (depth + 1) * 12 + 8 }}>
              <span className="w-[14px] shrink-0" />
              {creatingType === 'folder' ? (
                <Folder size={14} className="shrink-0 text-accent" />
              ) : (
                <FileCode size={14} className="shrink-0 text-text-secondary" />
              )}
              <Input
                ref={createInputRef}
                type="text"
                value={creatingName}
                onChange={(e) => setCreatingName(e.target.value)}
                onKeyDown={handleCreateKeyDown}
                placeholder={creatingType === 'folder' ? 'Folder name' : 'File name'} className="flex-1 min-w-0"
                aria-label={creatingType === 'folder' ? 'Folder name' : 'File name'}
              />
            </div>
            {createError && (
              <p className="text-error text-xs pl-[14px]" style={{ paddingLeft: (depth + 1) * 12 + 40 }}>
                {createError}
              </p>
            )}
          </>
        )}
        {isOpen && (loading && !listing ? (
          <div className="flex items-center gap-2 py-1 rounded" style={{ paddingLeft: (depth + 1) * 12 + 8 }}>
            <Loader2 size={14} className="animate-spin shrink-0 text-text-secondary" />
            <span className="text-text-secondary text-xs">Loading…</span>
          </div>
        ) : sortedEntries.map((parsed) => {
          const name = parsed.name;
          const isDir = parsed.isDir;
          const fullPath = buildPath(pathKey, name);
          if (isDir) {
            return (
              <Fragment key={`${pathKey}-${name}`}>{renderTree(fullPath, depth + 1)}</Fragment>
            );
          }
          return (
            <div
              key={`${pathKey}-${name}`}
              data-tree-row
              data-drop-dir={pathKey}
              className={`group flex items-center gap-0 rounded-md min-w-0 w-full ${fullPath === activeFilePath ? 'bg-accent/15' : ''}`}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setFileTreeMenu({ kind: 'entry', x: e.clientX, y: e.clientY, path: fullPath, isDir: false });
              }}
            >
              <button
                type="button"
                onClick={() => onOpenFile?.(fullPath)}
                className={`flex-1 min-w-0 text-left rounded-md truncate flex items-center gap-1.5 text-[13px] ${fullPath === activeFilePath ? 'text-accent font-medium' : 'text-text-primary hover:bg-bg-tertiary/60'}`}
                aria-current={fullPath === activeFilePath ? 'true' : undefined}
                style={{ paddingLeft: (pathKey === '.' ? depth + 1 : depth + 1) * 12 + 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4 }}
                title={fullPath}
              >
                <span className="w-[14px] shrink-0" />
                <FileCode size={14} className="shrink-0 text-text-secondary" />
                <span className="truncate">{name}</span>
              </button>
              {onDeleteEntry && (
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (await confirmDialog(`Delete file "${name}"?\n\nThis cannot be undone.`, { confirmLabel: 'Delete' })) {
                      onDeleteEntry(fullPath);
                    }
                  }}
                  className="p-1.5 rounded-md text-text-secondary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-error/20 hover:text-error transition-opacity shrink-0"
                  title={`Delete file "${name}"`}
                  aria-label={`Delete file ${name}`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          );
        }) )}
      </>
    );
  }

  return (
    <div className="w-full h-full bg-bg-secondary/30 border-r border-border/20 flex flex-col min-w-0">
      {activeView === 'guide' ? (
        <div className="flex-1 flex flex-col min-h-0 select-none">
          <div className="flex items-center justify-between px-4 py-3 shrink-0">
            <span className="text-xs font-semibold text-text-secondary">Feature Guide</span>
          </div>
          <div className="flex-1 overflow-y-auto px-3 space-y-1.5 pb-4">
            {[
              { id: 'database', title: 'Database Manager', desc: 'Secure SSH tunneled SQL runner' },
              { id: 'pipeline', title: 'Deployment Pipeline', desc: 'One-click Git pulls & builds' },
              { id: 'history', title: 'History & Rollbacks', desc: 'SQLite audit logging & rollbacks' },
              { id: 'updates', title: 'Auto-Update System', desc: 'GitHub release checking & alerts' },
            ].map((item) => {
              const isSelected = selectedGuideId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectGuideId?.(item.id)}
                  className={`w-full flex flex-col items-start gap-1 p-3 rounded-xl text-left transition-all border duration-200 ${
                    isSelected
                      ? 'bg-bg-tertiary border-border/50 text-accent shadow-sm'
                      : 'bg-transparent border-transparent text-text-secondary hover:bg-bg-tertiary/20 hover:text-text-primary'
                  }`}
                >
                  <span className={`text-[11px] font-bold ${isSelected ? 'text-accent' : 'text-text-primary'}`}>
                    {item.title}
                  </span>
                  <span className="text-[10px] text-text-secondary truncate w-full leading-normal">
                    {item.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : activeView === 'notes' ? (
        <NotesSidebar currentServer={currentServer} onOpenFile={onOpenFile} proxy={proxy} />
      ) : (
        <>
          <div className="flex items-center justify-between px-4 py-3 shrink-0">
            <span className="text-xs font-semibold text-text-secondary">
              {activeView === 'servers' && 'Servers'}
              {activeView === 'files' && 'Files'}
              {activeView === 'docker' && 'Docker'}
              {activeView === 'deploy' && 'Deploy'}
              {activeView === 'database' && 'Database'}
              {activeView === 'firewall' && 'Security & Firewall'}
            </span>
          </div>
          {showFileBrowser && (
            <div className="flex items-center gap-2 px-3 py-1 mb-1 min-w-0">
              <Tooltip content="Reload file tree" position="bottom">
                <button
                  type="button"
                  onClick={() => onLoadDir('.', true)}
                  disabled={rootLoading}
                  className="flex items-center justify-center p-1 rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-accent disabled:opacity-50 transition-colors"
                  aria-label="Reload file tree"
                >
                  <RefreshCw size={12} className={rootLoading ? 'animate-spin' : ''} />
                </button>
              </Tooltip>
              <span className="text-[11px] text-text-muted font-mono truncate flex-1 min-w-0" title={pathDisplay}>{pathDisplay}</span>
            </div>
          )}
          {canCreate && (
            <div className="flex items-center gap-0.5 px-3 py-1 mb-2">
              {onCreateFile && (
                <Tooltip content="New File" position="top">
                  <button
                    type="button"
                    onClick={() => startCreate(currentPath || '.', 'file')}
                    disabled={creating}
                    aria-label="New file"
                    className="p-1.5 rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-accent disabled:opacity-50 transition-colors"
                  >
                    <FilePlus size={14} />
                  </button>
                </Tooltip>
              )}
              {onCreateFolder && (
                <Tooltip content="New Folder" position="top">
                  <button
                    type="button"
                    onClick={() => startCreate(currentPath || '.', 'folder')}
                    disabled={creating}
                    aria-label="New folder"
                    className="p-1.5 rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-accent disabled:opacity-50 transition-colors"
                  >
                    <FolderPlus size={14} />
                  </button>
                </Tooltip>
              )}
              {onCollapseAll && (
                <Tooltip content="Collapse all" position="top">
                  <button
                    type="button"
                    onClick={onCollapseAll}
                    aria-label="Collapse all"
                    className="p-1.5 rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-accent transition-colors"
                  >
                    <ChevronsUp size={14} />
                  </button>
                </Tooltip>
              )}
              {onUploadLocalFile && (
                <Tooltip content="Upload local file" position="top">
                  <button
                    type="button"
                    onClick={() => void onUploadLocalFile()}
                    disabled={creating || uploadBusy}
                    aria-label="Upload local file"
                    className="p-1.5 rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-accent disabled:opacity-50 transition-colors"
                  >
                    {uploadBusy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  </button>
                </Tooltip>
              )}
              <Tooltip content={showDotfiles ? "Hide Hidden Files" : "Show Hidden Files"} position="top">
                <button
                  type="button"
                  onClick={() => setShowDotfiles(prev => !prev)}
                  aria-label={showDotfiles ? "Hide hidden files" : "Show hidden files"}
                  aria-pressed={showDotfiles}
                  className={`p-1.5 rounded-md transition-colors ${showDotfiles ? 'text-accent bg-bg-tertiary/60' : 'text-text-secondary hover:bg-bg-tertiary hover:text-accent'}`}
                >
                  {showDotfiles ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
              </Tooltip>
            </div>
          )}
          {connectionError && (
            <div className="mx-3 mt-1 mb-3 px-3 py-2 rounded-lg bg-error/8 border border-error/20 text-error text-[11px] leading-relaxed">
              <p className="font-semibold">Connection problem</p>
              <p className="truncate mt-0.5" title={connectionError}>{connectionError}</p>
              <button type="button" onClick={onDismissError} className="mt-1.5 font-semibold underline text-error hover:text-error/80 cursor-pointer">Dismiss</button>
            </div>
          )}
          <div id="database-sidebar-panel" className="flex-1 flex flex-col overflow-y-auto py-1 min-h-0">
            {activeView === 'firewall' && currentServer && (
              <div className="px-3 py-3 flex flex-col gap-4 select-none">
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-text-secondary">Quick Reference</span>
                  {[
                    { port: '22', label: 'SSH' },
                    { port: '80', label: 'HTTP' },
                    { port: '443', label: 'HTTPS' },
                    { port: '3306', label: 'MySQL' },
                    { port: '5432', label: 'PostgreSQL' },
                    { port: '6379', label: 'Redis' },
                    { port: '27017', label: 'MongoDB' },
                    { port: '8080', label: 'Alt HTTP' },
                  ].map(({ port, label }) => (
                    <div key={port} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-bg-primary/30 border border-border/15">
                      <span className="text-[10px] font-mono text-text-primary font-bold">{port}</span>
                      <span className="text-[10px] text-text-muted">{label}</span>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-text-secondary">UFW Commands</span>
                  {[
                    'sudo ufw status verbose',
                    'sudo ufw enable',
                    'sudo ufw disable',
                    'sudo ufw allow 80/tcp',
                    'sudo ufw deny 3306',
                    'sudo ufw delete 2',
                    'nmap -p 22 192.168.1.0/24',
                    'nmap -p 80 --open -T4 10.0.0.0/24',
                  ].map((cmd) => (
                    <div key={cmd} className="px-2.5 py-1.5 rounded-lg bg-bg-primary/30 border border-border/15 font-mono text-[9.5px] text-text-secondary break-all">{cmd}</div>
                  ))}
                </div>
              </div>
            )}
            {activeView === 'files' && !currentServer && <NoServerTree />}
            {(activeView === 'servers' || (!currentServer && (activeView === 'files' || activeView === 'docker' || activeView === 'deploy' || activeView === 'database' || activeView === 'firewall'))) && (
              <ServerList
                servers={servers}
                currentServer={currentServer}
                connectingTo={connectingTo}
                openServerIds={openServerIds}
                intro={activeView !== 'servers' && !currentServer && servers.length > 0 ? 'Connect to one' : undefined}
                onSelectServer={onSelectServer}
                onRemoveServer={onRemoveServer}
                onSetProduction={onSetProduction}
              />
            )}
            {showFileBrowser && (
              <div
                className={`relative px-3 font-mono text-xs min-h-[120px] pb-4 rounded-lg ${dropDir !== null ? 'outline outline-1 outline-dashed outline-accent/60 bg-accent/5' : ''}`}
                onDragOver={(e) => {
                  if (!onUploadDroppedFiles || !e.dataTransfer.types.includes('Files')) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                  const target = (e.target as HTMLElement).closest('[data-drop-dir]')?.getAttribute('data-drop-dir');
                  const dir = target ?? (currentPath || '.');
                  if (dir !== dropDir) setDropDir(dir);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropDir(null);
                }}
                onDrop={(e) => {
                  if (!onUploadDroppedFiles || !e.dataTransfer.files.length) return;
                  e.preventDefault();
                  const dir = dropDir ?? (currentPath || '.');
                  setDropDir(null);
                  void onUploadDroppedFiles(dir, Array.from(e.dataTransfer.files));
                }}
                onContextMenu={(e) => {
                  if ((e.target as HTMLElement).closest('[data-tree-row]')) return;
                  if ((e.target as HTMLElement).closest('button')) return;
                  if ((e.target as HTMLElement).closest('input')) return;
                  if (!canPasteFiles && !(onCreateFileAt || onCreateFolderAt)) return;
                  e.preventDefault();
                  setFileTreeMenu({
                    kind: 'background',
                    x: e.clientX,
                    y: e.clientY,
                    targetDir: currentPath || '.',
                  });
                }}
                onDoubleClick={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  if ((e.target as HTMLElement).closest('input')) return;
                  if (onCreateFile && !creatingType) startCreate(currentPath || '.', 'file');
                }}
              >
            {dropDir !== null && (
              <div className="sticky top-0 z-10 mb-1 px-2 py-1 rounded-md bg-accent text-white text-[11px] font-sans font-semibold pointer-events-none truncate">
                Drop to upload to {dropDir === '.' ? 'the project folder' : dropDir}
              </div>
            )}
            {filesError ? (
              <p className="text-error p-2 text-xs">{filesError}</p>
            ) : (
              <>
                {!(treeListings['.']?.trim()) && !rootLoading && !creatingType && (
                  <div className="py-4 px-2 text-text-muted text-xs text-center">
                    Empty folder. Use New File / New Folder in the toolbar, or refresh.
                  </div>
                )}
                {renderTree('.', 0)}
              </>
            )}
          </div>
        )}
        {activeView === 'docker' && !currentServer && (
          <div className="px-3 pt-2">
            <div className="rounded-xl border border-border/30 bg-bg-primary/60 p-3 text-xs text-text-secondary">
              <div className="flex items-center gap-2 mb-2 text-sm text-text-primary font-medium">
                <Box size={16} className="shrink-0 text-accent" />
                Docker
              </div>
              Start, stop and restart containers, open a shell in one, and read logs. Pick a server above to begin.
            </div>
          </div>
        )}
        {activeView === 'docker' && currentServer && (() => {
          // A project connection sees only the containers compose started from its folder.
          const projectDir = currentServer.projectLock ? (currentServer.projectPath ?? '').replace(/\/+$/, '') : '';
          const containers = projectDir
            ? dockerContainers.filter((c) =>
                (c.Labels ?? '').split(',').some((l) => l.trim() === `com.docker.compose.project.working_dir=${projectDir}`))
            : dockerContainers;
          return (
          <div className="px-3 pt-1 pb-4">
            {currentServer.projectLock && (
              <div className="mx-1 mb-3 rounded-lg border border-border/25 bg-bg-secondary/30 px-3 py-2">
                <p className="text-xs font-semibold text-text-primary truncate">{currentServer.projectLock.projectName}</p>
                <p className="mt-0.5 font-mono text-[10px] text-text-secondary break-all" title={projectDir}>{projectDir}</p>
              </div>
            )}
            <div className="flex items-center justify-between px-1 pb-2">
              <span className="text-xs font-semibold text-text-secondary">{projectDir ? 'Project containers' : `Containers on ${currentServer.name}`}</span>
              <span className="text-[11px] text-text-muted">{containers.length}</span>
            </div>
            {containers.length === 0 ? (
              <p className="px-1 py-3 text-xs text-text-muted">No containers found.</p>
            ) : (
              <ul className="space-y-0.5">
                {containers.map((c, i) => {
                  const status = (c.Status || c.State || '').toLowerCase();
                  const paused = status.includes('paused');
                  const running = status.startsWith('up') && !paused;
                  return (
                    <li key={c.ID || c.Names || i} className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-[13px] text-text-primary" title={`${c.Names || c.ID}: ${c.Status || c.State || ''}`}>
                      <span className={`w-2 h-2 rounded-full shrink-0 ${running ? 'bg-success' : paused ? 'bg-warning' : 'bg-text-muted/60'}`} />
                      <span className="truncate">{c.Names || c.ID || 'unnamed'}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          );
        })()}
        {activeView === 'deploy' && currentServer && (
          <DeploySidebar
            currentServer={currentServer}
            proxy={proxy}
            projectPaths={deployProjectPaths}
            selectedProjectPath={deploySelectedProjectPath}
            onSelectProject={(path) => onDeploySelectProject?.(path)}
            contextText={deployContextText}
            onContextTextChange={(text) => onDeployContextTextChange?.(text)}
            loadingContext={deployContextLoading}
            contextError={deployContextError}
          />
        )}
        {activeView === 'database' && !currentServer && (
          <div className="px-3 pt-2">
            <div className="rounded-lg border border-border bg-bg-primary p-3 text-sm">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-semibold text-text-secondary">Related topics</span>
                  <button
                    type="button"
                    onClick={() => onSelectGuideId?.('database')}
                    className="text-xs text-accent hover:underline text-left cursor-pointer"
                  >
                    Database Manager Guide ↗
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
      {fileTreeMenu && showFileBrowser && (
        createPortal(<div
          className="fixed z-50 min-w-[190px] rounded-xl border border-border/40 bg-bg-tertiary/95 py-1.5 px-1 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-1 duration-100 font-sans"
          style={{ left: Math.min(fileTreeMenu.x, window.innerWidth - 210), top: Math.min(fileTreeMenu.y, window.innerHeight - 330) }}
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.preventDefault()}
        >
          {fileTreeMenu.kind === 'background' && fileTreeMenu.targetDir != null && (
            <>
              {onCreateFileAt && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                  onClick={() => {
                    startCreate(fileTreeMenu.targetDir!, 'file');
                    setFileTreeMenu(null);
                  }}
                >
                  <FilePlus size={13} className="shrink-0" />
                  New File
                </button>
              )}
              {onCreateFolderAt && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                  onClick={() => {
                    startCreate(fileTreeMenu.targetDir!, 'folder');
                    setFileTreeMenu(null);
                  }}
                >
                  <FolderPlus size={13} className="shrink-0" />
                  New Folder
                </button>
              )}
              {canPasteFiles && (onCreateFileAt || onCreateFolderAt) && (
                <div className="h-[1px] bg-border/40 my-1 mx-1" />
              )}
              {canPasteFiles && (
                <button
                  type="button"
                  disabled={!!contextMenuAction}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                  onClick={async () => {
                    setContextMenuAction('paste');
                    onFileTreeActionMessage?.(null);
                    try {
                      const res = await onFileTreePasteInto!(fileTreeMenu.targetDir!);
                      if (!res.ok && res.error && res.error !== 'Cancelled') {
                        onFileTreeActionMessage?.(res.error);
                      }
                    } finally {
                      setContextMenuAction(null);
                      setFileTreeMenu(null);
                    }
                  }}
                >
                  <ClipboardPaste size={13} className="shrink-0 animate-pulse" />
                  {contextMenuAction === 'paste' ? 'Pasting…' : 'Paste here'}
                </button>
              )}
            </>
          )}
          {fileTreeMenu.kind === 'entry' && fileTreeMenu.path != null && (
            <>
              {fileTreeMenu.isDir && (onCreateFileAt || onCreateFolderAt) && (
                <>
                  {onCreateFileAt && (
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                      onClick={() => {
                        startCreate(fileTreeMenu.path!, 'file');
                        setFileTreeMenu(null);
                      }}
                    >
                      <FilePlus size={13} className="shrink-0" />
                      New File
                    </button>
                  )}
                  {onCreateFolderAt && (
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                      onClick={() => {
                        startCreate(fileTreeMenu.path!, 'folder');
                        setFileTreeMenu(null);
                      }}
                    >
                      <FolderPlus size={13} className="shrink-0" />
                      New Folder
                    </button>
                  )}
                  <div className="h-[1px] bg-border/40 my-1 mx-1" />
                </>
              )}
              {!fileTreeMenu.isDir && onCreateFileAt && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                  onClick={() => {
                    const p = fileTreeMenu.path!;
                    const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.';
                    startCreate(parent, 'file');
                    setFileTreeMenu(null);
                  }}
                >
                  <FilePlus size={13} className="shrink-0" />
                  New File here
                </button>
              )}
              {!fileTreeMenu.isDir && onOpenFile && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                  onClick={() => {
                    onOpenFile(fileTreeMenu.path!);
                    setFileTreeMenu(null);
                  }}
                >
                  <FileCode size={13} className="shrink-0" />
                  Open
                </button>
              )}
              {!fileTreeMenu.isDir && onDownloadRemoteFile && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                  onClick={async () => {
                    const p = fileTreeMenu.path!;
                    setFileTreeMenu(null);
                    onFileTreeActionMessage?.(null);
                    try {
                      const res = await onDownloadRemoteFile(p);
                      if (!res.ok && res.error) onFileTreeActionMessage?.(res.error);
                    } catch (e) {
                      onFileTreeActionMessage?.(e instanceof Error ? e.message : 'Download failed');
                    }
                  }}
                >
                  <Download size={13} className="shrink-0" />
                  Download
                </button>
              )}
              {onFileTreeRenamePath && (
                <button
                  type="button"
                  disabled={!!contextMenuAction}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                  onClick={async () => {
                    setContextMenuAction('rename');
                    onFileTreeActionMessage?.(null);
                    try {
                      const res = await onFileTreeRenamePath(fileTreeMenu.path!);
                      if (!res.ok && res.error) onFileTreeActionMessage?.(res.error);
                    } finally {
                      setContextMenuAction(null);
                      setFileTreeMenu(null);
                    }
                  }}
                >
                  <Pencil size={13} className="shrink-0" />
                  {contextMenuAction === 'rename' ? 'Renaming…' : 'Rename'}
                </button>
              )}
              {onFileTreeCutPaths && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                  onClick={() => {
                    onFileTreeCutPaths([fileTreeMenu.path!]);
                    setFileTreeMenu(null);
                  }}
                >
                  <Scissors size={13} className="shrink-0" />
                  Cut
                </button>
              )}
              {onFileTreeCopyPaths && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                  onClick={() => {
                    onFileTreeCopyPaths([fileTreeMenu.path!]);
                    setFileTreeMenu(null);
                  }}
                >
                  <Copy size={13} className="shrink-0" />
                  Copy
                </button>
              )}
              {canPasteFiles && onFileTreePasteInto && (
                <button
                  type="button"
                  disabled={!!contextMenuAction}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                  onClick={async () => {
                    const p = fileTreeMenu.path!;
                    const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.';
                    const targetDir = fileTreeMenu.isDir ? p : parent;
                    setContextMenuAction('paste');
                    onFileTreeActionMessage?.(null);
                    try {
                      const res = await onFileTreePasteInto(targetDir);
                      if (!res.ok && res.error && res.error !== 'Cancelled') {
                        onFileTreeActionMessage?.(res.error);
                      }
                    } finally {
                      setContextMenuAction(null);
                      setFileTreeMenu(null);
                    }
                  }}
                >
                  <ClipboardPaste size={13} className="shrink-0" />
                  {contextMenuAction === 'paste' ? 'Pasting…' : 'Paste into'}
                </button>
              )}
              {onFileTreeDuplicatePath && (
                <button
                  type="button"
                  disabled={!!contextMenuAction}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                  onClick={async () => {
                    setContextMenuAction('dup');
                    onFileTreeActionMessage?.(null);
                    try {
                      const res = await onFileTreeDuplicatePath(fileTreeMenu.path!, Boolean(fileTreeMenu.isDir));
                      if (!res.ok && res.error) onFileTreeActionMessage?.(res.error);
                    } finally {
                      setContextMenuAction(null);
                      setFileTreeMenu(null);
                    }
                  }}
                >
                  <CopyPlus size={13} className="shrink-0" />
                  {contextMenuAction === 'dup' ? 'Duplicating…' : 'Duplicate'}
                </button>
              )}
              {onDeleteEntry && (
                <Button variant="softDestructive" className="w-full"
                  disabled={!!contextMenuAction}
                  onClick={async () => {
                    const p = fileTreeMenu.path!;
                    const label = p.split('/').pop() || p;
                    if (!await confirmDialog(`Delete "${label}"?\n\nThis cannot be undone.`, { confirmLabel: 'Delete' })) {
                      setFileTreeMenu(null);
                      return;
                    }
                    setContextMenuAction('del');
                    onFileTreeActionMessage?.(null);
                    try {
                      const res = await onDeleteEntry(p);
                      if (!res.ok && res.error) onFileTreeActionMessage?.(res.error);
                    } finally {
                      setContextMenuAction(null);
                      setFileTreeMenu(null);
                    }
                  }}
                >
                  <Trash2 size={13} className="shrink-0" />
                  {contextMenuAction === 'del' ? 'Deleting…' : 'Delete'}
                </Button>
              )}
              {(() => {
                const path = fileTreeMenu.path!;
                const name = path.split('/').pop() || path;
                const isCompose =
                  !fileTreeMenu.isDir &&
                  (name.toLowerCase() === 'docker-compose.yml' || name.toLowerCase() === 'docker-compose.yaml');
                const hasExtras =
                  (isCompose && onAddToLogs) ||
                  (fileTreeMenu.isDir && (onMakeGitRepo || onAddAsProject));
                if (!hasExtras) return null;
                return <div className="h-[1px] bg-border/40 my-1 mx-1" />;
              })()}
              {!fileTreeMenu.isDir && onAddToLogs && (() => {
                const path = fileTreeMenu.path!;
                const name = path.split('/').pop() || path;
                const lower = name.toLowerCase();
                if (lower !== 'docker-compose.yml' && lower !== 'docker-compose.yaml') return null;
                return (
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg transition-colors cursor-pointer"
                    onClick={() => {
                      onAddToLogs(path);
                      setFileTreeMenu(null);
                    }}
                  >
                    <FileText size={13} className="shrink-0" />
                    Add to Logs
                  </button>
                );
              })()}
              {fileTreeMenu.isDir && onMakeGitRepo && (
                <button
                  type="button"
                  disabled={!!contextMenuAction}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                  onClick={async () => {
                    setContextMenuAction('git');
                    try {
                      await onMakeGitRepo(fileTreeMenu.path!);
                    } finally {
                      setContextMenuAction(null);
                      setFileTreeMenu(null);
                    }
                  }}
                >
                  <GitBranch size={13} className="shrink-0" />
                  {contextMenuAction === 'git' ? 'Initializing…' : 'Make git repo'}
                </button>
              )}
              {fileTreeMenu.isDir && onAddAsProject && (
                <button
                  type="button"
                  disabled={!!contextMenuAction}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-text-primary hover:bg-accent/10 hover:text-accent rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                  onClick={async () => {
                    setContextMenuAction('project');
                    try {
                      await onAddAsProject(fileTreeMenu.path!);
                    } finally {
                      setContextMenuAction(null);
                      setFileTreeMenu(null);
                    }
                  }}
                >
                  <FolderGit2 size={13} className="shrink-0" />
                  {contextMenuAction === 'project' ? 'Adding…' : 'Add as project'}
                </button>
              )}
            </>
          )}
        </div>, document.body)
      )}
        </>
      )}
    </div>
  );
}
