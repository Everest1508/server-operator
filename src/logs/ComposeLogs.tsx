import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Ellipsis, Layers, Loader2, Pause, Play, Plus, RefreshCw, ScrollText, Trash2 } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Input } from '../components/ui/Input';
import { Message, Section, Status } from '../components/ui/view';
import { Select } from '../components/Select';
import { showMenu } from '../workbench/Menu';
import type { DockerContainer, ProxySettings, ServerConnection } from '../types';
import type { Level } from '../utils/logParse';
import { LevelFilter, LogRows, countLevels, saveLines } from './LogRows';
import { useLogBuffer } from './useLogBuffer';

interface Service { name: string; running: boolean }
interface Project {
  key: string;
  title: string;
  /** Full path or folder, for the tooltip. */
  where: string;
  services: Service[];
  /** Added by hand and not recognised among the containers, so it is read by this path. */
  path?: string;
  error?: string;
}
interface Choice { project: string; service: string }

const clean = (path: string) => path.replace(/\/+$/, '');
const lastPart = (path: string) => clean(path).split(/[\\/]/).pop() || path;
/** Compose allows nothing else in these names, so they need no quoting. */
const PLAIN = /^[\w.-]+$/;

/** Compose projects as their containers describe them: no compose file has to be found or read. */
function projectsOf(containers: DockerContainer[]): (Project & { files: string[] })[] {
  const found = new Map<string, Project & { files: string[] }>();
  for (const c of containers) {
    const labels = Object.fromEntries((c.Labels ?? '').split(',').map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
    const name = labels['com.docker.compose.project'];
    const service = labels['com.docker.compose.service'];
    if (!name || !service || !PLAIN.test(name) || !PLAIN.test(service)) continue;
    const where = clean(labels['com.docker.compose.project.working_dir'] ?? '');
    const project = found.get(name) ?? { key: `name:${name}`, title: name, where, services: [], files: [where, labels['com.docker.compose.project.config_files'] ?? ''] };
    found.set(name, project);
    const running = c.State ? c.State === 'running' : /^up/i.test(c.Status ?? '');
    const known = project.services.find((s) => s.name === service);
    if (known) known.running ||= running; else project.services.push({ name: service, running });
  }
  for (const p of found.values()) p.services.sort((a, b) => a.name.localeCompare(b.name));
  return [...found.values()].sort((a, b) => Number(b.services.some((s) => s.running)) - Number(a.services.some((s) => s.running)) || a.title.localeCompare(b.title));
}

/** `web-1  | text`: compose writes the container in front of every line. */
const splitLine = (line: string): [string, string] => { const m = line.match(/^([\w.-]+)\s+\| ?(.*)$/); return m ? [m[1], m[2]] : ['compose', line]; };

/** Live logs of one compose project or one of its services. Give it the server's id as key: leaving the server stops the stream. */
export function ComposeLogs({ server, proxy, containers, loading, onRefresh, paths, onAddPath, onRemovePath }: {
  server: ServerConnection;
  proxy: ProxySettings;
  containers: DockerContainer[];
  loading: boolean;
  onRefresh: () => void;
  paths: string[];
  onAddPath: (path: string) => void;
  onRemovePath: (path: string) => void;
}) {
  const locked = !!server.projectLock;
  const activeProxy = proxy.enabled ? proxy : undefined;
  const [choice, setChoice] = useState<Choice | null>(null);
  const [state, setState] = useState<'connecting' | 'live' | 'ended'>('connecting');
  const [error, setError] = useState('');
  const [tail, setTail] = useState(200);
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState('');
  const [levels, setLevels] = useState<Record<Level, boolean>>({ error: true, warn: true, info: true, debug: true });
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [byPath, setByPath] = useState<Record<string, { services: Service[]; error?: string }>>({});
  const { entries, addLines, clear } = useLogBuffer(paused);

  // A project connection may only look at its own folder, so there the containers of others stay out of it.
  const known = useMemo(() => (locked ? [] : projectsOf(containers)), [containers, locked]);
  const unknown = paths.filter((p) => !known.some((k) => k.files.some((f) => f.split(',').map(clean).includes(clean(p)))));
  const projects: Project[] = [...known, ...unknown.map((p) => ({ key: `path:${p}`, title: lastPart(p), where: p, path: p, services: byPath[p]?.services ?? [], error: byPath[p]?.error }))];

  const readPath = useCallback(async (path: string) => {
    const r = await window.serverOperator?.getDockerComposeServices({ connection: server, composePath: path, proxy: activeProxy });
    if (r) setByPath((all) => ({ ...all, [path]: { services: (r.services ?? []).map((name) => ({ name, running: true })), error: r.ok ? undefined : r.error } }));
  }, [server, activeProxy]);
  const missing = loading ? '' : unknown.filter((p) => !byPath[p]).join('\n');
  useEffect(() => { missing.split('\n').filter(Boolean).forEach((p) => void readPath(p)); }, [missing]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- One stream at a time. What belongs to an older one is ignored. ---
  const stream = useRef<string | null>(null);
  const stop = () => {
    if (stream.current) void window.serverOperator?.stopComposeLogsStream({ streamId: stream.current });
    stream.current = null;
  };
  useEffect(() => {
    const onData = (e: Event) => {
      const { streamId, data } = (e as CustomEvent<{ streamId: string; data: string }>).detail;
      if (streamId !== stream.current) return;
      setState('live');
      addLines(streamId, data, splitLine);
    };
    const onEnd = (e: Event) => {
      const { streamId } = (e as CustomEvent<{ streamId: string }>).detail;
      if (streamId !== stream.current) return;
      addLines(streamId, '\n', splitLine);
      stream.current = null;
      setState('ended');
    };
    window.addEventListener('compose-logs-data', onData);
    window.addEventListener('compose-logs-stream-ended', onEnd);
    return () => {
      window.removeEventListener('compose-logs-data', onData);
      window.removeEventListener('compose-logs-stream-ended', onEnd);
      stop();
    };
  }, [addLines]);

  const open = async (project: Project, service: string, lines = tail) => {
    const api = window.serverOperator;
    if (!api) return;
    stop();
    clear();
    setPaused(false);
    setError('');
    setChoice({ project: project.key, service });
    setState('connecting');
    const streamId = `compose-${crypto.randomUUID()}`;
    stream.current = streamId;
    const r = project.path
      ? await api.startComposeLogsStream({ streamId, connection: server, composePath: project.path, service: service || undefined, tail: lines, proxy: activeProxy })
      : await api.startLogStream({ streamId, connection: server, proxy: activeProxy, command: `__DOCKER__ compose -p ${project.title} logs -f --no-color --tail=${lines}${service ? ` ${service}` : ''}` });
    if (streamId !== stream.current) return;
    if (r.ok) setState('live');
    else { stream.current = null; setState('ended'); setError(r.error || 'The logs could not be opened.'); }
  };

  const current = choice && projects.find((p) => p.key === choice.project);
  const re = useMemo(() => (search ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null), [search]);
  const shown = useMemo(() => entries.filter((e) => {
    if (!levels[e.level]) return false;
    if (!re) return true;
    re.lastIndex = 0;
    return re.test([e.text, ...e.extra].join('\n'));
  }), [entries, levels, re]);
  const counts = useMemo(() => countLevels(entries), [entries]);

  const add = () => {
    const path = newPath.trim();
    if (!path) return;
    onAddPath(path);
    setNewPath('');
    setAdding(false);
  };
  const refresh = () => { setByPath({}); onRefresh(); };

  const row = (p: Project, service: string, label: string, running: boolean) => {
    const on = choice?.project === p.key && choice.service === service;
    return (
      <button key={service || '*'} type="button" className="wb-list-row" aria-current={on || undefined} title={running ? undefined : 'Not running. Its last lines can still be read.'} onClick={() => void open(p, service)}>
        {service ? <ScrollText size={13} strokeWidth={1.75} /> : <Layers size={13} strokeWidth={1.75} />}
        <span className={`truncate ${running ? '' : 'text-text-muted'}`}>{label}</span>
        {!running && <span className="end">stopped</span>}
      </button>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 bg-bg-primary">
      <div className="flex min-h-0 w-56 shrink-0 flex-col border-r border-border bg-bg-secondary select-none">
        <div className="flex h-[30px] shrink-0 items-center border-b border-border pl-3 pr-1 text-xs text-text-secondary">
          <span className="min-w-0 flex-1 truncate">Compose projects</span>
          <button type="button" className="wb-icon-btn" title="Look again" aria-label="Reload compose projects" disabled={loading} onClick={refresh}><RefreshCw size={12} className={loading ? 'animate-spin' : ''} /></button>
          {!locked && <button type="button" className="wb-icon-btn" title="Add one by its path" aria-label="Add a compose project by its path" aria-pressed={adding} onClick={() => setAdding((a) => !a)}><Plus size={14} /></button>}
        </div>
        {adding && (
          <form className="flex shrink-0 gap-1.5 border-b border-border p-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
            <Input size="sm" autoFocus className="min-w-0 flex-1 font-mono" value={newPath} onChange={(e) => setNewPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setAdding(false); }} placeholder="/srv/app" aria-label="Compose file or its folder" title="A compose file, or the folder it is in" />
            <Button type="submit" size="sm" variant="outline" disabled={!newPath.trim()}>Add</Button>
          </form>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {projects.map((p) => (
            <Section key={p.key} id={`compose:${server.id}:${p.key}`} title={p.title} count={p.services.length || undefined} flush
              actions={p.path && !locked ? <button type="button" className="wb-icon-btn" title="More" aria-label={`More for ${p.title}`} onClick={(e) => showMenu(e.currentTarget, p.title, [
                { label: 'Read it again', run: () => readPath(p.path!) },
                { label: 'Remove from this list', run: () => { if (choice?.project === p.key) { stop(); clear(); setChoice(null); } onRemovePath(p.path!); } },
              ])}><Ellipsis size={14} /></button> : undefined}>
              {p.error ? <div className="px-3"><Message>{p.error}</Message></div> : (
                <>
                  {p.path && !byPath[p.path] && <p className="wb-note px-3">Reading…</p>}
                  {p.services.length > 1 && row(p, '', 'All services', p.services.some((s) => s.running))}
                  {p.services.map((s) => row(p, s.name, s.name, s.running))}
                </>
              )}
            </Section>
          ))}
          {!projects.length && <p className="wb-note p-3">{loading ? 'Looking for compose projects…' : 'No compose projects on this server. Press + to add one by its path.'}</p>}
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {current && choice ? (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-bg-secondary px-2 py-[3px] text-xs">
              <span className="max-w-48 truncate font-medium" title={current.where}>{choice.service || 'All services'}<span className="font-normal text-text-muted"> · {current.title}</span></span>
              {state === 'connecting' ? <span className="flex items-center gap-1.5 text-text-muted"><Loader2 size={12} className="animate-spin" />Opening…</span>
                : state === 'live' ? <Status tone={paused ? 'warning' : 'success'}>{paused ? 'Paused' : 'Live'}</Status>
                  : <><Status tone="muted">Ended</Status><Button size="sm" variant="outline" onClick={() => void open(current, choice.service)}>Start again</Button></>}
              <Input size="sm" className="w-44" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setSearch(''); }} placeholder="Find in the log" aria-label="Find in the log" />
              <LevelFilter levels={levels} onChange={setLevels} counts={counts} />
              <span className="ml-auto flex items-center gap-0.5">
                <Select size="sm" containerClassName="w-32 mr-1" value={String(tail)} onChange={(v) => { setTail(Number(v)); void open(current, choice.service, Number(v)); }} options={[100, 200, 1000, 5000].map((n) => ({ value: String(n), label: `Last ${n.toLocaleString()} lines` }))} />
                <button type="button" className="wb-icon-btn" aria-pressed={paused} onClick={() => setPaused((v) => !v)} title={paused ? 'Resume' : 'Pause'} aria-label={paused ? 'Resume' : 'Pause'}>{paused ? <Play size={13} /> : <Pause size={13} />}</button>
                <button type="button" className="wb-icon-btn" disabled={!shown.length} onClick={() => saveLines(shown)} title="Save the lines you see to a file" aria-label="Save to a file"><Download size={13} /></button>
                <button type="button" className="wb-icon-btn" onClick={clear} title="Clear the screen" aria-label="Clear the screen"><Trash2 size={13} /></button>
              </span>
            </div>
            {error && <div className="p-2"><Message>{error}</Message></div>}
            <LogRows key={`${choice.project}:${choice.service}`} entries={shown} total={entries.length} paused={paused} search={re} showSource={!choice.service}
              empty={!error && <p className="p-3 font-sans text-xs text-text-muted">{state === 'connecting' ? 'Opening the log…' : state === 'live' ? 'Nothing written yet. New lines appear here.' : 'The log is empty.'}</p>} />
          </>
        ) : (
          <EmptyState icon={ScrollText} title="Pick a service" message={projects.length ? 'Choose one on the left, or All services, to follow its log.' : 'Logs of your compose projects are shown here.'} />
        )}
      </div>
    </div>
  );
}
