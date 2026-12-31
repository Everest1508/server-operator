import { Fragment, useState, useRef, useEffect } from 'react';
import { Rocket, TerminalSquare, Loader2, Key, FileCode, FolderTree, Send, Sparkles, Play, ChevronDown, Server, Copy, Wand2, GitBranch, RefreshCw, GitCommitHorizontal, ArrowUpRight, SlidersHorizontal } from 'lucide-react';
import EyeIcon from './icons/EyeIcon';
import EyeOffIcon from './icons/EyeOffIcon';
import { useFeatureFlag } from '../contexts/FeatureFlagContext';
import { BranchLabel, useGitBranch, useRefreshGitBranches } from '../contexts/GitBranchContext';
import type { ServerConnection, ProxySettings } from '../types';
import { loadProjectContext } from '../utils/loadProjectContext';
import { GitPanel } from './GitPanel';
import { parseLsLine } from '../utils/parseLs';
import { joinRemotePath, resolveRemotePath } from '../utils/remotePath';
import { ConfigCreators } from './ConfigCreators';
import { ProjectTerminal } from './ProjectTerminal';
import { ServerToolsView } from './ServerToolsView';
import { Select } from './Select';
import { GroqModelSelect, loadGroqModel, DEFAULT_GROQ_MODELS } from './GroqModelSelect';
import { alertDialog, confirmDialog } from '../utils/confirm';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

const GROQ_API_KEY_STORAGE = 'server-operator:groq-api-key';

function loadGroqApiKey(): string {
  try {
    return localStorage.getItem(GROQ_API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

function saveGroqApiKey(key: string) {
  try {
    localStorage.setItem(GROQ_API_KEY_STORAGE, key);
  } catch {
    // ignore
  }
}

function buildServerContext(
  server: ServerConnection,
  currentPath: string,
  basePath: string | undefined,
  activeFilePath: string | null | undefined
 ): string {
  const projectRoot = server.projectPath || server.cwd || basePath || '.';
  const workingDir =
    !currentPath || currentPath === '.' ? projectRoot : projectRoot.replace(/\/$/, '') + '/' + currentPath.replace(/^\.\/?/, '');
  const lines: string[] = [
    `Server: ${server.name} (${server.host})`,
    `Project root on server: ${projectRoot}`,
    `Current working directory (folder user is in): ${workingDir}`,
  ];
  if (activeFilePath && activeFilePath.trim()) {
    lines.push(`Current file open: ${activeFilePath}`);
  }
  return lines.join('. ');
}

function buildDeploySystemMessage(serverContext: string, extraContext: string): string {
  let sys = `You are a DevOps assistant. The user is connected to a Linux server and has this context:

${serverContext}`;
  if (extraContext.trim()) {
    sys += `\n\nAdditional context (e.g. project tree):\n${extraContext.trim()}`;
  }
  sys += `

Your task: understand the user's deploy/devops request like a real assistant, using the current project path, current file, and server context.
- Think carefully about what directory, service, file, or tool they mean.
- Prefer commands that match the selected project and current working directory.
- Use docker compose when relevant.
- If the user is asking a question, answer it clearly.
- If the user wants an action, include the exact command to run.
- If a command would be unsafe, destructive, or ambiguous, explain briefly and ask for the missing detail instead of guessing.

Reply in exactly this format:
<answer>
A concise helpful answer for the user.
</answer>
<command>
single runnable shell command, or leave empty if no command should be run
</command>`;
  return sys;
}

function parseGroqDeployResponse(text: string): { answer: string; command: string } {
  const trimmed = text.trim();
  const answerMatch = trimmed.match(/<answer>([\s\S]*?)<\/answer>/i);
  const commandMatch = trimmed.match(/<command>([\s\S]*?)<\/command>/i);
  const answer = (answerMatch?.[1] || '').trim();
  const command = (commandMatch?.[1] || '').trim().replace(/^`+|`+$/g, '').trim();

  if (answer || command) {
    return {
      answer: answer || (command ? 'Here is the command for that request.' : ''),
      command,
    };
  }

  // Some model responses partially follow the format and may leave only
  // closing tags or put prose outside the expected wrappers.
  const cleaned = trimmed
    .replace(/<\/?answer>/gi, '')
    .replace(/<\/?command>/gi, '')
    .trim();

  const lines = cleaned.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const commandLikeLine = [...lines]
    .reverse()
    .find((line) => /^(cd|ls|pwd|cat|grep|find|git|docker|docker compose|npm|pnpm|yarn|python|python3|pip|systemctl|service|pm2|cp|mv|rm|mkdir|chmod|chown|sudo\s+)/i.test(line));

  if (commandLikeLine) {
    const answerLines = lines.filter((line) => line !== commandLikeLine);
    return {
      answer: answerLines.join('\n').trim() || 'Here is the command for that request.',
      command: commandLikeLine,
    };
  }

  return {
    answer: cleaned,
    command: '',
  };
}

function normalizeAssistantAnswer(text: string): string {
  return text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

function renderInlineAssistantText(text: string, keyPrefix: string) {
  return text.split(/(`[^`]+`)/g).filter(Boolean).map((segment, index) => {
    if (segment.startsWith('`') && segment.endsWith('`')) {
      return (
        <code
          key={`${keyPrefix}-code-${index}`}
          className="rounded-md border border-border/20 bg-bg-primary/50 px-1.5 py-0.5 font-mono text-[12px] text-accent"
        >
          {segment.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={`${keyPrefix}-text-${index}`}>{segment}</Fragment>;
  });
}

function renderAssistantTextBlock(text: string, keyPrefix: string) {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const isNumberedList = lines.length > 1 && lines.every((line) => /^\d+\.\s+/.test(line));
  const isBulletList = lines.length > 1 && lines.every((line) => /^[-*]\s+/.test(line));

  if (isNumberedList) {
    return (
      <ol className="space-y-2 pl-5 list-decimal marker:text-accent/80">
        {lines.map((line, lineIndex) => (
          <li key={`${keyPrefix}-num-${lineIndex}`}>
            {renderInlineAssistantText(line.replace(/^\d+\.\s+/, ''), `${keyPrefix}-num-${lineIndex}`)}
          </li>
        ))}
      </ol>
    );
  }

  if (isBulletList) {
    return (
      <ul className="space-y-2 pl-5 list-disc marker:text-accent/80">
        {lines.map((line, lineIndex) => (
          <li key={`${keyPrefix}-bullet-${lineIndex}`}>
            {renderInlineAssistantText(line.replace(/^[-*]\s+/, ''), `${keyPrefix}-bullet-${lineIndex}`)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <p>
      {lines.map((line, lineIndex) => (
        <Fragment key={`${keyPrefix}-line-${lineIndex}`}>
          {lineIndex > 0 && <br />}
          {renderInlineAssistantText(line, `${keyPrefix}-line-${lineIndex}`)}
        </Fragment>
      ))}
    </p>
  );
}

function renderAssistantAnswer(text: string) {
  const normalized = normalizeAssistantAnswer(text);
  const parts = normalized.split(/```([\w-]+)?\n([\s\S]*?)```/g);

  return (
    <div className="space-y-3 text-[13px] leading-6 text-text-primary/95">
      {parts.map((part, index) => {
        if (!part || !part.trim()) return null;

        // Odd captured segments after split are the optional language labels.
        if (index % 3 === 1) return null;

        if (index % 3 === 2) {
          const language = parts[index - 1]?.trim();
          return (
            <div key={`code-${index}`} className="rounded-xl border border-accent/15 bg-bg-primary/35 overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border/10 bg-bg-primary/30 select-none">
                <span className="text-xs font-semibold text-text-secondary">
                  {language || 'Code'}
                </span>
              </div>
              <pre className="px-3 py-2.5 text-[12px] leading-6 font-mono text-text-secondary whitespace-pre-wrap break-words overflow-x-auto">
                <code>{part.trim()}</code>
              </pre>
            </div>
          );
        }

        const textBlocks = part.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
        return textBlocks.map((block, blockIndex) => (
          <Fragment key={`text-${index}-${blockIndex}`}>
            {renderAssistantTextBlock(block, `text-${index}-${blockIndex}`)}
          </Fragment>
        ));
      })}
    </div>
  );
}

interface SeropShortcut {
  id: string;
  name: string;
  command: string;
  sourceLine: number;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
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

function pathChipLabel(path: string): string {
  const normalized = path.replace(/\/+$/, '');
  if (normalized === '/' || !normalized) return path;
  return normalized.split('/').pop() || normalized;
}

function parseSeropShortcuts(content: string): { shortcuts: SeropShortcut[]; warning?: string } {
  const lines = content.split(/\r?\n/);
  const shortcuts: SeropShortcut[] = [];
  let currentSectionName = '';
  let currentSectionCommands: string[] = [];
  let currentSectionLine = 1;

  const flushSection = () => {
    const commands = currentSectionCommands.map((line) => line.trim()).filter(Boolean);
    if (!commands.length) return;
    const index = shortcuts.length + 1;
    shortcuts.push({
      id: `shortcut-${index}-${currentSectionLine}`,
      name: currentSectionName || `Shortcut ${index}`,
      command: commands.join(' && '),
      sourceLine: currentSectionLine,
    });
    currentSectionName = '';
    currentSectionCommands = [];
  };

  lines.forEach((rawLine, i) => {
    const lineNo = i + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return;

    const section = trimmed.match(/^\[([^\]]+)\]$/);
    if (section) {
      flushSection();
      currentSectionName = section[1].trim();
      currentSectionLine = lineNo;
      return;
    }

    if (!currentSectionName && currentSectionCommands.length === 0) {
      const inlinePair = trimmed.match(/^([^:=]+?)\s*[:=]\s*(.+)$/);
      if (inlinePair) {
        const index = shortcuts.length + 1;
        shortcuts.push({
          id: `shortcut-${index}-${lineNo}`,
          name: inlinePair[1].trim(),
          command: inlinePair[2].trim(),
          sourceLine: lineNo,
        });
        return;
      }
    }

    if (!currentSectionName && currentSectionCommands.length === 0) {
      currentSectionLine = lineNo;
      currentSectionName = `Shortcut ${shortcuts.length + 1}`;
    }
    currentSectionCommands.push(trimmed);
  });

  flushSection();
  if (shortcuts.length === 0) {
    return {
      shortcuts: [],
      warning:
        'No shortcuts found. Use [Shortcut Name] sections followed by one or more command lines.',
    };
  }
  return { shortcuts };
}

async function suggestCommandWithGroq(
  apiKey: string,
  preferredModel: string,
  conversationMessages: Array<{ role: 'user' | 'assistant'; content: string }>,
  serverContext: string,
  extraContext: string
): Promise<{ answer: string; command: string; error?: string }> {
  const systemContent = buildDeploySystemMessage(serverContext, extraContext);
  const messages = [
    { role: 'system' as const, content: systemContent },
    ...conversationMessages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  ];
  let lastError = 'No response returned';

  // Chosen model first; on rate limit or a retired model fall through to the defaults.
  for (const model of [preferredModel, ...DEFAULT_GROQ_MODELS.filter((m) => m !== preferredModel)]) {
    let res: Response;
    try {
      res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: 1024, // reasoning models spend part of this thinking, 256 left them with an empty answer
          temperature: 0.2,
        }),
      });
    } catch (e) {
      return { answer: '', command: '', error: `Could not reach Groq (${e instanceof Error ? e.message : 'network error'}). Check your internet, VPN or firewall.` };
    }

    if (!res.ok) {
      const body = await res.text();
      let detail = body;
      try { detail = (JSON.parse(body) as { error?: { message?: string } }).error?.message || body; } catch { /* keep raw text */ }
      if (res.status === 401) lastError = `Groq rejected this key (401). Copy the whole key again from console.groq.com/keys. It starts with gsk_.`;
      else if (res.status === 403) lastError = `Groq blocked the request (403). Your account, region or network may be restricted. ${detail}`;
      else if (res.status === 429) lastError = `Groq rate limit reached (429). Wait a minute or pick another model. ${detail}`;
      else lastError = `Groq error ${res.status}: ${detail}`;
      const retryOtherModel =
        (res.status === 429 && /rate limit|tokens per minute|tpm|limit reached/i.test(body)) ||
        ((res.status === 400 || res.status === 404) && /model|decommission|not found|does not exist/i.test(body));
      if (retryOtherModel) continue;
      return { answer: '', command: '', error: lastError };
    }

    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim() || '';
    if (!text) {
      lastError = `No response returned from ${model}`;
      continue;
    }
    const parsed = parseGroqDeployResponse(text);
    return { answer: parsed.answer, command: parsed.command };
  }

  return { answer: '', command: '', error: lastError };
}

interface DeployChatMessage {
  role: 'user' | 'assistant';
  content: string;
  command?: string;
}

interface DeployViewProps {
  currentServer: ServerConnection;
  servers?: ServerConnection[];
  /** Servers with an open tab; their terminals stay connected while another server is shown. */
  openServers?: ServerConnection[];
  onSelectServer?: (server: ServerConnection) => void;
  proxy: ProxySettings;
  onOpenPanel: () => void;
  /** Current folder in the file tree (e.g. "." or "src/app") */
  currentPath?: string;
  /** Base path on server (e.g. project root) */
  basePath?: string;
  /** Currently open file path (e.g. "docker-compose.yml") */
  activeFilePath?: string | null;
  /** Project paths added by right-click "Add as project" */
  projectRepos?: string[];
  /** Cached repo tree listings (key "repoPath:pathKey") */
  projectTreeListings?: Record<string, string>;
  selectedDeployProjectPath?: string;
  deployContextText?: string;
  loadingDeployContext?: boolean;
  /** Open panel terminal and run a command (e.g. cd to project then run) */
  onOpenTerminalAndRun?: (command: string, label?: string) => void;
  bottomPanelOpen?: boolean;
  bottomPanelTab?: 'logs' | 'terminal';
}

const hasServerOperator = typeof window !== 'undefined' && typeof window.serverOperator?.deploy === 'function';

type DeploySubTab = 'deploy' | 'creators' | 'server' | 'pipeline' | 'git';

export function DeployView({
  currentServer,
  servers = [],
  openServers = [],
  onSelectServer,
  proxy,
  onOpenPanel: _onOpenPanel,
  currentPath = '.',
  basePath,
  activeFilePath,
  projectRepos = [],
  projectTreeListings = {},
  selectedDeployProjectPath = '',
  deployContextText = '',
  loadingDeployContext = false,
  onOpenTerminalAndRun: _onOpenTerminalAndRun,
  bottomPanelOpen = false,
  bottomPanelTab = 'logs',
}: DeployViewProps) {
  const [deploySubTab, setDeploySubTab] = useState<DeploySubTab>('deploy');
  const isPipelineEnabled = useFeatureFlag('deployPipeline');
  const isCreatorsEnabled = useFeatureFlag('configCreators');
  const isServerEnabled = useFeatureFlag('serverAdmin');
  const isAiEnabled = useFeatureFlag('aiAssistant');

  useEffect(() => {
    if (deploySubTab === 'pipeline' && !isPipelineEnabled) {
      setDeploySubTab('deploy');
    } else if (deploySubTab === 'creators' && !isCreatorsEnabled) {
      setDeploySubTab('deploy');
    } else if (deploySubTab === 'server' && !isServerEnabled) {
      setDeploySubTab('deploy');
    }
  }, [deploySubTab, isPipelineEnabled, isCreatorsEnabled, isServerEnabled]);

  const showRightPanel =
    deploySubTab === 'pipeline' ||
    deploySubTab === 'server' ||
    (deploySubTab === 'deploy' && isAiEnabled);
  const [command, setCommand] = useState('');
  const [groqApiKey, setGroqApiKey] = useState(loadGroqApiKey);
  const [deployChatMessages, setDeployChatMessages] = useState<DeployChatMessage[]>([]);
  const [deploySplitPercent, setDeploySplitPercent] = useState(65);
  const [deployResizing, setDeployResizing] = useState(false);
  const deployResizeStartRef = useRef({ x: 0, percent: 65 });
  // One live terminal per server, so switching servers doesn't close the shell.
  const [terminals, setTerminals] = useState<Record<string, { run: (cmd: string) => void; shellId: string } | null>>({});
  const terminal = terminals[currentServer.id] ?? null;
  const isTerminalReady = !!terminal;
  // Connect a server's terminal the first time it is shown; closing its tab drops it.
  const shownServerIdsRef = useRef(new Set<string>());
  shownServerIdsRef.current.add(currentServer.id);
  const terminalServers = [
    ...openServers.filter((s) => s.id !== currentServer.id && shownServerIdsRef.current.has(s.id)),
    currentServer,
  ];
  const [aiRequest, setAiRequest] = useState('');
  const [aiSuggesting, setAiSuggesting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [groqModel, setGroqModel] = useState(loadGroqModel);

  // Pipeline form states
  const [pipelineDirByServer, setPipelineDirByServer] = useState<Record<string, string>>({});
  const pipelineProjDir = pipelineDirByServer[currentServer.id] ?? (currentServer.projectPath || currentServer.cwd || '');
  const setPipelineProjDir = (dir: string) => setPipelineDirByServer((prev) => ({ ...prev, [currentServer.id]: dir }));
  const [typedBranch, setTypedBranch] = useState<string | null>(null); // null: follow what the folder has checked out
  const checkedOut = useGitBranch(pipelineProjDir);
  const pipelineBranch = (typedBranch ?? checkedOut?.branch ?? '').trim();
  const refreshBranches = useRefreshGitBranches();
  const [pipelineDepType, setPipelineDepType] = useState<'auto' | 'npm' | 'pip' | 'none'>('auto');
  const [pipelineMigType, setPipelineMigType] = useState<'auto' | 'npm' | 'pip' | 'none'>('auto');
  const [pipelineRestartType, setPipelineRestartType] = useState<'pm2' | 'systemd' | 'none'>('none');
  const [pipelineServiceName, setPipelineServiceName] = useState('');
  const [deploying, setDeploying] = useState(false);
  const [deployHistory, setDeployHistory] = useState<any[]>([]);
  const [expandedDeployId, setExpandedDeployId] = useState<number | null>(null);

  const fetchDeployHistory = async () => {
    if (!pipelineProjDir.trim() || !window.serverOperator) return;
    try {
      const rows = await window.serverOperator.getDeployHistory({
        serverId: currentServer.id,
        projectDir: pipelineProjDir.trim(),
      });
      setDeployHistory(rows || []);
    } catch (e) {
      console.error('Failed to fetch deployment history:', e);
    }
  };

  useEffect(() => {
    setTypedBranch(null);
  }, [currentServer?.id]);

  useEffect(() => {
    fetchDeployHistory();
  }, [currentServer?.id, pipelineProjDir]);

  const handleSaveGroqKey = () => {
    saveGroqApiKey(groqApiKey);
  };

  const serverContextSummary = buildServerContext(currentServer, currentPath, basePath, activeFilePath);
  const activeProjectPath = selectedDeployProjectPath.trim() || currentServer.projectPath || currentServer.cwd || '';

  const sendDeployMessage = async () => {
    const key = groqApiKey.trim().replace(/^bearer\s+/i, '').replace(/^["']|["']$/g, '');
    if (!key) {
      setAiError('Enter your Groq API key first (get one at console.groq.com)');
      return;
    }
    const userContent = aiRequest.trim();
    if (!userContent) {
      setAiError('Describe what you want to do (e.g. restart api container, show logs)');
      return;
    }
    setAiError(null);
    setAiRequest('');
    const newUserMessage: DeployChatMessage = { role: 'user', content: userContent };
    setDeployChatMessages((prev) => [...prev, newUserMessage]);
    setAiSuggesting(true);
    try {
      const messagesForApi = [...deployChatMessages, newUserMessage];
      const { answer, command: suggested, error } = await suggestCommandWithGroq(
        key,
        groqModel,
        messagesForApi,
        serverContextSummary,
        deployContextText
      );
      if (error) {
        setAiError(error);
        setDeployChatMessages((prev) => prev.slice(0, -1));
        return;
      }
      saveGroqApiKey(key);
      if (suggested) setCommand(suggested);
      setDeployChatMessages((prev) => [...prev, { role: 'assistant', content: answer || '(no response)', command: suggested || undefined }]);
    } finally {
      setAiSuggesting(false);
    }
  };

  const runCwd = activeProjectPath || currentServer.projectPath || currentServer.cwd || '';

  const executeInLeftTerminal = (cmd?: string) => {
    const toRun = (cmd ?? command).trim();
    if (!toRun) return;
    terminal?.run(toRun);
  };

  const handleStartDeployment = async () => {
    const dir = pipelineProjDir.trim();
    if (!dir || !pipelineBranch || !window.serverOperator || !terminal) return;
    // Read the branch again: the one on screen can be a few seconds old.
    const now = await window.serverOperator.gitBranches?.({ connection: currentServer, proxy: proxy?.enabled ? proxy : undefined, dirs: [dir] });
    const on = now?.branches?.[dir];
    const warning = on?.branch
      ? on.branch === pipelineBranch ? '' : `This folder is on "${on.branch}", not "${pipelineBranch}". Deploying merges ${pipelineBranch} into ${on.branch}. It does not switch branches.\n\n`
      : on?.commit
        ? `No branch is checked out here (commit ${on.commit}), as happens after a rollback. Deploying brings ${pipelineBranch} into that commit. It does not switch to ${pipelineBranch}.\n\n`
        : 'Could not check which branch this folder is on.\n\n';
    if (!await confirmDialog(`Deploy branch "${pipelineBranch}" to ${currentServer.name}?\n\n${warning}This runs git pull in ${dir}, then your install, migration and restart steps. Uncommitted changes on the server are kept. If they conflict with the pull, the deploy stops.`)) return;

    setDeploying(true);
    try {
      const res = await window.serverOperator.runDeployPipeline({
        connection: currentServer,
        shellId: terminal.shellId,
        projectDir: pipelineProjDir.trim(),
        branch: pipelineBranch,
        depType: pipelineDepType,
        migType: pipelineMigType,
        restartType: pipelineRestartType,
        serviceName: pipelineServiceName,
        proxy: proxy?.enabled ? proxy : undefined,
      });
      if (res.notStarted) void alertDialog(res.error || 'The deploy did not start.');

      fetchDeployHistory();
    } catch (err) {
      console.error('Deployment error:', err);
    } finally {
      setDeploying(false);
      setTypedBranch(null);
    }
  };

  const handleRollback = async (commitHash: string) => {
    if (!pipelineProjDir.trim() || !window.serverOperator || !terminal) return;
    if (!await confirmDialog(`Roll ${currentServer.name} back to commit ${commitHash.slice(0, 7)}?\n\nThe server will check out that commit and restart the service.`)) return;

    setDeploying(true);
    try {
      await window.serverOperator.rollbackDeploy({
        connection: currentServer,
        shellId: terminal.shellId,
        projectDir: pipelineProjDir.trim(),
        commitHash,
        restartType: pipelineRestartType,
        serviceName: pipelineServiceName,
        proxy: proxy?.enabled ? proxy : undefined,
      });

      fetchDeployHistory();
    } catch (err) {
      console.error('Rollback error:', err);
    } finally {
      setDeploying(false);
      setTypedBranch(null); // the folder is on a commit now, so the next deploy has to name its branch
      refreshBranches();
    }
  };

  const [logsModal, setLogsModal] = useState<{ open: boolean; jobId?: string; logPath?: string; content?: string; loading?: boolean; offset?: number; size?: number }>({ open: false });
  const [bgJobs, setBgJobs] = useState<any[]>([]);

  const loadBgJobs = async () => {
    if (window.serverOperator?.deployList) {
      const r = await window.serverOperator.deployList();
      if (r.ok) setBgJobs(r.jobs || []);
    }
  };

  const cancelBgJob = async (jobId: string) => {
    if (window.serverOperator?.deployCancel) {
      await window.serverOperator.deployCancel({ jobId });
      await loadBgJobs();
    }
  };

  useEffect(() => {
    loadBgJobs();
    const iv = setInterval(loadBgJobs, 2000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    const refresh = () => loadBgJobs();
    window.addEventListener('deploy:job-started', refresh as any);
    window.addEventListener('deploy:job-finished', refresh as any);
    window.addEventListener('deploy:job-error', refresh as any);
    window.addEventListener('deploy:job-cancelled', refresh as any);
    return () => {
      window.removeEventListener('deploy:job-started', refresh as any);
      window.removeEventListener('deploy:job-finished', refresh as any);
      window.removeEventListener('deploy:job-error', refresh as any);
      window.removeEventListener('deploy:job-cancelled', refresh as any);
    };
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: string; name?: string; cwd?: string }>).detail;
      const toRun = detail?.command?.trim();
      if (!toRun || !window.serverOperator?.deployStartBg) return;
      // A lone run belongs in the terminal; only overlapping runs go to the background dock.
      const runBg = () => window.serverOperator!
        .deployStartBg!({
          serverId: currentServer.id,
          cwd: detail?.cwd || activeProjectPath || runCwd || currentServer.projectPath || currentServer.cwd,
          cmd: toRun,
          name: detail?.name || 'shortcut',
          connection: currentServer,
          proxy,
        })
        .then(() => {
          loadBgJobs();
        })
        .catch(() => {
          // fallback to terminal if bg fails
          terminal?.run(toRun);
        });
      if (!terminal) { runBg(); return; }
      window.serverOperator.deployList?.().then((r) => {
        const busy = r.ok && (r.jobs || []).some((j: any) => j.status === 'running');
        if (busy) runBg(); else terminal.run(toRun);
      }).catch(() => terminal.run(toRun));
    };
    window.addEventListener('deploy-run-command', handler as EventListener);
    return () => window.removeEventListener('deploy-run-command', handler as EventListener);
  }, [currentServer, activeProjectPath, runCwd, proxy, terminal]);

  const loadLogs = async (jobId?: string, logPath?: string, reset = true) => {
    if (!window.serverOperator?.deployReadLog) return;
    const currentOffset = logsModal.offset || 0;
    setLogsModal((prev) => ({ ...prev, loading: true, jobId, logPath }));
    const res = await window.serverOperator.deployReadLog({ jobId, logPath, maxBytes: 200000, offset: reset ? 0 : currentOffset });
    if (res.ok) {
      setLogsModal((prev) => ({
        ...prev,
        loading: false,
        content: (reset ? res.content || '' : (prev.content || '') + (res.content || '')),
        offset: (reset ? (res.bytesRead || res.content?.length || 0) : ((prev.offset || 0) + (res.bytesRead || res.content?.length || 0))),
        size: res.size,
        open: true,
      }));
    } else {
      setLogsModal((prev) => ({ ...prev, loading: false, content: res.error || 'Failed to read logs' }));
    }
  };

  useEffect(() => {
    const onOpenLogs = (e: Event) => {
      const d = (e as CustomEvent<any>).detail;
      loadLogs(d?.jobId, d?.logPath, true);
    };
    window.addEventListener('deploy-open-logs', onOpenLogs as any);
    return () => window.removeEventListener('deploy-open-logs', onOpenLogs as any);
  }, []);

  useEffect(() => {
    if (!deployResizing) return;
    const onMove = (e: MouseEvent) => {
      const delta = e.clientX - deployResizeStartRef.current.x;
      const container = document.querySelector('[data-deploy-split]');
      const w = container?.getBoundingClientRect().width ?? 800;
      const deltaPercent = (delta / w) * 100;
      const next = Math.min(75, Math.max(25, deployResizeStartRef.current.percent + deltaPercent));
      setDeploySplitPercent(next);
      deployResizeStartRef.current = { x: e.clientX, percent: next };
    };
    const onUp = () => setDeployResizing(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [deployResizing]);

  if (!hasServerOperator) {
    return (
      <div className="flex-grow flex flex-col items-center justify-center bg-bg-primary text-text-secondary p-8 text-center min-h-0 select-none">
        <Rocket size={40} className="mb-4 text-text-muted opacity-60" />
        <p className="font-semibold text-text-primary text-sm">Deploy needs the desktop app</p>
        <p className="text-xs text-text-muted mt-2 max-w-sm">Run Server Operator through Electron to open terminals and deploy to servers.</p>
      </div>
    );
  }

  return (
    <div className="flex-grow flex flex-col bg-bg-primary min-h-0">
      {/* Top Tabs */}
      <div role="tablist" className="flex bg-bg-secondary/35 border-b border-border/20 px-3 py-1.5 gap-1 shrink-0 select-none">
        {([
          { id: 'deploy', label: 'Terminal', icon: <TerminalSquare size={13} />, show: true },
          { id: 'pipeline', label: 'Git deploy', icon: <GitBranch size={13} />, show: isPipelineEnabled },
          { id: 'git', label: 'Git', icon: <GitCommitHorizontal size={13} />, show: true },
          { id: 'creators', label: 'Config creators', icon: <FileCode size={13} />, show: isCreatorsEnabled },
          { id: 'server', label: 'Server admin', icon: <Server size={13} />, show: isServerEnabled },
        ] as { id: DeploySubTab; label: string; icon: React.ReactNode; show: boolean }[])
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={deploySubTab === t.id}
              onClick={() => setDeploySubTab(t.id)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                deploySubTab === t.id
                  ? 'bg-bg-primary text-text-primary shadow-sm'
                  : 'text-text-secondary hover:bg-bg-tertiary/40 hover:text-text-primary'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
      </div>

      {/* Content: Config creators when that sub-tab is selected */}
      {deploySubTab === 'git' && (
        <GitPanel
          currentServer={currentServer}
          proxy={proxy}
          defaultDir={pipelineProjDir || activeProjectPath || currentServer.projectPath || currentServer.cwd || ''}
        />
      )}

      {deploySubTab === 'creators' && (
        <div className="flex-1 flex flex-col min-h-0">
          <ConfigCreators
            currentServer={currentServer}
            proxy={proxy}
            projectRepos={projectRepos}
            projectTreeListings={projectTreeListings}
          />
        </div>
      )}

      {/* Terminal (left) + Server tools (right) */}
      <div
        className="flex-grow flex flex-col min-h-0 overflow-hidden"
        style={{ display: deploySubTab === 'deploy' || deploySubTab === 'server' || deploySubTab === 'pipeline' ? 'flex' : 'none' }}
      >
        <div data-deploy-split className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
          {/* Left: Terminal */}
          <div
            style={{
              flex: showRightPanel ? `0 0 ${deploySplitPercent}%` : '1 1 100%',
              minWidth: 200,
              maxWidth: !showRightPanel ? '100%' : (deploySplitPercent === 100 ? '100%' : undefined),
            }}
            className="flex flex-col min-h-0 border-r border-border/20 bg-bg-primary overflow-hidden"
          >
            <div className="shrink-0 px-3.5 py-2 border-b border-border/20 bg-bg-secondary/45 select-none">
              <span className="text-xs text-text-secondary">
                {currentServer.connectionType === 'local' ? 'Local terminal' : `Terminal on ${currentServer.name}`}
                {(deploySubTab === 'pipeline' ? pipelineProjDir : runCwd) && (
                  <span className="font-mono text-text-muted"> · {deploySubTab === 'pipeline' ? pipelineProjDir : runCwd}</span>
                )}
              </span>
              <BranchLabel dir={deploySubTab === 'pipeline' ? pipelineProjDir : runCwd} className="ml-2 max-w-[50%] align-bottom" />
            </div>
   
            {terminalServers.map((server) => {
              const active = server.id === currentServer.id;
              return (
                <div key={server.id} className={active ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
                  <ProjectTerminal
                    currentServer={server}
                    proxy={proxy}
                    active={active}
                    projectPath={!active ? '' : deploySubTab === 'pipeline' ? pipelineProjDir : runCwd}
                    disabled={deploying}
                    onReady={(run, shellId) => setTerminals((prev) => ({ ...prev, [server.id]: { run, shellId } }))}
                    onUnready={() => setTerminals((prev) => (prev[server.id] ? { ...prev, [server.id]: null } : prev))}
                  />
                </div>
              );
            })}
          </div>
  
          {/* Resize Handle */}
          {showRightPanel && (
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => {
                e.preventDefault();
                deployResizeStartRef.current = {
                  x: e.clientX,
                  percent: deploySplitPercent,
                };
                setDeployResizing(true);
              }}
              className="shrink-0 w-1 cursor-col-resize bg-transparent hover:bg-accent/40 active:bg-accent transition-colors"
            />
          )}
  
          {/* Right Panel: Chat when Deploy tab, Server tools when Server tab */}
          {showRightPanel && (
            <div
              style={{
                flex: `1 1 ${100 - deploySplitPercent}%`,
                minWidth: 280,
                minHeight: 0,
              }}
              className="flex flex-col min-h-0 overflow-hidden"
            >
              {/* Deploy tab: Chat */}
              <div
                className="flex flex-col h-full min-h-0 overflow-hidden"
                style={{ display: deploySubTab === 'deploy' ? 'flex' : 'none' }}
              >
                {isAiEnabled && (
                  <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden">
                    <div className="px-4 py-3 border-b border-border/20 shrink-0 select-none">
                      <div className="flex items-center gap-2.5">
                        <Sparkles size={15} className="text-accent shrink-0" />
                        <p className="text-sm font-semibold text-text-primary whitespace-nowrap">Ask for a command</p>
                        <span className="text-[12px] text-text-muted truncate font-mono min-w-0 flex-1 text-right" title={activeProjectPath}>
                          {activeProjectPath.split('/').filter(Boolean).pop() || activeProjectPath}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowGroqKey((v) => !v)}
                          className={`shrink-0 flex items-center gap-1.5 px-2 py-1 text-[12px] border transition-colors cursor-pointer ${
                            groqApiKey.trim() ? 'border-border/40 text-text-secondary hover:text-text-primary hover:bg-bg-tertiary' : 'border-warning/50 text-warning'
                          }`}
                          style={{ borderRadius: 3 }}
                          title="Groq key and model"
                          aria-expanded={showGroqKey || !groqApiKey.trim()}
                        >
                          {groqApiKey.trim() ? <Key size={12} className="text-success" /> : <Key size={12} />}
                          <SlidersHorizontal size={12} />
                        </button>
                      </div>
                      {(showGroqKey || !groqApiKey.trim()) && (
                        <div className="mt-3 space-y-2 border-l-2 border-accent/60 pl-3">
                          <div className="flex items-center gap-2">
                            <Input size="sm"
                              type="password"
                              value={groqApiKey}
                              onChange={(e) => setGroqApiKey(e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') { handleSaveGroqKey(); setShowGroqKey(false); } }}
                              placeholder="Paste your Groq API key (gsk_…)"
                              aria-label="Groq API key" className="flex-1 min-w-0"
                            />
                            <Button variant="outline" className="shrink-0"
                              onClick={() => { handleSaveGroqKey(); setShowGroqKey(false); }}
                              disabled={!groqApiKey.trim()}
                            >
                              Save
                            </Button>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-text-secondary shrink-0">Model</span>
                            <div className="flex-1 min-w-0"><GroqModelSelect apiKey={groqApiKey} model={groqModel} onChange={setGroqModel} /></div>
                          </div>
                          <p className="text-[12px] text-text-muted">Get a free key at console.groq.com/keys. It is stored on this computer only.</p>
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-h-[160px] flex flex-col overflow-hidden bg-bg-primary/10">
                      {bgJobs.length > 0 && (
                        <div className="px-4 pt-3 shrink-0 select-none">
                          <div className="rounded-xl border border-border/20 bg-bg-secondary/40 p-3 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[12px] font-semibold text-text-secondary">Background jobs</span>
                              <button type="button" onClick={loadBgJobs} className="text-[12px] text-text-muted hover:text-text-primary cursor-pointer">Refresh</button>
                            </div>
                            <div className="space-y-2 max-h-40 overflow-auto pr-1">
                              {bgJobs.map((job) => (
                                <div key={job.id} className="rounded-lg border border-border/15 bg-bg-primary/30 px-2.5 py-2 text-[12px]">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="font-semibold text-text-primary truncate">{job.name || 'deploy'}</div>
                                      <div className="text-text-muted font-mono truncate">{job.cmd}</div>
                                      <div className="text-text-muted mt-0.5">{new Date(job.startedAt).toLocaleTimeString()}</div>
                                    </div>
                                    <span className={`shrink-0 px-1.5 py-0.5 rounded-full text-[12px] font-medium ${
                                      job.status === 'running' ? 'bg-accent/15 text-accent' :
                                      job.status === 'finished' ? 'bg-emerald-500/15 text-emerald-400' :
                                      job.status === 'error' ? 'bg-error/15 text-error' :
                                      'bg-bg-tertiary text-text-muted'
                                    }`}>{job.status}{job.exitCode != null ? ` (${job.exitCode})` : ''}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                                    <Button variant="outline" size="sm" onClick={() => loadLogs(job.id, job.logPath, true)}>View logs</Button>
                                    {job.status === 'running' && (
                                      <button type="button" onClick={() => cancelBgJob(job.id)} className="px-1.5 py-0.5 rounded-md border border-border/20 text-[12px] text-text-secondary hover:text-error hover:bg-error/10 cursor-pointer">Cancel</button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="flex-1 overflow-auto px-4 py-4 space-y-4 select-text">
                        {deployChatMessages.length === 0 && (
                          <div className="flex flex-col items-center justify-center py-8 text-center select-none">
                            <Sparkles size={22} className="text-text-muted mb-2.5" />
                            <p className="text-xs text-text-secondary max-w-xs">Describe what you want done. You get a command to review, then run it in the terminal yourself.</p>
                            <div className="flex flex-col mt-4 w-full max-w-xs border border-border/30 divide-y divide-border/30" style={{ borderRadius: 4 }}>
                              {['Show disk usage', 'Is nginx running?', 'Last 100 lines of syslog', 'What is using port 80?'].map((ex) => (
                                <button
                                  key={ex}
                                  type="button"
                                  onClick={() => setAiRequest(ex)}
                                  className="group flex items-center justify-between gap-3 px-3 py-2 text-left text-xs text-text-secondary hover:text-text-primary hover:bg-bg-secondary/60 transition-colors cursor-pointer"
                                >
                                  {ex}
                                  <ArrowUpRight size={12} className="shrink-0 text-text-muted group-hover:text-accent" />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        {deployChatMessages.map((m, i) => (
                          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                            <div
                              className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                                m.role === 'user'
                                  ? 'bg-accent text-white rounded-br-md'
                                  : 'bg-bg-secondary border border-border/20 text-text-primary rounded-bl-md'
                              }`}
                            >
                              {m.role === 'user' ? (
                                <div>{m.content}</div>
                              ) : (
                                <div className="space-y-3">
                                  <div className="rounded-xl bg-bg-primary/10 px-3 py-2.5 border border-border/10">
                                    {renderAssistantAnswer(m.content)}
                                  </div>
                                  {m.command?.trim() && (
                                    <div className="rounded-xl border border-accent/15 bg-bg-primary/30 p-2.5 space-y-2">
                                      <div className="flex items-center justify-between gap-2 select-none">
                                        <span className="text-xs font-semibold text-text-secondary">Suggested command</span>
                                        <Button variant="soft" size="sm" className="shrink-0"
                                          onClick={() => executeInLeftTerminal(m.command)}
                                        >
                                          <Play size={10} />
                                          Run in terminal
                                        </Button>
                                      </div>
                                      <div className="rounded-lg border border-border/10 bg-bg-primary/35 px-2.5 py-2 text-[12px] font-mono text-text-secondary break-words whitespace-pre-wrap">
                                        {m.command}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                        {aiSuggesting && (
                          <div className="flex justify-start select-none">
                            <div className="max-w-[85%] rounded-2xl rounded-bl-md px-3.5 py-2.5 text-xs bg-bg-secondary border border-border/20 text-text-muted flex items-center gap-2 shadow-xs">
                              <Loader2 size={13} className="animate-spin text-accent" />
                              Asking Groq…
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 p-3 pt-0 mt-auto">
                        <div className="rounded-xl border border-border/20 bg-bg-primary/50 focus-within:ring-1 focus-within:ring-accent overflow-hidden select-none">
                          <input
                            type="text"
                            value={aiRequest}
                            onChange={(e) => {
                              setAiRequest(e.target.value);
                              setAiError(null);
                            }}
                            onKeyDown={(e) => e.key === 'Enter' && sendDeployMessage()}
                            placeholder="e.g. rebuild the api service, or show nginx status"
                            aria-label="Describe what you want to do"
                            className="w-full px-4 py-2.5 bg-transparent border-0 text-xs text-text-primary placeholder-text-muted focus:outline-none select-text"
                            style={{ outline: 'none' }}
                          />
                          <div className="flex justify-end px-2.5 pb-2.5">
                            <Button
                              onClick={sendDeployMessage}
                              disabled={aiSuggesting || !aiRequest.trim()}
                            >
                              {aiSuggesting ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />}
                              Send
                            </Button>
                          </div>
                        </div>
                        {aiError && <p role="alert" className="mt-2 text-xs text-error break-words select-text">{aiError}</p>}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Pipeline tab: Git-based deployment pipeline */}
              <div
                className="flex-grow flex flex-col min-h-0 overflow-auto p-4 space-y-4"
                style={{ display: deploySubTab === 'pipeline' ? 'flex' : 'none' }}
              >
                <div className="rounded-xl border border-border/20 bg-bg-secondary/35 p-5 space-y-4 select-none">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2.5 rounded-xl bg-bg-tertiary text-accent border border-border/10">
                      <GitBranch size={16} />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-text-primary">Deploy from Git</h3>
                      <p className="text-xs text-text-muted mt-0.5">Pull a branch, install dependencies, run migrations and restart the service.</p>
                    </div>
                  </div>

                  <div className="border-t border-border/15 pt-4 space-y-3 select-text">
                    {/* Server Selection */}
                    <div className="flex flex-col gap-1.5 select-none">
                      <label className="text-[12px] font-semibold text-text-muted">Server</label>
                      <Select
                        value={currentServer.id}
                        onChange={(val) => {
                          const target = servers?.find(s => s.id === val);
                          if (target && onSelectServer) {
                            onSelectServer(target);
                          }
                        }}
                        options={servers?.map((s) => ({
                          value: s.id,
                          label: `${s.name} (${s.username}@${s.host})`
                        })) || []}
                      />
                    </div>

                    {/* Project Directory */}
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between items-center select-none">
                        <label className="text-[12px] font-semibold text-text-muted font-sans">Project folder</label>
                        {projectRepos.length > 0 && (
                          <Select
                            value=""
                            onChange={(val) => {
                              if (val) { setPipelineProjDir(val); setTypedBranch(null); }
                            }}
                            size="sm"
                            containerClassName="w-32"
                            options={[
                              { value: '', label: 'Linked repos…' },
                              ...projectRepos.map(path => ({
                                value: path,
                                label: path.split('/').pop() || path
                              }))
                            ]}
                          />
                        )}
                      </div>
                      <Input
                        type="text"
                        value={pipelineProjDir}
                        onChange={(e) => { setPipelineProjDir(e.target.value); setTypedBranch(null); }}
                        placeholder="/var/www/app" className="font-mono"
                      />
                    </div>

                    {/* Git Branch */}
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="pipeline-branch" className="text-[12px] font-semibold text-text-muted select-none">Branch</label>
                      <Input
                        id="pipeline-branch"
                        type="text"
                        value={typedBranch ?? checkedOut?.branch ?? ''}
                        onChange={(e) => setTypedBranch(e.target.value)}
                        placeholder="Branch to deploy" className="font-mono"
                      />
                      {checkedOut?.commit ? (
                        <p className="text-[12px] text-warning">No branch is checked out (commit {checkedOut.commit}). Type the branch to deploy.</p>
                      ) : checkedOut?.branch && pipelineBranch && checkedOut.branch !== pipelineBranch ? (
                        <p className="text-[12px] text-warning">The server is on {checkedOut.branch}. Deploying merges {pipelineBranch} into it.</p>
                      ) : null}
                    </div>

                    {/* Dependency Installer */}
                    <div className="flex flex-col gap-1.5 select-none">
                      <label className="text-[12px] font-semibold text-text-muted">Install dependencies with</label>
                      <Select
                        value={pipelineDepType}
                        onChange={(val) => setPipelineDepType(val as any)}
                        options={[
                          { value: 'auto', label: 'Detect automatically' },
                          { value: 'npm', label: 'npm ci (Node.js)' },
                          { value: 'pip', label: 'pip install -r requirements.txt (Python)' },
                          { value: 'none', label: 'Skip' }
                        ]}
                      />
                    </div>

                    {/* Database Migrations */}
                    <div className="flex flex-col gap-1.5 select-none">
                      <label className="text-[12px] font-semibold text-text-muted">Run database migrations with</label>
                      <Select
                        value={pipelineMigType}
                        onChange={(val) => setPipelineMigType(val as any)}
                        options={[
                          { value: 'auto', label: 'Detect automatically' },
                          { value: 'npm', label: 'npm run migrate (Prisma, TypeORM)' },
                          { value: 'pip', label: 'python manage.py migrate (Django)' },
                          { value: 'none', label: 'Skip' }
                        ]}
                      />
                    </div>

                    {/* Service Restart */}
                    <div className="flex flex-col gap-1.5 select-none">
                      <label className="text-[12px] font-semibold text-text-muted">Restart with</label>
                      <Select
                        value={pipelineRestartType}
                        onChange={(val) => setPipelineRestartType(val as any)}
                        options={[
                          { value: 'none', label: 'Don\'t restart anything' },
                          { value: 'pm2', label: 'PM2' },
                          { value: 'systemd', label: 'systemd (systemctl)' }
                        ]}
                      />
                    </div>

                    {/* Service Name (PM2 / Systemd) */}
                    {pipelineRestartType !== 'none' && (
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[12px] font-semibold text-text-muted select-none">Service name</label>
                        <Input
                          type="text"
                          value={pipelineServiceName}
                          onChange={(e) => setPipelineServiceName(e.target.value)}
                          placeholder="e.g. nginx or backend-api" className="font-mono"
                        />
                      </div>
                    )}

                    {/* Deploy Action */}
                    <div className="pt-3 select-none">
                      <Button className="w-full justify-center"
                        onClick={handleStartDeployment}
                        disabled={deploying || !pipelineProjDir.trim() || !pipelineBranch || !isTerminalReady}
                      >
                        {deploying ? (
                          <>
                            <Loader2 size={13} className="animate-spin" />
                            Deploying…
                          </>
                        ) : (
                          <>
                            <Rocket size={13} />
                            Deploy
                          </>
                        )}
                      </Button>
                      {!isTerminalReady && (
                        <p className="mt-2.5 text-center text-[12px] text-warning font-semibold">
                          Waiting for the terminal to connect…
                        </p>
                      )}
                      {isTerminalReady && !deploying && (
                        <p className="mt-2.5 text-center text-[12px] text-text-muted">
                          Output appears live in the terminal on the left.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Deployment History Card */}
                <div className="rounded-xl border border-border/20 bg-bg-secondary/35 p-5 space-y-4 select-none">
                  <div className="flex items-center justify-between border-b border-border/10 pb-2.5">
                    <h3 className="text-sm font-semibold text-text-primary">Deploy history</h3>
                    <button
                      type="button"
                      onClick={fetchDeployHistory}
                      className="p-1 rounded-md text-text-secondary hover:bg-bg-tertiary cursor-pointer transition-colors"
                      title="Reload history" aria-label="Reload history"
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>

                  {deployHistory.length === 0 ? (
                    <p className="text-xs text-text-muted text-center py-6  select-text">
                      No deploys yet. Your deploys and their output will be listed here.
                    </p>
                  ) : (
                    <div className="divide-y divide-border/10 max-h-96 overflow-y-auto space-y-3 pr-1 select-text">
                      {deployHistory.map((item) => (
                        <div key={item.id} className="pt-3 first:pt-0 flex flex-col gap-2">
                          <div className="flex items-start justify-between gap-3 text-xs">
                            <div className="flex flex-col gap-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap select-none">
                                <span
                                  className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                                    item.status === 'success' ? 'bg-success' : 'bg-error'
                                  }`}
                                  title={item.status === 'success' ? 'Success' : 'Failure'}
                                />
                                <span className="font-bold text-text-primary">
                                  {item.status === 'success' ? 'Succeeded' : 'Failed'}
                                </span>
                                <span className="text-[12px] font-medium text-text-secondary">
                                  {new Date(item.timestamp).toLocaleString()}
                                </span>
                              </div>
                              <p className="text-[12px] text-text-secondary font-mono truncate mt-0.5">
                                Branch: <strong className="text-text-primary">{item.branch}</strong>
                                {item.commitHash && (
                                  <>
                                    {' · '}SHA:{' '}
                                    <strong className="text-text-primary font-semibold font-mono">
                                      {item.commitHash.slice(0, 7)}
                                    </strong>
                                  </>
                                )}
                              </p>
                            </div>
                            
                            <div className="flex items-center gap-1.5 shrink-0 select-none">
                              <Button variant="outline" size="sm"
                                onClick={() => setExpandedDeployId(expandedDeployId === item.id ? null : item.id)}
                              >
                                {expandedDeployId === item.id ? 'Hide output' : 'Show output'}
                              </Button>
                              {item.status === 'success' && item.commitHash && (
                                <Button variant="softDestructive" size="sm"
                                  onClick={() => handleRollback(item.commitHash)}
                                  disabled={deploying || !isTerminalReady}
                                  title="Check out this commit again and restart the service"
                                >
                                  Rollback
                                </Button>
                              )}
                            </div>
                          </div>

                          {expandedDeployId === item.id && (
                            <div className="mt-1 flex flex-col gap-1.5">
                              <div className="bg-bg-primary/80 border border-border/20 rounded-xl p-3 font-mono text-[12px] text-text-primary overflow-auto max-h-48 whitespace-pre-wrap select-text">
                                <div className="text-text-muted font-bold border-b border-border/10 pb-1.5 mb-2 font-mono">
                                  Command: {item.triggeredCommand}
                                </div>
                                {item.output ? item.output : <span className="text-text-muted ">No output was recorded.</span>}
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Server tab: Cron, Nginx, Certbot */}
              <div
                className="flex flex-col min-h-0 overflow-auto"
                style={{ display: deploySubTab === 'server' ? 'flex' : 'none' }}
              >
                <ServerToolsView
                  currentServer={currentServer}
                  proxy={proxy}
                  onRunInTerminal={(cmd: string) => terminal?.run(cmd)}
                />
              </div>
            </div>
          )}
        </div>
      </div>
      {logsModal.open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-bg-primary border border-border/40 rounded-xl shadow-2xl max-w-3xl w-full max-h-[70vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2 border-b border-border/20">
              <div className="text-xs font-semibold text-text-primary">Deploy logs</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => loadLogs(logsModal.jobId, logsModal.logPath, true)}
                  className="px-2 py-0.5 rounded-md text-[12px] text-text-secondary hover:text-text-primary hover:bg-bg-tertiary cursor-pointer"
                >
                  Reload
                </button>
                <button
                  type="button"
                  onClick={() => setLogsModal({ open: false })}
                  className="px-2 py-0.5 rounded-md text-[12px] text-text-secondary hover:text-text-primary hover:bg-bg-tertiary cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-bg-primary/80 p-3 font-mono text-[12px] text-text-primary whitespace-pre-wrap select-text">
              {logsModal.loading && !logsModal.content ? 'Loading...' : logsModal.content || '(empty)'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
