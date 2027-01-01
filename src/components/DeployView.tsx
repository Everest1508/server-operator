import { Fragment, useState, useRef, useEffect } from 'react';
import { Rocket, TerminalSquare, Loader2, FileCode, Send, Play, Server, Copy, GitBranch, RefreshCw, GitCommitHorizontal, SlidersHorizontal, PanelRightClose, PanelRightOpen, Settings2 } from 'lucide-react';
import { runCommand } from '../workbench/commands';
import { createStore, useStore } from '../workbench/store';
import EyeIcon from './icons/EyeIcon';
import EyeOffIcon from './icons/EyeOffIcon';
import { useFeatureFlag } from '../contexts/FeatureFlagContext';
import { BranchLabel, useGitBranch, useRefreshGitBranches } from '../contexts/GitBranchContext';
import { Field, Section, Status, ViewBar, type ViewTab } from './ui/view';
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

/** Whether Ask AI is folded into a strip, so the terminal gets the width. */
const aiFoldedStore = createStore<boolean>(false, 'serop-deploy-ai-folded', (raw) => raw === true);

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

  const aiFolded = useStore(aiFoldedStore);
  const showRightPanel =
    deploySubTab === 'pipeline' ||
    deploySubTab === 'server' ||
    (deploySubTab === 'deploy' && isAiEnabled && !aiFolded);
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
      <ViewBar
        label="Deploy"
        tabs={([
          { id: 'deploy', label: 'Terminal', icon: TerminalSquare, show: true },
          { id: 'pipeline', label: 'Git deploy', icon: GitBranch, show: isPipelineEnabled },
          { id: 'git', label: 'Git', icon: GitCommitHorizontal, show: true },
          { id: 'creators', label: 'Config creators', icon: FileCode, show: isCreatorsEnabled },
          { id: 'server', label: 'Server admin', icon: Server, show: isServerEnabled },
        ] as (ViewTab<DeploySubTab> & { show: boolean })[]).filter((t) => t.show)}
        active={deploySubTab}
        onChange={setDeploySubTab}
      />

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
            <div className="flex h-[26px] shrink-0 items-center gap-2 border-b border-border px-3 select-none">
              <span className="min-w-0 truncate text-xs text-text-secondary">
                {currentServer.connectionType === 'local' ? 'Local terminal' : `Terminal on ${currentServer.name}`}
                {(deploySubTab === 'pipeline' ? pipelineProjDir : runCwd) && (
                  <span className="font-mono text-text-muted"> · {deploySubTab === 'pipeline' ? pipelineProjDir : runCwd}</span>
                )}
              </span>
              <BranchLabel dir={deploySubTab === 'pipeline' ? pipelineProjDir : runCwd} className="max-w-[40%] shrink-0" />
              <button type="button" className="wb-icon-btn -mr-2 ml-auto" onClick={() => void runCommand('prefs.terminal')} title="Terminal settings" aria-label="Terminal settings"><Settings2 size={13} /></button>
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
              className="wb-split"
            />
          )}
  
          {deploySubTab === 'deploy' && isAiEnabled && aiFolded && (
            <button type="button" className="wb-folded" onClick={() => aiFoldedStore.set(false)} title="Open Ask AI" aria-label="Open Ask AI"><PanelRightOpen size={13} /><span>Ask AI</span></button>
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
                    <div className="border-b border-border shrink-0 select-none">
                      <div className="flex h-[25px] items-center gap-2 px-3 text-xs">
                        <p className="text-text-secondary whitespace-nowrap">Ask AI</p>
                        <span className="text-[12px] text-text-muted truncate font-mono min-w-0 flex-1 text-right" title={activeProjectPath}>
                          {activeProjectPath.split('/').filter(Boolean).pop() || activeProjectPath}
                        </span>
                        <button type="button" className="wb-icon-btn" onClick={() => setShowGroqKey((v) => !v)} aria-pressed={showGroqKey || !groqApiKey.trim()} title="Groq key and model" aria-label="Groq key and model"><SlidersHorizontal size={13} /></button>
                        <button type="button" className="wb-icon-btn -mr-1.5" onClick={() => aiFoldedStore.set(true)} title="Fold away" aria-label="Fold Ask AI away"><PanelRightClose size={13} /></button>
                      </div>
                      {(showGroqKey || !groqApiKey.trim()) && (
                        <div className="space-y-2 border-t border-border p-3">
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
                          <div className="border-b border-border pb-3 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[12px] font-semibold text-text-secondary">Background jobs</span>
                              <button type="button" onClick={loadBgJobs} className="text-[12px] text-text-muted hover:text-text-primary cursor-pointer">Refresh</button>
                            </div>
                            <div className="space-y-2 max-h-40 overflow-auto pr-1">
                              {bgJobs.map((job) => (
                                <div key={job.id} className="border-t border-border py-2 text-[12px]">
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
                            <p className="wb-note max-w-xs">Describe what you want done. You get a command to check, then run it in the terminal yourself.</p>
                            <div className="mt-3 w-full max-w-xs">
                              {['Show disk usage', 'Is nginx running?', 'Last 100 lines of syslog', 'What is using port 80?'].map((ex) => <button key={ex} type="button" onClick={() => setAiRequest(ex)} className="wb-list-row justify-center text-text-secondary hover:text-text-primary">{ex}</button>)}
                            </div>
                          </div>
                        )}
                        {deployChatMessages.map((m, i) => (
                          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                            <div
                              className={`max-w-[92%] px-3 py-2 text-xs leading-relaxed rounded-md ${
                                m.role === 'user'
                                  ? 'bg-bg-tertiary text-text-primary'
                                  : 'w-full text-text-primary'
                              }`}
                            >
                              {m.role === 'user' ? (
                                <div>{m.content}</div>
                              ) : (
                                <div className="space-y-3">
                                  <div className="select-text">
                                    {renderAssistantAnswer(m.content)}
                                  </div>
                                  {m.command?.trim() && (
                                    <div className="border-l-2 border-accent pl-2.5 space-y-1.5">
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
                            <div className="px-3 py-2 text-xs text-text-muted flex items-center gap-2">
                              <Loader2 size={13} className="animate-spin text-accent" />
                              Asking Groq…
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 border-t border-border p-2 mt-auto">
                        <div className="flex gap-1.5">
                          <Input size="sm" value={aiRequest} onChange={(e) => { setAiRequest(e.target.value); setAiError(null); }} onKeyDown={(e) => e.key === 'Enter' && sendDeployMessage()} placeholder="Rebuild the api service" aria-label="Describe what you want to do" />
                          <Button size="sm" variant="outline" onClick={sendDeployMessage} loading={aiSuggesting} disabled={!aiRequest.trim()}>Send</Button>
                        </div>
                        {aiError && <p role="alert" className="mt-2 text-xs text-error break-words select-text">{aiError}</p>}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Pipeline tab: Git-based deployment pipeline */}
              <div
                className="flex-grow flex flex-col min-h-0 overflow-auto"
                style={{ display: deploySubTab === 'pipeline' ? 'flex' : 'none' }}
              >
                <Section id="pipeline-form" title="Deploy from Git" note="Pulls a branch, installs what it needs, runs migrations and restarts the service.">
                  <Field label="Server">
                    <Select size="sm" value={currentServer.id} onChange={(val) => { const target = servers?.find((s) => s.id === val); if (target && onSelectServer) onSelectServer(target); }} options={servers?.map((s) => ({ value: s.id, label: s.name })) || []} />
                  </Field>
                  <Field label="Folder" htmlFor="pipeline-dir">
                    <Input size="sm" id="pipeline-dir" value={pipelineProjDir} onChange={(e) => { setPipelineProjDir(e.target.value); setTypedBranch(null); }} placeholder="/var/www/app" className="font-mono" />
                    {projectRepos.length > 0 && <Select value="" onChange={(val) => { if (val) { setPipelineProjDir(val); setTypedBranch(null); } }} size="sm" containerClassName="mt-1.5" options={[{ value: '', label: 'Use a linked project…' }, ...projectRepos.map((path) => ({ value: path, label: path.split('/').pop() || path }))]} />}
                  </Field>
                  <Field label="Branch" htmlFor="pipeline-branch" hint={checkedOut?.commit ? `No branch is checked out (commit ${checkedOut.commit}). Type the branch to deploy.` : checkedOut?.branch && pipelineBranch && checkedOut.branch !== pipelineBranch ? `The server is on ${checkedOut.branch}. Deploying merges ${pipelineBranch} into it.` : undefined}>
                    <Input size="sm" id="pipeline-branch" value={typedBranch ?? checkedOut?.branch ?? ''} onChange={(e) => setTypedBranch(e.target.value)} placeholder="Branch to deploy" className="font-mono" />
                  </Field>

                    {/* Dependency Installer */}
                    <Field label="Dependencies">
                      <Select
                        size="sm"
                        value={pipelineDepType}
                        onChange={(val) => setPipelineDepType(val as any)}
                        options={[
                          { value: 'auto', label: 'Detect automatically' },
                          { value: 'npm', label: 'npm ci (Node.js)' },
                          { value: 'pip', label: 'pip install -r requirements.txt (Python)' },
                          { value: 'none', label: 'Skip' }
                        ]}
                      />
                    </Field>

                    {/* Database Migrations */}
                    <Field label="Migrations">
                      <Select
                        size="sm"
                        value={pipelineMigType}
                        onChange={(val) => setPipelineMigType(val as any)}
                        options={[
                          { value: 'auto', label: 'Detect automatically' },
                          { value: 'npm', label: 'npm run migrate (Prisma, TypeORM)' },
                          { value: 'pip', label: 'python manage.py migrate (Django)' },
                          { value: 'none', label: 'Skip' }
                        ]}
                      />
                    </Field>

                    {/* Service Restart */}
                    <Field label="Restart">
                      <Select
                        size="sm"
                        value={pipelineRestartType}
                        onChange={(val) => setPipelineRestartType(val as any)}
                        options={[
                          { value: 'none', label: 'Don\'t restart anything' },
                          { value: 'pm2', label: 'PM2' },
                          { value: 'systemd', label: 'systemd (systemctl)' }
                        ]}
                      />
                    </Field>

                    {/* Service Name (PM2 / Systemd) */}
                    {pipelineRestartType !== 'none' && (
                      <Field label="Service name">
                        <Input
                          size="sm"
                          type="text"
                          value={pipelineServiceName}
                          onChange={(e) => setPipelineServiceName(e.target.value)}
                          placeholder="e.g. nginx or backend-api" className="font-mono"
                        />
                      </Field>
                    )}

                  <Field label="" hint={!isTerminalReady ? 'Waiting for the terminal to connect…' : deploying ? undefined : 'The output appears in the terminal on the left.'}>
                    <Button size="sm" onClick={handleStartDeployment} loading={deploying} disabled={!pipelineProjDir.trim() || !pipelineBranch || !isTerminalReady}>{deploying ? 'Deploying…' : <><Rocket size={12} />Deploy</>}</Button>
                  </Field>
                </Section>

                <Section id="pipeline-history" title="History" count={deployHistory.length || undefined} flush actions={<button type="button" onClick={fetchDeployHistory} className="wb-icon-btn" title="Reload" aria-label="Reload history"><RefreshCw size={12} /></button>}>
                  {deployHistory.length === 0 ? <p className="wb-note px-3">No deploys yet.</p> : deployHistory.map((item) => (
                    <div key={item.id}>
                      <div className="wb-list-row flex-wrap">
                        <Status tone={item.status === 'success' ? 'success' : 'error'}>{item.status === 'success' ? 'Succeeded' : 'Failed'}</Status>
                        <span className="truncate font-mono text-text-secondary">{item.branch}{item.commitHash && ` ${item.commitHash.slice(0, 7)}`}</span>
                        <span className="text-text-muted">{new Date(item.timestamp).toLocaleString()}</span>
                        <span className="end flex gap-1">
                          <Button variant="ghost" size="sm" aria-expanded={expandedDeployId === item.id} onClick={() => setExpandedDeployId(expandedDeployId === item.id ? null : item.id)}>Output</Button>
                          {item.status === 'success' && item.commitHash && <Button variant="outline" size="sm" onClick={() => handleRollback(item.commitHash)} disabled={deploying || !isTerminalReady} title="Check out this commit again and restart the service">Roll back</Button>}
                        </span>
                      </div>
                      {expandedDeployId === item.id && <pre className="max-h-48 select-text overflow-auto whitespace-pre-wrap border-y border-border bg-bg-secondary px-3 py-2 font-mono text-xs">{`$ ${item.triggeredCommand}\n\n${item.output || 'No output was recorded.'}`}</pre>}
                    </div>
                  ))}
                </Section>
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
