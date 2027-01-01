import { useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { DiffEditor } from '@monaco-editor/react';
import { File, Folder, RotateCcw, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { confirmDialog } from '../utils/confirm';
import { SEROP_EDITOR_THEME, defineSeropTheme, languageFromPath, registerServerLanguages } from '../utils/monacoSetup';
import { fileApi, formatDate, formatSize, nameOf, onSudoPassword, type Access, type Conflict, type TrashItem } from './fileApi';

/** Shows a dialog outside the app tree and resolves with what it was closed with. */
function showDialog<T>(render: (close: (value: T) => void) => ReactNode): Promise<T> {
  return new Promise((resolve) => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    root.render(render((value) => { root.unmount(); host.remove(); resolve(value); }));
  });
}

/** Asks what to do about names that are already taken. Null: cancelled. */
export const conflictDialog = (names: string[], where: string) => showDialog<Exclude<Conflict, 'ask'> | null>((close) => (
  <Dialog open onOpenChange={(o) => { if (!o) close(null); }}>
    <DialogContent className="max-w-lg">
      <DialogTitle>{names.length === 1 ? `“${names[0]}” already exists` : `${names.length} items already exist`}</DialogTitle>
      <DialogDescription>In {where}. Replaced items go to the trash, so you can get them back.</DialogDescription>
      {names.length > 1 && <ul className="max-h-36 overflow-y-auto font-mono text-xs text-text-secondary">{names.map((n) => <li key={n} className="truncate">{n}</li>)}</ul>}
      <DialogFooter>
        <Button variant="outline" onClick={() => close(null)}>Cancel</Button>
        {names.length > 1 && <Button variant="outline" onClick={() => close('skip')}>Skip these</Button>}
        <Button variant="outline" autoFocus onClick={() => close('rename')}>Keep both</Button>
        <Button variant="destructive" onClick={() => close('replace')}>Replace</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
));

function Trash({ access, close }: { access: Access; close: (restored: string[] | null) => void }) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState<string[]>([]);
  const load = async () => {
    const r = await fileApi.trashList(access);
    if (r.ok) setItems(r.items ?? []); else setError(r.error ?? 'Could not read the trash');
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (work: () => Promise<{ ok: boolean; error?: string; restored?: string[] }>) => {
    setBusy(true);
    setError('');
    const r = await work();
    if (!r.ok) setError(r.error ?? 'That did not work');
    if (r.restored) setRestored((prev) => [...prev, ...r.restored!]);
    setPicked(new Set());
    await load();
    setBusy(false);
  };
  const total = (items ?? []).reduce((n, i) => n + (i.size ?? 0), 0);
  const some = picked.size > 0;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(restored.length ? restored : null); }}>
      <DialogContent className="max-w-2xl">
        <DialogTitle>Trash on {access.connection.name}</DialogTitle>
        <DialogDescription>{items?.length ? `${items.length} item${items.length === 1 ? '' : 's'}${total ? `, ${formatSize(total)}` : ''}. They use disk space until you delete them for good.` : 'Deleted and replaced files wait here until you empty it.'}</DialogDescription>
        {error && <p role="alert" className="text-xs text-error">{error}</p>}
        <ul className="max-h-[46vh] min-h-24 overflow-y-auto rounded-md border border-border">
          {items === null && !error && <li className="fx-note">Reading…</li>}
          {items?.length === 0 && <li className="wb-palette-empty">The trash is empty.</li>}
          {items?.map((i) => (
            <li key={i.id}>
              <label className="flex items-center gap-2.5 border-b border-border px-3 py-1.5 text-xs hover:bg-bg-tertiary/40">
                <input type="checkbox" checked={picked.has(i.id)} onChange={() => setPicked((p) => { const n = new Set(p); if (!n.delete(i.id)) n.add(i.id); return n; })} />
                {i.isDir ? <Folder size={14} className="shrink-0 text-text-secondary" /> : <File size={14} className="shrink-0 text-text-secondary" />}
                <span className="min-w-0 flex-1"><b className="block truncate font-medium text-text-primary">{nameOf(i.path)}</b><span className="block truncate font-mono text-text-muted" title={i.path}>{i.path}</span></span>
                <span className="shrink-0 tabular-nums text-text-muted">{i.size !== null && formatSize(i.size)}</span>
                <span className="w-24 shrink-0 text-right tabular-nums text-text-muted">{formatDate(i.at)}</span>
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="softDestructive" className="mr-auto" disabled={busy || !items?.length} onClick={async () => {
            const n = some ? picked.size : items!.length;
            if (await confirmDialog(`Delete ${n} item${n === 1 ? '' : 's'} for good?\n\nThis cannot be undone.`, { title: 'Delete for good', confirmLabel: 'Delete' })) await run(() => fileApi.trashEmpty(access, some ? [...picked] : undefined));
          }}><Trash2 size={13} />{some ? 'Delete selected' : 'Empty trash'}</Button>
          <Button variant="outline" onClick={() => close(restored.length ? restored : null)}>Close</Button>
          <Button disabled={busy || !some} onClick={() => run(() => fileApi.trashRestore(access, [...picked]))}><RotateCcw size={13} />Put back</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Resolves with the absolute paths that were put back. */
export const trashDialog = (access: Access) => showDialog<string[] | null>((close) => <Trash access={access} close={close} />);

function Compare({ access, paths, close }: { access: Access; paths: [string, string]; close: (v: null) => void }) {
  const [texts, setTexts] = useState<[string, string] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void Promise.all(paths.map((filePath) => fileApi.read(access, filePath))).then((r) => {
      const bad = r.find((x) => !x.ok || x.isBinary);
      if (bad) setError(bad.isBinary ? 'Only text files can be compared.' : bad.error ?? 'Could not read the files');
      else setTexts([r[0].content ?? '', r[1].content ?? '']);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(null); }}>
      <DialogContent className="flex h-[84vh] max-w-[92vw] flex-col">
        <DialogTitle>Compare files</DialogTitle>
        <DialogDescription className="flex gap-4 font-mono"><span className="min-w-0 flex-1 truncate">{paths[0]}</span><span className="min-w-0 flex-1 truncate">{paths[1]}</span></DialogDescription>
        <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
          {error ? <p role="alert" className="wb-palette-empty">{error}</p> : texts && (
            <DiffEditor
              original={texts[0]} modified={texts[1]} language={languageFromPath(paths[1])} theme={SEROP_EDITOR_THEME}
              // The wrapper frees the texts before the editor that shows them, which throws. Keep them, and free them after.
              keepCurrentOriginalModel keepCurrentModifiedModel
              onMount={(editor) => { const m = editor.getModel(); editor.onDidDispose(() => setTimeout(() => { m?.original.dispose(); m?.modified.dispose(); })); }}
              beforeMount={(m) => { registerServerLanguages(m); defineSeropTheme(m); }}
              options={{ readOnly: true, automaticLayout: true, fontSize: 13, scrollBeyondLastLine: false, minimap: { enabled: false } }}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
export const compareDialog = (access: Access, paths: [string, string]) => showDialog<null>((close) => <Compare access={access} paths={paths} close={close} />);

function SudoPassword({ access, saving, close }: { access: Access; /** The file being saved, when that is why root is needed. */ saving?: string; close: (ok: boolean) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const local = access.connection.connectionType === 'local';
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(false); }}>
      <DialogContent overlayClassName="z-[1000000]" className="z-[1000000] max-w-sm">
        <DialogTitle>{saving ? `Save “${saving}” as root` : 'Sudo password'}</DialogTitle>
        <DialogDescription>
          {saving && 'Your user is not allowed to change this file. '}
          Enter {local ? 'your password for this computer' : `the sudo password for ${access.connection.username} on ${access.connection.name}`}. You won't be asked again for 15 minutes, and it is never saved.
        </DialogDescription>
        <form onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await fileApi.sudoUnlock(access, password);
          setBusy(false);
          if (r.ok) close(true); else { setError(r.error ?? 'That did not work'); setPassword(''); }
        }}>
          <Input type="password" autoFocus autoComplete="off" aria-label="Sudo password" aria-invalid={!!error || undefined} value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} />
          {error && <p role="alert" className="mt-1.5 text-xs text-error">{error}</p>}
          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={!password}>{saving ? 'Save as root' : 'Continue as root'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
onSudoPassword((access) => showDialog<boolean>((close) => <SudoPassword access={access} close={close} />));

/**
 * Saves a file, and when the user is not allowed to change it, offers to save it as root in a single step: the password
 * box when one is needed, otherwise one button. `asRoot` tells the caller root was used.
 */
export async function saveFile(access: Access, o: { path: string; content: string; expectedMtime?: number }) {
  const res = await fileApi.write(access, o);
  const { connection } = access;
  if (res.ok || !res.denied || access.sudo || connection.projectLock) return { ...res, asRoot: !!access.sudo };
  const name = nameOf(o.path);
  const ready = (await fileApi.sudoReady(access)).ready;
  // Production always asks for its name as well.
  if (ready || connection.production) {
    const ok = await confirmDialog(`Your user is not allowed to change "${name}".\n\nSave it as root instead?`, { title: 'Permission denied', confirmLabel: 'Save as root', danger: !!connection.production, server: connection });
    if (!ok) return { ...res, error: 'Not saved: permission denied.', asRoot: false };
  }
  if (!ready && !(await showDialog<boolean>((close) => <SudoPassword access={access} saving={name} close={close} />))) {
    return { ...res, error: 'Not saved: permission denied.', asRoot: false };
  }
  return { ...(await fileApi.write({ ...access, sudo: true }, o)), asRoot: true };
}
