import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { segments, type Entry, type Level } from '../utils/logParse';
import { saveText } from '../database/dbApi';
import { Status, type Tone } from '../components/ui/view';

const SHOW = 1500; // ponytail: no virtualised list, only the last 1500 matches are drawn
const LEVELS: { id: Level; label: string; tone: Tone }[] = [
  { id: 'error', label: 'Errors', tone: 'error' },
  { id: 'warn', label: 'Warnings', tone: 'warning' },
  { id: 'info', label: 'Info', tone: 'accent' },
  { id: 'debug', label: 'Debug', tone: 'muted' },
];
const ROW: Record<Level, string> = {
  error: 'border-error bg-error/10 text-text-primary',
  warn: 'border-warning bg-warning/5 text-text-primary',
  info: 'border-transparent text-text-primary',
  debug: 'border-transparent text-text-muted',
};

/** The same colour for the same source, everywhere. */
export const sourceColor = (src: string) => {
  let h = 0;
  for (const c of src) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 65% 62%)`;
};

const shortName = (src: string) => src.replace(/^\/var\/log\//, '');

export function countLevels(entries: Entry[]) {
  const counts = { error: 0, warn: 0 };
  for (const e of entries) if (e.level === 'error' || e.level === 'warn') counts[e.level]++;
  return counts;
}

export const saveLines = (entries: Entry[]) => saveText(
  entries.map((e) => `[${e.src}] ${[e.text, ...e.extra].join('\n')}`).join('\n'),
  `logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`,
);

export function LevelFilter({ levels, onChange, counts }: { levels: Record<Level, boolean>; onChange: (levels: Record<Level, boolean>) => void; counts: { error: number; warn: number } }) {
  return (
    <div role="group" aria-label="Levels" className="wb-segmented shrink-0">
      {LEVELS.map(({ id, label, tone }) => {
        const n = id === 'error' || id === 'warn' ? counts[id] : 0;
        return <button key={id} type="button" aria-pressed={levels[id]} onClick={() => onChange({ ...levels, [id]: !levels[id] })}><Status tone={levels[id] ? tone : 'muted'}>{label}{n > 0 && ` ${n}`}</Status></button>;
      })}
    </div>
  );
}

/** The lines. Follows new ones until the user scrolls up, and again once they are back at the end. */
export function LogRows({ entries, total, paused, search, showSource = true, onTrace, empty }: {
  /** The lines left after filtering. */
  entries: Entry[];
  /** How many there are before filtering. */
  total: number;
  paused: boolean;
  search: RegExp | null;
  showSource?: boolean;
  onTrace?: (value: string) => void;
  empty: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const [openIds, setOpenIds] = useState<Set<number>>(new Set());
  const shown = entries.slice(-SHOW);
  const toEnd = () => { if (list.current) list.current.scrollTop = list.current.scrollHeight; };
  useEffect(() => { if (follow && !paused) toEnd(); }, [entries, follow, paused]);
  const toggle = (id: number) => setOpenIds((o) => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; });

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={list} onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40); }} className="min-h-0 flex-1 select-text overflow-auto py-1 font-mono text-[12px] leading-[1.45]">
        {total === 0 && empty}
        {total > 0 && !shown.length && <p className="p-4 font-sans text-xs text-text-muted">Nothing matches the filters.</p>}
        {entries.length > SHOW && <p className="px-3 py-1 font-sans text-[12px] text-text-muted">Showing the latest {SHOW.toLocaleString()} of {entries.length.toLocaleString()} matching lines. Narrow the filters or save to a file to see all.</p>}
        {shown.map((e) => {
          const open = openIds.has(e.id);
          return (
            <div key={e.id} className={`flex gap-2 border-l-2 px-3 hover:bg-bg-tertiary/40 ${ROW[e.level]}`}>
              {showSource && <span className="w-24 shrink-0 select-none truncate" style={{ color: sourceColor(e.src) }} title={e.src}>{shortName(e.src)}</span>}
              <div className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                {e.extra.length > 0 && (
                  <button type="button" onClick={() => toggle(e.id)} aria-expanded={open} className="mr-1 inline-flex items-center align-middle text-text-muted hover:text-text-primary" title={open ? 'Hide the stack trace' : `Show ${e.extra.length} more lines`}>
                    {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                )}
                <Line text={e.text} re={search} onTrace={onTrace} />
                {e.extra.length > 0 && !open && <span className="text-text-muted"> (+{e.extra.length} lines)</span>}
                {open && e.extra.map((x, i) => <div key={i} className="text-text-secondary"><Line text={x} re={search} onTrace={onTrace} /></div>)}
              </div>
            </div>
          );
        })}
      </div>
      {!follow && total > 0 && <button type="button" onClick={() => { setFollow(true); toEnd(); }} className="absolute bottom-3 right-5 rounded-md bg-primary px-2.5 py-1 text-xs text-white shadow-md">Jump to latest</button>}
    </div>
  );
}

function Line({ text, re, onTrace }: { text: string; re: RegExp | null; onTrace?: (value: string) => void }) {
  return (
    <>
      {segments(text, re).map((s, i) => {
        const trace = onTrace && s.follow;
        return <span key={i} className={trace || !s.follow ? s.cls : s.cls?.replace('underline decoration-dotted', '')} onClick={trace ? () => onTrace(trace) : undefined} style={trace ? { cursor: 'pointer' } : undefined} title={trace ? 'Click to trace this across all sources' : undefined}>{s.text}</span>;
      })}
    </>
  );
}
