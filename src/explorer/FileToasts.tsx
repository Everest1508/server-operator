import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Check, CircleAlert, Copy, X } from 'lucide-react';
import { createStore, useStore } from '../workbench/store';
import { fileApi, formatSize } from './fileApi';

interface UndoToast { id: number; text: string; undo: () => Promise<void> }
const undoStore = createStore<UndoToast | null>(null);
let nextId = 1;

/** Offers to take back the last file action. A new one replaces it. */
export const offerUndo = (text: string, undo: () => Promise<void>) => undoStore.set({ id: nextId++, text, undo });
export async function undoLast() {
  const t = undoStore.get();
  if (!t) return;
  undoStore.set(null);
  await t.undo();
}

interface Transfer {
  id: string;
  label: string;
  direction: 'upload' | 'download' | 'copy';
  status: 'progress' | 'done' | 'error' | 'cancelled';
  doneFiles: number;
  totalFiles: number;
  done: number;
  total: number;
  error?: string;
  savedTo?: string;
}

const VERB = { upload: ['Uploading', 'Uploaded'], download: ['Downloading', 'Downloaded'], copy: ['Copying', 'Copied'] };
const ICON = { upload: ArrowUpFromLine, download: ArrowDownToLine, copy: Copy };

export function FileToasts() {
  const undo = useStore(undoStore);
  const [transfers, setTransfers] = useState<Transfer[]>([]);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => undoStore.set(null), 12000);
    return () => clearTimeout(t);
  }, [undo]);

  useEffect(() => {
    const drop = (id: string) => setTransfers((list) => list.filter((t) => t.id !== id));
    const on = (e: Event) => {
      const t = (e as CustomEvent<Transfer>).detail;
      setTransfers((list) => (list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? t : x)) : [...list, t]));
      if (t.status === 'done' || t.status === 'cancelled') setTimeout(() => drop(t.id), t.status === 'done' ? 5000 : 1500);
    };
    window.addEventListener('file-transfer', on);
    return () => window.removeEventListener('file-transfer', on);
  }, []);

  return (
    <>
      {transfers.map((t) => {
        const Icon = t.status === 'error' ? CircleAlert : t.status === 'done' ? Check : ICON[t.direction];
        const percent = t.total ? Math.floor((t.done / t.total) * 100) : 0;
        const running = t.status === 'progress';
        return (
          <div key={t.id} role="status" className="fx-toast">
            <Icon size={15} className={`shrink-0 ${t.status === 'error' ? 'text-error' : t.status === 'done' ? 'text-success' : 'text-accent'}`} />
            <div className="min-w-0 flex-1">
              <p className="truncate">{t.status === 'error' ? 'Transfer failed' : t.status === 'cancelled' ? 'Cancelled' : VERB[t.direction][running ? 0 : 1]} {t.label}</p>
              <p className="truncate text-text-muted" title={t.error ?? t.savedTo}>
                {t.error ?? t.savedTo ?? (t.totalFiles > 1 ? `${t.doneFiles} of ${t.totalFiles} files, ` : '') + `${formatSize(t.done)} of ${formatSize(t.total)}`}
              </p>
              {running && <div className="fx-progress" role="progressbar" aria-label={`${VERB[t.direction][0]} ${t.label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><div style={{ width: `${percent}%` }} /></div>}
            </div>
            {running
              ? <button type="button" className="text" onClick={() => fileApi.cancel(t.id)}>Cancel</button>
              : <button type="button" className="wb-icon-btn" aria-label="Dismiss" onClick={() => setTransfers((l) => l.filter((x) => x.id !== t.id))}><X size={13} /></button>}
          </div>
        );
      })}
      {undo && (
        <div role="status" className="fx-toast">
          <span className="min-w-0 flex-1 truncate">{undo.text}</span>
          <button type="button" className="text" onClick={() => void undoLast()}>Undo</button>
          <button type="button" className="wb-icon-btn" aria-label="Dismiss" onClick={() => undoStore.set(null)}><X size={13} /></button>
        </div>
      )}
    </>
  );
}
