import { useState } from 'react';
import { Cloud, Loader2, MonitorCog, Plus, Search, Server } from 'lucide-react';
import type { ServerConnection, ViewId } from '../types';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

type FeatureView = Extract<ViewId, 'files' | 'docker' | 'database' | 'firewall' | 'webserver' | 'deploy' | 'notes'>;

const CONTENT: Record<FeatureView, { title: string; text: string }> = {
  files: { title: 'Connect to see files', text: 'Browse, edit, upload and download files on the server.' },
  docker: { title: 'Connect to see containers', text: 'Start, stop and restart containers, read their logs and open a shell.' },
  database: { title: 'Connect to see databases', text: 'Open MySQL, PostgreSQL, Redis and SQLite, even when they are closed to the internet.' },
  firewall: { title: 'Connect to check security', text: 'See open ports, change firewall rules and run a security check.' },
  webserver: { title: 'Connect to manage the web server', text: 'NGINX, HTTPS certificates and cron jobs.' },
  deploy: { title: 'Connect to run project commands', text: 'Deploy, restart and back up a project, and check its Git history.' },
  notes: { title: 'Connect to see server notes', text: 'General notes in the side panel work without a server.' },
};

interface Props {
  view: FeatureView;
  servers: ServerConnection[];
  connectingTo: string | null;
  onSelectServer: (s: ServerConnection) => void;
  onManageServers: () => void;
}

/** Shown in place of a view that needs a server: what it is for in one line, and the servers to pick from. */
export function DisconnectedView({ view, servers, connectingTo, onSelectServer, onManageServers }: Props) {
  const [filter, setFilter] = useState('');
  const { title, text } = CONTENT[view];
  const q = filter.trim().toLowerCase();
  const shown = servers.filter((s) => !q || [s.name, s.host, s.username].some((v) => v?.toLowerCase().includes(q)));

  return (
    <div className="flex min-h-0 flex-1 justify-center bg-bg-primary px-6 pb-6 pt-[min(9vh,72px)] select-none">
      <div className="flex min-h-0 w-full max-w-[520px] flex-col">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-text-primary">{title}</h2>
            <p className="mt-0.5 text-xs leading-[18px] text-text-secondary">{text}</p>
          </div>
          {servers.length > 0 && <Button variant="outline" size="sm" className="shrink-0" onClick={onManageServers}>Manage servers</Button>}
        </div>

        {servers.length === 0 ? (
          <Button className="mt-4 self-start" onClick={onManageServers}><Plus size={13} />Add a server</Button>
        ) : (
          <>
            {servers.length > 5 && <div className="mt-4 shrink-0"><Input size="sm" leftIcon={<Search />} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a server" aria-label="Find a server" /></div>}
            <div role="list" aria-label="Servers" className={`${servers.length > 5 ? 'mt-2' : 'mt-4'} min-h-0 overflow-y-auto border-y border-border`}>
              {shown.map((s) => {
                const local = s.connectionType === 'local';
                const Icon = local ? MonitorCog : s.connectionType === 'cloudflare' ? Cloud : Server;
                const busy = connectingTo === s.id;
                return (
                  <div key={s.id} role="listitem" className="border-b border-border last:border-0">
                    <button type="button" className="wb-list-row group !min-h-[34px] disabled:cursor-default disabled:opacity-60" disabled={connectingTo !== null} onClick={() => onSelectServer(s)}
                      style={{ boxShadow: s.color || s.production ? `inset 2px 0 ${s.color || 'var(--color-error)'}` : undefined }}>
                      <Icon size={14} strokeWidth={1.75} />
                      <span className="max-w-[45%] shrink-0 truncate text-text-primary">{s.name}</span>
                      {s.production && <span className="shrink-0 text-error">Production</span>}
                      <span className="min-w-0 flex-1 truncate font-mono text-text-muted">{local ? 'This computer' : `${s.username}@${s.host}`}</span>
                      <span className="flex shrink-0 items-center gap-1.5 text-text-secondary group-hover:text-accent group-focus-visible:text-accent">
                        {busy && <Loader2 size={12} className="animate-spin" />}{busy ? 'Connecting…' : local ? 'Open' : 'Connect'}
                      </span>
                    </button>
                  </div>
                );
              })}
              {!shown.length && <p className="wb-note px-3 py-2">No server matches “{filter.trim()}”.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
