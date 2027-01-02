import { useState } from 'react';
import { ChevronDown, Folder, Search, X } from 'lucide-react';
import { BranchLabel } from '../contexts/GitBranchContext';
import { Input } from '../components/ui/Input';

export const folderName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

/** The chosen project in one line. Opens into the list of all of them. */
export function ProjectSwitcher({ paths, active, onSelect, onRemove }: { paths: string[]; active: string; onSelect: (path: string) => void; /** Takes one off the list. Its folder stays. */ onRemove?: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const close = () => { setOpen(false); setFilter(''); };
  const shown = paths.filter((p) => p.toLowerCase().includes(filter.trim().toLowerCase()));
  const pick = (path: string) => { onSelect(path); close(); };
  return (
    <div className="shrink-0 select-none border-b border-border" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); } }}>
      <button type="button" className="wb-list-row !min-h-[34px]" aria-expanded={open} aria-label={`Project: ${folderName(active)}. Switch project`} title={active} onClick={() => (open ? close() : setOpen(true))}>
        <Folder size={14} strokeWidth={1.75} />
        <span className="min-w-[45%] flex-1 truncate text-[13px] font-medium text-text-primary">{folderName(active) || 'Choose a project'}</span>
        <span className="end !flex-initial flex min-w-0 items-center gap-2"><BranchLabel dir={active} /><ChevronDown size={13} className={open ? 'rotate-180' : ''} /></span>
      </button>
      {open && (
        <div className="border-t border-border pb-1">
          {paths.length > 6 && (
            <div className="px-3 py-1.5">
              <Input size="sm" autoFocus leftIcon={<Search />} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a project" aria-label="Find a project"
                onKeyDown={(e) => { if (e.key === 'Enter' && shown.length) pick(shown[0]); }} />
            </div>
          )}
          <div role="listbox" aria-label="Projects" className="max-h-[45vh] overflow-y-auto">
            {shown.map((path) => (
              <div key={path} className="group relative">
                <button type="button" role="option" aria-selected={path === active} onClick={() => pick(path)} className={`wb-list-row ${onRemove ? '!pr-9' : ''}`} title={path}>
                  <span className="truncate">{folderName(path)}</span>
                  <span className="end min-w-0"><BranchLabel dir={path} /></span>
                </button>
                {onRemove && <button type="button" className="wb-icon-btn !absolute right-1.5 top-px opacity-0 focus-visible:opacity-100 group-hover:opacity-100" title="Take off this list. The folder stays." aria-label={`Take ${folderName(path)} off the list`} onClick={() => onRemove(path)}><X size={12} /></button>}
              </div>
            ))}
            {!shown.length && <p className="wb-note px-3 py-1">No project matches.</p>}
          </div>
          <p className="wb-note px-3 pt-1">To add one, right-click its folder in the file explorer.</p>
        </div>
      )}
    </div>
  );
}
