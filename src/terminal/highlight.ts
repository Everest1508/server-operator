import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';
import type { Palette } from './terminalPrefs';

export type TokenKind = 'command' | 'option' | 'string' | 'variable' | 'path' | 'number' | 'operator' | 'comment';
export interface Token { from: number; to: number; kind: TokenKind }

export const TOKEN_COLORS: Record<TokenKind, keyof Palette> = { command: 'green', option: 'cyan', string: 'yellow', variable: 'magenta', path: 'blue', number: 'brightMagenta', operator: 'brightRed', comment: 'brightBlack' };

/** Words after which the next word is a command too. */
const LEADS = /^(sudo|env|time|nohup|exec|command|builtin|xargs|watch|then|do|else|elif|if|while|until|!)$/;

/** Splits a shell command into the parts worth a colour. Plain words are left out. */
export function tokenize(line: string): Token[] {
  const out: Token[] = [];
  const add = (from: number, to: number, kind: TokenKind) => { if (to > from) out.push({ from, to, kind }); };
  let expectCommand = true;
  let lead = false;
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '#') { add(i, line.length, 'comment'); break; }
    if (/[|&;<>()]/.test(c)) {
      let j = i + 1;
      while (j < line.length && /[|&;<>()]/.test(line[j])) j++;
      const op = line.slice(i, j);
      add(i, j, 'operator');
      if (!/[<>]/.test(op)) { expectCommand = true; lead = false; }
      i = j;
      continue;
    }
    // One word, which may be made of several parts: --path="$HOME/a b"
    const start = i;
    const parts: Token[] = [];
    while (i < line.length && !/[\s|&;<>()]/.test(line[i])) {
      const from = i;
      const q = line[i];
      if (q === '\\') { i += 2; continue; }
      if (q === "'") {
        i = line.indexOf("'", i + 1);
        i = i < 0 ? line.length : i + 1;
        parts.push({ from, to: i, kind: 'string' });
      } else if (q === '"') {
        let piece = i++;
        while (i < line.length && line[i] !== '"') {
          const v = line[i] === '\\' ? null : /^\$(\{[^}]*\}?|\w+|[?$!#@*])/.exec(line.slice(i));
          if (v) { parts.push({ from: piece, to: i, kind: 'string' }, { from: i, to: i + v[0].length, kind: 'variable' }); i += v[0].length; piece = i; }
          else i += line[i] === '\\' ? 2 : 1;
        }
        i = Math.min(line.length, i + 1);
        parts.push({ from: piece, to: i, kind: 'string' });
      } else if (q === '$') {
        const v = /^\$(\{[^}]*\}?|\w+|[?$!#@*])/.exec(line.slice(i));
        if (!v) { i++; if (line[i] === '(') break; continue; }
        i += v[0].length;
        parts.push({ from, to: i, kind: 'variable' });
      } else i++;
    }
    i = Math.min(i, line.length);
    const word = line.slice(start, i);
    const assign = /^[A-Za-z_]\w*=/.exec(word);
    let kind: TokenKind | null = null;
    if (expectCommand && assign) add(start, start + assign[0].length - 1, 'variable');
    else if (expectCommand && lead && word.startsWith('-')) kind = 'option';
    else if (expectCommand) {
      kind = 'command';
      lead = LEADS.test(word);
      expectCommand = lead;
    } else if (/^-/.test(word)) kind = 'option';
    else if (/^\d+(\.\d+)?[a-z%]?$/i.test(word)) kind = 'number';
    else if (/^(~|\.{1,2}(\/|$)|\/)|\/|^[\w-]+\.[A-Za-z]\w*$/.test(word) && !/^\w+:\/\//.test(word)) kind = 'path';
    if (!kind) { parts.forEach((p) => add(p.from, p.to, p.kind)); continue; }
    let at = start;
    const stop = kind === 'option' && word.includes('=') ? start + word.indexOf('=') : i;
    for (const p of parts) { if (p.from > at) add(at, Math.min(p.from, stop), kind); add(p.from, p.to, p.kind); at = p.to; }
    if (at < stop) add(at, stop, kind);
  }
  return out;
}

/**
 * Colours the command while it is being typed, which bash cannot do by itself. The prompt ends in an invisible marker
 * (electron/shellInit.js); what is on screen after it is read back and coloured on top. Nothing is sent to the shell,
 * and text a shell or plugin has coloured already is left alone.
 */
export function attachHighlighter(term: Terminal, colors: () => Palette, enabled: () => boolean): { refresh: () => void; dispose: () => void } {
  let start: { marker: IMarker; x: number } | null = null;
  let current: IDecoration[] = [];
  let past: IDecoration[] = [];
  let last = '';
  /** The shell says when a command starts, so every line down to the cursor is known to be typed text. */
  let marksStart = false;

  const clear = (list: IDecoration[]) => list.forEach((d) => d.dispose());
  const stop = () => {
    // The finished command keeps its colours. They go when the line scrolls out of the history.
    past = [...past.filter((d) => !d.isDisposed), ...current];
    current = [];
    last = '';
    start = null;
  };

  const draw = () => {
    if (!start || !enabled() || term.buffer.active.type !== 'normal') return;
    const buffer = term.buffer.active;
    const cursorLine = buffer.baseY + buffer.cursorY;
    const first = start.marker.line;
    if (first < 0 || cursorLine < first) { clear(current); current = []; last = ''; return; }
    let text = '';
    const cells: { line: number; x: number; width: number; plain: boolean }[] = [];
    for (let line = first; line < buffer.length; line++) {
      const row = buffer.getLine(line);
      if (!row || (line > first && !row.isWrapped && !(marksStart && line <= cursorLine))) break;
      for (let x = line === first ? start.x : 0; x < term.cols; x++) {
        const cell = row.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || ' ';
        for (let k = 0; k < chars.length; k++) cells.push({ line, x, width: cell.getWidth(), plain: cell.isFgDefault() === true });
        text += chars;
      }
    }
    text = text.trimEnd();
    const key = `${first}:${start.x}:${term.cols}:${text}:${cells.slice(0, text.length).map((c) => (c.plain ? 1 : 0)).join('')}`;
    if (key === last) return;
    last = key;
    clear(current);
    current = [];
    const shades = colors();
    for (const t of tokenize(text)) {
      // A wrapped token is one piece per line.
      let i = t.from;
      while (i < t.to) {
        const { line, x } = cells[i];
        let end = i;
        while (end < t.to && cells[end].line === line && cells[end].plain === cells[i].plain) end++;
        const tail = cells[end - 1];
        if (cells[i].plain) {
          const marker = term.registerMarker(line - cursorLine);
          const d = marker && term.registerDecoration({ marker, x, width: tail.x + tail.width - x, foregroundColor: shades[TOKEN_COLORS[t.kind]], layer: 'top' });
          if (d) { d.onDispose(() => marker.dispose()); current.push(d); }
        }
        i = end;
      }
    }
  };

  const subscriptions = [
    term.parser.registerOscHandler(777, (data) => {
      // Drawn first: a command sent by a button can start before its text was ever on screen.
      if (data === 'i' || data.startsWith('i;')) { draw(); stop(); }
      else if (data === 'x') { marksStart = true; draw(); stop(); }
      else if (data === 'b') {
        clear(current);
        current = [];
        last = '';
        start?.marker.dispose();
        const marker = term.registerMarker(0);
        start = marker ? { marker, x: term.buffer.active.cursorX } : null;
      }
      return true;
    }),
    term.onWriteParsed(draw),
    // Enter hands the line to the program: from here on the text belongs to it.
    term.onData((d) => { if (start && /[\r\n]/.test(d) && !d.startsWith('\x1b[200~')) { draw(); stop(); } }),
    // A new width moves text to other lines; the colours cannot follow.
    term.onResize(() => { clear(past); clear(current); past = []; current = []; last = ''; }),
  ];
  return {
    refresh: () => { clear(current); clear(past); current = []; past = []; last = ''; draw(); },
    dispose: () => { subscriptions.forEach((s) => s.dispose()); clear(current); clear(past); },
  };
}
