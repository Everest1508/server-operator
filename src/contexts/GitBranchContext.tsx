import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { GitBranch } from 'lucide-react';
import type { ProxySettings, ServerConnection } from '../types';

/** What a folder has checked out. All fields empty: the folder is not a git repo. */
export interface BranchInfo {
  branch?: string;
  /** Set instead of `branch` when no branch is checked out, for example after a rollback. */
  commit?: string;
  error?: string;
}

interface GitBranchValue {
  branches: Record<string, BranchInfo>;
  watch: (dir: string) => () => void;
  refresh: () => void;
}

const POLL_MS = 15000; // picks up a `git checkout` typed in a terminal

const GitBranchContext = createContext<GitBranchValue>({ branches: {}, watch: () => () => {}, refresh: () => {} });

/** Reads the branch of every folder a mounted label asks for, in one call, so all labels always agree. */
export function GitBranchProvider({ server, proxy, active, children }: {
  server: ServerConnection | null;
  proxy: ProxySettings;
  /** False while no view with branch labels is showing: nothing is read then. */
  active: boolean;
  children: ReactNode;
}) {
  const [state, setState] = useState<{ serverId: string; branches: Record<string, BranchInfo> }>({ serverId: '', branches: {} });
  const watched = useRef(new Map<string, number>());
  const latest = useRef({ server, proxy, active });
  latest.current = { server, proxy, active };
  const busy = useRef(false);
  const again = useRef(false);
  const timer = useRef(0);

  const load = useCallback(async (poll: boolean) => {
    const { server, proxy, active } = latest.current;
    const dirs = [...watched.current.keys()];
    const read = window.serverOperator?.gitBranches;
    if (!read || !server || !active || !dirs.length) return;
    if (busy.current) {
      if (!poll) again.current = true;
      return;
    }
    busy.current = true;
    try {
      const res = await read({ connection: server, proxy: proxy.enabled ? proxy : undefined, dirs, poll });
      if (res.ok && latest.current.server?.id === server.id) {
        setState((prev) => ({ serverId: server.id, branches: { ...(prev.serverId === server.id ? prev.branches : {}), ...res.branches } }));
      }
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        void load(false);
      }
    }
  }, []);

  // Short delay: labels that mount together, or a folder being typed, become one read.
  const refresh = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void load(false), 300);
  }, [load]);

  const watch = useCallback((dir: string) => {
    const count = watched.current.get(dir) ?? 0;
    watched.current.set(dir, count + 1);
    if (!count) refresh();
    return () => {
      const left = (watched.current.get(dir) ?? 1) - 1;
      if (left > 0) watched.current.set(dir, left);
      else watched.current.delete(dir);
    };
  }, [refresh]);

  useEffect(() => {
    if (!active) return;
    refresh();
    const poll = window.setInterval(() => { if (!document.hidden) void load(true); }, POLL_MS);
    // Git deploys and project commands both run as deploy jobs.
    const ended = ['deploy:job-finished', 'deploy:job-error', 'deploy:job-cancelled'];
    ended.forEach((name) => window.addEventListener(name, refresh));
    return () => {
      window.clearInterval(poll);
      ended.forEach((name) => window.removeEventListener(name, refresh));
    };
  }, [active, server?.id, refresh, load]);

  const branches = state.serverId === server?.id ? state.branches : undefined;
  const value = useMemo(() => ({ branches: branches ?? {}, watch, refresh }), [branches, watch, refresh]);
  return <GitBranchContext.Provider value={value}>{children}</GitBranchContext.Provider>;
}

/** Call after something that can move a folder to another branch or commit. */
export const useRefreshGitBranches = () => useContext(GitBranchContext).refresh;

export function useGitBranch(dir: string | null | undefined): BranchInfo | undefined {
  const { branches, watch } = useContext(GitBranchContext);
  const key = (dir ?? '').trim();
  useEffect(() => (key ? watch(key) : undefined), [key, watch]);
  return key ? branches[key] : undefined;
}

/** Branch name of a folder. Shows nothing for a folder that is not a git repo. */
export function BranchLabel({ dir, className = '' }: { dir: string | null | undefined; className?: string }) {
  const info = useGitBranch(dir);
  if (!info?.branch && !info?.commit && !info?.error) return null;
  const [text, title] = info.branch
    ? [info.branch, `Branch: ${info.branch}`]
    : info.commit
      ? [`no branch (${info.commit})`, `No branch is checked out. This folder is on commit ${info.commit}.`]
      : ['branch unavailable', info.error];
  return (
    <span title={title} className={`inline-flex items-center gap-1 min-w-0 font-mono text-[11px] font-normal ${info.branch ? 'text-text-secondary' : 'text-warning'} ${className}`}>
      <GitBranch size={11} className="shrink-0" aria-hidden />
      <span className="truncate">{text}</span>
    </span>
  );
}
