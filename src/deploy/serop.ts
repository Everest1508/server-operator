/** Reading and changing `.server-operator/*.serop` files, which hold a project's commands. */

export interface SeropShortcut {
  id: string;
  name: string;
  /** What is run: the lines joined with &&. */
  command: string;
  /** The lines as they are in the file, comments included. */
  body: string;
  /** First line, and the line after the last one. */
  start: number;
  end: number;
  /** Written as `Name = command` on one line. */
  inline: boolean;
}

export const SEROP_DIR = '.server-operator';

export const STARTER_SEROP_FILES = [
  {
    name: 'deploy.serop',
    content: `[Deploy app]
git pull
docker compose up -d --build

[Restart api]
docker compose restart api

[Quick logs]
docker compose logs --tail=100 api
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

export function buildSeropAgentPrompt(projectPath: string): string {
  const dir = `${projectPath.trim() || '.'}/${SEROP_DIR}`;
  return `Create command files for Server Operator in this project: ${projectPath.trim() || '.'}

Look at the project first (compose file, package.json, README) and only write commands it really has.

Create these files:

1) ${dir}/deploy.serop, for example:
${STARTER_SEROP_FILES[0].content.trim()}

2) ${dir}/ops.serop, for example:
${STARTER_SEROP_FILES[1].content.trim()}

Rules: [Name] starts a command. Each line under it is one shell command, and the next line only runs when the one before worked. No passwords or keys in these files.`;
}

const SECTION = /^\[([^\]]+)\]$/;
const isComment = (line: string) => !line || line.startsWith('#') || line.startsWith('//');

export function parseSeropShortcuts(content: string): { shortcuts: SeropShortcut[]; warning?: string } {
  const lines = content.split(/\r?\n/);
  const shortcuts: SeropShortcut[] = [];
  let open: { name: string; start: number; bodyStart: number; end: number; commands: string[] } | null = null;

  const add = (s: Omit<SeropShortcut, 'id'>) => shortcuts.push({ id: `shortcut-${shortcuts.length + 1}`, ...s });
  const close = () => {
    if (open?.commands.length) {
      add({ name: open.name, command: open.commands.join(' && '), body: lines.slice(open.bodyStart, open.end).join('\n'), start: open.start, end: open.end, inline: false });
    }
    open = null;
  };

  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (isComment(line)) return;

    const section = line.match(SECTION);
    if (section) {
      close();
      open = { name: section[1].trim(), start: i, bodyStart: i + 1, end: i + 1, commands: [] };
      return;
    }

    // Above the first [Name], `Name = command` is a command of its own. Below one it only is after an empty line and with
    // spaces around the =, which a shell assignment never has.
    const pair = !open
      ? line.match(/^([^:=]+?)\s*[:=]\s*(.+)$/)
      : open.commands.length && !lines[i - 1].trim() ? line.match(/^([A-Za-z][\w .()/-]*?)\s+=\s+(.+)$/) : null;
    if (pair) {
      close();
      add({ name: pair[1].trim(), command: pair[2].trim(), body: pair[2].trim(), start: i, end: i + 1, inline: true });
      return;
    }

    open ??= { name: `Shortcut ${shortcuts.length + 1}`, start: i, bodyStart: i, end: i, commands: [] };
    open.commands.push(line);
    open.end = i + 1;
  });
  close();

  return shortcuts.length ? { shortcuts } : { shortcuts, warning: 'No commands in this file yet.' };
}

/**
 * The file with one command added, replaced (`old`) or removed (`next` null). Everything else keeps its text. The result is
 * read back before it is returned: an edit that would change any other command is refused.
 */
export function editSerop(content: string, old: { name: string; command: string } | null, next: { name: string; body: string } | null): { content: string } | { error: string } {
  const before = parseSeropShortcuts(content).shortcuts;
  const target = old && before.find((s) => s.name === old.name && s.command === old.command);
  if (old && !target) return { error: 'This command was changed in the file in the meantime. Reload the list and try again.' };

  const name = next?.name.trim() ?? '';
  const body = next?.body.replace(/\r/g, '').replace(/^\s*\n|\s+$/g, '') ?? '';
  if (next) {
    if (!name || /[[\]\n]/.test(name)) return { error: 'Give the command a name without [ or ].' };
    const commands = body.split('\n').map((l) => l.trim()).filter((l) => !isComment(l));
    if (!commands.length) return { error: 'Write at least one command.' };
    if (commands.some((l) => SECTION.test(l))) return { error: 'A line in [brackets] starts a new command. Add that one separately.' };
    if (commands.some((l) => l.endsWith('\\') || /<<-?\s*['"]?\w+/.test(l))) return { error: 'Each line has to be a whole command. Put longer scripts in their own file and call that.' };
    if (before.some((s) => s !== target && s.name.toLowerCase() === name.toLowerCase())) return { error: `There is already a command called “${name}” in this file.` };
  }

  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content ? content.split(/\r?\n/) : [];
  const block = !next ? [] : target?.inline && !body.includes('\n') && !/[:=]/.test(name) ? [`${name} = ${body}`] : [`[${name}]`, ...body.split('\n')];
  if (target) {
    const rest = lines.slice(target.end);
    if (!next) while (rest.length && !rest[0].trim()) rest.shift();
    else if (block.length > 1 && rest[0]?.trim()) block.push('');
    lines.splice(target.start, lines.length, ...block, ...rest);
  } else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(...(lines.length ? [''] : []), ...block, '');
  }
  const result = lines.join(eol);

  const key = (s: { name: string; command: string }) => `${s.name}\n${s.command}`;
  const expected = before.map((s) => (s === target ? null : key(s)));
  const after = parseSeropShortcuts(result).shortcuts;
  const others = after.filter((s) => !next || s.name !== name);
  // "Shortcut 3" is only a position, so it may be counted differently afterwards.
  const plain = (k: string | null) => k?.replace(/^Shortcut \d+\n/, '\n');
  const same = JSON.stringify(others.map((s) => plain(key(s)))) === JSON.stringify(expected.filter((k) => k !== null).map(plain));
  if (!same || (next && after.length !== others.length + 1)) return { error: 'This change would affect other commands in the file. Open the file and edit it there.' };
  return { content: result };
}

const RISKY = /\brm\s+(-\w*\s+)*-\w*[rf]|\bdrop\s+(database|table|schema|user)\b|\btruncate\b|\bdelete\s+from\b|\bdropdb\b|\bdown\b.*\s(-v|--volumes)\b|\b(volume|system|image|container|builder)\s+(rm|prune)\b|\breset\s+--hard\b|\bgit\s+clean\b|\bpush\b.*(--force|\s-f)\b|\bmkfs|\bdd\s+.*of=|\b(shutdown|reboot|poweroff|halt)\b|\bmigrate\s+reset\b|--force-reset|\bflush(all|db)?\b|\bpg_restore\b.*--clean/i;
const RISKY_NAME = /\b(once|delete[sd]?|remove|apply|reset|wipe|drop|erase|restore)\b/i;
/** Whether to ask before running: it deletes or overwrites data, or its name says so. */
export const isRisky = (name: string, command: string) => RISKY.test(command) || RISKY_NAME.test(name);

/** A list of names kept per project, such as pinned commands. */
export function loadNames(prefix: string, project: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(`${prefix}:${project}`) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}
export function saveNames(prefix: string, project: string, names: string[]) {
  try { localStorage.setItem(`${prefix}:${project}`, JSON.stringify(names)); } catch { /* not kept */ }
}
