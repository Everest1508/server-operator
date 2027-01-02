/** What a column's type means for editing: which editor it gets, and whether a typed value can be right. */
import type { ColumnInfo, DbType } from './dbApi';

export type Kind =
  | { name: 'bool' | 'bit'; options: string[] }
  | { name: 'enum'; options: string[] }
  | { name: 'int'; min: bigint; max: bigint }
  | { name: 'decimal'; whole?: number; scale?: number }
  | { name: 'float' | 'date' | 'json' | 'uuid' | 'other' }
  | { name: 'datetime'; zone: boolean; years?: [number, number] }
  | { name: 'time' }
  | { name: 'text'; max?: number };
export interface ColumnType { kind: Kind; db: DbType }
export interface Problem { level: 'error' | 'warning'; text: string }

const bits = (n: number, unsigned = false) => (unsigned ? { min: 0n, max: (1n << BigInt(n)) - 1n } : { min: -(1n << BigInt(n - 1)), max: (1n << BigInt(n - 1)) - 1n });
const INTS: Record<string, number> = { tinyint: 8, smallint: 16, mediumint: 24, int: 32, integer: 32, bigint: 64 };

export function columnType(db: DbType, info?: Pick<ColumnInfo, 'type' | 'values'>): ColumnType {
  const type = (info?.type ?? '').toLowerCase().trim();
  const kind = (): Kind => {
    if (info?.values?.length) return { name: 'enum', options: info.values };
    if (type.endsWith('[]')) return { name: 'other' };
    const base = type.match(/^[a-z]+/)?.[0] ?? '';
    const [a, b] = (type.match(/\((\d+)(?:\s*,\s*(\d+))?\)/) ?? []).slice(1).map((n) => (n === undefined ? undefined : Number(n)));

    // MySQL and SQLite keep true and false as 1 and 0.
    if (base === 'boolean' || base === 'bool') return db === 'postgres' ? { name: 'bool', options: ['true', 'false'] } : { name: 'bit', options: ['1', '0'] };
    if (db === 'mysql' && type.startsWith('tinyint(1)')) return { name: 'bit', options: ['1', '0'] };
    if (base in INTS) return { name: 'int', ...bits(db === 'sqlite' ? 64 : INTS[base], /unsigned/.test(type)) };
    if (base === 'year') return { name: 'int', min: 0n, max: 2155n };
    if (base === 'numeric' || base === 'decimal') return { name: 'decimal', whole: a === undefined ? undefined : a - (b ?? 0), scale: a === undefined ? undefined : b ?? 0 };
    if (base === 'real' || base === 'float' || base === 'double') return { name: 'float' };
    if (base === 'date') return { name: 'date' };
    if (base === 'datetime' || base === 'timestamp' || base === 'timestamptz') {
      return { name: 'datetime', zone: /with time zone|timestamptz/.test(type), years: db === 'mysql' ? (base === 'timestamp' ? [1970, 2038] : [0, 9999]) : undefined };
    }
    if (base === 'time') return { name: 'time' };
    if (base === 'json' || base === 'jsonb') return { name: 'json' };
    if (base === 'uuid') return { name: 'uuid' };
    if (/^(var)?char|^character/.test(type)) return { name: 'text', max: db === 'sqlite' ? undefined : a };
    return { name: /text|clob|^$/.test(type) ? 'text' : 'other' };
  };
  return { kind: kind(), db };
}

// --- Dates, kept as text: every part the user does not change stays exactly as the database printed it. ---
export interface DateParts { date: string; gap: string; time: string; rest: string }
const DATE_TIME = /^(\d{4,6}-\d{1,2}-\d{1,2})(?:([ T])(\d{1,2}:\d{2}(?::\d{2})?))?(.*)$/;
export function splitDate(text: string): DateParts | null {
  const m = text.trim().match(DATE_TIME);
  return m && { date: m[1], gap: m[2] ?? ' ', time: m[3] ?? '', rest: m[4] };
}
export const joinDate = (p: DateParts) => p.date + (p.time ? p.gap + p.time : '') + p.rest;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
export const isoDate = (d: Date) => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
export const zoneOf = (d: Date) => { const m = -d.getTimezoneOffset(); return `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}:${pad(Math.abs(m) % 60)}`; };
/** A calendar day for display. Null when there is no such day. */
export function toDay(date: string): Date | null {
  const [y, m, d] = date.split('-').map(Number);
  const day = new Date(2000, 0, 1);
  day.setFullYear(y, m - 1, d);
  return day.getMonth() === m - 1 && day.getDate() === d ? day : null;
}

function badTime(time: string, db: DbType): string {
  const [h, m, s = 0] = time.split(':').map(Number);
  if (m > 59 || s > (db === 'postgres' ? 60 : 59)) return 'Minutes and seconds go up to 59.';
  if (h > 23 && !(db === 'postgres' && h === 24 && !m && !s)) return 'Hours go up to 23.';
  return '';
}

/** Spaces out JSON by its text alone. Parsing and printing it would round long numbers. Throws when it is not JSON. */
export function formatJson(text: string): string {
  JSON.parse(text);
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  let out = '';
  let depth = 0;
  const line = () => `\n${'  '.repeat(depth)}`;
  tokens.forEach((t, i) => {
    if (t === '{' || t === '[') { const empty = tokens[i + 1] === '}' || tokens[i + 1] === ']'; depth++; out += t + (empty ? '' : line()); }
    else if (t === '}' || t === ']') { depth--; out += (tokens[i - 1] === '{' || tokens[i - 1] === '[' ? '' : line()) + t; }
    else if (t === ',') out += t + line();
    else out += t === ':' ? ': ' : t;
  });
  return out;
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const PG_DATES = /^([+-]?infinity|now(\(\))?|today|tomorrow|yesterday|epoch|allballs)$/i;

/** What is wrong with a typed value, as far as the app can tell. Nothing: it looks right, or only the database knows. */
export function checkValue({ kind, db }: ColumnType, raw: string): Problem | undefined {
  // Spaces matter in text; around anything else they are ignored.
  const text = kind.name === 'text' || kind.name === 'enum' ? raw : raw.trim();
  if (text === '' && kind.name !== 'enum') return undefined;
  // SQLite stores any value in any column, so there it is only a hint.
  const error = (message: string): Problem => ({ level: db === 'sqlite' ? 'warning' : 'error', text: message });
  const unsure = (message: string): Problem => ({ level: 'warning', text: message });
  const pg = db === 'postgres';

  switch (kind.name) {
    case 'bool': return /^(t|true|f|false|y|yes|n|no|on|off|1|0)$/i.test(text) ? undefined : error('Use true or false.');
    case 'bit':
      if (db === 'sqlite' ? text === '1' || text === '0' : /^[+-]?\d+$/.test(text) && BigInt(text) >= -128n && BigInt(text) <= 255n) return undefined;
      return error('Use 1 for true or 0 for false.');
    case 'enum': return kind.options.some((o) => o === text || (db === 'mysql' && o.toLowerCase() === text.toLowerCase())) ? undefined : error('Not one of the allowed values.');
    case 'int': {
      if (!/^[+-]?\d+$/.test(text)) return error(NUMBER.test(text) ? 'Whole numbers only.' : 'Not a number.');
      const n = BigInt(text.replace(/^\+/, ''));
      return n < kind.min || n > kind.max ? error(`Has to be between ${kind.min.toLocaleString()} and ${kind.max.toLocaleString()}.`) : undefined;
    }
    case 'decimal': case 'float': {
      if (pg && /^([+-]?(infinity|inf)|nan)$/i.test(text)) return undefined;
      if (!NUMBER.test(text)) return error(/^[+-]?[\d.]*,[\d,.]*$/.test(text) ? 'Write it without commas, with a dot for decimals.' : 'Not a number.');
      if (kind.name === 'decimal' && kind.whole !== undefined && !/e/i.test(text)) {
        const [whole, part = ''] = text.replace(/^[+-]/, '').split('.');
        if (whole.replace(/^0+/, '').length > kind.whole) return error(`Too big: ${kind.whole} ${kind.whole === 1 ? 'digit' : 'digits'} at most before the dot.`);
        if (part.replace(/0+$/, '').length > kind.scale!) return unsure(`Will be rounded to ${kind.scale} ${kind.scale === 1 ? 'decimal' : 'decimals'}.`);
      }
      return undefined;
    }
    case 'date': case 'datetime': {
      if (pg && PG_DATES.test(text)) return undefined;
      if (db === 'sqlite' && NUMBER.test(text)) return undefined;
      const p = splitDate(text);
      if (!p) return /\d/.test(text) ? unsure('Not in the form YYYY-MM-DD, so the database decides what it means.') : error('Not a date. Use YYYY-MM-DD.');
      if (!(db === 'mysql' && /^0000-/.test(p.date)) && !toDay(p.date)) return error('There is no such day.');
      if (p.time && badTime(p.time, db)) return error(badTime(p.time, db));
      if (kind.name !== 'datetime') return p.time ? unsure('Only the date is kept.') : undefined;
      const year = Number(p.date.split('-')[0]);
      if (kind.years && (year < kind.years[0] || year > kind.years[1])) return error(`The year has to be between ${kind.years[0]} and ${kind.years[1]}.`);
      if (kind.zone && p.time && !/[+-]\d|z|[a-z]{3}/i.test(p.rest)) return unsure("No time zone, so the database uses its own. Add one like +05:30.");
      if (pg && !kind.zone && /[+-]\d|z$/i.test(p.rest)) return unsure('This column has no time zone: the zone is dropped and the time stays as typed.');
      return undefined;
    }
    case 'time': {
      if (pg && PG_DATES.test(text)) return undefined;
      const m = text.match(/^(-?)(\d{1,3}:\d{2}(?::\d{2})?)(.*)$/);
      if (!m) return /\d/.test(text) ? unsure('Not in the form HH:MM:SS, so the database decides what it means.') : error('Not a time. Use HH:MM:SS.');
      // MySQL uses TIME for durations too, up to 838 hours.
      if (db === 'mysql') return Number(m[2].split(':')[0]) > 838 ? error('Goes up to 838:59:59.') : badTime(m[2].replace(/^\d+/, '0'), db) ? error(badTime(m[2].replace(/^\d+/, '0'), db)) : undefined;
      if (m[1]) return error('A time cannot be negative.');
      return badTime(m[2], db) ? error(badTime(m[2], db)) : undefined;
    }
    case 'json':
      try { JSON.parse(text); return undefined; } catch (e) { return error(`Not valid JSON: ${(e as Error).message.replace(/^JSON\.parse: /, '').replace(/, "[\s\S]*" is not valid JSON$/, '').replace(/ in JSON at /, ' at ')}.`); }
    case 'uuid': return /^\{?[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}\}?$/i.test(text) ? undefined : error('Not a UUID.');
    case 'text': {
      const length = kind.max === undefined ? 0 : [...text].length;
      return kind.max !== undefined && length > kind.max ? error(`Too long: ${length} of ${kind.max} characters.`) : undefined;
    }
    default: return undefined;
  }
}
