import { useSyncExternalStore } from 'react';

export interface Store<T> {
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (cb: () => void) => () => void;
}

/** A small external store. With `key`, the value is read from and written to localStorage. */
export function createStore<T>(initial: T, key?: string, parse: (raw: unknown) => T = (raw) => raw as T): Store<T> {
  let value = initial;
  if (key) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) value = parse(JSON.parse(raw));
    } catch {
      // missing or damaged entry: keep the default
    }
  }
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      const resolved = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
      if (Object.is(resolved, value)) return;
      value = resolved;
      if (key) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
      }
      listeners.forEach((l) => l());
    },
    subscribe: (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}

export const useStore = <T,>(store: Store<T>): T => useSyncExternalStore(store.subscribe, store.get);
