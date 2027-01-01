import { FolderGit2, X } from 'lucide-react';
import { BranchLabel } from '../contexts/GitBranchContext';
import { EmptyState } from '../components/ui/EmptyState';
import { FileExplorer, type FileExplorerProps } from './FileExplorer';

interface Props {
  /** Absolute project folders. */
  repos: string[];
  selected: string | null;
  onSelect: (path: string | null) => void;
  onRemove: (path: string) => void;
  explorer: Omit<FileExplorerProps, 'root'>;
}

/** Folders the user marked as projects, each with the same file explorer as the main one. */
export function ProjectsPanel({ repos, selected, onSelect, onRemove, explorer }: Props) {
  const current = selected && repos.includes(selected) ? selected : repos[0];
  if (!current) return <EmptyState icon={FolderGit2} title="No projects yet" message="Right-click a folder in the Explorer and choose Add as project." />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Projects" className="flex shrink-0 gap-px overflow-x-auto border-b border-border px-1.5 py-1">
        {repos.map((path) => (
          <div key={path} className={`group flex h-6 shrink-0 items-center rounded-md ${path === current ? 'bg-bg-tertiary text-text-primary' : 'text-text-secondary hover:text-text-primary'}`}>
            <button type="button" role="tab" aria-selected={path === current} title={path} onClick={() => onSelect(path)} className="max-w-40 truncate pl-2 pr-1 text-xs">{path.split('/').pop() || path}</button>
            <button type="button" title="Remove from this list. The folder is not touched." aria-label={`Remove ${path.split('/').pop()} from projects`} onClick={() => onRemove(path)} className="mr-1 grid size-4 place-items-center rounded-sm text-text-muted opacity-0 hover:text-text-primary focus-visible:opacity-100 group-hover:opacity-100"><X size={11} /></button>
          </div>
        ))}
      </div>
      <BranchLabel dir={current} className="shrink-0 px-3 pt-1.5" />
      <div className="min-h-0 flex-1"><FileExplorer key={current} {...explorer} root={current} /></div>
    </div>
  );
}
