import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, ShieldCheck, RefreshCw, Copy, Check, Play, AlertTriangle, Info, CircleCheck } from 'lucide-react';
import { Message, Status, type Tone } from './ui/view';
import type { ServerConnection, ProxySettings } from '../types';
import { Button } from './ui/Button';
import { confirmDialog } from '../utils/confirm';
import { analyzeScan, buildScanCommand, parseScan, type Finding, type Severity } from '../utils/securityScan';

interface SecurityScanProps {
  currentServer: ServerConnection;
  proxy?: ProxySettings;
}

interface StoredScan {
  at: string;
  findings: Finding[];
}

const storageKey = (serverId: string) => `serop-security-scan:${serverId}`;

const SEVERITY_STYLE: Record<Severity, { label: string; icon: JSX.Element }> = {
  critical: { label: 'Critical', icon: <ShieldAlert size={14} className="text-error shrink-0" /> },
  warning: { label: 'Warning', icon: <AlertTriangle size={14} className="text-warning shrink-0" /> },
  info: { label: 'Info', icon: <Info size={14} className="text-accent shrink-0" /> },
  ok: { label: 'OK', icon: <CircleCheck size={14} className="text-success shrink-0" /> },
};

const SEVERITY_TONE: Record<Severity, Tone> = { critical: 'error', warning: 'warning', info: 'accent', ok: 'success' };

function loadStored(serverId: string): StoredScan | null {
  try {
    const raw = localStorage.getItem(storageKey(serverId));
    return raw ? (JSON.parse(raw) as StoredScan) : null;
  } catch {
    return null;
  }
}

export function SecurityScan({ currentServer, proxy }: SecurityScanProps) {
  const [scan, setScan] = useState<StoredScan | null>(() => loadStored(currentServer.id));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [fixMsg, setFixMsg] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setScan(loadStored(currentServer.id));
    setError(null);
    setFixMsg(null);
  }, [currentServer.id]);

  const runScan = useCallback(async () => {
    if (!window.serverOperator) return;
    setLoading(true);
    setError(null);
    setFixMsg(null);
    try {
      const res = await window.serverOperator.runCommand({
        connection: currentServer,
        command: buildScanCommand(),
        proxy: proxy?.enabled ? proxy : undefined,
      });
      const out = res.stdout || '';
      if (!res.ok || !out.includes('SEROP_SCAN 1')) {
        throw new Error(res.error || res.stderr || 'The scan script did not run. Is this a Linux server with a POSIX shell?');
      }
      const next: StoredScan = { at: new Date().toISOString(), findings: analyzeScan(parseScan(out)) };
      setScan(next);
      try { localStorage.setItem(storageKey(currentServer.id), JSON.stringify(next)); } catch { /* storage full or blocked */ }
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [currentServer, proxy]);

  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch { /* clipboard blocked */ }
  };

  const applyFix = async (f: Finding) => {
    if (!f.runFix || !window.serverOperator) return;
    if (!await confirmDialog(`${f.runFix.confirm}\n\nThis runs:\n${f.runFix.command}`, { confirmLabel: f.runFix.label })) return;
    setFixing(f.id);
    setFixMsg(null);
    try {
      const res = await window.serverOperator.runCommand({
        connection: currentServer,
        command: `${f.runFix.command} 2>&1`,
        proxy: proxy?.enabled ? proxy : undefined,
      });
      const text = (res.stdout || res.stderr || res.error || '').trim();
      if (res.ok && (res.code ?? 0) === 0) {
        setFixMsg({ id: f.id, ok: true, text: text || 'Done. Run the check again to confirm.' });
      } else {
        const sudoHint = /password is required|a terminal is required/i.test(text) ? ' This needs passwordless sudo. Run it in a terminal instead.' : '';
        setFixMsg({ id: f.id, ok: false, text: (text || `Exit ${res.code}`) + sudoHint });
      }
    } finally {
      setFixing(null);
    }
  };

  const counts = (scan?.findings || []).reduce<Record<Severity, number>>(
    (acc, f) => ({ ...acc, [f.severity]: acc[f.severity] + 1 }),
    { critical: 0, warning: 0, info: 0, ok: 0 },
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4 select-none">
        <div>
          <p className="wb-note max-w-2xl">
            Looks for databases open to the internet, missing or weak passwords, signs of a crypto miner, password SSH logins and a disabled firewall. The check only reads; nothing on the server changes unless you run a fix.
          </p>
        </div>
        <Button size="sm" onClick={runScan} disabled={loading}>
          {loading ? <RefreshCw size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
          {scan ? 'Run again' : 'Run check'}
        </Button>
      </div>

      {error && <Message>{error}</Message>}

      {loading && !scan && (
        <div className="flex items-center justify-center py-10 gap-2 text-text-muted text-xs select-none">
          <RefreshCw size={14} className="animate-spin text-accent" />
          Checking the server. This takes 5 to 30 seconds, depending on how many containers it runs.
        </div>
      )}

      {!scan && !loading && !error && (
        <div className="flex flex-col items-center justify-center py-12 gap-3 text-text-muted select-none">
          <ShieldCheck size={22} />
          <p className="text-xs">Run the check to see how exposed this server is.</p>
        </div>
      )}

      {scan && (
        <>
          <div className="flex flex-wrap items-center gap-4 text-xs select-none">
            {(['critical', 'warning', 'info'] as const).map((s) => (
              <Status key={s} tone={SEVERITY_TONE[s]}>{counts[s]} {SEVERITY_STYLE[s].label.toLowerCase()}</Status>
            ))}
            <span className="text-[12px] text-text-muted ml-1">Last checked {new Date(scan.at).toLocaleString()}</span>
          </div>

          <div className="-mx-3 border-t border-border">
            {scan.findings.map((f) => {
              const st = SEVERITY_STYLE[f.severity];
              return (
                <div key={f.id} className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
                  <div className="flex items-start gap-2">
                    {st.icon}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-text-primary break-words">{f.title}</span>
                        <span className="text-xs text-text-muted">{f.category}</span>
                      </div>
                      <p className="text-xs text-text-secondary mt-1.5 leading-relaxed whitespace-pre-wrap break-words select-text">{f.detail}</p>
                    </div>
                  </div>

                  {f.fix && (
                    <div className="relative">
                      <pre className="text-[12px] font-mono bg-bg-tertiary/60 border border-border/20 rounded-lg p-3 pr-10 whitespace-pre-wrap break-words text-text-secondary select-text">{f.fix}</pre>
                      <button
                        type="button"
                        aria-label="Copy fix"
                        title="Copy"
                        onClick={() => copy(f.id, f.fix!)}
                        className="absolute top-2 right-2 p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-bg-tertiary cursor-pointer"
                      >
                        {copied === f.id ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                      </button>
                    </div>
                  )}

                  {f.runFix && (
                    <div className="flex items-center gap-2">
                      <Button variant="softDestructive" size="sm" onClick={() => applyFix(f)} disabled={fixing === f.id}>
                        {fixing === f.id ? <RefreshCw size={11} className="animate-spin" /> : <Play size={11} />}
                        {f.runFix.label}
                      </Button>
                    </div>
                  )}

                  {fixMsg?.id === f.id && (
                    <Message tone={fixMsg.ok ? 'success' : 'error'}>{fixMsg.text}</Message>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
