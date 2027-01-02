import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Terminal as TerminalIcon, Loader2, Plus, X, Search, Columns2, ChevronUp, ChevronDown, CaseSensitive, Settings2 } from 'lucide-react';
import { runCommand } from '../workbench/commands';
import { EmptyState } from './ui/EmptyState';
import { Button } from './ui/Button';
import '@xterm/xterm/css/xterm.css';
import { createTerminal, type TerminalHandle } from '../utils/terminalSetup';
import { terminalPrefs, useTerminalTheme } from '../terminal/terminalPrefs';
import type { ServerConnection, ProxySettings } from '../types';
import { Input } from './ui/Input';

interface PanelProps {
  currentServer: ServerConnection | null;
  proxy: ProxySettings;
  pendingTerminalCommand?: string | null;
  pendingTerminalLabel?: string | null;
  onClearPendingTerminalCommand?: () => void;
}

interface TerminalTab {
  id: string;
  shellId: string | null;
  serverId: string;
  label: string;
  connecting: boolean;
  error: string | null;
  status: 'connecting' | 'connected' | 'closed';
  pendingCommand?: string;
}

export function Panel({ currentServer, proxy, pendingTerminalCommand = null, pendingTerminalLabel = null, onClearPendingTerminalCommand }: PanelProps) {
  const xtermTheme = useTerminalTheme();
  const [allTerminalTabs, setTerminalTabs] = useState<TerminalTab[]>([]);
  // Only show tabs belonging to the selected server; others keep running in the background.
  const terminalTabs = useMemo(() => allTerminalTabs.filter((t) => t.serverId === currentServer?.id), [allTerminalTabs, currentServer?.id]);
  const [activeTerminalTabId, setActiveTerminalTabId] = useState<string | null>(null);
  const [terminalStripWidth, setTerminalStripWidth] = useState(176);
  const [resizingTerminalStrip, setResizingTerminalStrip] = useState(false);
  const terminalStripResizeStart = useRef({ x: 0, w: 0 });
  const terminalContainerRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const xtermByTabIdRef = useRef<Map<string, TerminalHandle>>(new Map());
  // Split view shows a second terminal next to the active one; the focused pane gets search.
  const [splitTabId, setSplitTabId] = useState<string | null>(null);
  const [focusedTabId, setFocusedTabId] = useState<string | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [search, setSearch] = useState<{ tabId: string; query: string; caseSensitive: boolean; index: number; count: number } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const shellIdByTabRef = useRef<Map<string, string>>(new Map());

  // On server switch, pick that server's last tab (or none) so a foreign tab id never stays active.
  const lastServerIdRef = useRef(currentServer?.id);
  useEffect(() => {
    if (lastServerIdRef.current === currentServer?.id) return;
    lastServerIdRef.current = currentServer?.id;
    setActiveTerminalTabId(terminalTabs[terminalTabs.length - 1]?.id ?? null);
    setSplitTabId(null);
    setFocusedTabId(null);
    setSearch(null);
  }, [currentServer?.id, terminalTabs]);

  const TERMINAL_STRIP_MIN = 100;
  const TERMINAL_STRIP_MAX = 420;

  useEffect(() => {
    xtermByTabIdRef.current.forEach(({ term }) => {
      term.options.theme = xtermTheme;
    });
  }, [xtermTheme]);

  const openSearch = useCallback((tabId: string) => {
    setSearch((prev) => (prev && prev.tabId === tabId ? prev : { tabId, query: '', caseSensitive: false, index: -1, count: 0 }));
    setTimeout(() => searchInputRef.current?.select(), 0);
  }, []);

  const runSearch = useCallback((direction: 'next' | 'prev', state = search) => {
    if (!state) return;
    const entry = xtermByTabIdRef.current.get(state.tabId);
    if (!entry) return;
    if (!state.query) {
      entry.search.clearDecorations();
      setSearch({ ...state, index: -1, count: 0 });
      return;
    }
    const options = {
      caseSensitive: state.caseSensitive,
      decorations: {
        matchBackground: '#f2cc6040',
        matchOverviewRuler: '#f2cc60',
        activeMatchBackground: '#f2cc60aa',
        activeMatchColorOverviewRuler: '#f2cc60',
      },
    };
    if (direction === 'next') entry.search.findNext(state.query, options);
    else entry.search.findPrevious(state.query, options);
  }, [search]);

  const closeSearch = useCallback(() => {
    if (search) xtermByTabIdRef.current.get(search.tabId)?.search.clearDecorations();
    setSearch(null);
    if (search) xtermByTabIdRef.current.get(search.tabId)?.term.focus();
  }, [search]);

  useEffect(() => {
    allTerminalTabs.forEach((t) => {
      if (t.shellId) shellIdByTabRef.current.set(t.id, t.shellId);
    });
  }, [allTerminalTabs]);

  useEffect(() => {
    if (!resizingTerminalStrip) return;
    const onMove = (e: MouseEvent) => {
      const { x, w } = terminalStripResizeStart.current;
      // The strip is right of the handle, so dragging left widens it. Measured from the
      // press point, so the handle stays under the mouse after hitting a limit.
      const newW = Math.min(TERMINAL_STRIP_MAX, Math.max(TERMINAL_STRIP_MIN, w + x - e.clientX));
      setTerminalStripWidth(newW);
    };
    const onUp = () => setResizingTerminalStrip(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizingTerminalStrip]);

  // When pending command arrives: add a new terminal tab and open a shell for it
  useEffect(() => {
    if (!currentServer || !window.serverOperator || !pendingTerminalCommand) return;
    const id = `term-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const label = (pendingTerminalLabel && pendingTerminalLabel.trim()) || 'Shell';
    const tab: TerminalTab = {
      id,
      shellId: null,
      serverId: currentServer.id,
      label,
      connecting: true,
      error: null,
      status: 'connecting',
      pendingCommand: pendingTerminalCommand.trim(),
    };
    onClearPendingTerminalCommand?.();
    setTerminalTabs((prev) => [...prev, tab]);
    setActiveTerminalTabId(id);
    window.serverOperator
      .openShell({ connection: currentServer, proxy, prompt: terminalPrefs.get().prompt })
      .then((res) => {
        if (res.ok && res.shellId) {
          setTerminalTabs((prev) =>
            prev.map((t) =>
              t.id === id ? { ...t, shellId: res.shellId!, connecting: false, status: 'connected' } : t
            )
          );
          const cmd = (tab.pendingCommand || '').trim() + '\n';
          if (cmd.trim()) {
            setTimeout(() => {
              window.serverOperator?.shellWrite({ shellId: res.shellId!, data: cmd });
            }, 300);
          }
        } else {
          setTerminalTabs((prev) =>
            prev.map((t) => (t.id === id ? { ...t, connecting: false, status: 'closed', error: res.error || 'Failed to open shell' } : t))
          );
        }
      })
      .catch((e) => {
        const msg = e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e);
        setTerminalTabs((prev) =>
          prev.map((t) => (t.id === id ? { ...t, connecting: false, status: 'closed', error: msg } : t))
        );
      });
  }, [pendingTerminalCommand, currentServer?.id]);

  // Create or remove xterm instances per tab when tabs or active tab change
  useEffect(() => {
    const containerMap = terminalContainerRefs.current;
    const xtermMap = xtermByTabIdRef.current;
    allTerminalTabs.forEach((tab) => {
      if (!tab.shellId) return;
      const container = containerMap.get(tab.id);
      if (!container) return;
      if (xtermMap.has(tab.id)) return;
      const currentShellId = tab.shellId;
      const sidFor = () => shellIdByTabRef.current.get(tab.id) || currentShellId;
      const handle = createTerminal(container, {
        theme: xtermTheme,
        onData: (data) => {
          const sid = sidFor();
          if (window.serverOperator && sid) window.serverOperator.shellWrite({ shellId: sid, data });
        },
        onResize: (cols, rows) => {
          const sid = sidFor();
          if (sid) void window.serverOperator?.shellResize?.({ shellId: sid, cols, rows });
        },
        onFindShortcut: () => openSearch(tab.id),
      });
      handle.search.onDidChangeResults(({ resultIndex, resultCount }) =>
        setSearch((prev) => (prev && prev.tabId === tab.id ? { ...prev, index: resultIndex, count: resultCount } : prev)),
      );
      handle.term.textarea?.addEventListener('focus', () => setFocusedTabId(tab.id));
      // the shell opened at a default size: tell it the real one
      void window.serverOperator?.shellResize?.({ shellId: currentShellId, cols: handle.term.cols, rows: handle.term.rows });
      xtermMap.set(tab.id, handle);
    });
    const tabIds = new Set(allTerminalTabs.map((t) => t.id));
    xtermMap.forEach((v, tabId) => {
      if (!tabIds.has(tabId)) {
        v.dispose();
        xtermMap.delete(tabId);
      }
    });
  }, [allTerminalTabs]);

  // Fit active tab's xterm when switching or when terminal panel is visible
  useEffect(() => {
    [activeTerminalTabId, splitTabId].forEach((id) => {
      const entry = id ? xtermByTabIdRef.current.get(id) : undefined;
      if (entry) requestAnimationFrame(() => entry.fit.fit());
    });
  }, [activeTerminalTabId, splitTabId, terminalTabs]);

  // Forward shell output to the correct tab's xterm
  useEffect(() => {
    const handler = (e: CustomEvent<{ shellId: string; data: string }>) => {
      const shellId = e.detail.shellId;
      const tab = allTerminalTabs.find((t) => t.shellId === shellId);
      if (!tab) return;
      const entry = xtermByTabIdRef.current.get(tab.id);
      if (entry) entry.term.write(e.detail.data);
    };
    window.addEventListener('shell-output', handler as EventListener);
    return () => window.removeEventListener('shell-output', handler as EventListener);
  }, [allTerminalTabs]);

  // Track shell connection status (closed when the shell disconnects/crashes)
  useEffect(() => {
    const handler = (e: CustomEvent<{ shellId: string; status: string }>) => {
      const { shellId, status } = e.detail;
      setTerminalTabs((prev) =>
        prev.map((t) =>
          t.shellId === shellId && status === 'closed'
            ? { ...t, status: 'closed', connecting: false }
            : t
        )
      );
    };
    window.addEventListener('shell-status', handler as EventListener);
    return () => window.removeEventListener('shell-status', handler as EventListener);
  }, []);

  const reconnectTerminalTab = useCallback(
    (tabId: string) => {
      const tab = terminalTabs.find((t) => t.id === tabId);
      if (!tab || !currentServer || !window.serverOperator) return;
      setTerminalTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, connecting: true, status: 'connecting', error: null } : t))
      );
      window.serverOperator
        .openShell({ connection: currentServer, proxy, prompt: terminalPrefs.get().prompt })
        .then((res) => {
          if (res.ok && res.shellId) {
            shellIdByTabRef.current.set(tabId, res.shellId);
            setTerminalTabs((prev) =>
              prev.map((t) =>
                t.id === tabId ? { ...t, shellId: res.shellId!, connecting: false, status: 'connected', error: null } : t
              )
            );
          } else {
            setTerminalTabs((prev) =>
              prev.map((t) => (t.id === tabId ? { ...t, connecting: false, status: 'closed', error: res.error || 'Failed to reconnect' } : t))
            );
          }
        })
        .catch((e) => {
          const msg = e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e);
          setTerminalTabs((prev) =>
            prev.map((t) => (t.id === tabId ? { ...t, connecting: false, status: 'closed', error: msg } : t))
          );
        });
    },
    [terminalTabs, currentServer, proxy]
  );

  // Listen for paste snippet requests
  useEffect(() => {
    const handlePaste = (e: Event) => {
      const customEvent = e as CustomEvent<{ command: string }>;
      const cmdText = customEvent.detail.command;
      if (!cmdText) return;

      const activeTab = terminalTabs.find((t) => t.id === activeTerminalTabId);
      if (activeTab && activeTab.shellId) {
        // Paste into active terminal PTY
        window.serverOperator?.shellWrite({ shellId: activeTab.shellId, data: cmdText });
      } else {
        // No active terminal tab, spawn a new one with the command
        if (!currentServer || !window.serverOperator) return;
        const id = `term-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const tab: TerminalTab = {
          id,
          shellId: null,
          serverId: currentServer.id,
          label: 'Shell',
          connecting: true,
          error: null,
          status: 'connecting',
          pendingCommand: cmdText,
        };
        setTerminalTabs((prev) => [...prev, tab]);
        setActiveTerminalTabId(id);
        window.serverOperator
          .openShell({ connection: currentServer, proxy, prompt: terminalPrefs.get().prompt })
          .then((res) => {
            if (res.ok && res.shellId) {
              setTerminalTabs((prev) =>
                prev.map((t) => (t.id === id ? { ...t, shellId: res.shellId!, connecting: false, status: 'connected' } : t))
              );
              // Wait slightly for connection to stabilize before writing command
              setTimeout(() => {
                window.serverOperator?.shellWrite({ shellId: res.shellId!, data: cmdText });
              }, 400);
            } else {
              setTerminalTabs((prev) =>
                prev.map((t) => (t.id === id ? { ...t, connecting: false, status: 'closed', error: res.error || 'Failed to open shell' } : t))
              );
            }
          })
          .catch((err) => {
            const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
            setTerminalTabs((prev) =>
              prev.map((t) => (t.id === id ? { ...t, connecting: false, status: 'closed', error: msg } : t))
            );
          });
      }
    };

    window.addEventListener('paste-to-active-terminal', handlePaste as EventListener);
    return () => {
      window.removeEventListener('paste-to-active-terminal', handlePaste as EventListener);
    };
  }, [terminalTabs, activeTerminalTabId, currentServer, proxy]);

  const closeTerminalTab = useCallback((tabId: string) => {
    const tab = terminalTabs.find((t) => t.id === tabId);
    if (tab?.shellId) window.serverOperator?.closeShell({ shellId: tab.shellId });
    const entry = xtermByTabIdRef.current.get(tabId);
    if (entry) {
      entry.dispose();
      xtermByTabIdRef.current.delete(tabId);
    }
    if (search?.tabId === tabId) setSearch(null);
    if (splitTabId === tabId) setSplitTabId(null);
    setTerminalTabs((prev) => {
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTerminalTabId === tabId) {
        // the split pane moves over to fill the space
        const replacement = splitTabId && splitTabId !== tabId ? splitTabId : next[0]?.id ?? null;
        setActiveTerminalTabId(replacement);
        if (replacement === splitTabId) setSplitTabId(null);
      }
      return next;
    });
  }, [terminalTabs, activeTerminalTabId, splitTabId, search]);

  const commitRename = useCallback(() => {
    const id = renamingTabId;
    const label = renameValue.trim();
    if (id && label) setTerminalTabs((prev) => prev.map((t) => (t.id === id ? { ...t, label } : t)));
    setRenamingTabId(null);
  }, [renamingTabId, renameValue]);

  const addTerminalTab = useCallback((asSplit = false) => {
    if (!currentServer || !window.serverOperator) return;
    const id = `term-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const tab: TerminalTab = {
      id,
      shellId: null,
      serverId: currentServer.id,
      label: 'Shell',
      connecting: true,
      error: null,
      status: 'connecting',
    };
    setTerminalTabs((prev) => [...prev, tab]);
    if (asSplit && activeTerminalTabId) setSplitTabId(id);
    else setActiveTerminalTabId(id);
    setFocusedTabId(id);
    window.serverOperator
      .openShell({ connection: currentServer, proxy, prompt: terminalPrefs.get().prompt })
      .then((res) => {
        if (res.ok && res.shellId) {
          setTerminalTabs((prev) =>
            prev.map((t) => (t.id === id ? { ...t, shellId: res.shellId!, connecting: false, status: 'connected' } : t))
          );
        } else {
          setTerminalTabs((prev) =>
            prev.map((t) => (t.id === id ? { ...t, connecting: false, status: 'closed', error: res.error || 'Failed to open shell' } : t))
          );
        }
      })
      .catch((e) => {
        const msg = e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e);
        setTerminalTabs((prev) =>
          prev.map((t) => (t.id === id ? { ...t, connecting: false, status: 'closed', error: msg } : t))
        );
      });
  }, [currentServer, proxy, activeTerminalTabId]);

  // New, split and find, sent by the Terminal menu and shortcuts.
  const terminalActionRef = useRef<(action: string) => void>(() => {});
  terminalActionRef.current = (action) => {
    if (action === 'new') addTerminalTab();
    else if (action === 'split') addTerminalTab(true);
    else if (action === 'find' && activeTerminalTabId) openSearch(focusedTabId === splitTabId && splitTabId ? splitTabId : activeTerminalTabId);
  };
  useEffect(() => {
    const onAction = (e: Event) => terminalActionRef.current((e as CustomEvent<string>).detail);
    window.addEventListener('serop-terminal-action', onAction);
    return () => window.removeEventListener('serop-terminal-action', onAction);
  }, []);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-bg-primary select-none">
      <div className="flex-1 overflow-auto min-h-0 flex flex-col">
          <div className="flex flex-col h-full min-h-0 flex-1 flex">
            {!currentServer ? (
              <div className="flex-1 p-6 flex items-center justify-center text-xs text-text-secondary">
                <p>Select a server to open a terminal.</p>
              </div>
            ) : (
              <>
                <div className={`flex-1 flex min-h-0 ${resizingTerminalStrip ? 'select-none cursor-col-resize' : ''}`}>
                  {/* Terminal content area - one container per tab, only active visible */}
                  <div className={`flex-1 min-h-0 flex overflow-hidden bg-bg-primary ${terminalTabs.length ? 'flex-row' : 'flex-col'}`}>
                    {terminalTabs.length === 0 && (
                      <EmptyState
                        className="bg-bg-primary"
                        icon={TerminalIcon}
                        title="No terminal open"
                        message="Open one to run commands on this server."
                        action={
                          <Button variant="outline" onClick={() => addTerminalTab()} className="shadow-sm">
                            <Plus size={14} />
                            New terminal
                          </Button>
                        }
                      />
                    )}
                    {(
                      <>
                        {allTerminalTabs.map((t) => {
                          const isLeft = activeTerminalTabId === t.id;
                          const isRight = splitTabId === t.id && splitTabId !== activeTerminalTabId;
                          const split = !!splitTabId && splitTabId !== activeTerminalTabId;
                          return (
                          <div
                            key={t.id}
                            className={`relative flex-1 min-h-0 min-w-0 flex flex-col p-2 ${isRight ? 'border-l border-border/30' : ''} ${
                              split && focusedTabId === t.id ? 'ring-1 ring-inset ring-accent/30' : ''
                            }`}
                            style={{
                              minHeight: 60,
                              background: xtermTheme.background,
                              display: isLeft || isRight ? 'flex' : 'none',
                              order: isRight ? 1 : 0,
                            }}
                            onMouseDown={() => setFocusedTabId(t.id)}
                          >
                            {search?.tabId === t.id && (
                              <div
                                className="field-frame absolute top-2 right-4 z-10 flex items-center gap-1 pl-2 pr-1 h-8 rounded-lg border border-border popover-surface shadow-lg"
                                role="search"
                                onMouseDown={(e) => e.stopPropagation()}
                              >
                                <Search size={12} className="text-text-muted shrink-0" />
                                <input
                                  ref={searchInputRef}
                                  value={search.query}
                                  onChange={(e) => {
                                    const next = { ...search, query: e.target.value };
                                    setSearch(next);
                                    runSearch('next', next);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') { e.preventDefault(); runSearch(e.shiftKey ? 'prev' : 'next'); }
                                    else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
                                  }}
                                  placeholder="Find in terminal"
                                  aria-label="Find in terminal"
                                  className="w-40 bg-transparent text-xs text-text-primary placeholder-text-muted focus:outline-none"
                                />
                                <span className="text-[12px] text-text-muted tabular-nums min-w-[3.5rem] text-right" aria-live="polite">
                                  {search.query ? (search.count ? `${search.index + 1} of ${search.count}` : 'No results') : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = { ...search, caseSensitive: !search.caseSensitive };
                                    setSearch(next);
                                    runSearch('next', next);
                                  }}
                                  aria-pressed={search.caseSensitive}
                                  title="Match case"
                                  className={`p-1 rounded-md cursor-pointer ${search.caseSensitive ? 'text-accent bg-accent/10' : 'text-text-muted hover:text-text-primary'}`}
                                >
                                  <CaseSensitive size={13} />
                                </button>
                                <button type="button" onClick={() => runSearch('prev')} title="Previous (Shift+Enter)" aria-label="Previous match" className="p-1 rounded-md text-text-muted hover:text-text-primary cursor-pointer">
                                  <ChevronUp size={13} />
                                </button>
                                <button type="button" onClick={() => runSearch('next')} title="Next (Enter)" aria-label="Next match" className="p-1 rounded-md text-text-muted hover:text-text-primary cursor-pointer">
                                  <ChevronDown size={13} />
                                </button>
                                <button type="button" onClick={closeSearch} title="Close (Esc)" aria-label="Close search" className="p-1 rounded-md text-text-muted hover:text-text-primary cursor-pointer">
                                  <X size={13} />
                                </button>
                              </div>
                            )}
                            {t.error ? (
                              <div className="p-4 text-error text-xs font-mono">{t.error}</div>
                            ) : t.connecting ? (
                              <div className="flex items-center gap-2 p-4 text-xs font-mono">
                                <Loader2 size={13} className="animate-spin text-accent" />
                                <span className="text-text-secondary">Opening shell…</span>
                              </div>
                            ) : null}
                            {t.status === 'closed' && !t.connecting && !t.error && (
                              <div className="flex items-center gap-2 px-3 py-1.5 mb-1 rounded-lg bg-error/10 border border-error/25 text-[12px] font-mono shrink-0">
                                <span className="text-error font-semibold">Session ended — connection is closed</span>
                                <button
                                  type="button"
                                  onClick={() => reconnectTerminalTab(t.id)}
                                  className="ml-auto px-2.5 py-0.5 rounded-lg bg-bg-tertiary border border-error/30 text-text-primary hover:border-error hover:text-error font-semibold transition-colors cursor-pointer"
                                >
                                  Reconnect
                                </button>
                              </div>
                            )}
                            <div
                              ref={(el) => {
                                  if (el) terminalContainerRefs.current.set(t.id, el);
                                  else terminalContainerRefs.current.delete(t.id);
                                }}
                              className="flex-1 min-h-0 w-full"
                              style={{ display: t.shellId ? 'block' : 'none' }}
                            />
                          </div>
                          );
                        })}
                      </>
                    )}
                  </div>
                  {/* Resize handle for terminal tabs strip */}
                  {terminalTabs.length > 0 && (
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      className="wb-split"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        terminalStripResizeStart.current = { x: e.clientX, w: terminalStripWidth };
                        setResizingTerminalStrip(true);
                      }}
                    />
                  )}
                  {/* Terminal tabs on the right - VS Code style box tabs */}
                  {terminalTabs.length > 0 && (
                    <div
                      className="shrink-0 flex flex-col overflow-y-auto bg-bg-secondary min-w-0"
                      style={{ width: terminalStripWidth }}
                    >
                      {terminalTabs.map((t) => (
                        <div
                          key={t.id}
                          role="tab"
                          tabIndex={0}
                          onClick={() => {
                            if (t.id !== splitTabId) setActiveTerminalTabId(t.id);
                            setFocusedTabId(t.id);
                            xtermByTabIdRef.current.get(t.id)?.term.focus();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              if (t.id !== splitTabId) setActiveTerminalTabId(t.id);
                              setFocusedTabId(t.id);
                            } else if (e.key === 'F2') {
                              e.preventDefault();
                              setRenameValue(t.label);
                              setRenamingTabId(t.id);
                            }
                          }}
                          aria-selected={activeTerminalTabId === t.id || splitTabId === t.id}
                          className="wb-list-row group cursor-pointer !px-2.5"
                          title={t.label}
                        >
                          <TerminalIcon size={13} className="shrink-0" />
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              t.status === 'connected'
                                ? 'bg-success'
                                : t.status === 'connecting'
                                  ? 'bg-warning animate-pulse'
                                  : 'bg-error'
                            }`}
                          />
                          {renamingTabId === t.id ? (
                            <Input
                              autoFocus
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') commitRename();
                                else if (e.key === 'Escape') setRenamingTabId(null);
                              }}
                              onBlur={commitRename}
                              aria-label="Terminal name" className="min-w-0 flex-1"
                            />
                          ) : (
                            <span
                              className="text-xs truncate min-w-0 flex-1 font-sans"
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                setRenameValue(t.label);
                                setRenamingTabId(t.id);
                              }}
                              title="Double-click to rename"
                            >
                              {t.label}
                            </span>
                          )}
                          {splitTabId === t.id && splitTabId !== activeTerminalTabId && (
                            <Columns2 size={11} className="shrink-0 text-text-muted" aria-label="Shown in split view" />
                          )}
                          <button
                            type="button"
                            className="shrink-0 flex items-center justify-center w-5 h-5 opacity-0 group-hover:opacity-100 rounded-lg hover:bg-bg-tertiary transition-all cursor-pointer text-text-muted hover:text-text-primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              closeTerminalTab(t.id);
                            }}
                            aria-label="Close terminal"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                      <div className="order-first flex h-7 shrink-0 items-center border-b border-border px-1">
                        <button type="button" onClick={() => addTerminalTab()} className="wb-icon-btn" title="New terminal" aria-label="New terminal"><Plus size={14} /></button>
                        <button type="button" onClick={() => (splitTabId && splitTabId !== activeTerminalTabId ? setSplitTabId(null) : addTerminalTab(true))} aria-pressed={!!splitTabId && splitTabId !== activeTerminalTabId} className="wb-icon-btn" title={splitTabId && splitTabId !== activeTerminalTabId ? 'Close split view' : 'Open a terminal beside this one'} aria-label={splitTabId && splitTabId !== activeTerminalTabId ? 'Close split view' : 'Split terminal'}><Columns2 size={13} /></button>
                        <button type="button" onClick={() => { const id = focusedTabId && (focusedTabId === activeTerminalTabId || focusedTabId === splitTabId) ? focusedTabId : activeTerminalTabId; if (id) openSearch(id); }} className="wb-icon-btn" title={`Find (${window.serverOperator?.platform === 'darwin' ? '⌘' : 'Ctrl+'}F)`} aria-label="Find in terminal"><Search size={13} /></button>
                        <button type="button" onClick={() => void runCommand('prefs.terminal')} className="wb-icon-btn ml-auto" title="Terminal settings" aria-label="Terminal settings"><Settings2 size={13} /></button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
      </div>
    </div>
  );
}
