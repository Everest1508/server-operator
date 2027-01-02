import { Fragment } from 'react';
import StackIcon from './icons/StackIcon';
import FolderIcon from './icons/FolderIcon';
import DockerIcon from './icons/DockerIcon';
import CloudUploadIcon from './icons/CloudUploadIcon';
import FileDescriptionIcon from './icons/FileDescriptionIcon';
import { Unplug, Globe, Database, Terminal, Lock, Settings, BookOpen, ShieldCheck, Send, ScrollText, Users } from 'lucide-react';
import type { ViewId, ServerConnection, FeatureFlags } from '../types';
import { Tooltip } from './Tooltip';
import { ProjectsMenu } from './ProjectsMenu';
import { useAuth } from '../contexts/AuthContext';
import { useFeatureFlags } from '../contexts/FeatureFlagContext';

// Order is unchanged; `startsGroup` draws a line above: server work, then run/ship, then notes and people.
const items: { id: ViewId; icon: React.ElementType; label: string; startsGroup?: boolean }[] = [
  { id: 'servers', icon: StackIcon, label: 'Servers' },
  { id: 'files', startsGroup: true, icon: FolderIcon, label: 'Files' },
  { id: 'docker', icon: DockerIcon, label: 'Docker' },
  { id: 'database', icon: Database, label: 'Database' },
  { id: 'firewall', icon: ShieldCheck, label: 'Security & Firewall' },
  { id: 'webserver', icon: Globe, label: 'Web Server' },
  { id: 'logs', icon: ScrollText, label: 'Logs' },
  { id: 'api', startsGroup: true, icon: Send, label: 'API Tester' },
  { id: 'commands', icon: Terminal, label: 'Commands' },
  { id: 'deploy', icon: CloudUploadIcon, label: 'Deploy' },
  { id: 'notes', startsGroup: true, icon: FileDescriptionIcon, label: 'Notes & Debug' },
  { id: 'team', icon: Users, label: 'Teams' },
  { id: 'guide', icon: BookOpen, label: 'Feature Guide' },
];

const flagMapping: Record<string, keyof FeatureFlags> = {
  servers: 'servers',
  files: 'files',
  docker: 'docker',
  database: 'database',
  firewall: 'firewall',
  webserver: 'serverAdmin',
  deploy: 'deployModule',
  notes: 'notes',
};

interface ActivityBarProps {
  activeView: ViewId;
  onViewChange: (v: ViewId) => void;
  currentServer?: ServerConnection | null;
  onDisconnect?: () => void;
  onOpenProject?: (connection: ServerConnection) => void;
}

const btn = 'relative flex w-9 h-[clamp(28px,4.4vh,34px)] shrink-0 items-center justify-center rounded-md transition-colors duration-150';
const idle = 'text-text-secondary hover:bg-bg-tertiary/60 hover:text-text-primary';
const divider = <span aria-hidden className="my-1.5 h-px w-6 shrink-0 bg-border" />;

function ViewButton({ active, label, icon: Icon, onClick, badge = 0 }: { active: boolean; label: string; icon: React.ElementType; onClick: () => void; badge?: number }) {
  return (
    <Tooltip content={label} position="right">
      <button
        type="button"
        onClick={onClick}
        aria-label={badge ? `${label}, ${badge} pending` : label}
        aria-current={active ? 'page' : undefined}
        className={`${btn} ${active ? 'bg-bg-tertiary text-text-primary' : idle}`}
      >
        {active && <span className="absolute -left-1.5 inset-y-1.5 w-[2px] rounded-r-full bg-accent" />}
        <Icon size={18} strokeWidth={1.75} />
        {badge > 0 && (
          <span className="absolute top-0 right-0.5 min-w-4 h-4 px-1 rounded-full bg-error text-white text-[10px] font-bold leading-none flex items-center justify-center">
            {badge > 9 ? '9+' : badge}
          </span>
        )}
      </button>
    </Tooltip>
  );
}

export function ActivityBar({
  activeView,
  onViewChange,
  currentServer,
  onDisconnect,
  onOpenProject,
}: ActivityBarProps) {
  const { flags } = useFeatureFlags();
  const { notifications } = useAuth();
  const pendingInvites = notifications.filter((n) => n.type === 'team_invitation' && !n.readAt).length;
  const isEnabled = (id: string) => (flagMapping[id] ? !!flags[flagMapping[id]] : true);

  const visible = items.filter(({ id }) => {
    if (id === 'commands' && !currentServer?.projectLock) return false;
    // A project connection only gets Files and Docker (and the Servers list to leave it).
    if (currentServer?.projectLock && !['servers', 'docker', 'files', 'commands', 'team'].includes(id)) return false;
    return isEnabled(id) || flags.sidebarUx !== 'hidden';
  });

  return (
    <div className="flex flex-col w-12 min-h-0 bg-bg-activity border-r border-border shrink-0">
      {/* Outside the scroll area: its popover would be clipped inside it */}
      {onOpenProject && (
        <div className="flex justify-center pt-2 shrink-0">
          <ProjectsMenu activeProjectId={currentServer?.projectLock?.projectId} onOpenProject={onOpenProject} />
        </div>
      )}
      <nav aria-label="Views" className="flex flex-1 min-h-0 flex-col items-center gap-0.5 overflow-y-auto pt-0.5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {visible.map(({ id, icon: Icon, label, startsGroup }) => (
          <Fragment key={id}>
            {startsGroup && divider}
            {isEnabled(id) ? (
              <ViewButton
                active={activeView === id}
                label={label}
                icon={Icon}
                onClick={() => onViewChange(id)}
                badge={id === 'team' ? pendingInvites : 0}
              />
            ) : (
              <Tooltip content={`${label} is off. Turn it on in Settings.`} position="right">
                <button type="button" aria-disabled aria-label={`${label}, off`} className={`${btn} text-text-muted cursor-not-allowed`}>
                  <Icon size={18} strokeWidth={1.75} className="opacity-40" />
                  <Lock size={9} strokeWidth={2.5} className="absolute bottom-1 right-1.5" />
                </button>
              </Tooltip>
            )}
          </Fragment>
        ))}
      </nav>
      <div className="flex flex-col items-center gap-0.5 border-t border-border py-2 shrink-0">
        {currentServer && onDisconnect && (
          <Tooltip content={`Disconnect from ${currentServer.name}`} position="right">
            <button type="button" onClick={onDisconnect} aria-label={`Disconnect from ${currentServer.name}`} className={`${btn} text-text-secondary hover:bg-error/15 hover:text-error`}>
              <Unplug size={18} strokeWidth={1.75} />
            </button>
          </Tooltip>
        )}
        <ViewButton active={activeView === 'settings'} label="Settings" icon={Settings} onClick={() => onViewChange('settings')} />
        <span className="mt-1.5 select-none text-[10px] leading-none text-text-secondary [@media(max-height:760px)]:hidden" title="Forged by BeForth">BeForth</span>
      </div>
    </div>
  );
}
