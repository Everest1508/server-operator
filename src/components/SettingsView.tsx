import React, { useState, useEffect } from 'react';
import { useFeatureFlags } from '../contexts/FeatureFlagContext';
import { FeatureFlags, CloudinaryConfig, AppTheme } from '../types';
import { Sliders, Search, FolderOpen, Sparkles, Workflow, History, FileText, Boxes, Compass, Cpu, Layers, ScrollText, Database, Cloud, Save, Loader2, Upload, Download, X, Check, Plus, Pencil, RefreshCw, Keyboard, Terminal } from 'lucide-react';

import { CHANGELOG, ChangeEntry } from './changelogData';
import { Select } from './Select';
import { Field, Message, Section, ViewBar } from './ui/view';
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
   MODULES DATA  (unchanged from before)
───────────────────────────────────────────── */
interface FeatureItem {
  key: keyof FeatureFlags;
  title: string;
  description: string;
  category: 'core' | 'advanced' | 'integrations' | 'deploy';
  icon: React.ComponentType<any>;
  isSubFeature?: boolean;
}

const ALL_FEATURES: FeatureItem[] = [
  {
    key: 'servers',
    title: 'Servers Manager',
    description: 'SSH connection manager supporting Tor proxy proxying, customizable grid layouts, and server tags/roles.',
    category: 'core',
    icon: Compass,
  },
  {
    key: 'files',
    title: 'File Explorer',
    description: 'Remote file tree explorer, custom Monaco Editor editor workspace, direct file uploads, downloads, and search.',
    category: 'core',
    icon: FolderOpen,
  },
  {
    key: 'docker',
    title: 'Docker Console',
    description: 'Monitor container status list, read logs, rebuild docker-compose systems, and manage active service status.',
    category: 'advanced',
    icon: Boxes,
  },
  {
    key: 'database',
    title: 'Database Manager',
    description: 'Connect to remote databases, browse tables, run queries, and manage database schemas directly from the app.',
    category: 'advanced',
    icon: ScrollText,
  },
  {
    key: 'shortcuts',
    title: 'Quick Command Shortcuts',
    description: 'Define and trigger quick commands, hotkeys, and shell hooks directly on your active server connections.',
    category: 'advanced',
    icon: Sliders,
  },
  {
    key: 'serverAdmin',
    title: 'Server Admin Tools',
    description: 'Deep operating system manager, service status controller, process supervisor, and automated server maintenance tasks.',
    category: 'advanced',
    icon: Cpu,
  },
  {
    key: 'configCreators',
    title: 'Config Creators',
    description: 'Auto-generation wizards for systemd service declarations, Nginx reverse proxy blocks, and boilerplate files.',
    category: 'advanced',
    icon: Layers,
  },
  {
    key: 'aiAssistant',
    title: 'AI Assistant',
    description: 'Integrated intelligent AI companion for query optimization, diagnostic suggestions, and shell commands helper.',
    category: 'integrations',
    icon: Sparkles,
  },
  {
    key: 'notes',
    title: 'Persistent Notes',
    description: 'Create and persist markdown logs, developer guidelines, and server checklists. Syncs automatically with Monaco editor views.',
    category: 'integrations',
    icon: FileText,
  },
  {
    key: 'deployModule',
    title: 'Deploy & Server Tools Suite',
    description: 'All-in-one suite for remote code deployments, process controllers, history charts, and terminal scripts.',
    category: 'deploy',
    icon: Workflow,
  },
  {
    key: 'deployPipeline',
    title: 'Git-based Deployment Pipeline',
    description: 'Trigger remote git checkout operations, install node_modules/pip environments, run migrations, and lock editor interactions during deployments.',
    category: 'deploy',
    icon: Workflow,
    isSubFeature: true,
  },
  {
    key: 'deployHistory',
    title: 'Log History & Rollbacks',
    description: 'Local SQLite log history tracker for audit, build output streams viewer, and quick single-click rollbacks to historical Git commits.',
    category: 'deploy',
    icon: History,
    isSubFeature: true,
  },
];

const ALWAYS_ON: string[] = ['servers', 'files', 'docker', 'deployModule', 'notes', 'aiAssistant', 'configCreators', 'serverAdmin'];

const CATEGORIES = {
  core: { name: 'Core Modules', desc: 'Essential connection and tree operations' },
  advanced: { name: 'Advanced Operations', desc: 'Enhanced container, config, and system monitors' },
  integrations: { name: 'Integrations', desc: 'Intelligent assistants and notes engines' },
  deploy: { name: 'Deploy & Server Tools', desc: 'Pipelines and deployment history audit logs with rollbacks' },
};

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
   MODULES VIEW  (feature toggles)
───────────────────────────────────────────── */
function ModulesView() {
  const { flags, toggleFlag, setSidebarUx, resetToDefaults } = useFeatureFlags();
  const [searchQuery, setSearchQuery] = useState('');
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

  const deleteCustomTheme = (id: string) => {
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

  const toggles = Object.keys(flags).filter((k) => k !== 'sidebarUx') as Array<keyof FeatureFlags>;
  const enabledCount = toggles.reduce((c, k) => c + (flags[k] ? 1 : 0), 0);

  const filteredFeatures = ALL_FEATURES.filter((item) => {
    const q = searchQuery.toLowerCase();
    return (
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      CATEGORIES[item.category].name.toLowerCase().includes(q)
    );
  });

  const handleToggle = (key: keyof FeatureFlags, isSubFeature?: boolean) => {
    if (isSubFeature && !flags.deployModule) return;
    toggleFlag(key);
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
        <span className="flex items-center">
          <input ref={themeFileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { void importThemeFile(e.target.files?.[0]); e.target.value = ''; }} />
          {([
            [Plus, 'Make a theme', () => setEditor({ initial: null, restore: themeChoice })],
            [Upload, 'Import a theme file', () => themeFileRef.current?.click()],
            [Download, 'Save an example theme file', downloadThemeTemplate],
            [FolderOpen, 'Open the themes folder', () => void openThemesFolder()],
            [RefreshCw, 'Read the themes folder again', () => void reloadThemeFolders()],
          ] as const).map(([Icon, label, run]) => <button key={label} type="button" className="wb-icon-btn" title={label} aria-label={label} onClick={run}><Icon size={13} /></button>)}
        </span>
      }>
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-2">
          {allThemes.map((t) => {
            const active = themeChoice === t.id;
            return (
              <div key={t.id} className="wb-list-row !px-2 rounded-md" aria-current={active} title={t.desc}>
                <button type="button" role="radio" aria-checked={active} onClick={() => setThemeChoice(t.id)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left">
                  <span aria-hidden className="flex h-4 w-10 shrink-0 overflow-hidden rounded-sm border border-border">{t.swatch.map((c, i) => <span key={i} className="flex-1" style={{ backgroundColor: c }} />)}</span>
                  <span className="truncate">{t.label}</span>
                  {active && <Check size={13} className="ml-auto shrink-0 text-accent" />}
                </button>
                {t.customId && (
                  <span className="flex shrink-0">
                    <button type="button" className="wb-icon-btn" title="Edit" aria-label={`Edit ${t.label}`} onClick={() => { const ct = customThemes.find((x) => x.id === t.customId); if (ct) setEditor({ initial: ct, restore: themeChoice }); }}><Pencil size={12} /></button>
                    <button type="button" className="wb-icon-btn" title="Remove" aria-label={`Remove ${t.label}`} onClick={() => deleteCustomTheme(t.customId as string)}><X size={12} /></button>
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {themeMessage && <Message tone={themeMessage.ok ? 'success' : 'error'}>{themeMessage.text}</Message>}
      </Section>

      <Section id="settings-window" title="Window">
        <Field label="Opacity" htmlFor="set-opacity"><span className="flex items-center gap-3"><input id="set-opacity" type="range" min="0.6" max="1" step="0.01" value={opacity} onChange={(e) => setOpacity(parseFloat(e.target.value))} className="min-w-0 flex-1 cursor-pointer accent-accent" /><span className="w-10 text-right tabular-nums text-text-muted">{Math.round(opacity * 100)}%</span></span></Field>
        <Field label="Background blur" htmlFor="set-blur"><span className="flex items-center gap-3"><input id="set-blur" type="range" min="4" max="40" step="1" value={blur} onChange={(e) => setBlur(parseInt(e.target.value, 10))} className="min-w-0 flex-1 cursor-pointer accent-accent" /><span className="w-10 text-right tabular-nums text-text-muted">{blur} px</span></span></Field>
      </Section>

      <Section id="settings-modules" title="Modules" count={enabledCount} note="Turn off what you don't use. Files, Docker, Deploy and Notes are always on." actions={<Button variant="ghost" size="sm" onClick={resetToDefaults}>Reset</Button>}>
        <Field label="When turned off">
          <Select value={flags.sidebarUx} onChange={(val) => setSidebarUx(val as 'hidden' | 'disabled')} size="sm" options={[{ value: 'hidden', label: 'Hide in the activity bar' }, { value: 'disabled', label: 'Show greyed out' }]} />
        </Field>
        <Input size="sm" className="max-w-[340px]" placeholder="Search modules" aria-label="Search modules" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
        {(Object.keys(CATEGORIES) as Array<keyof typeof CATEGORIES>).map((catKey) => {
          const items = filteredFeatures.filter((f) => f.category === catKey && !ALWAYS_ON.includes(f.key));
          return items.length > 0 && (
            <fieldset key={catKey} className="-mx-3">
              <legend className="px-3 pb-0.5 pt-1 text-text-muted">{CATEGORIES[catKey].name}</legend>
              {items.map((item) => {
                const blocked = !!item.isSubFeature && !flags.deployModule;
                return (
                  <label key={item.key} className={`wb-list-row !items-start ${blocked ? 'opacity-50' : 'cursor-pointer'}`} title={blocked ? 'Needs the Deploy module' : undefined}>
                    <input type="checkbox" className="mt-0.5 size-3.5 shrink-0" checked={!!flags[item.key] && !blocked} disabled={blocked} onChange={() => handleToggle(item.key, item.isSubFeature)} />
                    <span className="min-w-0"><span className="block">{item.title}</span><span className="wb-note block">{item.description}</span></span>
                  </label>
                );
              })}
            </fieldset>
          );
        })}
        {filteredFeatures.length === 0 && <p className="wb-note">No module matches “{searchQuery}”.</p>}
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
type SettingsTab = 'modules' | 'terminal' | 'keyboard' | 'changelog' | 'cloudinary';

const settingsTab = createStore<SettingsTab>('modules');
export const showSettingsTab = (tab: SettingsTab) => settingsTab.set(tab);

export function SettingsView() {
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
        {activeTab === 'modules'    && <ModulesView />}
        {activeTab === 'terminal'   && <TerminalSettings />}
        {activeTab === 'keyboard'   && <KeyboardSettings />}
        {activeTab === 'cloudinary' && <CloudinarySettingsView />}
        {activeTab === 'changelog'  && <ChangelogView />}
      </div>
    </div>
  );
}
