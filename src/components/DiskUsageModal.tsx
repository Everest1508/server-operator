import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { HardDrive, RefreshCw, X, Trash2, Folder, File, ArrowUp, Lock, Loader2 } from 'lucide-react';
import { Button } from './ui/Button';
import { confirmDialog } from '../utils/confirm';
import { escapeShellSingleQuotes as esc } from '../utils/shellQuote';
import type { ServerConnection, ProxySettings } from '../types';

// Everything goes through runCommand: no new IPC. `$S` = sudo -n unless already root.
const SUDO = 'S=""; [ "$(id -u)" != 0 ] && S="sudo -n"; ';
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
interface Detail { id: string; label: string; sub: string; size: number; lock?: string; cmd?: string; note?: string }
interface Entry { name: string; path: string; size: number; dir: boolean }
interface Item { label: string; path?: string; size: number }
interface Data {
  disk?: { size: number; used: number; avail: number };
  docker: DfRow[];
  logs: Item[];
  journal: number;
  noSudo: boolean;
}

// ponytail: needs docker CLI + (for logs/du) passwordless sudo or root; rows that fail just stay empty
const CLEAN: Record<string, DfRow['clean']> = {
  'Build Cache': { label: 'Prune cache', cmd: 'docker builder prune -af', note: 'Removes unused build cache. Next builds will be slower.' },
  Images: { label: 'Prune unused', cmd: 'docker image prune -f', note: 'Removes dangling (untagged) images only. Tagged images are kept.' },
  Containers: { label: 'Prune stopped', cmd: 'docker container prune -f', note: 'Removes all STOPPED containers.' },
};
// Never offer rm on system paths: anything shallower than 3 levels (/var/log, /home/me) or under these roots.
const PROTECTED = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/proc', '/sbin', '/sys', '/usr', '/run', '/var/lib/docker', '/var/lib/containerd', '/var/lib/postgresql', '/var/lib/mysql'];
const isProtected = (p: string) => p.split('/').filter(Boolean).length < 3 || PROTECTED.some((x) => p === x || p.startsWith(x + '/'));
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
  const [detail, setDetail] = useState<{ type: string; rows: Detail[]; loading: boolean } | null>(null);
  const [browse, setBrowse] = useState<{ path: string; items: Entry[]; loading: boolean }>({ path: '/', items: [], loading: true });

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
    const [df, dock, names, logs, jr] = await Promise.all([
      run("df -B1 / | tail -1 | awk '{print $2,$3,$4}'"),
      run("docker system df --format '{{.Type}}|{{.Size}}|{{.Reclaimable}}' 2>/dev/null"),
      run("docker ps -a --no-trunc --format '{{.ID}} {{.Names}}' 2>/dev/null"),
      run(`${SUDO}$S sh -c 'du -b /var/lib/docker/containers/*/*-json.log 2>/dev/null' | sort -nr | head -8`),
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
      journal: jm ? bytes((jm[1] || jm[2]) + 'B') : 0,
      noSudo: !logs.trim(),
    });
    setLoading(false);
  }, [run]);

  const loadBrowse = useCallback(async (path: string) => {
    setBrowse({ path, items: [], loading: true });
    const q = esc(path);
    const [du, dirs] = await Promise.all([
      run(`${SUDO}$S du -xba --max-depth=1 '${q}' 2>/dev/null | sort -nr | head -80`),
      run(`${SUDO}$S find '${q}' -mindepth 1 -maxdepth 1 -type d 2>/dev/null`),
    ]);
    const dirSet = new Set(dirs.split('\n').filter(Boolean));
    const base = path.replace(/\/$/, '');
    const items = du.split('\n').map((l) => { const i = l.indexOf('\t'); return i < 0 ? null : { size: +l.slice(0, i), path: l.slice(i + 1) }; })
      .filter((e): e is { size: number; path: string } => !!e && e.path !== path && e.path !== base)
      .map((e) => ({ ...e, name: e.path.slice(base.length + 1), dir: dirSet.has(e.path) }));
    setBrowse({ path, items, loading: false });
  }, [run]);

  useEffect(() => { load(); loadBrowse('/'); }, [load, loadBrowse]);

  const loadDetail = useCallback(async (type: string) => {
    setDetail({ type, rows: [], loading: true });
    const first = (t: string) => { const m = /([\d.]+)\s?([kKMGT]?B)/.exec(t); return m ? bytes(m[1] + m[2]) : 0; };
    let rows: Detail[] = [];
    if (type === 'Images') {
      const out = await run("docker images --format '{{.ID}}|{{.Repository}}:{{.Tag}}|{{.Size}}|{{.CreatedSince}}'");
      const used = new Set((await run("docker ps -a --format '{{.Image}}'")).split('\n').filter(Boolean));
      rows = out.split('\n').filter(Boolean).map((l) => { const [id, name, sz, age] = l.split('|'); const inUse = used.has(name) || used.has(id); return { id, label: name === '<none>:<none>' ? `(untagged) ${id}` : name, sub: age, size: first(sz), lock: inUse ? 'In use by a container' : undefined, cmd: `docker rmi ${id}`, note: `Deletes the image ${name}. It is pulled or built again when needed.` }; });
    } else if (type === 'Containers') {
      const out = await run("docker ps -a --size --format '{{.ID}}|{{.Names}}|{{.Status}}|{{.Size}}'");
      rows = out.split('\n').filter(Boolean).map((l) => { const [id, name, status, sz] = l.split('|'); return { id, label: name, sub: status, size: first(sz), lock: /^Up/.test(status) ? 'Running: stop it first' : undefined, cmd: `docker rm ${id}`, note: `Deletes the stopped container ${name}.` }; });
    } else {
      const out = await run('docker system df -v 2>/dev/null');
      const section = (head: string) => { const a = out.split('\n'); const i = a.findIndex((l) => l.startsWith(head)); if (i < 0) return []; const rest = a.slice(i + 3); const end = rest.findIndex((l) => !l.trim()); return rest.slice(0, end < 0 ? undefined : end); };
      if (type === 'Volumes') {
        rows = section('Local Volumes').map((l) => { const [name, links, sz] = l.trim().split(/\s+/); return { id: name, label: name, sub: `${links} container${links === '1' ? '' : 's'} using it`, size: first(sz || ''), lock: links !== '0' ? 'In use by a container' : undefined, cmd: `docker volume rm ${name}`, note: `Deletes the volume ${name} and ALL data inside it (databases, uploads). This cannot be undone.` }; });
      } else {
        rows = section('Build cache').map((l) => { const c = l.trim().split(/\s+/); return { id: c[0], label: c[0], sub: `${c[1]} · ${c.slice(3).join(' ').replace(/\s+\d+\s+(true|false)$/, '')}`, size: first(c.slice(2).join(' ')) }; });
      }
    }
    setDetail({ type, rows: rows.sort((a, b) => b.size - a.size).slice(0, 100), loading: false });
  }, [run]);

  const clean = async (id: string, cmd: string, note: string, title = 'Are you sure you want to delete?') => {
    if (!(await confirmDialog(`${note}\n\n$ ${cmd}`, { title, confirmLabel: 'OK', typeToConfirm: 'confirm' }))) return;
    setBusy(id);
    setMsg('');
    const r = await window.serverOperator.runCommand({ connection: server, command: cmd, proxy: proxy?.enabled ? proxy : undefined }).catch((e) => ({ ok: false, code: 1, error: String(e), stdout: '', stderr: '' }));
    setMsg(r.ok && r.code === 0 ? 'Done.' : `Failed: ${r.error || r.stderr || r.stdout || 'unknown error'}`);
    setBusy('');
    load();
    loadBrowse(browse.path);
    if (detail) loadDetail(detail.type);
  };

  const dockerTotal = data?.docker.reduce((a, r) => a + r.size, 0) || 0;
  const maxLog = Math.max(1, ...(data?.logs.map((l) => l.size) || [0]));
  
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
                        <div key={r.type}>
                        <div className="flex items-center gap-3">
                          <span className={`h-2.5 w-2.5 rounded-sm shrink-0 ${COLORS[i % COLORS.length]}`} />
                          <span className="w-28 text-text-primary">{r.type}</span>
                          <span className="w-20 font-mono text-text-secondary">{fmt(r.size)}</span>
                          <span className="flex-1 text-text-muted">{fmt(r.reclaim)} reclaimable</span>
                          <Button variant="outline" onClick={() => (detail?.type === r.type ? setDetail(null) : loadDetail(r.type))}>{detail?.type === r.type ? 'Hide' : 'Details'}</Button>
                          {r.clean ? (
                            <Button variant="softDestructive" disabled={!!busy || !r.reclaim} onClick={() => clean(r.type, r.clean!.cmd, r.clean!.note)}>
                              <Trash2 size={11} /> {busy === r.type ? '…' : r.clean.label}
                            </Button>
                          ) : <span className="text-text-muted w-[92px] text-right">keep (data)</span>}
                        </div>
                        {detail?.type === r.type && (
                          <div className="mt-2 ml-5 rounded-lg border border-border/30 bg-bg-primary/50 p-3 space-y-1.5 max-h-64 overflow-y-auto">
                            {detail.loading ? <Loader2 size={13} className="animate-spin text-accent" /> : !detail.rows.length ? <p className="text-text-muted">Nothing here.</p> : (() => {
                              const max = Math.max(1, ...detail.rows.map((d) => d.size));
                              return detail.rows.map((d) => (
                                <div key={d.id} className="flex items-center gap-3">
                                  <div className="w-52 min-w-0">
                                    <div className="truncate font-mono text-text-primary" title={d.label}>{d.label}</div>
                                    <div className="truncate text-[10px] text-text-muted">{d.sub}</div>
                                  </div>
                                  <div className="flex-1"><Bar value={d.size} max={max} className={COLORS[data.docker.findIndex((x) => x.type === r.type) % COLORS.length]} /></div>
                                  <span className="w-16 text-right font-mono text-text-secondary">{fmt(d.size)}</span>
                                  {d.cmd ? (d.lock ? (
                                    <span className="w-8 flex justify-center text-text-muted" title={d.lock}><Lock size={12} /></span>
                                  ) : (
                                    <Button variant="softDestructive" disabled={!!busy} title={`Delete ${d.label}`} onClick={() => clean(d.id, d.cmd!, d.note!)}><Trash2 size={11} /></Button>
                                  )) : <span className="w-8" />}
                                </div>
                              ));
                            })()}
                          </div>
                        )}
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
                    <Button variant="softDestructive" disabled={!!busy} onClick={() => clean('all-logs', `${SUDO}$S sh -c "find /var/lib/docker/containers/ -name '*-json.log' -exec truncate -s 0 {} +"`, 'Empties ALL container log files. Containers keep running; old log history is lost.')}>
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
                        <Button variant="softDestructive" disabled={!!busy} onClick={() => clean(l.path!, `${SUDO}$S truncate -s 0 '${esc(l.path!)}'`, `Empties the log of ${l.label}. The container keeps running.`)}>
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
                  <Button variant="softDestructive" disabled={!!busy || !data.journal} onClick={() => clean('journal', `${SUDO}$S journalctl --vacuum-size=200M`, 'Trims systemd journal logs down to 200 MB (oldest first).')}>
                    <Trash2 size={11} /> Trim to 200 MB
                  </Button>
                </div>
              </section>

              <section>
                <h3 className="font-semibold text-text-primary mb-2">Browse files</h3>
                <div className="flex items-center gap-2 mb-2">
                  <Button variant="outline" disabled={browse.path === '/' || browse.loading} onClick={() => loadBrowse(browse.path.replace(/\/[^/]+\/?$/, '') || '/')} title="Up one folder"><ArrowUp size={12} /></Button>
                  <span className="font-mono text-text-primary truncate">{browse.path}</span>
                  {browse.loading && <Loader2 size={13} className="animate-spin text-accent shrink-0" />}
                </div>
                {!browse.loading && !browse.items.length ? <p className="text-text-muted">Nothing to show (empty, or needs root / passwordless sudo).</p> : (
                  <div className="space-y-1.5">
                    {(() => {
                      const max = Math.max(1, ...browse.items.map((e) => e.size));
                      return browse.items.map((e) => (
                        <div key={e.path} className="flex items-center gap-3">
                          <button type="button" disabled={!e.dir || browse.loading} onClick={() => loadBrowse(e.path)} className={`flex items-center gap-2 w-48 min-w-0 text-left ${e.dir ? 'cursor-pointer hover:text-accent' : 'cursor-default'} text-text-primary`} title={e.path}>
                            {e.dir ? <Folder size={13} className="text-accent shrink-0" /> : <File size={13} className="text-text-muted shrink-0" />}
                            <span className="truncate font-mono">{e.name}</span>
                          </button>
                          <div className="flex-1"><Bar value={e.size} max={max} className={e.dir ? 'bg-accent' : 'bg-text-muted'} /></div>
                          <span className="w-16 text-right font-mono text-text-secondary">{fmt(e.size)}</span>
                          {isProtected(e.path) ? (
                            <span className="w-8 flex justify-center text-text-muted" title="Protected system path"><Lock size={12} /></span>
                          ) : (
                            <Button variant="softDestructive" disabled={!!busy || browse.loading} title={`Delete ${e.name}`}
                              onClick={() => clean(e.path, `${SUDO}$S rm -rf -- '${esc(e.path)}'`, e.dir ? `Deletes the folder ${e.path} and everything inside it. This cannot be undone.` : `Deletes the file ${e.path}. This cannot be undone.`, `Delete ${e.dir ? 'folder' : 'file'}?`)}>
                              <Trash2 size={11} />
                            </Button>
                          )}
                        </div>
                      ));
                    })()}
                    <p className="text-text-muted pt-1">System folders are locked. Use the Docker buttons above for /var/lib/docker.</p>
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
