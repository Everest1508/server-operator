import { useState, useEffect, useRef } from 'react';
import { Terminal, Trash2, RefreshCw, Search, X, Server, ExternalLink, HardDrive } from 'lucide-react';
import { Section } from './ui/view';
import type { ServerConnection, ProxySettings } from '../types';
import { DiskUsageModal } from './DiskUsageModal';
import { Tooltip } from './Tooltip';
import { createPortal } from 'react-dom';
import { confirmDialog } from '../utils/confirm';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Textarea } from './ui/Textarea';

interface NotesSidebarProps {
  currentServer: ServerConnection | null;
  onOpenFile?: (path: string) => void;
  proxy?: ProxySettings;
}

export function NotesSidebar({ currentServer, onOpenFile, proxy }: NotesSidebarProps) {
  const [diskOpen, setDiskOpen] = useState(false);
  // General Notes State (Debounced Save)
  const [generalNotes, setGeneralNotes] = useState(() => {
    return localStorage.getItem('server-operator:general-notes') ?? '';
  });
  const [generalSaved, setGeneralSaved] = useState(true);

  // Server Notes State (Debounced Save)
  const [serverNotes, setServerNotes] = useState('');
  const [serverSaved, setServerSaved] = useState(true);

  // Debug states
  const [devtoolsStatus, setDevtoolsStatus] = useState<'idle' | 'opened' | 'error'>('idle');
  const [logPath, setLogPath] = useState('');
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logsContent, setLogsContent] = useState('');
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsStatusMessage, setLogsStatusMessage] = useState<string | null>(null);

  // Timer refs for debouncing localStorage writes
  const generalTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const serverTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const modalLogsEndRef = useRef<HTMLDivElement | null>(null);

  // 1. Fetch Log File Path on Mount
  useEffect(() => {
    if (window.serverOperator?.getLogFilePath) {
      window.serverOperator.getLogFilePath().then((path) => {
        setLogPath(path);
      });
    }
  }, []);

  // 2. Handle General Notes change (Debounced save)
  const handleGeneralNotesChange = (val: string) => {
    setGeneralNotes(val);
    setGeneralSaved(false);
    window.dispatchEvent(new CustomEvent('notes-updated', { detail: { type: 'general', content: val } }));

    if (generalTimeoutRef.current) clearTimeout(generalTimeoutRef.current);
    generalTimeoutRef.current = setTimeout(() => {
      localStorage.setItem('server-operator:general-notes', val);
      setGeneralSaved(true);
    }, 800);
  };

  // 3. Handle Server Notes load & change (Debounced save)
  useEffect(() => {
    if (serverTimeoutRef.current) clearTimeout(serverTimeoutRef.current);

    if (currentServer) {
      const saved = localStorage.getItem(`server-operator:server-notes:${currentServer.id}`) ?? '';
      setServerNotes(saved);
      setServerSaved(true);
    } else {
      setServerNotes('');
      setServerSaved(true);
    }
  }, [currentServer?.id]);

  const handleServerNotesChange = (val: string) => {
    if (!currentServer) return;
    setServerNotes(val);
    setServerSaved(false);
    window.dispatchEvent(new CustomEvent('notes-updated', { detail: { type: 'server', content: val } }));

    if (serverTimeoutRef.current) clearTimeout(serverTimeoutRef.current);
    serverTimeoutRef.current = setTimeout(() => {
      localStorage.setItem(`server-operator:server-notes:${currentServer.id}`, val);
      setServerSaved(true);
    }, 800);
  };

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (generalTimeoutRef.current) clearTimeout(generalTimeoutRef.current);
      if (serverTimeoutRef.current) clearTimeout(serverTimeoutRef.current);
    };
  }, []);

  // Listen for Monaco editor saving events to keep sidebar text area synchronized
  useEffect(() => {
    const syncNotes = (e: Event) => {
      const customEvent = e as CustomEvent<{ type: 'general' | 'server'; content: string }>;
      if (customEvent.detail.type === 'general') {
        setGeneralNotes(customEvent.detail.content);
        setGeneralSaved(true);
      } else if (customEvent.detail.type === 'server') {
        setServerNotes(customEvent.detail.content);
        setServerSaved(true);
      }
    };
    window.addEventListener('notes-updated', syncNotes as EventListener);
    return () => window.removeEventListener('notes-updated', syncNotes as EventListener);
  }, []);

  // 4. Open Developer Tools
  const handleOpenDevTools = async () => {
    if (!window.serverOperator?.openDevTools) {
      setDevtoolsStatus('error');
      return;
    }
    setDevtoolsStatus('opened');
    await window.serverOperator.openDevTools();
    setTimeout(() => setDevtoolsStatus('idle'), 2000);
  };

  // 5. Load App Logs
  const loadLogs = async () => {
    if (!window.serverOperator?.readLogFile) return;
    setLogsLoading(true);
    setLogsError(null);
    try {
      const res = await window.serverOperator.readLogFile();
      if (res.ok) {
        setLogsContent(res.content ?? '');
      } else {
        setLogsError(res.error || 'Failed to read logs');
      }
    } catch (e: any) {
      setLogsError(e?.message || 'Error reading log file');
    } finally {
      setLogsLoading(false);
      // Auto-scroll to bottom of logs on load
      setTimeout(() => {
        modalLogsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    }
  };

  // 6. Clear Logs
  const handleClearLogs = async () => {
    if (!window.serverOperator?.clearLogFile) return;
    if (!await confirmDialog('Clear the application log file? This cannot be undone.', { confirmLabel: 'Clear log', server: null })) {
      return;
    }
    setLogsLoading(true);
    try {
      const res = await window.serverOperator.clearLogFile();
      if (res.ok) {
        setLogsContent('Log file cleared.');
        showStatus('Logs cleared successfully');
      } else {
        setLogsError(res.error || 'Failed to clear logs');
      }
    } catch (e: any) {
      setLogsError(e?.message || 'Error clearing logs');
    } finally {
      setLogsLoading(false);
    }
  };

  const showStatus = (msg: string) => {
    setLogsStatusMessage(msg);
    setTimeout(() => setLogsStatusMessage(null), 3000);
  };

  // Filter logs by search query
  const filteredLogs = logsContent
    .split('\n')
    .filter((line) => line.toLowerCase().includes(logSearchQuery.toLowerCase()))
    .join('\n');

  return (
    <div className="flex flex-col h-full bg-bg-secondary/30 border-r border-border/20 text-text-primary min-w-0 select-none">
      {/* Title bar info */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <Section id="notes-general" title="General notes" actions={<NoteState saved={generalSaved} onOpen={onOpenFile && (() => onOpenFile('notes://general'))} />}>
          <Textarea value={generalNotes} onChange={(e) => handleGeneralNotesChange(e.target.value)} aria-label="General notes" placeholder="Commands and notes you use often. Plain text on this computer, so keep passwords out." className="h-44 font-sans resize-y min-h-[96px] select-text" />
        </Section>

        <Section id="notes-server" title={currentServer ? `Notes for ${currentServer.name}` : 'Server notes'} actions={currentServer && <NoteState saved={serverSaved} onOpen={onOpenFile && (() => onOpenFile('notes://server'))} />}>
          {currentServer
            ? <Textarea value={serverNotes} onChange={(e) => handleServerNotesChange(e.target.value)} aria-label={`Notes for ${currentServer.name}`} placeholder="Endpoints, paths and quirks of this server." className="h-44 font-sans resize-y min-h-[96px] select-text" />
            : <p className="wb-note">Connect to a server to write notes for it.</p>}
        </Section>

        {currentServer && (
          <Section id="notes-disk" title="Disk usage">
            <div><Button variant="outline" size="sm" onClick={() => setDiskOpen(true)}><HardDrive size={12} />See what uses space</Button></div>
          </Section>
        )}

        {process.env.NODE_ENV === 'development' && (
          <Section id="notes-debug" title="Debugging" startFolded>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="outline" size="sm" onClick={handleOpenDevTools}>{devtoolsStatus === 'opened' ? 'Developer tools opened' : 'Developer tools'}</Button>
              <Button variant="outline" size="sm" onClick={() => { setLogModalOpen(true); loadLogs(); }}>Application log</Button>
              <Button variant="softDestructive" size="sm" onClick={handleClearLogs}>Clear log</Button>
            </div>
            {logPath && <button type="button" className="wb-note text-left font-mono hover:text-text-primary" title="Copy the path" onClick={() => { navigator.clipboard.writeText(logPath); showStatus('Log path copied'); }}>{logPath}</button>}
            {logsStatusMessage && <p className="wb-note">{logsStatusMessage}</p>}
          </Section>
        )}
      </div>

      {diskOpen && currentServer && <DiskUsageModal server={currentServer} proxy={proxy} onClose={() => setDiskOpen(false)} />}

      {/* Logs Modal View (Visible when logModalOpen === true) */}
      {logModalOpen && (
        createPortal(<div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-6 transition-all duration-200 animate-in fade-in">
          <div className="w-full max-w-4xl h-[85vh] rounded-2xl border border-border/40 bg-bg-secondary/95 shadow-2xl flex flex-col backdrop-blur-md overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border/20 bg-bg-secondary/45 shrink-0">
              <div className="flex items-center gap-2">
                <Terminal size={16} className="text-accent" />
                <span className="text-xs font-semibold text-text-primary">Application Diagnostics & Log Viewer</span>
              </div>
              <div className="flex items-center gap-3">
                {/* Search field */}
                <div className="relative">
                  <Search size={12} className="absolute left-3 top-2 text-text-muted" />
                  <Input size="sm"
                    type="text"
                    value={logSearchQuery}
                    onChange={(e) => setLogSearchQuery(e.target.value)}
                    placeholder="Filter logs..." className="w-48 pl-8 pr-3 select-text"
                  />
                  {logSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setLogSearchQuery('')}
                      className="absolute right-2 top-2 text-text-secondary hover:text-text-primary cursor-pointer"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>

                {/* Refresh button */}
                <Button variant="outline"
                  onClick={loadLogs}
                  disabled={logsLoading}
                  title="Reload log file"
                >
                  <RefreshCw size={13} className={logsLoading ? 'animate-spin' : ''} />
                  Reload
                </Button>

                {/* Clear Logs */}
                <Button variant="outline"
                  onClick={handleClearLogs}
                  disabled={logsLoading}
                  title="Clear log file contents"
                >
                  <Trash2 size={13} />
                  Clear
                </Button>

                <div className="h-4 w-[1px] bg-border/20" />

                {/* Close Button */}
                <Tooltip content="Close log viewer" position="left">
                  <button
                    type="button"
                    onClick={() => setLogModalOpen(false)}
                    className="p-1.5 rounded-lg hover:bg-bg-tertiary/60 text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </Tooltip>
              </div>
            </div>

            {/* Modal Body: Log output */}
            <div className="flex-1 min-h-0 bg-bg-primary p-4 overflow-auto">
              {logsLoading && !logsContent ? (
                <div className="flex flex-col items-center justify-center h-full text-text-secondary gap-3">
                  <RefreshCw size={24} className="animate-spin text-accent" />
                  <span className="text-xs font-mono text-text-muted">Loading application logs...</span>
                </div>
              ) : logsError ? (
                <div className="p-4 text-error text-xs bg-error/10 rounded-xl border border-error/20 font-mono">
                  <p className="font-semibold mb-1">Failed to read logs:</p>
                  <p>{logsError}</p>
                </div>
              ) : (
                <pre className="font-mono text-xs text-text-primary whitespace-pre-wrap break-words leading-relaxed select-text">
                  {logSearchQuery && !filteredLogs ? (
                    <span className="text-text-muted ">No matching log entries found for "{logSearchQuery}"</span>
                  ) : (
                    filteredLogs || <span className="text-text-muted ">Log file is empty. No operations have been recorded yet.</span>
                  )}
                  <div ref={modalLogsEndRef} />
                </pre>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-2 border-t border-border/20 bg-bg-secondary/45 flex items-center justify-between shrink-0 font-mono text-[12px]">
              <span className="text-text-muted truncate max-w-md select-text">
                Log path: {logPath || 'Unknown'}
              </span>
              <span className="text-text-secondary">
                Showing app diagnostics, commands executed, and error captures.
              </span>
            </div>
          </div>
        </div>, document.body)
      )}
    </div>
  );
}

function NoteState({ saved, onOpen }: { saved: boolean; onOpen?: () => void }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-text-muted">
      {saved ? 'Saved' : 'Saving…'}
      {onOpen && <button type="button" className="wb-icon-btn" title="Open in the editor" aria-label="Open in the editor" onClick={onOpen}><ExternalLink size={12} /></button>}
    </span>
  );
}
