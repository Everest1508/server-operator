import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Message, Section, Status, SwitchField, type Tone } from '../components/ui/view';
import type { ServerConnection } from '../types';
import { useStore } from '../workbench/store';
import { mayUse, mcpCalls, mcpServers, type McpCall } from './host';

interface State { enabled: boolean; running: boolean; error: string; command: string; args: string[]; env: Record<string, string> }

const STATES: Record<McpCall['state'], [Tone, string]> = { asking: ['warning', 'Waiting for you'], running: ['accent', 'Running'], done: ['success', 'Done'], failed: ['error', 'Failed'], declined: ['muted', 'Not allowed'] };

function Copyable({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex max-w-[820px] items-start gap-2 rounded-md border border-border bg-bg-secondary p-2">
      <pre className="min-w-0 flex-1 select-text whitespace-pre-wrap break-all font-mono text-xs leading-[18px]">{text}</pre>
      <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

export function McpSettings({ servers }: { servers: ServerConnection[] }) {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = useStore(mcpServers);
  const calls = useStore(mcpCalls);
  useEffect(() => { void window.serverOperator?.mcp?.('state').then(setState); }, []);
  if (!state) return <div className="wb-page"><p className="wb-note p-3">This needs the desktop app.</p></div>;

  const windows = window.serverOperator?.platform === 'win32';
  const q = (s: string) => (windows ? `"${s}"` : `'${s.replace(/'/g, `'\\''`)}'`);
  const env = Object.entries(state.env);
  const code = `claude mcp add serop --scope user ${env.map(([k, v]) => `-e ${k}=${v}`).join(' ')} -- ${[state.command, ...state.args].map(q).join(' ')}`;
  const desktop = JSON.stringify({ mcpServers: { serop: { command: state.command, args: state.args, env: state.env } } }, null, 2);
  const list = servers.filter((s) => !s.projectLock && s.id !== 'dummy');

  return (
    <div className="wb-page">
      <Section id="mcp-on" title="Claude" note="Lets Claude on this computer look at your servers and do work on them through Serop. Serop has to be open.">
        <SwitchField label="Let Claude use Serop" checked={state.enabled} onChange={async (enabled) => { if (busy) return; setBusy(true); setState(await window.serverOperator!.mcp!('enable', { enabled })); setBusy(false); }}
          hint="Claude can look around by itself. Before it runs a command, changes a file or container, or queries a database, Serop shows you exactly what, and waits for your OK. What it reads is sent to Claude." />
        {state.error && <Message>{state.error}</Message>}
      </Section>
      {state.enabled && (
        <>
          <Section id="mcp-servers" title="Servers Claude may use" note="Production servers are off until you switch them on.">
            {list.map((s) => <SwitchField key={s.id} label={s.name} hint={s.production ? <span className="text-error">Production. Each action also asks for its name.</span> : undefined} checked={mayUse(s, chosen)} onChange={(on) => mcpServers.set((all) => ({ ...all, [s.id]: on }))} />)}
            {!list.length && <p className="wb-note">No servers yet.</p>}
          </Section>
          <Section id="mcp-connect" title="Connect Claude" note="Do this once. Passwords and keys stay in Serop.">
            <p className="text-text-secondary">Claude Code: run this in a terminal, then start a new session.</p>
            <Copyable text={code} />
            <p className="pt-2 text-text-secondary">Claude Desktop: Settings, Developer, Edit Config. Put this in the file and restart Claude.</p>
            <Copyable text={desktop} />
          </Section>
          <Section id="mcp-calls" title="What Claude did" count={calls.length || undefined} flush note="Since Serop was started.">
            {calls.map((c) => (
              <div key={c.id} className="wb-list-row select-text" title={c.about}>
                <span className="w-16 shrink-0 tabular-nums text-text-muted">{new Date(c.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
                <span className="w-44 shrink-0 truncate font-mono">{c.tool}</span>
                <span className="min-w-0 flex-1 truncate text-text-muted">{c.about}</span>
                <Status tone={STATES[c.state][0]}>{STATES[c.state][1]}</Status>
              </div>
            ))}
            {!calls.length && <p className="wb-note px-3">Nothing yet.</p>}
          </Section>
        </>
      )}
    </div>
  );
}
