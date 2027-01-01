import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, Copy, Folder, Loader2, Play, Square, Trash2, Wand2, X } from 'lucide-react';
import { fileApi } from '../explorer/fileApi';
import { Message, Section, Status, type Tone } from './ui/view';
import type { ProxySettings, ServerConnection } from '../types';
import { joinRemotePath } from '../utils/remotePath';
import { BranchLabel } from '../contexts/GitBranchContext';
import { stopScheduledJob } from '../utils/useScheduleWatcher';
import { pushNotification } from '../utils/notifications';
import { DateTimePicker } from './DateTimePicker';
import { buildScheduleCancelCommand, buildScheduleInstallCommand } from '../utils/scheduleCommand';
import { Select } from './Select';
import { Button } from './ui/Button';
import { Textarea } from './ui/Textarea';

interface SeropShortcut {
  id: string;
  name: string;
  command: string;
}

type ScheduledCommand = {
  id: number;
  serverId: string;
  serverName: string;
  command: string;
  runAt: string;
  marker: string;
  status: 'scheduled' | 'running' | 'ran' | 'cancelled' | 'error';
  logPath: string | null;
  createdAt: string;
};

function isLocalWorkspaceConnection(server: ServerConnection): boolean {
  return server.connectionType === 'local' || server.id === 'dummy' || server.id?.startsWith('local:');
}

function formatScheduledTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  } catch {
    return iso;
  }
}

const STARTER_SEROP_FILES: Array<{ name: string; content: string }> = [
  {
    name: 'deploy.serop',
    content: `[Deploy app]
git pull
docker compose up -d --build

[Restart api]
docker compose restart api

Quick logs = docker compose logs --tail=100 api
`,
  },
  {
    name: 'ops.serop',
    content: `[Health check]
docker compose ps
docker compose logs --tail=80

[Restart all]
docker compose restart
`,
  },
];

function buildSeropAgentPrompt(projectPath: string): string {
  const safeProject = (projectPath || '.').trim() || '.';
  return `Create shortcut files for Server Operator in this project path: ${safeProject}

Requirements:
- Create folder: ${safeProject}/.server-operator
- Create/update these files exactly:

1) ${safeProject}/.server-operator/deploy.serop
${STARTER_SEROP_FILES[0].content.trim()}

2) ${safeProject}/.server-operator/ops.serop
${STARTER_SEROP_FILES[1].content.trim()}

Use shell commands and keep file names ending in .serop.`;
}

export function parseSeropShortcuts(content: string): { shortcuts: SeropShortcut[]; warning?: string } {
  const lines = content.split(/\r?\n/);
  const shortcuts: SeropShortcut[] = [];
  let currentSectionName = '';
  let currentSectionCommands: string[] = [];

  const flushSection = () => {
    const commands = currentSectionCommands.map((line) => line.trim()).filter(Boolean);
    if (!commands.length) return;
    shortcuts.push({
      id: `shortcut-${shortcuts.length + 1}`,
      name: currentSectionName || `Shortcut ${shortcuts.length + 1}`,
      command: commands.join(' && '),
    });
    currentSectionName = '';
    currentSectionCommands = [];
  };

  lines.forEach((rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return;

    const section = trimmed.match(/^\[([^\]]+)\]$/);
    if (section) {
      flushSection();
      currentSectionName = section[1].trim();
      return;
    }

    if (!currentSectionName && currentSectionCommands.length === 0) {
      const inlinePair = trimmed.match(/^([^:=]+?)\s*[:=]\s*(.+)$/);
      if (inlinePair) {
        shortcuts.push({
          id: `shortcut-${shortcuts.length + 1}`,
          name: inlinePair[1].trim(),
          command: inlinePair[2].trim(),
        });
        return;
      }
      currentSectionName = `Shortcut ${shortcuts.length + 1}`;
    }

    currentSectionCommands.push(trimmed);
  });

  flushSection();
  if (shortcuts.length === 0) {
    return {
      shortcuts: [],
      warning: 'No shortcuts found. Use [Shortcut Name] sections followed by one or more command lines.',
    };
  }
  return { shortcuts };
}

function pathChipLabel(path: string): string {
  const normalized = path.replace(/\/+$/, '');
  if (normalized === '/' || !normalized) return path;
  return normalized.split('/').pop() || normalized;
}

const FILE_ORDER_PREFIX = 'serop-file-order';

function loadStoredFileOrder(projectPath: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(`${FILE_ORDER_PREFIX}:${projectPath}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === 'string') : null;
  } catch {
    return null;
  }
}

function saveStoredFileOrder(projectPath: string, names: string[]): void {
  try {
    window.localStorage.setItem(`${FILE_ORDER_PREFIX}:${projectPath}`, JSON.stringify(names));
  } catch {
    return;
  }
}

const HIDDEN_FILES_PREFIX = 'serop-hidden-files';

function loadStoredHiddenFiles(projectPath: string): string[] {
  try {
    const raw = window.localStorage.getItem(`${HIDDEN_FILES_PREFIX}:${projectPath}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === 'string') : [];
  } catch {
    return [];
  }
}

function saveStoredHiddenFiles(projectPath: string, names: string[]): void {
  try {
    window.localStorage.setItem(`${HIDDEN_FILES_PREFIX}:${projectPath}`, JSON.stringify(names));
  } catch {
    return;
  }
}

function applyStringOrder(names: string[], order: string[] | null): string[] {
  if (!order || !order.length) return names;
  const rank = new Map(order.map((name, index) => [name, index]));
  const fallbackRank = order.length;
  return names
    .map((name, index) => ({ name, index }))
    .sort((a, b) => {
      const ra = rank.get(a.name) ?? fallbackRank;
      const rb = rank.get(b.name) ?? fallbackRank;
      return ra === rb ? a.index - b.index : ra - rb;
    })
    .map((entry) => entry.name);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

interface DeploySidebarProps {
  currentServer: ServerConnection | null;
  proxy: ProxySettings;
  projectPaths: string[];
  selectedProjectPath: string;
  onSelectProject: (path: string) => void;
  contextText: string;
  onContextTextChange: (text: string) => void;
  loadingContext: boolean;
  contextError?: string | null;
}

export function DeploySidebar({
  currentServer,
  proxy,
  projectPaths,
  selectedProjectPath,
  onSelectProject,
  contextText,
  onContextTextChange,
  loadingContext,
  contextError = null,
}: DeploySidebarProps) {
  const [expandedShortcutId, setExpandedShortcutId] = useState<string | null>(null);
  const [editedShortcutCommands, setEditedShortcutCommands] = useState<Record<string, string>>({});
  const [shortcutFiles, setShortcutFiles] = useState<string[]>([]);
  const [selectedShortcutFile, setSelectedShortcutFile] = useState('');
  const [shortcutsLoading, setShortcutsLoading] = useState(false);
  const [shortcutsError, setShortcutsError] = useState<string | null>(null);
  const [shortcutsWarning, setShortcutsWarning] = useState<string | null>(null);
  const [seropShortcuts, setSeropShortcuts] = useState<SeropShortcut[]>([]);
  const [shortcutBootstrapBusy, setShortcutBootstrapBusy] = useState(false);
  const [shortcutBootstrapMessage, setShortcutBootstrapMessage] = useState<string | null>(null);
  const [shortcutBootstrapError, setShortcutBootstrapError] = useState<string | null>(null);
  const [shortcutsRefreshToken, setShortcutsRefreshToken] = useState(0);
  const [fileOrder, setFileOrder] = useState<string[] | null>(null);
  const [hiddenFiles, setHiddenFiles] = useState<string[]>([]);

  const [scheduledCommands, setScheduledCommands] = useState<ScheduledCommand[]>([]);
  const [scheduleSource, setScheduleSource] = useState('custom');
  const [scheduleCustomCommand, setScheduleCustomCommand] = useState('');
  const [scheduleRunAt, setScheduleRunAt] = useState('');
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleMessage, setScheduleMessage] = useState<string | null>(null);
  const [scheduleActionId, setScheduleActionId] = useState<number | null>(null);

  const activeProjectPath = selectedProjectPath.trim();
  const seropFolderPath = joinRemotePath(activeProjectPath || '.', '.server-operator');
  const orderedShortcutFiles = useMemo(
    () => applyStringOrder(shortcutFiles, fileOrder),
    [shortcutFiles, fileOrder]
  );
  const visibleShortcutFiles = useMemo(
    () => orderedShortcutFiles.filter((name) => !hiddenFiles.includes(name)),
    [orderedShortcutFiles, hiddenFiles]
  );

  useEffect(() => {
    setEditedShortcutCommands(Object.fromEntries(seropShortcuts.map((shortcut) => [shortcut.id, shortcut.command])));
    setExpandedShortcutId((prev) => (prev && seropShortcuts.some((shortcut) => shortcut.id === prev) ? prev : null));
  }, [seropShortcuts]);

  useEffect(() => {
    if (!window.serverOperator || !currentServer || !activeProjectPath) {
      setShortcutFiles([]);
      setSelectedShortcutFile('');
      setSeropShortcuts([]);
      setFileOrder(null);
      setHiddenFiles([]);
      setShortcutsError(null);
      setShortcutsWarning(null);
      return;
    }

    let cancelled = false;
    const loadSeropFiles = async () => {
      setShortcutsLoading(true);
      setShortcutsError(null);
      setShortcutsWarning(null);
      setSeropShortcuts([]);
      setFileOrder(null);
      try {
        const listRes = await window.serverOperator.listDir({
          connection: currentServer,
          dirPath: seropFolderPath,
          proxy: proxy.enabled ? proxy : undefined,
        });
        if (cancelled) return;
        if (!listRes.ok || (!listRes.items?.length && !listRes.stdout)) {
          setShortcutFiles([]);
          setSelectedShortcutFile('');
          setShortcutsWarning(`No shortcut folder found at ${seropFolderPath}. Create it and add .serop files.`);
          return;
        }

        const entries: Array<{ name: string; isDir: boolean }> = listRes.items
          ? listRes.items.map((i) => ({ name: i.name, isDir: !!i.isDir }))
          : (listRes.stdout || '')
              .trim()
              .split('\n')
              .filter(Boolean)
              .map((line) => {
                const parts = line.trim().split(/\s+/);
                if (parts.length < 8) return null;
                return { isDir: parts[0].startsWith('d'), name: parts.slice(8).join(' ') };
              })
              .filter((x): x is { isDir: boolean; name: string } => !!x);

        const files = entries
          .filter((entry) => !entry.isDir)
          .map((entry) => entry.name)
          .filter((name) => name.toLowerCase().endsWith('.serop'))
          .sort((a, b) => a.localeCompare(b));

        setShortcutFiles(files);
        const storedOrder = loadStoredFileOrder(activeProjectPath);
        const storedHidden = loadStoredHiddenFiles(activeProjectPath);
        setFileOrder(storedOrder);
        setHiddenFiles(storedHidden);
        if (!files.length) {
          setSelectedShortcutFile('');
          setShortcutsWarning('No .serop files found in .server-operator folder.');
          return;
        }

        const visibleNow = applyStringOrder(files, storedOrder).filter((name) => !storedHidden.includes(name));
        const preferred = visibleNow.includes(selectedShortcutFile) ? selectedShortcutFile : (visibleNow[0] ?? files[0]);
        setSelectedShortcutFile(preferred);

        const readRes = await window.serverOperator.readFile({
          connection: currentServer,
          filePath: joinRemotePath(seropFolderPath, preferred),
          proxy: proxy.enabled ? proxy : undefined,
        });
        if (cancelled) return;
        if (!readRes.ok) {
          setShortcutsError(readRes.error || `Failed to read ${preferred}`);
          return;
        }
        const parsed = parseSeropShortcuts(readRes.content || '');
        setSeropShortcuts(parsed.shortcuts);
        setShortcutsWarning(parsed.warning || null);
      } finally {
        if (!cancelled) setShortcutsLoading(false);
      }
    };

    void loadSeropFiles();
    return () => {
      cancelled = true;
    };
  }, [currentServer?.id, proxy.enabled, proxy.host, proxy.port, activeProjectPath, seropFolderPath, selectedShortcutFile, shortcutsRefreshToken]);

  const handleCopyShortcutBootstrapPrompt = async () => {
    const ok = await copyToClipboard(buildSeropAgentPrompt(activeProjectPath || '.'));
    if (ok) {
      setShortcutBootstrapError(null);
      setShortcutBootstrapMessage('AI setup prompt copied.');
      setTimeout(() => setShortcutBootstrapMessage((msg) => (msg === 'AI setup prompt copied.' ? null : msg)), 2000);
      return;
    }
    setShortcutBootstrapError('Failed to copy prompt to clipboard.');
  };

  const handleCreateStarterShortcuts = async () => {
    if (!window.serverOperator || !currentServer || !activeProjectPath) return;
    setShortcutBootstrapBusy(true);
    setShortcutBootstrapError(null);
    setShortcutBootstrapMessage(null);
    try {
      const mkdirRes = await window.serverOperator.mkdir({
        connection: currentServer,
        dirPath: seropFolderPath,
        proxy: proxy.enabled ? proxy : undefined,
      });
      if (!mkdirRes.ok) {
        setShortcutBootstrapError(mkdirRes.error || `Failed to create ${seropFolderPath}`);
        return;
      }

      for (const file of STARTER_SEROP_FILES) {
        const writeRes = await fileApi.write({ connection: currentServer, proxy: proxy.enabled ? proxy : undefined }, { path: joinRemotePath(seropFolderPath, file.name), content: file.content });
        if (!writeRes.ok) {
          setShortcutBootstrapError(writeRes.error || `Failed to write ${file.name}`);
          return;
        }
      }

      setShortcutBootstrapMessage(`Created ${STARTER_SEROP_FILES.length} starter .serop files in ${seropFolderPath}.`);
      setShortcutsRefreshToken((n) => n + 1);
    } finally {
      setShortcutBootstrapBusy(false);
    }
  };

  const runShortcut = (command: string, name?: string) => {
    window.dispatchEvent(new CustomEvent('deploy-run-command', { detail: { command, name: name || 'shortcut', cwd: activeProjectPath } }));
  };

  const handleRecipeFileReorder = (fromIndex: number, toIndex: number) => {
    const from = fromIndex - 1;
    const to = toIndex - 1;
    if (from < 0 || to < 0 || from >= visibleShortcutFiles.length || to >= visibleShortcutFiles.length) return;
    const names = [...visibleShortcutFiles];
    const [moved] = names.splice(from, 1);
    names.splice(to, 0, moved);
    const nextOrder = [...names, ...hiddenFiles];
    setFileOrder(nextOrder);
    saveStoredFileOrder(activeProjectPath, nextOrder);
  };

  // Selecting a recipe file promotes it to the top of the dropdown next time it opens.
  const handleShortcutFileSelect = (name: string) => {
    setSelectedShortcutFile(name);
    if (!name) return;
    const nextOrder = [name, ...orderedShortcutFiles.filter((n) => n !== name)];
    setFileOrder(nextOrder);
    saveStoredFileOrder(activeProjectPath, nextOrder);
  };

  // Hiding only affects this dropdown (stored locally); the .serop file on the server is untouched.
  const handleHideShortcutFile = (name: string) => {
    setHiddenFiles((prev) => {
      if (prev.includes(name)) return prev;
      const next = [...prev, name];
      saveStoredHiddenFiles(activeProjectPath, next);
      return next;
    });
    if (selectedShortcutFile === name) {
      setSelectedShortcutFile(visibleShortcutFiles.find((f) => f !== name) ?? '');
    }
  };

  const handleUnhideShortcutFile = (name: string) => {
    setHiddenFiles((prev) => {
      const next = prev.filter((n) => n !== name);
      saveStoredHiddenFiles(activeProjectPath, next);
      return next;
    });
  };

  const loadScheduledCommands = useCallback(async () => {
    if (!window.serverOperator || !currentServer) {
      setScheduledCommands([]);
      return;
    }
    const rows = await window.serverOperator.scheduleList({ serverId: currentServer.id });

    setScheduledCommands(rows);
  }, [currentServer, proxy]);

  useEffect(() => {
    void loadScheduledCommands();
  }, [loadScheduledCommands]);

  // While a job is pending, re-check every 30s so its notification lands soon after it fires
  const hasPendingSchedule = scheduledCommands.some((r) => r.status === 'scheduled' || r.status === 'running');
  useEffect(() => {
    if (!hasPendingSchedule) return;
    const t = setInterval(() => void loadScheduledCommands(), 30000);
    return () => clearInterval(t);
  }, [hasPendingSchedule, loadScheduledCommands]);

  const handleScheduleCommand = async () => {
    if (!window.serverOperator || !currentServer) return;
    const command = scheduleSource === 'custom'
      ? scheduleCustomCommand.trim()
      : seropShortcuts.find((s) => s.id === scheduleSource)?.command.trim() || '';
    if (!command) {
      setScheduleError('Choose a shortcut or enter a command.');
      return;
    }
    if (!scheduleRunAt) {
      setScheduleError('Pick a date and time.');
      return;
    }
    // datetime-local gives local time string like "2026-10-13T12:34"
    const runAtDate = new Date(scheduleRunAt);
    if (Number.isNaN(runAtDate.getTime())) {
      setScheduleError('Invalid date/time.');
      return;
    }
    // Give small grace (allow ~1 min past if input lags) but generally enforce future
    if (runAtDate.getTime() <= Date.now() - 60000) {
      setScheduleError('Pick a date and time in the future.');
      return;
    }

    setScheduleBusy(true);
    setScheduleError(null);
    setScheduleMessage(null);
    try {
      const isWindows = isLocalWorkspaceConnection(currentServer) && window.serverOperator.platform === 'win32';
      const marker = (typeof crypto !== 'undefined' && 'randomUUID' in crypto) ? (crypto as any).randomUUID() : 'serop-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,8);
      const installCmd = buildScheduleInstallCommand(command, runAtDate, marker, isWindows, activeProjectPath || undefined);
      const installRes = await window.serverOperator.runCommand({
        connection: currentServer,
        command: installCmd,
        proxy: proxy.enabled ? proxy : undefined,
      });
      if (!installRes.ok || (installRes.code ?? 0) !== 0) {
        setScheduleError(installRes.error || installRes.stderr || 'Failed to install the scheduled job (is crontab available on the target?).');
        return;
      }
      const createRes = await window.serverOperator.scheduleCreate({
        serverId: currentServer.id,
        serverName: currentServer.name,
        command,
        runAt: runAtDate.toISOString(),
        marker,
      });
      if (!createRes.ok) {
        setScheduleError(createRes.error || 'Job was installed but could not be saved locally.');
        return;
      }
      setScheduleMessage(`Scheduled for ${formatScheduledTime(runAtDate.toISOString())}.`);
      pushNotification({
        kind: 'info',
        title: 'Command scheduled',
        message: `${currentServer.name}: ${command.split('\n')[0]}\nRuns ${formatScheduledTime(runAtDate.toISOString())}. You will get a notification when it has run.`,
      });
      setScheduleCustomCommand('');
      setScheduleRunAt('');
      await loadScheduledCommands();
    } finally {
      setScheduleBusy(false);
    }
  };

  const handleCancelScheduledCommand = async (row: ScheduledCommand) => {
    if (!window.serverOperator || !currentServer) return;
    setScheduleActionId(row.id);
    setScheduleError(null);
    try {
      const isWindows = isLocalWorkspaceConnection(currentServer) && window.serverOperator.platform === 'win32';
      const res = await window.serverOperator.runCommand({
        connection: currentServer,
        command: buildScheduleCancelCommand(row.marker, isWindows),
        proxy: proxy.enabled ? proxy : undefined,
      });
      if (!res.ok) {
        setScheduleError(res.error || res.stderr || 'Failed to cancel the scheduled job.');
        return;
      }
      await window.serverOperator.scheduleUpdateStatus({ id: row.id, status: 'cancelled' });
      await loadScheduledCommands();
    } finally {
      setScheduleActionId(null);
    }
  };

  const handleStopScheduledCommand = async (row: ScheduledCommand) => {
    if (!currentServer) return;
    setScheduleActionId(row.id);
    try {
      await stopScheduledJob(currentServer, proxy, row.id, row.marker);
      await loadScheduledCommands();
    } finally {
      setScheduleActionId(null);
    }
  };

  const handleDeleteScheduledCommand = async (row: ScheduledCommand) => {
    if (!window.serverOperator) return;
    setScheduleActionId(row.id);
    try {
      await window.serverOperator.scheduleDelete({ id: row.id });
      await loadScheduledCommands();
    } finally {
      setScheduleActionId(null);
    }
  };

  return (
    <div>
      <Section id="deploy-projects" title="Projects" flush actions={loadingContext ? <Loader2 size={12} className="mr-1.5 animate-spin text-text-muted" aria-label="Loading" /> : undefined}>
        <div role="listbox" aria-label="Projects">
          {projectPaths.map((path) => (
            <button key={path} type="button" role="option" aria-selected={path === activeProjectPath} onClick={() => onSelectProject(path)} className="wb-list-row" title={path}>
              <Folder size={13} strokeWidth={1.75} />
              <span className="truncate">{pathChipLabel(path)}</span>
              <span className="end min-w-0"><BranchLabel dir={path} /></span>
            </button>
          ))}
        </div>
      </Section>

      <Section id="deploy-commands" title="Serop commands">
            <Select
              value={selectedShortcutFile}
              onChange={handleShortcutFileSelect}
              disabled={shortcutsLoading || !shortcutFiles.length}
              reorderable={visibleShortcutFiles.length > 1}
              onReorder={handleRecipeFileReorder}
              reorderIgnoreValues={['']}
              removable={visibleShortcutFiles.length > 0}
              onRemove={handleHideShortcutFile}
              removeIgnoreValues={['']}
              options={[
                { value: '', label: 'Select recipe file…' },
                ...visibleShortcutFiles.map((name) => ({ value: name, label: name })),
              ]}
            />
            {hiddenFiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-text-muted">Hidden from dropdown:</span>
                {hiddenFiles.map((name) => (
                  <Button variant="outline" size="sm"
                    key={name}
                    onClick={() => handleUnhideShortcutFile(name)}
                    title="Restore to dropdown"
                  >
                    {name} ↺
                  </Button>
                ))}
              </div>
            )}
            <div className="max-h-56 overflow-auto space-y-2 pr-1">
              {shortcutsLoading && <p className="text-xs text-text-muted flex items-center gap-1.5"><Loader2 size={12} className="animate-spin text-accent" />Reading recipes…</p>}
              {!shortcutsLoading && seropShortcuts.map((shortcut) => {
                const isOpen = expandedShortcutId === shortcut.id;
                const editedCommand = editedShortcutCommands[shortcut.id] ?? shortcut.command;
                return (
                  <div key={shortcut.id} className="border-b border-border last:border-0">
                    <div className="flex items-center gap-2 py-1">
                      <button
                        type="button"
                        onClick={() => setExpandedShortcutId((prev) => (prev === shortcut.id ? null : shortcut.id))}
                        className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                      >
                        <ChevronDown size={14} className={`shrink-0 text-text-secondary transition-transform ${isOpen ? 'rotate-0' : '-rotate-90'}`} />
                        <span className="text-xs text-text-primary truncate">{shortcut.name}</span>
                      </button>
                      <Button variant="subtle" size="sm" onClick={() => runShortcut(shortcut.command, shortcut.name)} className="shrink-0">
                        <Play size={10} />Run
                      </Button>
                    </div>
                    {isOpen && (
                      <div className="space-y-2 pb-2">
                        <Textarea
                          size="sm"
                          value={editedCommand}
                          onChange={(e) => setEditedShortcutCommands((prev) => ({ ...prev, [shortcut.id]: e.target.value }))}
                          rows={4}
                        />
                        <div className="flex items-center gap-2 flex-wrap">
                          <Button variant="solid" size="sm" onClick={() => runShortcut(editedCommand, shortcut.name)} disabled={!editedCommand.trim()}>
                            <Play size={10} />Run edited
                          </Button>
                          <Button variant="outline" size="sm"
                            onClick={() => setEditedShortcutCommands((prev) => ({ ...prev, [shortcut.id]: shortcut.command }))}
                          >
                            Reset
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {shortcutsError && <p className="text-xs text-error break-words">{shortcutsError}</p>}
              {shortcutsWarning && !shortcutsError && <p className="wb-note">{shortcutsWarning}</p>}
            </div>
            <div className="flex items-center gap-2 flex-wrap pt-1">
              <Button variant="outline" size="sm" onClick={handleCreateStarterShortcuts} disabled={shortcutBootstrapBusy || !activeProjectPath}>
                {shortcutBootstrapBusy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}Create starter shortcuts
              </Button>
              <Button variant="outline" size="sm" onClick={handleCopyShortcutBootstrapPrompt}>
                <Copy size={12} />Copy AI recipe prompt
              </Button>
            </div>
            {shortcutBootstrapMessage && <p className="text-xs text-text-secondary">{shortcutBootstrapMessage}</p>}
            {shortcutBootstrapError && <p className="text-xs text-error break-words">{shortcutBootstrapError}</p>}
      </Section>

      <Section id="deploy-schedule" title="Scheduled commands" count={scheduledCommands.length || undefined} note="Runs once at the time you pick, on the server's own clock. Serop doesn't need to stay open.">
            <Select
              value={scheduleSource}
              onChange={setScheduleSource}
              disabled={!currentServer}
              options={[
                { value: 'custom', label: 'Custom command' },
                ...seropShortcuts.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
            {scheduleSource === 'custom' ? (
              <Textarea
                size="sm"
                value={scheduleCustomCommand}
                onChange={(e) => setScheduleCustomCommand(e.target.value)}
                placeholder="Command to run"
                rows={2}
              />
            ) : (
              <p className="text-[12px] font-mono text-text-secondary bg-bg-secondary/40 rounded-lg px-2.5 py-1.5 break-all">
                {seropShortcuts.find((s) => s.id === scheduleSource)?.command}
              </p>
            )}
            <DateTimePicker ariaLabel="Run at" value={scheduleRunAt} onChange={setScheduleRunAt} />
            <Button variant="outline" size="sm" className="self-start" onClick={handleScheduleCommand} disabled={scheduleBusy || !currentServer}>
              {scheduleBusy ? <Loader2 size={11} className="animate-spin" /> : <CalendarClock size={11} />}
              Schedule
            </Button>
            {scheduleError && <p className="text-xs text-error break-words">{scheduleError}</p>}
            {scheduleMessage && <p className="text-xs text-text-secondary">{scheduleMessage}</p>}

            {scheduledCommands.length > 0 && (
              <div className="max-h-56 overflow-auto space-y-2 pr-1 pt-1">
                {scheduledCommands.map((row) => (
                  <div key={row.id} className="space-y-1 border-t border-border py-2">
                    <p className="text-[12px] font-mono text-text-primary truncate" title={row.command}>{row.command}</p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] text-text-muted">{formatScheduledTime(row.runAt)}</span>
                      <Status tone={({ scheduled: 'accent', running: 'warning', ran: 'success', error: 'error' } as Record<string, Tone>)[row.status] ?? 'muted'} busy={row.status === 'running'}><span className="capitalize">{row.status}</span></Status>
                    </div>
                    <div className="flex items-center gap-1.5 pt-0.5">
                      {row.status === 'scheduled' ? (
                        <Button variant="outline" size="sm"
                          disabled={scheduleActionId === row.id}
                          onClick={() => handleCancelScheduledCommand(row)}
                        >
                          <X size={10} />Cancel
                        </Button>
                      ) : row.status === 'running' ? (
                        <Button variant="softDestructive" size="sm"
                          disabled={scheduleActionId === row.id}
                          onClick={() => handleStopScheduledCommand(row)}
>
                          <Square size={10} />Stop
                        </Button>
                      ) : (
                        <Button variant="softDestructive" size="sm"
                          disabled={scheduleActionId === row.id}
                          onClick={() => handleDeleteScheduledCommand(row)}
>
                          <Trash2 size={10} />Remove
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
      </Section>

      <Section id="deploy-context" title="AI context" startFolded note="What the AI chat is told about the project.">
        <Textarea value={contextText} onChange={(e) => onContextTextChange(e.target.value)} placeholder="The project's file tree appears here once a project is selected." rows={10} className="font-mono resize-y" />
        {contextError && <Message>{contextError}</Message>}
      </Section>
    </div>
  );
}
