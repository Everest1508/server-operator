import { useEffect, useRef, useCallback, useState, useMemo } from 'react';
import { terminalPrefs, useTerminalTheme } from '../terminal/terminalPrefs';
import { Status } from './ui/view';
import type { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Loader2 } from 'lucide-react';
import { createTerminal } from '../utils/terminalSetup';
import { cdCommand } from '../utils/shellQuote';
import type { ServerConnection, ProxySettings } from '../types';
import { Button } from './ui/Button';

/**
 * Types a command into the terminal. With `onDone`, nothing is typed while another command runs ('busy'), and `onDone` gets
 * the exit code when it ends. 'untracked': sent, but this shell never tells when a command ends.
 */
export type RunInTerminal = (cmd: string, onDone?: (code: number | null) => void) => 'sent' | 'untracked' | 'busy' | 'closed';

export interface ProjectTerminalProps {
  currentServer: ServerConnection | null;
  proxy: ProxySettings;
  /** False while another server is shown: the shell keeps running, hidden. */
  active: boolean;
  /** Project path to cd into when shell opens (e.g. selected project from dropdown). Empty: stay put. */
  projectPath: string;
  /** Called when terminal is ready; pass a function that sends a command to this terminal */
  onReady: (runCommand: RunInTerminal, shellId: string) => void;
  /** When terminal is closed or unavailable */
  onUnready: () => void;
  disabled?: boolean;
}

export function ProjectTerminal({ currentServer, proxy, active, projectPath, onReady, onUnready, disabled = false }: ProjectTerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const shellIdRef = useRef<string | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const xtermTheme = useTerminalTheme();
  const [shellId, setShellId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed'>('connecting');

  // Tracks whether a command is running: the prompt emits an invisible OSC marker when idle, Enter makes it busy.
  // Shells that never send the marker (local, fish, cmd) never report busy, otherwise they'd be stuck on it.
  const idleRef = useRef(true);
  const markerSeenRef = useRef(false);
  const setBusy = (busy: boolean) => {
    if (busy && !markerSeenRef.current) return;
    if (idleRef.current === !busy) return;
    idleRef.current = !busy;
    if (activeRef.current) window.dispatchEvent(new CustomEvent('deploy:terminal-busy', { detail: busy }));
  };
  // The busy pill follows the terminal of the server on screen.
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    if (active) window.dispatchEvent(new CustomEvent('deploy:terminal-busy', { detail: !idleRef.current }));
  }, [active]);

  const onReadyRef = useRef(onReady);
  const onUnreadyRef = useRef(onUnready);
  onReadyRef.current = onReady;
  onUnreadyRef.current = onUnready;

  const onDoneRef = useRef<((code: number | null) => void) | null>(null);
  const runCommand = useCallback<RunInTerminal>((cmd, onDone) => {
    const id = shellIdRef.current;
    if (!id || !window.serverOperator || !cmd.trim()) return 'closed';
    if (onDone && !idleRef.current) return 'busy';
    if (onDone && markerSeenRef.current) onDoneRef.current = onDone;
    setBusy(true);
    window.serverOperator.shellWrite({ shellId: id, data: cmd.trim() + '\n' });
    return markerSeenRef.current ? 'sent' : 'untracked';
  }, []);

  useEffect(() => {
    if (!currentServer || !window.serverOperator) {
      onUnreadyRef.current();
      return;
    }
    setConnecting(true);
    setError(null);
    setStatus('connecting');
    const api = window.serverOperator;
    let cancelled = false;
    api
      .openShell({ connection: currentServer, proxy, prompt: terminalPrefs.get().prompt })
      .then((res) => {
        if (cancelled) {
          // closed while still connecting: don't leave the shell running
          if (res.shellId) void api.closeShell({ shellId: res.shellId });
          return;
        }
        setConnecting(false);
        if (!res.ok || !res.shellId) {
          setStatus('closed');
          setError(res.error || 'Failed to open shell');
          onUnreadyRef.current();
          return;
        }
        shellIdRef.current = res.shellId;
        setShellId(res.shellId);
        setStatus('connected');
        onReadyRef.current(runCommand, res.shellId);
      })
      .catch((e) => {
        if (cancelled) return;
        setConnecting(false);
        setStatus('closed');
        setError(e?.message || 'Failed to open shell');
        onUnreadyRef.current();
      });
    return () => {
      cancelled = true;
      const id = shellIdRef.current;
      if (id) {
        try {
          api.closeShell({ shellId: id });
        } catch (_) {}
        shellIdRef.current = null;
        setShellId(null);
      }
      onUnreadyRef.current();
    };
  }, [currentServer?.id, proxy?.enabled, runCommand]);

  // When projectPath changes and we already have a shell, cd to the new path
  const lastCdRef = useRef('');
  useEffect(() => {
    if (!shellId || !projectPath.trim()) return;
    // Coming back to this server with the same path: leave whatever is running alone.
    const cdKey = `${shellId}:${projectPath}`;
    if (lastCdRef.current === cdKey) return;
    lastCdRef.current = cdKey;
    window.serverOperator?.shellWrite({ shellId, data: `${cdCommand(projectPath, currentServer?.connectionType === 'local')}\n` });
  }, [projectPath, shellId]);

  useEffect(() => {
    if (!containerRef.current || !shellId) return;
    const container = containerRef.current;
    const sid = shellId;
    const handle = createTerminal(container, {
      theme: xtermTheme,
      onData: (data) => {
        if (data.includes('\r')) setBusy(true);
        if (window.serverOperator && sid && !disabled) window.serverOperator.shellWrite({ shellId: sid, data });
      },
      onResize: (cols, rows) => void window.serverOperator?.shellResize?.({ shellId: sid, cols, rows }),
    });
    const term = handle.term;
    termRef.current = term;
    // the shell opened at a default size: tell it the real one
    void window.serverOperator?.shellResize?.({ shellId: sid, cols: term.cols, rows: term.rows });
    let tail = '';
    const handler = (e: CustomEvent<{ shellId: string; data: string }>) => {
      if (e.detail.shellId !== sid) return;
      // A marker can arrive in two pieces, so the end of the last one is kept.
      const text = tail + e.detail.data;
      const marks = [...text.matchAll(/\x1b\]777;i;?(\d*)\x07/g)];
      const last = marks[marks.length - 1];
      tail = text.slice(Math.max(last ? last.index + last[0].length : 0, text.length - 16));
      if (last) {
        markerSeenRef.current = true;
        setBusy(false);
        const done = onDoneRef.current;
        onDoneRef.current = null;
        done?.(last[1] ? Number(last[1]) : null);
      }
      term.write(e.detail.data);
    };
    window.addEventListener('shell-output', handler as EventListener);
    return () => {
      setBusy(false);
      onDoneRef.current = null;
      markerSeenRef.current = false;
      window.removeEventListener('shell-output', handler as EventListener);
      termRef.current = null;
      handle.dispose();
    };
  }, [shellId]);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = xtermTheme;
  }, [xtermTheme]);

  // Track when the underlying shell disconnects (network drop, crash, etc.)
  useEffect(() => {
    const handler = (e: CustomEvent<{ shellId: string; status: string }>) => {
      if (e.detail.status === 'closed' && e.detail.shellId === shellIdRef.current) {
        setStatus('closed');
        setConnecting(false);
        onUnreadyRef.current();
      }
    };
    window.addEventListener('shell-status', handler as EventListener);
    return () => window.removeEventListener('shell-status', handler as EventListener);
  }, []);

  const reconnect = useCallback(() => {
    if (!currentServer || !window.serverOperator) return;
    setConnecting(true);
    setError(null);
    setStatus('connecting');
    window.serverOperator
      .openShell({ connection: currentServer, proxy, prompt: terminalPrefs.get().prompt })
      .then((res) => {
        setConnecting(false);
        if (!res.ok || !res.shellId) {
          setStatus('closed');
          setError(res.error || 'Failed to reconnect');
          onUnreadyRef.current();
          return;
        }
        shellIdRef.current = res.shellId;
        setShellId(res.shellId);
        setStatus('connected');
        onReadyRef.current(runCommand, res.shellId);
      })
      .catch((e) => {
        setConnecting(false);
        setStatus('closed');
        setError(e?.message || 'Failed to reconnect');
        onUnreadyRef.current();
      });
  }, [currentServer, proxy, runCommand]);

  if (!currentServer) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-text-muted text-xs font-mono select-none">
        Select a server to initialize terminal session.
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-error text-xs font-mono select-none">
        <div className="text-center break-all max-w-full">{error}</div>
        <Button variant="outline"
          onClick={reconnect}
        >
          Retry Connection
        </Button>
      </div>
    );
  }

  if (connecting) {
    return (
      <div className="flex-1 flex items-center justify-center gap-2 p-6 text-text-secondary text-xs font-mono select-none">
        <Loader2 size={14} className="animate-spin text-accent" />
        Connecting…
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-bg-primary">
      {/* Only worth a line when something is wrong. */}
      {status !== 'connected' && (
        <div className="flex h-[26px] shrink-0 items-center gap-2 border-b border-border px-3 text-xs select-none">
          <Status tone={status === 'connecting' ? 'warning' : 'error'} busy={status === 'connecting'}>{status === 'connecting' ? 'Connecting…' : 'Disconnected'}</Status>
          {status === 'closed' && <Button variant="outline" size="sm" className="ml-auto" onClick={reconnect}>Reconnect</Button>}
        </div>
      )}
      {/* The space is on a wrapper: xterm measures its own container and would count padding as room for text. */}
      <div className="flex min-h-0 flex-1 py-1.5 pl-2.5" style={{ background: xtermTheme.background }}><div ref={containerRef} className="min-h-0 w-full" style={{ minHeight: 120 }} /></div>
    </div>
  );
}
