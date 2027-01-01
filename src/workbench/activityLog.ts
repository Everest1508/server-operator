import { createStore, useStore } from './store';

export type ActivityLevel = 'info' | 'success' | 'warning' | 'error';

export interface ActivityEntry {
  id: number;
  at: number;
  level: ActivityLevel;
  source: string;
  message: string;
  detail?: string;
}

const MAX_ENTRIES = 500;
let nextId = 1;

/** In memory only: it can contain host names and error text, so it is not written to disk. */
export const activityStore = createStore<ActivityEntry[]>([]);
export const useActivity = () => useStore(activityStore);

export function logActivity(level: ActivityLevel, source: string, message: string, detail?: string) {
  activityStore.set((prev) => [...prev, { id: nextId++, at: Date.now(), level, source, message, detail }].slice(-MAX_ENTRIES));
}

export const clearActivity = () => activityStore.set([]);

/** Record uncaught renderer errors, which would otherwise only show in the developer tools. */
export function installErrorLogging(): () => void {
  const onError = (e: ErrorEvent) => {
    // Chromium reports this harmless layout notice as an error event.
    if (/ResizeObserver loop/.test(e.message)) return;
    logActivity('error', 'Application', e.message, e.error?.stack);
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    const r = e.reason;
    // Monaco cancels its own work when a tab closes.
    if (r?.name === 'Canceled' || r?.type === 'cancelation') return;
    logActivity('error', 'Application', r instanceof Error ? r.message : String(r), r instanceof Error ? r.stack : undefined);
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
