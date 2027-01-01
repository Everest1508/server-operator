import { useState } from 'react';
import { Trash2, Server as ServerIcon, Loader2, Box, HardDrive, Cloud, KeyRound, Lock, ShieldAlert, ShieldOff, Search, BookOpen } from 'lucide-react';
import { Section } from './ui/view';
import type { ServerConnection, ViewId, ProxySettings, DockerContainer } from '../types';
import { Tooltip } from './Tooltip';
import { NotesSidebar } from './NotesSidebar';
import { DeploySidebar } from './DeploySidebar';
import { confirmDialog } from '../utils/confirm';
import { useRunningDeployServers } from './DeployJobsDock';
import { Input } from './ui/Input';

const NO_SERVER_QUIPS = [
  'This tree has no roots yet. Connect a server and it will grow.',
  'Your files are on a server you have not called yet.',
  '404: forest not found.',
  'rm -rf has nothing to fear here.',
  'Even ls needs something to list.',
  'It is quiet. Too quiet. Open a server.',
  'No server, no files. Just vibes.',
];

/** Shown in the Files sidebar when no server is connected: a terminal that fails, with a joke. */
function NoServerTree() {
  const [quip] = useState(() => NO_SERVER_QUIPS[Math.floor(Math.random() * NO_SERVER_QUIPS.length)]);
  return (
    <div className="px-3 pt-1 pb-3 select-none">
      <div className="rounded-xl border border-border/30 bg-bg-primary/60 overflow-hidden">
        <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-border/20">
          <span className="w-2 h-2 rounded-full bg-error/70" />
          <span className="w-2 h-2 rounded-full bg-warning/70" />
          <span className="w-2 h-2 rounded-full bg-success/70" />
        </div>
        <div className="p-3 font-mono text-[12px] leading-relaxed text-text-secondary">
          <p><span className="text-success">$</span> ls ~</p>
          <p className="text-error/90">ls: cannot access '~': no server connected</p>
          <p className="mt-1"><span className="text-success">$</span> <span className="inline-block w-1.5 h-3 align-[-2px] bg-text-primary animate-pulse" /></p>
        </div>
      </div>
      <p className="text-xs text-text-muted text-center mt-3 px-2">{quip}</p>
    </div>
  );
}

interface SidebarProps {
  /** Containers on the connected server, listed in the Docker sidebar. */
  dockerContainers?: DockerContainer[];
  activeView: ViewId;
  servers: ServerConnection[];
  currentServer: ServerConnection | null;
  connectingTo: string | null;
  connectionError: string | null;
  onSelectServer: (s: ServerConnection | null) => void;
  onRemoveServer: (id: string) => void;
  /** Turn production mode on or off for a server (manual, from the server row). */
  onSetProduction?: (server: ServerConnection, on: boolean) => void;
  /** Servers open in a tab, shown with a dot. */
  openServerIds?: string[];
  onDismissError: () => void;
  onOpenFile?: (path: string) => void;
  selectedGuideId?: string;
  onSelectGuideId?: (id: string) => void;
  proxy?: ProxySettings;
  deployProjectPaths?: string[];
  deploySelectedProjectPath?: string;
  onDeploySelectProject?: (path: string) => void;
  deployContextText?: string;
  onDeployContextTextChange?: (text: string) => void;
  deployContextLoading?: boolean;
  deployContextError?: string | null;
}

function serverTypeIcon(s: ServerConnection) {
  const t = s.connectionType ?? (s.privateKeyPath ? 'ec2' : 'password');
  if (t === 'local') return HardDrive;
  if (t === 'cloudflare') return Cloud;
  if (t === 'password') return Lock;
  if (t === 'ec2') return KeyRound;
  return ServerIcon;
}

/** Saved servers: search, a Production group, connection-type icons, live deploy spinner, and per-row actions. */
function ServerList({
  servers,
  currentServer,
  connectingTo,
  openServerIds,
  intro,
  onSelectServer,
  onRemoveServer,
  onSetProduction,
}: {
  servers: ServerConnection[];
  currentServer: ServerConnection | null;
  connectingTo: string | null;
  openServerIds: string[];
  intro?: string;
  onSelectServer: (s: ServerConnection | null) => void;
  onRemoveServer: (id: string) => void;
  onSetProduction?: (server: ServerConnection, on: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const deploying = useRunningDeployServers();

  if (servers.length === 0) {
    return (
      <p className="px-6 py-4 text-xs text-text-muted text-center">
        No servers yet. Use “Open server” in the title bar to add one.
      </p>
    );
  }

  const q = query.trim().toLowerCase();
  const visible = q
    ? servers.filter((s) => [s.name, s.host, s.projectPath ?? ''].some((v) => v.toLowerCase().includes(q)))
    : servers;
  const prod = visible.filter((s) => s.production);
  const groups = prod.length
    ? [
        { label: 'Production', items: prod, prod: true },
        { label: 'Other servers', items: visible.filter((s) => !s.production), prod: false },
      ].filter((g) => g.items.length)
    : [{ label: '', items: visible, prod: false }];

  const remove = async (s: ServerConnection) => {
    const ok = await confirmDialog(
      `Remove "${s.name}" from your saved servers?\n\nThis only removes it from Serop. Nothing on the server changes.`,
      { title: 'Remove server', confirmLabel: 'Remove', server: { name: s.name, production: s.production } },
    );
    if (ok) onRemoveServer(s.id);
  };

  return (
    <div className="px-3 pb-4">
      {intro && <p className="px-3 pb-1.5 text-xs font-semibold text-text-secondary">{intro}</p>}
      {servers.length > 5 && (
        <label className="relative flex items-center mb-2">
          <Search size={12} className="absolute left-2.5 text-text-muted pointer-events-none" />
          <Input size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder="Search servers"
            aria-label="Search servers" className="pl-7 pr-2.5"
          />
        </label>
      )}
      {visible.length === 0 && <p className="px-3 py-3 text-xs text-text-muted">No servers match “{query}”.</p>}
      {groups.map((g) => (
        <div key={g.label || 'all'} className="mb-2 last:mb-0">
          {g.label && (
            <p className={`flex items-center gap-1.5 px-3 pt-1 pb-1 text-[12px] font-semibold ${g.prod ? 'text-error' : 'text-text-muted'}`}>
              {g.prod && <ShieldAlert size={11} />}
              {g.label}
              <span className="font-normal text-text-muted">{g.items.length}</span>
            </p>
          )}
          <ul>
            {g.items.map((s) => {
              const isSelected = currentServer?.id === s.id;
              const isOpen = openServerIds.includes(s.id);
              const isDeploying = deploying.has(s.id);
              const Icon = serverTypeIcon(s);
              const state = isSelected ? 'Active' : isOpen ? 'Open in a tab' : 'Not connected';
              return (
                <li key={s.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => onSelectServer(isSelected ? null : s)}
                    disabled={connectingTo !== null}
                    aria-current={isSelected ? 'true' : undefined}
                    className={`relative w-full min-w-0 flex items-center gap-2.5 px-3 py-1.5 text-left text-xs disabled:opacity-60 ${
                      isSelected ? 'bg-accent/18 text-text-primary' : 'text-text-primary hover:bg-bg-tertiary/50'
                    }`}
                  >
                    {(s.color || s.production) && <span aria-hidden className="absolute left-0 top-0 bottom-0 w-[2px] bg-error/80" style={s.color ? { background: s.color } : undefined} />}
                    <span className="relative shrink-0 flex items-center justify-center w-4" title={state}>
                      <Icon size={14} strokeWidth={1.75} className={s.production ? 'text-error' : isSelected ? 'text-accent' : 'text-text-secondary'} />
                      <span
                        className={`absolute -bottom-1 -right-1 w-2 h-2 rounded-full border-2 border-bg-secondary ${
                          isSelected ? 'bg-success' : isOpen ? 'bg-success/50' : 'bg-text-muted/50'
                        }`}
                      />
                    </span>
                    <span className="min-w-0 flex-1 flex flex-col">
                      <span className="truncate">{connectingTo === s.id ? 'Connecting…' : s.name}</span>
                      <span className="truncate text-[12px] font-normal text-text-muted font-mono">
                        {s.connectionType === 'local' ? (s.projectPath || s.host) : s.host}
                      </span>
                    </span>
                    {isDeploying && (
                      <span className="shrink-0 flex items-center gap-1 text-[12px] font-medium text-accent group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">
                        <Loader2 size={11} className="animate-spin" />
                        Deploying
                      </span>
                    )}
                    <span className="sr-only">{`, ${state}${s.production ? ', production' : ''}${isDeploying ? ', deploying' : ''}`}</span>
                  </button>
                  <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 pl-6 bg-gradient-to-l from-bg-secondary from-60% to-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                    {onSetProduction && (
                      <Tooltip content={s.production ? 'Turn off production mode' : 'Mark as production'} position="top">
                        <button
                          type="button"
                          onClick={() => onSetProduction(s, !s.production)}
                          aria-pressed={!!s.production}
                          aria-label={s.production ? `Turn off production mode for ${s.name}` : `Mark ${s.name} as production`}
                          className={`p-1.5 rounded-lg transition-colors ${
                            s.production ? 'text-error hover:bg-error/15' : 'text-text-muted hover:bg-bg-tertiary hover:text-error'
                          }`}
                        >
                          {s.production ? <ShieldOff size={13} /> : <ShieldAlert size={13} />}
                        </button>
                      </Tooltip>
                    )}
                    <Tooltip content="Remove server" position="top">
                      <button
                        type="button"
                        onClick={() => remove(s)}
                        aria-label={`Remove ${s.name}`}
                        className="p-1.5 rounded-lg text-text-muted hover:bg-error/15 hover:text-error transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </Tooltip>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function Sidebar({
  dockerContainers = [],
  activeView,
  servers,
  currentServer,
  connectingTo,
  connectionError,
  onSelectServer,
  onRemoveServer,
  onSetProduction,
  openServerIds = [],
  onDismissError,
  onOpenFile,
  selectedGuideId,
  onSelectGuideId,
  proxy = { enabled: false, host: '127.0.0.1', port: 9050 },
  deployProjectPaths = [],
  deploySelectedProjectPath = '',
  onDeploySelectProject,
  deployContextText = '',
  onDeployContextTextChange,
  deployContextLoading = false,
  deployContextError = null,
}: SidebarProps) {
  const [copied, setCopied] = useState('');
  return (
    <div className="w-full h-full bg-bg-secondary flex flex-col min-w-0">
      {activeView === 'guide' ? (
        <nav aria-label="Guides" className="flex-1 min-h-0 overflow-y-auto select-none pt-1">
          {[['database', 'Database manager'], ['pipeline', 'Deploy from Git'], ['history', 'History and rollbacks'], ['updates', 'Updates']].map(([id, title]) => (
            <button key={id} type="button" className="wb-list-row" aria-current={selectedGuideId === id} onClick={() => onSelectGuideId?.(id)}><BookOpen size={13} strokeWidth={1.75} /><span className="truncate">{title}</span></button>
          ))}
        </nav>
      ) : activeView === 'notes' ? (
        <NotesSidebar currentServer={currentServer} onOpenFile={onOpenFile} proxy={proxy} />
      ) : (
        <>
          {connectionError && (
            <div className="mx-3 mt-1 mb-3 px-3 py-2 rounded-lg bg-error/8 border border-error/20 text-error text-[12px] leading-relaxed">
              <p className="font-semibold">Connection problem</p>
              <p className="truncate mt-0.5" title={connectionError}>{connectionError}</p>
              <button type="button" onClick={onDismissError} className="mt-1.5 font-semibold underline text-error hover:text-error/80 cursor-pointer">Dismiss</button>
            </div>
          )}
          <div id="database-sidebar-panel" className="flex-1 flex flex-col overflow-y-auto min-h-0">
            {activeView === 'firewall' && currentServer && (
              <div className="select-none">
                <Section id="security-ports" title="Common ports" flush>
                  {[['22', 'SSH'], ['80', 'HTTP'], ['443', 'HTTPS'], ['3306', 'MySQL'], ['5432', 'PostgreSQL'], ['6379', 'Redis'], ['27017', 'MongoDB'], ['8080', 'Alternative HTTP']].map(([port, label]) => (
                    <div key={port} className="wb-list-row"><span>{label}</span><span className="end font-mono">{port}</span></div>
                  ))}
                </Section>
                <Section id="security-commands" title="UFW commands" flush>
                  {['sudo ufw status verbose', 'sudo ufw enable', 'sudo ufw disable', 'sudo ufw allow 80/tcp', 'sudo ufw deny 3306', 'sudo ufw delete 2', 'nmap -p 22 192.168.1.0/24', 'nmap -p 80 --open -T4 10.0.0.0/24'].map((cmd) => (
                    <button key={cmd} type="button" className="wb-list-row font-mono" title="Copy" onClick={() => { void navigator.clipboard.writeText(cmd); setCopied(cmd); setTimeout(() => setCopied(''), 1200); }}>
                      <span className="truncate">{cmd}</span>{copied === cmd && <span className="end font-sans">Copied</span>}
                    </button>
                  ))}
                </Section>
              </div>
            )}
            {activeView === 'files' && !currentServer && <NoServerTree />}
            {(activeView === 'servers' || (!currentServer && (activeView === 'files' || activeView === 'docker' || activeView === 'deploy' || activeView === 'database' || activeView === 'firewall'))) && (
              <ServerList
                servers={servers}
                currentServer={currentServer}
                connectingTo={connectingTo}
                openServerIds={openServerIds}
                intro={activeView !== 'servers' && !currentServer && servers.length > 0 ? 'Connect to one' : undefined}
                onSelectServer={onSelectServer}
                onRemoveServer={onRemoveServer}
                onSetProduction={onSetProduction}
              />
            )}
        {activeView === 'docker' && !currentServer && (
          <div className="px-3 pt-2">
            <div className="rounded-xl border border-border/30 bg-bg-primary/60 p-3 text-xs text-text-secondary">
              <div className="flex items-center gap-2 mb-2 text-sm text-text-primary font-medium">
                <Box size={16} className="shrink-0 text-accent" />
                Docker
              </div>
              Start, stop and restart containers, open a shell in one, and read logs. Pick a server above to begin.
            </div>
          </div>
        )}
        {activeView === 'docker' && currentServer && (() => {
          // A project connection sees only the containers compose started from its folder.
          const projectDir = currentServer.projectLock ? (currentServer.projectPath ?? '').replace(/\/+$/, '') : '';
          const containers = projectDir
            ? dockerContainers.filter((c) =>
                (c.Labels ?? '').split(',').some((l) => l.trim() === `com.docker.compose.project.working_dir=${projectDir}`))
            : dockerContainers;
          return (
          <div className="px-3 pt-1 pb-4">
            {currentServer.projectLock && (
              <div className="mx-1 mb-3 rounded-lg border border-border/25 bg-bg-secondary/30 px-3 py-2">
                <p className="text-xs font-semibold text-text-primary truncate">{currentServer.projectLock.projectName}</p>
                <p className="mt-0.5 font-mono text-[12px] text-text-secondary break-all" title={projectDir}>{projectDir}</p>
              </div>
            )}
            <div className="flex items-center justify-between px-1 pb-2">
              <span className="text-xs font-semibold text-text-secondary">{projectDir ? 'Project containers' : `Containers on ${currentServer.name}`}</span>
              <span className="text-[12px] text-text-muted">{containers.length}</span>
            </div>
            {containers.length === 0 ? (
              <p className="px-1 py-3 text-xs text-text-muted">No containers found.</p>
            ) : (
              <ul>
                {containers.map((c, i) => {
                  const status = (c.Status || c.State || '').toLowerCase();
                  const paused = status.includes('paused');
                  const running = status.startsWith('up') && !paused;
                  return (
                    <li key={c.ID || c.Names || i} className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-[13px] text-text-primary" title={`${c.Names || c.ID}: ${c.Status || c.State || ''}`}>
                      <span className={`w-2 h-2 rounded-full shrink-0 ${running ? 'bg-success' : paused ? 'bg-warning' : 'bg-text-muted/60'}`} />
                      <span className="truncate">{c.Names || c.ID || 'unnamed'}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          );
        })()}
        {activeView === 'deploy' && currentServer && (
          <DeploySidebar
            currentServer={currentServer}
            proxy={proxy}
            projectPaths={deployProjectPaths}
            selectedProjectPath={deploySelectedProjectPath}
            onSelectProject={(path) => onDeploySelectProject?.(path)}
            contextText={deployContextText}
            onContextTextChange={(text) => onDeployContextTextChange?.(text)}
            loadingContext={deployContextLoading}
            contextError={deployContextError}
          />
        )}
        {activeView === 'database' && !currentServer && (
          <div className="px-3 pt-2">
            <div className="rounded-lg border border-border bg-bg-primary p-3 text-sm">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-semibold text-text-secondary">Related topics</span>
                  <button
                    type="button"
                    onClick={() => onSelectGuideId?.('database')}
                    className="text-xs text-accent hover:underline text-left cursor-pointer"
                  >
                    Database Manager Guide ↗
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
        </>
      )}
    </div>
  );
}
