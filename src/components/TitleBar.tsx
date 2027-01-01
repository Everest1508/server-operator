import { useState, useEffect, useRef, useCallback } from 'react';
import { Minus, Square, Copy, X, ShieldAlert } from 'lucide-react';
import type { ServerConnection, ViewId } from '../types';
import { sendEditorAction } from './EditorArea';
import { MultiServerBar, type ServerTabSession } from './MultiServerBar';
import { ProfileMenu } from './ProfileMenu';
import { NotificationCenter } from './NotificationCenter';
import { MenuList, type MenuEntry } from '../workbench/Menu';
import { isMac } from '../workbench/commands';

export type EditCommand = 'copy' | 'cut' | 'paste' | 'pasteAndMatchStyle' | 'selectAll' | 'undo' | 'redo';

/**
 * Run copy/cut/paste/undo/redo/select-all on the focused element. Electron's native commands work everywhere,
 * including Monaco and the terminal; document.execCommand is only a fallback (Chromium blocks its paste).
 */
export function runEditCommand(command: EditCommand) {
  // Code editors keep their own history, which the browser's undo does not reach.
  if ((command === 'undo' || command === 'redo' || command === 'selectAll') && document.activeElement?.closest('.monaco-editor')) {
    sendEditorAction(command);
    return;
  }
  if (window.serverOperator?.editCommand) void window.serverOperator.editCommand(command);
  else document.execCommand(command === 'pasteAndMatchStyle' ? 'paste' : command);
}

export interface MenuBarMenu {
  id: string;
  label: string;
  /** Read each time the menu opens, so titles and states are current. */
  items: () => MenuEntry[];
}

interface TitleBarProps {
  menus: MenuBarMenu[];
  currentServer: ServerConnection | null;
  serverTabs?: ServerTabSession[];
  activeTabId?: string | null;
  onSelectTab?: (tab: ServerTabSession) => void;
  onCloseTab?: (tabId: string) => void;
  onOpenAddServer?: () => void;
  servers?: ServerConnection[];
  onSelectServer?: (server: ServerConnection) => void;
  onViewChange?: (view: ViewId) => void;
}

/** File, Edit, View... One tab stop; arrow keys move between menus, Alt or F10 jumps here. */
function MenuBar({ menus }: { menus: MenuBarMenu[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [focused, setFocused] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(null), []);
  const button = (i: number) => barRef.current?.querySelectorAll<HTMLElement>('[data-menu]')[i];

  useEffect(() => {
    if (isMac) return;
    // Alt pressed and released on its own, or F10, focuses the menu bar, as on Windows and Linux.
    let alone = false;
    const down = (e: KeyboardEvent) => {
      alone = e.key === 'Alt' && !e.repeat;
      if (e.key === 'F10' && !e.shiftKey) { e.preventDefault(); button(0)?.focus(); }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !alone || (e.target as HTMLElement | null)?.closest?.('.xterm')) return;
      e.preventDefault();
      button(0)?.focus();
    };
    const cancel = () => { alone = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('mousedown', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('mousedown', cancel);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  const step = (dir: 1 | -1, openNext: boolean) => {
    const i = (focused + dir + menus.length) % menus.length;
    setFocused(i);
    if (openNext) setOpen(menus[i].id);
    else button(i)?.focus();
  };

  const current = menus.find((m) => m.id === open);
  const rect = current && button(menus.indexOf(current))?.getBoundingClientRect();

  return (
    <div ref={barRef} role="menubar" aria-label="Application menu" className="wb-menubar">
      {menus.map((menu, i) => (
        <button
          key={menu.id}
          type="button"
          data-menu
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open === menu.id}
          tabIndex={focused === i ? 0 : -1}
          onMouseDown={(e) => e.preventDefault()} // keep focus where the cursor is, so Edit actions apply there
          onClick={() => { setFocused(i); setOpen(open === menu.id ? null : menu.id); }}
          // Once a menu is open, hovering a sibling switches to it, like a native menu bar.
          onMouseEnter={() => { if (open) { setFocused(i); setOpen(menu.id); } }}
          onFocus={() => setFocused(i)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') step(1, false);
            else if (e.key === 'ArrowLeft') step(-1, false);
            else if (e.key === 'ArrowDown') setOpen(menu.id);
            else if (e.key === 'Escape') e.currentTarget.blur();
            else return;
            e.preventDefault();
          }}
        >
          {menu.label}
        </button>
      ))}
      {current && rect && (
        <MenuList key={current.id} label={current.label} items={current.items()} at={{ x: rect.left, y: rect.bottom + 1 }} onClose={close} onStep={(d) => step(d, true)} ignoreRef={barRef} />
      )}
    </div>
  );
}

export function TitleBar({
  menus,
  currentServer,
  serverTabs = [],
  activeTabId = null,
  onSelectTab,
  onCloseTab,
  onOpenAddServer,
  servers = [],
  onSelectServer,
  onViewChange,
}: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const isElectron = !!window.serverOperator;

  // macOS has no native Edit menu here (see electron/main.js), so Cmd+C and friends are run by hand.
  useEffect(() => {
    if (!isMac) return;
    const onKey = (event: KeyboardEvent) => {
      // Monaco and the terminal handle some keys themselves (undo, select all) and mark them handled.
      if (!event.metaKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const inInput = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const run = (command: EditCommand) => {
        event.preventDefault();
        runEditCommand(command);
      };
      const key = event.key.toLowerCase();
      // Copy also works for text selected outside an input (logs, output, tables).
      if (key === 'c' && !event.shiftKey) {
        if (inInput || window.getSelection()?.toString()) run('copy');
        return;
      }
      if (!inInput) return;
      if (key === 'x') run('cut');
      else if (key === 'v') run(event.shiftKey && event.altKey ? 'pasteAndMatchStyle' : 'paste');
      else if (key === 'a') run('selectAll');
      else if (key === 'z') run(event.shiftKey ? 'redo' : 'undo');
      else if (key === 'y') run('redo');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!isElectron) return;
    const interval = setInterval(async () => {
      if (window.serverOperator?.isWindowMaximized) {
        const max = await window.serverOperator.isWindowMaximized();
        setIsMaximized(max);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isElectron]);

  const handleMinimize = () => {
    window.serverOperator?.minimizeWindow?.();
  };

  const handleMaximize = async () => {
    await window.serverOperator?.maximizeWindow?.();
    if (window.serverOperator?.isWindowMaximized) {
      const max = await window.serverOperator.isWindowMaximized();
      setIsMaximized(max);
    }
  };

  const handleClose = () => {
    window.serverOperator?.closeWindow?.();
  };

  const winBtn = 'w-11 h-full flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-bg-tertiary transition-colors';

  return (
    <div
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      className={`wb-titlebar ${isMac ? 'pl-[80px]' : 'pl-3'}`}
    >
      {/* Production server active: a red line across the window, so it is never mistaken for staging. */}
      {(currentServer?.production || currentServer?.color) && (
        <div aria-hidden className="absolute inset-x-0 bottom-[-1px] h-[2px] bg-error pointer-events-none" style={currentServer.color ? { background: currentServer.color } : undefined} />
      )}
      {/* Left: logo + menu bar */}
      <div className="flex items-center h-full flex-1 basis-0 min-w-fit" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <img src="logo.png" alt="" className="h-4 w-auto object-contain mr-2 shrink-0 pointer-events-none" />
        <MenuBar menus={menus} />
      </div>

      {/* Center: open server tabs */}
      <div className="flex items-center justify-center min-w-0 px-2">
        {onOpenAddServer ? (
          <MultiServerBar
            tabs={serverTabs}
            activeTabId={activeTabId}
            onSelectTab={onSelectTab || (() => {})}
            onCloseTab={onCloseTab || (() => {})}
            onOpenAddServer={onOpenAddServer}
            servers={servers}
            onSelectServer={onSelectServer}
          />
        ) : (
          <span className="text-xs font-semibold text-text-muted">Server Operator</span>
        )}
      </div>

      {/* Right: profile + window controls (Windows/Linux) */}
      <div className="flex items-center justify-end h-full flex-1 basis-0 min-w-fit" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        {currentServer?.production && (
          <span
            className="mr-2 flex items-center gap-1 px-2 py-0.5 rounded-md bg-error/15 text-error text-[12px] font-semibold"
            title={`${currentServer.name} is marked as production`}
          >
            <ShieldAlert size={12} />
            Production
          </span>
        )}
        <NotificationCenter />
        <div className="flex items-center h-full pr-2 pl-1">
          <ProfileMenu onViewChange={onViewChange} />
        </div>
        {!isMac && (
          <>
            <button type="button" onClick={handleMinimize} aria-label="Minimize" title="Minimize" className={winBtn}>
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={handleMaximize} aria-label={isMaximized ? 'Restore' : 'Maximize'} title={isMaximized ? 'Restore' : 'Maximize'} className={winBtn}>
              {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-2.5 h-2.5" />}
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close"
              title="Close"
              className="w-11 h-full flex items-center justify-center text-text-secondary hover:text-white hover:bg-error transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
