import type { FileNode } from '../components/ui/file-tree';
import { parseLsLine } from './parseLs';

/** Nested nodes for the file tree from per-folder `ls` listings. Only open folders are walked; unloaded ones are empty. */
export function buildFileNodes(
  listing: (path: string) => string | undefined,
  open: Set<string>,
  showDotfiles = true,
  path = '.',
): FileNode[] {
  const seen = new Set<string>();
  const nodes: FileNode[] = [];
  for (const line of (listing(path) || '').split('\n')) {
    const entry = parseLsLine(line);
    if (!entry || seen.has(entry.name) || (!showDotfiles && entry.name.startsWith('.'))) continue;
    seen.add(entry.name);
    const full = path === '.' ? entry.name : `${path}/${entry.name}`;
    nodes.push(entry.isDir ? { name: entry.name, children: open.has(full) ? buildFileNodes(listing, open, showDotfiles, full) : [] } : { name: entry.name });
  }
  return nodes;
}
