import { useEffect, useState } from 'react';
import { Download, CheckCircle2, XCircle, X } from 'lucide-react';

interface DownloadState {
  id: string;
  name: string;
  status: 'progress' | 'done' | 'error';
  done?: number;
  total?: number;
  savedTo?: string;
  error?: string;
}

function formatMB(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** One card per file download: progress bar, then where it was saved or why it failed. */
export function DownloadToasts() {
  const [items, setItems] = useState<DownloadState[]>([]);

  useEffect(() => {
    const onProgress = (e: Event) => {
      const next = (e as CustomEvent<DownloadState>).detail;
      setItems((list) =>
        list.some((d) => d.id === next.id) ? list.map((d) => (d.id === next.id ? next : d)) : [...list, next],
      );
    };
    window.addEventListener('download-progress', onProgress);
    return () => window.removeEventListener('download-progress', onProgress);
  }, []);

  return (
    <>
      {items.map((d) => {
        const percent = d.total ? Math.floor(((d.done || 0) / d.total) * 100) : 0;
        return (
          <div
            key={d.id}
            role="status"
            className="pointer-events-auto w-80 rounded-xl border border-border/40 bg-bg-secondary shadow-lg px-4 py-3 text-xs text-text-primary"
          >
            <div className="flex items-center gap-2">
              {d.status === 'done' ? (
                <CheckCircle2 size={15} className="text-success shrink-0" />
              ) : d.status === 'error' ? (
                <XCircle size={15} className="text-error shrink-0" />
              ) : (
                <Download size={15} className="text-accent shrink-0" />
              )}
              <span className="flex-1 min-w-0 truncate font-semibold">
                {d.status === 'done' ? 'Saved' : d.status === 'error' ? 'Download failed' : 'Downloading'}: {d.name}
              </span>
              {d.status !== 'progress' && (
                <button
                  type="button"
                  aria-label="Dismiss"
                  className="shrink-0 text-text-muted hover:text-text-primary cursor-pointer"
                  onClick={() => setItems((list) => list.filter((x) => x.id !== d.id))}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            {d.status === 'progress' && (
              <>
                <div
                  role="progressbar"
                  aria-label={`Downloading ${d.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={d.total ? percent : undefined}
                  className="mt-2 h-1.5 rounded-full bg-border/40 overflow-hidden"
                >
                  <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
                </div>
                <p className="mt-1.5 text-[11px] text-text-muted">
                  {d.total ? `${percent}% · ${formatMB(d.done || 0)} of ${formatMB(d.total)}` : 'Starting…'}
                </p>
              </>
            )}
            {d.status === 'done' && <p className="mt-1 text-[11px] text-text-muted break-all">Saved to {d.savedTo}</p>}
            {d.status === 'error' && <p className="mt-1 text-[11px] text-error break-words">{d.error}</p>}
          </div>
        );
      })}
    </>
  );
}
