import type { SerializedDockview, DockviewApi, DockviewGroupPanel, IDockviewPanel, Position } from 'dockview-react';
import { createStore, useStore } from './store';
import { panelMeta, viewOf, PANELS, type PanelId, type Region } from './panels';
import { activeWorkspace, presetOf, saveLayout, setActiveWorkspaceId, type PresetGroup } from './workspaces';
import { logActivity } from './activityLog';

/**
 * Controls the panel layout. Everything that opens, moves or closes a panel goes through here, so menus, shortcuts,
 * the palette and drag and drop all act on the same state.
 */

let api: DockviewApi | null = null;
let restoring = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

export interface DockState {
  /** In the layout, shown or not. */
  open: string[];
  /** On screen now: the front tab of a visible group. */
  visible: string[];
  active: string | null;
  maximized: boolean;
  canUndo: boolean;
}

/** Earlier arrangements of the active workspace, for Undo Layout Change. */
let history: SerializedDockview[] = [];

const dockStore = createStore<DockState>({ open: [], visible: [], active: null, maximized: false, canUndo: false });
export const useDock = () => useStore(dockStore);
export const getDock = () => dockStore.get();

// --- Hosts ----------------------------------------------------------------------------------------------------
// Every panel's content lives in its own permanent element. The dock only moves that element around, so dragging,
// floating or closing a panel never remounts it: shells, streams, queries and unsaved edits survive.

const hosts = new Map<string, HTMLDivElement>();
let parking: HTMLDivElement | null = null;

function getParking() {
  if (!parking) {
    parking = document.createElement('div');
    parking.hidden = true;
    document.body.appendChild(parking);
  }
  return parking;
}

export function hostFor(id: string): HTMLDivElement {
  let host = hosts.get(id);
  if (!host) {
    host = document.createElement('div');
    host.className = 'dock-host';
    host.tabIndex = -1; // so F6 can move focus into a panel without fields
    host.dataset.panel = id;
    getParking().appendChild(host); // always in the document: some views look up elements by id
    hosts.set(id, host);
  }
  return host;
}

export function attachHost(id: string, slot: HTMLElement): () => void {
  const host = hostFor(id);
  slot.appendChild(host);
  return () => { if (host.parentElement === slot) getParking().appendChild(host); };
}

// --- State ----------------------------------------------------------------------------------------------------

function sync() {
  if (!api || restoring) return;
  dockStore.set({
    open: api.panels.map((p) => p.id),
    visible: api.groups.filter((g) => g.api.isVisible && g.activePanel).map((g) => g.activePanel!.id),
    active: api.activePanel?.id ?? null,
    maximized: api.hasMaximizedGroup(),
    canUndo: history.length > 0,
  });
}

function scheduleSave() {
  if (restoring) return;
  clearTimeout(saveTimer);
  const id = activeWorkspace().id;
  saveTimer = setTimeout(() => persist(id), 250);
}

function persist(id = activeWorkspace().id) {
  clearTimeout(saveTimer);
  // A maximized layout hides the other groups, so saving it would lose the real arrangement.
  if (!api || restoring || api.hasMaximizedGroup()) return;
  const next = api.toJSON();
  const previous = activeWorkspace().layout;
  // Switching tabs is not a layout change worth undoing; moving, closing or resizing is.
  if (id === activeWorkspace().id && previous && JSON.stringify(shape(previous)) !== JSON.stringify(shape(next))) {
    history = [...history, previous].slice(-30);
  }
  saveLayout(id, next);
  sync();
}

function shape(l: SerializedDockview) {
  return JSON.parse(JSON.stringify([l.grid, l.floatingGroups], (k, v) => (k === 'activeView' || k === 'id' ? undefined : v)));
}

// --- Building layouts -----------------------------------------------------------------------------------------

function add(id: PanelId, where: { position?: { referencePanel: string; direction: 'left' | 'right' | 'above' | 'below' | 'within' } | { direction: 'left' | 'right' | 'above' | 'below' }; size?: number; inactive?: boolean }) {
  const meta = panelMeta(id)!;
  const horizontal = where.position && (where.position.direction === 'left' || where.position.direction === 'right');
  return api!.addPanel({
    id,
    component: 'panel',
    title: meta.title,
    minimumWidth: meta.minWidth ?? 160,
    minimumHeight: meta.minHeight ?? 110,
    inactive: where.inactive,
    ...(where.position ? { position: where.position as never } : {}),
    ...(where.size ? (horizontal ? { initialWidth: where.size } : { initialHeight: where.size }) : {}),
  });
}

function buildPreset(groups: PresetGroup[]) {
  for (const g of groups) {
    const [first, ...rest] = g.panels;
    add(first, {
      size: g.size,
      position: g.beside ? { referencePanel: g.beside, direction: g.direction ?? 'right' } : g.direction ? { direction: g.direction } : undefined,
    });
    for (const id of rest) add(id, { position: { referencePanel: first, direction: 'within' }, inactive: true });
  }
  api!.getPanel(groups[0].panels[0])?.api.setActive();
}

function load() {
  if (!api) return;
  restoring = true;
  try {
    const w = activeWorkspace();
    if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
    if (w.layout) {
      try {
        api.fromJSON(w.layout);
      } catch (e) {
        logActivity('warning', 'Layout', `The saved layout of "${w.name}" could not be read, so its default was used`, String(e));
        saveLayout(w.id, undefined);
        api.clear();
        buildPreset(presetOf(w.preset).groups);
      }
    } else {
      api.clear();
      buildPreset(presetOf(w.preset).groups);
    }
  } finally {
    restoring = false;
  }
  ensureMain(); // also repairs a layout saved without one
  sync();
}

export function initDock(next: DockviewApi) {
  api = next;
  load();
  persist(); // a baseline, so the first change can be undone
  const subs = [
    api.onDidLayoutChange(() => { sync(); scheduleSave(); }),
    api.onDidActivePanelChange(sync),
    api.onDidMaximizedGroupChange(sync),
  ];
  const flush = () => persist();
  window.addEventListener('beforeunload', flush);
  return () => {
    window.removeEventListener('beforeunload', flush);
    subs.forEach((s) => s.dispose());
    if (api === next) api = null;
  };
}

export function switchWorkspace(id: string) {
  if (activeWorkspace().id === id) return;
  persist();
  setActiveWorkspaceId(id);
  history = [];
  load();
  persist();
  focusPanel(api?.activePanel);
}

/** Show the active workspace again after the list changed under it (delete, reset). */
export const reloadLayout = load;

export function resetLayout() {
  persist();
  const before = activeWorkspace().layout;
  if (before) history.push(before);
  saveLayout(activeWorkspace().id, undefined);
  load();
  persist();
}

/** The current arrangement, for "New workspace from this layout". */
export const currentLayout = () => (api && !api.hasMaximizedGroup() ? api.toJSON() : activeWorkspace().layout);

// --- Panels ---------------------------------------------------------------------------------------------------

/** The side a group plays: what most of its tabs are. A tie counts as the main area, so toggling a side never hides an editor. */
function regionOf(g: DockviewGroupPanel): Region {
  const count: Partial<Record<Region, number>> = {};
  g.panels.forEach((p) => { const r = panelMeta(p.id)?.region; if (r) count[r] = (count[r] ?? 0) + 1; });
  const side = (['left', 'right', 'bottom'] as const).find((r) => (count[r] ?? 0) * 2 > g.panels.length);
  return side ?? 'center';
}
const groupsIn = (region: Region) => (api?.groups ?? []).filter((g) => g.api.location.type === 'grid' && g.panels.length > 0 && regionOf(g) === region);
const groupFor = (region: Region): DockviewGroupPanel | undefined => groupsIn(region)[0];

function focusPanel(panel: IDockviewPanel | undefined) {
  if (!panel) return;
  panel.api.setActive();
  const host = hostFor(panel.id);
  // Wait for the dock to show the content before moving focus into it.
  requestAnimationFrame(() => {
    if (host.contains(document.activeElement)) return;
    const target = host.querySelector<HTMLElement>('.xterm-helper-textarea, .monaco-editor textarea, [data-autofocus]');
    (target ?? host).focus({ preventScroll: true });
  });
}

/** Shows a panel, adding it to its usual side when the layout does not have it. */
export function openPanel(id: PanelId, opts: { focus?: boolean } = {}) {
  if (!api) return;
  if (api.hasMaximizedGroup() && !api.getPanel(id)?.api.isMaximized()) api.exitMaximizedGroup();
  let panel = api.getPanel(id);
  if (!panel) {
    const meta = panelMeta(id)!;
    const home = groupFor(meta.region);
    if (home) {
      if (!home.api.isVisible) home.api.setVisible(true);
      panel = add(id, { position: { referencePanel: home.panels[0].id, direction: 'within' } });
    } else {
      const center = groupFor('center');
      if (meta.region === 'left') panel = add(id, { position: { direction: 'left' }, size: 248 });
      else if (meta.region === 'right') panel = add(id, { position: { direction: 'right' }, size: 288 });
      else if (meta.region === 'bottom') {
        panel = add(id, { position: center ? { referencePanel: center.panels[0].id, direction: 'below' } : { direction: 'below' }, size: 220 });
      } else {
        // No main area left: sit between the side panels, not outside them.
        const left = groupFor('left');
        panel = add(id, { position: left ? { referencePanel: left.panels[0].id, direction: 'right' } : undefined });
        // The sides had spread over the empty main area. Give it back.
        groupsIn('left').forEach((g) => g.api.isVisible && g.api.setSize({ width: 248 }));
        groupsIn('right').forEach((g) => g.api.isVisible && g.api.setSize({ width: 288 }));
        groupsIn('bottom').forEach((g) => g.api.isVisible && g.api.height > api!.height / 2 && g.api.setSize({ height: 220 }));
      }
    }
  }
  if (!panel.group.api.isVisible) panel.group.api.setVisible(true);
  if (opts.focus) focusPanel(panel);
  else panel.api.setActive();
}

export const closePanel = (id: string) => {
  const p = api?.getPanel(id);
  if (p) api!.removePanel(p);
};

/** Hides the panel's whole group and keeps its place and size, so showing it again changes nothing else. */
export function hidePanel(id: string) {
  const g = api?.getPanel(id)?.group;
  if (!g) return;
  if (g.api.location.type === 'grid') keepingSizes(() => g.api.setVisible(false));
  else closePanel(id);
  ensureMain();
  sync();
}

/** Showing or hiding one side must not stretch the others: the main area takes up the difference. */
function keepingSizes(change: () => void) {
  const before = (['left', 'right', 'bottom'] as const).flatMap((r) => groupsIn(r).filter((g) => g.api.isVisible).map((g) => ({ g, r, width: g.api.width, height: g.api.height })));
  change();
  if (!groupsIn('center').some((g) => g.api.isVisible)) return; // nothing else could take up the space
  for (const { g, r, width, height } of before) if (g.api.isVisible) g.api.setSize(r === 'bottom' ? { height } : { width });
}

/** With every main view closed and the rest hidden, the window would be blank. Bring a main view back instead. */
function ensureMain() {
  if (!api || api.hasMaximizedGroup() || !api.panels.length) return;
  if ([...groupsIn('center'), ...groupsIn('bottom')].some((g) => g.api.isVisible)) return;
  const hidden = groupsIn('center')[0];
  if (hidden) hidden.api.setVisible(true);
  else openPanel('view:servers');
}

export const isShown = (id: string) => dockStore.get().visible.includes(id);
export const togglePanel = (id: PanelId, focus = true) => (isShown(id) ? hidePanel(id) : openPanel(id, { focus }));

const REGION_DEFAULT: Record<Exclude<Region, 'center'>, PanelId> = { left: 'explorer', right: 'inspector', bottom: 'terminal' };
export const isRegionShown = (region: Region) => groupsIn(region).some((g) => g.api.isVisible);

export function toggleRegion(region: Exclude<Region, 'center'>) {
  if (!api) return;
  const groups = groupsIn(region);
  if (groups.length) {
    const show = !isRegionShown(region);
    keepingSizes(() => groups.forEach((g) => g.api.setVisible(show)));
  } else keepingSizes(() => openPanel(REGION_DEFAULT[region]));
  ensureMain();
  sync();
}

// --- Acting on the active panel ------------------------------------------------------------------------------

const target = (id?: string) => (id ? api?.getPanel(id) : api?.activePanel);

export function toggleMaximize(id?: string) {
  if (!api) return;
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  else {
    const p = target(id);
    if (p?.api.location.type === 'grid') p.api.maximize();
  }
  sync();
}

export function floatPanel(id?: string) {
  const p = target(id);
  if (!p || !api || p.api.location.type === 'floating') return;
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  const width = Math.min(640, Math.round(api.width * 0.6));
  const height = Math.min(420, Math.round(api.height * 0.6));
  api.addFloatingGroup(p, { width, height, x: Math.round((api.width - width) / 2), y: Math.round((api.height - height) / 3) });
}

/** Puts a floating panel back on its usual side. */
export function dockPanel(id?: string) {
  const p = target(id);
  if (!p || p.api.location.type !== 'floating') return;
  const pid = p.id as PanelId;
  api!.removePanel(p);
  openPanel(pid, { focus: true });
}

/** Moves one tab into a new split on that side of its group, or of the panel next to it. */
export function movePanel(direction: 'left' | 'right' | 'top' | 'bottom', id?: string) {
  const p = target(id);
  if (!p || !api) return;
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  if (p.group.panels.length > 1) {
    p.api.moveTo({ group: p.group, position: direction as Position });
    return;
  }
  const word = { left: 'left', right: 'right', top: 'up', bottom: 'down' }[direction] as never;
  const neighbour = api.adjacentGroupInDirection(p.group, word) as DockviewGroupPanel | undefined;
  if (neighbour) p.api.moveTo({ group: neighbour, position: 'center' });
}

export function resizePanel(dw: number, dh: number) {
  const g = api?.activeGroup;
  if (!g) return;
  if (dw) g.api.setSize({ width: g.api.width + dw });
  if (dh) g.api.setSize({ height: g.api.height + dh });
}

export function focusNextGroup(step: 1 | -1) {
  if (!api) return;
  const groups = api.groups.filter((g) => g.api.isVisible && g.activePanel);
  if (!groups.length) return;
  const i = groups.findIndex((g) => g === api!.activeGroup);
  focusPanel(groups[(i + step + groups.length) % groups.length].activePanel);
}

export function closeOthers(id: string) {
  const g = api?.getPanel(id)?.group;
  g?.panels.filter((p) => p.id !== id).forEach((p) => api!.removePanel(p));
}

export function undoLayout() {
  persist(); // record a change still waiting to be saved
  const previous = history.pop();
  if (!previous) return;
  saveLayout(activeWorkspace().id, previous);
  load();
}
export const setPanelTitle = (id: PanelId, title: string) => {
  const p = api?.getPanel(id);
  if (p && p.title !== title) p.api.setTitle(title);
};

/** The main view to treat as current: the active one, or the front tab of the main area. */
export function frontView() {
  const { active, visible } = dockStore.get();
  return (active && viewOf(active)) || visible.map(viewOf).find(Boolean) || null;
}

export const ALL_PANEL_IDS = PANELS.map((p) => p.id);
