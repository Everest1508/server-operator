import { useEffect, useLayoutEffect, useRef, useState, type ElementType, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { createStore, useStore } from './store';
import { findCommand, formatKey, keyFor, runCommand } from './commands';

export interface MenuAction {
  label: string;
  icon?: ElementType;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  run: () => unknown;
}
export type MenuEntry = MenuAction | 'sep' | { heading: string };

const isAction = (e: MenuEntry): e is MenuAction => typeof e === 'object' && 'run' in e;

/** A menu entry for a registered command: same title, state, shortcut and handler everywhere it appears. */
export function commandEntry(id: string, over: Partial<MenuAction> = {}): MenuAction {
  const c = findCommand(id);
  return {
    label: c?.title ?? id,
    shortcut: c ? formatKey(keyFor(c)) : undefined,
    checked: c?.checked,
    disabled: !c || c.enabled === false,
    run: () => runCommand(id),
    ...over,
  };
}

interface MenuListProps {
  items: MenuEntry[];
  /** Top-left corner. The menu is moved as needed to stay inside the window. */
  at: { x: number; y: number; /** Right-align to x. */ alignEnd?: boolean };
  label: string;
  onClose: () => void;
  /** Left and right arrows, for menu bars. */
  onStep?: (step: 1 | -1) => void;
  /** Clicks inside this element are not "outside" clicks. */
  ignoreRef?: React.RefObject<HTMLElement | null>;
}

export function MenuList({ items, at, label, onClose, onStep, ignoreRef }: MenuListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const enabled = items.flatMap((it, i) => (isAction(it) && !it.disabled ? [i] : []));

  useLayoutEffect(() => {
    const el = ref.current!;
    const { offsetWidth: w, offsetHeight: h } = el;
    const left = at.alignEnd ? at.x - w : at.x;
    setPos({ left: Math.max(4, Math.min(left, window.innerWidth - w - 4)), top: Math.max(4, Math.min(at.y, window.innerHeight - h - 4)) });
  }, [at.x, at.y, at.alignEnd, items.length]);

  useEffect(() => {
    previous.current = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    // Give focus back, unless something the menu opened has already taken it.
    return () => {
      const now = document.activeElement;
      if (!now || now === document.body || now === ref.current) previous.current?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !ignoreRef?.current?.contains(t)) onClose();
    };
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', outside, true);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose, ignoreRef]);

  const choose = (item: MenuAction) => {
    // Focus goes back first, so Copy or Paste act on the field the user came from.
    previous.current?.focus?.({ preventScroll: true });
    onClose();
    void item.run();
  };

  const move = (step: number) => {
    if (!enabled.length) return;
    const i = enabled.indexOf(active);
    setActive(enabled[i < 0 ? (step > 0 ? 0 : enabled.length - 1) : (i + step + enabled.length) % enabled.length]);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const item = items[active];
    switch (e.key) {
      case 'ArrowDown': move(1); break;
      case 'ArrowUp': move(-1); break;
      case 'Home': setActive(enabled[0] ?? -1); break;
      case 'End': setActive(enabled[enabled.length - 1] ?? -1); break;
      case 'ArrowLeft': onStep?.(-1); break;
      case 'ArrowRight': onStep?.(1); break;
      case 'Enter':
      case ' ': if (item && isAction(item)) choose(item); break;
      case 'Tab':
      case 'Escape': onClose(); break;
      default: {
        if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
        const now = Date.now();
        typed.current = { text: (now - typed.current.at < 600 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
        const hit = enabled.find((i) => (items[i] as MenuAction).label.toLowerCase().startsWith(typed.current.text));
        if (hit !== undefined) setActive(hit);
      }
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const hasLead = items.some((it) => isAction(it) && (it.icon || it.checked !== undefined));

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      aria-activedescendant={active >= 0 ? `menu-item-${active}` : undefined}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
      className="wb-menu"
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, opacity: pos ? undefined : 0 /* not visibility: a hidden element cannot take focus */ }}
    >
      {items.map((it, i) => {
        if (it === 'sep') return <div key={i} role="separator" className="wb-menu-sep" />;
        if (!isAction(it)) return <div key={i} role="presentation" className="wb-menu-heading">{it.heading}</div>;
        const Icon = it.icon;
        return (
          <div
            key={i}
            id={`menu-item-${i}`}
            role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={it.checked}
            aria-disabled={it.disabled || undefined}
            data-active={active === i || undefined}
            data-danger={it.danger || undefined}
            className="wb-menu-item"
            onMouseMove={() => active !== i && setActive(it.disabled ? -1 : i)}
            onMouseLeave={() => setActive(-1)}
            onClick={() => !it.disabled && choose(it)}
          >
            {hasLead && <span className="wb-menu-lead">{it.checked ? <Check size={13} /> : Icon ? <Icon size={14} strokeWidth={1.75} /> : null}</span>}
            <span className="flex-1 truncate">{it.label}</span>
            {it.shortcut && <kbd>{it.shortcut}</kbd>}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

const menuStore = createStore<Omit<MenuListProps, 'onClose'> | null>(null);

/** Opens a menu at the pointer, or under the element for keyboard and button use. */
export function showMenu(e: ReactMouseEvent | HTMLElement, label: string, items: MenuEntry[]) {
  if (e instanceof HTMLElement) {
    const r = e.getBoundingClientRect();
    menuStore.set({ label, items, at: { x: r.right, y: r.bottom + 2, alignEnd: true } });
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  menuStore.set({ label, items, at: { x: e.clientX, y: e.clientY } });
}

const closeMenu = () => menuStore.set(null);
export function MenuHost() {
  const menu = useStore(menuStore);
  return menu ? <MenuList key={`${menu.label}:${menu.at.x}:${menu.at.y}`} {...menu} onClose={closeMenu} /> : null;
}
