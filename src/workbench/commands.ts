import { createStore, useStore } from './store';
import { logActivity } from './activityLog';

/** Where a shortcut is live. `global` overlaps every other scope; two different scopes never conflict. */
export type CommandScope = 'global' | 'files' | 'terminal';

export interface Command {
  id: string;
  title: string;
  category: string;
  /** Default shortcut, such as "Mod+Shift+P". Mod is Cmd on macOS and Ctrl elsewhere. */
  key?: string;
  scope?: CommandScope;
  /** False hides the command from the palette and disables its menu item and shortcut. Default true. */
  enabled?: boolean;
  /** For on/off commands: shown as a check mark in menus. */
  checked?: boolean;
  /** Extra words the palette matches. */
  keywords?: string;
  /** Not listed in the palette or the shortcut editor (menu-only entries). */
  hidden?: boolean;
  run: () => unknown;
}

export const isMac = window.serverOperator?.platform === 'darwin' || /Mac/.test(navigator.platform);

// --- Registry -------------------------------------------------------------------------------------------------
// Providers are functions, so titles, enablement and handlers are always read fresh and never go stale.

const providers = new Map<string, () => Command[]>();

export function provideCommands(name: string, get: () => Command[]): () => void {
  providers.set(name, get);
  return () => { if (providers.get(name) === get) providers.delete(name); };
}

export const getCommands = (): Command[] => [...providers.values()].flatMap((get) => get());
export const findCommand = (id: string) => getCommands().find((c) => c.id === id);

const recentStore = createStore<string[]>([], 'serop-recent-commands', (raw) =>
  Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
export const getRecentCommands = () => recentStore.get();

export async function runCommand(id: string, opts: { remember?: boolean } = {}): Promise<void> {
  const command = findCommand(id);
  if (!command || command.enabled === false) return;
  if (opts.remember) recentStore.set((prev) => [id, ...prev.filter((x) => x !== id)].slice(0, 8));
  try {
    await command.run();
  } catch (e) {
    logActivity('error', 'Command', `${command.title} failed`, e instanceof Error ? e.message : String(e));
  }
}

// --- Shortcuts ------------------------------------------------------------------------------------------------

/** Command id to shortcut. An empty string means the default was removed. */
const overridesStore = createStore<Record<string, string>>({}, 'serop-keybindings', (raw) =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
    : {});
export const useKeyOverrides = () => useStore(overridesStore);

export const keyFor = (c: Pick<Command, 'id' | 'key'>): string => overridesStore.get()[c.id] ?? c.key ?? '';
export const isKeyCustomised = (id: string) => id in overridesStore.get();

export function setKey(id: string, key: string | null) {
  overridesStore.set((prev) => {
    const next = { ...prev };
    if (key === null) delete next[id];
    else next[id] = key;
    return next;
  });
}
export const resetAllKeys = () => overridesStore.set({});

const NAMED_KEYS: Record<string, string> = {
  ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc',
};
// Physical keys, so Shift+` or Alt+1 reads the same on every layout and platform.
const CODE_KEYS: Record<string, string> = {
  Backquote: '`', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
};

/** A key event as "Mod+Shift+P". Empty while only modifiers are down. */
export function eventToKey(e: KeyboardEvent): string {
  if (['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Process'].includes(e.key)) return '';
  const digit = /^Digit(\d)$/.exec(e.code)?.[1];
  const letter = e.altKey || e.shiftKey ? /^Key([A-Z])$/.exec(e.code)?.[1] : undefined;
  const base = digit ?? CODE_KEYS[e.code] ?? NAMED_KEYS[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : letter ?? e.key);
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const extra = isMac ? e.ctrlKey : e.metaKey;
  return [mod && 'Mod', extra && (isMac ? 'Ctrl' : 'Meta'), e.altKey && 'Alt', e.shiftKey && 'Shift', base].filter(Boolean).join('+');
}

/** Shortcuts need a modifier, or a function key, so they never swallow typing. */
export const isUsableShortcut = (key: string) => /^(Mod|Ctrl|Meta|Alt)\+/.test(key) || /^(Shift\+)?F\d{1,2}$/.test(key);

export function formatKey(key: string): string {
  if (!key) return '';
  // Split on "+" but keep a literal "+" key.
  const parts = key.replace(/\+\+$/, '+Plus').split('+').map((p) => (p === 'Plus' ? '+' : p));
  if (!isMac) return parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)).join('+');
  const symbols: Record<string, string> = { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Left: '←', Right: '→', Up: '↑', Down: '↓' };
  return parts.map((p) => symbols[p] ?? p).join('');
}

export const shortcutLabel = (id: string): string => {
  const c = findCommand(id);
  return c ? formatKey(keyFor(c)) : '';
};

const overlaps = (a: CommandScope = 'global', b: CommandScope = 'global') => a === 'global' || b === 'global' || a === b;

/** Other commands that would fire on the same key in the same place. */
export function findConflicts(key: string, command: Pick<Command, 'id' | 'scope'>, all = getCommands()): Command[] {
  if (!key) return [];
  return all.filter((c) => c.id !== command.id && !c.hidden && keyFor(c) === key && overlaps(c.scope, command.scope));
}

/**
 * Off macOS a shell owns plain Ctrl+letter (Ctrl+R history, Ctrl+W delete word, Ctrl+P previous), so inside a terminal
 * only shortcuts a shell does not use reach the app.
 */
const reachesAppFromTerminal = (key: string) => isMac || !/^Mod\+[A-Z]$/.test(key);

let recording = false;
/** While the shortcut editor listens for a new key, no command may run. */
export const setRecordingShortcut = (on: boolean) => { recording = on; };

let activeScope: CommandScope = 'global';
export const setActiveScope = (scope: CommandScope) => { activeScope = scope; };

function onKeyDown(e: KeyboardEvent) {
  if (recording || e.isComposing || e.repeat && !/Arrow/.test(e.key)) return;
  const key = eventToKey(e);
  if (!key || !isUsableShortcut(key)) return;
  if ((e.target as HTMLElement | null)?.closest?.('.xterm') && !reachesAppFromTerminal(key)) return;
  // Some places save their own thing, such as edited table rows.
  if (key === 'Mod+S' && (e.target as HTMLElement | null)?.closest?.('[data-own-save]')) return;
  // A modal dialog owns the keyboard until it is closed.
  if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
  const matches = getCommands().filter((c) => c.enabled !== false && keyFor(c) === key && (!c.scope || c.scope === 'global' || c.scope === activeScope));
  // The more specific scope wins over a global command on the same key.
  const command = matches.find((c) => c.scope && c.scope !== 'global') ?? matches[0];
  if (!command) return;
  e.preventDefault();
  e.stopPropagation();
  void runCommand(command.id);
}

/** One listener for the whole app. Capture phase, so it runs before Monaco and view-level handlers. */
export function installKeyboard(): () => void {
  window.addEventListener('keydown', onKeyDown, true);
  return () => window.removeEventListener('keydown', onKeyDown, true);
}
