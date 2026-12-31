import { useState, useEffect, useRef } from 'react';
import { ActivityBar } from './components/ActivityBar';
import { Sidebar } from './components/Sidebar';
import { EditorArea } from './components/EditorArea';
import { NoServerView } from './components/NoServerView';
import { DisconnectedView } from './components/DisconnectedView';
import { Panel } from './components/Panel';
import { RepoSidebar } from './components/RepoSidebar';
import { SettingsView } from './components/SettingsView';
import { UpdateBanner } from './components/UpdateBanner';
import { HostKeyPrompt } from './components/HostKeyPrompt';
import { applyTheme, loadThemeChoice, loadFolderThemes } from './utils/customThemes';
import { STORAGE_KEY_SERVERS, readStoredServers, revealServerPasswords, protectServerPasswords } from './utils/serverStore';
import { TitleBar } from './components/TitleBar';
import { ProjectCommands } from './components/ProjectCommands';
import { GitBranchProvider } from './contexts/GitBranchContext';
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
import type { ServerConnection, ViewId, ProxySettings, DockerContainer, FileTreeClipboard } from './types';
import { escapeShellSingleQuotes } from './utils/shellQuote';
import type { ServerSysInfo } from './components/ServerOverview';
import { parseLsLine } from './utils/parseLs';
import { resolveRemotePath } from './utils/remotePath';
import { loadProjectContext } from './utils/loadProjectContext';
import { confirmDialog, setConfirmServer } from './utils/confirm';
import { useScheduleWatcher } from './utils/useScheduleWatcher';
import { Button } from './components/ui/Button';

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

const VIEW_IDS: ViewId[] = ['servers', 'files', 'docker', 'deploy', 'notes', 'database', 'firewall', 'logs', 'commands', 'api', 'team', 'guide', 'settings'];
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

function isAbsoluteRemotePath(path: string | undefined): boolean {
  const trimmed = (path || '').trim();
  return trimmed.startsWith('/') || trimmed === '~' || trimmed.startsWith('~/');
}

function buildLocalWorkspaceServer(folderPath: string): ServerConnection {
  return {
    id: `local:${folderPath}`,
    name: folderPath.split('/').filter(Boolean).pop() || folderPath,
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

const SIDEBAR_MIN = 180;
const SIDEBAR_MAX = 480;
const SIDEBAR_DEFAULT = 256;
const PANEL_MIN = 120;
const PANEL_MAX = 600;
const PANEL_DEFAULT = 280;
const RIGHT_PANEL_MIN = 180;
const RIGHT_PANEL_MAX = 480;
const RIGHT_PANEL_DEFAULT = 240;

export interface ServerFileState {
  currentPath: string;
  treeListings: Record<string, string>;
  openFolders: Set<string>;
  openTabs: string[];
  activeTabPath: string | null;
  contentByPath: Record<string, string>;
  savedContentByPath: Record<string, string>;
  tabSudoByPath: Record<string, boolean>;
}

export interface RepoSidebarState {
  selectedRepoPath: string | null;
  repoTreeListings: Record<string, string>;
  repoOpenFolders: Record<string, Set<string>>;
  repoCurrentPathByRepo: Record<string, string>;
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

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT);
  const [activeView, setActiveView] = useState<ViewId>(() => viewFromHash());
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
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem('serop-panel-open') === '1');
  useEffect(() => { localStorage.setItem('serop-panel-open', panelOpen ? '1' : '0'); }, [panelOpen]);
  const [panelHeight, setPanelHeight] = useState(PANEL_DEFAULT);
  const [panelTab, setPanelTab] = useState<'logs' | 'terminal'>('logs');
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
    setCurrentServer(localServer);
    setActiveViewAndRoute('files');
  };

  const openTerminalAndRun = (command: string, label?: string) => {
    setPanelOpen(true);
    setPanelTab('terminal');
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
  const [rightPanelWidth, setRightPanelWidth] = useState(RIGHT_PANEL_DEFAULT);
  const [resizeDrag, setResizeDrag] = useState<'sidebar' | 'panel' | 'rightPanel' | null>(null);
  const resizeStartRef = useRef({ x: 0, y: 0, w: 0, h: 0 });

  useEffect(() => {
    if (!resizeDrag) return;
    const onMove = (e: MouseEvent) => {
      const s = resizeStartRef.current;
      if (resizeDrag === 'sidebar') {
        setSidebarWidth(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, s.w + (e.clientX - s.x))));
      } else if (resizeDrag === 'rightPanel') {
        setRightPanelWidth(Math.min(RIGHT_PANEL_MAX, Math.max(RIGHT_PANEL_MIN, s.w - (e.clientX - s.x))));
      } else {
        setPanelHeight(Math.min(PANEL_MAX, Math.max(PANEL_MIN, s.h - (e.clientY - s.y))));
      }
    };
    const onUp = () => setResizeDrag(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizeDrag]);

  // File browser state: tree view (VS Code style)
  const [currentPath, setCurrentPath] = useState('.');
  const [treeListings, setTreeListings] = useState<Record<string, string>>({});
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set(['.']));
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(new Set());
  const [filesError, setFilesError] = useState<string | null>(null);
  const [fileTransferBusy, setFileTransferBusy] = useState(false);
  const [fileTreeClipboard, setFileTreeClipboard] = useState<FileTreeClipboard | null>(null);
  // Tabs: multiple open files; content and saved snapshot per path
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [contentByPath, setContentByPath] = useState<Record<string, string>>({});
  const [savedContentByPath, setSavedContentByPath] = useState<Record<string, string>>({});
  const [tabSudoByPath, setTabSudoByPath] = useState<Record<string, boolean>>({});
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [fileLoadError, setFileLoadError] = useState<string | null>(null);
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
  const [repoOpenFolders, setRepoOpenFolders] = useState<Record<string, Set<string>>>({});
  const [repoCurrentPathByRepo, setRepoCurrentPathByRepo] = useState<Record<string, string>>({});
  const [repoLoadingPaths, setRepoLoadingPaths] = useState<Set<string>>(new Set());
  const repoDirCacheRef = useRef<Record<string, { fileList: string; error: string | null }>>({});

  const dirCacheRef = useRef<Record<string, { fileList: string; error: string | null }>>({});

  useEffect(() => {
    const prevServerId = prevServerIdRef.current;
    const newServerId = currentServer?.id || null;

    if (prevServerId && prevServerId !== newServerId) {
      fileStateByServerRef.current[prevServerId] = {
        currentPath,
        treeListings,
        openFolders,
        openTabs,
        activeTabPath,
        contentByPath,
        savedContentByPath,
        tabSudoByPath,
      };
      repoStateByServerRef.current[prevServerId] = {
        selectedRepoPath,
        repoTreeListings,
        repoOpenFolders,
        repoCurrentPathByRepo,
      };
    }

    prevServerIdRef.current = newServerId;

    if (newServerId) {
      const saved = fileStateByServerRef.current[newServerId];
      if (saved) {
        setCurrentPath(saved.currentPath);
        setTreeListings(saved.treeListings);
        setOpenFolders(saved.openFolders);
        setOpenTabs(saved.openTabs);
        setActiveTabPath(saved.activeTabPath);
        setContentByPath(saved.contentByPath);
        setSavedContentByPath(saved.savedContentByPath);
        setTabSudoByPath(saved.tabSudoByPath);
      } else {
        setCurrentPath('.');
        setTreeListings({});
        setOpenFolders(new Set(['.']));
        setOpenTabs([]);
        setActiveTabPath(null);
        setContentByPath({});
        setSavedContentByPath({});
        setTabSudoByPath({});
      }

      const savedRepo = repoStateByServerRef.current[newServerId];
      if (savedRepo) {
        setSelectedRepoPath(savedRepo.selectedRepoPath);
        setRepoTreeListings(savedRepo.repoTreeListings);
        setRepoOpenFolders(savedRepo.repoOpenFolders);
        setRepoCurrentPathByRepo(savedRepo.repoCurrentPathByRepo);
      } else {
        setSelectedRepoPath(null);
        setRepoTreeListings({});
        setRepoOpenFolders({});
        setRepoCurrentPathByRepo({});
      }

      setLoadingPaths(new Set());
      setLoadingPath(null);
      setFileLoadError(null);
      setDeployContextText('');
      setDeployContextError(null);
      setRepoLoadingPaths(new Set());
    }
  }, [currentServer?.id]);

  useEffect(() => {
    if (currentServer?.id) {
      fileStateByServerRef.current[currentServer.id] = {
        currentPath,
        treeListings,
        openFolders,
        openTabs,
        activeTabPath,
        contentByPath,
        savedContentByPath,
        tabSudoByPath,
      };
    }
  }, [
    currentServer?.id,
    currentPath,
    treeListings,
    openFolders,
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
        repoOpenFolders,
        repoCurrentPathByRepo,
      };
    }
  }, [
    currentServer?.id,
    selectedRepoPath,
    repoTreeListings,
    repoOpenFolders,
    repoCurrentPathByRepo,
  ]);

  useEffect(() => {
    setFileTreeClipboard(null);
  }, [currentServer?.id]);

  useEffect(() => {
    if (selectedRepoPath && currentServer && window.serverOperator) {
      loadRepoDir(selectedRepoPath, '.', false);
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
      setPanelOpen(true);
      setPanelTab('terminal');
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
    const listRes = await window.serverOperator.listDir({
      connection: currentServer,
      dirPath: absolutePath,
      proxy,
    });
    if (listRes.ok && listRes.stdout) {
      const lines = listRes.stdout.trim().split('\n').filter(Boolean);
      const hasCompose = lines.some((line) => {
        const parsed = parseLsLine(line);
        const name = (parsed?.name ?? line.trim()).toLowerCase().replace(/\/$/, '');
        return name === 'docker-compose.yml' || name === 'docker-compose.yaml';
      });
      if (hasCompose) addComposePath(absolutePath);
    }
    return { ok: true };
  };

  const repoListingKey = (repoPath: string, relativePath: string) => `${repoPath}:${relativePath}`;
  const loadRepoDir = (repoPath: string, relativePath: string, forceRefresh = false) => {
    if (!currentServer || !window.serverOperator) return;
    const pathKey = (relativePath || '.').trim() || '.';
    const listKey = repoListingKey(repoPath, pathKey);
    const dirPath = pathKey === '.' ? repoPath : `${repoPath}/${pathKey}`;
    const cacheKey = `${currentServer.id}:repo:${listKey}`;
    const cached = repoDirCacheRef.current[cacheKey];
    if (!forceRefresh && cached) {
      setRepoTreeListings((prev) => ({ ...prev, [listKey]: cached.fileList }));
      return;
    }
    setRepoLoadingPaths((prev) => new Set(prev).add(listKey));
    window.serverOperator
      .listDir({ connection: currentServer, dirPath, proxy })
      .then((res) => {
        const fileList = res.ok ? res.stdout || '' : res.error || '';
        const error = res.ok ? null : (res.error || '');
        repoDirCacheRef.current[cacheKey] = { fileList, error };
        setRepoTreeListings((prev) => ({ ...prev, [listKey]: fileList }));
      })
      .finally(() => {
        setRepoLoadingPaths((prev) => {
          const next = new Set(prev);
          next.delete(listKey);
          return next;
        });
      });
  };

  const refreshAllTreeDirs = () => {
    if (!currentServer || !window.serverOperator) return;
    const dirs = new Set<string>(['.']);
    openFolders.forEach((d) => dirs.add(d));
    dirs.add(currentPath || '.');
    dirs.forEach((d) => loadDir(d, true));
    const repoList = reposByServer[currentServer.id] ?? [];
    repoList.forEach((repo) => {
      loadRepoDir(repo, '.', true);
      const opens = repoOpenFolders[repo];
      if (opens) {
        opens.forEach((rel) => {
          if (rel && rel !== '.') loadRepoDir(repo, rel, true);
        });
      }
    });
  };

  const toggleRepoFolder = (repoPath: string, pathKey: string) => {
    setRepoOpenFolders((prev) => {
      const current = prev[repoPath] ?? new Set(['.']);
      const next = new Set(current);
      if (next.has(pathKey)) next.delete(pathKey);
      else next.add(pathKey);
      return { ...prev, [repoPath]: next };
    });
    setRepoCurrentPathByRepo((prev) => ({ ...prev, [repoPath]: pathKey }));
    const listKey = repoListingKey(repoPath, pathKey);
    if (!repoTreeListings[listKey]) loadRepoDir(repoPath, pathKey, false);
  };

  const repoBuildPath = (repoPath: string, name: string) => {
    const current = (repoCurrentPathByRepo[repoPath] ?? '.').trim() || '.';
    return current === '.' ? `${repoPath}/${name}` : `${repoPath}/${current}/${name}`;
  };

  const appendToRepoDirListing = (repoPath: string, relativePath: string, name: string, isDir: boolean) => {
    if (!currentServer) return;
    const listKey = repoListingKey(repoPath, relativePath);
    const cacheKey = `${currentServer.id}:repo:${listKey}`;
    const cached = repoDirCacheRef.current[cacheKey];
    const currentList = cached?.fileList?.trimEnd() ?? '';
    const perm = isDir ? 'drwxr-xr-x' : '-rw-r--r--';
    const syntheticLine = `${perm} 1 0 0 0 Jan 1 00:00 ${name}`;
    const newFileList = currentList ? currentList + '\n' + syntheticLine : syntheticLine;
    repoDirCacheRef.current[cacheKey] = { fileList: newFileList, error: cached?.error ?? null };
    setRepoTreeListings((prev) => ({ ...prev, [listKey]: newFileList }));
  };

  const removeFromRepoDirListing = (repoPath: string, relativePath: string, deletedPath: string) => {
    if (!currentServer) return;
    const listKey = repoListingKey(repoPath, relativePath);
    const cacheKey = `${currentServer.id}:repo:${listKey}`;
    const cached = repoDirCacheRef.current[cacheKey];
    if (!cached?.fileList) return;
    const nameToRemove = deletedPath.replace(/\/+$/, '').split('/').pop() ?? deletedPath;
    const lines = cached.fileList.trim().split('\n').filter((line) => {
      const parsed = parseLsLine(line);
      return !parsed || parsed.name !== nameToRemove;
    });
    const newFileList = lines.join('\n');
    repoDirCacheRef.current[cacheKey] = { fileList: newFileList, error: cached.error };
    setRepoTreeListings((prev) => ({ ...prev, [listKey]: newFileList }));
  };

  const createFileInRepo = async (repoPath: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const trimmed = name.trim();
    const filePath = repoBuildPath(repoPath, trimmed);
    if (!filePath) return { ok: false, error: 'Invalid name' };
    const res = await window.serverOperator.writeFile({
      connection: currentServer,
      filePath,
      content: '',
      proxy,
    });
    if (res.ok) {
      const parent = repoCurrentPathByRepo[repoPath] ?? '.';
      appendToRepoDirListing(repoPath, parent, trimmed, false);
      setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
      setActiveTabPath(filePath);
      setContentByPath((prev) => ({ ...prev, [filePath]: '' }));
      setSavedContentByPath((prev) => ({ ...prev, [filePath]: '' }));
    }
    return res;
  };

  const createFolderInRepo = async (repoPath: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const trimmed = name.trim();
    const dirPath = repoBuildPath(repoPath, trimmed);
    if (!dirPath) return { ok: false, error: 'Invalid name' };
    const res = await window.serverOperator.mkdir({
      connection: currentServer,
      dirPath,
      proxy,
    });
    if (res.ok) {
      const parent = repoCurrentPathByRepo[repoPath] ?? '.';
      appendToRepoDirListing(repoPath, parent, trimmed, true);
    }
    return res;
  };

  const repoRelativeParent = (repo: string, dirPath: string): string | null => {
    if (!dirPath || dirPath === repo) return '.';
    if (dirPath.startsWith(repo + '/')) return dirPath.slice(repo.length + 1);
    return null;
  };

  const createFileInRepoAt = async (dirPath: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: 'Invalid name' };
    const dir = (dirPath === '.' || dirPath === '' ? '' : dirPath).replace(/\/+$/, '');
    const filePath = dir ? `${dir}/${trimmed}` : trimmed;
    const res = await window.serverOperator.writeFile({ connection: currentServer, filePath, content: '', proxy });
    if (res.ok) {
      const repo = selectedRepoPath;
      if (repo) {
        const relParent = repoRelativeParent(repo, dirPath);
        if (relParent !== null) {
          appendToRepoDirListing(repo, relParent, trimmed, false);
          loadRepoDir(repo, relParent, true);
        }
      }
      setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
      setActiveTabPath(filePath);
      setContentByPath((prev) => ({ ...prev, [filePath]: '' }));
      setSavedContentByPath((prev) => ({ ...prev, [filePath]: '' }));
    }
    return res;
  };

  const createFolderInRepoAt = async (dirPath: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: 'Invalid name' };
    const dir = (dirPath === '.' || dirPath === '' ? '' : dirPath).replace(/\/+$/, '');
    const dirPath2 = dir ? `${dir}/${trimmed}` : trimmed;
    const res = await window.serverOperator.mkdir({ connection: currentServer, dirPath: dirPath2, proxy });
    if (res.ok) {
      const repo = selectedRepoPath;
      if (repo) {
        const relParent = repoRelativeParent(repo, dirPath);
        if (relParent !== null) {
          appendToRepoDirListing(repo, relParent, trimmed, true);
          loadRepoDir(repo, relParent, true);
        }
      }
    }
    return res;
  };

  const deleteEntryInRepo = async (fullPath: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const res = await window.serverOperator.deletePath({
      connection: currentServer,
      filePath: fullPath,
      proxy,
    });
    const ok = res.ok;
    if (ok) {
      if (selectedRepoPath && fullPath.startsWith(selectedRepoPath + '/')) {
        const parentPath = fullPath.split('/').slice(0, -1).join('/');
        const parentRelative = parentPath === selectedRepoPath ? '.' : parentPath.slice(selectedRepoPath.length + 1);
        removeFromRepoDirListing(selectedRepoPath, parentRelative, fullPath);
        if (openTabs.includes(fullPath)) closeTab(fullPath);
      }
      refreshAllTreeDirs();
    }
    return { ok, error: ok ? undefined : (res.error || 'Delete failed') };
  };

  const collapseRepo = (repoPath: string) => {
    setRepoOpenFolders((prev) => ({ ...prev, [repoPath]: new Set(['.']) }));
  };

  const loadDir = (dirPath: string, forceRefresh = false) => {
    if (!currentServer || !window.serverOperator) return;
    const pathKey = (dirPath || '.').trim() || '.';
    const cacheKey = `${currentServer.id}:${pathKey}`;
    const cached = dirCacheRef.current[cacheKey];

    if (!forceRefresh && cached) {
      setTreeListings((prev) => ({ ...prev, [pathKey]: cached.fileList }));
      setFilesError(cached.error);
      return;
    }

    setLoadingPaths((prev) => new Set(prev).add(pathKey));
    setFilesError(null);
    window.serverOperator
      .listDir({ connection: currentServer, dirPath: pathKey, proxy })
      .then((res) => {
        let fileList = '';
        if (res.ok) {
          if (res.items && Array.isArray(res.items)) {
            fileList = res.items.map((item) => `${item.isDir ? 'd' : '-'} ${item.name}`).join('\n');
          } else {
            fileList = res.stdout || '';
          }
        } else {
          fileList = res.error || '';
        }
        const error = res.ok ? null : (res.error || '');
        dirCacheRef.current[cacheKey] = { fileList, error };
        setTreeListings((prev) => ({ ...prev, [pathKey]: fileList }));
        setFilesError(error);
      })
      .finally(() => {
        setLoadingPaths((prev) => {
          const next = new Set(prev);
          next.delete(pathKey);
          return next;
        });
      });
  };

  useEffect(() => {
    if (activeView !== 'files' || !currentServer || !window.serverOperator) return;
    loadDir('.', false);
  }, [activeView, currentServer?.id]);

  const toggleFolder = (path: string) => {
    const pathKey = path === '' ? '.' : path;
    setOpenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(pathKey)) next.delete(pathKey);
      else next.add(pathKey);
      return next;
    });
    setCurrentPath(pathKey);
    if (!treeListings[pathKey]) loadDir(pathKey, false);
  };

  // Breadcrumb clicks in the editor: open that folder (and its parents) in the file tree.
  useEffect(() => {
    const onReveal = (e: Event) => {
      const target = String((e as CustomEvent<{ path: string }>).detail?.path || '').replace(/\/+$/, '');
      if (!target || target.startsWith('/') || target.startsWith('~')) return; // the tree only shows the project folder
      const parts = target === '.' ? [] : target.split('/');
      const ancestors = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
      setOpenFolders((prev) => new Set([...prev, '.', ...ancestors]));
      ancestors.forEach((dir) => { if (!treeListings[dir]) loadDir(dir, false); });
      setCurrentPath(target || '.');
      setSidebarOpen(true);
    };
    window.addEventListener('serop-reveal-folder', onReveal);
    return () => window.removeEventListener('serop-reveal-folder', onReveal);
  });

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

  const openFile = (filePath: string, opts?: { useSudo?: boolean }) => {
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

  const collapseAll = () => {
    setOpenFolders(new Set(['.']));
  };

  const tabContentCacheRef = useRef<Map<string, { content: string; isBinary: boolean; mtime: number }>>(new Map());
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

    if (!currentServer || !window.serverOperator) return;

    const cacheKey = `${currentServer.id}:${loadingPath}:${!!tabSudoByPath[loadingPath]}`;
    const cached = tabContentCacheRef.current.get(cacheKey);

    if (cached) {
      markBinary(loadingPath, cached.isBinary);
      setContentByPath((prev) => ({ ...prev, [loadingPath]: cached.content }));
      setSavedContentByPath((prev) => ({ ...prev, [loadingPath]: cached.content }));
      setFileLoadError(null);
      setLoadingPath(null);

      // Background mtime check for stale content update
      window.serverOperator
        .statFile({ connection: currentServer, filePath: loadingPath, proxy })
        .then((statRes) => {
          if (statRes.ok && statRes.mtime && statRes.mtime !== cached.mtime) {
            window.serverOperator
              .readFile({ connection: currentServer, filePath: loadingPath, proxy, useSudo: !!tabSudoByPath[loadingPath] })
              .then((readRes) => {
                if (readRes.ok) {
                  const updatedContent = readRes.content ?? '';
                  const updatedMtime = readRes.mtime || statRes.mtime || Date.now();
                  tabContentCacheRef.current.set(cacheKey, { content: updatedContent, isBinary: !!readRes.isBinary, mtime: updatedMtime });
                  markBinary(loadingPath, !!readRes.isBinary);
                  setContentByPath((prev) => ({ ...prev, [loadingPath]: updatedContent }));
                  setSavedContentByPath((prev) => ({ ...prev, [loadingPath]: updatedContent }));
                }
              });
          }
        })
        .catch(() => {});
      return;
    }

    setFileLoadError(null);
    window.serverOperator
      .readFile({ connection: currentServer, filePath: loadingPath, proxy, useSudo: !!tabSudoByPath[loadingPath] })
      .then((res) => {
        const content = res.content ?? '';
        if (res.ok) {
          tabContentCacheRef.current.set(cacheKey, {
            content,
            isBinary: !!res.isBinary,
            mtime: res.mtime || Date.now(),
          });
          markBinary(loadingPath, !!res.isBinary);
          setContentByPath((prev) => ({ ...prev, [loadingPath]: content }));
          setSavedContentByPath((prev) => ({ ...prev, [loadingPath]: content }));
          setFileLoadError(null);
        } else {
          setContentByPath((prev) => ({ ...prev, [loadingPath]: '' }));
          setFileLoadError(res.error || 'Failed to load file');
        }
      })
      .catch((err) => {
        const msg = err && typeof err === 'object' && 'message' in err ? String((err as Error).message) : String(err ?? 'Failed to load file');
        setContentByPath((prev) => ({ ...prev, [loadingPath]: '' }));
        setFileLoadError(msg);
      })
      .finally(() => {
        setLoadingPath(null);
      });
  }, [loadingPath, currentServer?.id, tabSudoByPath]);

  const handleSaveFile = (filePath: string, content: string, opts?: { useSudo?: boolean }) => {
    if (filePath === 'notes://general') {
      localStorage.setItem('server-operator:general-notes', content);
      setSavedContentByPath((prev) => ({ ...prev, [filePath]: content }));
      window.dispatchEvent(new CustomEvent('notes-updated', { detail: { type: 'general', content } }));
      return Promise.resolve({ ok: true });
    }
    if (filePath === 'notes://server') {
      const serverId = currentServer?.id;
      if (!serverId) return Promise.resolve({ ok: false, error: 'No server connected' });
      localStorage.setItem(`server-operator:server-notes:${serverId}`, content);
      setSavedContentByPath((prev) => ({ ...prev, [filePath]: content }));
      window.dispatchEvent(new CustomEvent('notes-updated', { detail: { type: 'server', content } }));
      return Promise.resolve({ ok: true });
    }

    if (!currentServer || !window.serverOperator) return Promise.resolve({ ok: false, error: 'Not connected' });
    const useSudo = opts?.useSudo ?? !!tabSudoByPath[filePath];
    return window.serverOperator
      .writeFile({ connection: currentServer, filePath, content, proxy, useSudo })
      .then((res) => {
        if (res.ok) {
          setSavedContentByPath((prev) => ({ ...prev, [filePath]: content }));
        }
        return res;
      });
  };

  const buildPath = (name: string) => {
    const base = currentPath === '.' || currentPath === '' ? '' : currentPath;
    return base ? `${base}/${name}` : name;
  };

  /** Append a new file/folder to the current dir cache and tree (no SFTP refetch). */
  const appendToCurrentDirListing = (name: string, isDir: boolean) => {
    if (!currentServer) return;
    const pathKey = (currentPath || basePath || '.').trim() || '.';
    const cacheKey = `${currentServer.id}:${pathKey}`;
    const cached = dirCacheRef.current[cacheKey];
    const currentList = cached?.fileList?.trimEnd() ?? '';
    const perm = isDir ? 'drwxr-xr-x' : '-rw-r--r--';
    const syntheticLine = `${perm} 1 0 0 0 Jan 1 00:00 ${name}`;
    const newFileList = currentList ? currentList + '\n' + syntheticLine : syntheticLine;
    dirCacheRef.current[cacheKey] = {
      fileList: newFileList,
      error: cached?.error ?? null,
    };
    setTreeListings((prev) => ({ ...prev, [pathKey]: newFileList }));
  };

  /** Remove a file/folder from the current dir cache so the tree updates instantly after delete. */
  const removeFromCurrentDirListing = (deletedPath: string) => {
    if (!currentServer) return;
    const pathKey = (currentPath || basePath || '.').trim() || '.';
    const cacheKey = `${currentServer.id}:${pathKey}`;
    const cached = dirCacheRef.current[cacheKey];
    if (!cached?.fileList) return;
    const nameToRemove = deletedPath.replace(/\/+$/, '').split('/').pop() ?? deletedPath;
    const lines = cached.fileList.trim().split('\n').filter((line) => {
      const parsed = parseLsLine(line);
      return !parsed || parsed.name !== nameToRemove;
    });
    const newFileList = lines.join('\n');
    dirCacheRef.current[cacheKey] = { fileList: newFileList, error: cached.error };
    setTreeListings((prev) => ({ ...prev, [pathKey]: newFileList }));
  };

  const createFileAtPath = async (filePath: string, opts?: { useSudo?: boolean }): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const normalized = (filePath || '').trim().replace(/^\.\/+/, '');
    if (!normalized) return { ok: false, error: 'Invalid path' };
    const useSudo = !!opts?.useSudo;
    const tabPath = normalized;
    const res = await window.serverOperator.writeFile({
      connection: currentServer,
      filePath: normalized,
      content: '',
      proxy,
      useSudo,
    });
    if (res.ok) {
      const currentDir = (currentPath === '.' || currentPath === '' ? '' : currentPath).replace(/\/+$/, '');
      const inCurrentDir = !tabPath.includes('/') || tabPath.slice(0, tabPath.lastIndexOf('/')) === currentDir;
      if (inCurrentDir) {
        appendToCurrentDirListing(tabPath.split('/').pop() || tabPath, false);
      }
      setOpenTabs((prev) => (prev.includes(tabPath) ? prev : [...prev, tabPath]));
      setActiveTabPath(tabPath);
      setTabSudoByPath((prev) => ({ ...prev, [tabPath]: useSudo }));
      setContentByPath((prev) => ({ ...prev, [tabPath]: '' }));
      setSavedContentByPath((prev) => ({ ...prev, [tabPath]: '' }));
    }
    return res;
  };

  const createFile = async (name: string): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = name.trim();
    const filePath = buildPath(trimmed);
    if (!filePath) return { ok: false, error: 'Invalid name' };
    return createFileAtPath(filePath, { useSudo: false });
  };

  const createFolder = async (name: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const trimmed = name.trim();
    const dirPath = buildPath(trimmed);
    if (!dirPath) return { ok: false, error: 'Invalid name' };
    const res = await window.serverOperator.mkdir({
      connection: currentServer,
      dirPath,
      proxy,
    });
    if (res.ok) appendToCurrentDirListing(trimmed, true);
    return res;
  };

  const createFileInFolder = async (dirPath: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: 'Invalid name' };
    const dir = (dirPath === '.' || dirPath === '' ? '' : dirPath).replace(/\/+$/, '');
    const filePath = dir ? `${dir}/${trimmed}` : trimmed;
    const res = await createFileAtPath(filePath, { useSudo: false });
    if (res.ok && dir) loadDir(dir, true);
    return res;
  };

  const createFolderInFolder = async (dirPath: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: 'Invalid name' };
    const dir = (dirPath === '.' || dirPath === '' ? '' : dirPath).replace(/\/+$/, '');
    const dirPath2 = dir ? `${dir}/${trimmed}` : trimmed;
    const res = await window.serverOperator.mkdir({ connection: currentServer, dirPath: dirPath2, proxy });
    if (res.ok) loadDir(dir || '.', true);
    return res;
  };

  const handleUploadLocalFile = async () => {
    if (!currentServer) return;
    const api = window.serverOperator;
    if (!api?.uploadLocalFile) {
      setFilesError('Upload needs the desktop app (Electron with preload).');
      return;
    }
    setFilesError(null);
    setFileTransferBusy(true);
    try {
      const res = await api.uploadLocalFile({
        connection: currentServer,
        proxy,
        remoteDir: currentPath || '.',
      });
      if (res.canceled) return;
      if (!res.ok) {
        setFilesError(res.error || 'Upload failed');
        return;
      }
      loadDir(currentPath || '.', true);
    } finally {
      setFileTransferBusy(false);
    }
  };

  // Files dragged in from Finder / Explorer onto the file tree.
  const handleUploadDroppedFiles = async (targetDir: string, files: File[]) => {
    if (!currentServer) return;
    const api = window.serverOperator;
    if (!api?.uploadLocalPaths || !api.getPathForFile) {
      setFilesError('Drag and drop upload needs the desktop app.');
      return;
    }
    const localPaths = files.map((f) => api.getPathForFile!(f)).filter(Boolean);
    if (!localPaths.length) return;
    const where = targetDir === '.' ? 'the project folder' : targetDir;
    // Uploading replaces files with the same name. On production that is confirmed (the dialog asks for the name).
    if (currentServer.production) {
      const names = files.slice(0, 5).map((f) => f.name).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '');
      const ok = await confirmDialog(`Upload ${files.length} file${files.length > 1 ? 's' : ''} to ${where} on ${currentServer.name}?\n\n${names}\n\nFiles with the same name are replaced.`, { title: 'Upload files', confirmLabel: 'Upload' });
      if (!ok) return;
    }
    setFilesError(null);
    setFileTransferBusy(true);
    try {
      const res = await api.uploadLocalPaths({ connection: currentServer, proxy, remoteDir: targetDir, localPaths });
      const notes: string[] = [];
      if (res.skipped.length) notes.push(`Skipped ${res.skipped.length} folder${res.skipped.length > 1 ? 's' : ''} (${res.skipped.join(', ')}): only files can be dropped for now.`);
      if (res.failed.length) notes.push(`Could not upload ${res.failed.map((f) => `${f.name} (${f.error})`).join(', ')}.`);
      if (notes.length) setFilesError(notes.join(' '));
      loadDir(targetDir, true);
    } finally {
      setFileTransferBusy(false);
    }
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

  const deleteEntry = async (path: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const res = await window.serverOperator.deletePath({
      connection: currentServer,
      filePath: path,
      proxy,
    });
    const ok = res.ok;
    if (ok) {
      removeFromCurrentDirListing(path);
      if (openTabs.includes(path)) closeTab(path);
      refreshAllTreeDirs();
    }
    return {
      ok,
      error: ok ? undefined : (res.error || 'Delete failed'),
    };
  };

  const runProjectShell = (command: string) => {
    if (!currentServer || !window.serverOperator) {
      return Promise.resolve({
        ok: false as const,
        code: 1,
        stdout: '',
        stderr: 'Not connected',
        error: 'Not connected',
      });
    }
    return window.serverOperator.runCommand({
      connection: currentServer,
      command,
      cwd: currentServer.cwd,
      proxy,
    });
  };

  const renamePathOnServer = async (oldPath: string, newName: string): Promise<{ ok: boolean; error?: string }> => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed.includes('/') || trimmed === '..') {
      return { ok: false, error: 'Invalid name' };
    }
    const slash = oldPath.lastIndexOf('/');
    const parent = slash >= 0 ? oldPath.slice(0, slash) : '';
    const newPath = parent ? `${parent}/${trimmed}` : trimmed;
    if (newPath === oldPath) return { ok: true };

    const newEsc = escapeShellSingleQuotes(newPath);
    const check = await runProjectShell(`if test -e '${newEsc}'; then echo exists; fi`);
    if (check.stdout?.includes('exists')) {
      return { ok: false, error: 'A file or folder with that name already exists' };
    }
    const oldEsc = escapeShellSingleQuotes(oldPath);
    const res = await runProjectShell(`mv '${oldEsc}' '${newEsc}'`);
    if (!res.ok || res.code !== 0) {
      return { ok: false, error: res.stderr || res.stdout || 'Rename failed' };
    }

    setOpenTabs((tabs) => tabs.map((p) => (p === oldPath ? newPath : p)));
    setContentByPath((prev) => {
      if (!(oldPath in prev)) return prev;
      const next = { ...prev };
      next[newPath] = next[oldPath];
      delete next[oldPath];
      return next;
    });
    setSavedContentByPath((prev) => {
      if (!(oldPath in prev)) return prev;
      const next = { ...prev };
      next[newPath] = next[oldPath];
      delete next[oldPath];
      return next;
    });
    setTabSudoByPath((prev) => {
      if (!(oldPath in prev)) return prev;
      const next = { ...prev };
      next[newPath] = next[oldPath];
      delete next[oldPath];
      return next;
    });
    setActiveTabPath((cur) => (cur === oldPath ? newPath : cur));
    refreshAllTreeDirs();
    return { ok: true };
  };

  const promptRenamePath = async (oldPath: string): Promise<{ ok: boolean; error?: string }> => {
    const base = oldPath.split('/').pop() || oldPath;
    const next = window.prompt('New name:', base);
    if (next == null) return { ok: true };
    const t = next.trim();
    if (!t) return { ok: false, error: 'Empty name' };
    if (t === base) return { ok: true };
    return renamePathOnServer(oldPath, t);
  };

  const duplicatePathOnServer = async (path: string, isDir: boolean): Promise<{ ok: boolean; error?: string }> => {
    const name = path.split('/').pop() || path;
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    let dupName: string;
    if (!isDir && name.includes('.') && name.lastIndexOf('.') > 0) {
      const d = name.lastIndexOf('.');
      dupName = `${name.slice(0, d)} (copy)${name.slice(d)}`;
    } else {
      dupName = `${name} (copy)`;
    }
    const newPath = parent ? `${parent}/${dupName}` : dupName;
    const newEsc = escapeShellSingleQuotes(newPath);
    const check = await runProjectShell(`if test -e '${newEsc}'; then echo exists; fi`);
    if (check.stdout?.includes('exists')) {
      return { ok: false, error: `"${dupName}" already exists. Rename or remove it first.` };
    }
    const pathEsc = escapeShellSingleQuotes(path);
    const res = await runProjectShell(`cp -a '${pathEsc}' '${newEsc}'`);
    if (!res.ok || res.code !== 0) {
      return { ok: false, error: res.stderr || res.stdout || 'Duplicate failed' };
    }
    refreshAllTreeDirs();
    return { ok: true };
  };

  const pasteIntoRemoteFolder = async (targetDir: string): Promise<{ ok: boolean; error?: string }> => {
    if (!currentServer || !window.serverOperator) return { ok: false, error: 'Not connected' };
    const clip = fileTreeClipboard;
    if (!clip || clip.serverId !== currentServer.id) {
      return { ok: false, error: 'Nothing to paste' };
    }
    const dir = (targetDir || '.').trim().replace(/\/+$/, '') || '.';
    const paths = [...clip.paths];

    for (const src of paths) {
      const parts = src.split('/').filter(Boolean);
      const base = parts.pop();
      if (!base) continue;
      const destRel = dir === '.' ? base : `${dir}/${base}`;

      if (clip.action === 'cut') {
        if (destRel === src) continue;
        if (dir === src || dir.startsWith(src + '/')) {
          return { ok: false, error: 'Cannot move a folder into itself or its subfolder' };
        }
      }

      const destEsc = escapeShellSingleQuotes(destRel);
      const chk = await runProjectShell(`if test -e '${destEsc}'; then echo exists; fi`);
      const exists = Boolean(chk.stdout?.includes('exists'));
      if (exists) {
        const okReplace = await confirmDialog(`Replace existing "${destRel}"?`, { confirmLabel: 'Replace' });
        if (!okReplace) return { ok: false, error: 'Cancelled' };
        const rm = await runProjectShell(`rm -rf '${destEsc}'`);
        if (!rm.ok || rm.code !== 0) {
          return { ok: false, error: rm.stderr || rm.stdout || 'Could not remove existing item' };
        }
      }

      const srcEsc = escapeShellSingleQuotes(src);
      const dirEsc = escapeShellSingleQuotes(dir === '.' ? '.' : dir);
      const cmd = clip.action === 'copy' ? `cp -a '${srcEsc}' '${dirEsc}/'` : `mv '${srcEsc}' '${dirEsc}/'`;
      const res = await runProjectShell(cmd);
      if (!res.ok || res.code !== 0) {
        return { ok: false, error: res.stderr || res.stdout || 'Paste failed' };
      }

      if (clip.action === 'cut') {
        setOpenTabs((tabs) => tabs.map((p) => (p === src ? destRel : p)));
        setContentByPath((prev) => {
          if (!(src in prev)) return prev;
          const next = { ...prev };
          next[destRel] = next[src];
          delete next[src];
          return next;
        });
        setSavedContentByPath((prev) => {
          if (!(src in prev)) return prev;
          const next = { ...prev };
          next[destRel] = next[src];
          delete next[src];
          return next;
        });
        setTabSudoByPath((prev) => {
          if (!(src in prev)) return prev;
          const next = { ...prev };
          next[destRel] = next[src];
          delete next[src];
          return next;
        });
        setActiveTabPath((cur) => (cur === src ? destRel : cur));
      }
    }

    if (clip.action === 'cut') setFileTreeClipboard(null);
    refreshAllTreeDirs();
    return { ok: true };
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

  useEffect(() => {
    const onHashChange = () => setActiveView(viewFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Views a project connection may open. Everything else falls back to Docker.
  const PROJECT_LOCK_VIEWS: ViewId[] = ['docker', 'files', 'commands', 'servers', 'team', 'settings'];
  // Docker lists its containers in the main area; only a locked project still needs the sidebar for its details.
  const sidebarAvailable = !['settings', 'api', 'logs', 'commands', 'team'].includes(activeView) && !(activeView === 'docker' && currentServer && !projectLock);
  const sidebarVisible = sidebarOpen && sidebarAvailable;
  // Logs and terminals have no use on these screens. The panel stays mounted, so running shells survive.
  const panelAvailable = !['settings', 'team', 'api', 'servers'].includes(activeView);
  const setActiveViewAndRoute = (view: ViewId) => {
    if (projectLock && !PROJECT_LOCK_VIEWS.includes(view)) view = 'docker';
    setActiveView(view);
    window.location.hash = hashFromView(view);
  };
  useEffect(() => {
    if (!projectLock) return;
    if (!PROJECT_LOCK_VIEWS.includes(activeView)) setActiveViewAndRoute('docker');
    if (panelTab === 'terminal') setPanelTab('logs');
  }, [projectLock, activeView, panelTab]);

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
      setActiveViewAndRoute('files');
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
          setActiveViewAndRoute('files');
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

  interface ToastItem {
    id: string;
    title: string;
    message?: string;
    type?: 'info' | 'success' | 'error' | 'warning';
    actionLabel?: string;
    onAction?: () => void;
    timeout?: number;
  }
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);

  const addToast = (toast: Omit<ToastItem, 'id'>) => {
    const id = `toast-${++toastIdRef.current}`;
    const t: ToastItem = { timeout: 6000, type: 'info', ...toast, id };
    setToasts((prev) => [...prev, t]);
    if (t.timeout && t.timeout > 0) {
      setTimeout(() => {
        setToasts((prev) => prev.filter((x) => x.id !== id));
      }, t.timeout);
    };
  };
  const dismissToast = (id: string) => setToasts((prev) => prev.filter((x) => x.id !== id));

  // Deploy job progress (started, live output, finished) is shown by <DeployJobsDock />.

  return (
    <GitBranchProvider server={currentServer} proxy={proxy} active={activeView === 'deploy' || activeView === 'files' || activeView === 'commands'}>
    <div className={`flex flex-col h-full bg-bg-primary text-text-primary ${resizeDrag ? 'select-none' : ''}`}>
      <TitleBar
        currentServer={currentServer}
        serverTabs={serverTabs}
        activeTabId={activeTabId}
        onSelectTab={handleSelectTab}
        onCloseTab={handleCloseTab}
        onOpenAddServer={() => setActiveViewAndRoute('servers')}
        servers={servers}
        onSelectServer={selectOrAddServerTab}
        sidebarOpen={sidebarOpen}
        onSidebarToggle={() => setSidebarOpen((o) => !o)}
        onViewChange={setActiveViewAndRoute}
      />
      <div className="flex flex-1 min-h-0 min-w-0">
        <UpdateBanner />
        <HostKeyPrompt />
        <ActivityBar
          activeView={activeView}
          onViewChange={setActiveViewAndRoute}
          sidebarOpen={sidebarOpen}
          onSidebarToggle={() => setSidebarOpen((o) => !o)}
          sidebarAvailable={sidebarAvailable}
          panelAvailable={panelAvailable && !!currentServer}
          panelOpen={panelOpen}
          onPanelToggle={() => setPanelOpen((o) => !o)}
          currentServer={currentServer}
          onOpenProject={handleSelectServer}
          onDisconnect={() => {
            setCurrentServer(null);
            setActiveViewAndRoute('servers');
          }}
        />
      <div
        style={{
          width: sidebarVisible ? `${sidebarWidth}px` : '0px',
          transition: resizeDrag === 'sidebar' ? 'none' : 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        }}
        className="flex flex-col shrink-0 bg-bg-secondary overflow-hidden"
      >
        <Sidebar
          onDownloadRemoteFile={handleDownloadRemoteFile}
          activeView={activeView}
          dockerContainers={dockerContainers}
          servers={servers}
          currentServer={currentServer}
          proxy={proxy}
          connectingTo={connectingTo}
          connectionError={connectionError}
          onSelectServer={handleSelectServer}
          onRemoveServer={removeServer}
          onSetProduction={setServerProduction}
          openServerIds={serverTabs.map((t) => t.server.id)}
          onDismissError={() => setConnectionError(null)}
          selectedGuideId={selectedGuideId}
          onSelectGuideId={handleSelectGuideId}
          treeListings={treeListings}
          openFolders={openFolders}
          loadingPaths={loadingPaths}
          filesError={filesError}
          currentPath={currentPath}
          basePath={basePath}
          onToggleFolder={toggleFolder}
          onOpenFile={openFile}
          activeFilePath={activeTabPath}
          onLoadDir={loadDir}
          onCreateFile={createFile}
          onCreateFolder={createFolder}
          onCreateFileAt={createFileInFolder}
          onCreateFolderAt={createFolderInFolder}
          onDeleteEntry={deleteEntry}
          onCollapseAll={collapseAll}
          onMakeGitRepo={onMakeGitRepo}
          onAddAsProject={onAddAsProject}
          onAddToLogs={onAddToLogs}
          onUploadLocalFile={handleUploadLocalFile}
          onUploadDroppedFiles={handleUploadDroppedFiles}
          uploadBusy={fileTransferBusy}
          fileTreeClipboard={fileTreeClipboard}
          onFileTreeCopyPaths={(paths) => {
            if (currentServer) setFileTreeClipboard({ serverId: currentServer.id, action: 'copy', paths });
          }}
          onFileTreeCutPaths={(paths) => {
            if (currentServer) setFileTreeClipboard({ serverId: currentServer.id, action: 'cut', paths });
          }}
          onFileTreePasteInto={pasteIntoRemoteFolder}
          onFileTreeRenamePath={promptRenamePath}
          onFileTreeDuplicatePath={duplicatePathOnServer}
          onFileTreeActionMessage={setFilesError}
          deployProjectPaths={deployProjectPaths}
          deploySelectedProjectPath={activeDeployProjectPath}
          onDeploySelectProject={setDeploySelectedProjectPath}
          deployContextText={deployContextText}
          onDeployContextTextChange={setDeployContextText}
          deployContextLoading={deployContextLoading}
          deployContextError={deployContextError}
        />
      </div>
      <div
        role="separator"
        style={{
          opacity: sidebarVisible ? 1 : 0,
          pointerEvents: sidebarVisible ? 'auto' : 'none',
          width: sidebarVisible ? '3px' : '0px',
          transition: resizeDrag === 'sidebar' ? 'none' : 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        }}
        className="shrink-0 cursor-col-resize bg-transparent hover:bg-accent/40 active:bg-accent transition-colors duration-150"
        onMouseDown={(e) => {
          resizeStartRef.current = { x: e.clientX, y: 0, w: sidebarWidth, h: 0 };
          setResizeDrag('sidebar');
        }}
      />
      <div className="flex flex-1 flex-col min-w-0 min-h-0 relative">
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
        <div className="flex-1 flex min-h-0 min-w-0">
          <div className="flex-1 flex flex-col min-h-0 min-w-0">
            {/* Keep EditorArea mounted (hidden) on other views so deploy shells aren't closed on tab switch */}
            {(activeView === 'guide' || currentServer || (activeView === 'files' && openTabs.includes('notes://general'))) && (
              <div className={['team','settings','logs','api','servers'].includes(activeView) || (activeView === 'commands' && currentServer) ? 'hidden' : 'flex-1 flex flex-col min-h-0 min-w-0'}>
              <EditorArea
                currentServer={currentServer}
                servers={servers}
                openServers={serverTabs.map((t) => t.server)}
                onSelectServer={setCurrentServer}
                activeView={activeView}
                proxy={proxy}
                selectedGuideId={selectedGuideId}
                onPanelTab={setPanelTab}
                onPanelOpen={() => setPanelOpen(true)}
                onOpenTerminalAndRun={openTerminalAndRun}
                serverSysInfo={serverSysInfo}
                serverStatusLoading={serverStatusLoading}
                onRefreshServerStatus={refreshServerStatus}
                onViewChange={setActiveViewAndRoute}
                openTabs={openTabs}
                activeTabPath={activeTabPath}
                contentByPath={contentByPath}
                binaryByPath={binaryByPath}
                savedContentByPath={savedContentByPath}
                onContentChange={(path: string, content: string) =>
                  setContentByPath((prev) => ({ ...prev, [path]: content }))
                }
                loadingPath={loadingPath}
                fileLoadError={fileLoadError}
                currentPath={currentPath}
                basePath={basePath}
                onSaveFile={handleSaveFile}
                onOpenFileByPath={openFile}
                onCreateFileByPath={createFileAtPath}
                activeTabUsesSudo={activeTabPath ? !!tabSudoByPath[activeTabPath] : false}
                onDownloadRemoteFile={handleDownloadRemoteFile}
                onCloseTab={closeTab}
                onSelectTab={(path: string) => {
                  setActiveTabPath(path);
                  setFileLoadError(null);
                }}
                composePaths={composePaths}
                dockerContainers={dockerContainers}
                dockerLoading={dockerLoading}
                dockerError={dockerError}
                setDockerError={setDockerError}
                dockerServicesByPath={dockerServicesByPath}
                dockerServicesLoading={dockerServicesLoading}
                onRefreshDocker={refreshDocker}
                projectRepos={repos}
                projectTreeListings={repoTreeListings}
                deploySelectedProjectPath={activeDeployProjectPath}
                deployContextText={deployContextText}
                deployContextLoading={deployContextLoading}
                bottomPanelOpen={panelOpen}
                bottomPanelTab={panelTab}
                connectedSqlitePath={connectedSqlitePath}
                onSqliteDisconnect={() => setConnectedSqlitePath(null)}
              />
              </div>
            )}
            {(runningDeploys > 0 || terminalBusy) && activeView !== 'deploy' && (
              <button
                type="button"
                onClick={() => setActiveViewAndRoute('deploy')}
                className="fixed bottom-4 right-4 z-50 flex items-center gap-2 px-3 py-1.5 rounded-full bg-bg-secondary border border-accent/30 shadow-lg text-xs text-text-primary cursor-pointer hover:bg-accent/10"
              >
                <span className="w-2 h-2 rounded-full bg-accent animate-pulse" />
                Deploying{runningDeploys + (terminalBusy ? 1 : 0) > 1 ? ` (${runningDeploys + (terminalBusy ? 1 : 0)})` : ''} · View
              </button>
            )}
            {activeView === 'team' ? (
              <CloudTeamView onConnectServer={handleSelectServer} />
            ) : activeView === 'settings' ? (
              <SettingsView />
            ) : activeView === 'commands' && currentServer ? (
              <ProjectCommands currentServer={currentServer} proxy={proxy} />
            ) : activeView === 'logs' ? (
              <LogsView currentServer={currentServer} proxy={proxy} />
            ) : activeView === 'api' ? (
              <ApiView currentServer={currentServer} proxy={proxy} />
            ) : activeView === 'servers' ? (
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
            ) : !(activeView === 'guide' || currentServer || (activeView === 'files' && openTabs.includes('notes://general'))) ? (
              <DisconnectedView
                view={activeView as 'files' | 'docker' | 'database' | 'firewall' | 'deploy' | 'notes'}
                servers={servers}
                connectingTo={connectingTo}
                onSelectServer={handleSelectServer}
                onManageServers={() => setActiveViewAndRoute('servers')}
              />
            ) : null}
          </div>
          {currentServer && activeView === 'files' && (
            <>
              <div
                role="separator"
                className="w-[3px] shrink-0 cursor-col-resize bg-transparent hover:bg-accent/40 active:bg-accent transition-colors duration-150"
                onMouseDown={(e) => {
                  resizeStartRef.current = { x: e.clientX, y: 0, w: rightPanelWidth, h: 0 };
                  setResizeDrag('rightPanel');
                }}
              />
              <div style={{ width: rightPanelWidth }} className="shrink-0 flex flex-col min-h-0 border-l border-border">
                <RepoSidebar
                  repos={repos}
                  selectedRepoPath={selectedRepoPath}
                  currentServer={currentServer}
                  onSelectRepo={setSelectedRepoPath}
                  onRemoveRepo={removeRepo}
                  repoTreeListings={repoTreeListings}
                  repoOpenFolders={repoOpenFolders}
                  repoLoadingPaths={repoLoadingPaths}
                  repoCurrentPath={selectedRepoPath ? (repoCurrentPathByRepo[selectedRepoPath] ?? '.') : '.'}
                  repoBrowseDirForPaste={
                    selectedRepoPath
                      ? (() => {
                           const rel = repoCurrentPathByRepo[selectedRepoPath] ?? '.';
                           return rel === '.' ? selectedRepoPath : `${selectedRepoPath}/${rel}`;
                        })()
                      : '.'
                  }
                  onToggleRepoFolder={toggleRepoFolder}
                  loadRepoDir={loadRepoDir}
                  onOpenFile={openFile}
                  onCreateFile={createFileInRepo}
                  onCreateFolder={createFolderInRepo}
                  onCreateFileAt={createFileInRepoAt}
                  onCreateFolderAt={createFolderInRepoAt}
                  onDeleteEntry={deleteEntryInRepo}
                  onCollapseRepo={collapseRepo}
                  basePath={basePath}
                  fileTreeClipboard={fileTreeClipboard}
                  onFileTreeCopyPaths={(paths) => {
                    if (currentServer) setFileTreeClipboard({ serverId: currentServer.id, action: 'copy', paths });
                  }}
                  onFileTreeCutPaths={(paths) => {
                    if (currentServer) setFileTreeClipboard({ serverId: currentServer.id, action: 'cut', paths });
                  }}
                  onFileTreePasteInto={pasteIntoRemoteFolder}
                  onFileTreeRenamePath={promptRenamePath}
                  onFileTreeDuplicatePath={duplicatePathOnServer}
                  onFileTreeActionMessage={setFilesError}
                />
              </div>
            </>
          )}
        </div>
        {currentServer && (
          <>
            {panelOpen && panelAvailable && (
              <div
                role="separator"
                className="h-[3px] shrink-0 cursor-row-resize bg-transparent hover:bg-accent/40 active:bg-accent transition-colors duration-150"
                onMouseDown={(e) => {
                  resizeStartRef.current = { x: 0, y: e.clientY, w: 0, h: panelHeight };
                  setResizeDrag('panel');
                }}
              />
            )}
            <div
              style={{
                // Closed: just the tab bar, so it is easy to find again
                height: !panelAvailable ? '0px' : panelOpen ? `${panelHeight}px` : '41px',
                transition: resizeDrag === 'panel' ? 'none' : 'height 0.15s cubic-bezier(0.4, 0, 0.2, 1)',
              }}
              className={`shrink-0 flex flex-col min-h-0 overflow-hidden ${panelAvailable ? '' : 'invisible'}`}
            >
              <Panel
                currentServer={currentServer}
                proxy={proxy}
                panelTab={panelTab}
                open={panelOpen}
                onToggleOpen={() => setPanelOpen((o) => !o)}
                onTabChange={(tab) => { setPanelTab(tab); setPanelOpen(true); }}
                composePaths={composePaths}
                onAddComposePath={addComposePath}
                onRemoveComposePath={removeComposePath}
                pendingTerminalCommand={pendingTerminalCommand}
                pendingTerminalLabel={pendingTerminalLabel}
                onClearPendingTerminalCommand={() => {
                  setPendingTerminalCommand(null);
                  setPendingTerminalLabel(null);
                }}
              />
            </div>
          </>
        )}
      </div>
    </div>
    <CustomContextMenu />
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
    <ServerAlreadyConnectedToast
      serverName={alreadyConnectedServerToast}
      onDismiss={() => setAlreadyConnectedServerToast(null)}
    />
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 items-end pointer-events-none">
      <DeployJobsDock />
      <DownloadToasts />
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto max-w-sm rounded-xl border shadow-lg backdrop-blur bg-bg-secondary/90 border-border/40 px-4 py-3 text-xs text-text-primary flex items-start gap-3`}
        >
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-text-primary truncate">{toast.title}</div>
            {toast.message && <div className="text-text-secondary mt-0.5 break-words">{toast.message}</div>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {toast.onAction && toast.actionLabel && (
              <Button variant="soft"
                onClick={() => { toast.onAction?.(); dismissToast(toast.id); }}
              >
                {toast.actionLabel}
              </Button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="text-text-muted hover:text-text-primary cursor-pointer"
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        </div>
      ))}
    </div>
  </div>
  </GitBranchProvider>
  );
}
