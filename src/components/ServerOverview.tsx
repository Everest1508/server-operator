import { Box, Check, Copy, Database, FolderOpen, RefreshCw, Rocket, ScrollText } from 'lucide-react';
import { useState, useCallback } from 'react';
import { Button } from './ui/Button';
import { Field, Message, Section } from './ui/view';
import type { ServerConnection, ViewId, ProxySettings } from '../types';
import { DiskUsageModal } from './DiskUsageModal';

export interface ServerSysInfo {
  uptime: string | null;
  memory: string | null;
  disk: string | null;
  error: string | null;
}

interface ServerOverviewProps {
  currentServer: ServerConnection;
  proxy: ProxySettings;
  onViewChange?: (view: ViewId) => void;
  serverSysInfo?: ServerSysInfo | null;
  serverStatusLoading?: boolean;
  onRefreshServerStatus?: () => void;
}

// ─── Parsers ───────────────────────────────────────────────────────────────

function parseUptime(raw: string | null): string | null {
  if (!raw) return null;
  const match = raw.match(/up\s+(.*?)(?:,\s+\d+\s+user|,\s+\d+\s+load)/i) || raw.match(/up\s+(.*)/i);
  if (!match) return raw.trim();
  let uptimePart = match[1].trim();
  if (uptimePart.endsWith(',')) {
    uptimePart = uptimePart.slice(0, -1);
  }
  uptimePart = uptimePart.replace(/,\s*/g, ' ');
  const hhmm = uptimePart.match(/(\d+):(\d+)/);
  if (hhmm) {
    uptimePart = uptimePart.replace(/(\d+):(\d+)/, '$1h $2m');
  }
  uptimePart = uptimePart.replace(/\bmins?\b/g, 'm');
  uptimePart = uptimePart.replace(/\bhours?\b/g, 'h');
  return uptimePart;
}

interface ParsedMemory {
  total: number;
  used: number;
  percentage: number;
}

function parseMemory(raw: string | null): ParsedMemory | null {
  if (!raw) return null;
  const lines = raw.split('\n');
  const memLine = lines.find((l) => l.includes('Mem:'));
  if (!memLine) return null;
  const numbers = memLine.match(/\d+/g);
  if (!numbers || numbers.length < 2) return null;
  const total = parseInt(numbers[0], 10);
  const used = parseInt(numbers[1], 10);
  const percentage = Math.min(100, Math.max(0, Math.round((used / total) * 100)));
  return { total, used, percentage };
}

interface ParsedDisk {
  size: string;
  used: string;
  avail: string;
  percentage: number;
}

function parseDisk(raw: string | null): ParsedDisk | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (!clean) return null;
  const parts = clean.split(/\s+/);
  const pctIndex = parts.findIndex((p) => p.includes('%'));
  if (pctIndex === -1 || pctIndex < 3) return null;
  const percentage = parseInt(parts[pctIndex].replace('%', ''), 10) || 0;
  const size = parts[pctIndex - 3];
  const used = parts[pctIndex - 2];
  const avail = parts[pctIndex - 1];
  return { size, used, avail, percentage };
}

function usageTone(percentage: number): { text: string; fill: string } {
  if (percentage < 70) return { text: 'text-success', fill: 'bg-success' };
  if (percentage < 90) return { text: 'text-warning', fill: 'bg-warning' };
  return { text: 'text-error', fill: 'bg-error' };
}

function Meter({ label, detail, percentage, onClick }: { label: string; detail: string; percentage: number; onClick?: () => void }) {
  return (
    <div className="grid grid-cols-[180px_minmax(0,260px)_auto] items-center gap-3 text-xs">
      <span className="text-text-secondary">{label}</span>
      <div className="h-1.5 overflow-hidden rounded-full bg-bg-tertiary" role="progressbar" aria-label={label} aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full ${usageTone(percentage).fill}`} style={{ width: `${percentage}%` }} />
      </div>
      <span className="flex items-center gap-3 tabular-nums"><b className={`font-medium ${usageTone(percentage).text}`}>{percentage}%</b><span className="text-text-muted">{detail}</span>{onClick && <Button variant="outline" size="sm" onClick={onClick}>See what uses space</Button>}</span>
    </div>
  );
}

const MODULES: { view: ViewId; icon: typeof Box; title: string; text: string }[] = [
  { view: 'files', icon: FolderOpen, title: 'Files', text: 'Browse and edit' },
  { view: 'docker', icon: Box, title: 'Docker', text: 'Containers and their logs' },
  { view: 'deploy', icon: Rocket, title: 'Deploy', text: 'Run project commands, check Git' },
  { view: 'logs', icon: ScrollText, title: 'Server logs', text: 'Services and files, live' },
  { view: 'database', icon: Database, title: 'Database', text: 'Browse and query' },
];

export function ServerOverview({
  currentServer,
  proxy,
  onViewChange,
  serverSysInfo = null,
  serverStatusLoading = false,
  onRefreshServerStatus,
}: ServerOverviewProps) {
  const sysInfo = serverSysInfo ?? { uptime: null, memory: null, disk: null, error: null };
  const loading = serverStatusLoading;
  const [copied, setCopied] = useState(false);
  const [diskOpen, setDiskOpen] = useState(false);

  const isLocal = currentServer.connectionType === 'local' || currentServer.id === 'dummy';
  const projectPath = currentServer.projectPath || currentServer.cwd || '';
  const address = isLocal ? projectPath || 'This computer' : `${currentServer.username}@${currentServer.host}`;
  const kind = isLocal ? 'Local project' : (({ ec2: 'SSH key', password: 'SSH password', cloudflare: 'Cloudflare tunnel' }) as Record<string, string>)[currentServer.connectionType ?? 'ec2'] ?? 'SSH';

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [address]);

  const uptime = parseUptime(sysInfo.uptime);
  const mem = parseMemory(sysInfo.memory);
  const disk = parseDisk(sysInfo.disk);
  const hasStats = !!(mem || disk || uptime);

  return (
    <div className="wb-page">
      <Section id="overview-server" title={currentServer.name}>
        <Field label="Type"><span className="block pt-1">{kind}</span></Field>
        <Field label={isLocal ? 'Folder' : 'Address'}>
          <span className="flex items-center gap-1"><code className="select-text break-all font-mono">{address}</code><button type="button" onClick={handleCopy} className="wb-icon-btn" title="Copy" aria-label={isLocal ? 'Copy folder path' : 'Copy SSH address'}>{copied ? <Check size={12} className="text-success" /> : <Copy size={12} />}</button></span>
        </Field>
        {!isLocal && projectPath && <Field label="Folder"><code className="block select-text break-all pt-1 font-mono">{projectPath}</code></Field>}
      </Section>

      <Section id="overview-health" title="Health" actions={onRefreshServerStatus && !isLocal ? <button type="button" className="wb-icon-btn" onClick={onRefreshServerStatus} disabled={loading} title="Read again" aria-label="Refresh health"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} /></button> : undefined}>
        {isLocal ? <p className="wb-note">Shown for remote servers. This folder is on your own computer.</p>
          : loading ? <p className="wb-note">Reading…</p>
            : sysInfo.error ? <Message>{sysInfo.error}</Message>
              : !hasStats ? <p className="wb-note">Nothing read yet. Use the reload button above.</p>
                : (
                  <>
                    {uptime && <Field label="Running for"><span className="block pt-1 tabular-nums">{uptime}</span></Field>}
                    {mem && <Meter label="Memory" percentage={mem.percentage} detail={`${mem.used} of ${mem.total} MB`} />}
                    {disk && <Meter label="Disk" percentage={disk.percentage} detail={`${disk.used} of ${disk.size}`} onClick={() => setDiskOpen(true)} />}
                  </>
                )}
      </Section>

      {onViewChange && (
        <Section id="overview-tools" title="Open" flush>
          {MODULES.map(({ view, icon: Icon, title, text }) => (
            <button key={view} type="button" className="wb-list-row" onClick={() => onViewChange(view)}><Icon size={14} strokeWidth={1.75} /><span className="w-[148px] shrink-0">{title}</span><span className="truncate text-text-muted">{text}</span></button>
          ))}
        </Section>
      )}
      {diskOpen && <DiskUsageModal server={currentServer} proxy={proxy} onClose={() => { setDiskOpen(false); onRefreshServerStatus?.(); }} />}
    </div>
  );
}
