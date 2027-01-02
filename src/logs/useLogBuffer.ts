import { useCallback, useEffect, useRef, useState } from 'react';
import { isContinuation, levelOf, type Entry } from '../utils/logParse';

/** Older lines are dropped, so a log that runs all day does not fill the memory. */
const MAX_ENTRIES = 20000;
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

/** Log lines as they come in. They reach React about 7 times a second, so a chatty source cannot freeze the window. */
export function useLogBuffer(paused: boolean) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const buf = useRef<Entry[]>([]);
  const partial = useRef<Record<string, string>>({});
  /** The newest entry of each source: a stack trace may arrive between lines of another one. */
  const newest = useRef<Record<string, Entry>>({});
  const seq = useRef(0);
  const dirty = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  /** `split` names the source of a line and returns the rest of it, for streams that carry several. */
  const addLines = useCallback((stream: string, data: string, split?: (line: string) => [src: string, text: string]) => {
    const lines = ((partial.current[stream] ?? '') + data).split(/\r?\n/);
    partial.current[stream] = lines.pop() ?? '';
    for (const raw of lines) {
      const clean = raw.replace(ESCAPES, '');
      const [src, text] = split ? split(clean) : [stream, clean];
      if (!text.trim()) continue;
      dirty.current = true;
      const last = newest.current[src];
      if (last && isContinuation(text)) { last.extra.push(text); continue; }
      const entry = { id: seq.current++, src, text, extra: [], level: levelOf(text) };
      newest.current[src] = entry;
      buf.current.push(entry);
    }
    if (buf.current.length > MAX_ENTRIES) buf.current = buf.current.slice(-MAX_ENTRIES);
  }, []);

  const clear = useCallback(() => {
    buf.current = [];
    partial.current = {};
    newest.current = {};
    setEntries([]);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      if (pausedRef.current || !dirty.current) return;
      dirty.current = false;
      setEntries([...buf.current]);
    }, 150);
    return () => clearInterval(t);
  }, []);

  return { entries, addLines, clear };
}
