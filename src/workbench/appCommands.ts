import type { ServerConnection, ViewId } from '../types';
import type { MenuBarMenu } from '../components/TitleBar';
import { runEditCommand } from '../components/TitleBar';
import { sendEditorAction } from '../components/EditorArea';
import { QUICK_OPEN_EVENT } from '../components/QuickOpen';
import { showSettingsTab } from '../components/SettingsView';
import { applyTheme, customChoiceId, listAllThemes, loadThemeChoice } from '../utils/customThemes';
import { alertDialog, confirmDialog } from '../utils/confirm';
import packageJson from '../../package.json';
import { isMac, type Command } from './commands';
import { PANELS, viewOf } from './panels';
import * as dock from './layout';
import { commandEntry, type MenuEntry } from './Menu';
import { openPalette } from './CommandPalette';
import { activeWorkspace, workspaceStore, PRESETS } from './workspaces';
import { createFromCurrent, createFromPreset, duplicateWorkspace, removeWorkspace, startRename } from './WorkspaceBar';
import { prefsStore, updatePrefs } from './prefs';
import { clearActivity } from './activityLog';

/** What the commands need from the app. */
export interface AppActions {
  currentServer: ServerConnection | null;
  servers: ServerConnection[];
  openServerIds: string[];
  activeFile: string | null;
  openFiles: string[];
  dirtyFiles: string[];
  isViewAvailable: (view: ViewId) => boolean;
  showView: (view: ViewId) => void;
  connect: (server: ServerConnection) => void;
  disconnect: () => void;
  selectFile: (path: string) => void;
  closeFile: (path: string) => void;
  revealFile: (path: string) => void;
  refreshFiles: () => void;
  refreshDocker: () => void;
  openLocalFolder: () => void;
}

const terminalAction = (action: 'new' | 'split' | 'find') => {
  dock.openPanel('terminal', { focus: true });
  // The panel may only just have been added.
  setTimeout(() => window.dispatchEvent(new CustomEvent('serop-terminal-action', { detail: action })), 50);
};

const THEMES: [string, string][] = [['default', 'Serop Dark'], ['light', 'Serop Light'], ['slate', 'Slate'], ['graphite', 'Graphite'], ['midnight', 'Midnight'], ['paper', 'Paper']];

const VIEW_KEYS: Partial<Record<ViewId, string>> = {
  servers: 'Alt+1', files: 'Alt+2', docker: 'Alt+3', database: 'Alt+4', logs: 'Alt+5', deploy: 'Alt+6', api: 'Alt+7', settings: 'Mod+,',
};

export function buildCommands(a: AppActions): Command[] {
  const server = a.currentServer;
  const shell = !!server && !server.projectLock;
  const { visible, active, maximized, canUndo } = dock.getDock();
  const file = a.activeFile;
  const realFile = file && !file.includes('://') ? file : null;
  const fileStep = (step: number) => {
    if (!file) return;
    const i = a.openFiles.indexOf(file);
    a.selectFile(a.openFiles[(i + step + a.openFiles.length) % a.openFiles.length]);
  };
  const workspaces = workspaceStore.get();

  const commands: Command[] = [
    // --- File
    { id: 'file.quickOpen', category: 'File', title: 'Go to File…', key: 'Mod+P', enabled: !!server, run: () => window.dispatchEvent(new Event(QUICK_OPEN_EVENT)) },
    { id: 'file.openLocal', category: 'File', title: 'Open Local Folder…', key: 'Mod+O', run: a.openLocalFolder },
    { id: 'file.openPath', category: 'File', title: 'Open by Path…', enabled: !!server, run: () => { a.showView('files'); setTimeout(() => sendEditorAction('open-path'), 50); } },
    { id: 'file.new', category: 'File', title: 'New File…', key: 'Mod+N', enabled: !!server, run: () => { a.showView('files'); setTimeout(() => sendEditorAction('new-file'), 50); } },
    { id: 'file.save', category: 'File', title: 'Save', key: 'Mod+S', enabled: !!file, run: () => sendEditorAction('save') },
    { id: 'file.saveSudo', category: 'File', title: 'Save as sudo', enabled: !!realFile, run: () => sendEditorAction('save-sudo') },
    { id: 'file.download', category: 'File', title: 'Download a Copy…', enabled: !!realFile, run: () => sendEditorAction('download') },
    { id: 'file.reveal', category: 'File', title: 'Show in Explorer', enabled: !!realFile, run: () => realFile && a.revealFile(realFile) },
    { id: 'file.close', category: 'File', title: 'Close File', key: 'Mod+W', scope: 'files', enabled: !!file, run: () => file && a.closeFile(file) },
    { id: 'file.next', category: 'File', title: 'Next File', key: 'Mod+PageDown', enabled: a.openFiles.length > 1, run: () => fileStep(1) },
    { id: 'file.previous', category: 'File', title: 'Previous File', key: 'Mod+PageUp', enabled: a.openFiles.length > 1, run: () => fileStep(-1) },
    { id: 'file.refresh', category: 'File', title: 'Reload File Explorer', enabled: !!server, run: a.refreshFiles },

    // --- Servers
    { id: 'server.switch', category: 'Server', title: 'Switch Server…', key: 'Mod+Shift+S', run: () => openPalette('Server: ') },
    { id: 'server.disconnect', category: 'Server', title: server ? `Disconnect from ${server.name}` : 'Disconnect', enabled: !!server, run: a.disconnect },
    { id: 'docker.refresh', category: 'Docker', title: 'Refresh Containers', enabled: !!server, run: a.refreshDocker },
    ...a.servers.filter((s) => s.id !== server?.id).map((s): Command => ({
      id: `server.open:${s.id}`, category: 'Server', keywords: s.host,
      title: `${a.openServerIds.includes(s.id) ? 'Switch to' : s.connectionType === 'local' ? 'Open' : 'Connect to'} ${s.name}${s.production ? ' (production)' : ''}`,
      run: () => a.connect(s),
    })),

    // --- Views and panels
    ...PANELS.map((p): Command => {
      const view = viewOf(p.id);
      const shown = visible.includes(p.id);
      if (view) {
        return { id: `view.${view}`, category: 'Go', title: p.title, key: VIEW_KEYS[view], checked: shown, enabled: a.isViewAvailable(view), run: () => { a.showView(view); dock.openPanel(p.id, { focus: true }); } };
      }
      const keys: Record<string, string> = { explorer: 'Mod+Shift+E', inspector: 'Mod+Shift+I', terminal: 'Mod+`', activity: 'Mod+Shift+A' };
      return { id: `panel.${p.id}`, category: 'Panel', title: p.title, key: keys[p.id], checked: shown, keywords: 'show hide toggle', enabled: p.id !== 'terminal' || !server?.projectLock, run: () => dock.togglePanel(p.id) };
    }),
    { id: 'layout.left', category: 'Layout', title: 'Toggle Left Side', key: 'Mod+B', checked: dock.isRegionShown('left'), run: () => dock.toggleRegion('left') },
    { id: 'layout.bottom', category: 'Layout', title: 'Toggle Bottom', key: 'Mod+J', checked: dock.isRegionShown('bottom'), run: () => dock.toggleRegion('bottom') },
    { id: 'layout.right', category: 'Layout', title: 'Toggle Right Side', key: 'Mod+Alt+B', checked: dock.isRegionShown('right'), run: () => dock.toggleRegion('right') },
    { id: 'layout.undo', category: 'Layout', title: 'Undo Layout Change', key: 'Mod+Alt+Z', enabled: canUndo, run: dock.undoLayout },
    { id: 'panel.maximize', category: 'Panel', title: maximized ? 'Restore Panels' : 'Maximize Panel', key: 'Mod+Shift+M', enabled: maximized || !!active, run: () => dock.toggleMaximize() },
    { id: 'panel.next', category: 'Panel', title: 'Focus Next Panel', key: 'F6', run: () => dock.focusNextGroup(1) },
    { id: 'panel.previous', category: 'Panel', title: 'Focus Previous Panel', key: 'Shift+F6', run: () => dock.focusNextGroup(-1) },
    { id: 'panel.float', category: 'Panel', title: 'Float Panel', enabled: !!active, run: () => dock.floatPanel() },
    { id: 'panel.dock', category: 'Panel', title: 'Dock Floating Panel', enabled: !!active, run: () => dock.dockPanel() },
    { id: 'panel.close', category: 'Panel', title: 'Close Panel', key: 'Mod+Shift+W', enabled: !!active, run: () => active && dock.closePanel(active) },
    ...(['left', 'right', 'top', 'bottom'] as const).map((d): Command => ({
      id: `panel.move.${d}`, category: 'Panel', title: `Move Panel ${{ left: 'Left', right: 'Right', top: 'Up', bottom: 'Down' }[d]}`, enabled: !!active, run: () => dock.movePanel(d),
    })),
    ...([['Wider', 'Right', 40, 0], ['Narrower', 'Left', -40, 0], ['Taller', 'Up', 0, 40], ['Shorter', 'Down', 0, -40]] as const).map(([word, arrow, w, h]): Command => ({
      id: `panel.resize.${word.toLowerCase()}`, category: 'Panel', title: `Make Panel ${word}`, key: `Mod+Alt+${arrow}`, enabled: !!active, run: () => dock.resizePanel(w, h),
    })),

    // --- Workspaces
    ...workspaces.list.map((w, i): Command => ({
      id: `workspace.open:${w.id}`, category: 'Workspace', title: `Switch to ${w.name}`, key: i < 9 ? `Mod+${i + 1}` : undefined, checked: w.id === workspaces.activeId, run: () => dock.switchWorkspace(w.id),
    })),
    { id: 'workspace.new', category: 'Workspace', title: 'New from Current Layout', run: createFromCurrent },
    ...PRESETS.map((p): Command => ({ id: `workspace.preset:${p.id}`, category: 'Workspace', title: `New from ${p.name} Preset`, keywords: p.description, run: () => createFromPreset(p.id) })),
    { id: 'workspace.rename', category: 'Workspace', title: 'Rename Workspace', run: () => startRename() },
    { id: 'workspace.duplicate', category: 'Workspace', title: 'Duplicate Workspace', run: () => duplicateWorkspace() },
    { id: 'workspace.reset', category: 'Workspace', title: 'Reset Layout', run: dock.resetLayout },
    { id: 'workspace.delete', category: 'Workspace', title: `Delete ${activeWorkspace().name}…`, enabled: workspaces.list.length > 1, run: () => removeWorkspace() },

    // --- Terminal
    { id: 'terminal.new', category: 'Terminal', title: 'New Terminal', key: 'Mod+Shift+`', enabled: shell, run: () => terminalAction('new') },
    { id: 'terminal.split', category: 'Terminal', title: 'Split Terminal', enabled: shell, run: () => terminalAction('split') },
    { id: 'terminal.find', category: 'Terminal', title: 'Find in Terminal', enabled: shell, run: () => terminalAction('find') },

    // --- Preferences
    { id: 'palette.show', category: 'Help', title: 'Command Palette', key: 'Mod+Shift+P', run: () => openPalette() },
    { id: 'prefs.keyboard', category: 'Preferences', title: 'Keyboard Shortcuts', run: () => { showSettingsTab('keyboard'); a.showView('settings'); } },
    { id: 'prefs.terminal', category: 'Preferences', title: 'Terminal Settings', run: () => { showSettingsTab('terminal'); a.showView('settings'); } },
    { id: 'prefs.density', category: 'Preferences', title: prefsStore.get().density === 'compact' ? 'Use Comfortable Spacing' : 'Use Compact Spacing', run: () => updatePrefs({ density: prefsStore.get().density === 'compact' ? 'comfortable' : 'compact' }) },
    ...[...THEMES, ...listAllThemes().map((t): [string, string] => [customChoiceId(t.id), t.name])].map(([id, name]): Command => ({
      id: `theme.${id}`, category: 'Theme', title: name, checked: loadThemeChoice() === id, keywords: 'colour color appearance', run: () => applyTheme(id),
    })),
    { id: 'activity.clear', category: 'Panel', title: 'Clear Activity', run: clearActivity },

    // --- Window
    {
      id: 'window.reload', category: 'Window', title: 'Reload Window', key: 'Mod+R',
      run: async () => {
        const n = a.dirtyFiles.length;
        if (n && !(await confirmDialog(`${n === 1 ? '1 file has' : `${n} files have`} unsaved changes.\n\nReloading discards them and closes every terminal.`, { title: 'Reload window', confirmLabel: 'Reload', server: null }))) return;
        window.location.reload();
      },
    },
    {
      id: 'window.fullscreen', category: 'Window', title: 'Toggle Full Screen', key: 'F11',
      run: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
    },
    { id: 'window.devtools', category: 'Window', title: 'Developer Tools', key: 'F12', enabled: !!window.serverOperator?.openDevTools, run: () => window.serverOperator?.openDevTools?.() },
    { id: 'window.exit', category: 'Window', title: 'Exit', key: isMac ? 'Mod+Q' : undefined, run: () => (isMac && window.serverOperator?.quitApp ? window.serverOperator.quitApp() : window.serverOperator?.closeWindow?.()) },
    { id: 'help.about', category: 'Help', title: 'About Server Operator', run: () => alertDialog(`Version ${packageJson.version}\nBuilt by BeForth with Electron, React and TypeScript.`, 'Server Operator') },
    { id: 'help.github', category: 'Help', title: 'View on GitHub', run: () => window.serverOperator?.openReleasePage?.('https://github.com/everest1508/server-operator') },
  ];
  return commands;
}

const edit = (label: string, command: Parameters<typeof runEditCommand>[0], key: string): MenuEntry => ({
  label, shortcut: isMac ? key.replace('Ctrl+', '⌘').replace('Shift+', '⇧') : key, run: () => runEditCommand(command),
});
const c = commandEntry;
const goMenu = (views: ViewId[]) => views.map((v) => c(`view.${v}`));

export const APP_MENUS: MenuBarMenu[] = [
  { id: 'file', label: 'File', items: () => [c('file.new'), c('view.templates', { label: 'New from Template…' }), c('file.quickOpen'), c('file.openPath'), c('file.openLocal'), 'sep', c('file.save'), c('file.saveSudo'), c('file.download'), c('file.close'), 'sep', c('view.settings'), c('window.reload'), 'sep', c('window.exit', isMac ? {} : { shortcut: 'Alt+F4' })] },
  { id: 'edit', label: 'Edit', items: () => [edit('Undo', 'undo', 'Ctrl+Z'), edit('Redo', 'redo', isMac ? 'Ctrl+Shift+Z' : 'Ctrl+Y'), 'sep', edit('Cut', 'cut', 'Ctrl+X'), edit('Copy', 'copy', 'Ctrl+C'), edit('Paste', 'paste', 'Ctrl+V'), 'sep', edit('Select All', 'selectAll', 'Ctrl+A')] },
  {
    id: 'view', label: 'View',
    items: () => [c('palette.show'), 'sep', { heading: 'Panels' }, c('panel.explorer'), c('panel.projects'), c('panel.inspector'), c('panel.terminal'), c('panel.compose-logs'), c('panel.activity'), 'sep', c('panel.maximize'), c('layout.undo'), 'sep', c('prefs.density'), c('window.fullscreen'), c('window.devtools')],
  },
  { id: 'go', label: 'Go', items: () => [...goMenu(['servers', 'files', 'docker', 'database', 'firewall', 'webserver', 'logs']), 'sep', ...goMenu(['api', 'deploy', 'notes', 'team', 'guide']), 'sep', c('panel.next'), c('panel.previous')] },
  { id: 'server', label: 'Server', items: () => [c('server.switch'), c('server.disconnect'), 'sep', c('docker.refresh'), c('file.refresh')] },
  { id: 'terminal', label: 'Terminal', items: () => [c('terminal.new'), c('terminal.split'), c('terminal.find'), 'sep', c('prefs.terminal')] },
  {
    id: 'workspace', label: 'Workspace',
    items: () => [...workspaceStore.get().list.map((w) => c(`workspace.open:${w.id}`, { label: w.name })), 'sep', c('workspace.new'), c('workspace.rename'), c('workspace.duplicate'), c('workspace.reset'), 'sep', c('workspace.delete', { danger: true })],
  },
  { id: 'help', label: 'Help', items: () => [c('view.guide'), c('prefs.keyboard'), 'sep', c('help.github'), c('help.about')] },
];
