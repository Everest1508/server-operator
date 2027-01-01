import { createStore, useStore } from './store';

export interface WorkbenchPrefs {
  /** Scales the shared spacing token, so every screen gets tighter or looser together. */
  density: 'compact' | 'comfortable';
  /** Reopen the files that were open on a server when it is connected again. */
  restoreFiles: boolean;
  /** Keep the inspector on its current item when the selection changes. */
  inspectorLocked: boolean;
}

export const DEFAULT_PREFS: WorkbenchPrefs = { density: 'compact', restoreFiles: true, inspectorLocked: false };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export const prefsStore = createStore<WorkbenchPrefs>(DEFAULT_PREFS, 'serop-workbench-prefs', (raw) => ({
  ...DEFAULT_PREFS,
  ...(isObject(raw) ? raw : {}),
}));
export const usePrefs = () => useStore(prefsStore);
export const updatePrefs = (patch: Partial<WorkbenchPrefs>) => prefsStore.set((p) => ({ ...p, ...patch }));

const applyDensity = () => { document.documentElement.dataset.density = prefsStore.get().density; };
applyDensity();
prefsStore.subscribe(applyDensity);

export interface EditorPrefs {
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: boolean;
  fontSize: number;
  whitespace: 'none' | 'boundary' | 'all';
}

export const DEFAULT_EDITOR_PREFS: EditorPrefs = { wordWrap: true, minimap: false, lineNumbers: true, fontSize: 13, whitespace: 'none' };

// Same key as before, so saved word wrap and minimap choices carry over.
export const editorPrefsStore = createStore<EditorPrefs>(DEFAULT_EDITOR_PREFS, 'serop-editor-prefs', (raw) => ({
  ...DEFAULT_EDITOR_PREFS,
  ...(isObject(raw) ? raw : {}),
}));
export const useEditorPrefs = () => useStore(editorPrefsStore);
export const updateEditorPrefs = (patch: Partial<EditorPrefs>) => editorPrefsStore.set((p) => ({ ...p, ...patch }));
