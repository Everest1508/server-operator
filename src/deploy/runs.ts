import { createStore } from '../workbench/store';

/** The last run of each project command, so the list can show what is running and how the last one ended. */
export interface Run {
  /** `sent`: typed into a shell that cannot tell when a command ends. */
  state: 'running' | 'done' | 'failed' | 'stopped' | 'sent';
  at: number;
  code?: number | null;
  error?: string;
  /** Runs as a background job. */
  jobId?: string;
  /** Runs in this terminal. */
  shellId?: string;
}

export const runKey = (serverId: string, project: string, file: string, name: string) => [serverId, project, file, name].join('\n');

/** A run that was going when the app closed has an unknown end, so it is forgotten. */
export const runsStore = createStore<Record<string, Run>>({}, 'serop-command-runs', (raw) =>
  Object.fromEntries(Object.entries((raw && typeof raw === 'object' ? raw : {}) as Record<string, Run>).filter(([, r]) => r && r.state !== 'running')));

export const setRun = (key: string, run: Run | null) => runsStore.set((all) => {
  const next = { ...all };
  if (run) next[key] = run; else delete next[key];
  return next;
});

/** Exit code 130 is Ctrl+C. */
export const endState = (code: number | null | undefined): Run['state'] => (code === 130 ? 'stopped' : code ? 'failed' : 'done');

interface Job { id: string; status: string; exitCode?: number | null; error?: string }
export function settleJob(job: Job | undefined) {
  if (!job || job.status === 'running') return;
  const hit = Object.entries(runsStore.get()).find(([, r]) => r.jobId === job.id && r.state === 'running');
  if (!hit) return;
  const state = job.status === 'cancelled' ? 'stopped' : job.status === 'error' ? 'failed' : endState(job.exitCode);
  setRun(hit[0], { state, at: Date.now(), code: job.exitCode, error: job.error });
}
for (const type of ['deploy:job-finished', 'deploy:job-error', 'deploy:job-cancelled']) {
  window.addEventListener(type, (e) => settleJob((e as CustomEvent<{ job?: Job }>).detail?.job));
}

/** The terminal closed: nobody will say how its command ended. */
export function forgetShell(shellId: string) {
  for (const [key, r] of Object.entries(runsStore.get())) if (r.shellId === shellId && r.state === 'running') setRun(key, null);
}
