import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Pause, Play, Trash2, Download, ScrollText, Crosshair, X, RefreshCw, Plus } from 'lucide-react';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { EmptyState } from './ui/EmptyState';
import type { Level } from '../utils/logParse';
import { LevelFilter, LogRows, countLevels, saveLines, sourceColor as color } from '../logs/LogRows';
import { useLogBuffer } from '../logs/useLogBuffer';
import { escapeShellSingleQuotes as esc } from '../utils/shellQuote';
import { Section } from './ui/view';
import type { ServerConnection, ProxySettings } from '../types';

type Kind = 'docker' | 'systemd' | 'file';
interface Source { key: string; kind: Kind; name: string }

const COMMANDS: Record<Kind, (n: string) => string> = {
  docker: (n) => `__DOCKER__ logs -f --tail 200 --timestamps '${esc(n)}' 2>&1`,
  systemd: (n) => `journalctl -u '${esc(n)}' -f -n 200 -o short-iso --no-pager 2>&1`,
  file: (n) => `tail -n 200 -F '${esc(n)}' 2>&1`,
};
const KIND_LABEL: Record<Kind, string> = { docker: 'Containers', systemd: 'Services', file: 'Log files' };
const srcKey = (kind: Kind, name: string) => `${kind}:${name}`;

export function LogsView({ currentServer, proxy }: { currentServer?: ServerConnection | null; proxy?: ProxySettings }) {
  const [available, setAvailable] = useState<Source[]>([]);
  const [live, setLive] = useState<Record<string, string>>({}); // source key -> streamId
  const [loadingSources, setLoadingSources] = useState(false);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const { entries, addLines, clear } = useLogBuffer(paused);
  const [search, setSearch] = useState('');
  const [regex, setRegex] = useState(false);
  const [exclude, setExclude] = useState('');
  const [levels, setLevels] = useState<Record<Level, boolean>>({ error: true, warn: true, info: true, debug: true });
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [trace, setTrace] = useState('');
  const [customPath, setCustomPath] = useState('');

  const streams = useRef<Record<string, string>>({}); // streamId -> source key

  useEffect(() => {
    const onData = (e: Event) => {
      const { streamId, data } = (e as CustomEvent).detail || {};
      const src = streams.current[streamId];
      if (src) addLines(src, String(data));
    };
    const onEnd = (e: Event) => {
      const { streamId } = (e as CustomEvent).detail || {};
      const src = streams.current[streamId];
      if (!src) return;
      delete streams.current[streamId];
      setLive((l) => { const n = { ...l }; delete n[src]; return n; });
    };
    window.addEventListener('compose-logs-data', onData);
    window.addEventListener('compose-logs-stream-ended', onEnd);
    return () => {
      window.removeEventListener('compose-logs-data', onData);
      window.removeEventListener('compose-logs-stream-ended', onEnd);
    };
  }, [addLines]);

  const stopAll = useCallback(() => {
    Object.keys(streams.current).forEach((id) => window.serverOperator.stopComposeLogsStream({ streamId: id }));
    streams.current = {};
    setLive({});
  }, []);

  // new server: drop everything
  useEffect(() => {
    stopAll();
    clear();
    setAvailable([]);
    setError('');
    setTrace('');
    return stopAll;
  }, [currentServer?.id, stopAll, clear]);

  const discover = async () => {
    if (!currentServer) return;
    setLoadingSources(true);
    setError('');
    const run = (command: string) => window.serverOperator.runCommand({ connection: currentServer, command, proxy: proxy?.enabled ? proxy : undefined }).catch(() => null);
    const lines = (r: Awaited<ReturnType<typeof run>>) => (r?.stdout || '').split('\n').map((s) => s.trim()).filter(Boolean);
    try {
      const [docker, sd, files] = await Promise.all([
        window.serverOperator.getDockerPs({ connection: currentServer, proxy: proxy?.enabled ? proxy : undefined }).catch(() => null),
        run("systemctl list-units --type=service --state=running --no-legend --plain 2>/dev/null | awk '{print $1}'"),
        run('ls /var/log/nginx/*.log /var/log/syslog /var/log/auth.log /var/log/messages 2>/dev/null; ls /var/log/*.log 2>/dev/null | head -20'),
      ]);
      const containers = ((docker?.containers || []) as { Names?: string; State?: string }[]).filter((c) => c.Names && (!c.State || c.State === 'running'));
      const list: Source[] = [
        ...containers.map((c) => ({ key: srcKey('docker', c.Names!), kind: 'docker' as Kind, name: c.Names! })),
        ...lines(sd).map((n) => ({ key: srcKey('systemd', n), kind: 'systemd' as Kind, name: n })),
        ...[...new Set(lines(files))].map((n) => ({ key: srcKey('file', n), kind: 'file' as Kind, name: n })),
      ];
      setAvailable((prev) => [...list, ...prev.filter((p) => !list.some((l) => l.key === p.key))]);
      if (!list.length) setError('Nothing found. Add a log file path below, or check that Docker/systemd are available on this server.');
    } finally {
      setLoadingSources(false);
    }
  };
  useEffect(() => { if (currentServer) discover(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [currentServer?.id]);

  const toggleSource = async (s: Source) => {
    if (!currentServer) return;
    if (live[s.key]) {
      window.serverOperator.stopComposeLogsStream({ streamId: live[s.key] });
      delete streams.current[live[s.key]];
      setLive((l) => { const n = { ...l }; delete n[s.key]; return n; });
      return;
    }
    const streamId = `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    streams.current[streamId] = s.name;
    setLive((l) => ({ ...l, [s.key]: streamId }));
    const r = await window.serverOperator.startLogStream({ streamId, connection: currentServer, command: COMMANDS[s.kind](s.name), proxy: proxy?.enabled ? proxy : undefined });
    if (!r.ok) {
      delete streams.current[streamId];
      setLive((l) => { const n = { ...l }; delete n[s.key]; return n; });
      setError(`${s.name}: ${r.error || 'could not start'}`);
    }
  };

  const addCustom = () => {
    const p = customPath.trim();
    if (!p) return;
    const s: Source = { key: srcKey('file', p), kind: 'file', name: p };
    setAvailable((a) => (a.some((x) => x.key === s.key) ? a : [...a, s]));
    setCustomPath('');
    toggleSource(s);
  };

  /* ---------- filtering ---------- */
  const searchRe = useMemo(() => {
    if (!search) return null;
    try { return new RegExp(regex ? search : search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'); } catch { return null; }
  }, [search, regex]);
  const excludeRe = useMemo(() => {
    if (!exclude.trim()) return null;
    try { return new RegExp(exclude, 'i'); } catch { return null; }
  }, [exclude]);
  const badRegex = (regex && search && !searchRe) || (exclude.trim() && !excludeRe);

  const shownAll = useMemo(() => entries.filter((e) => {
    if (!levels[e.level] || hidden.has(e.src)) return false;
    const full = e.extra.length ? `${e.text}\n${e.extra.join('\n')}` : e.text;
    if (trace && !full.includes(trace)) return false;
    if (excludeRe && excludeRe.test(e.text)) return false;
    if (searchRe) { searchRe.lastIndex = 0; if (!searchRe.test(full)) return false; }
    return true;
  }), [entries, levels, hidden, trace, excludeRe, searchRe]);

  const counts = useMemo(() => countLevels(entries), [entries]);

  if (!currentServer) {
    return <div className="flex-1 flex bg-bg-primary"><EmptyState icon={ScrollText} title="Connect to a server" message="Pick a server to tail its container, service and file logs in one place." /></div>;
  }

  const srcNames = [...new Set(entries.map((e) => e.src))];
  const grouped = (['docker', 'systemd', 'file'] as Kind[]).map((k) => ({ k, items: available.filter((s) => s.kind === k) })).filter((g) => g.items.length);

  return (
    <div className="flex-1 flex min-h-0 bg-bg-primary">
      {/* Sources */}
      <div className="w-60 shrink-0 border-r border-border bg-bg-secondary flex flex-col min-h-0">
        <div className="flex-1 overflow-y-auto">
          {grouped.map((g, n) => (
            <Section key={g.k} id={`logs-${g.k}`} title={KIND_LABEL[g.k]} count={g.items.length} flush actions={n === 0 ? <button type="button" className="wb-icon-btn" onClick={discover} disabled={loadingSources} title="Look for sources again" aria-label="Look for log sources again"><RefreshCw size={12} className={loadingSources ? 'animate-spin' : ''} /></button> : undefined}>
              {g.items.map((s) => (
                <label key={s.key} className="wb-list-row cursor-pointer" title={s.name}>
                  <input type="checkbox" checked={!!live[s.key]} onChange={() => toggleSource(s)} className="size-3.5" />
                  <span className="truncate">{s.kind === 'file' ? s.name.replace(/^\/var\/log\//, '') : s.name}</span>
                  {/* The colour names the source in the log, so it only matters once the source is on. */}
                  {live[s.key] && <span className="end size-2 rounded-full" style={{ background: color(s.name) }} />}
                </label>
              ))}
            </Section>
          ))}
          {!grouped.length && !loadingSources && <p className="text-[12px] text-text-muted px-2 py-2">No sources yet.</p>}
          {error && <p className="text-[12px] text-warning px-2 py-2 break-words">{error}</p>}
        </div>
        <div className="p-2 border-t border-border flex gap-1.5">
          <Input size="sm" placeholder="/path/to/app.log" value={customPath} onChange={(e) => setCustomPath(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCustom()} className="font-mono" />
          <Button size="sm" variant="outline" aria-label="Follow this file" onClick={addCustom} disabled={!customPath.trim()} title="Tail this file"><Plus size={12} /></Button>
        </div>
      </div>

      {/* Viewer */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-bg-secondary px-2 py-1">
          <Input size="sm" placeholder="Search" aria-label="Search the logs" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-16 max-w-52 flex-1" />
          <button type="button" onClick={() => setRegex((r) => !r)} aria-pressed={regex} aria-label="Regular expression" title="Treat the search as a regular expression" className="wb-icon-btn font-mono">.*</button>
          <Input size="sm" placeholder="Hide lines matching" aria-label="Hide lines matching a regular expression" title="A regular expression" value={exclude} onChange={(e) => setExclude(e.target.value)} className="min-w-16 max-w-44 flex-1" />
          {badRegex && <span className="text-xs text-error">Not a valid expression</span>}
          <LevelFilter levels={levels} onChange={setLevels} counts={counts} />
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            <button type="button" className="wb-icon-btn" aria-pressed={paused} onClick={() => setPaused((p) => !p)} title={paused ? 'Resume' : 'Pause'} aria-label={paused ? 'Resume' : 'Pause'}>{paused ? <Play size={13} /> : <Pause size={13} />}</button>
            <button type="button" className="wb-icon-btn" onClick={() => saveLines(shownAll)} disabled={!shownAll.length} title="Save the lines you see to a file" aria-label="Save to a file"><Download size={13} /></button>
            <button type="button" className="wb-icon-btn" onClick={clear} title="Clear the screen" aria-label="Clear the screen"><Trash2 size={13} /></button>
          </span>
        </div>
        {(trace || srcNames.length > 0) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-1">
            {trace && (
              <span className="inline-flex items-center gap-1.5 text-[12px] bg-accent/15 text-accent rounded-lg px-2 py-1">
                <Crosshair size={11} /> Tracing <span className="font-mono">{trace.length > 28 ? `${trace.slice(0, 28)}…` : trace}</span> across all sources
                <button type="button" onClick={() => setTrace('')}><X size={11} /></button>
              </span>
            )}
            {srcNames.map((n) => (
              <button
                key={n}
                type="button"
                title="Show or hide this source"
                onClick={() => setHidden((h) => { const x = new Set(h); if (x.has(n)) x.delete(n); else x.add(n); return x; })}
                className={`inline-flex items-center gap-1.5 text-[12px] rounded-lg px-2 py-0.5 border border-border/30 ${hidden.has(n) ? 'opacity-40 line-through' : ''}`}
              >
                <span className="size-2 rounded-full" style={{ background: color(n) }} />{n.replace(/^\/var\/log\//, '')}
              </button>
            ))}
            {!trace && entries.length > 0 && <span className="text-[12px] text-text-muted ml-auto">Tip: click a highlighted ID or IP to follow it across every source.</span>}
          </div>
        )}

        <LogRows entries={shownAll} total={entries.length} paused={paused} search={searchRe} onTrace={setTrace}
          empty={<EmptyState className="font-sans" icon={ScrollText} title="Pick something to watch" message="Tick a container, service or log file on the left. New lines appear here as they are written." />} />
      </div>
    </div>
  );
}
