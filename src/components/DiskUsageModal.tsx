import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { HardDrive, RefreshCw, X, Trash2 } from 'lucide-react';
import { Button } from './ui/Button';
import { confirmDialog } from '../utils/confirm';
import { escapeShellSingleQuotes as esc } from '../utils/shellQuote';
import type { ServerConnection, ProxySettings } from '../types';

// Everything goes through runCommand: no new IPC. `$S` = sudo -n unless already root.
const S = 'S=""; [ "$(id -u)" != 0 ] && S="sudo -n"; ';
const UNITS: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
const bytes = (s: string) => {
  const m = /^([\d.]+)\s*([kKMGT]?B)/.exec(s.trim());
  return m ? parseFloat(m[1]) * (UNITS[m[2].toUpperCase()] ?? 1) : 0;
};
const fmt = (n: number) => {
  if (n < 1e3) return `${Math.round(n)} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  while (n >= 1e3 && i < 3) { n /= 1e3; i++; }
  return `${n.toFixed(n >= 100 ? 0 : 1)} ${u[i]}`;
};

interface DfRow { type: string; size: number; reclaim: number; clean?: { label: string; cmd: string; note: string } }
interface Item { label: string; path?: string; size: number }
interface Data {
  disk?: { size: number; used: number; avail: number };
  docker: DfRow[];
  logs: Item[];
  dirs: Item[];
  journal: number;
  noSudo: boolean;
}

// ponytail: needs docker CLI + (for logs/du) passwordless sudo or root; rows that fail just stay empty
const CLEAN: Record<string, DfRow['clean']> = {
  'Build Cache': { label: 'Prune cache', cmd: 'docker builder prune -af', note: 'Removes unused build cache. Next builds will be slower.' },
  Images: { label: 'Prune unused', cmd: 'docker image prune -f', note: 'Removes dangling (untagged) images only. Tagged images are kept.' },
  Containers: { label: 'Prune stopped', cmd: 'docker container prune -f', note: 'Removes all STOPPED containers.' },
};
const COLORS = ['bg-accent', 'bg-warning', 'bg-success', 'bg-error', 'bg-text-muted'];

function Bar({ value, max, className = 'bg-accent' }: { value: number; max: number; className?: string }) {
  return (
    <div className="h-2 w-full rounded-full bg-bg-tertiary overflow-hidden">
      <div className={`h-full rounded-full ${className}`} style={{ width: `${max ? Math.max(1, (value / max) * 100) : 0}%` }} />
    </div>
  );
}

export function DiskUsageModal({ server, proxy, onClose }: { server: ServerConnection; proxy?: ProxySettings; onClose: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const run = useCallback(
    (command: string) =>
      window.serverOperator
        .runCommand({ connection: server, command, proxy: proxy?.enabled ? proxy : undefined })
        .then((r) => (r.ok ? r.stdout || '' : ''))
        .catch(() => ''),
    [server, proxy],
  );

  const load = useCallback(async () => {
    setLoading(true);
    const [df, dock, names, logs, dirs, jr] = await Promise.all([
      run("df -B1 / | tail -1 | awk '{print $2,$3,$4}'"),
      run("docker system df --format '{{.Type}}|{{.Size}}|{{.Reclaimable}}' 2>/dev/null"),
      run("docker ps -a --no-trunc --format '{{.ID}} {{.Names}}' 2>/dev/null"),
      run(`${S}$S sh -c 'du -b /var/lib/docker/containers/*/*-json.log 2>/dev/null' | sort -nr | head -8`),
      run(`${S}$S du -xbd1 / 2>/dev/null | sort -nr | sed -n '2,9p'`),
      run('journalctl --disk-usage 2>/dev/null'),
    ]);
    const [size, used, avail] = df.trim().split(/\s+/).map(Number);
    const idName = new Map(names.split('\n').filter(Boolean).map((l) => [l.split(' ')[0], l.split(' ')[1]]));
    const parse = (t: string) => t.split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 2 && !isNaN(+p[0]));
    const jm = /([\d.]+[KMGT])\s*in the file system|take up ([\d.]+[KMGT])/i.exec(jr);
    setData({
      disk: size ? { size, used, avail } : undefined,
      docker: dock.split('\n').filter(Boolean).map((l) => {
        const [type, sz, rec] = l.split('|');
        return { type, size: bytes(sz), reclaim: bytes(rec || ''), clean: CLEAN[type] };
      }),
      logs: parse(logs).map(([sz, path]) => ({ size: +sz, path, label: idName.get(path.split('/')[4]) || path.split('/')[4]?.slice(0, 12) || path })),
      dirs: parse(dirs).map(([sz, path]) => ({ size: +sz, path, label: path })),
      journal: jm ? bytes((jm[1] || jm[2]) + 'B') : 0,
      noSudo: !logs.trim() && !dirs.trim(),
    });
    setLoading(false);
  }, [run]);

  useEffect(() => { load(); }, [load]);

  const clean = async (id: string, cmd: string, note: string) => {
    if (!(await confirmDialog(`${note}\n\n$ ${cmd}`, { title: 'Free disk space?', confirmLabel: 'Clean' }))) return;
    setBusy(id);
    setMsg('');
    const r = await window.serverOperator.runCommand({ connection: server, command: cmd, proxy: proxy?.enabled ? proxy : undefined }).catch((e) => ({ ok: false, code: 1, error: String(e), stdout: '', stderr: '' }));
    setMsg(r.ok && r.code === 0 ? 'Done.' : `Failed: ${r.error || r.stderr || r.stdout || 'unknown error'}`);
    setBusy('');
    load();
  };

  const dockerTotal = data?.docker.reduce((a, r) => a + r.size, 0) || 0;
  const maxLog = Math.max(1, ...(data?.logs.map((l) => l.size) || [0]));
  const maxDir = Math.max(1, ...(data?.dirs.map((l) => l.size) || [0]));

  return createPortal(
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-6" onClick={onClose}>
      <div className="w-full max-w-3xl h-[85vh] rounded-2xl border border-border/40 bg-bg-secondary shadow-2xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-border/20 shrink-0">
          <span className="text-xs font-semibold text-text-primary flex items-center gap-2">
            <HardDrive size={15} className="text-accent" /> Disk usage · {server.name}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={load} disabled={loading} title="Refresh"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} /></Button>
            <Button variant="ghost" onClick={onClose} title="Close"><X size={14} /></Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
          {!data ? <p className="text-text-muted">Measuring…</p> : (
            <>
              {msg && <p className={msg === 'Done.' ? 'text-success' : 'text-error'}>{msg}</p>}

              {data.disk && (
                <section>
                  <h3 className="font-semibold text-text-primary mb-2">Disk (/)</h3>
                  <Bar value={data.disk.used} max={data.disk.size} className={data.disk.used / data.disk.size > 0.85 ? 'bg-error' : data.disk.used / data.disk.size > 0.7 ? 'bg-warning' : 'bg-accent'} />
                  <p className="mt-1 text-text-secondary">{fmt(data.disk.used)} used of {fmt(data.disk.size)} · {fmt(data.disk.avail)} free ({Math.round((data.disk.used / data.disk.size) * 100)}%)</p>
                </section>
              )}

              <section>
                <h3 className="font-semibold text-text-primary mb-2">Docker {dockerTotal ? `· ${fmt(dockerTotal)}` : ''}</h3>
                {!data.docker.length ? <p className="text-text-muted">Docker not available on this server.</p> : (
                  <>
                    <div className="flex h-3 w-full rounded-full overflow-hidden bg-bg-tertiary mb-3">
                      {data.docker.map((r, i) => <div key={r.type} className={COLORS[i % COLORS.length]} style={{ width: `${(r.size / (dockerTotal || 1)) * 100}%` }} title={`${r.type} ${fmt(r.size)}`} />)}
                    </div>
                    <div className="space-y-2">
                      {data.docker.map((r, i) => (
                        <div key={r.type} className="flex items-center gap-3">
                          <span className={`h-2.5 w-2.5 rounded-sm shrink-0 ${COLORS[i % COLORS.length]}`} />
                          <span className="w-28 text-text-primary">{r.type}</span>
                          <span className="w-20 font-mono text-text-secondary">{fmt(r.size)}</span>
                          <span className="flex-1 text-text-muted">{fmt(r.reclaim)} reclaimable</span>
                          {r.clean ? (
                            <Button variant="softDestructive" disabled={!!busy || !r.reclaim} onClick={() => clean(r.type, r.clean!.cmd, r.clean!.note)}>
                              <Trash2 size={11} /> {busy === r.type ? '…' : r.clean.label}
                            </Button>
                          ) : <span className="text-text-muted w-[92px] text-right">keep (data)</span>}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>

              <section>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-semibold text-text-primary">Biggest container logs</h3>
                  {data.logs.length > 0 && (
                    <Button variant="softDestructive" disabled={!!busy} onClick={() => clean('all-logs', `${S}$S sh -c "find /var/lib/docker/containers/ -name '*-json.log' -exec truncate -s 0 {} +"`, 'Empties ALL container log files. Containers keep running; old log history is lost.')}>
                      <Trash2 size={11} /> Truncate all
                    </Button>
                  )}
                </div>
                {!data.logs.length ? <p className="text-text-muted">{data.noSudo ? 'No access: needs root or passwordless sudo.' : 'No container logs found.'}</p> : (
                  <div className="space-y-2">
                    {data.logs.map((l) => (
                      <div key={l.path} className="flex items-center gap-3">
                        <span className="w-36 truncate text-text-primary" title={l.path}>{l.label}</span>
                        <div className="flex-1"><Bar value={l.size} max={maxLog} className="bg-warning" /></div>
                        <span className="w-16 text-right font-mono text-text-secondary">{fmt(l.size)}</span>
                        <Button variant="softDestructive" disabled={!!busy} onClick={() => clean(l.path!, `${S}$S truncate -s 0 '${esc(l.path!)}'`, `Empties the log of ${l.label}. The container keeps running.`)}>
                          <Trash2 size={11} />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-semibold text-text-primary">System journal {data.journal ? `· ${fmt(data.journal)}` : ''}</h3>
                  <Button variant="softDestructive" disabled={!!busy || !data.journal} onClick={() => clean('journal', `${S}$S journalctl --vacuum-size=200M`, 'Trims systemd journal logs down to 200 MB (oldest first).')}>
                    <Trash2 size={11} /> Trim to 200 MB
                  </Button>
                </div>
              </section>

              <section>
                <h3 className="font-semibold text-text-primary mb-2">Largest top-level folders</h3>
                {!data.dirs.length ? <p className="text-text-muted">No access: needs root or passwordless sudo.</p> : (
                  <div className="space-y-2">
                    {data.dirs.map((d) => (
                      <div key={d.path} className="flex items-center gap-3">
                        <span className="w-36 truncate font-mono text-text-primary">{d.label}</span>
                        <div className="flex-1"><Bar value={d.size} max={maxDir} /></div>
                        <span className="w-16 text-right font-mono text-text-secondary">{fmt(d.size)}</span>
                      </div>
                    ))}
                    <p className="text-text-muted pt-1">Never delete under /var/lib/docker/volumes or /var/lib/containerd by hand: use the Docker buttons above.</p>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
