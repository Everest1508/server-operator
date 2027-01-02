import type { SerializedDockview } from 'dockview-react';
import { createStore, useStore } from './store';
import { panelMeta, type PanelId } from './panels';

/** One step of a preset: add these panels as a tab group beside an earlier panel. The first listed is shown. */
export interface PresetGroup {
  panels: PanelId[];
  beside?: PanelId;
  direction?: 'left' | 'right' | 'above' | 'below';
  size?: number;
}

export interface Workspace {
  id: string;
  name: string;
  /** The preset "Reset layout" goes back to. */
  preset: string;
  /** The saved arrangement. Missing until it is first changed. */
  layout?: SerializedDockview;
}

const explorer: PresetGroup = { panels: ['explorer'], direction: 'left', size: 248 };
const inspector = (beside: PanelId): PresetGroup => ({ panels: ['inspector', 'projects'], beside, direction: 'right', size: 288 });
const bottom = (beside: PanelId, panels: PanelId[], size = 220): PresetGroup => ({ panels, beside, direction: 'below', size });

export const PRESETS: { id: string; name: string; description: string; groups: PresetGroup[] }[] = [
  {
    id: 'development', name: 'Development', description: 'Editor with files, inspector and a terminal',
    groups: [{ panels: ['view:servers', 'view:files'] }, bottom('view:servers', ['terminal', 'compose-logs', 'activity']), explorer, inspector('view:servers')],
  },
  {
    id: 'editing', name: 'Editing', description: 'Files and the editor, nothing else',
    groups: [{ panels: ['view:files'] }, explorer],
  },
  {
    id: 'monitoring', name: 'Monitoring', description: 'Containers over live server logs',
    groups: [{ panels: ['view:docker', 'view:notes'] }, bottom('view:docker', ['view:logs', 'compose-logs', 'terminal', 'activity'], 380), inspector('view:docker')],
  },
  {
    id: 'debugging', name: 'Debugging', description: 'Editor and API tester over logs and a terminal',
    groups: [{ panels: ['view:files'] }, { panels: ['view:api'], beside: 'view:files', direction: 'right', size: 520 }, bottom('view:files', ['compose-logs'], 260), { panels: ['terminal', 'activity'], beside: 'view:api', direction: 'below', size: 260 }, explorer],
  },
  {
    id: 'database', name: 'Database', description: 'Tables, queries and results',
    groups: [{ panels: ['view:database'] }, { ...explorer, size: 280 }, bottom('view:database', ['activity', 'terminal'], 160)],
  },
  {
    id: 'administration', name: 'Administration', description: 'Servers, firewall and system tools',
    groups: [{ panels: ['view:servers', 'view:firewall', 'view:webserver', 'view:notes'] }, bottom('view:servers', ['activity', 'terminal'], 190), inspector('view:servers')],
  },
];

export const presetOf = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];

interface WorkspaceState {
  activeId: string;
  list: Workspace[];
}

const defaults = (): WorkspaceState => ({ activeId: 'development', list: PRESETS.map(({ id, name }) => ({ id, name, preset: id })) });

/** Drops a layout that names a panel this version does not have, so an old save can never blank the window. */
function cleanLayout(layout: unknown): SerializedDockview | undefined {
  const l = layout as SerializedDockview | undefined;
  if (!l || typeof l !== 'object' || !l.grid?.root || !l.panels || typeof l.panels !== 'object') return undefined;
  return Object.keys(l.panels).every((id) => panelMeta(id)) ? l : undefined;
}

export const workspaceStore = createStore<WorkspaceState>(defaults(), 'serop-workspaces', (raw) => {
  const r = raw as Partial<WorkspaceState> | null;
  const list = (Array.isArray(r?.list) ? r!.list : [])
    .filter((w) => w && typeof w.id === 'string' && typeof w.name === 'string')
    .map((w) => ({ id: w.id, name: w.name, preset: presetOf(w.preset).id, layout: cleanLayout(w.layout) }));
  if (!list.length) return defaults();
  return { list, activeId: list.some((w) => w.id === r?.activeId) ? r!.activeId! : list[0].id };
});

export const useWorkspaces = () => useStore(workspaceStore);
export const activeWorkspace = () => {
  const { list, activeId } = workspaceStore.get();
  return list.find((w) => w.id === activeId) ?? list[0];
};

const patch = (id: string, change: Partial<Workspace>) =>
  workspaceStore.set((s) => ({ ...s, list: s.list.map((w) => (w.id === id ? { ...w, ...change } : w)) }));

export const saveLayout = (id: string, layout: SerializedDockview | undefined) => patch(id, { layout });
export const setActiveWorkspaceId = (activeId: string) => workspaceStore.set((s) => ({ ...s, activeId }));

export function uniqueName(name: string, exceptId?: string): string {
  const taken = new Set(workspaceStore.get().list.filter((w) => w.id !== exceptId).map((w) => w.name.toLowerCase()));
  const base = name.trim().slice(0, 32) || 'Workspace';
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

export const renameWorkspace = (id: string, name: string) => patch(id, { name: uniqueName(name, id) });

export function addWorkspace(name: string, from: Pick<Workspace, 'preset' | 'layout'>): Workspace {
  const w: Workspace = { id: `ws-${crypto.randomUUID()}`, name: uniqueName(name), preset: from.preset, layout: from.layout };
  workspaceStore.set((s) => ({ ...s, list: [...s.list, w] }));
  return w;
}

/** The last workspace cannot be deleted. Returns the workspace to show next. */
export function deleteWorkspace(id: string): Workspace | null {
  const { list, activeId } = workspaceStore.get();
  if (list.length < 2) return null;
  const index = list.findIndex((w) => w.id === id);
  const rest = list.filter((w) => w.id !== id);
  const next = activeId === id ? rest[Math.max(0, index - 1)] : rest.find((w) => w.id === activeId)!;
  workspaceStore.set({ list: rest, activeId: next.id });
  return next;
}

/** Brings back built-in workspaces that were deleted. Existing ones are left alone. */
export function restorePresets() {
  workspaceStore.set((s) => ({
    ...s,
    list: [...s.list, ...PRESETS.filter((p) => !s.list.some((w) => w.id === p.id)).map(({ id, name }) => ({ id, name: uniqueName(name), preset: id }))],
  }));
}
