import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { attachHighlighter } from '../terminal/highlight';
import { paletteFor, terminalPrefs } from '../terminal/terminalPrefs';
import { handleXtermClipboardKey } from './xtermClipboardKeys';

// Nerd Font names come after the regular fonts: the browser only falls back to them for glyphs the regular font
// lacks, so `eza --icons`, `lsd` and powerline prompts show their icons when a Nerd Font is installed.
export const TERMINAL_FONT =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "JetBrainsMono Nerd Font", "MesloLGS NF", "Hack Nerd Font", "FiraCode Nerd Font", "Symbols Nerd Font Mono", monospace';

const fontFor = (font: string) => (font ? `"${font.replace(/["\\]/g, '')}", ${TERMINAL_FONT}` : TERMINAL_FONT);

export interface TerminalHandle {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  dispose: () => void;
}

/**
 * Create an xterm with fit, search and clickable links, opened in `container` and kept fitted to it.
 * `onResize` gets the new size so the remote shell can be told; `onFindShortcut` fires on Cmd/Ctrl+F.
 */
export function createTerminal(
  container: HTMLElement,
  opts: {
    theme: ITheme;
    onData: (data: string) => void;
    onResize?: (cols: number, rows: number) => void;
    onFindShortcut?: () => void;
  },
): TerminalHandle {
  const prefs = terminalPrefs.get();
  const term = new Terminal({
    theme: opts.theme,
    fontSize: prefs.fontSize,
    fontFamily: fontFor(prefs.font),
    lineHeight: prefs.lineHeight,
    allowProposedApi: true, // the search add-on's match decorations need it
    scrollback: prefs.scrollback,
    cursorStyle: prefs.cursor,
    cursorWidth: 2,
    cursorBlink: prefs.cursorBlink,
    cursorInactiveStyle: 'outline',
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(
    new WebLinksAddon((event, uri) => {
      event.preventDefault();
      void window.serverOperator?.openUrl?.(uri);
    }),
  );
  // xterm takes one custom key handler: Cmd/Ctrl+F for search, then the copy/paste keys.
  term.attachCustomKeyEventHandler((e) => {
    if (opts.onFindShortcut && e.type === 'keydown' && (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      opts.onFindShortcut();
      return false;
    }
    return handleXtermClipboardKey(term, e);
  });
  term.open(container);
  term.onData(opts.onData);
  if (opts.onResize) term.onResize(({ cols, rows }) => opts.onResize?.(cols, rows));
  fit.fit();

  const highlighter = attachHighlighter(term, () => paletteFor(terminalPrefs.get()), () => terminalPrefs.get().highlight);
  const copySelection = () => { if (terminalPrefs.get().copyOnSelect && term.hasSelection()) void navigator.clipboard.writeText(term.getSelection()); };
  container.addEventListener('mouseup', copySelection);
  // Settings apply to terminals that are already open.
  const unsubscribe = terminalPrefs.subscribe(() => {
    const p = terminalPrefs.get();
    Object.assign(term.options, { fontSize: p.fontSize, fontFamily: fontFor(p.font), lineHeight: p.lineHeight, cursorStyle: p.cursor, cursorBlink: p.cursorBlink, scrollback: p.scrollback });
    if (container.offsetWidth > 0 && container.offsetHeight > 0) fit.fit();
    highlighter.refresh();
  });

  let raf: number | null = null;
  const ro = new ResizeObserver(() => {
    if (raf !== null) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      raf = null;
      // a hidden tab has no size; fitting it would shrink the shell to nothing
      if (container.offsetWidth > 0 && container.offsetHeight > 0) fit.fit();
    });
  });
  ro.observe(container);

  return {
    term,
    fit,
    search,
    dispose: () => {
      ro.disconnect();
      unsubscribe();
      container.removeEventListener('mouseup', copySelection);
      highlighter.dispose();
      term.dispose();
    },
  };
}
