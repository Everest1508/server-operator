import { createStore, useStore } from '../workbench/store';

/** The backup being saved. Kept outside the view, so leaving Database or changing server does not lose track of it. */
export interface ExportJob { id: string; name: string; received: number; written: number; speed: number }
const job = createStore<ExportJob | null>(null);
export const useExportJob = () => useStore(job);

type Result<T> = ({ ok: true } & T & { cancelled?: undefined; noTool?: undefined; error?: undefined }) | { ok: false; error?: string; cancelled?: boolean; noTool?: boolean };

export async function runExport<T>(action: 'save' | 'text', opts: Record<string, unknown>, name: string): Promise<Result<T>> {
  if (job.get()) return { ok: false, error: 'Another backup is still being saved.' };
  const id = crypto.randomUUID();
  job.set({ id, name, received: 0, written: 0, speed: 0 });
  const follow = (e: Event) => {
    const d = (e as CustomEvent<ExportJob>).detail;
    if (d.id === id) job.set((j) => j && { ...j, ...d });
  };
  window.addEventListener('db-export-progress', follow);
  try {
    return await window.serverOperator!.dbExport(action, { id, ...opts });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    window.removeEventListener('db-export-progress', follow);
    job.set(null);
  }
}
export const cancelExport = () => { const j = job.get(); if (j) void window.serverOperator?.dbExport('cancel', { id: j.id }); };

export function size(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}
