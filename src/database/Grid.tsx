import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, KeyRound } from 'lucide-react';
import { CellEditor } from './CellEditor';
import { cellText, isBinary, type Cell, type Column, type Sort } from './dbApi';
import type { ColumnType, Problem } from './types';

const ROW = 25;
const HEAD = 26;
export interface CellAt { row: number; col: number }
export interface GridColumn extends Column { type?: string; key?: boolean; link?: string; /** Needed to edit: what the column accepts. */ of?: ColumnType; nullable?: boolean }

interface GridProps {
  label: string;
  columns: GridColumn[];
  rows: (Cell | undefined)[][];
  /** Number shown for the first row. */
  from?: number;
  /** Mark a row or a cell as changed. */
  rowState?: (row: number) => 'new' | 'deleted' | undefined;
  changed?: (row: number, col: number) => boolean;
  /** Leave out for a read-only grid. */
  onEdit?: (at: CellAt, text: string | null) => void;
  /** Why a changed value cannot be saved as it is. */
  problem?: (row: number, col: number) => Problem | undefined;
  sort?: Sort | null;
  onSort?: (column: string) => void;
  onMenu?: (e: ReactMouseEvent, at: CellAt) => void;
  onFollow?: (at: CellAt) => void;
  /** Called instead of editing in place when a value is too long for one line. */
  onOpenLong?: (at: CellAt) => void;
  active: CellAt | null;
  onActive: (at: CellAt | null) => void;
  picked?: Set<number>;
  onPick?: (rows: Set<number>) => void;
}

/** A table of values that moves like a spreadsheet: arrows to move, Enter or typing to edit, Ctrl+C to copy. Only the rows in view are drawn. */
export function Grid({ label, columns, rows, from = 1, rowState, changed, onEdit, problem, sort, onSort, onMenu, onFollow, onOpenLong, active, onActive, picked, onPick }: GridProps) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  const [editing, setEditing] = useState<{ at: CellAt; text: string; typed: boolean } | null>(null);
  const [resized, setResized] = useState<Record<string, number>>({});
  const anchor = useRef(0);

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setView({ top: el.scrollTop, height: el.clientHeight });
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => { setEditing(null); }, [rows.length, columns.length]);

  const names = columns.map((c) => c.name).join('\0');
  // Wide enough for what the first rows hold.
  const fit = useMemo(() => columns.map((c, i) => {
    const longest = rows.slice(0, 60).reduce((n, r) => Math.max(n, Math.min(48, cellText(r[i]).length)), 4);
    return Math.max(64, Math.min(340, Math.max(longest * 7.3 + 20, c.name.length * 7 + (c.key ? 48 : 34))));
  }), [names, rows.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const widths = columns.map((c, i) => resized[c.name] ?? fit[i]);
  const gutter = Math.max(40, String(from + rows.length).length * 7.5 + 18);
  const total = widths.reduce((a, b) => a + b, gutter);

  const show = ({ row, col }: CellAt) => {
    const el = box.current!;
    const y = row * ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW + HEAD > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW + HEAD - el.clientHeight;
    const x = widths.slice(0, col).reduce((a, b) => a + b, 0);
    if (x < el.scrollLeft) el.scrollLeft = x;
    else if (x + widths[col] + gutter > el.scrollLeft + el.clientWidth) el.scrollLeft = x + widths[col] + gutter - el.clientWidth;
  };
  // Also when the choice came from outside, such as a row that was just added at the bottom.
  useLayoutEffect(() => { if (active && rows[active.row]) show(active); }, [active?.row, active?.col, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (row: number, col: number) => {
    if (!rows.length) return;
    const at = { row: Math.max(0, Math.min(rows.length - 1, row)), col: Math.max(0, Math.min(columns.length - 1, col)) };
    onActive(at);
  };
  const edit = (at: CellAt, typed?: string) => {
    const value = rows[at.row]?.[at.col];
    if (!onEdit || rowState?.(at.row) === 'deleted' || (value !== undefined && isBinary(value))) return;
    const text = cellText(value);
    if (onOpenLong && (columns[at.col].of?.kind.name === 'json' || (typed === undefined && (text.includes('\n') || text.length > 120)))) { onOpenLong(at); return; }
    setEditing({ at, text: typed ?? text, typed: typed !== undefined });
  };
  const commit = (move?: [number, number], text: string | null = editing?.text ?? '') => {
    if (!editing) return;
    const { at } = editing;
    setEditing(null);
    // Opening a cell and leaving it is not a change, so NULL stays NULL.
    if (text === null ? rows[at.row]?.[at.col] !== null : text !== cellText(rows[at.row]?.[at.col])) onEdit?.(at, text);
    box.current?.focus();
    if (move) go(at.row + move[0], at.col + move[1]);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || e.target !== box.current) return;
    const at = active ?? { row: 0, col: 0 };
    const page = Math.max(1, Math.floor(view.height / ROW) - 2);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'c' && active) { void navigator.clipboard.writeText(cellText(rows[at.row]?.[at.col])); e.preventDefault(); return; }
    if (mod && e.key === 'Home') { go(0, 0); e.preventDefault(); return; }
    if (mod && e.key === 'End') { go(rows.length - 1, columns.length - 1); e.preventDefault(); return; }
    if (mod || e.altKey) return;
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-page, 0], PageDown: [page, 0] };
    if (moves[e.key]) go(active ? at.row + moves[e.key][0] : 0, active ? at.col + moves[e.key][1] : 0);
    else if (e.key === 'Home') go(at.row, 0);
    else if (e.key === 'End') go(at.row, columns.length - 1);
    else if ((e.key === 'Enter' || e.key === 'F2') && active) edit(at);
    else if (e.key === 'Escape') { onActive(null); onPick?.(new Set()); }
    else if (e.key.length === 1 && active && onEdit) edit(at, e.key);
    else return;
    e.preventDefault();
  };

  const pick = (e: ReactMouseEvent, row: number) => {
    if (!onPick) return;
    const next = new Set(e.ctrlKey || e.metaKey ? picked : []);
    if (e.shiftKey) for (let i = Math.min(anchor.current, row); i <= Math.max(anchor.current, row); i++) next.add(i);
    else { if (next.has(row)) next.delete(row); else next.add(row); anchor.current = row; }
    onPick(next);
  };

  const drag = (e: React.PointerEvent, i: number) => {
    e.preventDefault();
    e.stopPropagation();
    const x = e.clientX;
    const start = widths[i];
    const move = (m: PointerEvent) => setResized((r) => ({ ...r, [columns[i].name]: Math.max(48, start + m.clientX - x) }));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const first = Math.max(0, Math.floor(view.top / ROW) - 8);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + 8);

  return (
    <div
      ref={box}
      role="grid"
      aria-label={label}
      aria-rowcount={rows.length}
      aria-colcount={columns.length}
      tabIndex={0}
      className="db-grid"
      onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      onKeyDown={onKeyDown}
    >
      <table style={{ width: total }}>
        <colgroup><col style={{ width: gutter }} />{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
        <thead>
          <tr>
            <th className="num" aria-label="Row" />
            {columns.map((c, i) => {
              const by = sort?.column === c.name ? sort : null;
              return (
                <th key={i} aria-sort={by ? (by.desc ? 'descending' : 'ascending') : undefined} title={c.type ? `${c.name}\n${c.type}${c.key ? ', primary key' : ''}${c.link ? `, leads to ${c.link}` : ''}` : undefined}>
                  <button type="button" tabIndex={-1} disabled={!onSort} onClick={() => onSort?.(c.name)}>
                    {c.key && <KeyRound size={11} aria-label="Primary key" />}
                    <span>{c.name}</span>
                    {by && (by.desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
                  </button>
                  <i aria-hidden onPointerDown={(e) => drag(e, i)} onDoubleClick={() => setResized(({ [c.name]: _, ...rest }) => rest)} />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr style={{ height: first * ROW }} aria-hidden />}
          {rows.slice(first, last).map((r, k) => {
            const row = first + k;
            const state = rowState?.(row);
            return (
              <tr key={row} data-state={state} aria-rowindex={row + 1} aria-selected={picked?.has(row) || undefined}>
                <td className="num" onMouseDown={(e) => { if (e.button === 0) pick(e, row); }} onContextMenu={onMenu && ((e) => { if (!picked?.has(row)) onPick?.(new Set([row])); onMenu(e, { row, col: active?.col ?? 0 }); })}>{state === 'new' ? '+' : from + row}</td>
                {columns.map((c, col) => {
                  const value = r[col];
                  const on = active?.row === row && active.col === col;
                  const wrong = problem?.(row, col);
                  const inEdit = on && editing?.at.row === row && editing.at.col === col;
                  return (
                    <td
                      key={col}
                      role="gridcell"
                      data-active={on || undefined}
                      data-problem={wrong?.level}
                      title={wrong?.text}
                      data-changed={changed?.(row, col) || undefined}
                      className={c.numeric ? 'right' : undefined}
                      onMouseDown={(e) => { if (inEdit) return; if (editing) commit(); if (e.button === 0) onPick?.(new Set()); onActive({ row, col }); }}
                      onDoubleClick={() => { if (!inEdit) edit({ row, col }); }}
                      onContextMenu={onMenu && ((e) => { onActive({ row, col }); onMenu(e, { row, col }); })}
                    >
                      {inEdit ? (
                        <CellEditor
                          of={c.of}
                          type={c.type}
                          nullable={c.nullable}
                          label={`${c.name}, row ${from + row}`}
                          text={editing.text}
                          typed={editing.typed}
                          onText={(text) => setEditing({ ...editing, text })}
                          onDone={(text, move) => commit(move, text)}
                          onCancel={() => { setEditing(null); box.current?.focus(); }}
                        />
                      ) : value === undefined ? <em>default</em>
                        : value === null ? <em>NULL</em>
                          : isBinary(value) ? <em>{value.size} bytes</em>
                            : cellText(value).slice(0, 300)}
                      {!inEdit && c.link && value !== null && value !== undefined && onFollow && <button type="button" tabIndex={-1} className="follow" title={`Open in ${c.link}`} aria-label={`Open in ${c.link}`} onMouseDown={(e) => e.stopPropagation()} onClick={() => onFollow({ row, col })}><ArrowRight size={11} /></button>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {last < rows.length && <tr style={{ height: (rows.length - last) * ROW }} aria-hidden />}
        </tbody>
      </table>
    </div>
  );
}
