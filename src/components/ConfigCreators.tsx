import { useState, useRef, useEffect, type ReactNode } from 'react';
import { Copy, Plus, Trash2, FileCode, Box, Server, Shield, Loader2, Mic, Save, Square } from 'lucide-react';
import type { ServerConnection, ProxySettings } from '../types';
import { Select } from './Select';
import { loadProjectContext } from '../utils/loadProjectContext';

import { GroqModelSelect, loadGroqModel } from './GroqModelSelect';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Textarea } from './ui/Textarea';
import { Field, Message } from './ui/view';
import { fileApi, nameOf, parentOf } from '../explorer/fileApi';
import { saveFile } from '../explorer/dialogs';
import { confirmDialog, promptDialog } from '../utils/confirm';

const GROQ_API_KEY_STORAGE = 'server-operator:groq-api-key';
const GROQ_WHISPER_MODEL = 'whisper-large-v3-turbo';
const GROQ_TRANSCRIPTIONS_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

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

/** Free voice-to-text via Groq Whisper (works in Electron). Same API key as LLM. */
async function transcribeWithGroq(apiKey: string, audioBlob: Blob): Promise<{ text: string; error?: string }> {
  const form = new FormData();
  form.append('file', audioBlob, 'audio.webm');
  form.append('model', GROQ_WHISPER_MODEL);
  form.append('response_format', 'text');
  try {
    const res = await fetch(GROQ_TRANSCRIPTIONS_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey.trim()}` },
      body: form,
    });
    if (!res.ok) {
      const err = await res.text();
      return { text: '', error: err || `Groq transcription failed (${res.status})` };
    }
    const text = await res.text();
    return { text: (text || '').trim() };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { text: '', error: msg };
  }
}

/** Build system message with optional project context. */
function buildSystemMessage(
  configType: 'compose' | 'dockerfile' | 'nginx' | 'apache',
  contextText: string
): string {
  const typeDesc =
    configType === 'compose'
      ? 'docker-compose.yml (YAML, version 3.8, services with image/build, ports, env, volumes)'
      : configType === 'dockerfile'
        ? 'a Dockerfile (FROM, WORKDIR, COPY, RUN, EXPOSE, CMD)'
        : configType === 'nginx'
          ? 'nginx server block(s) (server { listen; server_name; root or proxy_pass; ssl if HTTPS })'
          : 'Apache 2.4 VirtualHost(s) (ServerName, DocumentRoot, Directory, SSLEngine if HTTPS)';
  let sys = `You are a DevOps assistant. Generate only the raw configuration file content. No markdown code fences, no explanation before or after. Output exactly what should be written to the file. Type: ${typeDesc}.`;
  if (contextText.trim()) {
    sys += `\n\nProject context (e.g. file tree or structure) the user is working with:\n${contextText.trim()}`;
  }
  return sys;
}

async function generateConfigWithGroq(
  apiKey: string,
  model: string,
  configType: 'compose' | 'dockerfile' | 'nginx' | 'apache',
  conversationMessages: Array<{ role: 'user' | 'assistant'; content: string }>,
  contextText: string
): Promise<{ content: string; error?: string }> {
  const systemContent = buildSystemMessage(configType, contextText);
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemContent },
    ...conversationMessages,
  ];
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: 2048,
      temperature: 0.3,
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    return { content: '', error: `Groq API: ${res.status} ${err}` };
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content?.trim() || '';
  const content = text.replace(/^```(?:yaml|yml|dockerfile|nginx|apache|conf)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  return { content, error: content ? undefined : 'No content returned' };
}

type CreatorTabId = 'compose' | 'dockerfile' | 'nginx' | 'apache';
type CreatorMode = 'form' | 'ai';

// ----- Docker Compose Creator -----
interface ComposeService {
  name: string;
  image: string;
  build: string;
  ports: string;
  env: string;
  volumes: string;
  restart: string;
}

function defaultComposeService(): ComposeService {
  return { name: '', image: '', build: '', ports: '', env: '', volumes: '', restart: 'unless-stopped' };
}

function generateCompose(services: ComposeService[]): string {
  const lines: string[] = ['services:'];
  for (const s of services) {
    if (!s.name.trim()) continue;
    lines.push(`  ${s.name.trim().replace(/[^a-z0-9_-]/gi, '_')}:`);
    if (s.image.trim()) lines.push(`    image: ${s.image.trim()}`);
    if (s.build.trim()) lines.push(`    build: ${s.build.trim()}`);
    if (s.ports.trim()) {
      const ports = s.ports.split(/[\n,]/).map((p) => p.trim()).filter(Boolean);
      if (ports.length === 1) lines.push(`    ports:\n      - "${ports[0]}"`);
      else if (ports.length > 1) {
        lines.push('    ports:');
        ports.forEach((p) => lines.push(`      - "${p}"`));
      }
    }
    if (s.env.trim()) {
      const envs = s.env.split('\n').map((e) => e.trim()).filter(Boolean);
      if (envs.length > 0) {
        lines.push('    environment:');
        envs.forEach((e) => lines.push(`      - ${e}`));
      }
    }
    if (s.volumes.trim()) {
      const vols = s.volumes.split('\n').map((v) => v.trim()).filter(Boolean);
      if (vols.length > 0) {
        lines.push('    volumes:');
        vols.forEach((v) => lines.push(`      - ${v}`));
      }
    }
    if (s.restart) lines.push(`    restart: ${s.restart}`);
    lines.push('');
  }
  return lines.join('\n');
}

// ----- Dockerfile Creator -----
interface DockerfileStep {
  type: 'FROM' | 'WORKDIR' | 'COPY' | 'ADD' | 'RUN' | 'ENV' | 'EXPOSE' | 'CMD' | 'ENTRYPOINT';
  value: string;
}

function generateDockerfile(steps: DockerfileStep[]): string {
  return steps.map((s) => (s.type === 'RUN' || s.type === 'CMD' || s.type === 'ENTRYPOINT' ? `${s.type} ${s.value}` : `${s.type} ${s.value}`)).join('\n');
}

// ----- NGINX Creator -----
interface NginxServer {
  type: 'http' | 'https';
  serverName: string;
  port: string;
  root: string;
  index: string;
  sslCert?: string;
  sslKey?: string;
  proxyPass?: string;
}

function generateNginx(servers: NginxServer[]): string {
  const lines: string[] = [];
  for (const s of servers) {
    lines.push('server {');
    lines.push(`    listen ${s.port}${s.type === 'https' ? ' ssl' : ''};`);
    lines.push(`    server_name ${s.serverName || '_'};`);
    if (s.type === 'https' && s.sslCert) {
      lines.push(`    ssl_certificate ${s.sslCert};`);
      if (s.sslKey) lines.push(`    ssl_certificate_key ${s.sslKey};`);
    }
    if (s.proxyPass) {
      lines.push('    location / {');
      lines.push(`        proxy_pass ${s.proxyPass};`);
      lines.push('        proxy_http_version 1.1;');
      lines.push('        proxy_set_header Host $host;');
      lines.push('        proxy_set_header X-Real-IP $remote_addr;');
      lines.push('    }');
    } else {
      lines.push(`    root ${s.root || '/var/www/html'};`);
      lines.push(`    index ${s.index || 'index.html'};`);
      lines.push('    location / { try_files $uri $uri/ =404; }');
    }
    lines.push('}');
    lines.push('');
  }
  return lines.join('\n');
}

// ----- Apache Creator -----
interface ApacheVhost {
  type: 'http' | 'https';
  serverName: string;
  documentRoot: string;
  port: string;
  sslCert?: string;
  sslKey?: string;
}

function generateApache(vhosts: ApacheVhost[]): string {
  const lines: string[] = [];
  for (const v of vhosts) {
    const docRoot = v.documentRoot || '/var/www/html';
    lines.push(`<VirtualHost *:${v.port}>`);
    lines.push(`    ServerName ${v.serverName || 'localhost'}`);
    lines.push(`    DocumentRoot ${docRoot}`);
    if (v.type === 'https') {
      lines.push('    SSLEngine on');
      if (v.sslCert) lines.push(`    SSLCertificateFile ${v.sslCert}`);
      if (v.sslKey) lines.push(`    SSLCertificateKeyFile ${v.sslKey}`);
    }
    lines.push(`    <Directory "${docRoot}">`);
    lines.push('        AllowOverride All');
    lines.push('        Require all granted');
    lines.push('    </Directory>');
    lines.push('</VirtualHost>');
    lines.push('');
  }
  return lines.join('\n');
}

// ----- Shared: copy to clipboard -----
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface ConfigCreatorsProps {
  currentServer?: ServerConnection | null;
  proxy?: ProxySettings;
  projectRepos?: string[];
  projectTreeListings?: Record<string, string>;
}

export function ConfigCreators({ currentServer = null, proxy, projectRepos = [] }: ConfigCreatorsProps) {
  const [activeTab, setActiveTab] = useState<CreatorTabId>('compose');
  const [mode, setMode] = useState<CreatorMode>('form');
  const [copied, setCopied] = useState(false);

  // AI (LLM) state: chat + context
  const [groqApiKey, setGroqApiKey] = useState(loadGroqApiKey);
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [contextText, setContextText] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [llmOutput, setLlmOutput] = useState<string | null>(null);
  const [groqModel, setGroqModel] = useState(loadGroqModel);
  const [contextCollapsed, setContextCollapsed] = useState(false);
  const [selectedProjectPath, setSelectedProjectPath] = useState('');
  const [loadingContext, setLoadingContext] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Resizable left/right split (left panel width in %)
  const [leftPanelPercent, setLeftPanelPercent] = useState(50);
  const [resizing, setResizing] = useState(false);
  const resizeStartRef = useRef({ x: 0, percent: 50 });

  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: MouseEvent) => {
      const delta = e.clientX - resizeStartRef.current.x;
      const container = document.querySelector('[data-config-creators-content]');
      const w = container?.getBoundingClientRect().width ?? 800;
      const deltaPercent = (delta / w) * 100;
      const next = Math.min(80, Math.max(20, resizeStartRef.current.percent + deltaPercent));
      setLeftPanelPercent(next);
      resizeStartRef.current = { x: e.clientX, percent: next };
    };
    const onUp = () => setResizing(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizing]);

  // Docker Compose state
  const [composeServices, setComposeServices] = useState<ComposeService[]>([defaultComposeService()]);

  // Dockerfile state
  const [dockerfileSteps, setDockerfileSteps] = useState<DockerfileStep[]>([
    { type: 'FROM', value: 'node:20-alpine' },
    { type: 'WORKDIR', value: '/app' },
    { type: 'COPY', value: 'package*.json .' },
    { type: 'RUN', value: 'npm ci --only=production' },
    { type: 'COPY', value: '. .' },
    { type: 'EXPOSE', value: '3000' },
    { type: 'CMD', value: '["node", "index.js"]' },
  ]);

  // NGINX state
  const [nginxServers, setNginxServers] = useState<NginxServer[]>([
    { type: 'http', serverName: 'localhost', port: '80', root: '/var/www/html', index: 'index.html' },
  ]);

  // Apache state
  const [apacheVhosts, setApacheVhosts] = useState<ApacheVhost[]>([
    { type: 'http', serverName: 'localhost', documentRoot: '/var/www/html', port: '80' },
  ]);

  const creatorTabs: { id: CreatorTabId; label: string; icon: typeof Box }[] = [
    { id: 'compose', label: 'Docker Compose', icon: Box },
    { id: 'dockerfile', label: 'Dockerfile', icon: FileCode },
    { id: 'nginx', label: 'NGINX', icon: Server },
    { id: 'apache', label: 'Apache 2.4', icon: Shield },
  ];

  let formGenerated = '';
  if (activeTab === 'compose') formGenerated = generateCompose(composeServices);
  else if (activeTab === 'dockerfile') formGenerated = generateDockerfile(dockerfileSteps);
  else if (activeTab === 'nginx') formGenerated = generateNginx(nginxServers);
  else if (activeTab === 'apache') formGenerated = generateApache(apacheVhosts);

  const generated = mode === 'ai' && llmOutput !== null ? llmOutput : formGenerated;

  const handleCopy = async () => {
    const ok = await copyToClipboard(generated);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2000);
  };

  const [saved, setSaved] = useState('');
  const [saveError, setSaveError] = useState('');
  const saveAs = async () => {
    if (!currentServer) return;
    const access = { connection: currentServer, proxy: proxy?.enabled ? proxy : undefined };
    const folder = (currentServer.projectPath || currentServer.cwd || '').replace(/\/+$/, '');
    const name = { compose: 'docker-compose.yml', dockerfile: 'Dockerfile', nginx: 'nginx.conf', apache: 'apache.conf' }[activeTab];
    const path = (await promptDialog({ title: `Save on ${currentServer.name}`, label: 'File', initial: folder ? `${folder}/${name}` : name, confirmLabel: 'Save' }))?.trim();
    if (!path) return;
    setSaved('');
    setSaveError('');
    const there = await fileApi.list(access, parentOf(path));
    if (!there.ok) { setSaveError(there.error || 'That folder could not be read.'); return; }
    if (there.entries?.some((e) => e.name === nameOf(path))) {
      if (!await confirmDialog(`${path} already exists.\n\nReplace it? The old one goes to the trash, so you can get it back.`, { title: 'Replace the file?', confirmLabel: 'Replace', server: currentServer })) return;
      const gone = await fileApi.trash(access, [path]);
      if (!gone.ok) { setSaveError(gone.error || 'The old file could not be moved to the trash.'); return; }
    }
    const r = await saveFile(access, { path, content: generated.endsWith('\n') ? generated : `${generated}\n` });
    if (r.ok) { setSaved(path); window.dispatchEvent(new Event('serop-explorer-refresh')); } else setSaveError(r.error || 'The file could not be saved.');
  };
  useEffect(() => { setSaved(''); }, [generated]);

  const handleSendMessage = async () => {
    const key = groqApiKey.trim();
    if (!key) {
      setAiError('Enter your Groq API key (same as in Deploy tab; get one at console.groq.com)');
      return;
    }
    const userContent = aiPrompt.trim();
    if (!userContent) {
      setAiError('Type or say what you want (e.g. "nginx and redis with port 6379 exposed")');
      return;
    }
    setAiError(null);
    setAiPrompt('');
    const newUserMessage = { role: 'user' as const, content: userContent };
    setChatMessages((prev) => [...prev, newUserMessage]);
    setAiLoading(true);
    try {
      const messagesForApi = [...chatMessages, newUserMessage];
      const { content, error } = await generateConfigWithGroq(key, groqModel, activeTab, messagesForApi, contextText);
      if (error) {
        setAiError(error);
        setChatMessages((prev) => prev.slice(0, -1));
        return;
      }
      saveGroqApiKey(key);
      setLlmOutput(content);
      setChatMessages((prev) => [...prev, { role: 'assistant', content }]);
    } finally {
      setAiLoading(false);
    }
  };

  const onSelectProjectForContext = async (projectPath: string) => {
    setSelectedProjectPath(projectPath);
    if (!projectPath || !currentServer || !window.serverOperator) {
      if (!projectPath) setContextText('');
      return;
    }
    setLoadingContext(true);
    setAiError(null);
    try {
      const { context, error } = await loadProjectContext(
        currentServer,
        projectPath,
        proxy?.enabled ? proxy : undefined,
        { listDir: window.serverOperator.listDir.bind(window.serverOperator), readFile: window.serverOperator.readFile.bind(window.serverOperator) }
      );
      if (error) {
        setAiError(error);
        return;
      }
      setContextText(context);
    } finally {
      setLoadingContext(false);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
    setIsListening(false);
  };

  const toggleVoiceInput = async () => {
    if (isListening) {
      stopRecording();
      return;
    }
    const key = groqApiKey.trim();
    if (!key) {
      setAiError('Enter your Groq API key above (same as for Generate). Free at console.groq.com');
      return;
    }
    setAiError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      chunksRef.current = [];
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stopRecording();
        const chunks = chunksRef.current;
        if (chunks.length === 0) {
          setAiError('No audio recorded. Try again and speak after clicking the mic.');
          return;
        }
        const blob = new Blob(chunks, { type: mime });
        setIsTranscribing(true);
        setAiError(null);
        const { text, error } = await transcribeWithGroq(key, blob);
        setIsTranscribing(false);
        if (error) {
          setAiError(error);
          return;
        }
        if (text) {
          setAiPrompt((prev) => (prev ? `${prev} ${text}` : text).trim());
          saveGroqApiKey(key);
        } else {
          setAiError('No speech detected. Try again and speak clearly.');
        }
      };
      recorder.start(1000);
      setIsListening(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAiError(/denied|permission/i.test(msg) ? 'Microphone access denied. Allow mic and try again.' : `Mic error: ${msg}`);
      stopRecording();
    }
  };

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current?.state !== 'inactive') mediaRecorderRef.current?.stop();
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
    };
  }, []);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="wb-panel-bar text-xs">
        <div role="tablist" aria-label="File to make" className="wb-segmented">
          {creatorTabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={activeTab === t.id} aria-pressed={activeTab === t.id} onClick={() => { setActiveTab(t.id); setLlmOutput(null); setAiError(null); setChatMessages([]); }}>{t.label}</button>)}
        </div>
        <div role="group" aria-label="How" className="wb-segmented ml-auto">
          <button type="button" aria-pressed={mode === 'form'} onClick={() => setMode('form')}>Form</button>
          <button type="button" aria-pressed={mode === 'ai'} onClick={() => setMode('ai')}>Write with AI</button>
        </div>
      </div>
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div
          data-config-creators-content
          className="flex flex-1 min-h-0 min-w-0"
        >
          {/* Left: form or AI */}
          <div
            style={{ width: `${leftPanelPercent}%`, minWidth: 240 }}
            className="flex flex-col min-h-0 overflow-auto shrink-0"
          >
            <div className="p-3 space-y-3">
            {mode === 'ai' ? (
              <div className="space-y-2">
                <Field label="Groq API key"><Input size="sm" type="password" value={groqApiKey} onChange={(e) => { setGroqApiKey(e.target.value); setAiError(null); }} onBlur={() => saveGroqApiKey(groqApiKey)} placeholder="gsk_… (kept on this computer)" aria-label="Groq API key" /></Field>
                <Field label="Model"><GroqModelSelect apiKey={groqApiKey} model={groqModel} onChange={setGroqModel} /></Field>
                <Field label="Project" hint={loadingContext ? 'Reading the project…' : !projectRepos.length ? 'To choose one, right-click its folder in the file explorer and add it as a project.' : 'Its file tree and deployment files are sent along.'}>
                  <Select size="sm" value={selectedProjectPath} onChange={onSelectProjectForContext} disabled={loadingContext || !projectRepos.length} options={[{ value: '', label: 'None' }, ...projectRepos.map((path) => ({ value: path, label: path.split('/').pop() || path }))]} />
                </Field>
                <button type="button" onClick={() => setContextCollapsed((c) => !c)} aria-expanded={!contextCollapsed} className="text-xs text-text-secondary hover:text-text-primary">{contextCollapsed ? 'Show what is sent' : 'Hide what is sent'}{contextText.trim() ? ` (${contextText.split('\n').filter(Boolean).length} lines)` : ''}</button>
                {!contextCollapsed && <Textarea size="sm" value={contextText} onChange={(e) => { setContextText(e.target.value); setAiError(null); }} placeholder="Nothing yet. Choose a project, or paste what the AI should know." aria-label="What is sent to the AI" rows={4} />}
                <div className="space-y-2 border-t border-border pt-3">
                  {chatMessages.map((m, i) => <div key={i} className={`select-text whitespace-pre-wrap break-words rounded-md px-3 py-2 text-xs ${m.role === 'user' ? 'ml-8 bg-bg-tertiary' : 'font-mono text-text-secondary'}`}>{m.content}</div>)}
                  {aiLoading && <p className="flex items-center gap-2 text-xs text-text-muted"><Loader2 size={13} className="animate-spin" />Writing…</p>}
                  <Textarea size="sm" rows={2} value={aiPrompt} onChange={(e) => { setAiPrompt(e.target.value); setAiError(null); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSendMessage(); } }} aria-label="What the file should do"
                    placeholder={activeTab === 'compose' ? 'Add redis, and nginx on port 8080' : activeTab === 'dockerfile' ? 'Node 20, npm ci, port 3000' : 'Send example.com to port 3000, with HTTPS'} />
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" onClick={() => void handleSendMessage()} loading={aiLoading} disabled={!aiPrompt.trim()}>Write it</Button>
                    <button type="button" onClick={toggleVoiceInput} disabled={isTranscribing} title={isListening ? 'Stop recording' : 'Say it instead'} aria-label={isListening ? 'Stop recording' : 'Say it instead'} className={`wb-icon-btn ${isListening ? '!text-error' : ''}`}>{isTranscribing ? <Loader2 size={13} className="animate-spin" /> : isListening ? <Square size={13} fill="currentColor" /> : <Mic size={13} />}</button>
                  </div>
                  {aiError && <Message>{aiError}</Message>}
                </div>
              </div>
            ) : (
              <>
                {activeTab === 'compose' && (
                  <>
                    {composeServices.map((v, i) => {
                      const set = (patch: Partial<ComposeService>) => setComposeServices((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <Block key={i} title={v.name || `Service ${i + 1}`} onRemove={composeServices.length > 1 ? () => setComposeServices((all) => all.filter((_, j) => j !== i)) : undefined}>
                          <TextField label="Name" value={v.name} onChange={(name) => set({ name })} placeholder="web" />
                          <TextField label="Image" value={v.image} onChange={(image) => set({ image })} placeholder="nginx:alpine" />
                          <TextField label="Or build from" value={v.build} onChange={(build) => set({ build })} placeholder="./frontend" />
                          <TextField label="Ports" value={v.ports} onChange={(ports) => set({ ports })} placeholder="8080:80, 8443:443" />
                          <TextField label="Variables" lines value={v.env} onChange={(env) => set({ env })} placeholder={'KEY=value\nOne per line'} />
                          <TextField label="Volumes" lines value={v.volumes} onChange={(volumes) => set({ volumes })} placeholder={'.:/app\nOne per line'} />
                          <Field label="Restart"><Select size="sm" value={v.restart || 'no'} onChange={(restart) => set({ restart })} options={[{ value: 'unless-stopped', label: 'Unless stopped by hand' }, { value: 'always', label: 'Always' }, { value: 'on-failure', label: 'Only after a failure' }, { value: 'no', label: 'Never' }]} /></Field>
                        </Block>
                      );
                    })}
                    <Button variant="outline" size="sm" onClick={() => setComposeServices((all) => [...all, defaultComposeService()])}><Plus size={13} />Add service</Button>
                  </>
                )}

                {activeTab === 'dockerfile' && (
                  <>
                    <div className="space-y-1.5">
                      {dockerfileSteps.map((v, i) => {
                        const set = (patch: Partial<DockerfileStep>) => setDockerfileSteps((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                        return (
                          <div key={i} className="flex items-center gap-1.5">
                            <Select size="sm" containerClassName="w-32 shrink-0" value={v.type} onChange={(type) => set({ type: type as DockerfileStep['type'] })} options={['FROM', 'WORKDIR', 'COPY', 'ADD', 'RUN', 'ENV', 'EXPOSE', 'CMD', 'ENTRYPOINT'].map((t) => ({ value: t, label: t }))} />
                            <div className="min-w-0 flex-1"><Input size="sm" className="font-mono" value={v.value} onChange={(e) => set({ value: e.target.value })} aria-label={`${v.type}, step ${i + 1}`} /></div>
                            <button type="button" className="wb-icon-btn" data-danger title="Remove" aria-label={`Remove step ${i + 1}`} onClick={() => setDockerfileSteps((all) => all.filter((_, j) => j !== i))}><Trash2 size={13} /></button>
                          </div>
                        );
                      })}
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setDockerfileSteps((all) => [...all, { type: 'RUN', value: '' }])}><Plus size={13} />Add step</Button>
                  </>
                )}

                {activeTab === 'nginx' && (
                  <>
                    {nginxServers.map((v, i) => {
                      const set = (patch: Partial<NginxServer>) => setNginxServers((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <Block key={i} title={v.serverName || `Site ${i + 1}`} onRemove={nginxServers.length > 1 ? () => setNginxServers((all) => all.filter((_, j) => j !== i)) : undefined}>
                          <TextField label="Domain" value={v.serverName} onChange={(serverName) => set({ serverName })} placeholder="example.com www.example.com" />
                          <Field label="Protocol"><Select size="sm" value={v.type} onChange={(type) => set({ type: type as 'http' | 'https', port: type === 'https' ? '443' : '80' })} options={[{ value: 'http', label: 'HTTP' }, { value: 'https', label: 'HTTPS' }]} /></Field>
                          <TextField label="Port" value={v.port} onChange={(port) => set({ port })} placeholder="80" />
                          <TextField label="Send to an app" value={v.proxyPass || ''} onChange={(proxyPass) => set({ proxyPass: proxyPass || undefined })} placeholder="http://localhost:3000" hint="Leave empty to serve files from a folder." />
                          {!v.proxyPass && <TextField label="Folder" value={v.root} onChange={(root) => set({ root })} placeholder="/var/www/html" />}
                          {v.type === 'https' && <TextField label="Certificate" value={v.sslCert || ''} onChange={(sslCert) => set({ sslCert: sslCert || undefined })} placeholder="/etc/letsencrypt/live/example.com/fullchain.pem" />}
                          {v.type === 'https' && <TextField label="Certificate key" value={v.sslKey || ''} onChange={(sslKey) => set({ sslKey: sslKey || undefined })} placeholder="/etc/letsencrypt/live/example.com/privkey.pem" />}
                        </Block>
                      );
                    })}
                    <Button variant="outline" size="sm" onClick={() => setNginxServers((all) => [...all, { type: 'http', serverName: '', port: '80', root: '/var/www/html', index: 'index.html' }])}><Plus size={13} />Add site</Button>
                  </>
                )}

                {activeTab === 'apache' && (
                  <>
                    {apacheVhosts.map((v, i) => {
                      const set = (patch: Partial<ApacheVhost>) => setApacheVhosts((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <Block key={i} title={v.serverName || `Site ${i + 1}`} onRemove={apacheVhosts.length > 1 ? () => setApacheVhosts((all) => all.filter((_, j) => j !== i)) : undefined}>
                          <TextField label="Domain" value={v.serverName} onChange={(serverName) => set({ serverName })} placeholder="example.com" />
                          <Field label="Protocol"><Select size="sm" value={v.type} onChange={(type) => set({ type: type as 'http' | 'https', port: type === 'https' ? '443' : '80' })} options={[{ value: 'http', label: 'HTTP (port 80)' }, { value: 'https', label: 'HTTPS (port 443)' }]} /></Field>
                          <TextField label="Folder" value={v.documentRoot} onChange={(documentRoot) => set({ documentRoot })} placeholder="/var/www/html" />
                          {v.type === 'https' && <TextField label="Certificate" value={v.sslCert || ''} onChange={(sslCert) => set({ sslCert: sslCert || undefined })} placeholder="/etc/letsencrypt/live/example.com/fullchain.pem" />}
                          {v.type === 'https' && <TextField label="Certificate key" value={v.sslKey || ''} onChange={(sslKey) => set({ sslKey: sslKey || undefined })} placeholder="/etc/letsencrypt/live/example.com/privkey.pem" />}
                        </Block>
                      );
                    })}
                    <Button variant="outline" size="sm" onClick={() => setApacheVhosts((all) => [...all, { type: 'http', serverName: '', documentRoot: '/var/www/html', port: '80' }])}><Plus size={13} />Add site</Button>
                  </>
                )}
              </>
            )}
            </div>
          </div>

          {/* Resize handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-valuenow={leftPanelPercent}
            onMouseDown={(e) => {
              e.preventDefault();
              resizeStartRef.current = { x: e.clientX, percent: leftPanelPercent };
              setResizing(true);
            }}
            className="wb-split"
          />

          {/* Right: generated output */}
          <div
            style={{ width: `${100 - leftPanelPercent}%`, minWidth: 280 }}
            className="flex min-h-0 flex-1 flex-col"
          >
              <div className="flex h-[30px] shrink-0 items-center justify-between border-b border-border pl-3 pr-1.5 text-xs text-text-secondary">
                {mode === 'ai' && llmOutput !== null ? 'Written by AI' : 'Result'}
                <span className="flex items-center gap-1">
                  {saved && <span role="status" className="truncate text-text-muted" title={saved}>Saved</span>}
                  <Button variant="ghost" size="sm" onClick={handleCopy} disabled={!generated}><Copy size={12} />{copied ? 'Copied' : 'Copy'}</Button>
                  {currentServer && <Button size="sm" onClick={() => void saveAs()} disabled={!generated.trim()}><Save size={12} />Save as file…</Button>}
                </span>
              </div>
              {saveError && <div className="p-2"><Message>{saveError}</Message></div>}
              <pre className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-xs text-text-primary">
                {generated || (mode === 'ai' ? 'Describe what you want, then Generate.' : 'Fill in the form and the file appears here.')}
              </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

/** One service or site of the file. */
function Block({ title, onRemove, children }: { title: string; onRemove?: () => void; children: ReactNode }) {
  return (
    <fieldset className="space-y-1.5 border-b border-border pb-3">
      <legend className="float-left text-xs font-medium">{title}</legend>
      <div className="flex h-6 justify-end">{onRemove && <button type="button" className="wb-icon-btn" data-danger title="Remove" aria-label={`Remove ${title}`} onClick={onRemove}><Trash2 size={13} /></button>}</div>
      {children}
    </fieldset>
  );
}

function TextField({ label, value, onChange, placeholder, hint, lines }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; hint?: string; lines?: boolean }) {
  return (
    <Field label={label} hint={hint}>
      {lines ? <Textarea size="sm" className="!min-h-12" rows={2} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        : <Input size="sm" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />}
    </Field>
  );
}
