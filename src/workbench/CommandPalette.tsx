import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import { createStore, useStore } from './store';
import { formatKey, getCommands, getRecentCommands, keyFor, runCommand, type Command } from './commands';
import { fuzzyMatch } from '../utils/fuzzyMatch';

/** null when closed, otherwise the text to start with. */
const paletteStore = createStore<string | null>(null);
export const openPalette = (query = '') => paletteStore.set(query);

interface Row {
  command: Command;
  positions: number[];
  group: string;
}

function Highlight({ text, positions, offset = 0 }: { text: string; positions: number[]; offset?: number }) {
  const hit = new Set(positions.map((p) => p - offset));
  return <>{[...text].map((ch, i) => (hit.has(i) ? <mark key={i}>{ch}</mark> : ch))}</>;
}

function rank(query: string, commands: Command[], context: string | null): Row[] {
  const live = commands.filter((c) => !c.hidden && c.enabled !== false);
  if (!query.trim()) {
    const recent = getRecentCommands().flatMap((id) => live.find((c) => c.id === id) ?? []).slice(0, 5);
    const used = new Set(recent.map((c) => c.id));
    const here = live.filter((c) => context && c.category === context && !used.has(c.id));
    here.forEach((c) => used.add(c.id));
    const rest = live.filter((c) => !used.has(c.id)).sort((a, b) => a.category.localeCompare(b.category));
    return [
      ...recent.map((command) => ({ command, positions: [], group: 'Recently used' })),
      ...here.map((command) => ({ command, positions: [], group: `For ${context}` })),
      ...rest.map((command) => ({ command, positions: [], group: command.category })),
    ];
  }
  return live
    .flatMap((command) => {
      const label = `${command.category}: ${command.title}`;
      const titleStart = command.category.length + 2;
      const title = fuzzyMatch(query, command.title);
      if (title) return [{ command, positions: title.positions.map((p) => p + titleStart), group: '', score: title.score + 20 + (command.category === context ? 5 : 0) }];
      const full = fuzzyMatch(query, label);
      if (full) return [{ command, positions: full.positions, group: '', score: full.score }];
      const words = command.keywords && fuzzyMatch(query, command.keywords);
      return words ? [{ command, positions: [], group: '', score: words.score - 30 }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 80);
}

export function CommandPalette({ context }: { context: string | null }) {
  const initial = useStore(paletteStore);
  return initial === null ? null : <PaletteDialog initial={initial} context={context} />;
}

function PaletteDialog({ initial, context }: { initial: string; context: string | null }) {
  const [query, setQuery] = useState(initial);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const previous = useRef(document.activeElement as HTMLElement | null);
  const commands = useMemo(() => getCommands(), []);
  const rows = useMemo(() => rank(query, commands, context), [query, commands, context]);

  const close = () => paletteStore.set(null);
  useEffect(() => () => {
    const now = document.activeElement;
    if (!now || now === document.body) previous.current?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (row: Row | undefined) => {
    if (!row) return;
    previous.current?.focus?.({ preventScroll: true });
    close();
    void runCommand(row.command.id, { remember: true });
  };

  return createPortal(
    <div className="wb-palette-layer" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="wb-palette"
        onKeyDown={(e) => {
          const last = rows.length - 1;
          const page = 8;
          const to: Record<string, number> = {
            ArrowDown: active >= last ? 0 : active + 1,
            ArrowUp: active <= 0 ? last : active - 1,
            PageDown: Math.min(last, active + page),
            PageUp: Math.max(0, active - page),
          };
          if (e.key in to) setActive(Math.max(0, to[e.key]));
          else if (e.key === 'Enter') choose(rows[active]);
          else if (e.key === 'Escape') close();
          else if (e.key !== 'Tab') return; // Tab stays in the field: the list is driven from here
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div className="wb-palette-field">
          <ChevronRight size={15} aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            placeholder="Type a command"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-autocomplete="list"
            aria-activedescendant={rows[active] ? `palette-${active}` : undefined}
            aria-label="Command"
            spellCheck={false}
          />
        </div>
        <div ref={listRef} id="palette-list" role="listbox" aria-label="Commands" className="wb-palette-list">
          {rows.map((row, i) => {
            const { command: c } = row;
            const key = formatKey(keyFor(c));
            return (
              <div key={c.id} role="presentation">
                {row.group && row.group !== rows[i - 1]?.group && <div role="presentation" className="wb-menu-heading">{row.group}</div>}
                <div
                  id={`palette-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={i === active}
                  className="wb-palette-row"
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => choose(row)}
                >
                  <span className="truncate flex-1">
                    <span className="text-text-muted"><Highlight text={`${c.category}: `} positions={row.positions} /></span>
                    <Highlight text={c.title} positions={row.positions} offset={c.category.length + 2} />
                  </span>
                  {key && <kbd>{key}</kbd>}
                </div>
              </div>
            );
          })}
          {rows.length === 0 && <p className="wb-palette-empty">No command matches “{query}”.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
