/** The renderer's side of electron/dbOps.js. */
export type DbType = 'mysql' | 'postgres' | 'redis' | 'sqlite';
export interface TableRef { schema?: string; name: string; view?: boolean; rows?: number }
export interface Binary { binary: true; size: number; hex: string }
export type Cell = string | number | boolean | null | Binary | object;
export interface Column { name: string; numeric?: boolean }
export interface Rows { columns: Column[]; rows: Cell[][]; more?: boolean }
export interface ColumnInfo { name: string; type: string; nullable: boolean; default: string | null; key: boolean; auto?: boolean; /** What an enum column allows. */ values?: string[] }
export interface Structure {
  columns: ColumnInfo[];
  indexes: { name: string; unique: boolean; columns: string[] }[];
  /** Foreign keys of one column: where a value leads. */
  links: { column: string; table: TableRef; to: string }[];
}
export type FilterOp = '=' | '<>' | '>' | '>=' | '<' | '<=' | 'contains' | 'starts' | 'null' | 'notnull';
export interface Filter { column: string; op: FilterOp; value: string }
export interface Sort { column: string; desc: boolean }
export type Change =
  | { type: 'insert'; values: Record<string, Cell> }
  | { type: 'update'; values: Record<string, Cell>; where: Record<string, Cell>; asText?: boolean }
  | { type: 'delete'; where: Record<string, Cell>; asText?: boolean };
export interface RunResult extends Rows { sql: string; affected?: number; ms: number }
export interface Overview { tables: TableRef[]; more?: boolean; databases: string[]; current?: string; columns: Record<string, string[]> }

type Reply<T> = ({ ok: true } & T) | { ok: false; error: string };
const call = async <T,>(action: string, serverId: string, opts: Record<string, unknown> = {}): Promise<Reply<T>> => {
  try {
    return (await window.serverOperator?.db(action, { serverId, ...opts })) ?? { ok: false, error: 'This needs the desktop app' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
};

export const dbApi = {
  overview: (id: string) => call<Overview>('overview', id),
  structure: (id: string, table: TableRef) => call<Structure>('structure', id, { table }),
  rows: (id: string, o: { table: TableRef; filters: Filter[]; sort: Sort | null; keys: string[]; limit: number; offset: number }) => call<Rows>('rows', id, o),
  count: (id: string, table: TableRef, filters: Filter[]) => call<{ count: number }>('count', id, { table, filters }),
  apply: (id: string, table: TableRef, changes: Change[]) => call<{ saved: number }>('apply', id, { table, changes }),
  run: (id: string, sql: string, limit: number) => call<{ results: RunResult[]; failed?: { message: string; sql: string; position?: number; hint?: string }; wrote?: boolean }>('run', id, { sql, limit }),
  stop: (id: string) => call<object>('stop', id),
  key: (id: string, key: string) => call<Rows & { type: string; ttl: number }>('key', id, { key }),
};

export const isBinary = (v: Cell): v is Binary => typeof v === 'object' && v !== null && (v as Binary).binary === true;
export const cellText = (v: Cell | undefined): string => (v === null || v === undefined ? '' : isBinary(v) ? `0x${v.hex}${v.size > 64 ? '…' : ''}` : typeof v === 'object' ? JSON.stringify(v) : String(v));
export const tableKey = (t: TableRef) => (t.schema ? `${t.schema}.` : '') + t.name;
export const quoteName = (type: DbType, name: string) => (type === 'mysql' ? `\`${name.replace(/`/g, '``')}\`` : `"${name.replace(/"/g, '""')}"`);
export const quoteTable = (type: DbType, t: TableRef) => (t.schema ? `${quoteName(type, t.schema)}.` : '') + quoteName(type, t.name);

export function toCsv(columns: string[], rows: Cell[][]): string {
  const cell = (v: Cell) => { const s = cellText(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
export function saveText(text: string, filename: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
