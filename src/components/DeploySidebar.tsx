import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Ellipsis, Folder, Loader2, Play, Plus, RefreshCw, Search, Square, X } from 'lucide-react';
import { fileApi, type Access } from '../explorer/fileApi';
import { saveFile } from '../explorer/dialogs';
import type { ProxySettings, ServerConnection } from '../types';
import { joinRemotePath } from '../utils/remotePath';
import { confirmDialog } from '../utils/confirm';
import { BranchLabel } from '../contexts/GitBranchContext';
import { runCommand } from '../workbench/commands';
import { showMenu, type MenuEntry } from '../workbench/Menu';
import { useStore } from '../workbench/store';
import { CommandDialog, type CommandDraft, type ProjectFacts } from '../deploy/CommandDialog';
import { ScheduledList, ScheduleForm } from '../deploy/Schedule';
import { runKey, runsStore, type Run } from '../deploy/runs';
import { SEROP_DIR, STARTER_SEROP_FILES, buildSeropAgentPrompt, editSerop, isRisky, loadNames, parseSeropShortcuts, saveNames, type SeropShortcut } from '../deploy/serop';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Message, Section } from './ui/view';

const PINS = 'serop-pinned';
const ORDER = 'serop-file-order';
const HIDDEN = 'serop-hidden-files';

const folderName = (path: string) => path.replace(/\/+$/, '').split('/').pop() || path;
/** deploy.serop is shown as Deploy. */
const groupName = (file: string) => { const n = file.replace(/\.serop$/i, '').replace(/[-_]+/g, ' '); return n.charAt(0).toUpperCase() + n.slice(1); };

function ago(at: number) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}

/** The project in one line. Opens into the list of all of them. */
function ProjectSwitcher({ paths, active, onSelect }: { paths: string[]; active: string; onSelect: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const close = () => { setOpen(false); setFilter(''); };
  const shown = paths.filter((p) => p.toLowerCase().includes(filter.trim().toLowerCase()));
  const pick = (path: string) => { onSelect(path); close(); };
  return (
    <div className="shrink-0 border-b border-border" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); } }}>
      <button type="button" className="wb-list-row !min-h-[34px]" aria-expanded={open} aria-label={`Project: ${folderName(active)}. Switch project`} onClick={() => (open ? close() : setOpen(true))}>
        <Folder size={14} strokeWidth={1.75} />
        <span className="min-w-[45%] flex-1 truncate text-[13px] font-medium text-text-primary">{folderName(active) || 'Choose a project'}</span>
        <span className="end !flex-initial flex min-w-0 items-center gap-2"><BranchLabel dir={active} /><ChevronDown size={13} className={open ? 'rotate-180' : ''} /></span>
      </button>
      {open && (
        <div className="border-t border-border pb-1">
          {paths.length > 6 && (
            <div className="px-3 py-1.5">
              <Input size="sm" autoFocus leftIcon={<Search />} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a project" aria-label="Find a project"
                onKeyDown={(e) => { if (e.key === 'Enter' && shown.length) pick(shown[0]); }} />
            </div>
          )}
          <div role="listbox" aria-label="Projects" className="max-h-[45vh] overflow-y-auto">
            {shown.map((path) => (
              <button key={path} type="button" role="option" aria-selected={path === active} onClick={() => pick(path)} className="wb-list-row" title={path}>
                <span className="truncate">{folderName(path)}</span>
                <span className="end min-w-0"><BranchLabel dir={path} /></span>
              </button>
            ))}
            {!shown.length && <p className="wb-note px-3 py-1">No project matches.</p>}
          </div>
          <p className="wb-note px-3 pt-1">To add one, right-click its folder in the file explorer.</p>
        </div>
      )}
    </div>
  );
}

function RunState({ run }: { run: Run }) {
  const { state, at, code, error } = run;
  if (state === 'running') return <span className="flex items-center gap-1.5 text-text-secondary"><Loader2 size={12} className="animate-spin text-accent" />Running</span>;
  const when = new Date(at).toLocaleString();
  const say = { done: `Finished ${when}`, failed: error || `Failed${code ? ` (exit code ${code})` : ''}, ${when}`, stopped: `Stopped ${when}`, sent: `Sent to the terminal ${when}` }[state];
  return (
    <span className="flex items-center gap-1" title={say}>
      {state === 'done' && <Check size={12} className="text-success" aria-label="Finished" />}
      {state === 'failed' && <X size={12} className="text-error" aria-label="Failed" />}
      {state === 'stopped' && <Square size={9} aria-label="Stopped" />}
      {ago(at)}
    </span>
  );
}

interface Item extends SeropShortcut { file: string; key: string }
interface SeropFile { name: string; items: Item[]; error?: string }

interface DeploySidebarProps {
  currentServer: ServerConnection;
  proxy: ProxySettings;
  projectPaths: string[];
  selectedProjectPath: string;
  onSelectProject: (path: string) => void;
  onOpenFile?: (path: string) => void;
}

/** The project's commands: every `.serop` file as a group, with run, state and editing on each row. */
export function DeploySidebar({ currentServer, proxy, projectPaths, selectedProjectPath, onSelectProject, onOpenFile }: DeploySidebarProps) {
  const project = selectedProjectPath.trim();
  const dir = joinRemotePath(project || '.', SEROP_DIR);
  const access = useMemo<Access>(() => ({ connection: currentServer, proxy: proxy.enabled ? proxy : undefined }), [currentServer, proxy]);

  const [files, setFiles] = useState<SeropFile[] | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState<string | 'custom' | null>(null);
  const [dialog, setDialog] = useState<{ mode: 'add' | 'edit' | 'deploy'; draft: CommandDraft; item?: Item } | null>(null);
  const [pins, setPins] = useState<string[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [hidden, setHidden] = useState<string[]>([]);
  const runs = useStore(runsStore);

  // "2m ago" has to move on by itself.
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);

  const loadId = useRef(0);
  const load = useCallback(async () => {
    const id = ++loadId.current;
    setError('');
    if (!window.serverOperator || !project) { setFiles([]); return; }
    const list = await fileApi.list(access, dir);
    if (id !== loadId.current) return;
    // A project without the folder is the normal first visit, not a problem.
    if (!list.ok && !/no such|not found|enoent|cannot access/i.test(list.error ?? '')) { setError(list.error || 'Could not read the commands.'); setFiles([]); return; }
    const names = (list.ok ? list.entries ?? [] : []).filter((i) => !i.isDir && /\.serop$/i.test(i.name)).map((i) => i.name).sort((a, b) => a.localeCompare(b));
    const read = async (name: string): Promise<SeropFile> => {
      const res = await fileApi.read(access, joinRemotePath(dir, name));
      if (!res.ok) return { name, items: [], error: res.error || 'Could not read this file.' };
      return { name, items: parseSeropShortcuts(res.content ?? '').shortcuts.map((s) => ({ ...s, file: name, key: `${name}:${s.name}` })) };
    };
    // A few at a time: a server allows about ten channels per connection, and the terminals use some.
    const loaded: SeropFile[] = [];
    for (let i = 0; i < names.length; i += 3) loaded.push(...await Promise.all(names.slice(i, i + 3).map(read)));
    if (id === loadId.current) setFiles(loaded);
  }, [access, dir, project]);

  useEffect(() => {
    setFiles(null);
    setOpenKey(null);
    setScheduling(null);
    setDialog(null);
    setNote('');
    setFilter('');
    setPins(loadNames(PINS, project));
    setOrder(loadNames(ORDER, project));
    setHidden(loadNames(HIDDEN, project));
    void load();
  }, [currentServer.id, project, proxy.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const rank = (name: string) => { const i = order.indexOf(name); return i < 0 ? order.length : i; };
  const sorted = [...(files ?? [])].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  const groups = sorted.filter((f) => !hidden.includes(f.name));
  const q = filter.trim().toLowerCase();
  const matches = (i: Item) => !q || i.name.toLowerCase().includes(q) || i.command.toLowerCase().includes(q);
  const all = groups.flatMap((g) => g.items);
  const pinned = all.filter((i) => pins.includes(i.key));
  const found = all.filter(matches);

  const keep = (prefix: string, set: (names: string[]) => void, names: string[]) => { set(names); saveNames(prefix, project, names); };
  const moveGroup = (name: string, step: number) => {
    const names = groups.map((g) => g.name);
    const i = names.indexOf(name);
    names.splice(i, 1);
    names.splice(i + step, 0, name);
    keep(ORDER, setOrder, [...names, ...hidden]);
  };

  const keyOf = (i: Item) => runKey(currentServer.id, project, i.file, i.name);
  const run = async (item: Item, command = item.command) => {
    if (isRisky(item.name, command) && !(await confirmDialog(`Run “${item.name}” on ${currentServer.name}?\n\n${command.split(' && ').join('\n')}\n\nIt can delete or overwrite data.`, { title: 'Run this command?', confirmLabel: 'Run', server: currentServer }))) return;
    window.dispatchEvent(new CustomEvent('deploy-run-command', { detail: { command, name: item.name, cwd: project, key: keyOf(item) } }));
  };
  const stop = async (item: Item, r: Run) => {
    if (!(await confirmDialog(`Stop “${item.name}”?\n\nStopping part-way can leave the server half updated.`, { title: 'Stop this command?', confirmLabel: 'Stop', server: null }))) return;
    if (r.jobId) await window.serverOperator?.deployCancel?.({ jobId: r.jobId });
    else if (r.shellId) void window.serverOperator?.shellWrite({ shellId: r.shellId, data: '\x03' });
  };

  /** Reads the file again first, so a change someone else made is never overwritten. */
  const change = async (file: string, old: Item | null, next: { name: string; body: string } | null): Promise<string | undefined> => {
    const path = joinRemotePath(dir, file);
    const exists = files?.some((f) => f.name === file);
    let content = '';
    let mtime: number | undefined;
    if (exists) {
      const now = await fileApi.read(access, path);
      if (!now.ok) return now.error || 'Could not read the file.';
      content = now.content ?? '';
      mtime = now.mtime;
    } else {
      const made = await window.serverOperator.mkdir({ connection: access.connection, dirPath: dir, proxy: access.proxy });
      if (!made.ok) return made.error || `Could not create ${dir}.`;
    }
    const edited = editSerop(content, old, next);
    if ('error' in edited) return edited.error;
    const saved = await saveFile(access, { path, content: edited.content, expectedMtime: mtime });
    if (!saved.ok) return saved.error || (saved.conflict ? 'The file was just changed by someone else. Try again.' : 'Could not save the file.');
    if (old && next && old.name !== next.name.trim() && pins.includes(old.key)) keep(PINS, setPins, pins.map((p) => (p === old.key ? `${file}:${next.name.trim()}` : p)));
    await load();
    return undefined;
  };

  const remove = async (item: Item) => {
    if (!(await confirmDialog(`Delete “${item.name}” from ${item.file}?\n\nEveryone who uses this project loses it.`, { title: 'Delete command', confirmLabel: 'Delete', server: null }))) return;
    setError((await change(item.file, item, null)) ?? '');
  };

  const createStarters = async () => {
    setError('');
    const taken = new Set(files?.map((f) => f.name));
    const missing = STARTER_SEROP_FILES.filter((f) => !taken.has(f.name));
    const made = await window.serverOperator.mkdir({ connection: access.connection, dirPath: dir, proxy: access.proxy });
    if (!made.ok) { setError(made.error || `Could not create ${dir}.`); return; }
    for (const f of missing) {
      const res = await saveFile(access, { path: joinRemotePath(dir, f.name), content: f.content });
      if (!res.ok) { setError(res.error || `Could not write ${f.name}.`); break; }
    }
    await load();
  };

  const loadFacts = async (): Promise<ProjectFacts> => {
    const res = await fileApi.list(access, project);
    const names = new Set((res.entries ?? []).map((i) => i.name));
    const npm = names.has('package.json');
    const pkg = npm ? await fileApi.read(access, joinRemotePath(project, 'package.json')) : null;
    return {
      npm,
      pip: names.has('requirements.txt'),
      django: names.has('manage.py'),
      npmMigrate: /"migrate"\s*:/.test(pkg?.content ?? ''),
      compose: ['compose.yml', 'compose.yaml', 'docker-compose.yml', 'docker-compose.yaml'].some((n) => names.has(n)),
    };
  };

  const firstFile = groups[0]?.name ?? 'deploy.serop';
  const newCommand = (file = firstFile) => setDialog({ mode: 'add', draft: { file, name: '', body: '' } });
  const newDeploy = () => setDialog({ mode: 'deploy', draft: { file: groups.find((g) => /deploy/i.test(g.name))?.name ?? firstFile, name: 'Deploy', body: 'git pull --ff-only' } });
  const copyPrompt = async () => {
    await navigator.clipboard.writeText(buildSeropAgentPrompt(project));
    setNote('Copied. Paste it into your AI assistant in this project.');
    setTimeout(() => setNote(''), 4000);
  };
  const openFile = (name: string) => { void runCommand('view.files'); onOpenFile?.(joinRemotePath(dir, name)); };

  const addMenu = (): MenuEntry[] => [
    { label: 'New command…', run: () => newCommand() },
    { label: 'New deploy command…', run: newDeploy },
    { label: 'Schedule a command…', run: () => { setOpenKey(null); setScheduling('custom'); } },
    'sep',
    ...(STARTER_SEROP_FILES.some((s) => !files?.some((f) => f.name === s.name)) ? [{ label: 'Add example commands', run: createStarters }] : []),
    { label: 'Copy prompt for an AI assistant', run: copyPrompt },
    ...(hidden.filter((h) => files?.some((f) => f.name === h)).length ? ['sep' as const, ...hidden.filter((h) => files?.some((f) => f.name === h)).map((h) => ({ label: `Show ${groupName(h)}`, run: () => keep(HIDDEN, setHidden, hidden.filter((x) => x !== h)) }))] : []),
  ];
  const groupMenu = (name: string): MenuEntry[] => [
    { label: 'New command here…', run: () => newCommand(name) },
    { label: `Open ${name}`, run: () => openFile(name) },
    'sep',
    { label: 'Move up', disabled: groups[0]?.name === name, run: () => moveGroup(name, -1) },
    { label: 'Move down', disabled: groups[groups.length - 1]?.name === name, run: () => moveGroup(name, 1) },
    { label: 'Hide on this computer', run: () => keep(HIDDEN, setHidden, [...hidden, name]) },
  ];
  const itemMenu = (i: Item): MenuEntry[] => [
    { label: 'Run', run: () => run(i) },
    { label: 'Schedule…', run: () => { setOpenKey(i.key); setScheduling(i.key); } },
    'sep',
    { label: pins.includes(i.key) ? 'Unpin' : 'Pin to top', run: () => keep(PINS, setPins, pins.includes(i.key) ? pins.filter((p) => p !== i.key) : [...pins, i.key]) },
    { label: 'Edit…', run: () => setDialog({ mode: 'edit', item: i, draft: { file: i.file, name: i.name, body: i.body } }) },
    { label: 'Copy command', run: () => navigator.clipboard.writeText(i.command) },
    'sep',
    { label: 'Delete…', danger: true, run: () => remove(i) },
  ];

  const row = (i: Item) => {
    const r = runs[keyOf(i)];
    const open = openKey === i.key;
    return (
      <div key={i.key} role="listitem">
        <div className="wb-list-row wb-cmd" data-open={open || undefined} onContextMenu={(e) => showMenu(e, i.name, itemMenu(i))}>
          <button type="button" className="min-w-0 flex-1 cursor-pointer truncate py-[3px] text-left" aria-expanded={open} title={open ? undefined : i.body} onClick={() => { setOpenKey(open ? null : i.key); setScheduling(null); }}>{i.name}</button>
          {r && <span className="shrink-0 text-text-muted">{<RunState run={r} />}</span>}
          <button type="button" className="wb-icon-btn wb-cmd-more" title="More" aria-label={`More for ${i.name}`} aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, i.name, itemMenu(i))}><Ellipsis size={14} /></button>
          {r?.state === 'running'
            ? <button type="button" className="wb-icon-btn" data-danger title="Stop" aria-label={`Stop ${i.name}`} onClick={() => void stop(i, r)}><Square size={11} fill="currentColor" /></button>
            : <button type="button" className="wb-icon-btn wb-cmd-run" title="Run" aria-label={`Run ${i.name}`} onClick={() => void run(i)}><Play size={13} /></button>}
        </div>
        {open && (
          <div className="space-y-2 px-3 pb-2.5 pt-1">
            <pre className="max-h-44 select-text overflow-auto whitespace-pre-wrap break-words border-l-2 border-border pl-2.5 font-mono text-xs leading-[18px] text-text-secondary">{i.body}</pre>
            {r?.state === 'failed' && r.error && <Message>{r.error}</Message>}
            {scheduling === i.key && <ScheduleForm server={currentServer} proxy={proxy} project={project} command={i.command} onClose={() => setScheduling(null)} />}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col select-none">
      <ProjectSwitcher paths={projectPaths} active={project} onSelect={onSelectProject} />
      <div className="flex shrink-0 items-center gap-1 border-b border-border py-1.5 pl-3 pr-1.5">
        <div className="min-w-0 flex-1"><Input size="sm" leftIcon={<Search />} value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setFilter(''); }} placeholder="Find a command" aria-label="Find a command" /></div>
        <button type="button" className="wb-icon-btn" title="Reload commands" aria-label="Reload commands" onClick={() => void load()}><RefreshCw size={13} /></button>
        <button type="button" className="wb-icon-btn" title="Add" aria-label="Add a command" aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'Add', addMenu())}><Plus size={15} /></button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {(error || note) && <div className="p-3">{error ? <Message>{error}</Message> : <Message tone="success">{note}</Message>}</div>}
        {scheduling === 'custom' && <div className="border-b border-border p-3"><ScheduleForm server={currentServer} proxy={proxy} project={project} onClose={() => setScheduling(null)} /></div>}
        {files === null ? (
          <p className="wb-note flex items-center gap-2 p-3"><Loader2 size={12} className="animate-spin" />Reading commands…</p>
        ) : q ? (
          <div role="list" aria-label="Commands found" className="py-1">{found.map(row)}{!found.length && <p className="wb-note px-3 py-2">No command matches “{filter.trim()}”.</p>}</div>
        ) : !groups.length && !error ? (
          <div className="space-y-2.5 p-3">
            <p className="wb-note">No commands in this project yet. Save the ones you use often, like deploy, restart or backup, and run them with one click.</p>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" onClick={newDeploy}>Create a deploy command</Button>
              <Button size="sm" variant="outline" onClick={createStarters}>Add examples</Button>
            </div>
          </div>
        ) : (
          <>
            {pinned.length > 0 && <Section id="serop-pinned" title="Pinned" flush><div role="list" aria-label="Pinned">{pinned.map(row)}</div></Section>}
            {groups.map((g) => {
              const items = g.items.filter((i) => !pins.includes(i.key));
              return (
                <Section key={g.name} id={`serop:${project}:${g.name}`} title={groupName(g.name)} flush
                  actions={<button type="button" className="wb-icon-btn" title="More" aria-label={`${groupName(g.name)} group options`} aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, g.name, groupMenu(g.name))}><Ellipsis size={14} /></button>}>
                  {g.error && <div className="px-3"><Message>{g.error}</Message></div>}
                  {!g.error && !items.length && <p className="wb-note px-3">{g.items.length ? 'All pinned.' : 'No commands in this file yet.'}</p>}
                  <div role="list" aria-label={groupName(g.name)}>{items.map(row)}</div>
                </Section>
              );
            })}
          </>
        )}
      </div>

      <ScheduledList server={currentServer} proxy={proxy} />

      {dialog && (
        <CommandDialog
          mode={dialog.mode}
          draft={dialog.draft}
          files={groups.length ? groups.map((g) => g.name) : ['deploy.serop']}
          loadFacts={loadFacts}
          onSave={(d) => change(d.file, dialog.item ?? null, d)}
          onRun={dialog.item ? (body) => void run(dialog.item!, parseSeropShortcuts(`[x]\n${body}`).shortcuts[0]?.command ?? body) : undefined}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
