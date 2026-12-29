import { useState, useRef, useEffect } from 'react';
import {
  Folder,
  FileCode,
  Loader2,
  FilePlus,
  FolderPlus,
  ChevronsUp,
  Trash2,
  X,
  Pencil,
  Scissors,
  Copy,
  ClipboardPaste,
  CopyPlus,
} from 'lucide-react';
import type { ServerConnection, FileTreeClipboard } from '../types';
import { buildFileNodes } from '../utils/fileNodes';
import { FileTree } from './ui/file-tree';
import { Tooltip } from './Tooltip';
import { createPortal } from 'react-dom';
import { confirmDialog } from '../utils/confirm';
import { BranchLabel } from '../contexts/GitBranchContext';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

interface RepoFileTreeMenuState {
  kind: 'entry' | 'background';
  x: number;
  y: number;
  path?: string;
  isDir?: boolean;
  targetDir?: string;
}

interface RepoSidebarProps {
  repos: string[];
  selectedRepoPath: string | null;
  currentServer?: ServerConnection | null;
  onSelectRepo: (path: string | null) => void;
  repoTreeListings: Record<string, string>;
  repoOpenFolders: Record<string, Set<string>>;
  repoLoadingPaths: Set<string>;
  repoCurrentPath?: string;
  /** Full server-relative path used as paste target for empty project tree area */
  repoBrowseDirForPaste?: string;
  onToggleRepoFolder: (repoPath: string, pathKey: string) => void;
  loadRepoDir: (repoPath: string, relativePath: string, forceRefresh?: boolean) => void;
  onOpenFile?: (filePath: string) => void;
  onCreateFile?: (repoPath: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  onCreateFolder?: (repoPath: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  /** Create a file inside a specific server-relative folder (from the right-click menu). */
  onCreateFileAt?: (dirPath: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  /** Create a folder inside a specific server-relative folder (from the right-click menu). */
  onCreateFolderAt?: (dirPath: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteEntry?: (fullPath: string) => Promise<{ ok: boolean; error?: string }>;
  onCollapseRepo?: (repoPath: string) => void;
  onRemoveRepo?: (path: string) => void;
  basePath?: string;
  fileTreeClipboard?: FileTreeClipboard | null;
  onFileTreeCopyPaths?: (paths: string[]) => void;
  onFileTreeCutPaths?: (paths: string[]) => void;
  onFileTreePasteInto?: (targetDir: string) => Promise<{ ok: boolean; error?: string }>;
  onFileTreeRenamePath?: (path: string) => Promise<{ ok: boolean; error?: string }>;
  onFileTreeDuplicatePath?: (path: string, isDir: boolean) => Promise<{ ok: boolean; error?: string }>;
  onFileTreeActionMessage?: (message: string | null) => void;
}

export function RepoSidebar({
  repos,
  selectedRepoPath,
  currentServer = null,
  onSelectRepo,
  repoTreeListings,
  repoOpenFolders,
  repoLoadingPaths,
  repoCurrentPath: _repoCurrentPath = '.',
  repoBrowseDirForPaste = '.',
  onToggleRepoFolder,
  loadRepoDir: _loadRepoDir,
  onOpenFile,
  onCreateFile,
  onCreateFolder,
  onCreateFileAt,
  onCreateFolderAt,
  onDeleteEntry,
  onCollapseRepo,
  onRemoveRepo,
  basePath: _basePath = '.',
  fileTreeClipboard = null,
  onFileTreeCopyPaths,
  onFileTreeCutPaths,
  onFileTreePasteInto,
  onFileTreeRenamePath,
  onFileTreeDuplicatePath,
  onFileTreeActionMessage,
}: RepoSidebarProps) {
  const [creatingType, setCreatingType] = useState<'file' | 'folder' | null>(null);
  const [creatingName, setCreatingName] = useState('');
  const [creatingTargetDir, setCreatingTargetDir] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [fileTreeMenu, setFileTreeMenu] = useState<RepoFileTreeMenuState | null>(null);
  const [contextMenuAction, setContextMenuAction] = useState<string | null>(null);
  const createInputRef = useRef<HTMLInputElement>(null);

  const canPasteFiles =
    Boolean(
      fileTreeClipboard &&
      currentServer &&
      fileTreeClipboard.paths.length > 0 &&
      fileTreeClipboard.serverId === currentServer.id
    ) && Boolean(onFileTreePasteInto);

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
    const targetDir = creatingTargetDir;
    if (!name || !selectedRepoPath) {
      setCreatingType(null);
      setCreatingTargetDir(null);
      return;
    }
    if (name.includes('/')) {
      setCreateError('Name cannot contain /');
      return;
    }
    const type = creatingType;
    setCreating(true);
    try {
      let res: { ok: boolean; error?: string } | undefined;
      if (type === 'file') {
        if (targetDir != null && onCreateFileAt) {
          res = await onCreateFileAt(targetDir, name);
        } else if (onCreateFile) {
          res = await onCreateFile(selectedRepoPath, name);
        }
      } else if (type === 'folder') {
        if (targetDir != null && onCreateFolderAt) {
          res = await onCreateFolderAt(targetDir, name);
        } else if (onCreateFolder) {
          res = await onCreateFolder(selectedRepoPath, name);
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
    if (!selectedRepoPath) return;
    const key = (dirPath || '.').trim() || '.';
    setCreatingTargetDir(key);
    setCreatingType(type);
    const relative =
      key === selectedRepoPath ? '.' :
      selectedRepoPath !== '.' && key.startsWith(`${selectedRepoPath}/`)
        ? key.slice(selectedRepoPath.length + 1)
        : key;
    if (relative !== '.' && !(repoOpenFolders[selectedRepoPath]?.has(relative)) && onToggleRepoFolder) {
      onToggleRepoFolder(selectedRepoPath, relative);
    }
  };

  const repoListingKey = (repoPath: string, relativePath: string) => `${repoPath}:${relativePath}`;
  const canCreate = selectedRepoPath && (onCreateFile || onCreateFolder || onCreateFileAt || onCreateFolderAt);

  const repoOpen = repoOpenFolders[selectedRepoPath ?? ''] ?? new Set(['.']);
  const toFullPath = (path: string) => (!selectedRepoPath || selectedRepoPath === '.' ? path : path === '.' ? selectedRepoPath : `${selectedRepoPath}/${path}`);

  /** Loading row and the inline "new file/folder" input shown under a folder. */
  const renderUnder = (path: string, depth: number) => {
    const key = path || '.';
    const indent = (depth + 1) * 14 + 6;
    const creating = creatingTargetDir === toFullPath(key) && creatingType;
    const loading = !!selectedRepoPath && repoLoadingPaths.has(repoListingKey(selectedRepoPath, key)) && !repoTreeListings[repoListingKey(selectedRepoPath, key)] && (key === '.' || repoOpen.has(key));
    if (!creating && !loading) return null;
    return (
      <li role="none">
        {creating && (
          <div className="flex items-center gap-1.5 py-1 pe-2" style={{ paddingInlineStart: indent + 20 }}>
            {creatingType === 'folder' ? (
              <Folder size={16} className="shrink-0 text-primary" />
            ) : (
              <FileCode size={16} className="shrink-0 text-muted-foreground" />
            )}
            <Input
              ref={createInputRef}
              type="text"
              value={creatingName}
              onChange={(e) => setCreatingName(e.target.value)}
              onKeyDown={handleCreateKeyDown}
              placeholder={creatingType === 'folder' ? 'Folder name' : 'File name'}
              className="flex-1 min-w-0"
              aria-label={creatingType === 'folder' ? 'Folder name' : 'File name'}
            />
          </div>
        )}
        {creating && createError && (
          <p className="text-error text-xs" style={{ paddingInlineStart: indent + 42 }}>{createError}</p>
        )}
        {loading && (
          <div className="flex items-center gap-1.5 py-1 text-xs text-muted-foreground" style={{ paddingInlineStart: indent }}>
            <Loader2 size={14} className="animate-spin shrink-0" /> Loading…
          </div>
        )}
      </li>
    );
  };

  const renderDelete = (path: string, isDir: boolean) => {
    if (!onDeleteEntry) return null;
    const kind = isDir ? 'folder' : 'file';
    const name = path.split('/').pop() || path;
    return (
      <button
        type="button"
        onClick={async () => {
          if (await confirmDialog(`Delete ${kind} "${name}"?\n\nThis cannot be undone.`, { confirmLabel: 'Delete' })) onDeleteEntry(toFullPath(path));
        }}
        className="p-0.5 rounded text-text-secondary hover:bg-error/20 hover:text-error cursor-pointer"
        title={`Delete ${kind} "${name}"`}
        aria-label={`Delete ${kind} ${name}`}
      >
        <Trash2 size={14} />
      </button>
    );
  };

  if (repos.length === 0) {
    return (
      <div className="w-full h-full bg-bg-secondary/30 border-r border-border/20 flex flex-col min-w-0">
        <div className="flex items-center justify-between px-4 py-3 shrink-0">
          <span className="text-[12px] font-bold uppercase tracking-widest text-text-muted">Projects</span>
        </div>
        <div className="flex-1 overflow-y-auto py-8 px-4 text-text-muted text-xs text-center leading-relaxed">
          Right-click a folder in the remote file explorer and select &quot;Add as project&quot; to begin tracking directories here.
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full bg-bg-secondary/30 border-r border-border/20 flex flex-col min-w-0 select-none">
      <div className="flex items-center justify-between px-4 py-3 shrink-0">
        <span className="text-[12px] font-bold uppercase tracking-widest text-text-muted">Projects</span>
      </div>
      <div className="shrink-0 flex overflow-x-auto bg-bg-secondary/40 border-b border-border/20 p-1.5 gap-1.5">
        {repos.map((path) => {
          const label = path.split('/').pop() || path;
          const isSelected = selectedRepoPath === path;
          return (
            <div
              key={path}
              className={`shrink-0 flex items-center rounded-lg max-w-[160px] group transition-all duration-200 border ${
                isSelected
                  ? 'bg-bg-tertiary/80 border-border/40 text-accent font-semibold shadow-sm'
                  : 'bg-transparent border-transparent text-text-secondary hover:bg-bg-tertiary/20 hover:text-text-primary'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectRepo(isSelected ? null : path)}
                className="flex-1 min-w-0 px-2.5 py-1 text-xs transition-colors truncate text-left focus:outline-none"
                title={path}
              >
                {label}
              </button>
              {onRemoveRepo && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onRemoveRepo(path); }}
                  className="p-1 mr-1 rounded-md text-text-muted hover:bg-error/15 hover:text-error opacity-0 group-hover:opacity-100 transition-all shrink-0 cursor-pointer"
                  title="Remove project"
                  aria-label="Remove project"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {selectedRepoPath && <BranchLabel dir={selectedRepoPath} className="shrink-0 px-3 pt-1.5" />}
      {canCreate && (
        <div className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 border-b border-border/10">
          {onCreateFile && (
            <Tooltip content="New File" position="top">
              <button
                type="button"
                onClick={() => startCreate(selectedRepoPath === '.' ? '.' : selectedRepoPath!, 'file')}
                disabled={creating}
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
                onClick={() => startCreate(selectedRepoPath === '.' ? '.' : selectedRepoPath!, 'folder')}
                disabled={creating}
                className="p-1.5 rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-accent disabled:opacity-50 transition-colors"
              >
                <FolderPlus size={14} />
              </button>
            </Tooltip>
          )}
          {onCollapseRepo && selectedRepoPath && (
            <Tooltip content="Collapse all" position="top">
              <button
                type="button"
                onClick={() => onCollapseRepo(selectedRepoPath)}
                className="p-1.5 rounded-md text-text-secondary hover:bg-bg-tertiary hover:text-accent transition-colors"
              >
                <ChevronsUp size={14} />
              </button>
            </Tooltip>
          )}
        </div>
      )}
      <div className="flex-1 overflow-y-auto py-2 px-3 font-mono text-xs min-h-0">
        {selectedRepoPath ? (
          <div
            className="min-h-[120px]"
            onContextMenu={(e) => {
              if ((e.target as HTMLElement).closest('[data-repo-tree-row]')) return;
              if ((e.target as HTMLElement).closest('button')) return;
              if ((e.target as HTMLElement).closest('input')) return;
              if (!canPasteFiles && !(onCreateFileAt || onCreateFolderAt)) return;
              e.preventDefault();
              setFileTreeMenu({
                kind: 'background',
                x: e.clientX,
                y: e.clientY,
                targetDir: repoBrowseDirForPaste || selectedRepoPath,
              });
            }}
          >
            <FileTree
              key={selectedRepoPath}
              nodes={buildFileNodes((p) => repoTreeListings[repoListingKey(selectedRepoPath, p)], repoOpen)}
              open={repoOpen}
              onToggle={(p) => onToggleRepoFolder(selectedRepoPath, p)}
              onSelect={(p) => onOpenFile?.(toFullPath(p))}
              rowProps={(path, isDir) => ({
                'data-repo-tree-row': true,
                onContextMenu: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setFileTreeMenu({ kind: 'entry', x: e.clientX, y: e.clientY, path: toFullPath(path), isDir });
                },
              })}
              renderActions={onDeleteEntry && renderDelete}
              renderUnder={renderUnder}
            />
          </div>
        ) : (
          <div className="py-8 px-2 text-text-muted text-xs text-center italic">Select a project tab above to browse folders.</div>
        )}
      </div>
      {fileTreeMenu && selectedRepoPath && (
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
            </>
          )}
        </div>, document.body)
      )}
    </div>
  );
}
