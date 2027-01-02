import React, { useState, useEffect } from 'react';
import { useFeatureFlags } from '../contexts/FeatureFlagContext';
import type { AppTheme, ServerConnection } from '../types';
import { McpSettings } from '../mcp/McpSettings';
import { Bot, Check, Cloud, Ellipsis, Keyboard, Loader2, Plus, ScrollText, Sliders, Terminal } from 'lucide-react';

import { CHANGELOG, ChangeEntry } from './changelogData';
import { Select } from './Select';
import { Field, Message, Section, SwitchField, ViewBar } from './ui/view';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { TerminalSettings } from '../terminal/TerminalSettings';
import { ThemeEditor } from './ThemeEditor';
import {
  CustomTheme, THEME_TEMPLATE, parseThemeJson, loadCustomThemes, addCustomTheme, removeCustomTheme,
  customChoiceId, loadThemeChoice, applyTheme, listAllThemes, loadFolderThemes, THEMES_CHANGED_EVENT, THEME_APPLIED_EVENT, ListedTheme,
} from '../utils/customThemes';
import { KeyboardSettings } from '../workbench/KeyboardSettings';
import { createStore, useStore } from '../workbench/store';
import { showMenu } from '../workbench/Menu';
import { updateEditorPrefs, updatePrefs, useEditorPrefs, usePrefs, type EditorPrefs, type WorkbenchPrefs } from '../workbench/prefs';
import packageJson from '../../package.json';
import { confirmDialog, alertDialog } from '../utils/confirm';

const OPACITY_STORAGE_KEY = 'server-operator:opacity';
const BLUR_STORAGE_KEY = 'server-operator:blur';

const THEMES: { id: AppTheme; label: string; desc: string; swatch: string[] }[] = [
  {
    id: 'default',
    label: 'Default',
    desc: 'Standard dark operator theme with solid panels.',
    swatch: ['#1a1c1f', '#4a7fd6', '#5cc58a', '#dcdee3'],
  },
  {
    id: 'light',
    label: 'Light',
    desc: 'Bright, clean light mode with soft panels.',
    swatch: ['#ffffff', '#1f5fd0', '#1a7a3e', '#1d1f24'],
  },
  {
    id: 'slate',
    label: 'Slate',
    desc: 'Cool dark grey with a clear blue accent.',
    swatch: ['#1b1f27', '#5aa9ff', '#4ade80', '#eef2f8'],
  },
  {
    id: 'graphite',
    label: 'Graphite',
    desc: 'Neutral dark with a fresh green accent.',
    swatch: ['#1c1c1e', '#34d399', '#fbbf24', '#f2f2f3'],
  },
  {
    id: 'midnight',
    label: 'Midnight',
    desc: 'Deep navy with a soft violet accent.',
    swatch: ['#12141f', '#8b9cff', '#5eead4', '#e8ebf7'],
  },
  {
    id: 'paper',
    label: 'Paper',
    desc: 'Warm off-white with dark text and a teal accent.',
    swatch: ['#fbf8f2', '#0f766e', '#166534', '#1f2933'],
  },
];

function loadOpacity(): number {
  try {
    const raw = localStorage.getItem(OPACITY_STORAGE_KEY);
    if (raw === null) return 1.0;
    const v = parseFloat(raw);
    return isFinite(v) ? Math.max(0.6, Math.min(1, v)) : 1.0;
  } catch {
    return 1.0;
  }
}

function saveOpacity(value: number) {
  try {
    localStorage.setItem(OPACITY_STORAGE_KEY, String(value));
  } catch {
    // ignore
  }
}

function loadBlur(): number {
  try {
    const raw = localStorage.getItem(BLUR_STORAGE_KEY);
    if (raw === null) return 28;
    const v = parseFloat(raw);
    return isFinite(v) ? Math.max(4, Math.min(40, v)) : 28;
  } catch {
    return 28;
  }
}

function saveBlur(value: number) {
  try {
    localStorage.setItem(BLUR_STORAGE_KEY, String(value));
  } catch {
    // ignore
  }
}

function applyOpacity(value: number) {
  document.documentElement.style.setProperty('--app-opacity', String(value));
}

function applyBlur(pixels: number) {
  document.documentElement.style.setProperty('--glass-blur', `${pixels}px`);
}

const TYPE_LABEL: Record<ChangeEntry['type'], string> = { feat: 'New', fix: 'Fixed', improve: 'Improved', core: 'Core' };

/* ─────────────────────────────────────────────
   CHANGELOG VIEW
───────────────────────────────────────────── */
function ChangelogView() {
  return (
    <div className="wb-page">
      {CHANGELOG.map((ver, n) => (
        <Section key={ver.version} id={`changelog-${ver.version}`} title={`${ver.version} ${ver.codename}`} startFolded={n > 2} note={`${ver.date}. ${ver.summary}`}>
          {ver.groups.map((group) => (
            <div key={group.label}>
              <h4 className="pb-0.5 font-medium">{group.label}</h4>
              <ul>{group.items.map((entry, i) => <li key={i} className="flex gap-2 py-0.5 leading-[18px] text-text-secondary"><span className="w-16 shrink-0 text-text-muted">{TYPE_LABEL[entry.type]}</span><span className="max-w-[80ch]">{entry.text}</span></li>)}</ul>
            </div>
          ))}
        </Section>
      ))}
    </div>
  );
}

/* ─────────────────────────────────────────────
   GENERAL
───────────────────────────────────────────── */
function GeneralView() {
  const { flags, toggleFlag, setSidebarUx } = useFeatureFlags();
  const prefs = usePrefs();
  const editorPrefs = useEditorPrefs();
  const [devtoolsStatus, setDevtoolsStatus] = useState<'idle' | 'opened' | 'error'>('idle');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsContent, setLogsContent] = useState('');
  const [logPath, setLogPath] = useState('');
  const [themeChoice, setThemeChoice] = useState<string>(loadThemeChoice);
  const [customThemes, setCustomThemes] = useState<ListedTheme[]>(listAllThemes);
  const refreshThemeList = () => setCustomThemes(listAllThemes());
  const [themeMessage, setThemeMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const themeFileRef = React.useRef<HTMLInputElement>(null);
  const [opacity, setOpacity] = useState<number>(loadOpacity);
  const [blur, setBlur] = useState<number>(loadBlur);
  const [editor, setEditor] = useState<{ initial: CustomTheme | null; restore: string } | null>(null);

  const allThemes = [
    ...THEMES.map((t) => ({ ...t, id: t.id as string, customId: null as string | null })),
    ...customThemes.map((t) => ({
      id: customChoiceId(t.id),
      label: t.name,
      desc: t.source === 'imported' ? t.description : `${t.description} (from ${t.source} folder)`,
      swatch: [t.colors.bgPrimary ?? '#1e1e1e', t.colors.accent ?? '#0078d4', t.colors.success ?? '#4ec9b0', t.colors.textPrimary ?? '#cccccc'],
      customId: (t.source === 'imported' ? t.id : null) as string | null,
    })),
  ];

  const importThemeFile = async (file?: File) => {
    if (!file) return;
    if (file.size > 20000) {
      setThemeMessage({ ok: false, text: 'Theme file is too large (max 20 KB).' });
      return;
    }
    const result = parseThemeJson(await file.text());
    if (!result.ok) {
      setThemeMessage({ ok: false, text: result.error });
      return;
    }
    const added = addCustomTheme(result.theme);
    if (!added.ok) {
      setThemeMessage({ ok: false, text: added.error });
      return;
    }
    refreshThemeList();
    setThemeChoice(customChoiceId(result.theme.id));
    const ignoredNote = result.ignored.length ? ` Ignored: ${result.ignored.join(', ')}.` : '';
    setThemeMessage({ ok: true, text: `Applied "${result.theme.name}".${ignoredNote}` });
  };

  const downloadThemeTemplate = () => {
    const url = URL.createObjectURL(new Blob([THEME_TEMPLATE], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'serop-theme-template.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const reloadThemeFolders = async () => {
    const { themes, problems } = await loadFolderThemes();
    refreshThemeList();
    setThemeMessage(
      problems.length
        ? { ok: false, text: `Loaded ${themes.length} theme(s) from folders. Skipped: ${problems.join('; ')}` }
        : { ok: true, text: `Loaded ${themes.length} theme(s) from folders.` },
    );
  };

  const openThemesFolder = async () => {
    const res = await window.serverOperator?.openThemesFolder?.();
    if (res && !res.ok) setThemeMessage({ ok: false, text: `Could not open ${res.path}: ${res.error}` });
  };

  useEffect(() => {
    window.addEventListener(THEMES_CHANGED_EVENT, refreshThemeList);
    return () => window.removeEventListener(THEMES_CHANGED_EVENT, refreshThemeList);
  }, []);

  // The palette and the menus can change the theme too.
  useEffect(() => {
    const follow = () => setThemeChoice(loadThemeChoice());
    window.addEventListener(THEME_APPLIED_EVENT, follow);
    return () => window.removeEventListener(THEME_APPLIED_EVENT, follow);
  }, []);

  const deleteCustomTheme = async (id: string, name: string) => {
    if (!await confirmDialog(`Remove the theme “${name}”?\n\nIts colours cannot be brought back.`, { title: 'Remove theme', confirmLabel: 'Remove', server: null })) return;
    removeCustomTheme(id);
    refreshThemeList();
    if (themeChoice === customChoiceId(id)) setThemeChoice('default');
  };

  React.useEffect(() => {
    if (window.serverOperator?.getLogFilePath) {
      window.serverOperator.getLogFilePath().then((path: string) => setLogPath(path || ''));
    }
  }, []);

  useEffect(() => {
    applyTheme(themeChoice);
  }, [themeChoice]);

  useEffect(() => {
    saveOpacity(opacity);
    applyOpacity(opacity);
  }, [opacity]);

  useEffect(() => {
    saveBlur(blur);
    applyBlur(blur);
  }, [blur]);

  const handleOpenDevTools = async () => {
    if (!window.serverOperator?.openDevTools) {
      setDevtoolsStatus('error');
      return;
    }
    setDevtoolsStatus('opened');
    await window.serverOperator.openDevTools();
    setTimeout(() => setDevtoolsStatus('idle'), 2000);
  };

  const loadLogs = async () => {
    if (!window.serverOperator?.readLogFile) return;
    setLogsLoading(true);
    try {
      const res = await window.serverOperator.readLogFile();
      if (res.ok) {
        setLogsContent(res.content ?? '');
      } else {
        void alertDialog(res.error || 'Could not read the log file.', 'Couldn\'t read logs');
      }
    } catch (e: any) {
      void alertDialog(e?.message || 'Could not read the log file.', 'Couldn\'t read logs');
    } finally {
      setLogsLoading(false);
    }
  };

  const [pathCopied, setPathCopied] = useState(false);

  const handleClearLogs = async () => {
    if (!window.serverOperator?.clearLogFile) return;
    if (!await confirmDialog('Clear the application log file? This cannot be undone.', { confirmLabel: 'Clear log', server: null })) {
      return;
    }
    try {
      const res = await window.serverOperator.clearLogFile();
      if (res.ok) {
        setLogsContent('Log file cleared.');
      } else {
        void alertDialog(res.error || 'Could not clear the log file.', 'Couldn\'t clear logs');
      }
    } catch (e: any) {
      void alertDialog(e?.message || 'Could not clear the log file.', 'Couldn\'t clear logs');
    }
  };

  return (
    <div className="wb-page">
      {editor && (
        <ThemeEditor
          initial={editor.initial}
          restoreChoice={editor.restore}
          onClose={() => setEditor(null)}
          onSaved={(theme) => {
            refreshThemeList();
            setThemeChoice(customChoiceId(theme.id));
            applyTheme(customChoiceId(theme.id));
            setThemeMessage({ ok: true, text: `Saved "${theme.name}".` });
            setEditor(null);
          }}
        />
      )}
      <Section id="settings-theme" title="Theme" actions={
        <span className="flex items-center gap-1">
          <input ref={themeFileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { void importThemeFile(e.target.files?.[0]); e.target.value = ''; }} />
          <Button variant="ghost" size="sm" onClick={() => setEditor({ initial: null, restore: themeChoice })}><Plus size={13} />New theme</Button>
          <button type="button" className="wb-icon-btn" title="Theme files" aria-label="Theme files" aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, 'Theme files', [
            { label: 'Import a theme file…', run: () => themeFileRef.current?.click() },
            { label: 'Save an example file', run: downloadThemeTemplate },
            'sep',
            { label: 'Open the themes folder', run: openThemesFolder },
            { label: 'Read the folder again', run: reloadThemeFolders },
          ])}><Ellipsis size={14} /></button>
        </span>
      }>
        <div role="radiogroup" aria-label="Theme" className="theme-tiles">
          {allThemes.map((t) => {
            const active = themeChoice === t.id;
            const [back, accent, success, ink] = t.swatch;
            return (
              <div key={t.id} className="group relative">
                <button type="button" role="radio" aria-checked={active} title={t.desc} onClick={() => setThemeChoice(t.id)} className="theme-tile">
                  <span aria-hidden className="theme-preview" style={{ background: back, color: ink }}>
                    <i /><b><u /><u /><u style={{ background: accent }} /><u style={{ background: success }} /></b>
                  </span>
                  <span className="flex h-6 items-center gap-1"><span className="truncate">{t.label}</span>{active && <Check size={13} className="ml-auto shrink-0 text-accent" />}</span>
                </button>
                {t.customId && (
                  <button type="button" className="wb-icon-btn !absolute right-1 top-1 !size-5 border border-border bg-bg-secondary opacity-0 focus-visible:opacity-100 group-hover:opacity-100" title="More" aria-label={`More for ${t.label}`} aria-haspopup="menu" onClick={(e) => showMenu(e.currentTarget, t.label, [
                    { label: 'Edit…', run: () => { const ct = customThemes.find((x) => x.id === t.customId); if (ct) setEditor({ initial: ct, restore: themeChoice }); } },
                    { label: 'Remove…', danger: true, run: () => deleteCustomTheme(t.customId as string, t.label) },
                  ])}><Ellipsis size={12} /></button>
                )}
              </div>
            );
          })}
        </div>
        {themeMessage && <Message tone={themeMessage.ok ? 'success' : 'error'}>{themeMessage.text}</Message>}
      </Section>

      <Section id="settings-window" title="Window">
        <Field label="Spacing">
          <Select size="sm" value={prefs.density} onChange={(v) => updatePrefs({ density: v as WorkbenchPrefs['density'] })} options={[{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }]} />
        </Field>
        <Field label="Opacity" htmlFor="set-opacity"><span className="flex h-[26px] items-center gap-3"><input id="set-opacity" type="range" min="0.6" max="1" step="0.01" value={opacity} onChange={(e) => setOpacity(parseFloat(e.target.value))} className="min-w-0 flex-1 cursor-pointer accent-accent" /><span className="w-10 text-right tabular-nums text-text-muted">{Math.round(opacity * 100)}%</span></span></Field>
        {/* Only added themes are see-through. */}
        {themeChoice.startsWith(customChoiceId('')) && <Field label="Background blur" htmlFor="set-blur"><span className="flex h-[26px] items-center gap-3"><input id="set-blur" type="range" min="4" max="40" step="1" value={blur} onChange={(e) => setBlur(parseInt(e.target.value, 10))} className="min-w-0 flex-1 cursor-pointer accent-accent" /><span className="w-10 text-right tabular-nums text-text-muted">{blur} px</span></span></Field>}
      </Section>

      <Section id="settings-editor" title="Editor">
        <Field label="Text size"><Select size="sm" value={String(editorPrefs.fontSize)} onChange={(v) => updateEditorPrefs({ fontSize: Number(v) })} options={[...new Set([11, 12, 13, 14, 15, 16, 18, 20, 24, editorPrefs.fontSize])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n} px` }))} /></Field>
        <Field label="Spaces and tabs"><Select size="sm" value={editorPrefs.whitespace} onChange={(v) => updateEditorPrefs({ whitespace: v as EditorPrefs['whitespace'] })} options={[{ value: 'none', label: 'Hidden' }, { value: 'boundary', label: 'Shown between words' }, { value: 'all', label: 'Always shown' }]} /></Field>
        <SwitchField label="Wrap long lines" checked={editorPrefs.wordWrap} onChange={(wordWrap) => updateEditorPrefs({ wordWrap })} />
        <SwitchField label="Line numbers" checked={editorPrefs.lineNumbers} onChange={(lineNumbers) => updateEditorPrefs({ lineNumbers })} />
        <SwitchField label="Minimap" checked={editorPrefs.minimap} onChange={(minimap) => updateEditorPrefs({ minimap })} />
        <SwitchField label="Reopen files" hint="Opens the files you had open when you connect to a server again." checked={prefs.restoreFiles} onChange={(restoreFiles) => updatePrefs({ restoreFiles })} />
      </Section>

      <Section id="settings-screens" title="Screens" note="Turn off what you don't use. The other screens are always on.">
        <SwitchField label="Database" checked={flags.database} onChange={() => toggleFlag('database')} />
        <SwitchField label="Security & Firewall" checked={flags.firewall} onChange={() => toggleFlag('firewall')} />
        {(!flags.database || !flags.firewall) && (
          <Field label="When turned off">
            <Select value={flags.sidebarUx} onChange={(val) => setSidebarUx(val as 'hidden' | 'disabled')} size="sm" options={[{ value: 'hidden', label: 'Hide the icon' }, { value: 'disabled', label: 'Show the icon greyed out' }]} />
          </Field>
        )}
      </Section>

      {process.env.NODE_ENV === 'development' && (
        <Section id="settings-debug" title="Debugging" startFolded>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="outline" size="sm" onClick={handleOpenDevTools}>{devtoolsStatus === 'opened' ? 'Developer tools opened' : 'Developer tools'}</Button>
            <Button variant="outline" size="sm" onClick={loadLogs} loading={logsLoading}>Show the application log</Button>
            <Button variant="softDestructive" size="sm" onClick={handleClearLogs}>Clear the log</Button>
            {logsContent && <Button variant="ghost" size="sm" onClick={() => setLogsContent('')}>Close the log</Button>}
          </div>
          {logPath && <button type="button" className="wb-note text-left font-mono hover:text-text-primary" title="Copy the path" onClick={() => { navigator.clipboard.writeText(logPath); setPathCopied(true); setTimeout(() => setPathCopied(false), 1500); }}>{pathCopied ? 'Copied' : logPath}</button>}
          {logsContent && <pre className="max-h-60 select-text overflow-auto whitespace-pre-wrap break-all border border-border bg-bg-secondary p-2 font-mono text-xs">{logsContent}</pre>}
        </Section>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────────
   CLOUDINARY SETTINGS VIEW
───────────────────────────────────────────── */
function CloudinarySettingsView() {
  const [cloudName, setCloudName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [hasConfig, setHasConfig] = useState(false);

  useEffect(() => {
    (async () => {
      if (!window.serverOperator?.cloudinaryLoadConfig) return;
      setLoading(true);
      const res = await window.serverOperator.cloudinaryLoadConfig();
      if (res.ok && res.config) {
        setCloudName(res.config.cloudName);
        setApiKey(res.config.apiKey);
        setHasConfig(true);
      }
      setLoading(false);
    })();
  }, []);

  const handleSave = async () => {
    if (!cloudName.trim() || !apiKey.trim() || !apiSecret.trim()) {
      setMessage({ type: 'error', text: 'All fields are required.' });
      return;
    }
    if (!window.serverOperator?.cloudinarySaveConfig) return;
    setSaving(true);
    setMessage(null);
    const res = await window.serverOperator.cloudinarySaveConfig({
      cloudName: cloudName.trim(),
      apiKey: apiKey.trim(),
      apiSecret: apiSecret.trim(),
    });
    setSaving(false);
    if (res.ok) {
      setHasConfig(true);
      setMessage({ type: 'success', text: 'Cloudinary configuration saved.' });
    } else {
      setMessage({ type: 'error', text: res.error || 'Failed to save' });
    }
  };

  const handleTest = async () => {
    if (!window.serverOperator?.cloudinaryListBackups) return;
    setTesting(true);
    setMessage(null);
    const res = await window.serverOperator.cloudinaryListBackups();
    setTesting(false);
    if (res.ok) {
      setMessage({ type: 'success', text: `Connection successful! ${res.backups?.length || 0} backup(s) found.` });
    } else {
      setMessage({ type: 'error', text: res.error || 'Connection failed' });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-text-muted">
        <Loader2 size={16} className="animate-spin mr-2" />
        <span className="text-xs">Loading Cloudinary configuration...</span>
      </div>
    );
  }

  return (
    <div className="wb-page">
      <Section id="cloudinary-account" title="Cloudinary account" note="Used to keep database backups and move them between servers.">
        <Field label="Cloud name" htmlFor="cld-name"><Input size="sm" id="cld-name" value={cloudName} onChange={(e) => setCloudName(e.target.value)} placeholder="your-cloud-name" /></Field>
        <Field label="API key" htmlFor="cld-key"><Input size="sm" id="cld-key" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="123456789012345" /></Field>
        <Field label="API secret" htmlFor="cld-secret"><Input size="sm" id="cld-secret" type="password" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} placeholder={hasConfig ? 'Saved' : ''} /></Field>
        <Field label=""><span className="flex gap-1.5"><Button size="sm" onClick={handleSave} loading={saving}>Save</Button><Button variant="outline" size="sm" onClick={handleTest} loading={testing} disabled={!hasConfig}>Test connection</Button></span></Field>
        {message && <Message tone={message.type}>{message.text}</Message>}
      </Section>
      <Section id="cloudinary-help" title="How to use it">
        <ol className="list-decimal space-y-1 pl-5 leading-[18px] text-text-secondary marker:text-text-muted">
          <li>Save your credentials above once.</li>
          <li>In Database, connect and choose Back up to Cloudinary.</li>
          <li>On another server, open Database and restore it from Cloudinary backups.</li>
        </ol>
      </Section>
    </div>
  );
}

/* ─────────────────────────────────────────────
   MAIN SETTINGS VIEW  (tab shell)
───────────────────────────────────────────── */
type SettingsTab = 'claude' | 'modules' | 'terminal' | 'keyboard' | 'changelog' | 'cloudinary';

const settingsTab = createStore<SettingsTab>('modules');
export const showSettingsTab = (tab: SettingsTab) => settingsTab.set(tab);

export function SettingsView({ servers }: { servers: ServerConnection[] }) {
  const activeTab = useStore(settingsTab);
  const setActiveTab = settingsTab.set;
  const [updateState, setUpdateState] = useState<'idle' | 'checking' | 'latest' | 'found' | 'error'>('idle');
  useEffect(() => {
    const onResult = (e: Event) => {
      const r = (e as CustomEvent<{ ok: boolean; upToDate?: boolean }>).detail;
      setUpdateState((cur) => (cur === 'checking' ? (r?.upToDate ? 'latest' : r?.ok === false ? 'error' : cur) : cur));
    };
    const onFound = () => setUpdateState('found');
    window.addEventListener('update-check-result', onResult);
    window.addEventListener('update-available', onFound);
    return () => {
      window.removeEventListener('update-check-result', onResult);
      window.removeEventListener('update-available', onFound);
    };
  }, []);
  const checkUpdates = async () => {
    setUpdateState('checking');
    try {
      const res = await window.serverOperator?.checkForUpdates?.();
      if (!res) setUpdateState('error');
    } catch {
      setUpdateState('error');
    }
    // no event within 15s: stop spinning
    setTimeout(() => setUpdateState((cur) => (cur === 'checking' ? 'idle' : cur)), 15000);
  };

  const tabs: { id: SettingsTab; label: string; icon: React.ComponentType<any> }[] = [
    { id: 'modules',   label: 'General', icon: Sliders },
    { id: 'terminal',  label: 'Terminal',        icon: Terminal },
    { id: 'keyboard',  label: 'Keyboard',        icon: Keyboard },
    { id: 'claude', label: 'Claude', icon: Bot },
    { id: 'cloudinary', label: 'Cloudinary',      icon: Cloud },
    { id: 'changelog', label: 'Changelog',       icon: ScrollText },
  ];

  return (
    <div className="flex flex-col h-full bg-bg-primary text-text-primary font-sans overflow-hidden">
      <ViewBar label="Settings" tabs={tabs} active={activeTab} onChange={setActiveTab}>
        <span className="truncate text-text-muted">{packageJson.version}</span>
        <Button variant="ghost" size="sm" onClick={checkUpdates} loading={updateState === 'checking'}>{updateState === 'checking' ? 'Checking…' : updateState === 'latest' ? 'Up to date' : updateState === 'found' ? 'Update available' : updateState === 'error' ? 'Check failed, retry' : 'Check for updates'}</Button>
      </ViewBar>

      {/* ── Tab Content ────────────────────────── */}
      <div className="flex-1 overflow-y-auto flex flex-col min-h-0">
        {activeTab === 'modules'    && <GeneralView />}
        {activeTab === 'terminal'   && <TerminalSettings />}
        {activeTab === 'keyboard'   && <KeyboardSettings />}
        {activeTab === 'claude'     && <McpSettings servers={servers} />}
        {activeTab === 'cloudinary' && <CloudinarySettingsView />}
        {activeTab === 'changelog'  && <ChangelogView />}
      </div>
    </div>
  );
}
