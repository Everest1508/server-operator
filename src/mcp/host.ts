/** Carries out what Claude asks for (electron/mcpTools.js), and asks the user before anything changes. */
import { dbApi, cellText } from '../database/dbApi';
import { fileApi, nameOf, parentOf, type Access } from '../explorer/fileApi';
import { SEROP_DIR, parseSeropShortcuts } from '../deploy/serop';
import type { ProxySettings, ServerConnection, ViewId } from '../types';
import { confirmDialog } from '../utils/confirm';
import { joinRemotePath } from '../utils/remotePath';
import { logActivity } from '../workbench/activityLog';
import { createStore } from '../workbench/store';

export interface McpContext {
  servers: ServerConnection[];
  currentServer: ServerConnection | null;
  proxy: ProxySettings;
  connect: (server: ServerConnection) => void;
  showView: (view: ViewId) => void;
  openFile: (path: string) => void;
}

/** Servers the user decided about. The others follow the rule in `mayUse`. */
export const mcpServers = createStore<Record<string, boolean>>({}, 'serop-mcp-servers', (raw) => (raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {}));
/** Production has to be switched on by hand. A shared project connection is not the user's to hand on. */
export const mayUse = (s: ServerConnection, chosen = mcpServers.get()) => !s.projectLock && s.id !== 'dummy' && (chosen[s.id] ?? !s.production);

export interface McpCall { id: string; at: number; tool: string; about: string; state: 'asking' | 'running' | 'done' | 'failed' | 'declined' }
/** What Claude did since the app started. */
export const mcpCalls = createStore<McpCall[]>([]);

class Refused extends Error {}
const MAX_TEXT = 40_000;
const end = (text: string) => (text.length > MAX_TEXT ? `[Only the last part is shown]\n${text.slice(-MAX_TEXT)}` : text);
const SECRET = /(^|\/)(\.env(\..+)?|\.netrc|\.pgpass|\.my\.cnf|\.npmrc|\.git-credentials|shadow|id_[a-z0-9]+|credentials(\..+)?|secrets?(\..+)?)$|\.(pem|key|p12|pfx|kdbx)$|\/\.(ssh|aws|gnupg|kube|docker)\//i;
/** Characters that show nothing or turn text around, which could hide part of a command from the user. */
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
const NAME = /^[\w][\w.-]*$/;

/** The path without `..`, so what the user is shown is what is opened. */
function tidy(path: string): string {
  const parts: string[] = [];
  for (const p of path.replace(/\\/g, '/').split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
  return /^[A-Za-z]:/.test(path) ? parts.join('/') : `${path.startsWith('~') ? '' : '/'}${parts.join('/')}`;
}

export function installMcp(context: () => McpContext): () => void {
  const cancelled = new Set<string>();
  // One question at a time, in the order they came.
  let queue: Promise<unknown> = Promise.resolve();

  const run = async (id: string, name: string, args: Record<string, unknown>, note: (patch: Partial<McpCall>) => void): Promise<string> => {
    const api = window.serverOperator;
    const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');
    const ctx = context();
    const usable = ctx.servers.filter((s) => mayUse(s));
    const server = () => {
      const wanted = text('server').toLowerCase();
      const hits = usable.filter((s) => s.name.toLowerCase() === wanted);
      if (hits.length === 1) return hits[0];
      if (hits.length > 1) throw new Error(`More than one server is called ${text('server')}. The user can rename one.`);
      throw new Error(ctx.servers.some((s) => s.name.toLowerCase() === wanted) ? `The user has not allowed you to use ${text('server')}. They can change that in Serop, Settings, Claude.` : `There is no server called ${text('server')}. Use list_servers.`);
    };
    const access = (s: ServerConnection): Access => ({ connection: s, proxy: ctx.proxy.enabled ? ctx.proxy : undefined });
    const home = (s: ServerConnection) => s.projectPath || s.cwd || '';
    const pathOf = (key: string, s: ServerConnection) => {
      const raw = text(key);
      if (!raw) { const h = home(s); if (!h) throw new Error(`Give the full path: ${s.name} has no project folder set.`); return h; }
      if (!/^(\/|~|[A-Za-z]:[\\/])/.test(raw)) throw new Error('Give the full path.');
      return tidy(raw);
    };
    const must = <T extends { ok: boolean; error?: string }>(r: T): T => { if (!r.ok) throw new Error(r.error || 'That did not work.'); return r; };

    /** Waits for the user. What is shown is exactly what will happen. */
    const ask = async (s: ServerConnection, title: string, message: string, confirmLabel: string) => {
      if (HIDDEN.test(title + message)) throw new Error('This contains invisible characters, so the user could not see what it does.');
      const turn = queue.then(async () => {
        if (cancelled.has(id)) return false;
        note({ state: 'asking' });
        void api.mcp?.('attention', { text: `${title} (${s.name})` });
        return confirmDialog(`Server: ${s.name}\n\n${message}`, { title: `Claude: ${title}`, confirmLabel, cancelLabel: "Don't allow", server: s });
      });
      queue = turn.catch(() => undefined);
      if (!(await turn) || cancelled.has(id)) throw new Refused('The user did not allow this.');
      note({ state: 'running' });
    };

    /** Runs in the background list, so the user sees it and can stop it. */
    const job = async (s: ServerConnection, label: string, cmd: string, cwd: string) => {
      const started = must(await api.deployStartBg!({ serverId: s.id, connection: s, proxy: ctx.proxy, name: `Claude: ${label}`, cmd, cwd: cwd || undefined }));
      return output(started.jobId!, 55);
    };
    const output = async (jobId: string, seconds: number) => {
      const until = Date.now() + seconds * 1000;
      for (;;) {
        const { job: j } = must(await api.deployStatus!({ jobId }));
        if (j.status !== 'running' || Date.now() > until) {
          const size = (await api.deployReadLog!({ jobId, maxBytes: 1 })).size ?? 0;
          const log = must(await api.deployReadLog!({ jobId, maxBytes: MAX_TEXT, offset: Math.max(0, size - MAX_TEXT) })).content ?? '';
          const state = j.status === 'running' ? `Still running. Ask again with job_output, job_id ${jobId}.` : j.status === 'finished' ? `Ended with exit code ${j.exitCode}.` : j.status === 'cancelled' ? 'The user stopped it.' : `Failed: ${j.error || 'unknown reason'}`;
          return `${state}\n\n${log}`;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
    };
    const commands = async (s: ServerConnection, project: string) => {
      const dir = joinRemotePath(project, SEROP_DIR);
      const list = await fileApi.list(access(s), dir);
      if (!list.ok) return [];
      const found: { name: string; file: string; command: string }[] = [];
      for (const f of (list.entries ?? []).filter((e) => !e.isDir && /\.serop$/i.test(e.name))) {
        const r = await fileApi.read(access(s), joinRemotePath(dir, f.name));
        if (r.ok) found.push(...parseSeropShortcuts(r.content ?? '').shortcuts.map((c) => ({ name: c.name, file: f.name, command: c.command })));
      }
      return found;
    };
    const container = async (s: ServerConnection) => {
      const wanted = text('container');
      const r = must(await api.getDockerPs({ connection: s, proxy: ctx.proxy }));
      const hit = ((r.containers ?? []) as { Names?: string }[]).find((c) => c.Names === wanted);
      if (!hit || !NAME.test(wanted)) throw new Error(`There is no container called ${wanted}. Use list_containers.`);
      return wanted;
    };

    switch (name) {
      case 'list_servers':
        if (!usable.length) return 'The user has not allowed any server yet. They can do that in Serop, Settings, Claude.';
        return JSON.stringify(usable.map((s) => ({ name: s.name, where: s.connectionType === 'local' ? 'this computer' : `${s.username}@${s.host}`, project_folder: home(s) || undefined, production: !!s.production, shown_in_serop: s.id === ctx.currentServer?.id })), null, 1);

      case 'list_files': {
        const s = server();
        const r = must(await fileApi.list(access(s), pathOf('path', s)));
        const all = r.entries ?? [];
        return `${r.dir}\n${all.slice(0, 1000).map((e) => `${e.isDir ? 'dir ' : 'file'} ${e.name}${e.isDir ? '' : ` ${e.size} bytes`}`).join('\n')}${all.length > 1000 ? `\n… and ${all.length - 1000} more` : ''}`;
      }
      case 'read_file': {
        const s = server();
        const path = pathOf('path', s);
        const inside = path === home(s) || path.startsWith(`${tidy(home(s) || '/nowhere')}/`);
        // On this computer only the project is open to reading; the rest is the user's own files.
        if (SECRET.test(path) || (s.connectionType === 'local' && !inside)) await ask(s, 'read a file', `${path}\n\n${SECRET.test(path) ? 'This kind of file often holds passwords or keys. Its text is sent to Claude.' : 'This file is outside the project. Its text is sent to Claude.'}`, 'Allow reading');
        const r = must(await fileApi.read(access(s), path));
        if (r.isBinary) throw new Error('This is not a text file.');
        return (r.content ?? '').length > MAX_TEXT * 5 ? `[Only the first part is shown]\n${r.content!.slice(0, MAX_TEXT * 5)}` : r.content ?? '';
      }
      case 'write_file': {
        const s = server();
        const path = pathOf('path', s);
        const content = typeof args.content === 'string' ? args.content : '';
        const folder = must(await fileApi.list(access(s), parentOf(path)));
        const old = folder.entries?.find((e) => e.name === nameOf(path));
        if (old?.isDir) throw new Error('There is a folder with this name.');
        const shown = content.length > 1500 ? `${content.slice(0, 1500)}\n… and ${(content.length - 1500).toLocaleString()} more characters` : content;
        await ask(s, old ? 'replace a file' : 'create a file', `${path}${old ? '\nThe old version goes to the trash.' : ''}\n\n${shown}`, old ? 'Replace' : 'Create');
        if (old) must(await fileApi.trash(access(s), [path]));
        must(await fileApi.write(access(s), { path, content }));
        window.dispatchEvent(new Event('serop-explorer-refresh'));
        return `Saved ${path}.`;
      }

      case 'list_containers': {
        const s = server();
        const r = must(await api.getDockerPs({ connection: s, proxy: ctx.proxy }));
        return JSON.stringify(((r.containers ?? []) as Record<string, string>[]).map((c) => ({ name: c.Names, image: c.Image, state: c.State, status: c.Status, ports: c.Ports || undefined })), null, 1);
      }
      case 'container_logs': {
        const s = server();
        const n = Math.min(2000, Math.max(1, Math.floor(Number(args.lines) || 200)));
        const r = must(await api.runCommand({ connection: s, command: `docker logs --tail ${n} ${await container(s)} 2>&1`, proxy: access(s).proxy }));
        return end(`${r.stdout ?? ''}${r.stderr ?? ''}`) || 'The log is empty.';
      }
      case 'container_action': {
        const s = server();
        const action = text('action');
        if (!['start', 'stop', 'restart'].includes(action)) throw new Error('The action is start, stop or restart.');
        const c = await container(s);
        await ask(s, `${action} a container`, c, action[0].toUpperCase() + action.slice(1));
        const r = must(await api.runCommand({ connection: s, command: `docker ${action} ${c} 2>&1`, proxy: access(s).proxy }));
        if (r.code) throw new Error(r.stdout || r.stderr || `docker ended with ${r.code}`);
        return `${c}: ${action} done.`;
      }

      case 'list_project_commands': {
        const s = server();
        const found = await commands(s, pathOf('project', s));
        return found.length ? JSON.stringify(found, null, 1) : 'This project has no saved commands.';
      }
      case 'run_project_command': {
        const s = server();
        const project = pathOf('project', s);
        const hits = (await commands(s, project)).filter((c) => c.name.toLowerCase() === text('name').toLowerCase());
        if (hits.length !== 1) throw new Error(hits.length ? 'More than one command has this name.' : 'There is no such command. Use list_project_commands.');
        await ask(s, `run “${hits[0].name}”`, `In ${project}\n\n${hits[0].command.split(' && ').join('\n')}`, 'Run');
        return job(s, hits[0].name, hits[0].command, project);
      }
      case 'run_command': {
        const s = server();
        const command = text('command');
        if (!command) throw new Error('There is no command.');
        // Longer than this and nobody reads it before pressing the button.
        if (command.length > 1500) throw new Error('This command is too long to check. Save it as a script with write_file and run that.');
        const folder = text('folder') || home(s) ? pathOf('folder', s) : '';
        await ask(s, 'run a command', `${folder ? `In ${folder}\n\n` : ''}${command}`, 'Run');
        return job(s, command.split('\n')[0].slice(0, 60), command, folder);
      }
      case 'job_output': {
        const r = must(await api.deployStatus!({ jobId: text('job_id') }));
        const s = ctx.servers.find((x) => x.id === r.job.serverId);
        // Only its own jobs: the user's may print what is not meant for it.
        if (!s || !mayUse(s) || !String(r.job.name).includes('Claude: ')) throw new Error('That is not one of your jobs.');
        return output(text('job_id'), 20);
      }

      case 'query_database': {
        const s = server();
        const sql = text('sql');
        if (!sql || sql.length > 1500) throw new Error(sql ? 'This SQL is too long to check.' : 'There is no SQL.');
        const open = await dbApi.overview(s.id);
        if (!open.ok) throw new Error(`No database is open for ${s.name}. Ask the user to open one in Serop, Database.`);
        await ask(s, 'run SQL', `On the database${open.current ? ` “${open.current}”` : ''} that is open now\n\n${sql}`, 'Run');
        const r = await dbApi.run(s.id, sql, 200);
        if (!r.ok) throw new Error(r.error);
        const parts = r.results.map((x) => (x.columns.length ? `${x.columns.map((c) => c.name).join('\t')}\n${x.rows.map((row) => row.map((v) => (v === null ? 'NULL' : cellText(v))).join('\t')).join('\n')}${x.more ? '\n… more rows, only 200 are shown' : ''}` : `${x.affected ?? 0} rows changed`));
        if (r.failed) parts.push(`Failed: ${r.failed.message}`);
        return end(parts.join('\n\n')) || 'Done.';
      }

      case 'show_in_serop': {
        const s = server();
        const view = (text('file') ? 'files' : text('screen')) as ViewId;
        if (!view) throw new Error('Say which screen or file.');
        if (s.id !== ctx.currentServer?.id) {
          ctx.connect(s);
          for (let i = 0; i < 75 && context().currentServer?.id !== s.id; i++) await new Promise((r) => setTimeout(r, 200));
          if (context().currentServer?.id !== s.id) throw new Error(`${s.name} could not be connected. The window says why.`);
        }
        context().showView(view);
        if (text('file')) context().openFile(pathOf('file', s));
        return 'It is shown in the Serop window.';
      }
      default: throw new Error(`Unknown tool: ${name}`);
    }
  };

  const onCall = async (e: Event) => {
    const { id, name, args } = (e as CustomEvent<{ id: string; name: string; args: Record<string, unknown> }>).detail;
    const about = ['server', 'command', 'name', 'container', 'path', 'sql', 'screen', 'file'].map((k) => args[k]).filter((v) => typeof v === 'string' && v).join(' · ').slice(0, 300);
    const note = (patch: Partial<McpCall>) => mcpCalls.set((all) => all.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    mcpCalls.set((all) => [{ id, at: Date.now(), tool: name, about, state: 'running' as const }, ...all].slice(0, 100));
    let result: { content: { type: 'text'; text: string }[]; isError?: boolean };
    try {
      result = { content: [{ type: 'text', text: await run(id, name, args, note) }] };
      note({ state: 'done' });
      logActivity('info', 'Claude', name, about);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      result = { content: [{ type: 'text', text }], isError: true };
      note({ state: err instanceof Refused ? 'declined' : 'failed' });
      logActivity(err instanceof Refused ? 'info' : 'warning', 'Claude', `${name}: ${err instanceof Refused ? 'not allowed' : 'failed'}`, `${about}\n${text}`);
    }
    cancelled.delete(id);
    void window.serverOperator?.mcp?.('result', { id, result });
  };
  const onCancel = (e: Event) => { cancelled.add((e as CustomEvent<{ id: string }>).detail.id); };
  window.addEventListener('mcp-call', onCall);
  window.addEventListener('mcp-cancel', onCancel);
  return () => { window.removeEventListener('mcp-call', onCall); window.removeEventListener('mcp-cancel', onCancel); };
}
