import { FolderGit2 } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';
import { FileExplorer, type FileExplorerProps } from './FileExplorer';
import { ProjectSwitcher } from './ProjectSwitcher';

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
      <ProjectSwitcher paths={repos} active={current} onSelect={onSelect} onRemove={onRemove} />
      <div className="min-h-0 flex-1"><FileExplorer key={current} {...explorer} root={current} title="Files" /></div>
    </div>
  );
}
