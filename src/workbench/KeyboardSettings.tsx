import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RotateCcw, Search, X } from 'lucide-react';
import { eventToKey, findConflicts, formatKey, getCommands, isKeyCustomised, isUsableShortcut, keyFor, resetAllKeys, setKey, setRecordingShortcut, useKeyOverrides, type Command } from './commands';
import { Button } from '../components/ui/Button';
import { confirmDialog } from '../utils/confirm';

const SCOPE_LABEL = { global: 'Everywhere', files: 'Editor', terminal: 'Terminal' };

function Recorder({ command, commands, onDone }: { command: Command; commands: Command[]; onDone: () => void }) {
  const [key, setPressed] = useState('');
  const conflicts = findConflicts(key, command, commands);
  const bad = key && !isUsableShortcut(key);

  useEffect(() => {
    setRecordingShortcut(true);
    const onKey = (e: KeyboardEvent) => {
      // Tab and plain Enter/Escape keep their normal meaning, so the recorder is never a keyboard trap.
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) return onDone();
      const pressed = eventToKey(e);
      if (pressed) setPressed(pressed);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      setRecordingShortcut(false);
    };
  }, [onDone]);

  const save = (takeOver: boolean) => {
    if (takeOver) conflicts.forEach((c) => setKey(c.id, ''));
    setKey(command.id, key);
    onDone();
  };

  return (
    <div className="wb-recorder">
      <span role="status" className="wb-recorder-key">{key ? formatKey(key) : 'Press a shortcut'}</span>
      {bad && <p>Use Ctrl, Alt or a function key, so it does not get in the way of typing.</p>}
      {!bad && conflicts.length > 0 && <p><AlertTriangle size={12} aria-hidden /> Already used by {conflicts.map((c) => c.title).join(', ')}.</p>}
      <span className="flex gap-1.5">
        <Button size="sm" autoFocus disabled={!key || !!bad} onClick={() => save(conflicts.length > 0)}>{conflicts.length ? 'Move it here' : 'Save'}</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </span>
    </div>
  );
}

export function KeyboardSettings() {
  const overrides = useKeyOverrides();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const commands = useMemo(
    () => getCommands().filter((c) => !c.hidden).sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [overrides, editing],
  );
  const q = query.trim().toLowerCase();
  const shown = commands.filter((c) => !q || `${c.category} ${c.title} ${formatKey(keyFor(c))}`.toLowerCase().includes(q));
  const conflictCount = commands.filter((c) => findConflicts(keyFor(c), c, commands).length).length;
  const stop = useMemo(() => () => setEditing(null), []);

  return (
    <div className="p-6 max-w-4xl space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="text-sm font-bold text-text-primary">Keyboard shortcuts</h2>
          <p className="text-xs text-text-secondary mt-0.5">
            {conflictCount ? `${conflictCount} commands share a shortcut.` : 'No conflicts.'} Inside a terminal, plain Ctrl+letter keys go to the shell.
          </p>
        </div>
        <label className="wb-bar-search w-56"><Search size={12} aria-hidden /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Command or key" aria-label="Search shortcuts" /></label>
        <Button size="sm" variant="outline" disabled={!Object.keys(overrides).length} onClick={async () => { if (await confirmDialog('Put every shortcut back to its default?', { title: 'Reset shortcuts', confirmLabel: 'Reset', server: null })) resetAllKeys(); }}>Reset all</Button>
      </div>
      <table className="wb-keys">
        <thead><tr><th scope="col">Command</th><th scope="col">Shortcut</th><th scope="col">Where</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {shown.map((c) => {
            const key = keyFor(c);
            const conflicts = findConflicts(key, c, commands);
            return (
              <tr key={c.id}>
                <td><span className="text-text-muted">{c.category}: </span>{c.title}</td>
                <td>
                  {editing === c.id ? <Recorder command={c} commands={commands} onDone={stop} /> : (
                    <button type="button" className="wb-key-button" onClick={() => setEditing(c.id)} aria-label={`Change shortcut for ${c.title}${key ? `, now ${formatKey(key)}` : ''}`}>
                      {key ? <kbd>{formatKey(key)}</kbd> : <span className="text-text-muted">Add</span>}
                      {conflicts.length > 0 && <AlertTriangle size={12} className="text-warning" aria-label={`Also used by ${conflicts.map((x) => x.title).join(', ')}`} />}
                    </button>
                  )}
                </td>
                <td className="text-text-secondary">{SCOPE_LABEL[c.scope ?? 'global']}</td>
                <td>
                  <span className="flex justify-end gap-0.5">
                    {key && <button type="button" className="wb-icon-btn" title="Remove shortcut" aria-label={`Remove shortcut for ${c.title}`} onClick={() => setKey(c.id, '')}><X size={12} /></button>}
                    {isKeyCustomised(c.id) && <button type="button" className="wb-icon-btn" title="Reset to default" aria-label={`Reset shortcut for ${c.title}`} onClick={() => setKey(c.id, null)}><RotateCcw size={12} /></button>}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!shown.length && <p className="wb-palette-empty">No command matches “{query}”.</p>}
    </div>
  );
}
