import { useId, type ElementType, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { createStore, useStore } from '../../workbench/store';

/**
 * The parts every view is made of, so they all look like the Inspector: a slim bar on top, then flat sections divided by
 * lines. No cards, no page titles: the panel's tab already says where you are.
 */

export interface ViewTab<T extends string> { id: T; label: string; icon?: ElementType; count?: number }

/** The bar at the top of a view: its sections as tabs, and actions on the right. Either part can be left out. */
export function ViewBar<T extends string>({ tabs, active, onChange, label, children }: { tabs?: ViewTab<T>[]; active?: T; onChange?: (id: T) => void; label?: string; children?: ReactNode }) {
  return (
    <div className="wb-viewbar">
      {tabs && (
        <div role="tablist" aria-label={label} className="wb-viewtabs">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === active} onClick={() => onChange?.(t.id)}>
              {t.icon && <t.icon size={13} strokeWidth={1.75} aria-hidden />}
              {t.label}
              {t.count !== undefined && <span className="text-text-muted">{t.count}</span>}
            </button>
          ))}
        </div>
      )}
      {children && <div className="wb-viewbar-end">{children}</div>}
    </div>
  );
}

const foldedStore = createStore<Record<string, boolean>>({}, 'serop-folded-sections', (raw) => (raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {}));

/** A titled group that folds. Which ones are folded is remembered by `id`. */
export function Section({ id, title, count, note, actions, startFolded, flush, children }: {
  id: string;
  title: string;
  count?: number;
  /** One line under the title. */
  note?: ReactNode;
  /** Small buttons at the right of the heading. */
  actions?: ReactNode;
  startFolded?: boolean;
  /** No side padding: for lists whose rows reach the edges. */
  flush?: boolean;
  children: ReactNode;
}) {
  const folded = useStore(foldedStore)[id] ?? !!startFolded;
  const bodyId = useId();
  return (
    <section className="wb-section">
      <div className="flex items-center pr-1.5">
        <button type="button" className="wb-section-head" aria-expanded={!folded} aria-controls={bodyId} onClick={() => foldedStore.set((s) => ({ ...s, [id]: !folded }))}>
          <ChevronDown size={13} aria-hidden className={folded ? '-rotate-90' : ''} />
          <span className="truncate">{title}</span>
          {count !== undefined && <span className="font-normal text-text-muted">{count}</span>}
        </button>
        {actions}
      </div>
      {!folded && (
        <div id={bodyId} className={flush ? 'pb-1.5' : 'wb-section-content'}>
          {note && <p className={`wb-note ${flush ? 'px-3 pb-1.5' : ''}`}>{note}</p>}
          {children}
        </div>
      )}
    </section>
  );
}

/** Label on the left, control on the right. The label moves on top when there is no room. */
export function Field({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="wb-form-row">
      <label htmlFor={htmlFor}>{label}</label>
      <div className="min-w-0">{children}{hint && <p className="wb-note pt-1">{hint}</p>}</div>
    </div>
  );
}

/** On or off, with its label on the left like any other field. */
export function SwitchField({ label, hint, checked, onChange }: { label: string; hint?: ReactNode; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Field label={label} hint={hint}>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className="wb-switch my-1"><span /></button>
    </Field>
  );
}

export type Tone = 'success' | 'warning' | 'error' | 'accent' | 'muted';

/** A state as a dot and a word. */
export function Status({ tone, busy, children }: { tone: Tone; busy?: boolean; children: ReactNode }) {
  return <span className="wb-state" data-tone={tone}><i aria-hidden className={busy ? 'animate-pulse' : ''} />{children}</span>;
}

/** A problem or a result, in place. */
export function Message({ tone = 'error', children }: { tone?: 'error' | 'success' | 'warning' | 'info'; children: ReactNode }) {
  return <div role={tone === 'error' ? 'alert' : 'status'} data-tone={tone} className="wb-message">{children}</div>;
}
