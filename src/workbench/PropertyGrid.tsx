import { useEffect, useId, useMemo, useState, type ElementType, type ReactNode } from 'react';
import { ChevronDown, RotateCcw, Search, X } from 'lucide-react';
import { Select } from '../components/Select';
import { Tooltip } from '../components/Tooltip';
import { createStore, useStore } from './store';

/**
 * A property editor driven by data. To make something inspectable, describe it as an `Inspectable`; the grid supplies
 * the fields, search, validation, reset and keyboard behaviour, so every property edits the same way.
 */
interface PropertyBase<T> {
  id: string;
  label: string;
  /** Shown as a tooltip on the label. */
  help?: string;
  value: T;
  /** Adds a reset button while the value differs. */
  defaultValue?: T;
  disabled?: boolean;
  /** Returns the problem, or nothing when the value is fine. Invalid values are never committed. */
  validate?: (value: T) => string | undefined | false;
  onChange?: (value: T) => unknown;
}

export type Property =
  | (PropertyBase<string> & { type: 'text'; placeholder?: string; mono?: boolean })
  | (PropertyBase<number> & { type: 'number'; min?: number; max?: number; step?: number; unit?: string })
  | (PropertyBase<string> & { type: 'select'; options: { value: string; label: string }[] })
  | (PropertyBase<boolean> & { type: 'toggle' })
  | (PropertyBase<string> & { type: 'color'; swatches: string[] })
  | { type: 'info'; id: string; label: string; help?: string; value: ReactNode; mono?: boolean; copy?: string };

export interface PropertySection {
  id: string;
  title: string;
  note?: string;
  properties: Property[];
}

export interface InspectorAction {
  id: string;
  label: string;
  icon: ElementType;
  disabled?: boolean;
  danger?: boolean;
  run: () => unknown;
}

export interface Inspectable {
  /** Identifies the item. Unfinished typing is dropped when it changes. */
  key: string;
  kind: string;
  title: string;
  icon: ElementType;
  status?: { label: string; tone: 'success' | 'warning' | 'error' | 'muted' };
  sections: PropertySection[];
  actions?: InspectorAction[];
}

const collapsedStore = createStore<Record<string, boolean>>({}, 'serop-inspector-collapsed', (raw) =>
  raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {});

/** Text that is applied on Enter or on leaving the field, and put back on Escape. */
function DraftInput({ value, onCommit, check, className = '', ...rest }: {
  value: string;
  onCommit: (v: string) => void;
  check: (v: string) => string | undefined;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState<string | null>(null);
  const errorId = useId();
  useEffect(() => setDraft(null), [value]);
  const error = draft !== null ? check(draft) : undefined;
  const commit = () => {
    if (draft === null) return;
    if (!error && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <>
      <input
        {...rest}
        value={draft ?? value}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !error) { commit(); e.preventDefault(); }
          else if (e.key === 'Escape' && draft !== null) { setDraft(null); e.stopPropagation(); }
          rest.onKeyDown?.(e);
        }}
        className={`wb-field ${className}`}
      />
      {error && <p id={errorId} role="alert" className="wb-prop-error">{error}</p>}
    </>
  );
}

function Editor({ p, labelId }: { p: Property; labelId: string }) {
  const [copied, setCopied] = useState(false);
  switch (p.type) {
    case 'info':
      return p.copy ? (
        <button
          type="button"
          className={`wb-prop-value wb-prop-copy ${p.mono ? 'font-mono wb-keep-end' : ''}`}
          title={`Copy ${p.copy}`}
          onClick={() => navigator.clipboard.writeText(p.copy!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}
        >
          {copied ? 'Copied' : p.mono ? <bdi>{p.value}</bdi> : p.value}
        </button>
      ) : <span className={`wb-prop-value ${p.mono ? 'font-mono' : ''}`} title={typeof p.value === 'string' ? p.value : undefined}>{p.value}</span>;
    case 'text':
      return (
        <DraftInput
          value={p.value}
          disabled={p.disabled}
          placeholder={p.placeholder}
          aria-labelledby={labelId}
          spellCheck={false}
          className={p.mono ? 'font-mono' : ''}
          check={(v) => p.validate?.(v) || undefined}
          onCommit={(v) => p.onChange?.(v.trim())}
        />
      );
    case 'number': {
      const clamp = (n: number) => Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, n));
      const step = (e: React.KeyboardEvent, dir: number) => {
        e.preventDefault();
        const size = (p.step ?? 1) * (e.shiftKey ? 10 : 1);
        p.onChange?.(clamp(+(p.value + dir * size).toFixed(4)));
      };
      return (
        <div className="relative">
          <DraftInput
            value={String(p.value)}
            disabled={p.disabled}
            role="spinbutton"
            inputMode="decimal"
            aria-labelledby={labelId}
            aria-valuenow={p.value}
            aria-valuemin={p.min}
            aria-valuemax={p.max}
            className="tabular-nums"
            check={(v) => {
              const n = Number(v);
              if (!v.trim() || !Number.isFinite(n)) return 'Enter a number';
              if (n !== clamp(n)) return `Between ${p.min} and ${p.max}`;
              return p.validate?.(n) || undefined;
            }}
            onCommit={(v) => p.onChange?.(Number(v))}
            onKeyDown={(e) => { if (e.key === 'ArrowUp') step(e, 1); else if (e.key === 'ArrowDown') step(e, -1); }}
          />
          {p.unit && <span aria-hidden className="wb-prop-unit">{p.unit}</span>}
        </div>
      );
    }
    case 'select':
      return <Select value={p.value} onChange={(v) => p.onChange?.(v)} options={p.options} disabled={p.disabled} size="sm" title={p.label} containerClassName="w-full" className="w-full" />;
    case 'toggle':
      return (
        <button type="button" role="switch" aria-checked={p.value} aria-labelledby={labelId} disabled={p.disabled} onClick={() => p.onChange?.(!p.value)} className="wb-switch"><span /></button>
      );
    case 'color':
      return (
        <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap items-center gap-1">
          {['', ...p.swatches].map((c) => (
            <button
              key={c || 'none'}
              type="button"
              role="radio"
              aria-checked={p.value === c}
              aria-label={c || 'None'}
              title={c || 'None'}
              disabled={p.disabled}
              onClick={() => p.onChange?.(c)}
              className="wb-swatch"
              style={c ? { background: c } : undefined}
            />
          ))}
        </div>
      );
  }
}

const canReset = (p: Property) => p.type !== 'info' && p.defaultValue !== undefined && p.value !== p.defaultValue && !p.disabled;

function PropertyRow({ p }: { p: Property }) {
  const labelId = useId();
  const label = <span id={labelId} className="wb-prop-label">{p.label}</span>;
  return (
    <div className="wb-prop" data-type={p.type}>
      {p.help ? <Tooltip content={p.help} position="top">{label}</Tooltip> : label}
      <div className="min-w-0"><Editor p={p} labelId={labelId} /></div>
      {canReset(p) ? (
        <button type="button" className="wb-icon-btn" title="Reset to default" aria-label={`Reset ${p.label} to default`} onClick={() => 'defaultValue' in p && (p.onChange as (v: unknown) => void)?.(p.defaultValue)}>
          <RotateCcw size={12} />
        </button>
      ) : <span />}
    </div>
  );
}

export function PropertyGrid({ item }: { item: Inspectable }) {
  const [query, setQuery] = useState('');
  const collapsed = useStore(collapsedStore);
  const q = query.trim().toLowerCase();
  const sections = useMemo(
    () => (q
      ? item.sections.map((s) => ({ ...s, properties: s.title.toLowerCase().includes(q) ? s.properties : s.properties.filter((p) => p.label.toLowerCase().includes(q)) })).filter((s) => s.properties.length)
      : item.sections),
    [item.sections, q],
  );
  return (
    <>
      <div className="wb-inspector-search">
        <Search size={13} aria-hidden />
        <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }} placeholder="Filter properties" aria-label="Filter properties" spellCheck={false} />
        {query && <button type="button" className="wb-icon-btn" aria-label="Clear filter" onClick={() => setQuery('')}><X size={12} /></button>}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto" key={item.key}>
        {sections.map((s) => {
          const id = `${item.kind}:${s.id}`;
          const open = !!q || !collapsed[id];
          return (
            <section key={s.id} className="wb-section">
              <button type="button" className="wb-section-head" aria-expanded={open} onClick={() => collapsedStore.set((prev) => ({ ...prev, [id]: !prev[id] }))}>
                <ChevronDown size={13} aria-hidden className={open ? '' : '-rotate-90'} />
                {s.title}
              </button>
              <div className={`accordion-wrapper ${open ? 'open' : ''}`}>
                <div className="overflow-hidden min-h-0">
                  <div className="wb-section-body">
                    {s.properties.map((p) => <PropertyRow key={p.id} p={p} />)}
                    {s.note && <p className="wb-section-note">{s.note}</p>}
                  </div>
                </div>
              </div>
            </section>
          );
        })}
        {sections.length === 0 && <p className="wb-palette-empty">No property matches “{query}”.</p>}
      </div>
    </>
  );
}
