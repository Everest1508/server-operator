import type { ElementType } from 'react';
import { Activity, BookOpen, Database, FilePlus2, FolderGit2, FolderTree, Globe, ScrollText, Send, Settings, ShieldCheck, SlidersHorizontal, SquareTerminal, TerminalSquare, Users, Container, CloudUpload, FileCode, NotebookText, Server } from 'lucide-react';
import type { FeatureFlags, ViewId } from '../types';

export type ToolId = 'explorer' | 'projects' | 'inspector' | 'terminal' | 'compose-logs' | 'activity';
export type PanelId = ToolId | `view:${ViewId}`;
export type Region = 'left' | 'center' | 'right' | 'bottom';

export interface PanelMeta {
  id: PanelId;
  title: string;
  icon: ElementType;
  /** Where the panel goes when it is opened and the layout has no place for it yet. */
  region: Region;
  minWidth?: number;
  minHeight?: number;
  /** Stays mounted after closing or hiding, because it holds a live shell, query or unsaved work. */
  keepAlive?: boolean;
  flag?: keyof FeatureFlags;
}

const tool = (id: ToolId, title: string, icon: ElementType, region: Region, extra: Partial<PanelMeta> = {}): PanelMeta => ({ id, title, icon, region, ...extra });
const view = (id: ViewId, title: string, icon: ElementType, extra: Partial<PanelMeta> = {}): PanelMeta => ({
  id: `view:${id}`, title, icon, region: 'center', minWidth: 320, minHeight: 160, ...extra,
});

export const PANELS: PanelMeta[] = [
  tool('explorer', 'Explorer', FolderTree, 'left', { minWidth: 190, keepAlive: true }),
  tool('projects', 'Projects', FolderGit2, 'right', { minWidth: 190 }),
  tool('inspector', 'Inspector', SlidersHorizontal, 'right', { minWidth: 230 }),
  tool('terminal', 'Terminal', SquareTerminal, 'bottom', { minHeight: 110, keepAlive: true }),
  tool('compose-logs', 'Compose Logs', ScrollText, 'bottom', { minHeight: 110, keepAlive: true }),
  tool('activity', 'Activity', Activity, 'bottom', { minHeight: 110 }),
  view('servers', 'Servers', Server, { flag: 'servers' }),
  view('files', 'Editor', FileCode, { flag: 'files', keepAlive: true }),
  view('docker', 'Docker', Container, { flag: 'docker' }),
  view('database', 'Database', Database, { flag: 'database', keepAlive: true }),
  view('firewall', 'Security & Firewall', ShieldCheck, { flag: 'firewall' }),
  view('webserver', 'Web Server', Globe, { flag: 'serverAdmin' }),
  view('templates', 'New from Template', FilePlus2, { flag: 'configCreators' }),
  view('logs', 'Server Logs', ScrollText),
  view('api', 'API Tester', Send),
  view('commands', 'Commands', TerminalSquare),
  view('deploy', 'Deploy', CloudUpload, { flag: 'deployModule', keepAlive: true }),
  view('notes', 'Overview & Notes', NotebookText, { flag: 'notes' }),
  view('team', 'Teams', Users),
  view('guide', 'Feature Guide', BookOpen),
  view('settings', 'Settings', Settings),
];

const byId = new Map(PANELS.map((p) => [p.id, p]));
export const panelMeta = (id: string) => byId.get(id as PanelId);
export const viewOf = (id: string): ViewId | null => (id.startsWith('view:') && byId.has(id as PanelId) ? (id.slice(5) as ViewId) : null);
