import { startTransition, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FolderGit2, Lock, ScrollText } from 'lucide-react';
import { ActivityBar } from './components/ActivityBar';
import { Sidebar } from './components/Sidebar';
import { EditorArea, goToLine } from './components/EditorArea';
import { DockerView } from './components/DockerView';
import { DeployView } from './components/DeployView';
import { ServerToolsView } from './components/ServerToolsView';
import { ConfigCreators } from './components/ConfigCreators';
import { DatabaseView } from './components/DatabaseView';
import { FirewallView } from './components/FirewallView';
import { GuideView } from './components/GuideView';
import { NoServerView } from './components/NoServerView';
import { DisconnectedView } from './components/DisconnectedView';
import { Panel } from './components/Panel';
import { ComposeLogs } from './logs/ComposeLogs';
import { installMcp, type McpContext } from './mcp/host';
import { explainConnection } from './utils/connectionError';
import { SettingsView } from './components/SettingsView';
import { UpdateBanner } from './components/UpdateBanner';
import { HostKeyPrompt } from './components/HostKeyPrompt';
import { applyTheme, loadThemeChoice, loadFolderThemes } from './utils/customThemes';
import { STORAGE_KEY_SERVERS, readStoredServers, revealServerPasswords, protectServerPasswords } from './utils/serverStore';
import { TitleBar } from './components/TitleBar';
import { ProjectCommands } from './components/ProjectCommands';
import { BranchLabel, GitBranchProvider } from './contexts/GitBranchContext';
import { CloudTeamView } from './components/CloudTeamView';
import { CustomContextMenu } from './components/CustomContextMenu';
import { ServerAlreadyConnectedToast } from './components/ServerAlreadyConnectedToast';
import { DeployJobsDock } from './components/DeployJobsDock';
import { DownloadToasts } from './components/DownloadToasts';
import { QuickOpen } from './components/QuickOpen';
import { pushNotification } from './utils/notifications';
import type { ServerTabSession } from './components/MultiServerBar';
import { ApiView } from './components/ApiView';
import { LogsView } from './components/LogsView';
import type { ServerConnection, ViewId, ProxySettings, DockerContainer } from './types';
import { cdCommand } from './utils/shellQuote';
import { ServerOverview, type ServerSysInfo } from './components/ServerOverview';
import { resolveRemotePath } from './utils/remotePath';
import { loadProjectContext } from './utils/loadProjectContext';
import { confirmDialog, setConfirmServer } from './utils/confirm';
import { useScheduleWatcher } from './utils/useScheduleWatcher';
import { Button } from './components/ui/Button';
import { FileExplorer } from './explorer/FileExplorer';
import { ProjectsPanel } from './explorer/ProjectsPanel';
import { saveFile } from './explorer/dialogs';
import { FileToasts } from './explorer/FileToasts';
import { fileApi, isInside } from './explorer/fileApi';
import { EmptyState } from './components/ui/EmptyState';
import { useFeatureFlags } from './contexts/FeatureFlagContext';
import { Dock } from './workbench/Dock';
import { frontView, getDock, hostFor, openPanel, setPanelTitle, useDock } from './workbench/layout';
import { PANELS, panelMeta, viewOf, type ToolId } from './workbench/panels';
import { installKeyboard, provideCommands, setActiveScope } from './workbench/commands';
import { APP_MENUS, buildCommands, type AppActions } from './workbench/appCommands';
import { CommandPalette } from './workbench/CommandPalette';
import { MenuHost } from './workbench/Menu';
import { TitleTooltips, installFocusMode } from './workbench/TitleTooltips';
import { WorkspaceBar } from './workbench/WorkspaceBar';
import { StatusBar } from './workbench/StatusBar';
import { ActivityPanel } from './workbench/ActivityPanel';
import { Inspector } from './workbench/Inspector';
import { PanelBoundary } from './workbench/PanelBoundary';
import { installErrorLogging, logActivity } from './workbench/activityLog';
import { select } from './workbench/selection';
import { prefsStore } from './workbench/prefs';

const STORAGE_KEY_PROXY = 'server-operator-proxy';
const STORAGE_KEY_REPOS = 'server-operator:repos';
const STORAGE_KEY_COMPOSE_PATHS = 'server-operator:compose-paths';
const STORAGE_KEY_OPACITY = 'server-operator:opacity';
const STORAGE_KEY_BLUR = 'server-operator:blur';

function loadAppOpacity(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_OPACITY);
    if (raw === null) return 1.0;
    const v = parseFloat(raw);
    return isFinite(v) ? Math.max(0.6, Math.min(1, v)) : 1.0;
  } catch {
    return 1.0;
  }
}

function loadAppBlur(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BLUR);
    if (raw === null) return 28;
    const v = parseFloat(raw);
    return isFinite(v) ? Math.max(4, Math.min(40, v)) : 28;
  } catch {
    return 28;
  }
}

function loadReposByServer(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_REPOS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function loadComposePathsByServer(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_COMPOSE_PATHS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

const VIEW_IDS: ViewId[] = ['servers', 'files', 'docker', 'deploy', 'notes', 'database', 'firewall', 'webserver', 'templates', 'logs', 'commands', 'api', 'team', 'guide', 'settings'];
const PROJECT_LOCK_VIEWS: ViewId[] = ['docker', 'files', 'commands', 'servers', 'team', 'settings'];
const EXPLORER_VIEWS: ViewId[] = ['servers', 'files', 'docker', 'deploy', 'database', 'firewall', 'notes', 'guide'];
const EXPLORER_TITLES: Partial<Record<ViewId, string>> = {
  servers: 'Explorer', files: 'Files', docker: 'Docker', deploy: 'Deploy', database: 'Database', firewall: 'Security', notes: 'Notes', guide: 'Guides',
};
const HASH_PREFIX = '#/';

function viewFromHash(): ViewId {
  const hash = window.location.hash.slice(1).replace(/^\/+/, '');
  const view = hash.split('/')[0] || '';
  return VIEW_IDS.includes(view as ViewId) ? (view as ViewId) : 'servers';
}

function hashFromView(view: ViewId): string {
  return `${HASH_PREFIX}${view}`;
}

const defaultProxy: ProxySettings = {
  enabled: false,
  host: '127.0.0.1',
  port: 9050,
};

function loadServers(): ServerConnection[] {
  try {
    return readStoredServers().filter(s => s.id !== 'dummy' && s.host !== 'dummy');
  } catch {
    return [];
  }
}

function loadProxy(): ProxySettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROXY);
    if (!raw) return defaultProxy;
    const parsed = JSON.parse(raw) as ProxySettings;
    return { ...defaultProxy, ...parsed };
  } catch {
    return defaultProxy;
  }
}

const openFilesKey = (serverId: string) => `serop-open-files:${serverId}`;

/** The files that were open on a server last time. Paths only; contents are read again from the server. */
function readOpenFiles(serverId: string): { tabs: string[]; active: string | null } {
  const none = { tabs: [], active: null };
  if (!prefsStore.get().restoreFiles) return none;
  try {
    const v = JSON.parse(localStorage.getItem(openFilesKey(serverId)) || 'null') as { tabs?: unknown; active?: unknown } | null;
    const tabs = Array.isArray(v?.tabs) ? v!.tabs.filter((t): t is string => typeof t === 'string').slice(0, 20) : [];
    return { tabs, active: tabs.includes(v?.active as string) ? (v!.active as string) : tabs[0] ?? null };
  } catch {
    return none;
  }
}

function isAbsoluteRemotePath(path: string | undefined): boolean {
  const trimmed = (path || '').trim();
  return trimmed.startsWith('/') || trimmed === '~' || trimmed.startsWith('~/');
}

function buildLocalWorkspaceServer(folderPath: string): ServerConnection {
  return {
    id: `local:${folderPath}`,
    name: folderPath.split(/[\\/]/).filter(Boolean).pop() || folderPath,
    host: 'localhost',
    username: 'local',
    connectionType: 'local',
    projectPath: folderPath,
    cwd: folderPath,
    useProxy: false,
  };
}

function upsertLocalWorkspaceServer(prev: ServerConnection[], folderPath: string): ServerConnection[] {
  const localServer = buildLocalWorkspaceServer(folderPath);
  const existing = prev.find((server) => server.id === localServer.id);
  if (existing) {
    return prev.map((server) => (server.id === localServer.id ? { ...server, ...localServer } : server));
  }
  return [...prev, localServer];
}

export interface ServerFileState {
  openTabs: string[];
  activeTabPath: string | null;
  contentByPath: Record<string, string>;
  savedContentByPath: Record<string, string>;
  tabSudoByPath: Record<string, boolean>;
}

export interface RepoSidebarState {
  selectedRepoPath: string | null;
  repoTreeListings: Record<string, string>;
}

export default function App() {
  useEffect(() => {
    applyTheme(loadThemeChoice());
    // Themes from the installer/user folders arrive after startup; re-apply if the saved choice is one of them.
    loadFolderThemes().then(() => {
      const choice = loadThemeChoice();
      if (choice.startsWith('custom:')) applyTheme(choice);
    });
    document.documentElement.style.setProperty('--glass-blur', `${loadAppBlur()}px`);
    document.documentElement.style.setProperty('--app-opacity', String(loadAppOpacity()));
  }, []);

  useEffect(() => {
    let cancelled = false;
    window.serverOperator?.getLaunchContext?.().then((context) => {
      const folder = context?.localFolder?.trim();
      if (cancelled || !folder) return;
      openLocalWorkspace(folder);
    }).catch(() => {
      // ignore launch context failures
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ folderPath?: string }>).detail;
      const folder = detail?.folderPath?.trim();
      if (folder) openLocalWorkspace(folder);
    };
    window.addEventListener('open-local-folder', handler as EventListener);
    return () => window.removeEventListener('open-local-folder', handler as EventListener);
  }, []);

  const [activeView, setActiveView] = useState<ViewId>(() => viewFromHash());
  const dock = useDock();
  const [runningDeploys, setRunningDeploys] = useState(0);
  const [terminalBusy, setTerminalBusy] = useState(false);
  useEffect(() => {
    const h = (e: Event) => setTerminalBusy(!!(e as CustomEvent<boolean>).detail);
    window.addEventListener('deploy:terminal-busy', h);
    return () => window.removeEventListener('deploy:terminal-busy', h);
  }, []);
  useEffect(() => {
    const api = window.serverOperator;
    if (!api?.deployList) return;
    const poll = () => api.deployList!().then((r) => setRunningDeploys(r.ok ? (r.jobs || []).filter((j: any) => j.status === 'running').length : 0)).catch(() => {});
    poll();
    const iv = setInterval(poll, 3000);
    return () => clearInterval(iv);
  }, []);
  const [pendingTerminalCommand, setPendingTerminalCommand] = useState<string | null>(null);
  const [pendingTerminalLabel, setPendingTerminalLabel] = useState<string | null>(null);
  const [currentServer, setCurrentServer] = useState<ServerConnection | null>(null);
  const [serverTabs, setServerTabs] = useState<ServerTabSession[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [alreadyConnectedServerToast, setAlreadyConnectedServerToast] = useState<string | null>(null);

  const fileStateByServerRef = useRef<Record<string, ServerFileState>>({});
  const repoStateByServerRef = useRef<Record<string, RepoSidebarState>>({});
  const prevServerIdRef = useRef<string | null>(null);

  const selectOrAddServerTab = (server: ServerConnection | null) => {
    if (!server) {
      setCurrentServer(null);
      return;
    }
    const existing = serverTabs.find((t) => t.server.id === server.id);
    if (existing) {
      setActiveTabId(existing.tabId);
      setCurrentServer(existing.server);
      setAlreadyConnectedServerToast(existing.server.name);
      return;
    }

    const tabId = `tab-${server.id}`;
    const newTabSession: ServerTabSession = {
      tabId,
      server,
    };

    setServerTabs((prev) => [...prev, newTabSession]);
    setActiveTabId(tabId);
    setCurrentServer(server);
  };

  const handleSelectTab = (tab: ServerTabSession) => {
    setActiveTabId(tab.tabId);
    setCurrentServer(tab.server);
  };

  const handleCloseTab = (tabId: string) => {
    setServerTabs((prev) => {
      const next = prev.filter((t) => t.tabId !== tabId);
      if (activeTabId === tabId) {
        const lastTab = next.length > 0 ? next[next.length - 1] : null;
        setActiveTabId(lastTab?.tabId || null);
        setCurrentServer(lastTab?.server || null);
      }
      return next;
    });
    const closedServerId = tabId.replace(/^tab-/, '');
    delete fileStateByServerRef.current[closedServerId];
    delete repoStateByServerRef.current[closedServerId];
  };

  const openLocalWorkspace = (folderPath: string) => {
    const normalized = folderPath.trim();
    if (!normalized) return;
    const localServer = buildLocalWorkspaceServer(normalized);
    setServers((prev) => upsertLocalWorkspaceServer(prev, normalized));
    const tabId = `tab-${localServer.id}`;
    setServerTabs((prev) => (prev.some((t) => t.tabId === tabId) ? prev : [...prev, { tabId, server: localServer }]));
    setActiveTabId(tabId);
    setCurrentServer(localServer);
    setActiveViewAndRoute('files');
  };

  const openTerminalAndRun = (command: string, label?: string) => {
    openPanel('terminal', { focus: true });
    setPendingTerminalCommand(command);
    setPendingTerminalLabel(label ?? null);
  };

  const [serverSysInfo, setServerSysInfo] = useState<ServerSysInfo | null>(null);
  const [serverStatusLoading, setServerStatusLoading] = useState(false);

  const fetchServerStatus = (server: ServerConnection) => {
    if (!window.serverOperator) return;
    setServerStatusLoading(true);
    setServerSysInfo(null);

    const isLocal = server.connectionType === 'local' || server.id === 'dummy' || server.id?.startsWith('local:');
    if (isLocal) {
      setServerSysInfo({
        uptime: 'Local Machine',
        memory: 'N/A',
        disk: 'N/A',
        error: null,
      });
      setServerStatusLoading(false);
      return;
    }

    const cwd = server.projectPath || server.cwd || undefined;
    const p = proxyRef.current;
    Promise.all([
      window.serverOperator.runCommand({ connection: server, command: 'uptime', cwd, proxy: p }),
      window.serverOperator.runCommand({ connection: server, command: 'free -m | head -2', cwd, proxy: p }),
      window.serverOperator.runCommand({ connection: server, command: 'df -h . | tail -1', cwd, proxy: p }),
    ])
      .then(([u, m, d]) => {
        setServerSysInfo({
          uptime: u.ok && u.stdout ? u.stdout.trim() : null,
          memory: m.ok && m.stdout ? m.stdout.trim() : null,
          disk: d.ok && d.stdout ? d.stdout.trim() : null,
          error: null,
        });
      })
      .catch((err) => {
        setServerSysInfo({
          uptime: null,
          memory: null,
          disk: null,
          error: err && typeof err === 'object' && 'message' in err ? String((err as Error).message) : 'Failed to load system info',
        });
      })
      .finally(() => setServerStatusLoading(false));
  };

  useEffect(() => {
    if (!currentServer || !window.serverOperator) {
      setServerSysInfo(null);
      return;
    }
    fetchServerStatus(currentServer);
  }, [currentServer?.id]);

  const refreshServerStatus = () => {
    if (currentServer) fetchServerStatus(currentServer);
  };

  const [servers, setServers] = useState<ServerConnection[]>(() => loadServers());
  const [serversReady, setServersReady] = useState(false);
  const [proxy, setProxy] = useState<ProxySettings>(() => loadProxy());
  const proxyRef = useRef(proxy);
  useScheduleWatcher(servers, proxy);
  proxyRef.current = proxy; // always use latest when Connect is clicked (avoids stale closure)
  const [connectingTo, setConnectingTo] = useState<string | null>(null);
  const [connectingToServer, setConnectingToServer] = useState<ServerConnection | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectedSqlitePath, setConnectedSqlitePath] = useState<string | null>(null);
  const connectCancelRef = useRef(false);
  const [selectedGuideId, setSelectedGuideId] = useState<string>('database');
  // File browser state: tree view (VS Code style)
  // Tabs: multiple open files; content and saved snapshot per path
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [contentByPath, setContentByPath] = useState<Record<string, string>>({});
  const [savedContentByPath, setSavedContentByPath] = useState<Record<string, string>>({});
  const [tabSudoByPath, setTabSudoByPath] = useState<Record<string, boolean>>({});
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [fileLoadError, setFileLoadError] = useState<string | null>(null);
  const [fileDenied, setFileDenied] = useState(false);
  const basePath = currentServer?.projectPath || currentServer?.cwd || '.';

  const [reposByServer, setReposByServer] = useState<Record<string, string[]>>(() => loadReposByServer());
  const [composePathsByServer, setComposePathsByServer] = useState<Record<string, string[]>>(() => loadComposePathsByServer());
  const [selectedRepoPath, setSelectedRepoPath] = useState<string | null>(null);
  // Kept per server: the deploy terminals stay open across switches, and a changed path makes them cd.
  const [deployPathByServer, setDeployPathByServer] = useState<Record<string, string>>({});
  const deploySelectedProjectPath = (currentServer && deployPathByServer[currentServer.id]) || '';
  const setDeploySelectedProjectPath = (path: string) => {
    if (currentServer) setDeployPathByServer((prev) => ({ ...prev, [currentServer.id]: path }));
  };
  const [deployContextText, setDeployContextText] = useState('');
  const [deployContextLoading, setDeployContextLoading] = useState(false);
  const [deployContextError, setDeployContextError] = useState<string | null>(null);
  const [serverAbsoluteBaseById, setServerAbsoluteBaseById] = useState<Record<string, string>>({});
  const [repoTreeListings, setRepoTreeListings] = useState<Record<string, string>>({});
  const repoDirCacheRef = useRef<Record<string, string>>({});


  useEffect(() => {
    const prevServerId = prevServerIdRef.current;
    const newServerId = currentServer?.id || null;

    if (prevServerId && prevServerId !== newServerId) {
      fileStateByServerRef.current[prevServerId] = {
        openTabs,
        activeTabPath,
        contentByPath,
        savedContentByPath,
        tabSudoByPath,
      };
      repoStateByServerRef.current[prevServerId] = {
        selectedRepoPath,
        repoTreeListings,
      };
    }

    prevServerIdRef.current = newServerId;

    if (newServerId) {
      const saved = fileStateByServerRef.current[newServerId];
      if (saved) {
        setOpenTabs(saved.openTabs);
        setActiveTabPath(saved.activeTabPath);
        setContentByPath(saved.contentByPath);
        setSavedContentByPath(saved.savedContentByPath);
        setTabSudoByPath(saved.tabSudoByPath);
      } else {
        const files = readOpenFiles(newServerId);
        setOpenTabs(files.tabs);
        setActiveTabPath(files.active);
        setContentByPath({});
        setSavedContentByPath({});
        setTabSudoByPath({});
      }

      const savedRepo = repoStateByServerRef.current[newServerId];
      if (savedRepo) {
        setSelectedRepoPath(savedRepo.selectedRepoPath);
        setRepoTreeListings(savedRepo.repoTreeListings);
      } else {
        setSelectedRepoPath(null);
        setRepoTreeListings({});
      }

      setLoadingPath(null);
      setFileLoadError(null);
      setDeployContextText('');
      setDeployContextError(null);
    }
  }, [currentServer?.id]);

  useEffect(() => {
    if (currentServer?.id) {
      fileStateByServerRef.current[currentServer.id] = {
        openTabs,
        activeTabPath,
        contentByPath,
        savedContentByPath,
        tabSudoByPath,
      };
    }
  }, [
    currentServer?.id,
    openTabs,
    activeTabPath,
    contentByPath,
    savedContentByPath,
    tabSudoByPath,
  ]);

  useEffect(() => {
    if (currentServer?.id) {
      repoStateByServerRef.current[currentServer.id] = {
        selectedRepoPath,
        repoTreeListings,
      };
    }
  }, [
    currentServer?.id,
    selectedRepoPath,
    repoTreeListings,
  ]);

  useEffect(() => {
    if (selectedRepoPath && currentServer && window.serverOperator) {
      void loadRepoDir(selectedRepoPath);
    }
  }, [selectedRepoPath, currentServer?.id]);

  useEffect(() => {
    if (!currentServer || !window.serverOperator) return;

    const configuredBase = currentServer.projectPath || currentServer.cwd || '';
    if (isAbsoluteRemotePath(configuredBase)) {
      setServerAbsoluteBaseById((prev) => {
        const normalized = resolveRemotePath(configuredBase, '.');
        if (prev[currentServer.id] === normalized) return prev;
        return { ...prev, [currentServer.id]: normalized };
      });
      return;
    }

    let cancelled = false;
    window.serverOperator
      .runCommand({
        connection: currentServer,
        command: 'pwd',
        proxy: proxyRef.current,
      })
      .then((res) => {
        if (cancelled || !res.ok || !res.stdout) return;
        const pwd = res.stdout.trim();
        if (!pwd) return;
        setServerAbsoluteBaseById((prev) => {
          if (prev[currentServer.id] === pwd) return prev;
          return { ...prev, [currentServer.id]: pwd };
        });
      })
      .catch(() => {
        // ignore and keep fallback base path
      });

    return () => {
      cancelled = true;
    };
  }, [currentServer?.id, currentServer?.projectPath, currentServer?.cwd]);

  useEffect(() => {
    const syncNotes = (e: Event) => {
      const customEvent = e as CustomEvent<{ type: 'general' | 'server'; content: string }>;
      const path = customEvent.detail.type === 'general' ? 'notes://general' : 'notes://server';
      setContentByPath((prev) => {
        if (prev[path] === customEvent.detail.content) return prev;
        return { ...prev, [path]: customEvent.detail.content };
      });
      setSavedContentByPath((prev) => {
        if (prev[path] === customEvent.detail.content) return prev;
        return { ...prev, [path]: customEvent.detail.content };
      });
    };
    window.addEventListener('notes-updated', syncNotes as EventListener);
    return () => window.removeEventListener('notes-updated', syncNotes as EventListener);
  }, []);

  useEffect(() => {
    const handlePaste = () => {
      openPanel('terminal', { focus: true });
    };
    window.addEventListener('paste-to-active-terminal', handlePaste);
    return () => window.removeEventListener('paste-to-active-terminal', handlePaste);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_REPOS, JSON.stringify(reposByServer));
    } catch {
      // ignore
    }
  }, [reposByServer]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_COMPOSE_PATHS, JSON.stringify(composePathsByServer));
    } catch {
      // ignore
    }
  }, [composePathsByServer]);

  const projectLock = currentServer?.projectLock;
  const composePaths = currentServer
    ? projectLock
      ? [currentServer.projectPath ?? '']
      : (composePathsByServer[currentServer.id] ?? [])
    : [];

  const [dockerContainers, setDockerContainers] = useState<DockerContainer[]>([]);
  const [dockerLoading, setDockerLoading] = useState(false);
  const [dockerError, setDockerError] = useState<string | null>(null);
  const [dockerServicesByPath, setDockerServicesByPath] = useState<Record<string, string[]>>({});
  const [dockerServicesLoading, setDockerServicesLoading] = useState(false);

  const fetchDockerData = () => {
    if (!currentServer || !window.serverOperator) return;
    setDockerLoading(true);
    setDockerError(null);
    const p = proxyRef.current;
    window.serverOperator
      .getDockerPs({ connection: currentServer, proxy: p })
      .then((res) => {
        if (res.ok && res.containers) setDockerContainers(res.containers as DockerContainer[]);
        else setDockerError(res.error || 'Failed to fetch containers');
      })
      .finally(() => setDockerLoading(false));
    const paths = composePaths;
    if (paths.length === 0) return;
    setDockerServicesLoading(true);
    Promise.all(
      paths.map((path) =>
        window.serverOperator!.getDockerComposeServices({ connection: currentServer, composePath: path, proxy: p })
      )
    )
      .then((results) => {
        const next: Record<string, string[]> = {};
        paths.forEach((path, i) => {
          next[path] = results[i].ok && results[i].services ? results[i].services : [];
        });
        setDockerServicesByPath((prev) => ({ ...prev, ...next }));
      })
      .finally(() => setDockerServicesLoading(false));
  };

  useEffect(() => {
    if (!currentServer || !window.serverOperator) {
      setDockerContainers([]);
      setDockerServicesByPath({});
      setDockerError(null);
      return;
    }
    fetchDockerData();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetch when server or compose paths change
  }, [currentServer?.id, composePaths.join(',')]);

  // Local folder projects start with no compose paths; auto-add the project folder once if it has a compose file.
  const autoComposeTriedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!currentServer || !window.serverOperator || currentServer.connectionType !== 'local') return;
    const folder = currentServer.projectPath;
    if (!folder || composePaths.length > 0 || autoComposeTriedRef.current.has(currentServer.id)) return;
    autoComposeTriedRef.current.add(currentServer.id);
    window.serverOperator
      .getDockerComposeServices({ connection: currentServer, composePath: folder, proxy: proxyRef.current })
      .then((res) => {
        if (res.ok && res.services?.length) setComposePathsByServer((prev) => ({ ...prev, [currentServer.id]: [folder] }));
      });
  }, [currentServer?.id]);

  const refreshDocker = () => {
    if (currentServer) fetchDockerData();
  };

  const setComposePaths = (paths: string[]) => {
    if (!currentServer) return;
    setComposePathsByServer((prev) => ({ ...prev, [currentServer.id]: paths }));
  };
  const addComposePath = (path: string) => {
    if (!currentServer || projectLock || composePaths.includes(path)) return;
    setComposePaths([...composePaths, path]);
  };
  const removeComposePath = (path: string) => {
    if (!currentServer || projectLock) return;
    setComposePaths(composePaths.filter((p) => p !== path));
  };

  const repoBasePath = currentServer
    ? serverAbsoluteBaseById[currentServer.id] || currentServer.projectPath || currentServer.cwd || '.'
    : '.';
  const repos = currentServer
    ? Array.from(new Set((reposByServer[currentServer.id] ?? []).map((path) => resolveRemotePath(repoBasePath, path))))
    : [];
  const deployProjectPaths = currentServer ? Array.from(new Set([resolveRemotePath(repoBasePath, '.'), ...repos])) : [];
  const deployProjectPathsKey = deployProjectPaths.join('\n');
  const activeDeployProjectPath = deploySelectedProjectPath || deployProjectPaths[0] || '';

  useEffect(() => {
    if (!currentServer) return;
    const storedRepos = reposByServer[currentServer.id] ?? [];
    if (!storedRepos.length) return;

    const normalizedRepos = Array.from(new Set(storedRepos.map((path) => resolveRemotePath(repoBasePath, path))));
    const unchanged =
      storedRepos.length === normalizedRepos.length && storedRepos.every((path, index) => path === normalizedRepos[index]);

    if (!unchanged) {
      setReposByServer((prev) => ({
        ...prev,
        [currentServer.id]: normalizedRepos,
      }));
    }
  }, [currentServer?.id, repoBasePath, reposByServer]);

  useEffect(() => {
    setSelectedRepoPath((prev) => {
      if (!prev) return prev;
      const normalized = resolveRemotePath(repoBasePath, prev);
      return normalized === prev ? prev : normalized;
    });
  }, [currentServer?.id, repoBasePath]);

  useEffect(() => {
    if (!deployProjectPaths.includes(deploySelectedProjectPath)) setDeploySelectedProjectPath(deployProjectPaths[0] ?? '');
  }, [currentServer?.id, deployProjectPathsKey]);

  useEffect(() => {
    if (!currentServer || !window.serverOperator || !activeDeployProjectPath) {
      setDeployContextText('');
      setDeployContextError(null);
      return;
    }

    let cancelled = false;
    const loadContext = async () => {
      setDeployContextLoading(true);
      setDeployContextError(null);
      try {
        const { context, error } = await loadProjectContext(
          currentServer,
          activeDeployProjectPath,
          proxy?.enabled ? proxy : undefined,
          {
            listDir: window.serverOperator.listDir.bind(window.serverOperator),
            readFile: window.serverOperator.readFile.bind(window.serverOperator),
          }
        );
        if (cancelled) return;
        if (error) {
          setDeployContextError(error);
          return;
        }
        setDeployContextText(context);
      } finally {
        if (!cancelled) setDeployContextLoading(false);
      }
    };

    void loadContext();
    return () => {
      cancelled = true;
    };
  }, [activeDeployProjectPath, currentServer, proxy?.enabled, proxy?.host, proxy?.port]);

  const addRepo = (path: string) => {
    if (!currentServer || repos.includes(path)) return;
    setReposByServer((prev) => ({
      ...prev,
      [currentServer.id]: [...(prev[currentServer.id] ?? []), path],
    }));
  };

  const removeRepo = (path: string) => {
    if (!currentServer) return;
    setReposByServer((prev) => {
      const list = (prev[currentServer.id] ?? []).filter((p) => p !== path);
      const next = { ...prev, [currentServer.id]: list };
      return next;
    });
    if (selectedRepoPath === path) setSelectedRepoPath(null);
  };

  const onMakeGitRepo = async (path: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const absolutePath = resolveRemotePath(repoBasePath, path);
    const res = await window.serverOperator.runCommand({
      connection: currentServer,
      command: 'git init',
      cwd: absolutePath,
      proxy,
    });
    return res.ok ? { ok: true } : { ok: false, error: res.error || res.stderr || 'git init failed' };
  };

  const onAddToLogs = async (filePath: string) => {
    const base = (basePath || '.').trim().replace(/\/+$/, '');
    let fullComposeFilePath: string;
    if (base === '' || base === '.') {
      if (!currentServer || !window.serverOperator) {
        fullComposeFilePath = filePath;
      } else {
        const res = await window.serverOperator.runCommand({
          connection: currentServer,
          command: 'pwd',
          proxy,
        });
        const cwd = res.ok && res.stdout ? res.stdout.trim() : '';
        fullComposeFilePath = cwd ? `${cwd}/${filePath}` : filePath;
      }
    } else {
      fullComposeFilePath = `${base}/${filePath}`;
    }
    addComposePath(fullComposeFilePath);
    console.log('[Logs] Added path for compose:', fullComposeFilePath, '(from file:', filePath + ')');
  };

  const onAddAsProject = async (path: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const absolutePath = resolveRemotePath(repoBasePath, path);
    addRepo(absolutePath);
    const r = await fileApi.list({ connection: currentServer, proxy }, absolutePath);
    if (r.entries?.some((e) => /^(docker-)?compose\.ya?ml$/i.test(e.name))) addComposePath(absolutePath);
    return { ok: true };
  };

  const repoListingKey = (repoPath: string, relativePath: string) => `${repoPath}:${relativePath}`;
  /** Top folder of a project, as "d name" / "- name" lines, for the config wizard's file detection. */
  const loadRepoDir = async (repoPath: string) => {
    if (!currentServer) return;
    const listKey = repoListingKey(repoPath, '.');
    const cacheKey = `${currentServer.id}:repo:${listKey}`;
    const cached = repoDirCacheRef.current[cacheKey];
    if (cached) return setRepoTreeListings((prev) => ({ ...prev, [listKey]: cached }));
    const r = await fileApi.list({ connection: currentServer, proxy }, repoPath);
    if (!r.ok || !r.entries) return;
    const text = r.entries.map((e) => `${e.isDir ? 'd' : '-'} ${e.name}`).join('\n');
    repoDirCacheRef.current[cacheKey] = text;
    setRepoTreeListings((prev) => ({ ...prev, [listKey]: text }));
  };

  const isSqliteFile = (path: string) => {
    const ext = path.split('.').pop()?.toLowerCase();
    return ext === 'sqlite3' || ext === 'sqlite' || ext === 'db' || ext === 'db3';
  };

  const handleOpenSqlite = async (filePath: string) => {
    if (!currentServer || !window.serverOperator) return;
    const ok = await confirmDialog(`Connect to the database "${filePath.split('/').pop()}"?\n\nA large file on a server can take a while to open.`, { title: 'Connect to database', confirmLabel: 'Connect', danger: false });
    if (!ok) return;
    setConnectingTo(currentServer.id);
    setConnectingToServer(currentServer);
    setConnectionError(null);

    try {
      const config: Record<string, string> = { filePath };
      const api = window.serverOperator;
      if (!api) return;
      const res = await api.connectDatabase({
        connection: currentServer,
        proxy: proxyRef.current,
        dbType: 'sqlite',
        config,
      });
      if (res.ok) {
        setConnectedSqlitePath(filePath);
        setActiveViewAndRoute('database');
      } else {
        setConnectionError(res.error || 'Failed to open SQLite file');
      }
    } catch (err: unknown) {
      const msg = err && typeof err === 'object' && 'message' in err ? String((err as Error).message) : String(err ?? 'Failed to open SQLite file');
      setConnectionError(msg);
    } finally {
      setConnectingTo(null);
      setConnectingToServer(null);
    }
  };

  /** Files inside the open folder go by their relative path, so the same file never opens twice. */
  const tabPathOf = (path: string) => {
    const base = repoBasePath.replace(/\\/g, '/').replace(/\/$/, '');
    return base.length > 1 && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
  };

  const openFile = (rawPath: string, opts?: { useSudo?: boolean; line?: number }) => {
    const filePath = tabPathOf(rawPath);
    if (opts?.line) goToLine(filePath, opts.line);
    if (isSqliteFile(filePath)) {
      handleOpenSqlite(filePath);
      return;
    }
    // Notes open in the editor, which only lives in the Files view.
    if (filePath.startsWith('notes://')) setActiveViewAndRoute('files');
    const useSudo = !!opts?.useSudo;
    setFileLoadError(null);
    setTabSudoByPath((prev) => {
      const current = !!prev[filePath];
      if (current === useSudo) return prev;
      return { ...prev, [filePath]: useSudo };
    });
    if (openTabs.includes(filePath)) {
      setActiveTabPath(filePath);
      if ((tabSudoByPath[filePath] ?? false) !== useSudo) {
        setLoadingPath(filePath);
      }
    } else {
      setOpenTabs((prev) => [...prev, filePath]);
      setActiveTabPath(filePath);
      setLoadingPath(filePath);
    }
  };

  /** When each open file was last changed on the server, as of reading or saving it. Tells a save that someone else was there. */
  const openedAtRef = useRef<Map<string, number>>(new Map());
  // Open files that are binary (content is base64): shown as a preview, never in the text editor.
  const [binaryByPath, setBinaryByPath] = useState<Record<string, boolean>>({});
  const markBinary = (path: string, isBinary: boolean) =>
    setBinaryByPath((prev) => (!!prev[path] === isBinary ? prev : { ...prev, [path]: isBinary }));

  // Load file when a new tab is opened (loadingPath set)
  useEffect(() => {
    if (!loadingPath) return;
    if (loadingPath === 'notes://general') {
      const content = localStorage.getItem('server-operator:general-notes') ?? '';
      setContentByPath((prev) => ({ ...prev, [loadingPath]: content }));
      setSavedContentByPath((prev) => ({ ...prev, [loadingPath]: content }));
      setFileLoadError(null);
      setLoadingPath(null);
      return;
    }
    if (loadingPath === 'notes://server') {
      const serverId = currentServer?.id || '';
      const content = serverId ? (localStorage.getItem(`server-operator:server-notes:${serverId}`) ?? '') : '';
      setContentByPath((prev) => ({ ...prev, [loadingPath]: content }));
      setSavedContentByPath((prev) => ({ ...prev, [loadingPath]: content }));
      setFileLoadError(null);
      setLoadingPath(null);
      return;
    }

    if (!currentServer) return;
    let live = true;
    const path = loadingPath;
    const sudo = !!tabSudoByPath[path];
    setFileLoadError(null);
    setFileDenied(false);
    void fileApi.read({ connection: currentServer, proxy, sudo: sudo || undefined }, path).then((res) => {
      if (!live) return; // another file, or another server, was picked meanwhile
      const content = res.content ?? '';
      setContentByPath((prev) => ({ ...prev, [path]: content }));
      if (res.ok) {
        openedAtRef.current.set(`${currentServer.id}:${path}`, res.mtime ?? 0);
        markBinary(path, !!res.isBinary);
        setSavedContentByPath((prev) => ({ ...prev, [path]: content }));
      } else {
        setSavedContentByPath((prev) => ({ ...prev, [path]: '' }));
        setFileDenied(!!res.denied && !sudo);
        setFileLoadError(res.canceled ? 'Opening as root needs your sudo password.' : res.error || 'Failed to load file');
      }
      setLoadingPath(null);
    });
    return () => { live = false; };
  }, [loadingPath, currentServer?.id, tabSudoByPath]);

  // A tab without content yet (restored from last time, or behind a closed one) loads when it comes to the front.
  useEffect(() => {
    if (activeTabPath && !loadingPath && contentByPath[activeTabPath] === undefined) setLoadingPath(activeTabPath);
  }, [activeTabPath, loadingPath, contentByPath]);

  useEffect(() => {
    if (!currentServer || currentServer.projectLock) return;
    const tabs = openTabs.filter((t) => !t.includes('://'));
    try {
      localStorage.setItem(openFilesKey(currentServer.id), JSON.stringify({ tabs, active: activeTabPath }));
    } catch {
      // storage unavailable
    }
  }, [currentServer?.id, openTabs, activeTabPath]);

  const handleSaveFile = async (filePath: string, content: string, opts?: { useSudo?: boolean }): Promise<{ ok: boolean; error?: string }> => {
    if (filePath === 'notes://general') {
      localStorage.setItem('server-operator:general-notes', content);
      setSavedContentByPath((prev) => ({ ...prev, [filePath]: content }));
      window.dispatchEvent(new CustomEvent('notes-updated', { detail: { type: 'general', content } }));
      return { ok: true };
    }
    if (filePath === 'notes://server') {
      const serverId = currentServer?.id;
      if (!serverId) return { ok: false, error: 'No server connected' };
      localStorage.setItem(`server-operator:server-notes:${serverId}`, content);
      setSavedContentByPath((prev) => ({ ...prev, [filePath]: content }));
      window.dispatchEvent(new CustomEvent('notes-updated', { detail: { type: 'server', content } }));
      return { ok: true };
    }

    if (!currentServer) return { ok: false, error: 'Not connected' };
    const useSudo = opts?.useSudo ?? !!tabSudoByPath[filePath];
    const name = filePath.split('/').pop();
    const key = `${currentServer.id}:${filePath}`;
    const write = (expectedMtime?: number) => saveFile({ connection: currentServer, proxy, sudo: useSudo || undefined }, { path: filePath, content, expectedMtime });
    let res = await write(openedAtRef.current.get(key));
    if (res.conflict) {
      const ok = await confirmDialog(`"${name}" was changed on ${currentServer.name} after you opened it.\n\nSaving replaces those changes with yours.`, { title: 'File changed on the server', confirmLabel: 'Save mine anyway' });
      if (!ok) return { ok: false, error: 'Not saved: the file changed on the server. Close and reopen it to see the new version.' };
      res = await write();
    }
    // From here on this tab works as root, so the next save does not ask again.
    if (res.ok && res.asRoot && !useSudo) setTabSudoByPath((prev) => ({ ...prev, [filePath]: true }));
    if (!res.ok) {
      if (res.canceled) return { ok: false, error: 'Not saved: saving as root needs your sudo password.' };
      logActivity('error', 'Editor', `Could not save ${filePath}`, res.error);
      return { ok: false, error: res.error };
    }
    openedAtRef.current.set(key, res.mtime ?? 0);
    setSavedContentByPath((prev) => ({ ...prev, [filePath]: content }));
    logActivity('success', 'Editor', `Saved ${filePath}`);
    window.dispatchEvent(new Event('serop-files-changed'));
    return { ok: true };
  };

  const createFileAtPath = async (filePath: string, opts?: { useSudo?: boolean }): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer) return { ok: false, error: 'Not connected' };
    const path = tabPathOf(filePath.trim().replace(/^\.\/+/, ''));
    if (!path) return { ok: false, error: 'Invalid path' };
    const res = await fileApi.create({ connection: currentServer, proxy, sudo: opts?.useSudo || undefined }, path, 'file');
    if (!res.ok) return { ok: false, error: res.error };
    openFile(path, opts);
    window.dispatchEvent(new Event('serop-files-changed'));
    return { ok: true };
  };

  const handleDownloadRemoteFile = async (remoteFilePath: string) => {
    if (!currentServer) {
      return { ok: false, error: 'No server connected' };
    }
    const api = window.serverOperator;
    if (!api?.downloadRemoteFile) {
      return { ok: false, error: 'Download needs the desktop app (Electron with preload).' };
    }
    return api.downloadRemoteFile({
      connection: currentServer,
      proxy,
      remoteFilePath,
    });
  };

  /** Open files follow when they, or a folder above them, are moved or renamed. Paths are absolute. */
  const handleFilesMoved = (moves: { from: string; to: string }[]) => {
    const map = (tab: string) => {
      if (tab.includes('://')) return tab;
      const abs = resolveRemotePath(repoBasePath, tab);
      const m = moves.find((x) => isInside(abs, x.from));
      return m ? tabPathOf(m.to + abs.slice(m.from.length)) : tab;
    };
    const rekey = <T,>(prev: Record<string, T>) => Object.fromEntries(Object.entries(prev).map(([k, v]) => [map(k), v]));
    setOpenTabs((tabs) => tabs.map(map));
    setActiveTabPath((p) => p && map(p));
    setContentByPath(rekey);
    setSavedContentByPath(rekey);
    setTabSudoByPath(rekey);
    setBinaryByPath(rekey);
  };

  /** Deleted files close, except ones with unsaved edits: those stay, so the text is not lost. */
  const handleFilesRemoved = (paths: string[]) => {
    const gone = openTabs.filter((t) => !t.includes('://') && paths.some((p) => isInside(resolveRemotePath(repoBasePath, t), p)) && (contentByPath[t] ?? '') === (savedContentByPath[t] ?? ''));
    if (!gone.length) return;
    const rest = openTabs.filter((t) => !gone.includes(t));
    const without = <T,>(prev: Record<string, T>) => Object.fromEntries(Object.entries(prev).filter(([k]) => !gone.includes(k)));
    setOpenTabs(rest);
    setActiveTabPath((p) => (p && gone.includes(p) ? rest[rest.length - 1] ?? null : p));
    setContentByPath(without);
    setSavedContentByPath(without);
    setTabSudoByPath(without);
  };

  const closeTab = (path: string) => {
    const closedIndex = openTabs.indexOf(path);
    const rest = openTabs.filter((p) => p !== path);
    const newActive = rest.length > 0 ? rest[Math.min(closedIndex, rest.length - 1)] : null;
    setOpenTabs(() => rest);
    setActiveTabPath(newActive);
    setContentByPath((prev) => {
      const next = { ...prev };
      delete next[path];
      return next;
    });
    setSavedContentByPath((prev) => {
      const next = { ...prev };
      delete next[path];
      return next;
    });
    setTabSudoByPath((prev) => {
      if (!(path in prev)) return prev;
      const next = { ...prev };
      delete next[path];
      return next;
    });
    if (loadingPath === path) setLoadingPath(null);
    if (activeTabPath === path) setFileLoadError(null);
  };

  // Views a project connection may open. Everything else falls back to Docker.
  const viewAllowed = (view: ViewId) => !projectLock || PROJECT_LOCK_VIEWS.includes(view);
  const setActiveViewAndRoute = (view: ViewId) => {
    if (!viewAllowed(view)) view = 'docker';
    setActiveView(view);
    window.location.hash = hashFromView(view);
    openPanel(`view:${view}`);
  };
  const routeRef = useRef(setActiveViewAndRoute);
  routeRef.current = setActiveViewAndRoute;

  useEffect(() => {
    const onHashChange = () => { if (viewFromHash() !== getDock().active?.slice(5)) routeRef.current(viewFromHash()); };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // The current view follows the dock: the active panel, or whichever main view is still on screen.
  useEffect(() => {
    if (!dock.open.length) return;
    const active = dock.active ? viewOf(dock.active) : null;
    if (!active && dock.visible.includes(`view:${activeView}`)) return;
    const next = active ?? frontView();
    if (!next || next === activeView) return;
    setActiveView(next);
    window.history.replaceState(null, '', hashFromView(next));
  }, [dock]);

  useEffect(() => {
    if (projectLock && !PROJECT_LOCK_VIEWS.includes(activeView)) setActiveViewAndRoute('docker');
  }, [projectLock, activeView]);

  // The Explorer shows the current view's list.
  const hasExplorer = EXPLORER_VIEWS.includes(activeView) && !(activeView === 'docker' && currentServer && !projectLock);
  const explorerViewRef = useRef<ViewId>('servers');
  // A view without a list of its own shows the files, not the leftovers of the view before it.
  if (hasExplorer) explorerViewRef.current = activeView;
  else if (currentServer) explorerViewRef.current = 'files';
  const explorerView = explorerViewRef.current;
  useEffect(() => { setPanelTitle('explorer', EXPLORER_TITLES[explorerView] ?? 'Explorer'); }, [explorerView, dock.open]);

  const handleSelectGuideId = (id: string) => {
    setSelectedGuideId(id);
    if (activeView !== 'guide') {
      setActiveViewAndRoute('guide');
    }
  };

  // Passwords are stored encrypted, so decrypt them once on startup before anything is saved back.
  useEffect(() => {
    let cancelled = false;
    revealServerPasswords(servers)
      .then((revealed) => {
        if (cancelled) return;
        const pw = new Map(revealed.map((s) => [s.id, s.password]));
        setServers((prev) => prev.map((s) => (s.password || !pw.get(s.id) ? s : { ...s, password: pw.get(s.id) })));
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setServersReady(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const serversWriteId = useRef(0);
  useEffect(() => {
    if (!serversReady) return;
    const writeId = ++serversWriteId.current;
    protectServerPasswords(servers)
      .then((toStore) => {
        // A newer change started after this one; let it write instead.
        if (writeId !== serversWriteId.current) return;
        localStorage.setItem(STORAGE_KEY_SERVERS, JSON.stringify(toStore));
      })
      .catch(() => {});
  }, [servers, serversReady]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_PROXY, JSON.stringify(proxy));
  }, [proxy]);

  const setProxyAndRef = (next: ProxySettings | ((prev: ProxySettings) => ProxySettings)) => {
    if (typeof next === 'function') {
      setProxy((prev) => {
        const value = next(prev);
        proxyRef.current = value;
        return value;
      });
    } else {
      proxyRef.current = next; // so Connect sees it even before re-render
      setProxy(next);
    }
  };
  const addServer = (s: ServerConnection) => setServers((prev) => [...prev, s]);
  const updateServer = (id: string, patch: Partial<ServerConnection>) => {
    setServers((prev) =>
      prev.map((x) => (x.id === id ? { ...x, ...patch } : x))
    );
    // Connection details apply on the next connect, but production mode must take effect on open tabs right away.
    if ('color' in patch) {
      const color = patch.color;
      setCurrentServer((cs) => (cs && cs.id === id ? { ...cs, color } : cs));
      setServerTabs((tabs) => tabs.map((t) => (t.server.id === id ? { ...t, server: { ...t.server, color } } : t)));
    }
    if (patch.name) {
      const name = patch.name;
      setCurrentServer((cs) => (cs && cs.id === id ? { ...cs, name } : cs));
      setServerTabs((tabs) => tabs.map((t) => (t.server.id === id ? { ...t, server: { ...t.server, name } } : t)));
    }
    if ('production' in patch) {
      const production = patch.production;
      setCurrentServer((cs) => (cs && cs.id === id ? { ...cs, production } : cs));
      setServerTabs((tabs) => tabs.map((t) => (t.server.id === id ? { ...t, server: { ...t.server, production } } : t)));
    }
  };
  const setServerProduction = async (server: ServerConnection, on: boolean) => {
    if (!on) {
      const ok = await confirmDialog(
        `Turn off production mode for "${server.name}"?\n\nRisky actions on it will stop asking you to type its name.`,
        { title: 'Turn off production mode', confirmLabel: 'Turn off', server: { name: server.name, production: true } },
      );
      if (!ok) return;
    }
    updateServer(server.id, { production: on });
  };

  // Connection problems also go to the notification centre, so they are still there after the banner is dismissed.
  useEffect(() => {
    if (!connectionError) return;
    const name = connectingToServer?.name || currentServer?.name;
    logActivity('error', 'Connection', name ? `Could not connect to ${name}` : 'Connection problem', connectionError);
    pushNotification({ kind: 'error', title: name ? `Couldn't connect to ${name}` : 'Connection problem', message: connectionError });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionError]);

  // A file dropped outside a drop zone would make the window navigate to it (replacing the app). Ignore such drops.
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files') || e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none'; // shows the "can't drop here" cursor
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);

  // Every risky confirm on the active server asks for its name when it is marked as production.
  useEffect(() => {
    setConfirmServer(currentServer ? { name: currentServer.name, production: currentServer.production } : null);
  }, [currentServer?.id, currentServer?.name, currentServer?.production]);
  const removeServer = (id: string) => {
    setServers((prev) => prev.filter((x) => x.id !== id));
    if (currentServer?.id === id) setCurrentServer(null);
  };

  /** Leaves a workspace arranged for something else alone; otherwise goes to the editor. */
  const showAfterConnect = () => {
    const shown = getDock().visible.map(viewOf).filter((v) => v && !['servers', 'settings', 'team', 'guide'].includes(v));
    if (shown.length) return;
    const waiting = getDock().open.map(viewOf).find((v) => v && ['files', 'notes', 'docker', 'database', 'deploy'].includes(v));
    setActiveViewAndRoute(waiting ?? 'files');
  };

  const handleSelectServer = (server: ServerConnection | null) => {
    setConnectionError(null);
    if (server === null) {
      setCurrentServer(null);
      return;
    }
    const existingTab = serverTabs.find((t) => t.server.id === server.id);
    if (existingTab) {
      setActiveTabId(existingTab.tabId);
      setCurrentServer(existingTab.server);
      setAlreadyConnectedServerToast(existingTab.server.name);
      showAfterConnect();
      return;
    }
    const api = typeof window !== 'undefined' ? window.serverOperator : null;
    if (!api?.testConnection) {
      setConnectionError('Connection API not available. Restart the app.');
      return;
    }
    const host = server.host?.trim();
    if (server.connectionType !== 'local' && !host) {
      setConnectionError('Server host is required. Edit the server and set Host.');
      return;
    }
    if (server.connectionType !== 'local' && !server.username?.trim()) {
      setConnectionError('SSH username is required. Edit the server and set Username.');
      return;
    }
    if (server.connectionType === 'local' && !server.projectPath?.trim()) {
      setConnectionError('Local workspace folder is required. Edit the profile and set a local folder.');
      return;
    }
    const isLocal = server.connectionType === 'local';
    if (!isLocal) {
      const hasPassword = typeof server.password === 'string' && server.password.length > 0;
      const hasKey = typeof server.privateKeyPath === 'string' && server.privateKeyPath.trim().length > 0;
      if (!hasPassword && !hasKey) {
        setConnectionError('Set either SSH key path or password for this server.');
        return;
      }
    }
    connectCancelRef.current = false;
    setConnectingTo(server.id);
    setConnectingToServer(server);
    setConnectionError(null);
    const proxyToSend: ProxySettings = (() => {
      const p = { ...defaultProxy, ...loadProxy(), ...proxyRef.current };
      // When proxy is enabled, ensure host/port so backend never skips proxy due to empty values
      if (p.enabled) {
        if (!p.host?.trim()) p.host = '127.0.0.1';
        const portNum = Number(p.port);
        if (!Number.isFinite(portNum) || portNum <= 0) p.port = 9050;
      }
      return p;
    })();
    api
      .testConnection({ connection: server, proxy: proxyToSend })
      .then((res) => {
        if (connectCancelRef.current) return;
        setConnectingTo(null);
        setConnectingToServer(null);
        if (res.ok) {
          selectOrAddServerTab(server);
          logActivity('success', 'Connection', server.connectionType === 'local' ? `Opened ${server.name}` : `Connected to ${server.name}`);
          showAfterConnect();
        } else {
          setConnectionError(res.error || 'SSH connection failed');
        }
      })
      .catch((err: unknown) => {
        if (connectCancelRef.current) return;
        setConnectingTo(null);
        setConnectingToServer(null);
        const msg = err && typeof err === 'object' && 'message' in err ? String((err as Error).message) : String(err ?? 'SSH connection failed');
        setConnectionError(msg);
      });
  };

  const cancelConnect = () => {
    connectCancelRef.current = true;
    setConnectingTo(null);
    setConnectingToServer(null);
  };


  // Deploy job progress (started, live output, finished) is shown by <DeployJobsDock />.

  const currentPath = activeTabPath?.includes('/') && !activeTabPath.includes('://') ? activeTabPath.slice(0, activeTabPath.lastIndexOf('/')) : '.';
  const dirtyPaths = openTabs.filter((t) => (contentByPath[t] ?? '') !== (savedContentByPath[t] ?? ''));

  /** Closing a file throws its unsaved edits away, so ask first. */
  const requestCloseTab = async (path: string) => {
    if (dirtyPaths.includes(path)) {
      const ok = await confirmDialog(`"${path.split('/').pop()}" has unsaved changes.\n\nClosing it discards them.`, { title: 'Close file', confirmLabel: 'Discard and close', server: null });
      if (!ok) return;
    }
    closeTab(path);
  };

  const disconnect = () => {
    if (currentServer) logActivity('info', 'Connection', `Disconnected from ${currentServer.name}`);
    setCurrentServer(null);
    setActiveViewAndRoute('servers');
  };

  // The inspector follows whatever the current view is about.
  useEffect(() => {
    if (activeView === 'files' && activeTabPath) select({ kind: 'file', path: activeTabPath, sudo: tabSudoByPath[activeTabPath] || undefined });
    else if (activeView === 'settings' || !currentServer) select({ kind: 'app' });
    else select({ kind: 'server', id: currentServer.id });
  }, [activeView, activeTabPath, currentServer?.id]);

  const { flags } = useFeatureFlags();
  const isViewAvailable = (view: ViewId) => {
    if (!viewAllowed(view) || (view === 'commands' && !projectLock)) return false;
    const flag = panelMeta(`view:${view}`)?.flag;
    return !flag || !!flags[flag];
  };

  // Commands read these through a ref, so they always act on the latest state.
  const actionsRef = useRef<AppActions>(null!);
  actionsRef.current = {
    currentServer, servers,
    openServerIds: serverTabs.map((t) => t.server.id),
    activeFile: activeTabPath,
    openFiles: openTabs,
    dirtyFiles: dirtyPaths,
    isViewAvailable,
    showView: setActiveViewAndRoute,
    connect: handleSelectServer,
    disconnect,
    selectFile: (path) => { setActiveTabPath(path); setFileLoadError(null); },
    closeFile: requestCloseTab,
    revealFile: (path) => { openPanel('explorer'); window.dispatchEvent(new CustomEvent('serop-reveal-folder', { detail: { path } })); },
    refreshFiles: () => window.dispatchEvent(new Event('serop-explorer-refresh')),
    refreshDocker,
    openLocalFolder: () => {
      window.serverOperator?.pickLocalFolder?.().then((res) => {
        if (res?.ok && !res.canceled && res.folderPath) openLocalWorkspace(res.folderPath);
      });
    },
  };
  const mcpRef = useRef<McpContext>(null!);
  mcpRef.current = { servers, currentServer, proxy, connect: handleSelectServer, showView: setActiveViewAndRoute, openFile };
  useEffect(() => {
    const stops = [provideCommands('app', () => buildCommands(actionsRef.current)), installKeyboard(), installMcp(() => mcpRef.current), installErrorLogging(), installFocusMode()];
    return () => stops.forEach((stop) => stop());
  }, []);
  useEffect(() => { setActiveScope(dock.active === 'view:files' ? 'files' : dock.active === 'terminal' ? 'terminal' : 'global'); }, [dock.active]);

  const deployCount = Math.max(runningDeploys, terminalBusy ? 1 : 0);

  const needsServer = (view: ViewId) => (
    <DisconnectedView
      view={view as 'files' | 'docker' | 'database' | 'firewall' | 'webserver' | 'deploy' | 'notes'}
      servers={servers}
      connectingTo={connectingTo}
      onSelectServer={handleSelectServer}
      onManageServers={() => setActiveViewAndRoute('servers')}
    />
  );

  const renderView = (view: ViewId) => {
    if (!viewAllowed(view)) return <EmptyState icon={Lock} title="Not available here" message="A project connection can use Files, Docker and Commands." />;
    switch (view) {
      case 'servers': return (
        <NoServerView
          servers={servers}
          proxy={proxy}
          connectingTo={connectingTo}
          connectionError={connectionError}
          onAddServer={addServer}
          onUpdateServer={updateServer}
          onRemoveServer={removeServer}
          onSelectServer={handleSelectServer}
          onProxyChange={setProxyAndRef}
          onDismissError={() => setConnectionError(null)}
          onViewGuide={handleSelectGuideId}
        />
      );
      case 'files': return currentServer || openTabs.includes('notes://general') ? (
      <EditorArea
        currentServer={currentServer}
        openTabs={openTabs}
        activeTabPath={activeTabPath}
        contentByPath={contentByPath}
        binaryByPath={binaryByPath}
        savedContentByPath={savedContentByPath}
        onContentChange={(path: string, content: string) => startTransition(() =>
          setContentByPath((prev) => ({ ...prev, [path]: content }))
        )}
        loadingPath={loadingPath}
        fileLoadError={fileLoadError}
        onOpenAsRoot={fileDenied && !projectLock ? () => activeTabPath && openFile(activeTabPath, { useSudo: true }) : undefined}
        currentPath={currentPath}
        basePath={basePath}
        onSaveFile={handleSaveFile}
        onOpenFileByPath={openFile}
        onCreateFileByPath={createFileAtPath}
        activeTabUsesSudo={activeTabPath ? !!tabSudoByPath[activeTabPath] : false}
        onDownloadRemoteFile={handleDownloadRemoteFile}
        onCloseTab={requestCloseTab}
        onSelectTab={(path: string) => {
          setActiveTabPath(path);
          setFileLoadError(null);
        }}
      />
      ) : needsServer(view);
      case 'docker': return currentServer ? (
        <DockerView
          currentServer={currentServer}
          proxy={proxy}
          onOpenLogs={() => openPanel('compose-logs', { focus: true })}
          onOpenTerminalAndRun={openTerminalAndRun}
          composePaths={composePaths}
          containers={dockerContainers}
          loading={dockerLoading}
          error={dockerError}
          setError={setDockerError}
          servicesByPath={dockerServicesByPath}
          servicesLoading={dockerServicesLoading}
          onRefresh={refreshDocker}
        />
      ) : needsServer(view);
      case 'database': return currentServer ? (
        <DatabaseView
          currentServer={currentServer}
          proxy={proxy}
          activeView={explorerView}
          connectedSqlitePath={connectedSqlitePath}
          onSqliteDisconnect={() => setConnectedSqlitePath(null)}
        />
      ) : needsServer(view);
      case 'firewall': return currentServer ? <FirewallView currentServer={currentServer} proxy={proxy} /> : needsServer(view);
      case 'deploy': return currentServer ? (
        <DeployView
          currentServer={currentServer}
          openServers={serverTabs.map((t) => t.server)}
          proxy={proxy}
          currentPath={currentPath}
          basePath={basePath}
          activeFilePath={activeTabPath}
          selectedDeployProjectPath={activeDeployProjectPath}
          deployContextText={deployContextText}
          onDeployContextTextChange={setDeployContextText}
          loadingDeployContext={deployContextLoading}
          deployContextError={deployContextError}
        />
      ) : needsServer(view);
      case 'webserver': return currentServer ? <ServerToolsView key={currentServer.id} currentServer={currentServer} proxy={proxy} onRunInTerminal={(cmd) => openTerminalAndRun(cmd, 'Web server')} /> : needsServer(view);
      case 'templates': return <ConfigCreators currentServer={currentServer} proxy={proxy} projectRepos={repos} projectTreeListings={repoTreeListings} />;
      case 'notes': return currentServer ? (
        <ServerOverview
          currentServer={currentServer}
          proxy={proxy}
          onViewChange={setActiveViewAndRoute}
          serverSysInfo={serverSysInfo}
          serverStatusLoading={serverStatusLoading}
          onRefreshServerStatus={refreshServerStatus}
        />
      ) : needsServer(view);
      case 'logs': return <LogsView currentServer={currentServer} proxy={proxy} />;
      case 'api': return <ApiView currentServer={currentServer} proxy={proxy} />;
      case 'commands': return currentServer ? <ProjectCommands currentServer={currentServer} proxy={proxy} /> : needsServer(view);
      case 'team': return <CloudTeamView onConnectServer={handleSelectServer} />;
      case 'guide': return <GuideView selectedGuideId={selectedGuideId} />;
      case 'settings': return <SettingsView servers={servers} />;
    }
  };

  const explorerProps = (server: ServerConnection) => ({
    server,
    proxy,
    openFiles: openTabs,
    activeFile: activeTabPath,
    onOpenFile: (path: string, opts?: { useSudo?: boolean; line?: number }) => { setActiveViewAndRoute('files'); openFile(path, opts); },
    onMoved: handleFilesMoved,
    onRemoved: handleFilesRemoved,
    onOpenTerminal: projectLock ? undefined : (dir: string) => openTerminalAndRun(cdCommand(dir, server.connectionType === 'local'), dir.split(/[\\/]/).pop() || 'Shell'),
  });

  const renderTool = (id: ToolId) => {
    switch (id) {
      case 'explorer': return explorerView === 'files' && currentServer ? (
        <FileExplorer key={currentServer.id} canGoElsewhere {...explorerProps(currentServer)} onAddAsProject={projectLock ? undefined : onAddAsProject} onInitRepo={onMakeGitRepo} onAddToLogs={onAddToLogs} />
      ) : (
        <Sidebar
          activeView={explorerView}
          dockerContainers={dockerContainers}
          servers={servers}
          currentServer={currentServer}
          proxy={proxy}
          connectingTo={connectingTo}
          onSelectServer={handleSelectServer}
          onRemoveServer={removeServer}
          onSetProduction={setServerProduction}
          openServerIds={serverTabs.map((t) => t.server.id)}
          selectedGuideId={selectedGuideId}
          onSelectGuideId={handleSelectGuideId}
          onOpenFile={openFile}
          deployProjectPaths={deployProjectPaths}
          deploySelectedProjectPath={activeDeployProjectPath}
          onDeploySelectProject={setDeploySelectedProjectPath}
        />
      );
      case 'projects': return currentServer ? (
        <ProjectsPanel key={currentServer.id} repos={repos} selected={selectedRepoPath} onSelect={setSelectedRepoPath} onRemove={removeRepo} explorer={explorerProps(currentServer)} />
      ) : <EmptyState icon={FolderGit2} title="No server connected" message="Projects you add on a server are listed here." />;
      case 'inspector': return (
        <Inspector
          servers={servers}
          currentServer={currentServer}
          openServerIds={serverTabs.map((t) => t.server.id)}
          proxy={proxy}
          containers={dockerContainers}
          basePath={repoBasePath}
          openFiles={openTabs}
          dirtyPaths={dirtyPaths}
          sudoPaths={tabSudoByPath}
          onUpdateServer={updateServer}
          onSetProduction={setServerProduction}
          onConnect={handleSelectServer}
          onDisconnect={disconnect}
          onRefreshDocker={refreshDocker}
          onRunInTerminal={openTerminalAndRun}
        />
      );
      case 'compose-logs': return currentServer ? (
        <ComposeLogs key={currentServer.id} server={currentServer} proxy={proxy} containers={dockerContainers} loading={dockerLoading} onRefresh={refreshDocker} paths={composePaths} onAddPath={addComposePath} onRemovePath={removeComposePath} />
      ) : <EmptyState icon={ScrollText} title="No server connected" message="Logs of your Docker Compose projects are shown here." />;
      case 'terminal':
        if (projectLock) return <EmptyState icon={Lock} title="No terminal here" message="A project connection does not include a shell." />;
        return (
          <Panel
            currentServer={currentServer}
            proxy={proxy}
            pendingTerminalCommand={pendingTerminalCommand}
            pendingTerminalLabel={pendingTerminalLabel}
            onClearPendingTerminalCommand={() => {
              setPendingTerminalCommand(null);
              setPendingTerminalLabel(null);
            }}
          />
        );
      case 'activity': return <ActivityPanel />;
    }
  };

  // Mounted: every panel in the layout, live panels opened earlier, and (as before) Deploy and Database once connected,
  // because deploy shortcuts and database restores run while their views are out of sight.
  const keptRef = useRef(new Set<string>());
  dock.open.forEach((id) => { if (panelMeta(id)?.keepAlive) keptRef.current.add(id); });
  const mounted = PANELS.filter((p) => dock.open.includes(p.id) || keptRef.current.has(p.id) || (!!currentServer && !projectLock && (p.id === 'view:deploy' || p.id === 'view:database')));

  return (
    <GitBranchProvider server={currentServer} proxy={proxy} active={!!currentServer}>
      <div className="wb-root">
        <TitleBar
          menus={APP_MENUS}
          currentServer={currentServer}
          serverTabs={serverTabs}
          activeTabId={activeTabId}
          onSelectTab={handleSelectTab}
          onCloseTab={handleCloseTab}
          onOpenAddServer={() => setActiveViewAndRoute('servers')}
          servers={servers}
          onSelectServer={handleSelectServer}
          onViewChange={setActiveViewAndRoute}
        />
        <WorkspaceBar />
        <UpdateBanner />
        <HostKeyPrompt />
        <div className="flex flex-1 min-h-0 min-w-0">
          <ActivityBar
            activeView={activeView}
            onViewChange={setActiveViewAndRoute}
            currentServer={currentServer}
            onOpenProject={handleSelectServer}
            onDisconnect={disconnect}
          />
          <main className="relative flex-1 min-w-0 min-h-0">
            <Dock />
          {connectingToServer && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-bg-primary/80 backdrop-blur-sm">
              <div className="rounded-2xl border border-border/40 bg-bg-secondary/70 px-8 py-6 flex flex-col items-center gap-4 shadow-2xl max-w-sm text-center">
                <div className="w-12 h-12 border-2 border-accent border-t-transparent rounded-full animate-spin mb-2" />
                <p className="text-text-primary text-sm font-semibold">Connecting to {connectingToServer.name}{connectingToServer.projectLock ? '' : ' via SSH'}…</p>
                {!connectingToServer.projectLock && (
                  <p className="text-xs text-text-secondary mt-0.5">{connectingToServer.host} ({connectingToServer.username})</p>
                )}
                {proxy?.enabled && connectingToServer.useProxy !== false && (
                  <p className="text-[12px] text-text-muted mt-0.5 bg-bg-tertiary/60 border border-border/40 px-2 py-0.5 rounded-full">Via SOCKS5 proxy</p>
                )}
                <Button variant="outline" className="mt-3"
                  onClick={cancelConnect}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {connectionError && !currentServer && (
            <div role="alert" className="absolute top-4 left-1/2 -translate-x-1/2 z-30 w-[480px] max-w-[calc(100vw-2rem)] rounded-xl border border-error/40 popover-surface shadow-2xl p-4 flex flex-col gap-3">
              <p className="text-error text-sm font-semibold">Couldn't connect</p>
              {explainConnection(connectionError) && <p className="text-xs text-text-primary">{explainConnection(connectionError)}</p>}
              <div className="bg-bg-primary/60 border border-border/40 p-2.5 rounded-lg text-xs font-mono text-text-primary break-words max-h-36 overflow-y-auto leading-relaxed select-text">
                {connectionError}
              </div>
              {proxy?.enabled && /Proxy|proxy|ECONNREFUSED|timed out|Tor/i.test(connectionError) && (
                <p className="text-xs text-text-secondary leading-relaxed bg-error/5 border border-error/10 p-2.5 rounded-lg">
                  Tor proxy is on. Check that it's running (usually on port 9050) and that the server is reachable through it.
                </p>
              )}
              <div className="flex justify-end">
                <Button variant="outline"
                  onClick={() => setConnectionError(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}
          </main>
        </div>
        <StatusBar
          server={currentServer}
          openServers={serverTabs.length}
          connectingTo={connectingToServer?.name ?? null}
          deploys={deployCount}
          dirtyCount={dirtyPaths.length}
          proxyOn={!!proxy.enabled}
          branch={currentServer && <BranchLabel dir={activeTabPath && !activeTabPath.includes('://') ? resolveRemotePath(repoBasePath, activeTabPath.includes('/') ? activeTabPath.slice(0, activeTabPath.lastIndexOf('/')) : '.') : repoBasePath} />}
        />
        {mounted.map((p) => {
          const view = viewOf(p.id);
          return createPortal(<PanelBoundary name={p.title}>{view ? renderView(view) : renderTool(p.id as ToolId)}</PanelBoundary>, hostFor(p.id), p.id);
        })}
        <CustomContextMenu />
        <MenuHost />
        <TitleTooltips />
        <CommandPalette context={dock.active ? { 'view:files': 'File', 'view:docker': 'Docker', 'view:servers': 'Server', terminal: 'Terminal' }[dock.active] ?? null : null} />
        {currentServer && (
          <QuickOpen
            server={currentServer}
            proxy={proxy}
            onOpen={(filePath) => {
              setActiveViewAndRoute('files');
              openFile(filePath);
            }}
          />
        )}
        <ServerAlreadyConnectedToast serverName={alreadyConnectedServerToast} onDismiss={() => setAlreadyConnectedServerToast(null)} />
        <div className="fixed bottom-9 right-4 z-50 flex flex-col gap-2 items-end pointer-events-none">
          <DeployJobsDock />
  <FileToasts />
          <DownloadToasts />
        </div>
      </div>
    </GitBranchProvider>
  );
}
