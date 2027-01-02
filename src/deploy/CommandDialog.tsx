import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Textarea } from '../components/ui/Textarea';
import { Field, Message } from '../components/ui/view';
import { Select } from '../components/Select';

export interface CommandDraft { file: string; name: string; body: string }

/** What the project folder contains, so the deploy steps start with the right answers. */
export interface ProjectFacts { compose: boolean; npm: boolean; pip: boolean; npmMigrate: boolean; django: boolean }

const DEPS: Record<string, [label: string, line: string]> = {
  none: ['Nothing to install', ''],
  npm: ['npm install', 'npm install'],
  pip: ['pip install -r requirements.txt', 'pip install -r requirements.txt'],
};
const MIGRATIONS: Record<string, [label: string, line: string]> = {
  none: ['No migrations', ''],
  npm: ['npm run migrate', 'npm run migrate'],
  django: ['python manage.py migrate', 'python manage.py migrate'],
};
const START: Record<string, [label: string, line: (service: string) => string]> = {
  compose: ['Docker Compose: build and start', () => 'docker compose up -d --build'],
  pm2: ['PM2: restart', (s) => `pm2 restart ${s}`],
  systemd: ['systemd: restart', (s) => `sudo systemctl restart ${s}`],
  none: ["Don't restart anything", () => ''],
};
const options = (o: Record<string, [string, unknown]>) => Object.entries(o).map(([value, [label]]) => ({ value, label }));

/** Adds or changes one command. `deploy` adds questions that write the usual deploy steps. */
export function CommandDialog({ mode, draft, files, loadFacts, onSave, onRun, onClose }: {
  mode: 'add' | 'edit' | 'deploy';
  draft: CommandDraft;
  files: string[];
  loadFacts: () => Promise<ProjectFacts>;
  /** Resolves with what went wrong, or nothing when it was saved. */
  onSave: (draft: CommandDraft) => Promise<string | undefined>;
  onRun?: (body: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(draft.name);
  const [file, setFile] = useState(draft.file);
  const [body, setBody] = useState(draft.body);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState({ deps: 'none', migrate: 'none', start: 'none', service: '' });
  const needsService = steps.start === 'pm2' || steps.start === 'systemd';
  const badService = needsService && !/^[\w@.-]+$/.test(steps.service);

  const answer = (next: Partial<typeof steps>) => {
    const s = { ...steps, ...next };
    setSteps(s);
    setBody(['git pull --ff-only', DEPS[s.deps][1], MIGRATIONS[s.migrate][1], START[s.start][1](s.service.trim() || 'my-app')].filter(Boolean).join('\n'));
    setError('');
  };
  useEffect(() => {
    if (mode !== 'deploy') return;
    let gone = false;
    void loadFacts().then((f) => {
      if (gone) return;
      // With Docker the image installs its own packages.
      answer(f.compose ? { start: 'compose' } : { deps: f.npm ? 'npm' : f.pip ? 'pip' : 'none', migrate: f.django ? 'django' : f.npmMigrate ? 'npm' : 'none', start: f.npm ? 'pm2' : f.pip ? 'systemd' : 'none' });
    });
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (mode === 'deploy' && badService) { setError('Enter the name of the service to restart.'); return; }
    setBusy(true);
    setError('');
    const problem = await onSave({ file, name, body });
    setBusy(false);
    if (problem) setError(problem); else onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-lg gap-3" onInteractOutside={(e) => e.preventDefault()}>
        <DialogTitle>{mode === 'edit' ? 'Edit command' : mode === 'deploy' ? 'New deploy command' : 'New command'}</DialogTitle>
        <DialogDescription>
          {mode === 'deploy' ? 'Answer these and Serop writes the command. You can still change it below.' : 'Saved in the project, so everyone who works on it gets the same list.'}
        </DialogDescription>
        <Field label="Name" htmlFor="cmd-name"><Input size="sm" id="cmd-name" autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(''); }} placeholder="Restart api" /></Field>
        {mode !== 'edit' && files.length > 1 && <Field label="Group"><Select size="sm" value={file} onChange={setFile} options={files.map((f) => ({ value: f, label: f }))} /></Field>}
        {mode === 'deploy' && (
          <>
            <Field label="Install"><Select size="sm" value={steps.deps} onChange={(deps) => answer({ deps })} options={options(DEPS)} /></Field>
            <Field label="Migrate"><Select size="sm" value={steps.migrate} onChange={(migrate) => answer({ migrate })} options={options(MIGRATIONS)} /></Field>
            <Field label="Restart"><Select size="sm" value={steps.start} onChange={(start) => answer({ start })} options={options(START)} /></Field>
            {needsService && <Field label="Service name" htmlFor="cmd-service"><Input size="sm" id="cmd-service" className="font-mono" value={steps.service} onChange={(e) => answer({ service: e.target.value })} placeholder="my-app" /></Field>}
          </>
        )}
        <Field label="Commands" htmlFor="cmd-body" hint="One command per line. The next line only runs if the one before worked.">
          <Textarea size="sm" id="cmd-body" rows={6} value={body} onChange={(e) => { setBody(e.target.value); setError(''); }} placeholder="docker compose restart api" />
        </Field>
        {error && <Message>{error}</Message>}
        <DialogFooter>
          {onRun && <Button variant="outline" className="mr-auto" disabled={!body.trim()} onClick={() => { onRun(body); onClose(); }}><Play size={12} />Run once without saving</Button>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy} disabled={!name.trim() || !body.trim()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
