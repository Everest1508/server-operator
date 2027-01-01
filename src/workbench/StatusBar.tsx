import type { ReactNode } from 'react';
import { AlertTriangle, CircleDot, CircleOff, Loader2, ShieldAlert } from 'lucide-react';
import packageJson from '../../package.json';
import type { ServerConnection } from '../types';
import { useActivity } from './activityLog';
import { openPanel, useDock } from './layout';
import { runCommand, shortcutLabel } from './commands';
import { panelMeta } from './panels';
import { useWorkspaces } from './workspaces';

interface StatusBarProps {
  server: ServerConnection | null;
  openServers: number;
  connectingTo: string | null;
  deploys: number;
  dirtyCount: number;
  proxyOn: boolean;
  branch: ReactNode;
}

/** Left: things about the connection. Right: things about the window. */
export function StatusBar({ server, openServers, connectingTo, deploys, dirtyCount, proxyOn, branch }: StatusBarProps) {
  const errors = useActivity().filter((e) => e.level === 'error').length;
  const { active, maximized } = useDock();
  const { list, activeId } = useWorkspaces();
  const address = !server ? '' : server.projectLock ? server.projectLock.projectName : server.connectionType === 'local' ? 'Local folder' : `${server.username}@${server.host}`;
  return (
    <footer className="wb-status" aria-label="Status bar" data-production={server?.production || undefined}>
      <button type="button" onClick={() => runCommand('server.switch')} title={server ? 'Switch server' : 'Choose a server'}>
        {connectingTo ? <Loader2 size={12} className="animate-spin" /> : server ? (server.production ? <ShieldAlert size={12} /> : <CircleDot size={12} className="text-success" />) : <CircleOff size={12} />}
        {connectingTo ? `Connecting to ${connectingTo}…` : server ? server.name : 'Not connected'}
      </button>
      {server && address !== server.name && <span className="wb-status-wide">{address}</span>}
      {server?.production && <strong>Production</strong>}
      {openServers > 1 && <span className="wb-status-wide">{openServers} servers open</span>}
      {branch && <span className="wb-status-wide">{branch}</span>}
      {proxyOn && <span className="wb-status-wide">SOCKS proxy on</span>}
      {deploys > 0 && (
        <button type="button" onClick={() => openPanel('view:deploy', { focus: true })} title="Show the running deploy">
          <Loader2 size={12} className="animate-spin" />{deploys === 1 ? 'Deploy running' : `${deploys} deploys running`}
        </button>
      )}
      <span className="flex-1" />
      {dirtyCount > 0 && <button type="button" onClick={() => openPanel('view:files', { focus: true })} title="Show the editor">{dirtyCount} unsaved</button>}
      {errors > 0 && (
        <button type="button" onClick={() => openPanel('activity')} title="Show errors in Activity"><AlertTriangle size={12} className="text-error" />{errors}</button>
      )}
      {maximized && <button type="button" onClick={() => runCommand('panel.maximize')} title={`Restore (${shortcutLabel('panel.maximize')})`}>{panelMeta(active ?? '')?.title ?? 'Panel'} maximized</button>}
      <span className="wb-status-wide">{list.find((w) => w.id === activeId)?.name}</span>
      <button type="button" className="wb-status-wide" onClick={() => runCommand('help.about')} title="About Server Operator">v{packageJson.version}</button>
    </footer>
  );
}
