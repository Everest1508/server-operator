import { useMemo, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { Select } from '../components/Select';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Field, Section } from '../components/ui/view';
import { TERMINAL_FONT } from '../utils/terminalSetup';
import { useThemeKey } from '../hooks/useAppTheme';
import { TOKEN_COLORS, tokenize } from './highlight';
import { COLOR_KEYS, DEFAULT_TERMINAL_PREFS, TERMINAL_THEMES, paletteFor, terminalPrefs, updateTerminalPrefs, useTerminalPrefs, type Palette, type TerminalPrefs } from './terminalPrefs';

const FONTS = ['JetBrains Mono', 'JetBrainsMono Nerd Font', 'Fira Code', 'FiraCode Nerd Font', 'Cascadia Code', 'Hack', 'Hack Nerd Font', 'Source Code Pro', 'IBM Plex Mono', 'Ubuntu Mono', 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono', 'Roboto Mono', 'Inconsolata', 'MesloLGS NF', 'SF Mono', 'Menlo', 'Monaco', 'Consolas', 'Courier New'];

/** A font is installed when text in it is not as wide as in both fallbacks. */
function installedFonts(): string[] {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return [];
  const width = (font: string) => { ctx.font = `40px ${font}`; return ctx.measureText('mmmiiiWW01@').width; };
  return FONTS.filter((f) => ['serif', 'sans-serif'].every((base) => width(`"${f}", ${base}`) !== width(base)));
}

const spell = (key: string) => key.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase());

function Command({ text, colors, on }: { text: string; colors: Palette; on: boolean }) {
  if (!on) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  for (const t of tokenize(text)) {
    out.push(text.slice(at, t.from), <span key={t.from} style={{ color: colors[TOKEN_COLORS[t.kind]] }}>{text.slice(t.from, t.to)}</span>);
    at = t.to;
  }
  return <>{out}{text.slice(at)}</>;
}

function Preview({ prefs, colors: c }: { prefs: TerminalPrefs; colors: Palette }) {
  const name = <b style={{ color: c.green }}>deploy@web-1</b>;
  const branch = <span style={{ color: c.magenta }}> main</span>;
  const folder = (text: string) => <b style={{ color: c.blue }}>{text}</b>;
  const prompt = prefs.prompt === 'short' ? <>{folder('app')}{branch} $ </>
    : prefs.prompt === 'two' ? <>{name} {folder('/var/www/app')}{branch}{'\n$ '}</>
      : prefs.prompt === 'off' ? 'deploy@web-1:/var/www/app$ ' : <>{name}:{folder('/var/www/app')}{branch} $ </>;
  const cursor = { bar: { borderLeft: `2px solid ${c.cursor}` }, block: { background: c.cursor }, underline: { borderBottom: `2px solid ${c.cursor}` } }[prefs.cursor];
  return (
    <div aria-hidden className="term-preview" style={{ background: c.background, color: c.foreground, fontFamily: prefs.font ? `"${prefs.font}", ${TERMINAL_FONT}` : TERMINAL_FONT, fontSize: prefs.fontSize, lineHeight: prefs.lineHeight * 1.2 }}>
      {prompt}<Command on={prefs.highlight} colors={c} text="ls -l" />{'\n'}
      drwxr-xr-x 4 deploy  {folder('config')}{'\n'}
      -rwxr-xr-x 1 deploy  <b style={{ color: c.green }}>deploy.sh</b>{'\n'}
      -rw-r--r-- 1 deploy  <span style={{ color: c.red }}>backup.tar.gz</span>{'\n'}
      {prompt}<Command on={prefs.highlight} colors={c} text={'sudo docker compose logs --tail 50 "$SERVICE" | grep error > /tmp/out.log'} /><span style={cursor}>{' '}</span>
    </div>
  );
}

export function TerminalSettings() {
  const prefs = useTerminalPrefs();
  useThemeKey(); // "Same as the app" follows it
  const colors = paletteFor(prefs);
  const fonts = useMemo(installedFonts, []);
  const choices = [{ id: 'app', name: 'Same as the app', colors: paletteFor({ ...prefs, theme: 'app' }) }, ...TERMINAL_THEMES, ...(prefs.custom ? [{ id: 'custom', name: 'My colours', colors: prefs.custom }] : [])];
  const number = (key: 'fontSize' | 'lineHeight' | 'scrollback', min: number, max: number, step: number, unit: string) => (
    <Field label={{ fontSize: 'Size', lineHeight: 'Line spacing', scrollback: 'History' }[key]} htmlFor={`term-${key}`}>
      <span className="flex items-center gap-2"><Input size="sm" id={`term-${key}`} type="number" className="w-24" min={min} max={max} step={step} key={prefs[key]} defaultValue={prefs[key]}
        onBlur={(e) => { const v = Number(e.target.value); if (e.target.value && Number.isFinite(v)) updateTerminalPrefs({ [key]: Math.min(max, Math.max(min, v)) }); else e.target.value = String(prefs[key]); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><span className="text-text-muted">{unit}</span></span>
    </Field>
  );
  const check = (key: 'cursorBlink' | 'copyOnSelect' | 'highlight', label: string, note?: string) => (
    <label className="flex cursor-pointer items-start gap-2"><input type="checkbox" className="mt-0.5 size-3.5 shrink-0" checked={prefs[key]} onChange={(e) => updateTerminalPrefs({ [key]: e.target.checked })} /><span>{label}{note && <span className="wb-note block">{note}</span>}</span></label>
  );
  return (
    <div className="wb-page">
      <div className="sticky top-0 z-10 border-b border-border bg-bg-primary p-3"><Preview prefs={prefs} colors={colors} /></div>

      <Section id="term-colours" title="Colours" actions={<Button variant="ghost" size="sm" onClick={() => terminalPrefs.set({ ...DEFAULT_TERMINAL_PREFS, custom: prefs.custom })}>Reset all</Button>}>
        <div role="radiogroup" aria-label="Terminal colours" className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-2">
          {choices.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={prefs.theme === t.id} aria-current={prefs.theme === t.id} className="wb-list-row !px-2 rounded-md" onClick={() => updateTerminalPrefs({ theme: t.id })}>
              <span aria-hidden className="flex h-4 w-14 shrink-0 items-center justify-center gap-[2px] rounded-sm border border-border" style={{ background: t.colors.background }}>{(['red', 'green', 'yellow', 'blue', 'magenta'] as const).map((k) => <i key={k} className="h-2 w-1.5 rounded-[1px]" style={{ background: t.colors[k] }} />)}</span>
              <span className="truncate">{t.name}</span>{prefs.theme === t.id && <Check size={13} className="ml-auto" />}
            </button>
          ))}
        </div>
        <Field label="Change a colour" hint="Changing one starts your own set from the colours shown.">
          <span className="flex flex-wrap gap-1">
            {COLOR_KEYS.map((k) => <label key={k} className="term-swatch" title={spell(k)} style={{ background: colors[k] }}><input type="color" aria-label={spell(k)} value={colors[k]} onChange={(e) => updateTerminalPrefs({ theme: 'custom', custom: { ...colors, [k]: e.target.value } })} /></label>)}
          </span>
        </Field>
      </Section>

      <Section id="term-command" title="Prompt and commands">
        <Field label="Prompt" hint="For terminals you open from now on. Nothing is changed on the server.">
          <Select size="sm" value={prefs.prompt} onChange={(v) => updateTerminalPrefs({ prompt: v as TerminalPrefs['prompt'] })} options={[
            { value: 'auto', label: 'Colour it if the server does not' }, { value: 'full', label: 'User, full path and branch' }, { value: 'short', label: 'Folder and branch' }, { value: 'two', label: 'Two lines' }, { value: 'off', label: 'Leave as the server has it' },
          ]} />
        </Field>
        {check('highlight', 'Colour commands while typing', 'Works in bash and zsh. Shells that colour by themselves are left alone.')}
      </Section>

      <Section id="term-text" title="Text and cursor">
        <Field label="Font"><Select size="sm" value={prefs.font} onChange={(font) => updateTerminalPrefs({ font })} options={[{ value: '', label: 'Default' }, ...[...new Set([...fonts, ...(prefs.font ? [prefs.font] : [])])].map((f) => ({ value: f, label: f }))]} /></Field>
        {number('fontSize', 8, 32, 1, 'px')}
        {number('lineHeight', 1, 2, 0.05, 'times the text')}
        <Field label="Cursor"><Select size="sm" value={prefs.cursor} onChange={(v) => updateTerminalPrefs({ cursor: v as TerminalPrefs['cursor'] })} options={[{ value: 'bar', label: 'Bar' }, { value: 'block', label: 'Block' }, { value: 'underline', label: 'Underline' }]} /></Field>
        {check('cursorBlink', 'Blink the cursor')}
      </Section>

      <Section id="term-behaviour" title="Behaviour">
        {number('scrollback', 100, 100000, 100, 'lines')}
        {check('copyOnSelect', 'Copy text as soon as it is selected')}
      </Section>
    </div>
  );
}
