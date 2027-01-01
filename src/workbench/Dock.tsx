import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DockviewReact, type DockviewApi, type DockviewTheme, type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps, type IDockviewPanelProps } from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { Maximize2, Minimize2, MoreHorizontal, X } from 'lucide-react';
import { attachHost, closeOthers, closePanel, dockPanel, floatPanel, hidePanel, initDock, movePanel, toggleMaximize, useDock } from './layout';
import { panelMeta } from './panels';
import { CommandList } from './CommandList';
import { commandEntry, showMenu, type MenuEntry } from './Menu';
import { shortcutLabel } from './commands';

const THEME: DockviewTheme = { name: 'serop', className: 'dockview-theme-serop', dndPanelOverlay: 'group', dndTabIndicator: 'line' };

function PanelSlot({ api }: IDockviewPanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => attachHost(api.id, ref.current!), [api.id]);
  return <div ref={ref} className="dock-slot" />;
}

function panelMenu(id: string, floating: boolean, tabs: number): MenuEntry[] {
  return [
    { label: 'Maximize', disabled: floating, run: () => toggleMaximize(id), shortcut: shortcutLabel('panel.maximize') },
    floating ? { label: 'Dock', run: () => dockPanel(id) } : { label: 'Float', run: () => floatPanel(id) },
    'sep',
    { label: 'Move left', disabled: floating, run: () => movePanel('left', id) },
    { label: 'Move right', disabled: floating, run: () => movePanel('right', id) },
    { label: 'Move up', disabled: floating, run: () => movePanel('top', id) },
    { label: 'Move down', disabled: floating, run: () => movePanel('bottom', id) },
    'sep',
    { label: tabs > 1 ? 'Hide group' : 'Hide', run: () => hidePanel(id) },
    { label: 'Close', run: () => closePanel(id) },
    { label: 'Close others', disabled: tabs < 2, run: () => closeOthers(id) },
    'sep',
    commandEntry('workspace.reset'),
  ];
}

function Tab({ api }: IDockviewPanelHeaderProps) {
  const [title, setTitle] = useState(api.title);
  useEffect(() => { const d = api.onDidTitleChange((e) => setTitle(e.title)); return () => d.dispose(); }, [api]);
  const Icon = panelMeta(api.id)?.icon;
  const menu = () => panelMenu(api.id, api.location.type === 'floating', api.group.panels.length);
  return (
    <div
      className="wb-tab"
      onContextMenu={(e) => showMenu(e, `${title} panel`, menu())}
      onDoubleClick={() => toggleMaximize(api.id)}
      onAuxClick={(e) => { if (e.button === 1) closePanel(api.id); }}
    >
      {Icon && <Icon size={13} strokeWidth={1.75} aria-hidden />}
      <span className="truncate">{title}</span>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Close ${title}`}
        title="Close"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); closePanel(api.id); }}
      >
        <X size={12} />
      </button>
    </div>
  );
}

function GroupActions({ activePanel, group, location }: IDockviewHeaderActionsProps) {
  const { maximized } = useDock();
  if (!activePanel) return null;
  const floating = location?.type === 'floating';
  const title = activePanel.title ?? '';
  return (
    <div className="wb-group-actions">
      {!floating && (
        <button type="button" title={`${maximized ? 'Restore' : 'Maximize'} (${shortcutLabel('panel.maximize')})`} aria-label={maximized ? 'Restore panels' : `Maximize ${title}`} onClick={() => toggleMaximize(activePanel.id)}>
          {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
      )}
      <button type="button" title="Panel options" aria-label={`${title} options`} aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, `${title} panel`, panelMenu(activePanel.id, floating, group.panels.length))}>
        <MoreHorizontal size={14} />
      </button>
    </div>
  );
}

const HINTS = ['view.files', 'view.servers', 'palette.show', 'file.quickOpen', 'workspace.reset'];

/** Shown when every panel is closed. */
const EmptyDock = () => <CommandList title="No panels open" ids={HINTS} />;

const COMPONENTS = { panel: PanelSlot };

export function Dock() {
  const api = useRef<DockviewApi | null>(null);
  // onReady fires once per dock, but effects can run twice (StrictMode), so the controller is bound here.
  useEffect(() => (api.current ? initDock(api.current) : undefined), []);
  return (
    <DockviewReact
      theme={THEME}
      components={COMPONENTS}
      defaultTabComponent={Tab}
      rightHeaderActionsComponent={GroupActions}
      watermarkComponent={EmptyDock}
      defaultRenderer="always"
      floatingGroupBounds="boundedWithinViewport"
      onReady={(e) => { api.current = e.api; }}
    />
  );
}
