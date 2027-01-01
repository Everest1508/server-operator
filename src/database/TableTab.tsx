import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { ChevronLeft, ChevronRight, Filter as FilterIcon, PanelRight, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Message } from '../components/ui/view';
import { Select } from '../components/Select';
import { Textarea } from '../components/ui/Textarea';
import { confirmDialog } from '../utils/confirm';
import { showMenu, type MenuEntry } from '../workbench/Menu';
import { cellText, dbApi, isBinary, saveText, tableKey, toCsv, type Cell, type Change, type DbType, type Filter, type FilterOp, type Rows, type Sort, type Structure, type TableRef } from './dbApi';
import { Grid, type CellAt } from './Grid';

const OPS: { value: FilterOp; label: string }[] = [
  { value: '=', label: 'is' }, { value: '<>', label: 'is not' }, { value: 'contains', label: 'contains' }, { value: 'starts', label: 'starts with' },
  { value: '>', label: 'more than' }, { value: '>=', label: 'at least' }, { value: '<', label: 'less than' }, { value: '<=', label: 'at most' },
  { value: 'null', label: 'is NULL' }, { value: 'notnull', label: 'is not NULL' },
];
const needsValue = (op: FilterOp) => op !== 'null' && op !== 'notnull';
const TEXT_TYPE = /char|text|clob|enum|set|^$/i;
/** Counting a very large table takes the server minutes, so its own estimate is shown instead. */
const COUNT_LIMIT = 500_000;
const EXPORT_LIMIT = 100_000;

interface TableTabProps {
  serverId: string;
  dbType: DbType;
  table: TableRef;
  startFilters?: Filter[];
  visible: boolean;
  onDirty: (dirty: boolean) => void;
  onOpenTable: (table: TableRef, filters: Filter[]) => void;
}

export function TableTab({ serverId, dbType, table, startFilters, visible, onDirty, onOpenTable }: TableTabProps) {
  const [mode, setMode] = useState<'data' | 'structure'>('data');
  const [structure, setStructure] = useState<Structure | null>(null);
  const [data, setData] = useState<Rows | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(100);
  const [sort, setSort] = useState<Sort | null>(null);
  const [filters, setFilters] = useState<Filter[]>(startFilters ?? []);
  /** What is typed in the filter bar. It takes effect on Apply. */
  const [draft, setDraft] = useState<Filter[] | null>(startFilters?.length ? startFilters : null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [active, setActive] = useState<CellAt | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [showValue, setShowValue] = useState(false);

  const [edits, setEdits] = useState<Record<number, Record<number, Cell>>>({});
  const [added, setAdded] = useState<(Cell | undefined)[][]>([]);
  const [deleted, setDeleted] = useState<Set<number>>(new Set());
  const changes = Object.keys(edits).filter((r) => !deleted.has(Number(r))).length + added.length + deleted.size;
  useEffect(() => { onDirty(changes > 0); }, [changes > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const forget = () => { setEdits({}); setAdded([]); setDeleted(new Set()); setPicked(new Set()); setActive(null); };
  const mayLeave = async () => !changes || confirmDialog(`Discard ${changes} unsaved ${changes === 1 ? 'change' : 'changes'} in ${table.name}?`, { confirmLabel: 'Discard', server: null });

  const turn = useRef(0);
  const load = useCallback(async (o: { page: number; size: number; sort: Sort | null; filters: Filter[] }) => {
    const mine = ++turn.current;
    setLoading(true);
    setError('');
    const s = await dbApi.structure(serverId, table);
    const keys = s.ok ? s.columns.filter((c) => c.key).map((c) => c.name) : [];
    const r = await dbApi.rows(serverId, { table, filters: o.filters, sort: o.sort, keys, limit: o.size, offset: o.page * o.size });
    if (mine !== turn.current) return;
    setLoading(false);
    if (s.ok) setStructure(s);
    if (!r.ok) { setError(r.error); return; }
    setData(r);
    forget();
    setPage(o.page); setSize(o.size); setSort(o.sort); setFilters(o.filters);
    if (!r.more) { setCount(o.page * o.size + r.rows.length); return; }
    if (!o.filters.length && (table.rows ?? 0) > COUNT_LIMIT) { setCount(null); return; }
    const n = await dbApi.count(serverId, table, o.filters);
    if (mine === turn.current) setCount(n.ok ? n.count : null);
  }, [serverId, tableKey(table)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load({ page: 0, size, sort: null, filters: startFilters ?? [] }); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = async (over: Partial<{ page: number; size: number; sort: Sort | null; filters: Filter[] }> = {}) => { setNote(''); if (await mayLeave()) await load({ page, size, sort, filters, ...over }); };

  const info = useMemo(() => new Map(structure?.columns.map((c) => [c.name, c])), [structure]);
  // An empty SQLite result has no headings of its own.
  const columns = useMemo(() => (data?.columns.length ? data.columns : structure?.columns.map((c) => ({ name: c.name })) ?? []).map((c) => {
    const link = structure?.links.find((l) => l.column === c.name);
    return { ...c, type: info.get(c.name)?.type, key: info.get(c.name)?.key, link: link && tableKey(link.table) };
  }), [data, structure, info]);
  const base = data?.rows ?? [];
  const rows = useMemo(() => [...base.map((r, i) => (edits[i] ? r.map((v, c) => (c in edits[i] ? edits[i][c] : v)) : r)), ...added], [base, edits, added]);
  const editable = !table.view && !!structure;
  const isNew = (row: number) => row >= base.length;

  const setCell = ({ row, col }: CellAt, value: Cell) => {
    setNote('');
    if (isNew(row)) { setAdded((a) => a.map((r, i) => (i === row - base.length ? r.map((v, c) => (c === col ? value : v)) : r))); return; }
    setEdits((all) => {
      const mine = { ...all[row], [col]: value };
      if (value === base[row][col] || (value !== null && base[row][col] !== null && cellText(value) === cellText(base[row][col]))) delete mine[col];
      const { [row]: _, ...rest } = all;
      return Object.keys(mine).length ? { ...rest, [row]: mine } : rest;
    });
  };
  // Nothing typed into a number or a date means no value; only text can be empty.
  const typed = (at: CellAt, text: string) => setCell(at, text === '' && !TEXT_TYPE.test(columns[at.col].type ?? '') ? null : text);
  const addRow = (from?: number) => {
    const row = columns.map((c, i) => (from === undefined || info.get(c.name)?.key || info.get(c.name)?.auto || (rows[from][i] !== undefined && isBinary(rows[from][i] as Cell)) ? undefined : rows[from][i]));
    setAdded((a) => [...a, row]);
    setActive({ row: rows.length, col: Math.max(0, columns.findIndex((c) => !info.get(c.name)?.key)) });
  };
  const target = (at?: CellAt) => (picked.size ? [...picked] : at ? [at.row] : active ? [active.row] : []);
  const toggleDelete = (list: number[]) => {
    const fresh = list.filter(isNew).map((r) => r - base.length);
    if (fresh.length) { setAdded((a) => a.filter((_, i) => !fresh.includes(i))); setActive(null); }
    const old = list.filter((r) => !isNew(r));
    setDeleted((d) => { const next = new Set(d); const undo = old.length > 0 && old.every((r) => d.has(r)); old.forEach((r) => (undo ? next.delete(r) : next.add(r))); return next; });
    setPicked(new Set());
  };

  const save = async () => {
    if (!changes || saving) return;
    if (deleted.size && !await confirmDialog(`Delete ${deleted.size} ${deleted.size === 1 ? 'row' : 'rows'} from ${table.name}?`, { confirmLabel: 'Delete and save' })) return;
    const keys = structure!.columns.filter((c) => c.key).map((c) => c.name);
    const where = (row: number) => Object.fromEntries(columns.map((c, i) => [c.name, base[row][i]] as const).filter(([n, v]) => (keys.length ? keys.includes(n) : !isBinary(v))));
    const asText = !keys.length || undefined;
    const list: Change[] = [
      ...[...deleted].map((r) => ({ type: 'delete' as const, where: where(r), asText })),
      ...Object.entries(edits).filter(([r]) => !deleted.has(Number(r))).map(([r, cells]) => ({ type: 'update' as const, values: Object.fromEntries(Object.entries(cells).map(([c, v]) => [columns[Number(c)].name, v])), where: where(Number(r)), asText })),
      ...added.map((r) => ({ type: 'insert' as const, values: Object.fromEntries(columns.map((c, i) => [c.name, r[i]] as const).filter((x): x is readonly [string, Cell] => x[1] !== undefined)) })),
    ];
    setSaving(true);
    setError('');
    const r = await dbApi.apply(serverId, table, list);
    setSaving(false);
    if (!r.ok) { setError(r.error); return; }
    await load({ page, size, sort, filters });
    setNote(`Saved ${r.saved} ${r.saved === 1 ? 'change' : 'changes'}.`);
  };

  const saveRef = useRef(save);
  saveRef.current = save;

  const follow = ({ row, col }: CellAt) => {
    const link = structure?.links.find((l) => l.column === columns[col].name);
    if (link) onOpenTable(link.table, [{ column: link.to, op: '=', value: cellText(rows[row][col]) }]);
  };
  const filterBy = (next: Filter[]) => { setDraft(next.length ? next : null); void reload({ page: 0, filters: next }); };
  const menu = (e: ReactMouseEvent, at: CellAt) => {
    const column = columns[at.col];
    const value = rows[at.row][at.col];
    const list = picked.size ? target(at) : [at.row];
    const copy = (text: string) => void navigator.clipboard.writeText(text);
    const link = column.link && value !== null && value !== undefined;
    const items: MenuEntry[] = [
      { label: 'Copy', shortcut: 'Ctrl+C', run: () => copy(cellText(value)) },
      { label: list.length > 1 ? `Copy ${list.length} rows as CSV` : 'Copy row as CSV', run: () => copy(toCsv(columns.map((c) => c.name), list.map((r) => rows[r].map((v) => v ?? null)))) },
      { label: list.length > 1 ? `Copy ${list.length} rows as JSON` : 'Copy row as JSON', run: () => copy(JSON.stringify(list.map((r) => Object.fromEntries(columns.map((c, i) => [c.name, rows[r][i] ?? null]))), null, 2)) },
      'sep',
      ...(link ? [{ label: `Open in ${column.link}`, run: () => follow(at) }] : []),
      { label: value === null || value === undefined ? 'Show only where NULL' : 'Show only this value', disabled: isNew(at.row) || (value !== null && isBinary(value as Cell)), run: () => filterBy([...filters.filter((f) => f.column !== column.name), value === null || value === undefined ? { column: column.name, op: 'null', value: '' } : { column: column.name, op: '=', value: cellText(value) }]) },
      ...(editable ? ['sep' as const,
        { label: 'Set to NULL', disabled: value === null || deleted.has(at.row) || info.get(column.name)?.nullable === false, run: () => setCell(at, null) },
        { label: 'Duplicate row', run: () => addRow(at.row) },
        { label: list.every((r) => deleted.has(r)) ? 'Keep' : list.length > 1 ? `Delete ${list.length} rows` : 'Delete row', danger: true, run: () => toggleDelete(list) }] : []),
    ];
    showMenu(e, 'Cell', items);
  };

  const exportAll = async () => {
    setNote('Exporting…');
    const all: Cell[][] = [];
    let more = true;
    const keys = structure?.columns.filter((c) => c.key).map((c) => c.name) ?? [];
    while (more && all.length < EXPORT_LIMIT) {
      const r = await dbApi.rows(serverId, { table, filters, sort, keys, limit: 1000, offset: all.length });
      if (!r.ok) { setNote(''); setError(r.error); return; }
      all.push(...r.rows);
      more = !!r.more;
    }
    saveText(toCsv(columns.map((c) => c.name), all), `${table.name}.csv`, 'text/csv');
    setNote(more ? `Exported the first ${EXPORT_LIMIT.toLocaleString()} rows. Use Export in the database menu for everything.` : `Exported ${all.length.toLocaleString()} rows.`);
  };

  const start = page * size;
  const current = active && rows[active.row] ? rows[active.row][active.col] : undefined;
  const options = columns.map((c) => ({ value: c.name, label: c.name }));

  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ display: visible ? 'flex' : 'none' }} data-own-save onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); (document.activeElement as HTMLElement)?.blur(); setTimeout(() => void saveRef.current()); } }}>
      <div className="wb-panel-bar text-xs">
        <div className="wb-segmented" role="group" aria-label="Show">
          <button type="button" aria-pressed={mode === 'data'} onClick={() => setMode('data')}>Data</button>
          <button type="button" aria-pressed={mode === 'structure'} onClick={() => setMode('structure')}>Structure</button>
        </div>
        {mode === 'data' && (
          <>
            <button type="button" className="wb-icon-btn" title="Read again" aria-label="Reload rows" disabled={loading} onClick={() => void reload()}><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /></button>
            <button type="button" className="wb-icon-btn" title="Filter" aria-label="Filter" aria-pressed={!!draft} disabled={!columns.length} onClick={() => { if (!draft) setDraft([{ column: columns[0].name, op: 'contains', value: '' }]); else filterBy([]); }}><FilterIcon size={13} /></button>
            {editable && (
              <>
                <button type="button" className="wb-icon-btn" title="Add a row" aria-label="Add a row" onClick={() => addRow()}><Plus size={14} /></button>
                <button type="button" className="wb-icon-btn" title={picked.size > 1 ? `Delete ${picked.size} rows` : 'Delete the row'} aria-label="Delete row" disabled={!target().length} onClick={() => toggleDelete(target())}><Trash2 size={13} /></button>
              </>
            )}
            {table.view && <span className="text-text-muted">A view: read only</span>}
            <span className="ml-auto flex items-center gap-1">
              <Button variant="ghost" size="sm" onClick={() => void exportAll()}>Export CSV</Button>
              <button type="button" className="wb-icon-btn" title="Show the whole value" aria-label="Show the whole value" aria-pressed={showValue} onClick={() => setShowValue((v) => !v)}><PanelRight size={13} /></button>
            </span>
          </>
        )}
      </div>

      {mode === 'data' && draft && (
        <form className="flex flex-col gap-1 border-b border-border bg-bg-secondary px-2 py-1.5" onSubmit={(e) => { e.preventDefault(); void reload({ page: 0, filters: draft.filter((f) => !needsValue(f.op) || f.value !== '') }); }}>
          {draft.map((f, i) => {
            const set = (patch: Partial<Filter>) => setDraft(draft.map((x, n) => (n === i ? { ...x, ...patch } : x)));
            return (
              <div key={i} className="flex items-center gap-1.5">
                <Select size="sm" containerClassName="w-44" value={f.column} onChange={(column) => set({ column })} options={options} />
                <Select size="sm" containerClassName="w-32" value={f.op} onChange={(op) => set({ op: op as FilterOp })} options={OPS} />
                {needsValue(f.op) && <Input size="sm" autoFocus={i === draft.length - 1} aria-label="Filter value" className="max-w-60" value={f.value} onChange={(e) => set({ value: e.target.value })} />}
                <button type="button" className="wb-icon-btn" title="Remove" aria-label="Remove filter" onClick={() => filterBy(draft.filter((_, n) => n !== i))}><X size={12} /></button>
                {i === draft.length - 1 && (
                  <>
                    <Button type="submit" variant="outline" size="sm">Apply</Button>
                    <Button variant="ghost" size="sm" onClick={() => setDraft([...draft, { column: columns[0].name, op: 'contains', value: '' }])}>And…</Button>
                  </>
                )}
              </div>
            );
          })}
        </form>
      )}
      {error && <div className="p-2"><Message>{error}</Message></div>}

      {mode === 'structure' ? <StructureView structure={structure} onOpen={(t) => onOpenTable(t, [])} /> : (
        <div className="flex min-h-0 flex-1">
          <div className="relative flex min-w-0 flex-1 flex-col">
            {columns.length > 0 && (
              <Grid
                label={table.name}
                columns={columns}
                rows={rows}
                from={start + 1}
                rowState={(r) => (isNew(r) ? 'new' : deleted.has(r) ? 'deleted' : undefined)}
                changed={(r, c) => !isNew(r) && !!edits[r] && c in edits[r]}
                onEdit={editable ? typed : undefined}
                sort={sort}
                onSort={(column) => void reload({ page: 0, sort: sort?.column !== column ? { column, desc: false } : sort.desc ? null : { column, desc: true } })}
                onMenu={menu}
                onFollow={follow}
                onOpenLong={() => setShowValue(true)}
                active={active}
                onActive={setActive}
                picked={picked}
                onPick={setPicked}
              />
            )}
            {data && rows.length === 0 && <p className="pointer-events-none absolute inset-x-0 top-14 text-center text-xs text-text-muted">{filters.length ? 'No rows match the filter.' : 'This table is empty.'}</p>}
          </div>
          {showValue && <ValuePane key={active ? `${active.row}:${active.col}` : 'none'} name={active ? columns[active.col]?.name : undefined} type={active ? columns[active.col]?.type : undefined} value={current} onSave={editable && active && !deleted.has(active.row) && !(current && isBinary(current as Cell)) ? (t) => typed(active, t) : undefined} />}
        </div>
      )}

      {mode === 'data' && (
        <div className="flex h-[30px] shrink-0 items-center gap-2 border-t border-border bg-bg-secondary px-2 text-xs text-text-secondary">
          <button type="button" className="wb-icon-btn" title="Previous page" aria-label="Previous page" disabled={page === 0 || loading} onClick={() => void reload({ page: page - 1 })}><ChevronLeft size={14} /></button>
          <span className="tabular-nums">{base.length ? `${(start + 1).toLocaleString()}–${(start + base.length).toLocaleString()}` : '0'} of {count !== null ? count.toLocaleString() : data?.more ? `about ${(table.rows ?? 0).toLocaleString()}` : '…'}</span>
          <button type="button" className="wb-icon-btn" title="Next page" aria-label="Next page" disabled={!data?.more || loading} onClick={() => void reload({ page: page + 1 })}><ChevronRight size={14} /></button>
          <Select size="sm" containerClassName="w-28" value={String(size)} onChange={(v) => void reload({ page: 0, size: Number(v) })} options={[50, 100, 500, 1000].map((n) => ({ value: String(n), label: `${n} rows` }))} />
          {note && <span role="status" className="truncate text-text-muted">{note}</span>}
          {changes > 0 && (
            <span className="ml-auto flex items-center gap-2">
              <span className="text-warning">{changes} unsaved {changes === 1 ? 'change' : 'changes'}</span>
              <Button variant="ghost" size="sm" onClick={forget}>Discard</Button>
              <Button size="sm" loading={saving} onClick={() => void save()}>Save</Button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
function pretty(value: Cell | undefined): string {
  const text = cellText(value);
  if (/^\s*[[{]/.test(text)) try { return JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON */ }
  return text;
}

export function ValuePane({ name, type, value, onSave }: { name?: string; type?: string; value: Cell | undefined; onSave?: (text: string) => void }) {
  const shown = pretty(value);
  const [text, setText] = useState(shown);
  return (
    <aside aria-label="Value" className="flex w-72 shrink-0 flex-col gap-2 border-l border-border bg-bg-secondary p-2 text-xs">
      {!name ? <p className="wb-note">Select a cell to see its whole value.</p> : (
        <>
          <p className="flex gap-2"><span className="truncate font-medium">{name}</span><span className="truncate text-text-muted">{type}</span></p>
          <Textarea aria-label={name} spellCheck={false} readOnly={!onSave} value={text} placeholder={value === null ? 'NULL' : value === undefined ? 'default' : 'Empty text'} onChange={(e) => setText(e.target.value)} className="min-h-0 flex-1 resize-none font-mono" />
          <div className="flex gap-1.5">
            {onSave && <Button variant="outline" size="sm" disabled={text === shown} onClick={() => onSave(text)}>Use this value</Button>}
            <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(cellText(value))}>Copy</Button>
          </div>
        </>
      )}
    </aside>
  );
}

function StructureView({ structure, onOpen }: { structure: Structure | null; onOpen: (t: TableRef) => void }) {
  if (!structure) return <p className="wb-note p-3">Reading…</p>;
  const link = (name: string) => structure.links.find((l) => l.column === name);
  return (
    <div className="min-h-0 flex-1 select-text overflow-auto">
      <table className="wb-grid">
        <thead><tr>{['Column', 'Type', 'Can be NULL', 'Default', 'Key', 'Leads to'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {structure.columns.map((c) => {
            const to = link(c.name);
            return (
              <tr key={c.name}>
                <td className="font-medium">{c.name}</td>
                <td className="font-mono text-text-secondary">{c.type || '—'}</td>
                <td className="text-text-secondary">{c.nullable ? 'Yes' : 'No'}</td>
                <td className="font-mono text-text-secondary">{c.default ?? (c.auto ? 'generated' : '')}</td>
                <td className="text-text-secondary">{c.key ? 'Primary' : ''}</td>
                <td>{to && <button type="button" className="cursor-pointer text-accent hover:underline" onClick={() => onOpen(to.table)}>{tableKey(to.table)}.{to.to}</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {structure.indexes.length > 0 && (
        <table className="wb-grid mt-4">
          <thead><tr>{['Index', 'Columns', 'Unique'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{structure.indexes.map((i) => <tr key={i.name}><td className="font-medium">{i.name}</td><td className="font-mono text-text-secondary">{i.columns.join(', ')}</td><td className="text-text-secondary">{i.unique ? 'Yes' : 'No'}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
