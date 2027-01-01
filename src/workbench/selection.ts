import { createStore, useStore } from './store';
import { prefsStore } from './prefs';

/** What the inspector describes. Views set it; the inspector never needs to know about the views. */
export type Selection =
  | { kind: 'app' }
  | { kind: 'server'; id: string }
  | { kind: 'file'; path: string; isDir?: boolean; sudo?: boolean }
  | { kind: 'container'; id: string };

const selectionStore = createStore<Selection>({ kind: 'app' });
export const useSelection = () => useStore(selectionStore);

export function select(next: Selection) {
  if (prefsStore.get().inspectorLocked) return;
  if (JSON.stringify(selectionStore.get()) !== JSON.stringify(next)) selectionStore.set(next);
}
