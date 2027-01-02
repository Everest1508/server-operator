import { useEffect, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { Download, PanelRight, Play, Square } from 'lucide-react';
import { QueryLibrary, recordQueryHistory } from '../components/QueryLibrary';
import { Select } from '../components/Select';
import { Button } from '../components/ui/Button';
import { Message } from '../components/ui/view';
import { confirmDialog } from '../utils/confirm';
import { SEROP_EDITOR_THEME, defineSeropTheme, popupOptions } from '../utils/monacoSetup';
import { useEditorPrefs } from '../workbench/prefs';
import { showMenu } from '../workbench/Menu';
import { cellText, dbApi, saveText, toCsv, type DbType, type RunResult } from './dbApi';
import { Grid, type CellAt } from './Grid';
import { ValuePane } from './ValuePane';

interface SqlTabProps {
  serverId: string;
  dbType: DbType;
  /** Where history and saved queries belong. */
  scope: string;
  draftKey: string;
  initial?: string;
  visible: boolean;
  /** Something may have changed in the database. */
  onWrote: () => void;
}

const bare = (sql: string) => sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");
/** What is worth a question before it runs: it empties or removes a whole table. */
function dangers(sql: string): string[] {
  return bare(sql).split(';').map((s) => s.trim().replace(/\s+/g, ' ')).filter((s) => /^(drop|truncate)\b/i.test(s) || (/^(delete|update)\b/i.test(s) && !/\bwhere\b/i.test(s)));
}

export function SqlTab({ serverId, dbType, scope, draftKey, initial, visible, onWrote }: SqlTabProps) {
  const prefs = useEditorPrefs();
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const [text, setText] = useState(() => initial ?? localStorage.getItem(draftKey) ?? '');
  const [selected, setSelected] = useState(false);
  const [height, setHeight] = useState(180);
  const [limit, setLimit] = useState(1000);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<RunResult[]>([]);
  const [shown, setShown] = useState(0);
  const [error, setError] = useState<{ message: string; hint?: string; sql?: string } | null>(null);
  const [active, setActive] = useState<CellAt | null>(null);
  const [showValue, setShowValue] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const redis = dbType === 'redis';

  useEffect(() => {
    const t = setTimeout(() => { try { localStorage.setItem(draftKey, text); } catch { /* storage full */ } }, 400);
    return () => clearTimeout(t);
  }, [text, draftKey]);
  const put = (sql: string) => { editor.current?.setValue(sql); setText(sql); editor.current?.focus(); };

  const run = async () => {
    if (running) return;
    const model = editor.current?.getModel();
    const sel = editor.current?.getSelection();
    const part = model && sel && !sel.isEmpty() ? model.getValueInRange(sel) : '';
    const sql = part.trim() ? part : model?.getValue() ?? text;
    if (!sql.trim()) return;
    const risky = redis ? sql.split('\n').filter((l) => /^\s*flush(all|db)\b/i.test(l)) : dangers(sql);
    if (risky.length && !await confirmDialog(`This changes every row or removes the whole table:\n\n${risky.map((s) => s.slice(0, 160)).join('\n')}`, { confirmLabel: 'Run it' })) return;
    setRunning(true);
    setError(null);
    const started = performance.now();
    const r = await dbApi.run(serverId, sql, limit);
    setRunning(false);
    setActive(null);
    const failed = r.ok ? r.failed : { message: r.error, sql: undefined };
    const list = r.ok ? r.results : [];
    setResults(list);
    // Several statements: the last one with rows is what people wait for.
    setShown(Math.max(0, list.map((x) => x.columns.length > 0).lastIndexOf(true)));
    setError(failed ?? null);
    recordQueryHistory(scope, { query: sql, at: Date.now(), ok: !failed, rows: list.at(-1)?.rows.length, ms: Math.round(performance.now() - started), error: failed?.message });
    if (r.ok && r.wrote) onWrote();
  };
  const runRef = useRef(run);
  runRef.current = run;

  const split = (e: React.PointerEvent) => {
    e.preventDefault();
    const y = e.clientY;
    const max = (box.current?.clientHeight ?? 600) - 120;
    const move = (m: PointerEvent) => setHeight(Math.max(60, Math.min(max, height + m.clientY - y)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const result = results[shown];
  const mod = window.serverOperator?.platform === 'darwin' ? '⌘' : 'Ctrl+';
  return (
    <div ref={box} className="min-h-0 flex-1 flex-col" style={{ display: visible ? 'flex' : 'none' }}>
      <div className="wb-panel-bar text-xs">
        {running
          ? <Button variant="outline" size="sm" onClick={() => void dbApi.stop(serverId)}><Square size={11} />Stop</Button>
          : <Button size="sm" title={`${mod}Enter`} disabled={!text.trim()} onClick={() => void run()}><Play size={11} />{selected ? 'Run selection' : 'Run'}</Button>}
        <QueryLibrary scope={scope} currentQuery={text} onLoad={put} />
        {!redis && <span className="ml-auto flex items-center gap-1.5 text-text-muted">Show up to<Select size="sm" containerClassName="w-32" value={String(limit)} onChange={(v) => setLimit(Number(v))} options={[{ value: '100', label: '100 rows' }, { value: '1000', label: '1,000 rows' }, { value: '10000', label: '10,000 rows' }, { value: '0', label: 'All rows' }]} /></span>}
      </div>
      <div style={{ height }} className="shrink-0">
        <Editor
          height="100%"
          language={redis ? 'plaintext' : 'sql'}
          theme={SEROP_EDITOR_THEME}
          beforeMount={defineSeropTheme}
          defaultValue={text}
          onChange={(v) => setText(v ?? '')}
          onMount={(ed, monaco) => {
            editor.current = ed;
            ed.addAction({ id: 'serop.run', label: 'Run', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], run: () => void runRef.current() });
            ed.onDidChangeCursorSelection(() => setSelected(!(ed.getSelection()?.isEmpty() ?? true)));
          }}
          options={{ minimap: { enabled: false }, scrollBeyondLastLine: false, fontSize: prefs.fontSize, fontFamily: 'var(--font-mono)', lineNumbers: 'on', lineNumbersMinChars: 3, automaticLayout: true, wordWrap: 'on', renderLineHighlight: 'none', padding: { top: 6 }, contextmenu: false, ...popupOptions() }}
        />
      </div>
      <div role="separator" aria-orientation="horizontal" aria-label="Resize the editor" className="wb-split-h" onPointerDown={split} />
      {error && <div className="p-2"><Message>{error.message}{error.hint && `\n${error.hint}`}{error.sql && results.length > 0 && `\n\nStopped at: ${error.sql.slice(0, 200)}`}</Message></div>}
      {results.length > 1 && (
        <div role="tablist" aria-label="Results" className="wb-viewtabs h-[26px] shrink-0 border-b border-border">
          {results.map((r, i) => <button key={i} type="button" role="tab" aria-selected={i === shown} title={r.sql.slice(0, 300)} onClick={() => { setShown(i); setActive(null); }}>{i + 1}<span className="text-text-muted">{r.columns.length ? `${r.rows.length} rows` : r.affected !== undefined ? `${r.affected ?? 0} changed` : 'done'}</span></button>)}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {result?.columns.length ? (
          <Grid
            key={shown}
            label="Result"
            columns={result.columns}
            rows={result.rows}
            active={active}
            onActive={setActive}
            onOpenLong={() => setShowValue(true)}
            onMenu={(e, at) => showMenu(e, 'Cell', [
              { label: 'Copy', shortcut: 'Ctrl+C', run: () => void navigator.clipboard.writeText(cellText(result.rows[at.row][at.col])) },
              { label: 'Copy row as CSV', run: () => void navigator.clipboard.writeText(toCsv(result.columns.map((c) => c.name), [result.rows[at.row]])) },
              { label: 'Copy all as CSV', run: () => void navigator.clipboard.writeText(toCsv(result.columns.map((c) => c.name), result.rows)) },
            ])}
          />
        ) : <p className="flex-1 p-3 text-xs text-text-muted">{running ? 'Running…' : result ? (result.affected !== undefined && result.affected !== null ? `Done. ${result.affected} ${result.affected === 1 ? 'row' : 'rows'} changed.` : 'Done. No rows.') : error ? '' : redis ? 'One command per line, such as HGETALL user:1.' : `${mod}Enter runs everything, or only what is selected.`}</p>}
        {showValue && result?.columns.length > 0 && <ValuePane key={active ? `${shown}:${active.row}:${active.col}` : 'none'} column={active ? result.columns[active.col] : undefined} value={active ? result.rows[active.row]?.[active.col] : undefined} />}
      </div>
      {result && (
        <div className="flex h-[30px] shrink-0 items-center gap-2 border-t border-border bg-bg-secondary px-2 text-xs text-text-secondary">
          <span className="tabular-nums">{result.columns.length > 0 && (result.more ? `First ${result.rows.length.toLocaleString()} rows, there are more` : `${result.rows.length.toLocaleString()} ${result.rows.length === 1 ? 'row' : 'rows'}`)}</span>
          <span className="tabular-nums text-text-muted">{result.ms} ms</span>
          <span className="ml-auto flex">
            <button type="button" className="wb-icon-btn" title="Save as CSV" aria-label="Save as CSV" disabled={!result.columns.length} onClick={() => saveText(toCsv(result.columns.map((c) => c.name), result.rows), 'result.csv', 'text/csv')}><Download size={13} /></button>
            <button type="button" className="wb-icon-btn" title="Show the whole value" aria-label="Show the whole value" aria-pressed={showValue} onClick={() => setShowValue((v) => !v)}><PanelRight size={13} /></button>
          </span>
        </div>
      )}
    </div>
  );
}
