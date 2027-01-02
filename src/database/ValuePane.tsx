import { useEffect, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import { Button } from '../components/ui/Button';
import { Textarea } from '../components/ui/Textarea';
import { SEROP_EDITOR_THEME, defineSeropTheme, popupOptions } from '../utils/monacoSetup';
import { cellText, type Cell } from './dbApi';
import type { GridColumn } from './Grid';
import { checkValue, formatJson } from './types';

function pretty(value: Cell | undefined): string {
  const text = cellText(value);
  if (/^\s*[[{]/.test(text)) try { return formatJson(text); } catch { /* not JSON */ }
  return text;
}

/** The whole value of the chosen cell. A change is kept when the focus leaves, like in a cell. */
export function ValuePane({ column, value, focus = 0, onSave }: { column?: GridColumn; value: Cell | undefined; focus?: number; onSave?: (text: string | null) => void }) {
  const shown = pretty(value);
  const [text, setText] = useState(shown);
  const json = column?.of?.kind.name === 'json';
  const area = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<Parameters<OnMount>[0] | null>(null);
  const problem = onSave && column?.of ? checkValue(column.of, text) : undefined;

  // Asked for again while open. The first time, mounting does it.
  const seen = useRef(focus);
  const wanted = useRef(focus > 0);
  useEffect(() => {
    if (seen.current === focus && !wanted.current) return;
    seen.current = focus;
    area.current?.focus();
    editor.current?.focus();
  }, [focus]);

  // Another cell or a discarded change brings a new value; a value kept from here is what the box already says.
  const kept = useRef(shown);
  useEffect(() => { if (shown !== kept.current) { kept.current = shown; setText(shown); } }, [shown]);

  const keepRef = useRef((_: string) => {});
  keepRef.current = (next) => {
    if (!onSave || next === kept.current) return;
    kept.current = next === '' ? shown : pretty(next);
    onSave(next);
  };

  return (
    <aside aria-label="Value" className={`flex shrink-0 flex-col gap-2 border-l border-border bg-bg-secondary p-2 text-xs ${json ? 'w-[min(420px,50%)]' : 'w-72'}`}>
      {!column ? <p className="wb-note">Select a cell to see its whole value.</p> : (
        <>
          <p className="flex gap-2"><span className="truncate font-medium">{column.name}</span><span className="truncate text-text-muted">{column.type}</span></p>
          {json ? (
            <div className="min-h-0 flex-1 overflow-hidden rounded-[3px] border border-border">
              <Editor
                height="100%"
                language="json"
                theme={SEROP_EDITOR_THEME}
                beforeMount={defineSeropTheme}
                value={text}
                onChange={(v) => setText(v ?? '')}
                onMount={(ed) => {
                  editor.current = ed;
                  ed.onDidBlurEditorWidget(() => keepRef.current(ed.getValue()));
                  if (wanted.current) ed.focus();
                }}
                options={{ readOnly: !onSave, minimap: { enabled: false }, scrollBeyondLastLine: false, fontSize: 12, fontFamily: 'var(--font-mono)', lineNumbers: 'off', folding: true, glyphMargin: false, automaticLayout: true, wordWrap: 'on', renderLineHighlight: 'none', padding: { top: 6 }, contextmenu: false, ...popupOptions(), ariaLabel: column.name }}
              />
            </div>
          ) : (
            <Textarea ref={area} aria-label={column.name} spellCheck={false} readOnly={!onSave} value={text} placeholder={value === null ? 'NULL' : value === undefined ? 'default' : 'Empty text'} onChange={(e) => setText(e.target.value)} onBlur={(e) => keepRef.current(e.target.value)} className="min-h-0 flex-1 resize-none font-mono" />
          )}
          {problem && <p role="alert" className={problem.level === 'error' ? 'text-error' : 'text-warning'}>{problem.text}</p>}
          <div className="flex gap-1.5">
            {onSave && json && <Button variant="outline" size="sm" disabled={!text.trim() || !!problem} onClick={() => { const next = formatJson(text); setText(next); keepRef.current(next); }}>Format</Button>}
            {onSave && column.nullable && <Button variant="outline" size="sm" disabled={value === null} onClick={() => onSave(null)}>NULL</Button>}
            <Button variant="ghost" size="sm" onClick={() => void navigator.clipboard.writeText(cellText(value))}>Copy</Button>
          </div>
        </>
      )}
    </aside>
  );
}
