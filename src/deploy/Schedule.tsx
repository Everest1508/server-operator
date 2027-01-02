import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Square, Trash2, X } from 'lucide-react';
import type { ProxySettings, ServerConnection } from '../types';
import { Button } from '../components/ui/Button';
import { Textarea } from '../components/ui/Textarea';
import { Message, Section, Status, type Tone } from '../components/ui/view';
import { DateTimePicker } from '../components/DateTimePicker';
import { pushNotification } from '../utils/notifications';
import { buildScheduleCancelCommand, buildScheduleInstallCommand } from '../utils/scheduleCommand';
import { stopScheduledJob } from '../utils/useScheduleWatcher';

type Row = Awaited<ReturnType<NonNullable<typeof window.serverOperator>['scheduleList']>>[number];

const onWindows = (s: ServerConnection) => (s.connectionType === 'local' || s.id === 'dummy') && window.serverOperator?.platform === 'win32';
const formatTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const CHANGED = 'serop-schedule-changed';

/** Picks a time for a command. Without `command` it asks for one. */
export function ScheduleForm({ server, proxy, project, command, onClose }: { server: ServerConnection; proxy: ProxySettings; project: string; command?: string; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [runAt, setRunAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const schedule = async () => {
    const api = window.serverOperator;
    const text = (command ?? typed).trim();
    const at = new Date(runAt);
    if (!text) { setError('Type the command to run.'); return; }
    if (!runAt || Number.isNaN(at.getTime())) { setError('Pick a date and time.'); return; }
    if (at.getTime() <= Date.now() - 60000) { setError('Pick a time in the future.'); return; }
    setBusy(true);
    setError('');
    try {
      const marker = crypto.randomUUID();
      const installed = await api.runCommand({ connection: server, command: buildScheduleInstallCommand(text, at, marker, onWindows(server), project || undefined), proxy: proxy.enabled ? proxy : undefined });
      if (!installed.ok || (installed.code ?? 0) !== 0) { setError(installed.error || installed.stderr || 'The server did not accept the job. Is crontab available on it?'); return; }
      const saved = await api.scheduleCreate({ serverId: server.id, serverName: server.name, command: text, runAt: at.toISOString(), marker });
      if (!saved.ok) { setError(saved.error || 'The job is on the server, but could not be added to this list.'); return; }
      pushNotification({ kind: 'info', title: 'Command scheduled', message: `${server.name}: ${text.split('\n')[0]}\nRuns ${formatTime(at.toISOString())}. You will get a notification when it has run.` });
      window.dispatchEvent(new Event(CHANGED));
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {command === undefined && <Textarea size="sm" rows={2} autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Command to run" aria-label="Command to run" />}
      <DateTimePicker ariaLabel="Run at" value={runAt} onChange={setRunAt} />
      <p className="wb-note">Runs once, on the server's own clock. Serop doesn't need to stay open.</p>
      {error && <Message>{error}</Message>}
      <div className="flex gap-1.5">
        <Button size="sm" onClick={schedule} loading={busy}><CalendarClock size={12} />Schedule</Button>
        <Button size="sm" variant="outline" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

const TONE: Record<Row['status'], Tone> = { scheduled: 'accent', running: 'warning', ran: 'success', error: 'error', cancelled: 'muted' };
const WORD: Record<Row['status'], string> = { scheduled: 'Waiting', running: 'Running', ran: 'Done', error: 'Failed', cancelled: 'Cancelled' };

/** Scheduled commands of this server. Takes no space when there are none. */
export function ScheduledList({ server, proxy }: { server: ServerConnection; proxy: ProxySettings }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => { setRows((await window.serverOperator?.scheduleList({ serverId: server.id })) ?? []); }, [server.id]);

  const pending = rows.some((r) => r.status === 'scheduled' || r.status === 'running');
  useEffect(() => {
    void load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [pending, load]);

  const act = async (row: Row) => {
    const api = window.serverOperator;
    setBusyId(row.id);
    setError('');
    try {
      if (row.status === 'running') await stopScheduledJob(server, proxy, row.id, row.marker);
      else if (row.status === 'scheduled') {
        const res = await api.runCommand({ connection: server, command: buildScheduleCancelCommand(row.marker, onWindows(server)), proxy: proxy.enabled ? proxy : undefined });
        if (!res.ok) { setError(res.error || res.stderr || 'Could not cancel it on the server.'); return; }
        await api.scheduleUpdateStatus({ id: row.id, status: 'cancelled' });
      } else await api.scheduleDelete({ id: row.id });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (!rows.length) return null;
  return (
    <div className="max-h-[35%] shrink-0 overflow-y-auto border-t border-border">
      <Section id="deploy-schedule" title="Scheduled" count={rows.length} flush>
        {error && <div className="px-3 pb-1.5"><Message>{error}</Message></div>}
        {rows.map((r) => {
          const label = r.status === 'scheduled' ? 'Cancel' : r.status === 'running' ? 'Stop' : 'Remove from list';
          const Icon = r.status === 'scheduled' ? X : r.status === 'running' ? Square : Trash2;
          return (
            <div key={r.id} className="wb-list-row">
              <span className="min-w-0 flex-1" title={r.command}>
                <span className="block truncate font-mono">{r.command}</span>
                <span className="flex gap-2 text-text-muted"><Status tone={TONE[r.status]} busy={r.status === 'running'}>{WORD[r.status]}</Status>{formatTime(r.runAt)}</span>
              </span>
              <button type="button" className="wb-icon-btn end" disabled={busyId === r.id} title={label} aria-label={label} onClick={() => void act(r)}><Icon size={12} /></button>
            </div>
          );
        })}
      </Section>
    </div>
  );
}
