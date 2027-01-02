import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { MonthGrid, TimeField } from '../components/DateTimePicker';
import { checkValue, isoDate, isoTime, joinDate, splitDate, toDay, zoneOf, type ColumnType } from './types';

interface Props {
  of?: ColumnType;
  /** The type as the database writes it. */
  type?: string;
  nullable?: boolean;
  label: string;
  text: string;
  /** Opened by typing, so the list starts filtered by it. */
  typed: boolean;
  onText: (text: string) => void;
  /** Keeps the value (null: NULL) and moves on. */
  onDone: (text: string | null, move?: [number, number]) => void;
  onCancel: () => void;
}

const WORDS: Record<string, string> = { '1': 'true', '0': 'false' };

/** A text box in the cell, and under it what helps for this type: a list, a calendar, a clock, or only a hint. */
export function CellEditor({ of, type, nullable, label, text, typed, onText, ...on }: Props) {
  // Closing moves the focus, which would count as leaving the cell and keep the text after all.
  const ended = useRef(false);
  const once = <A extends unknown[]>(work: (...args: A) => void) => (...args: A) => { if (!ended.current) { ended.current = true; work(...args); } };
  const onDone = once(on.onDone);
  const onCancel = once(on.onCancel);
  const input = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [query, setQuery] = useState(typed ? text : '');
  const kind = of?.kind;

  const options = kind && 'options' in kind ? kind.options : null;
  const shown = options?.filter((o) => [o, kind!.name === 'bit' ? WORDS[o] : o].some((w) => w.toLowerCase().startsWith(query.trim().toLowerCase())));
  const chosen = shown?.find((o) => o === text) ?? (query && shown?.length ? shown[0] : undefined);
  const problem = of && checkValue(of, chosen ?? text);
  /** What leaving the cell keeps: a word that is only half typed becomes the option it can only be. */
  const result = () => (options && query && !options.includes(text) && shown?.length === 1 ? shown[0] : text);

  const isDate = kind?.name === 'date' || kind?.name === 'datetime';
  const parts = isDate ? splitDate(text) : null;
  const day = parts && toDay(parts.date);
  const [month, setMonth] = useState(() => day ?? new Date());
  const dayKey = day ? isoDate(day) : '';
  useEffect(() => { if (day) setMonth(day); }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const clock = kind?.name === 'datetime' ? parts?.time || '00:00:00' : kind?.name === 'time' ? text.match(/^\d{1,2}:\d{2}(:\d{2})?/)?.[0] ?? '00:00:00' : null;
  const [h, m, s = 0] = clock?.split(':').map(Number) ?? [];
  const setClock = (next: number[]) => {
    const time = next.map((n) => String(n).padStart(2, '0')).join(':');
    if (kind?.name === 'time') onText(time + text.replace(/^\d{1,2}:\d{2}(:\d{2})?/, ''));
    else onText(joinDate({ ...(parts ?? { date: isoDate(new Date()), gap: ' ', rest: '' }), time }));
  };
  const pickDay = (d: Date) => {
    onText(joinDate({ ...(parts ?? { gap: ' ', time: kind?.name === 'datetime' ? '00:00:00' : '', rest: '' }), date: isoDate(d) }));
    input.current?.focus();
  };
  const now = () => {
    const d = new Date();
    onText(kind?.name === 'date' ? isoDate(d) : kind?.name === 'time' ? isoTime(d) : `${isoDate(d)} ${isoTime(d)}${kind?.name === 'datetime' && kind.zone ? zoneOf(d) : ''}`);
    input.current?.focus();
  };

  useEffect(() => { input.current?.focus(); if (!typed) input.current?.select(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const place = () => {
      const cell = input.current?.getBoundingClientRect();
      const box = pop.current;
      if (!cell || !box) return;
      const below = cell.bottom + 3 + box.offsetHeight <= window.innerHeight - 4;
      setPos({ left: Math.max(4, Math.min(cell.left, window.innerWidth - box.offsetWidth - 4)), top: below ? cell.bottom + 3 : Math.max(4, cell.top - box.offsetHeight - 3) });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [shown?.length, problem?.text]);

  const onKeyDown = (e: KeyboardEvent) => {
    const keep = (move: [number, number]) => { e.preventDefault(); e.stopPropagation(); onDone(chosen ?? text, move); };
    if (e.key === 'Enter') keep([1, 0]);
    else if (e.key === 'Tab' && e.target === input.current) keep([0, e.shiftKey ? -1 : 1]);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
    else if (shown?.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const i = chosen === undefined ? -1 : shown.indexOf(chosen);
      const next = e.key === 'ArrowDown' ? (i + 1) % shown.length : (i <= 0 ? shown.length : i) - 1;
      onText(shown[next]);
      pop.current?.querySelectorAll('[role=option]')[next]?.scrollIntoView({ block: 'nearest' });
    }
  };
  const onBlur = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to !== input.current && !pop.current?.contains(to)) onDone(result());
  };
  const hold = (e: { preventDefault: () => void }) => e.preventDefault();

  return (
    <>
      <input ref={input} aria-label={label} aria-invalid={problem?.level === 'error' || undefined} role={options ? 'combobox' : undefined} aria-expanded={options ? true : undefined} spellCheck={false}
        value={text} onChange={(e) => { onText(e.target.value); setQuery(e.target.value); }} onBlur={onBlur} onKeyDown={onKeyDown} />
      {createPortal(
        <div ref={pop} className="popover-surface db-edit" style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, opacity: pos ? 1 : 0 }}
          onBlur={onBlur} onKeyDown={onKeyDown} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onMouseDown={(e) => { e.stopPropagation(); if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }}>
          {shown && shown.length > 0 && (
            <div role="listbox" aria-label={label} className="max-h-56 overflow-y-auto py-1">
              {shown.map((o) => (
                <button key={o} type="button" role="option" tabIndex={-1} aria-selected={o === chosen} className="wb-list-row !min-h-[24px]" onMouseDown={hold} onClick={() => onDone(o)}>
                  <span className="truncate font-mono">{o === '' ? '(empty)' : o}</span>{kind!.name === 'bit' && <span className="end">{WORDS[o]}</span>}
                </button>
              ))}
            </div>
          )}
          {isDate && <div className="w-[244px] p-2 pb-1"><MonthGrid view={month} onView={setMonth} selected={day} onPick={pickDay} /></div>}
          {clock !== null && (
            <div className="flex items-center gap-1 px-3 py-1.5">
              <span className="mr-auto text-text-secondary">Time</span>
              <TimeField label="Hours" value={h} min={0} max={23} onCommit={(n) => setClock([n, m, s])} />:
              <TimeField label="Minutes" value={m} min={0} max={59} onCommit={(n) => setClock([h, n, s])} />:
              <TimeField label="Seconds" value={s} min={0} max={59} onCommit={(n) => setClock([h, m, n])} />
            </div>
          )}
          <div className="db-edit-foot">
            <span role={problem ? 'alert' : undefined} data-level={problem?.level} className="min-w-0 flex-1">{problem?.text ?? (kind?.name === 'enum' ? 'enum' : type || 'text')}</span>
            {(isDate || kind?.name === 'time') && <button type="button" tabIndex={-1} onMouseDown={hold} onClick={now}>{kind?.name === 'date' ? 'Today' : 'Now'}</button>}
            {kind?.name === 'uuid' && <button type="button" tabIndex={-1} onMouseDown={hold} onClick={() => onText(crypto.randomUUID())}>Generate</button>}
            {nullable && <button type="button" tabIndex={-1} onMouseDown={hold} onClick={() => onDone(null)}>NULL</button>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
