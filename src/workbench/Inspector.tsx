import { useEffect, useMemo, useState } from 'react';
import { Box, Copy, Download, FileCode, Folder, HardDrive, LogIn, Pin, PinOff, Play, RotateCw, Save, ScrollText, Server, SlidersHorizontal, Square, SquareTerminal, Unplug } from 'lucide-react';
import type { DockerContainer, ProxySettings, ServerConnection } from '../types';
import { PropertyGrid, type Inspectable, type PropertySection } from './PropertyGrid';
import { useSelection } from './selection';
import { DEFAULT_EDITOR_PREFS, DEFAULT_PREFS, updateEditorPrefs, updatePrefs, useEditorPrefs, usePrefs, type EditorPrefs, type WorkbenchPrefs } from './prefs';
import { applyTheme, customChoiceId, listAllThemes, loadThemeChoice } from '../utils/customThemes';
import { useThemeKey } from '../hooks/useAppTheme';
import { resolveRemotePath } from '../utils/remotePath';
import { languageFromPath, languageLabel } from '../utils/monacoSetup';
import { quoteShellArg, usesWindowsShell } from '../components/DockerView';
import { alertDialog, confirmDialog } from '../utils/confirm';
import { runCommand } from './commands';
import { fileApi, formatSize, nameOf, parentOf, type FileEntry } from '../explorer/fileApi';
import { logActivity } from './activityLog';

export interface InspectorProps {
  servers: ServerConnection[];
  currentServer: ServerConnection | null;
  openServerIds: string[];
  proxy: ProxySettings;
  containers: DockerContainer[];
  basePath: string;
  openFiles: string[];
  dirtyPaths: string[];
  sudoPaths: Record<string, boolean>;
  onUpdateServer: (id: string, patch: Partial<ServerConnection>) => void;
  onSetProduction: (server: ServerConnection, on: boolean) => void;
  onConnect: (server: ServerConnection) => void;
  onDisconnect: () => void;
  onRefreshDocker: () => void;
  onRunInTerminal: (command: string, label: string) => void;
}

const SWATCHES = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899'];
const TYPE_LABEL = { ec2: 'SSH key', password: 'Password', cloudflare: 'Cloudflare Tunnel', local: 'Local folder' };
const BUILT_IN_THEMES = [
  { value: 'default', label: 'Serop Dark' }, { value: 'light', label: 'Serop Light' }, { value: 'slate', label: 'Slate' },
  { value: 'graphite', label: 'Graphite' }, { value: 'midnight', label: 'Midnight' }, { value: 'paper', label: 'Paper' },
];

function serverItem(s: ServerConnection, p: InspectorProps): Inspectable {
  const type = s.connectionType ?? (s.privateKeyPath ? 'ec2' : 'password');
  const local = type === 'local';
  const active = p.currentServer?.id === s.id;
  const open = active || p.openServerIds.includes(s.id);
  const saved = p.servers.some((x) => x.id === s.id);
  const set = (patch: Partial<ServerConnection>) => p.onUpdateServer(s.id, patch);
  const required = (what: string) => (v: string) => !v.trim() && `${what} is required`;
  const status = active ? { label: 'Active', tone: 'success' as const } : open ? { label: 'Open', tone: 'success' as const } : { label: 'Not connected', tone: 'muted' as const };

  // A project connection must not reveal or change how its server is reached.
  if (s.projectLock) {
    return {
      key: `server:${s.id}`, kind: 'Project', title: s.projectLock.projectName, icon: Server, status,
      sections: [{ id: 'project', title: 'Project', note: 'Opened from a CRM project. Its connection details are managed there.', properties: [{ type: 'info', id: 'name', label: 'Name', value: s.projectLock.projectName }] }],
      actions: active ? [{ id: 'disconnect', label: 'Disconnect', icon: Unplug, run: p.onDisconnect }] : undefined,
    };
  }

  return {
    key: `server:${s.id}`, kind: local ? 'Local folder' : 'Server', title: s.name, icon: local ? HardDrive : Server, status,
    actions: [
      active ? { id: 'disconnect', label: 'Disconnect', icon: Unplug, run: p.onDisconnect } : { id: 'connect', label: local ? 'Open' : open ? 'Switch to' : 'Connect', icon: LogIn, run: () => p.onConnect(s) },
      ...(local ? [] : [{ id: 'copy', label: 'Copy SSH address', icon: Copy, run: () => navigator.clipboard.writeText(`${s.username}@${s.host}`) }]),
    ],
    sections: [
      {
        id: 'identity', title: 'Identity',
        properties: [
          { type: 'text', id: 'name', label: 'Name', value: s.name, disabled: !saved, validate: required('A name'), onChange: (name) => set({ name }) },
          { type: 'color', id: 'color', label: 'Colour', value: s.color ?? '', defaultValue: '', disabled: !saved, swatches: SWATCHES, help: 'Marks this server on its card, its tab and the title bar.', onChange: (color) => set({ color: color || undefined }) },
          { type: 'toggle', id: 'production', label: 'Production', value: !!s.production, disabled: !saved, help: 'Risky actions ask you to type the server name first.', onChange: (on) => p.onSetProduction(s, on) },
        ],
      },
      ...(local ? [] : [{
        id: 'connection', title: 'Connection',
        note: open ? 'Changes apply the next time you connect.' : undefined,
        properties: [
          { type: 'info' as const, id: 'type', label: 'Sign-in', value: TYPE_LABEL[type] },
          { type: 'text' as const, id: 'host', label: 'Host', value: s.host, mono: true, disabled: !saved, validate: (v: string) => (!v.trim() ? 'A host is required' : /\s/.test(v.trim()) && 'A host cannot contain spaces'), onChange: (host: string) => set({ host }) },
          { type: 'text' as const, id: 'username', label: 'User', value: s.username, mono: true, disabled: !saved, validate: required('A username'), onChange: (username: string) => set({ username }) },
          ...(s.privateKeyPath !== undefined ? [{ type: 'text' as const, id: 'key', label: 'Key file', value: s.privateKeyPath, mono: true, disabled: !saved, validate: type === 'ec2' ? required('A key file') : undefined, onChange: (privateKeyPath: string) => set({ privateKeyPath }) }] : []),
          { type: 'toggle' as const, id: 'proxy', label: 'Use proxy', value: s.useProxy !== false, defaultValue: true, disabled: !saved, help: p.proxy.enabled ? `Goes through ${p.proxy.host}:${p.proxy.port}.` : 'Only matters while the SOCKS proxy is on.', onChange: (useProxy: boolean) => set({ useProxy }) },
        ],
      }]),
      {
        id: 'workspace', title: 'Folder',
        properties: [
          s.id.startsWith('local:')
            ? { type: 'info', id: 'path', label: 'Path', value: s.projectPath, mono: true, copy: s.projectPath }
            : { type: 'text', id: 'path', label: 'Path', value: s.projectPath ?? '', mono: true, placeholder: local ? '' : 'Home folder', disabled: !saved, validate: local ? required('A folder') : undefined, onChange: (v) => set({ projectPath: v || undefined, cwd: v || undefined }) /* the backend runs commands in cwd: both must match */ },
        ],
      },
    ],
  };
}

function editorSection(e: EditorPrefs): PropertySection {
  const d = DEFAULT_EDITOR_PREFS;
  return {
    id: 'editor', title: 'Editor',
    properties: [
      { type: 'number', id: 'fontSize', label: 'Font size', value: e.fontSize, defaultValue: d.fontSize, min: 9, max: 28, unit: 'px', onChange: (fontSize) => updateEditorPrefs({ fontSize }) },
      { type: 'toggle', id: 'wrap', label: 'Word wrap', value: e.wordWrap, defaultValue: d.wordWrap, onChange: (wordWrap) => updateEditorPrefs({ wordWrap }) },
      { type: 'toggle', id: 'minimap', label: 'Minimap', value: e.minimap, defaultValue: d.minimap, onChange: (minimap) => updateEditorPrefs({ minimap }) },
      { type: 'toggle', id: 'lines', label: 'Line numbers', value: e.lineNumbers, defaultValue: d.lineNumbers, onChange: (lineNumbers) => updateEditorPrefs({ lineNumbers }) },
      { type: 'select', id: 'whitespace', label: 'Whitespace', value: e.whitespace, defaultValue: d.whitespace, options: [{ value: 'none', label: 'Hidden' }, { value: 'boundary', label: 'Between words' }, { value: 'all', label: 'All' }], onChange: (v) => updateEditorPrefs({ whitespace: v as EditorPrefs['whitespace'] }) },
    ],
  };
}

function appItem(prefs: WorkbenchPrefs, editor: EditorPrefs): Inspectable {
  return {
    key: 'app', kind: 'Application', title: 'Server Operator', icon: SlidersHorizontal,
    sections: [
      {
        id: 'appearance', title: 'Appearance',
        properties: [
          { type: 'select', id: 'theme', label: 'Theme', value: loadThemeChoice(), defaultValue: 'default', options: [...BUILT_IN_THEMES, ...listAllThemes().map((t) => ({ value: customChoiceId(t.id), label: t.name }))], onChange: applyTheme },
          { type: 'select', id: 'density', label: 'Density', value: prefs.density, defaultValue: DEFAULT_PREFS.density, options: [{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }], onChange: (v) => updatePrefs({ density: v as typeof prefs.density }) },
        ],
      },
      {
        id: 'session', title: 'Session',
        properties: [
          { type: 'toggle', id: 'restore', label: 'Restore files', value: prefs.restoreFiles, defaultValue: DEFAULT_PREFS.restoreFiles, help: 'Reopen the files you had open when you connect to a server again.', onChange: (restoreFiles) => updatePrefs({ restoreFiles }) },
        ],
      },
      editorSection(editor),
    ],
  };
}


/** Size, date and permissions of the selected item, read once per selection and again after a save or a change here. */
function useFileStat(path: string | null, sudo: boolean, dirty: boolean, p: InspectorProps) {
  const [stat, setStat] = useState<{ path: string; entry?: FileEntry; error?: string } | null>(null);
  const [version, setVersion] = useState(0);
  const server = p.currentServer;
  useEffect(() => {
    if (!path || !server || path.includes('://') || dirty) return;
    let cancelled = false;
    void fileApi.list({ connection: server, proxy: p.proxy, sudo: sudo || undefined }, parentOf(path)).then((r) => {
      if (cancelled) return;
      const entry = r.entries?.find((e) => e.name === nameOf(path));
      setStat({ path, entry, error: entry ? undefined : r.error ?? 'Not found' });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, sudo, server?.id, dirty, version]);
  return { stat: stat?.path === path ? stat : null, reload: () => { setVersion((v) => v + 1); window.dispatchEvent(new Event('serop-files-changed')); } };
}

const modeWords = (mode: string) => {
  const bits = (d: string) => ['r', 'w', 'x'].map((c, i) => (Number(d) & (4 >> i) ? c : '-')).join('');
  return mode.slice(-3).split('').map(bits).join(' ');
};

function fileItem(path: string, stat: ReturnType<typeof useFileStat>['stat'], reload: () => void, isDir: boolean, sudo: boolean, editor: EditorPrefs, p: InspectorProps): Inspectable {
  const e = stat?.entry;
  const open = p.openFiles.includes(path);
  const server = p.currentServer!;
  const change = async (what: string, o: { mode?: string; owner?: string }) => {
    if (server.production && !(await confirmDialog(`Change ${what} of "${nameOf(path)}" on ${server.name}?`, { title: 'Change permissions', confirmLabel: 'Change' }))) return;
    const r = await fileApi.permissions({ connection: server, proxy: p.proxy, sudo: sudo || undefined }, { path, ...o });
    if (r.ok) logActivity('success', 'Files', `Changed ${what} of ${nameOf(path)}`);
    else await alertDialog(r.error ?? 'That did not work', 'Could not change it');
    reload();
  };
  const note = path.includes('://');
  const dirty = p.dirtyPaths.includes(path);
  const full = note ? '' : resolveRemotePath(p.basePath, path);
  const pending = stat?.error ? 'Unavailable' : 'Reading…';
  const when = e ? new Date(e.mtime).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : pending;
  return {
    key: `file:${path}`, kind: note ? 'Note' : isDir ? 'Folder' : 'File',
    title: note ? (path === 'notes://general' ? 'General notes' : 'Server notes') : path.split('/').pop() || path,
    icon: isDir ? Folder : FileCode,
    status: !open && !note ? undefined : dirty ? { label: 'Unsaved', tone: 'warning' } : { label: 'Saved', tone: 'muted' },
    actions: [
      ...(open || note ? [{ id: 'save', label: 'Save', icon: Save, disabled: !dirty, run: () => runCommand('file.save') }] : []),
      ...(note ? [] : [
        { id: 'copy', label: 'Copy full path', icon: Copy, run: () => navigator.clipboard.writeText(full) },
        { id: 'download', label: 'Download', icon: Download, disabled: sudo, run: () => fileApi.download({ connection: server, proxy: p.proxy }, [path]) },
      ]),
    ],
    sections: [
      ...(note ? [] : [{
        id: 'file', title: 'File',
        properties: [
          { type: 'info' as const, id: 'path', label: 'Path', value: full, mono: true, copy: full },
          ...(isDir ? [] : [
            { type: 'info' as const, id: 'lang', label: 'Type', value: languageLabel(languageFromPath(path)) },
            { type: 'info' as const, id: 'size', label: 'Size', value: e ? formatSize(e.size) : pending },
          ]),
          { type: 'info' as const, id: 'mtime', label: 'Modified', value: when },
          { type: 'info' as const, id: 'access', label: 'Opened as', value: sudo || p.sudoPaths[path] ? 'root (sudo)' : p.currentServer?.username ?? '' },
        ],
      }]),
      ...(e?.mode ? [{
        id: 'permissions', title: 'Permissions',
        properties: [
          { type: 'text' as const, id: 'mode', label: 'Mode', value: e.mode, mono: true, help: 'Three digits for owner, group and everyone: 4 read, 2 write, 1 run.', validate: (v: string) => !/^[0-7]{3,4}$/.test(v.trim()) && 'Three or four digits from 0 to 7', onChange: (mode: string) => change('the mode', { mode }) },
          { type: 'info' as const, id: 'words', label: 'Means', value: modeWords(e.mode), mono: true },
          { type: 'text' as const, id: 'owner', label: 'Owner', value: `${e.owner ?? ''}:${e.group ?? ''}`, mono: true, help: 'user:group. Changing the owner usually needs root.', validate: (v: string) => !/^[A-Za-z0-9_][\w.-]*(:[A-Za-z0-9_][\w.-]*)?$/.test(v.trim()) && 'Use user, or user:group', onChange: (owner: string) => change('the owner', { owner }) },
        ],
      }] : []),
      ...(isDir || !(open || note) ? [] : [{ ...editorSection(editor), note: 'Editor settings apply to every file.' }]),
    ],
  };
}

const RESTART_POLICIES = ['no', 'on-failure', 'unless-stopped', 'always'];

interface ContainerDetail {
  id: string;
  policy?: string;
  restarts?: string;
  created?: string;
  error?: string;
}

function useContainerDetail(id: string | null, p: InspectorProps) {
  const [detail, setDetail] = useState<ContainerDetail | null>(null);
  const [version, setVersion] = useState(0);
  const server = p.currentServer;
  useEffect(() => {
    if (!id || !server) return;
    let cancelled = false;
    const win = usesWindowsShell(server);
    const format = '{{.HostConfig.RestartPolicy.Name}}|{{.RestartCount}}|{{.Created}}';
    window.serverOperator?.runCommand({ connection: server, command: `docker inspect -f ${quoteShellArg(format, win)} ${quoteShellArg(id, win)}`, proxy: p.proxy })
      .then((r) => {
        if (cancelled) return;
        const [policy, restarts, created] = (r.stdout ?? '').trim().split('|');
        setDetail(r.ok && created ? { id, policy: policy || 'no', restarts, created } : { id, error: r.error || r.stderr || 'Could not inspect this container' });
      })
      .catch((e) => { if (!cancelled) setDetail({ id, error: String(e) }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, server?.id, version]);
  return { detail: detail?.id === id ? detail : null, reload: () => setVersion((v) => v + 1) };
}

function containerItem(c: DockerContainer, detail: ContainerDetail | null, reload: () => void, p: InspectorProps): Inspectable {
  const id = c.ID || c.Names || '';
  const name = c.Names || id;
  const server = p.currentServer!;
  const win = usesWindowsShell(server);
  const state = (c.State || (/^up/i.test(c.Status || '') ? 'running' : 'exited')).toLowerCase();
  const paused = state === 'paused' || /\(paused\)/i.test(c.Status || '');
  const running = state === 'running' && !paused;
  const docker = async (args: string, done: string) => {
    const r = await window.serverOperator!.runCommand({ connection: server, command: `docker ${args} ${quoteShellArg(id, win)}`, proxy: p.proxy });
    if (r.ok) logActivity('success', 'Docker', `${name}: ${done}`);
    else logActivity('error', 'Docker', `${name}: ${args.split(' ')[0]} failed`, r.error || r.stderr);
    p.onRefreshDocker();
    reload();
  };
  const ask = async (verb: string, args: string, done: string) => {
    if (await confirmDialog(`${verb} ${name}?`, { title: `${verb} container`, confirmLabel: verb })) await docker(args, done);
  };
  const pending = detail?.error ? 'Unavailable' : 'Reading…';
  return {
    key: `container:${id}`, kind: 'Container', title: name, icon: Box,
    status: paused ? { label: 'Paused', tone: 'warning' } : running ? { label: 'Running', tone: 'success' } : { label: 'Stopped', tone: 'muted' },
    actions: [
      ...(paused ? [{ id: 'unpause', label: 'Unpause', icon: Play, run: () => docker('unpause', 'resumed') }]
        : running ? [
          { id: 'restart', label: 'Restart', icon: RotateCw, run: () => ask('Restart', 'restart', 'restarted') },
          { id: 'stop', label: 'Stop', icon: Square, danger: true, run: () => ask('Stop', 'stop', 'stopped') },
        ] : [{ id: 'start', label: 'Start', icon: Play, run: () => docker('start', 'started') }]),
      ...(server.projectLock ? [] : [
        { id: 'logs', label: 'Follow logs in terminal', icon: ScrollText, run: () => p.onRunInTerminal(`docker logs -f --tail 200 ${quoteShellArg(id, win)}`, `${name} logs`) },
        { id: 'shell', label: 'Open a shell', icon: SquareTerminal, disabled: !running, run: () => p.onRunInTerminal(`docker exec -it ${quoteShellArg(id, win)} sh`, name) },
      ]),
    ],
    sections: [
      {
        id: 'container', title: 'Container',
        properties: [
          { type: 'info', id: 'image', label: 'Image', value: c.Image || 'Unknown', mono: true, copy: c.Image },
          { type: 'info', id: 'id', label: 'ID', value: id.slice(0, 12), mono: true, copy: id },
          { type: 'info', id: 'status', label: 'Status', value: c.Status || state },
          { type: 'info', id: 'created', label: 'Created', value: detail?.created ? new Date(detail.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : pending },
          { type: 'info', id: 'restarts', label: 'Restarts', value: detail?.restarts ?? pending },
          ...(c.Ports ? [{ type: 'info' as const, id: 'ports', label: 'Ports', value: c.Ports, mono: true, copy: c.Ports }] : []),
        ],
      },
      {
        id: 'policy', title: 'Restart policy',
        note: detail?.error,
        properties: detail?.policy ? [{
          type: 'select', id: 'restart', label: 'When it exits', value: detail.policy, help: 'What Docker does when this container stops or the server reboots.',
          options: RESTART_POLICIES.map((v) => ({ value: v, label: { no: 'Leave stopped', 'on-failure': 'Restart on failure', 'unless-stopped': 'Restart unless stopped', always: 'Always restart' }[v]! })),
          onChange: async (policy) => {
            if (server.production && !(await confirmDialog(`Change the restart policy of ${name} to "${policy}"?`, { title: 'Change restart policy', confirmLabel: 'Change' }))) return;
            await docker(`update --restart=${policy}`, `restart policy set to ${policy}`);
          },
        }] : [],
      },
    ],
  };
}

export function Inspector(p: InspectorProps) {
  const selection = useSelection();
  const prefs = usePrefs();
  const editor = useEditorPrefs();
  useThemeKey(); // the theme property follows changes made in Settings

  const path = selection.kind === 'file' && p.currentServer ? selection.path : null;
  const container = selection.kind === 'container' && p.currentServer ? p.containers.find((c) => (c.ID || c.Names) === selection.id) : undefined;
  const isDir = selection.kind === 'file' && !!selection.isDir;
  const asRoot = selection.kind === 'file' && !!selection.sudo;
  const { stat, reload: reloadStat } = useFileStat(path, asRoot, !!path && p.dirtyPaths.includes(path), p);
  const { detail, reload } = useContainerDetail(container ? container.ID || container.Names || null : null, p);

  const item = useMemo<Inspectable>(() => {
    if (path) return fileItem(path, stat, reloadStat, isDir, asRoot, editor, p);
    if (container) return containerItem(container, detail, reload, p);
    if (selection.kind === 'server') {
      const s = p.servers.find((x) => x.id === selection.id) ?? (p.currentServer?.id === selection.id ? p.currentServer : null);
      if (s) return serverItem(s, p);
    }
    return appItem(prefs, editor);
  }, [p, selection, path, container, stat, detail, reload, prefs, editor]);

  const Icon = item.icon;
  const locked = prefs.inspectorLocked;
  return (
    <div className="wb-inspector">
      <header>
        <Icon size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-text-secondary" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate" title={item.title}>{item.title}</h2>
          <p>{item.kind}{item.status && <> · <span data-tone={item.status.tone}>{item.status.label}</span></>}</p>
        </div>
        <button
          type="button"
          className="wb-icon-btn"
          aria-pressed={locked}
          title={locked ? 'Unpin: follow the selection' : 'Pin: keep showing this item'}
          aria-label="Pin inspector"
          onClick={() => updatePrefs({ inspectorLocked: !locked })}
        >
          {locked ? <PinOff size={13} /> : <Pin size={13} />}
        </button>
      </header>
      {!!item.actions?.length && (
        <div role="toolbar" aria-label={`${item.kind} actions`} className="wb-inspector-actions">
          {item.actions.map((a, i) => (
            <button key={a.id} type="button" disabled={a.disabled} data-danger={a.danger || undefined} title={a.label} aria-label={a.label} onClick={() => void a.run()}>
              <a.icon size={13} strokeWidth={1.75} aria-hidden />
              {i === 0 && <span>{a.label}</span>}
            </button>
          ))}
        </div>
      )}
      <PropertyGrid item={item} />
    </div>
  );
}
