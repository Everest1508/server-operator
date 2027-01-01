import type { ITheme } from '@xterm/xterm';
import { useMemo } from 'react';
import { cssVar, useThemeKey } from '../hooks/useAppTheme';
import { luminance, toHex } from '../utils/monacoSetup';
import { createStore, useStore } from '../workbench/store';

export const COLOR_KEYS = ['background', 'foreground', 'cursor', 'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;
export type Palette = Record<(typeof COLOR_KEYS)[number], string>;

const palette = (colors: string): Palette => Object.fromEntries(colors.split(' ').map((c, i) => [COLOR_KEYS[i], `#${c}`])) as Palette;

/** Background, text, cursor, then the sixteen terminal colours in the order of COLOR_KEYS. */
export const TERMINAL_THEMES: { id: string; name: string; colors: Palette }[] = [
  { id: 'dracula', name: 'Dracula', colors: palette('282a36 f8f8f2 f8f8f2 21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2 6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff') },
  { id: 'one-dark', name: 'One Dark', colors: palette('282c34 abb2bf 528bff 3f4451 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 d7dae0 7f848e f44747 b5e890 f0d399 8cc8ff de9cf0 7fd5e0 ffffff') },
  { id: 'tokyo-night', name: 'Tokyo Night', colors: palette('1a1b26 c0caf5 c0caf5 15161e f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff a9b1d6 565f89 ff899d b2e37d f0c27e 9ab8ff cbb2ff a4daff c0caf5') },
  { id: 'catppuccin', name: 'Catppuccin Mocha', colors: palette('1e1e2e cdd6f4 f5e0dc 45475a f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 bac2de 6c7086 f7a8bf bcebb8 fbebc8 aac9fb f8d5ee b2ebe1 ffffff') },
  { id: 'nord', name: 'Nord', colors: palette('2e3440 d8dee9 d8dee9 3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0 677691 d57780 b6d19f f4d9a0 97b5d4 c7a3c1 8fbcbb eceff4') },
  { id: 'gruvbox', name: 'Gruvbox', colors: palette('282828 ebdbb2 ebdbb2 3c3836 cc241d 98971a d79921 458588 b16286 689d6a a89984 928374 fb4934 b8bb26 fabd2f 83a598 d3869b 8ec07c ebdbb2') },
  { id: 'monokai', name: 'Monokai', colors: palette('272822 f8f8f2 f8f8f0 3e3d32 f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f8f8f2 75715e ff669d beed5f e6db74 8ae4f5 c5a3ff b9f5ec f9f8f5') },
  { id: 'night-owl', name: 'Night Owl', colors: palette('011627 d6deeb 80a4c2 1d3b53 ef5350 22da6e c5e478 82aaff c792ea 21c7a8 ffffff 637777 ff7a78 5cf09a ffeb95 a5c3ff dcb6f5 7fdbca ffffff') },
  { id: 'solarized-dark', name: 'Solarized Dark', colors: palette('002b36 93a1a1 93a1a1 073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 657b83 f0524f a3b800 d9a514 4ba6e5 e65a9f 47c2b8 fdf6e3') },
  { id: 'solarized-light', name: 'Solarized Light', colors: palette('fdf6e3 586e75 586e75 073642 dc322f 718200 9a7400 2176b5 c02a73 1f857d 93a1a1 839496 b82522 5c6b00 7d5e00 1a5f93 9e215e 176861 002b36') },
  { id: 'github-light', name: 'GitHub Light', colors: palette('ffffff 24292f 0969da 24292f cf222e 116329 7d4e00 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 633c01 218bff a475f9 3192aa 8c959f') },
  { id: 'contrast', name: 'High contrast', colors: palette('000000 ffffff ffff00 4d4d4d ff5c5c 3dff6e ffff4d 6ea8ff ff7dff 4dffff ffffff a6a6a6 ff8f8f 85ffa3 ffff99 a3c8ff ffb0ff a0ffff ffffff') },
];

const DARK_ANSI = palette('000000 000000 000000 3b4048 ff6b6b 7ee787 f2cc60 6cb6ff d2a8ff 56d4dd c9d1d9 6e7681 ff8f8f a5f3a0 ffdf80 9ccfff e2c5ff 86e9f0 ffffff');
const LIGHT_ANSI = palette('000000 000000 000000 24292f cf222e 116329 9a6700 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 7d4e00 218bff a475f9 3192aa 8c959f');

export interface TerminalPrefs {
  /** 'app' follows the app's theme, 'custom' uses `custom`, anything else is an id from TERMINAL_THEMES. */
  theme: string;
  custom: Palette | null;
  /** Empty: the built-in choice. */
  font: string;
  fontSize: number;
  lineHeight: number;
  cursor: 'bar' | 'block' | 'underline';
  cursorBlink: boolean;
  scrollback: number;
  copyOnSelect: boolean;
  /** Colour the command while it is typed. */
  highlight: boolean;
  /** See electron/shellInit.js. Applies to terminals opened later. */
  prompt: 'auto' | 'short' | 'full' | 'two' | 'off';
}
export const DEFAULT_TERMINAL_PREFS: TerminalPrefs = { theme: 'app', custom: null, font: '', fontSize: 13, lineHeight: 1.15, cursor: 'bar', cursorBlink: true, scrollback: 5000, copyOnSelect: false, highlight: true, prompt: 'auto' };

const between = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
export const terminalPrefs = createStore<TerminalPrefs>(DEFAULT_TERMINAL_PREFS, 'serop-terminal-prefs', (raw) => {
  const v = { ...DEFAULT_TERMINAL_PREFS, ...(raw && typeof raw === 'object' ? (raw as Partial<TerminalPrefs>) : {}) };
  return { ...v, fontSize: between(v.fontSize, 8, 32, 13), lineHeight: between(v.lineHeight, 1, 2, 1.15), scrollback: between(v.scrollback, 100, 100000, 5000) };
});
export const useTerminalPrefs = () => useStore(terminalPrefs);
export const updateTerminalPrefs = (patch: Partial<TerminalPrefs>) => terminalPrefs.set((p) => ({ ...p, ...patch }));

const hex = (name: string, fallback: string) => toHex(cssVar(name, fallback), fallback).slice(0, 7);
export function paletteFor(prefs: TerminalPrefs): Palette {
  if (prefs.theme === 'custom' && prefs.custom) return prefs.custom;
  const named = TERMINAL_THEMES.find((t) => t.id === prefs.theme);
  if (named) return named.colors;
  const foreground = hex('--color-text-primary', '#cccccc');
  return { ...(luminance(foreground) < 0.5 ? LIGHT_ANSI : DARK_ANSI), background: hex('--color-bg-primary', '#1e1e1e'), foreground, cursor: hex('--color-accent', '#0078d4') };
}

/** The terminal's colours, kept up to date with the app theme and the settings. */
export function useTerminalTheme(): ITheme {
  const appTheme = useThemeKey();
  const prefs = useTerminalPrefs();
  return useMemo(() => {
    const p = paletteFor(prefs);
    return { ...p, cursorAccent: p.background, selectionBackground: `${p.blue}55` };
  }, [appTheme, prefs.theme, prefs.custom]); // eslint-disable-line react-hooks/exhaustive-deps
}
