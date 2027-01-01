import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Command as CommandIcon, PanelBottom, PanelLeft, PanelRight, Plus } from 'lucide-react';
import { PRESETS, addWorkspace, activeWorkspace, deleteWorkspace, renameWorkspace, restorePresets, uniqueName, useWorkspaces, type Workspace } from './workspaces';
import { currentLayout, isRegionShown, reloadLayout, resetLayout, switchWorkspace, toggleRegion, useDock } from './layout';
import { showMenu, type MenuEntry } from './Menu';
import { formatKey, runCommand, shortcutLabel } from './commands';
import { createStore, useStore } from './store';
import { confirmDialog } from '../utils/confirm';

/** The workspace whose tab is being renamed. */
const renamingStore = createStore<string | null>(null);

export const startRename = (id = activeWorkspace().id) => renamingStore.set(id);

export function createFromCurrent() {
  const w = addWorkspace(uniqueName('Workspace'), { preset: activeWorkspace().preset, layout: currentLayout() });
  switchWorkspace(w.id);
  startRename(w.id);
}

export function createFromPreset(presetId: string) {
  const preset = PRESETS.find((p) => p.id === presetId)!;
  const w = addWorkspace(preset.name, { preset: preset.id });
  switchWorkspace(w.id);
  startRename(w.id);
}

export function duplicateWorkspace(w: Workspace = activeWorkspace()) {
  const copy = addWorkspace(`${w.name} copy`, { preset: w.preset, layout: w.id === activeWorkspace().id ? currentLayout() : w.layout });
  switchWorkspace(copy.id);
}

export async function removeWorkspace(w: Workspace = activeWorkspace()) {
  const ok = await confirmDialog(`Delete the "${w.name}" workspace?\n\nOnly the layout is removed. Open files, terminals and servers are not affected.`, { title: 'Delete workspace', confirmLabel: 'Delete', server: null });
  if (!ok) return;
  const wasActive = w.id === activeWorkspace().id;
  if (deleteWorkspace(w.id) && wasActive) reloadLayout();
}

export const newWorkspaceMenu = (): MenuEntry[] => [
  { label: 'From current layout', run: createFromCurrent },
  { heading: 'From a preset' },
  ...PRESETS.map((p) => ({ label: p.name, run: () => createFromPreset(p.id) })),
  'sep',
  { label: 'Restore deleted presets', run: restorePresets },
];

function workspaceMenu(w: Workspace, count: number): MenuEntry[] {
  const active = w.id === activeWorkspace().id;
  return [
    { label: 'Rename', run: () => startRename(w.id) },
    { label: 'Duplicate', run: () => duplicateWorkspace(w) },
    { label: 'Reset layout', disabled: !active, run: resetLayout },
    'sep',
    { label: 'Delete', danger: true, disabled: count < 2, run: () => removeWorkspace(w) },
  ];
}

function RenameField({ w }: { w: Workspace }) {
  const [name, setName] = useState(w.name);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && name.trim()) renameWorkspace(w.id, name);
    renamingStore.set(null);
  };
  const ref = useRef<HTMLInputElement>(null);
  // After the menu that started the rename has given focus back.
  useEffect(() => { const t = setTimeout(() => ref.current?.select(), 30); return () => clearTimeout(t); }, []);
  return (
    <input
      ref={ref}
      value={name}
      maxLength={32}
      aria-label="Workspace name"
      className="wb-workspace-rename"
      style={{ width: `${Math.max(8, name.length + 2)}ch` }}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); e.stopPropagation(); }}
    />
  );
}

/** Second row of the frame: workspaces on the left, command search and layout switches on the right. */
export function WorkspaceBar() {
  const { list, activeId } = useWorkspaces();
  const renaming = useStore(renamingStore);
  useDock(); // region buttons follow the layout
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => { tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }, [activeId, list.length]);

  const regions = [
    { id: 'left' as const, label: 'Left side', icon: PanelLeft, command: 'layout.left' },
    { id: 'bottom' as const, label: 'Bottom', icon: PanelBottom, command: 'layout.bottom' },
    { id: 'right' as const, label: 'Right side', icon: PanelRight, command: 'layout.right' },
  ];

  return (
    <div className="wb-toolbar">
      <div
        ref={tabs}
        role="tablist"
        aria-label="Workspaces"
        className="wb-workspaces"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          const i = list.findIndex((w) => w.id === activeId);
          const next = list[(i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length];
          switchWorkspace(next.id);
          requestAnimationFrame(() => requestAnimationFrame(() => tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()));
          e.preventDefault();
        }}
      >
        {list.map((w) => (renaming === w.id ? <RenameField key={w.id} w={w} /> : (
          <button
            key={w.id}
            type="button"
            role="tab"
            aria-selected={w.id === activeId}
            tabIndex={w.id === activeId ? 0 : -1}
            title={PRESETS.find((p) => p.id === w.id)?.description}
            onClick={() => switchWorkspace(w.id)}
            onDoubleClick={() => startRename(w.id)}
            onContextMenu={(e) => showMenu(e, `${w.name} workspace`, workspaceMenu(w, list.length))}
          >
            {w.name}
          </button>
        )))}
      </div>
      <button type="button" className="wb-icon-btn" title="New workspace" aria-label="New workspace" aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'New workspace', newWorkspaceMenu())}>
        <Plus size={14} />
      </button>
      <button type="button" className="wb-icon-btn wb-workspace-more" title="Workspace options" aria-label="Workspace options" aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'Workspace options', workspaceMenu(activeWorkspace(), list.length))}>
        <ChevronDown size={14} />
      </button>
      <span className="flex-1" />
      <button type="button" className="wb-command-button" onClick={() => runCommand('palette.show')}>
        <CommandIcon size={13} strokeWidth={1.75} aria-hidden />
        <span>Search commands</span>
        <kbd>{shortcutLabel('palette.show') || formatKey('')}</kbd>
      </button>
      <span className="wb-toolbar-sep" aria-hidden />
      {regions.map((r) => {
        const on = isRegionShown(r.id);
        const key = shortcutLabel(r.command);
        return (
          <button key={r.id} type="button" className="wb-icon-btn" aria-pressed={on} aria-label={`${r.label} panels`} title={`${on ? 'Hide' : 'Show'} ${r.label.toLowerCase()} panels${key ? ` (${key})` : ''}`} onClick={() => toggleRegion(r.id)}>
            <r.icon size={15} strokeWidth={1.75} />
          </button>
        );
      })}
    </div>
  );
}

