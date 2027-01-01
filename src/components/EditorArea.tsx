import { useState, useEffect, useCallback, useRef } from 'react';
import Editor from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { FileCode, Save, Loader2, X, Download, MoreHorizontal, ChevronRight, Plus, FolderOpen, Shield, Check, Copy } from 'lucide-react';
import { motion } from 'motion/react';
import type { ServerConnection } from '../types';
import { useThemeKey } from '../hooks/useAppTheme';
import { languageFromPath, registerServerLanguages, defineSeropTheme, SEROP_EDITOR_THEME } from '../utils/monacoSetup';
import { EditorStatusBar } from './EditorStatusBar';
import { FilePreview } from './FilePreview';
import { resolveRemotePath } from '../utils/remotePath';
import { showMenu } from '../workbench/Menu';
import { CommandList } from '../workbench/CommandList';
import { shortcutLabel } from '../workbench/commands';
import { fileIcon } from '../explorer/fileIcon';
import { updateEditorPrefs, useEditorPrefs } from '../workbench/prefs';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from './ui/dialog';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

// Cursor and scroll position per open file, kept across tab switches and remounts of the editor.
const editorViewStates = new Map<string, Monaco.editor.ICodeEditorViewState | null>();

const parentFolder = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) || '/' : '.');

/** The open file's folders; clicking one reveals it in the file tree. Copies the full path on the server. */
function FileBreadcrumb({ filePath, basePath }: { filePath: string; basePath: string }) {
  const [copied, setCopied] = useState(false);
  const relative = !filePath.startsWith('/') && !filePath.startsWith('~');
  const parts = filePath.split('/').filter(Boolean);
  const fullPath = relative ? resolveRemotePath(basePath, filePath) : filePath;
  const copy = () => {
    void navigator.clipboard.writeText(fullPath).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <nav aria-label="File path" className="flex h-6 shrink-0 items-center gap-1 px-2.5 text-[12px] text-text-muted min-w-0 select-none">
      <div className="flex items-center gap-0.5 min-w-0 overflow-hidden">
        {relative && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('serop-reveal-folder', { detail: { path: '.' } }))}
            className="shrink-0 px-1 rounded hover:text-text-primary hover:bg-bg-tertiary/60 cursor-pointer"
            title={basePath === '.' ? 'Project folder' : basePath}
          >
            {basePath === '.' ? 'project' : basePath.split('/').filter(Boolean).pop() || basePath}
          </button>
        )}
        {parts.map((part, i) => {
          const last = i === parts.length - 1;
          const dir = (relative ? '' : '/') + parts.slice(0, i + 1).join('/');
          return (
            <span key={dir} className="flex items-center gap-0.5 min-w-0">
              {(relative || i > 0) && <ChevronRight size={11} className="shrink-0 opacity-60" />}
              {last ? (
                <span className={`truncate ${last ? 'text-text-secondary font-medium' : ''}`}>{part}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('serop-reveal-folder', { detail: { path: dir, folder: true } }))}
                  className="truncate px-1 rounded hover:text-text-primary hover:bg-bg-tertiary/60 cursor-pointer"
                  title={`Show ${dir} in the file tree`}
                >
                  {part}
                </button>
              )}
            </span>
          );
        })}
      </div>
      <button
        type="button"
        onClick={copy}
        className="ml-auto shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded hover:text-text-primary hover:bg-bg-tertiary/60 cursor-pointer"
        title={`Copy ${fullPath}`}
        aria-label="Copy full path"
      >
        {copied ? <Check size={11} className="text-success" /> : <Copy size={11} />}
        {copied ? 'Copied' : 'Copy path'}
      </button>
    </nav>
  );
}

interface EditorAreaProps {
  currentServer: ServerConnection | null;
  openTabs?: string[];
  activeTabPath?: string | null;
  contentByPath?: Record<string, string>;
  /** Open files that are binary (content is base64): previewed, not edited. */
  binaryByPath?: Record<string, boolean>;
  savedContentByPath?: Record<string, string>;
  onContentChange?: (path: string, content: string) => void;
  loadingPath?: string | null;
  fileLoadError?: string | null;
  /** Set when the file could not be read for lack of permission. */
  onOpenAsRoot?: () => void;
  currentPath?: string;
  basePath?: string;
  onSaveFile?: (filePath: string, content: string, opts?: { useSudo?: boolean }) => Promise<{ ok: boolean; error?: string }>;
  onCloseTab?: (path: string) => void;
  onSelectTab?: (path: string) => void;
  onOpenFileByPath?: (filePath: string, opts?: { useSudo?: boolean }) => void;
  onCreateFileByPath?: (filePath: string, opts?: { useSudo?: boolean }) => Promise<{ ok: boolean; error?: string }>;
  activeTabUsesSudo?: boolean;
  /** Save remote file to disk via native dialog (Electron). */
  onDownloadRemoteFile?: (remoteFilePath: string) => Promise<{ ok: boolean; canceled?: boolean; error?: string; savedTo?: string }>;
}

function basename(path: string): string {
  if (path === 'notes://general') return 'General Notes';
  if (path === 'notes://server') return 'Server Notes';
  const i = path.lastIndexOf('/');
  return i >= 0 ? path.slice(i + 1) : path;
}

/** Commands for the open file, sent by menus, shortcuts and the inspector. */
export type EditorAction = 'save' | 'save-sudo' | 'download' | 'open-path' | 'new-file' | 'undo' | 'redo' | 'selectAll';
const EDITOR_ACTION_EVENT = 'serop-editor-action';
export const sendEditorAction = (action: EditorAction) => window.dispatchEvent(new CustomEvent(EDITOR_ACTION_EVENT, { detail: action }));

let pendingLine: { path: string; line: number } | null = null;
/** Shows a line of a file, once that file is open. */
export function goToLine(path: string, line: number) {
  pendingLine = { path, line };
  window.dispatchEvent(new Event('serop-goto-line'));
}

export function EditorArea({
  currentServer,
  openTabs = [],
  activeTabPath = null,
  contentByPath = {},
  binaryByPath = {},
  savedContentByPath = {},
  onContentChange,
  loadingPath = null,
  fileLoadError = null,
  onOpenAsRoot,
  currentPath: _currentPath,
  basePath: _basePath,
  onSaveFile,
  onCloseTab,
  onSelectTab,
  onOpenFileByPath,
  onCreateFileByPath,
  activeTabUsesSudo = false,
  onDownloadRemoteFile,
}: EditorAreaProps) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [pathDialogOpen, setPathDialogOpen] = useState(false);
  const [pathDialogMode, setPathDialogMode] = useState<'open' | 'create'>('open');
  const [pathDialogSudo, setPathDialogSudo] = useState(false);
  const [pathInput, setPathInput] = useState('');
  const themeKey = useThemeKey();
  const monacoRef = useRef<typeof Monaco | null>(null);
  const [editorInstance, setEditorInstance] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const [languageOverrides, setLanguageOverrides] = useState<Record<string, string>>({});
  const editorPrefs = useEditorPrefs();

  const activeContent = activeTabPath ? (contentByPath[activeTabPath] ?? '') : '';
  const activeSaved = activeTabPath ? (savedContentByPath[activeTabPath] ?? '') : '';
  const isDirty = activeTabPath ? activeContent !== activeSaved : false;
  const isLoading = Boolean(loadingPath && activeTabPath === loadingPath);
  const isBinary = !!(activeTabPath && binaryByPath[activeTabPath]);
  // One Monaco model per server + file, so each tab keeps its own undo history, cursor and scroll.
  const serverKey = currentServer?.id ?? 'local';
  const modelPathFor = useCallback((p: string) => `serop://${serverKey}/${encodeURIComponent(p)}`, [serverKey]);
  const modelPath = activeTabPath ? modelPathFor(activeTabPath) : '';
  const detectedLanguage = activeTabPath ? languageFromPath(activeTabPath) : 'plaintext';
  const language = (modelPath && languageOverrides[modelPath]) || detectedLanguage;

  // Follow the app theme, including custom themes.
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    defineSeropTheme(monaco);
    monaco.editor.setTheme(SEROP_EDITOR_THEME);
  }, [themeKey]);

  // Free the model (and its undo history) once a file's tab is closed.
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco) return;
    const keep = new Set(openTabs.map((p) => monaco.Uri.parse(modelPathFor(p)).toString()));
    monaco.editor.getModels().forEach((m) => {
      if (m.uri.scheme === 'serop' && !keep.has(m.uri.toString())) {
        editorViewStates.delete(m.uri.toString());
        m.dispose();
      }
    });
  }, [openTabs, modelPathFor]);

  useEffect(() => {
    setSaveError(null);
    setDownloadError(null);
    setPathDialogOpen(false);
  }, [activeTabPath]);

  /** What is in the editor right now. State can be a few keystrokes behind it. */
  const liveContent = () => {
    const monaco = monacoRef.current;
    return (monaco && modelPath ? monaco.editor.getModel(monaco.Uri.parse(modelPath))?.getValue() : undefined) ?? activeContent;
  };

  const handleSave = useCallback(() => {
    if (!activeTabPath || !onSaveFile) return;
    setSaving(true);
    setSaveError(null);
    onSaveFile(activeTabPath, liveContent())
      .then((res) => {
        if (!res.ok) setSaveError(res.error || 'Save failed');
      })
      .finally(() => setSaving(false));
  }, [activeTabPath, activeContent, onSaveFile]);

  const saveShortcutRef = useRef<() => void>(() => {});
  saveShortcutRef.current = () => { if (!saving && liveContent() !== activeSaved) handleSave(); };

  const handleDownload = useCallback(() => {
    if (!activeTabPath || !onDownloadRemoteFile) return;
    setDownloading(true);
    setDownloadError(null);
    onDownloadRemoteFile(activeTabPath)
      .then((res) => {
        if (res.canceled) return;
        if (!res.ok) setDownloadError(res.error || 'Download failed');
      })
      .finally(() => setDownloading(false));
  }, [activeTabPath, onDownloadRemoteFile]);

  const handleOpenFromPath = useCallback((useSudo: boolean) => {
    const suggested = (activeTabPath || _currentPath || _basePath || '').trim() || '.';
    setPathDialogMode('open');
    setPathDialogSudo(useSudo);
    setPathInput(suggested === '.' ? '' : suggested);
    setPathDialogOpen(true);
  }, [activeTabPath, _basePath, _currentPath]);

  const handleCreateFromPath = useCallback((useSudo: boolean) => {
    const base = ((_currentPath && _currentPath !== '.') ? _currentPath.replace(/\/+$/, '') + '/' : '');
    const suggested = `${base}new-file.txt`;
    setPathDialogMode('create');
    setPathDialogSudo(useSudo);
    setPathInput(suggested);
    setPathDialogOpen(true);
  }, [_currentPath]);

  const submitPathDialog = useCallback(() => {
    const path = pathInput.trim().replace(/^\.\/+/, '');
    if (!path || path === '.') {
      setSaveError('Please enter a valid file path');
      return;
    }
    setSaveError(null);
    setDownloadError(null);
    if (pathDialogMode === 'open') {
      onOpenFileByPath?.(path, { useSudo: pathDialogSudo });
    } else {
      onCreateFileByPath?.(path, { useSudo: pathDialogSudo }).then((res) => {
        if (!res.ok) setSaveError(res.error || 'Create file failed');
      });
    }
    setPathDialogOpen(false);
  }, [onCreateFileByPath, onOpenFileByPath, pathDialogMode, pathDialogSudo, pathInput]);

  const handleSaveAsSudo = useCallback(() => {
    if (!activeTabPath || !onSaveFile) return;
    setSaving(true);
    setSaveError(null);
    onSaveFile(activeTabPath, liveContent(), { useSudo: true })
      .then((res) => {
        if (!res.ok) setSaveError(res.error || 'Save failed');
      })
      .finally(() => setSaving(false));
  }, [activeContent, activeTabPath, onSaveFile]);

  // The editor owns its text. Feeding every keystroke back through `value` lets a late render put older text over
  // newer, which loses letters. So content that came from typing is recognised and left alone; only changes made
  // elsewhere (a reload from the server, notes edited in the sidebar) are written into the model.
  const typed = useRef(new Set<string>());
  const syncing = useRef(false);
  useEffect(() => { typed.current.clear(); }, [modelPath]);
  useEffect(() => {
    const monaco = monacoRef.current;
    const model = monaco && modelPath ? monaco.editor.getModel(monaco.Uri.parse(modelPath)) : null;
    if (!model || isLoading || isBinary) return;
    if (model.getValue() === activeContent) { typed.current.clear(); return; }
    if (typed.current.has(activeContent)) return; // our own text, a few keystrokes ago
    syncing.current = true;
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: activeContent }], () => null);
    syncing.current = false;
  }, [activeContent, modelPath, isLoading, isBinary, editorInstance]);

  useEffect(() => {
    const jump = () => {
      const target = pendingLine;
      if (!target || target.path !== activeTabPath || isLoading || !editorInstance?.getModel()?.getValueLength()) return;
      pendingLine = null;
      // After the editor has put back the file's old scroll position.
      setTimeout(() => {
        editorInstance.revealLineInCenter(target.line);
        editorInstance.setPosition({ lineNumber: target.line, column: 1 });
        editorInstance.focus();
      }, 60);
    };
    jump();
    window.addEventListener('serop-goto-line', jump);
    return () => window.removeEventListener('serop-goto-line', jump);
  }, [activeTabPath, isLoading, editorInstance, activeContent]);

  // Any code editor on screen, such as the SQL one, not only this panel's.
  const inFocusedEditor = (command: string) => (monacoRef.current?.editor.getEditors().find((e) => e.hasTextFocus()) ?? editorInstance)?.trigger('menu', command, null);
  const actionsRef = useRef<Record<EditorAction, () => void>>(null!);
  actionsRef.current = {
    save: () => saveShortcutRef.current(),
    'save-sudo': handleSaveAsSudo,
    download: handleDownload,
    'open-path': () => handleOpenFromPath(false),
    'new-file': () => handleCreateFromPath(false),
    undo: () => inFocusedEditor('undo'),
    redo: () => inFocusedEditor('redo'),
    selectAll: () => inFocusedEditor('editor.action.selectAll'),
  };
  useEffect(() => {
    const onAction = (e: Event) => actionsRef.current[(e as CustomEvent<EditorAction>).detail]?.();
    window.addEventListener(EDITOR_ACTION_EVENT, onAction);
    return () => window.removeEventListener(EDITOR_ACTION_EVENT, onAction);
  }, []);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-bg-primary">
        <div className="flex-1 flex flex-col bg-bg-primary min-h-0 relative">
          <Dialog open={pathDialogOpen} onOpenChange={setPathDialogOpen}>
            <DialogContent className="max-w-lg" aria-describedby={undefined}>
              <DialogTitle>{pathDialogMode === 'open' ? 'Open by path' : 'New file'}{pathDialogSudo && ' as root'}</DialogTitle>
              <Input
                autoFocus
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                // Only the name is selected, so typing replaces it and keeps the folder.
                onFocus={(e) => e.target.setSelectionRange(e.target.value.lastIndexOf('/') + 1, e.target.value.length)}
                onKeyDown={(e) => { if (e.key === 'Enter') submitPathDialog(); }}
                placeholder="/etc/nginx/nginx.conf or app/config.json"
                aria-label="File path"
                className="font-mono"
              />
              <DialogFooter>
                <Button variant="outline" onClick={() => setPathDialogOpen(false)}>Cancel</Button>
                <Button disabled={!pathInput.trim()} onClick={submitPathDialog}>{pathDialogMode === 'open' ? 'Open' : 'Create'}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          {openTabs.length > 0 ? (
            <>
              <div className="wb-filebar">
                <div role="tablist" aria-label="Open files" className="wb-filetabs">
                  {openTabs.map((path) => {
                    const active = path === activeTabPath;
                    const dirty = (contentByPath[path] ?? '') !== (savedContentByPath[path] ?? '');
                    const Icon = fileIcon(basename(path));
                    return (
                      <div
                        key={path}
                        role="tab"
                        aria-selected={active}
                        tabIndex={0}
                        onClick={() => onSelectTab?.(path)}
                        onAuxClick={(e) => { if (e.button === 1) onCloseTab?.(path); }}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectTab?.(path); } }}
                        title={path}
                      >
                        <Icon size={13} strokeWidth={1.75} aria-hidden />
                        <span className="truncate">{basename(path)}</span>
                        {onCloseTab && (
                          <button type="button" data-dirty={dirty || undefined} aria-label={`Close ${basename(path)}${dirty ? ', unsaved changes' : ''}`} title={dirty ? 'Unsaved changes' : 'Close'} onClick={(e) => { e.stopPropagation(); onCloseTab(path); }}>
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="wb-group-actions">
                  {activeTabPath && activeTabUsesSudo && <span className="wb-root-tag" title="This file opens and saves as root">root</span>}
                  {activeTabPath && onSaveFile && !isBinary && (
                    <button type="button" disabled={saving || !isDirty} onMouseDown={(e) => e.preventDefault() /* the cursor stays in the editor */} onClick={handleSave} aria-label="Save" title={`Save (${shortcutLabel('file.save')})`}>
                      {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} strokeWidth={1.75} />}
                    </button>
                  )}
                  {activeTabPath && onDownloadRemoteFile && (
                    <button type="button" disabled={downloading} onMouseDown={(e) => e.preventDefault()} onClick={handleDownload} aria-label="Download a copy" title="Download a copy to your computer">
                      {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} strokeWidth={1.75} />}
                    </button>
                  )}
                  {(onOpenFileByPath || onCreateFileByPath) && (
                    <button type="button" aria-haspopup="menu" aria-label="File actions" title="Open, create or save as root"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => showMenu(e.currentTarget, 'File', [
                        ...(onCreateFileByPath ? [{ label: 'New file…', icon: Plus, shortcut: shortcutLabel('file.new'), run: () => handleCreateFromPath(false) }, { label: 'New file as root…', icon: Shield, run: () => handleCreateFromPath(true) }] : []),
                        ...(onOpenFileByPath ? [{ label: 'Open by path…', icon: FolderOpen, run: () => handleOpenFromPath(false) }, { label: 'Open as root…', icon: Shield, run: () => handleOpenFromPath(true) }] : []),
                        ...(activeTabPath && onSaveFile && !isBinary ? ['sep' as const, { label: 'Save as root', icon: Shield, run: handleSaveAsSudo }] : []),
                      ])}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  )}
                </div>
              </div>
              {activeTabPath && !activeTabPath.includes('://') && (
                <FileBreadcrumb filePath={activeTabPath} basePath={_basePath || '.'} />
              )}
              {(saveError || downloadError) && (
                <div className="px-4 py-2 bg-error/10 border-b border-error/20 text-error text-xs shrink-0 select-text" role="alert">
                  {saveError || downloadError}
                </div>
              )}
              <div className="flex-1 min-h-[200px] min-w-0">
                {isLoading ? (
                  <div className="flex flex-col items-center justify-center h-full text-text-secondary gap-3 select-none">
                    <Loader2 size={24} className="animate-spin text-accent" />
                    <span className="text-xs text-text-muted">Opening file…</span>
                  </div>
                ) : fileLoadError ? (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex flex-col items-center justify-center h-full p-6 text-center text-text-secondary gap-4 select-none"
                  >
                    <div className="p-3 rounded-full bg-error/10 text-error border border-error/20">
                      <FileCode size={24} />
                    </div>
                    <div className="max-w-md">
                      <h3 className="text-sm font-semibold text-text-primary mb-1">{onOpenAsRoot ? 'You are not allowed to read this file' : "Couldn't open this file"}</h3>
                      <p className="text-[12px] text-text-muted mb-4 font-mono whitespace-pre-wrap break-all bg-bg-tertiary/50 p-2.5 rounded-xl border border-border/40">{fileLoadError}</p>
                      <div className="flex justify-center gap-2">
                        {onOpenAsRoot && <Button onClick={onOpenAsRoot}><Shield size={13} />Open as root</Button>}
                        <Button variant={onOpenAsRoot ? 'outline' : 'primary'} onClick={() => activeTabPath && onOpenFileByPath?.(activeTabPath, { useSudo: activeTabUsesSudo })}>Try again</Button>
                      </div>
                    </div>
                  </motion.div>
                ) : activeTabPath && isBinary ? (
                  <FilePreview
                    filePath={activeTabPath}
                    base64={activeContent}
                    onDownload={onDownloadRemoteFile ? handleDownload : undefined}
                    downloading={downloading}
                  />
                ) : activeTabPath ? (
                  <Editor
                    height="100%"
                    path={modelPath}
                    language={language}
                    theme={SEROP_EDITOR_THEME}
  defaultValue={activeContent}
                    keepCurrentModel
                    onChange={(v) => { if (syncing.current) return; typed.current.add(v ?? ''); onContentChange?.(activeTabPath, v ?? ''); }}
                    options={{
                      minimap: { enabled: editorPrefs.minimap },
                      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
                      fontSize: editorPrefs.fontSize,
                      lineHeight: Math.round(editorPrefs.fontSize * 1.55),
                      renderLineHighlight: 'gutter',
                      smoothScrolling: true,
                      cursorBlinking: 'smooth',
                      cursorSmoothCaretAnimation: 'on',
                      cursorWidth: 2,
                      bracketPairColorization: { enabled: true },
                      lineNumbers: editorPrefs.lineNumbers ? 'on' : 'off',
                      renderWhitespace: editorPrefs.whitespace,
                      wordWrap: editorPrefs.wordWrap ? 'on' : 'off',
                      scrollBeyondLastLine: false,
                      padding: { top: 8, bottom: 8 },
                      automaticLayout: true,
                      contextmenu: false,
                    }}
                    loading={null}
                    beforeMount={(monaco) => {
                      registerServerLanguages(monaco);
                      defineSeropTheme(monaco);
                    }}
                    onMount={(editor, monaco) => {
                      monacoRef.current = monaco;
                      setEditorInstance(editor);
                      // Remember cursor and scroll per file, and bring them back when that file is shown again.
                      // While a different file is being swapped in, its cursor events must not overwrite saved positions.
                      let switching = false;
                      const remember = () => {
                        if (switching) return;
                        const uri = editor.getModel()?.uri.toString();
                        if (uri) editorViewStates.set(uri, editor.saveViewState());
                      };
                      const restore = () => {
                        const uri = editor.getModel()?.uri.toString();
                        const state = uri ? editorViewStates.get(uri) : null;
                        if (state) editor.restoreViewState(state);
                      };
                      restore();
                      editor.onDidChangeCursorSelection(remember);
                      editor.onDidScrollChange(remember);
                      editor.onDidChangeModel(() => {
                        switching = true;
                        setTimeout(() => {
                          restore();
                          switching = false;
                        });
                      });
                      editor.onDidDispose(() => setEditorInstance((cur) => (cur === editor ? null : cur)));
                    }}
                  />
                ) : null}
              </div>
              {activeTabPath && !isLoading && !fileLoadError && !isBinary && (
                <EditorStatusBar
                  fileDir={activeTabPath.includes('://') ? '' : parentFolder(resolveRemotePath(_basePath, activeTabPath))}
                  editor={editorInstance}
                  monaco={monacoRef.current}
                  language={language}
                  detectedLanguage={detectedLanguage}
                  overridden={!!languageOverrides[modelPath]}
                  onLanguageChange={(lang) =>
                    setLanguageOverrides((prev) => {
                      const next = { ...prev };
                      if (lang) next[modelPath] = lang;
                      else delete next[modelPath];
                      return next;
                    })
                  }
                  wordWrap={editorPrefs.wordWrap}
                  minimap={editorPrefs.minimap}
                  onToggleWrap={() => updateEditorPrefs({ wordWrap: !editorPrefs.wordWrap })}
                  onToggleMinimap={() => updateEditorPrefs({ minimap: !editorPrefs.minimap })}
                />
              )}
            </>
          ) : (
            <CommandList title="No file open" ids={['file.quickOpen', 'file.openPath', 'file.new', 'panel.explorer', 'palette.show']} />
          )}
        </div>

    </div>
  );
}
