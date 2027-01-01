import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Eraser, Search } from 'lucide-react';
import { clearActivity, useActivity, type ActivityLevel } from './activityLog';

const LEVELS: { id: 'all' | ActivityLevel; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'error', label: 'Errors' }, { id: 'warning', label: 'Warnings' }, { id: 'success', label: 'Completed' }, { id: 'info', label: 'Info' },
];
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour12: false });

/** What the app did and what went wrong, newest last. */
export function ActivityPanel() {
  const entries = useActivity();
  const [level, setLevel] = useState<(typeof LEVELS)[number]['id']>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => (level === 'all' || e.level === level) && (!q || `${e.source} ${e.message} ${e.detail ?? ''}`.toLowerCase().includes(q)));
  }, [entries, level, query]);

  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="wb-panel-bar">
        <div role="group" aria-label="Level" className="wb-segmented">
          {LEVELS.map((l) => (
            <button key={l.id} type="button" aria-pressed={level === l.id} onClick={() => setLevel(l.id)}>{l.label}</button>
          ))}
        </div>
        <label className="wb-bar-search"><Search size={12} aria-hidden /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" aria-label="Filter activity" /></label>
        <span className="flex-1" />
        <button type="button" className="wb-icon-btn" title="Copy" aria-label="Copy activity" disabled={!shown.length} onClick={() => navigator.clipboard.writeText(shown.map((e) => `${time(e.at)} [${e.level}] ${e.source}: ${e.message}${e.detail ? `\n${e.detail}` : ''}`).join('\n'))}><Copy size={13} /></button>
        <button type="button" className="wb-icon-btn" title="Clear" aria-label="Clear activity" disabled={!entries.length} onClick={clearActivity}><Eraser size={13} /></button>
      </div>
      <div ref={listRef} role="log" aria-label="Activity" className="wb-log" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
        {shown.map((e) => {
          const open = openId === e.id;
          const cells = <><time>{time(e.at)}</time><span data-tone={e.level} className="wb-log-dot" title={e.level} /><b>{e.source}</b><span className="min-w-0 break-words">{e.message}</span></>;
          return e.detail ? (
            <div key={e.id}>
              <button type="button" className="wb-log-row" aria-expanded={open} onClick={() => setOpenId(open ? null : e.id)}>{cells}<i>{open ? 'Less' : 'Details'}</i></button>
              {open && <pre>{e.detail}</pre>}
            </div>
          ) : <div key={e.id} className="wb-log-row">{cells}</div>;
        })}
        {!shown.length && <p className="wb-palette-empty">{entries.length ? 'Nothing matches this filter.' : 'Connections, saves, Docker actions and errors are listed here as they happen.'}</p>}
      </div>
    </div>
  );
}
