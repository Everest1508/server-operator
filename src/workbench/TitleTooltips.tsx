import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const DELAY = 450;

/**
 * Shows every `title` in the app's own style. The system's tooltip ignores the theme (white, large, in another font), so
 * the attribute is taken away while the pointer is on the element and put back when it leaves.
 */
export function TitleTooltips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; above: boolean } | null>(null);

  useEffect(() => {
    let current: { el: Element; text: string } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(timer);
      if (current && !current.el.hasAttribute('title')) current.el.setAttribute('title', current.text);
      current = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.('[title]');
      if (current && (e.target as Element).closest && current.el.contains(e.target as Node) && (!el || el === current.el)) return;
      end();
      const text = el?.getAttribute('title')?.trim();
      if (!el || !text || el.closest('.monaco-editor, svg')) return;
      el.removeAttribute('title');
      current = { el, text };
      timer = setTimeout(() => {
        const r = el.getBoundingClientRect();
        if (!el.isConnected || (!r.width && !r.height)) return;
        const above = r.bottom + 44 > window.innerHeight;
        // Wide things, such as a row, get it at the pointer; small ones centred under them.
        setTip({ text, x: r.width > 160 ? e.clientX : r.left + r.width / 2, y: above ? r.top - 6 : r.bottom + 6, above });
      }, DELAY);
    };
    window.addEventListener('pointerover', over);
    window.addEventListener('pointerdown', end, true);
    window.addEventListener('keydown', end, true);
    window.addEventListener('scroll', end, true);
    window.addEventListener('blur', end);
    document.documentElement.addEventListener('pointerleave', end);
    return () => {
      end();
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', end, true);
      window.removeEventListener('keydown', end, true);
      window.removeEventListener('scroll', end, true);
      window.removeEventListener('blur', end);
      document.documentElement.removeEventListener('pointerleave', end);
    };
  }, []);

  if (!tip) return null;
  return createPortal(
    <div
      role="tooltip"
      className="wb-tip"
      ref={(el) => {
        if (!el) return;
        const w = el.offsetWidth;
        el.style.left = `${Math.max(6, Math.min(tip.x - w / 2, window.innerWidth - w - 6))}px`;
        el.style.top = `${tip.above ? tip.y - el.offsetHeight : tip.y}px`;
      }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}

/**
 * Focus rings are for people moving by keyboard. The browser also shows them after a mouse click as soon as any key is
 * pressed, even Print Screen or Ctrl, so this keeps track of how focus really moved.
 */
export function installFocusMode(): () => void {
  const root = document.documentElement;
  const key = (e: KeyboardEvent) => { if (['Tab', 'F6', 'F10', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) root.dataset.focus = 'keyboard'; };
  const pointer = () => { root.dataset.focus = 'pointer'; };
  window.addEventListener('keydown', key, true);
  window.addEventListener('pointerdown', pointer, true);
  return () => {
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('pointerdown', pointer, true);
  };
}
