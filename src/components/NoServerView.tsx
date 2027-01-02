import { useId, useMemo, useState } from 'react';
import { Server, Shield, Plus, Trash2, Edit2, LogIn, Key, Lock, AlertCircle, Check, MonitorCog, FolderOpen, X, Cloud, Loader2, ShieldAlert } from 'lucide-react';
import EyeIcon from './icons/EyeIcon';
import EyeOffIcon from './icons/EyeOffIcon';
import type { ServerConnection, ProxySettings, ConnectionType } from '../types';
import { createPortal } from 'react-dom';
import { Button } from './ui/Button';
import { Input, fieldClass } from './ui/Input';
import { Field as FormRow, Section, ViewBar } from './ui/view';
import { select, useSelection } from '../workbench/selection';

const inputClass = `${fieldClass} h-[26px] px-2 text-xs`;

type TabId = 'servers' | 'proxy';

const TYPE_META: Record<ConnectionType, { label: string; short: string; hint: string; Icon: typeof Key; tone: string }> = {
  ec2: { label: 'SSH Key', short: 'SSH Key', hint: 'Private key file (AWS EC2, VPS)', Icon: Key, tone: 'text-success bg-success/10 border-success/25' },
  password: { label: 'SSH Password', short: 'Password', hint: 'Username and password', Icon: Lock, tone: 'text-accent bg-accent/10 border-accent/25' },
  cloudflare: { label: 'Cloudflare Tunnel', short: 'Tunnel', hint: 'SSH through cloudflared', Icon: Cloud, tone: 'text-warning bg-warning/10 border-warning/25' },
  local: { label: 'Local Workspace', short: 'Local', hint: 'A folder on this computer', Icon: MonitorCog, tone: 'text-sky-300 bg-sky-500/10 border-sky-500/25' },
};

const typeOf = (s: ServerConnection): ConnectionType => s.connectionType ?? (s.privateKeyPath ? 'ec2' : 'password');

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div
      // Tie the label to the first input inside, however it is wrapped.
      ref={(el) => {
        const input = el?.querySelector('input');
        if (input && !input.id) input.id = id;
      }}
    >
      <label htmlFor={id} className="block text-xs text-text-secondary mb-1">{label}</label>
      {children}
      {error ? (
        <p className="text-[12px] text-error mt-1 flex items-center gap-1"><AlertCircle size={11} />{error}</p>
      ) : hint ? (
        <p className="text-[12px] text-text-muted mt-1">{hint}</p>
      ) : null}
    </div>
  );
}

interface Draft {
  name: string;
  host: string;
  username: string;
  type: ConnectionType;
  cfAuth: 'key' | 'password';
  privateKeyPath: string;
  password: string;
  projectPath: string;
  useProxy: boolean;
  production: boolean;
  color: string;
}

const SERVER_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899'];

function ServerDrawer({
  server, onClose, onSubmit,
}: {
  server: ServerConnection | null;
  onClose: () => void;
  onSubmit: (draft: Draft) => void;
}) {
  const editing = !!server;
  const [d, setD] = useState<Draft>(() =>
    server
      ? {
          name: server.name,
          host: server.host,
          username: server.username,
          type: typeOf(server),
          cfAuth: server.privateKeyPath !== undefined ? 'key' : server.password !== undefined || server.passwordEnc ? 'password' : 'key',
          privateKeyPath: server.privateKeyPath ?? '',
          password: '',
          projectPath: server.projectPath ?? '',
          useProxy: !!server.useProxy,
          production: !!server.production,
          color: server.color ?? '',
        }
      : { name: '', host: '', username: '', type: 'ec2', cfAuth: 'key', privateKeyPath: '', password: '', projectPath: '', useProxy: false, production: false, color: '' },
  );
  const [showPwd, setShowPwd] = useState(false);
  const [tried, setTried] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  const usesKey = d.type === 'ec2' || (d.type === 'cloudflare' && d.cfAuth === 'key');
  const usesPwd = d.type === 'password' || (d.type === 'cloudflare' && d.cfAuth === 'password');
  const hadPassword = !!(server && (server.password || server.passwordEnc));
  const remote = d.type !== 'local';

  const errors = {
    name: !d.name.trim() ? 'Give this server a name' : '',
    host: remote && !d.host.trim() ? 'Enter a hostname or IP' : '',
    username: remote && !d.username.trim() ? 'Enter a username' : '',
    key: usesKey && !d.privateKeyPath.trim() ? 'Enter the path to your private key' : '',
    password: usesPwd && !d.password && !(editing && hadPassword) ? 'Enter a password' : '',
    folder: d.type === 'local' && !d.projectPath.trim() ? 'Choose a folder' : '',
  };
  const err = (k: keyof typeof errors) => (tried ? errors[k] : '');
  const hasErrors = Object.values(errors).some(Boolean);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasErrors) return setTried(true);
    onSubmit(d);
  };

  const errBorder = (k: keyof typeof errors) => (err(k) ? 'border-error/60 bg-error/5' : '');

  return createPortal(
    <>
      <div className="fixed inset-0 top-10 z-40 bg-black/40" onClick={onClose} />
      <form
        onSubmit={submit}
        noValidate
        role="dialog"
        aria-label={editing ? `Edit ${server!.name}` : 'Add a server'}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        className="fixed top-10 right-0 bottom-0 z-50 w-[460px] max-w-full flex flex-col popover-surface border-l border-border shadow-2xl select-text"
      >
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-border pl-4 pr-1.5">
          <h3 className="text-[13px] font-semibold text-text-primary">{editing ? `Edit ${server!.name}` : 'Add a server'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" title="Close" className="wb-icon-btn"><X size={14} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div>
            <p className="mb-1 text-xs text-text-secondary">How to connect</p>
            <div role="radiogroup" aria-label="How to connect" className="-mx-4">
              {(Object.keys(TYPE_META) as ConnectionType[]).map((t) => {
                const { label, hint, Icon } = TYPE_META[t];
                return (
                  <button key={t} type="button" role="radio" aria-checked={d.type === t} aria-current={d.type === t} onClick={() => set('type', t)} className="wb-list-row !px-4">
                    <Icon size={14} strokeWidth={1.75} /><span className="w-32 shrink-0">{label}</span><span className="truncate text-text-muted">{hint}</span>{d.type === t && <Check size={13} className="ml-auto" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3">
            <Field label="Name" error={err('name')} hint="Shown in the sidebar and tabs.">
              <input className={`${inputClass} ${errBorder('name')}`} value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="Production App" autoFocus />
            </Field>

            {remote && (
              <div className="grid grid-cols-[1fr_140px] gap-3">
                <Field label="Hostname / IP" error={err('host')}>
                  <input className={`${inputClass} ${errBorder('host')}`} value={d.host} onChange={(e) => set('host', e.target.value)} placeholder="203.0.113.10" />
                </Field>
                <Field label="Username" error={err('username')}>
                  <input className={`${inputClass} ${errBorder('username')}`} value={d.username} onChange={(e) => set('username', e.target.value)} placeholder="ubuntu" />
                </Field>
              </div>
            )}

            {d.type === 'cloudflare' && (
              <div role="group" aria-label="Sign in with" className="wb-segmented text-xs">
                {(['key', 'password'] as const).map((a) => <button key={a} type="button" aria-pressed={d.cfAuth === a} onClick={() => set('cfAuth', a)}>{a === 'key' ? 'Sign in with key' : 'Sign in with password'}</button>)}
              </div>
            )}

            {usesKey && (
              <Field label="Private key path" error={err('key')} hint="Path on this computer, for example ~/.ssh/id_rsa.">
                <input className={`${inputClass} ${errBorder('key')}`} value={d.privateKeyPath} onChange={(e) => set('privateKeyPath', e.target.value)} placeholder="~/.ssh/id_rsa" />
              </Field>
            )}

            {(usesPwd || usesKey) && (
              <Field
                label={usesKey ? 'Key passphrase (optional)' : 'Password'}
                error={err('password')}
                hint={editing && hadPassword ? 'Leave blank to keep the saved one.' : usesKey ? 'Only needed if the key is encrypted.' : undefined}
              >
                <div className="relative flex items-center">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    className={`${inputClass} pr-10 ${errBorder('password')}`}
                    value={d.password}
                    onChange={(e) => set('password', e.target.value)}
                    placeholder={editing && hadPassword ? 'Saved' : ''}
                  />
                  <button type="button" aria-label={showPwd ? 'Hide password' : 'Show password'} title={showPwd ? 'Hide' : 'Show'} onClick={() => setShowPwd(!showPwd)} className="absolute right-3 text-text-secondary hover:text-text-primary cursor-pointer">
                    {showPwd ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
                  </button>
                </div>
              </Field>
            )}

            <Field
              label={d.type === 'local' ? 'Local folder' : 'Project folder (optional)'}
              error={err('folder')}
              hint={d.type === 'local' ? undefined : 'Where the file explorer and terminals start on the server.'}
            >
              <div className="flex gap-2">
                <input
                  className={`${inputClass} ${errBorder('folder')}`}
                  value={d.projectPath}
                  onChange={(e) => set('projectPath', e.target.value)}
                  placeholder={d.type === 'local' ? '/home/you/my-app' : '/var/www/app'}
                />
                {d.type === 'local' && (
                  <Button variant="outline"
                    type="button"
                    onClick={async () => {
                      const res = await window.serverOperator?.pickLocalFolder?.();
                      if (res?.ok && !res.canceled && res.folderPath) setD((x) => ({ ...x, projectPath: res.folderPath || '' }));
                    }}
>
                    <FolderOpen size={13} /> Browse
                  </Button>
                )}
              </div>
            </Field>
          </div>

          {remote && (
            <label className="flex cursor-pointer items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5 size-3.5" checked={d.useProxy} onChange={() => set('useProxy', !d.useProxy)} /><span>Connect through the SOCKS proxy<span className="wb-note block">Set it up in the SOCKS proxy tab.</span></span></label>
          )}

          <div>
            <span className="block text-xs text-text-secondary">Colour</span>
            <div className="flex items-center flex-wrap gap-1.5 mt-1.5" role="radiogroup" aria-label="Colour">
              <button
                type="button" role="radio" aria-checked={!d.color} aria-label="No colour" title="None"
                onClick={() => set('color', '')}
                className={`w-5 h-5 rounded-sm border text-[12px] text-text-muted cursor-pointer ${!d.color ? 'border-text-primary' : 'border-border/50'}`}
              >–</button>
              {SERVER_COLORS.map((c) => (
                <button
                  key={c} type="button" role="radio" aria-checked={d.color === c} aria-label={c} title={c}
                  onClick={() => set('color', c)}
                  className="w-5 h-5 rounded-sm cursor-pointer"
                  style={{ background: c, outline: d.color === c ? '2px solid var(--color-text-primary)' : 'none', outlineOffset: 2 }}
                />
              ))}
              <label className="relative w-5 h-5 rounded-sm border border-border/50 overflow-hidden cursor-pointer" title="Custom colour">
                <input type="color" value={d.color || '#3b82f6'} onChange={(e) => set('color', e.target.value)} className="absolute -inset-2 w-10 h-10 cursor-pointer" aria-label="Custom colour" />
              </label>
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5 size-3.5" checked={d.production} onChange={() => set('production', !d.production)} /><span>Production server<span className="wb-note block">Marked red everywhere. Deleting, deploying and other risky actions ask you to type its name.</span></span></label>
        </div>

        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-border">
          {tried && hasErrors ? <span className="text-[12px] text-error">Fix the highlighted fields.</span> : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">
              {editing ? <Check size={14} /> : <Plus size={14} />}
              {editing ? 'Save changes' : 'Add server'}
            </Button>
          </div>
        </div>
      </form>
    </>
    , document.body);
}

interface NoServerViewProps {
  servers: ServerConnection[];
  proxy: ProxySettings;
  connectingTo: string | null;
  connectionError: string | null;
  onAddServer: (s: ServerConnection) => void;
  onUpdateServer: (id: string, patch: Partial<ServerConnection>) => void;
  onRemoveServer: (id: string) => void;
  onSelectServer: (s: ServerConnection) => void;
  onProxyChange: (p: ProxySettings) => void;
  onDismissError: () => void;
  onViewGuide?: (guideId: string) => void;
}

export function NoServerView({
  servers,
  proxy,
  connectingTo,
  connectionError,
  onAddServer,
  onUpdateServer,
  onRemoveServer,
  onSelectServer,
  onProxyChange,
  onDismissError,
  onViewGuide,
}: NoServerViewProps) {
  const selection = useSelection();
  const [activeTab, setActiveTab] = useState<TabId>('servers');
  const [drawer, setDrawer] = useState<{ server: ServerConnection | null } | null>(null);
  const [query, setQuery] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return servers;
    return servers.filter((s) => [s.name, s.host, s.username, s.projectPath ?? ''].some((v) => v.toLowerCase().includes(q)));
  }, [servers, query]);

  const handleSubmit = (d: Draft) => {
    const local = d.type === 'local';
    const key = d.type === 'ec2' || (d.type === 'cloudflare' && d.cfAuth === 'key');
    const pwd = d.type === 'password' || (d.type === 'cloudflare' && d.cfAuth === 'password');
    const base = {
      name: d.name.trim(),
      host: local ? 'localhost' : d.host.trim(),
      username: local ? 'local' : d.username.trim(),
      connectionType: d.type,
      projectPath: d.projectPath.trim() || undefined,
      cwd: d.projectPath.trim() || undefined,
      useProxy: local ? false : d.useProxy,
      production: d.production,
      color: d.color || undefined,
    };
    if (drawer?.server) {
      const patch: Partial<ServerConnection> = { ...base, privateKeyPath: key ? d.privateKeyPath.trim() : undefined };
      if (pwd || key) {
        if (d.password) { patch.password = d.password; if (key) patch.passphraseSavedAt = Date.now(); }
      } else {
        patch.password = undefined;
        patch.passwordEnc = undefined;
      }
      onUpdateServer(drawer.server.id, patch);
    } else {
      onAddServer({
        id: crypto.randomUUID(),
        ...base,
        ...(key ? { privateKeyPath: d.privateKeyPath.trim() } : {}),
        ...((pwd || key) && d.password ? { password: d.password, ...(key ? { passphraseSavedAt: Date.now() } : {}) } : {}),
      });
    }
    setDrawer(null);
  };

  const authSummary = (s: ServerConnection) => {
    const t = typeOf(s);
    if (t === 'local') return 'Local shell + Docker';
    if (t === 'ec2') return s.privateKeyPath || 'No key set';
    if (t === 'cloudflare') return s.privateKeyPath !== undefined ? `Key · ${s.privateKeyPath || 'not set'}` : 'Password';
    return 'Password';
  };

  return (
    <div className="flex-1 flex flex-col bg-bg-primary min-h-0 select-none">
      <ViewBar label="Servers" tabs={[{ id: 'servers', label: 'Servers', icon: Server, count: servers.length || undefined }, { id: 'proxy', label: 'SOCKS proxy', icon: Shield }]} active={activeTab} onChange={setActiveTab}>
        {activeTab === 'servers' && (
          <>
            {servers.length > 4 && <Input size="sm" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a server" aria-label="Find a server" className="max-w-48" />}
            <Button variant="outline" size="sm" onClick={() => onViewGuide?.('database')}>Guides</Button>
            <Button size="sm" onClick={() => setDrawer({ server: null })}><Plus size={13} />Add server</Button>
          </>
        )}
      </ViewBar>

      <div className="flex-1 overflow-auto w-full">
        {activeTab === 'servers' && (
          <div>
            {servers.length === 0 ? (
              <p className="p-3 text-xs text-text-muted">No servers yet. Add one with an SSH key, a password, a Cloudflare tunnel, or open a folder on this computer.</p>
            ) : visible.length === 0 ? (
              <p className="text-xs text-text-secondary text-center py-10">No servers match “{query}”.</p>
            ) : (
              <div role="list" className="wb-table !rounded-none !border-x-0 !border-t-0 @container">
                {visible.map((s) => {
                  const t = typeOf(s);
                  const meta = TYPE_META[t];
                  const connecting = connectingTo === s.id;
                  const proxyLabel = t === 'local' ? null : !proxy.enabled ? null : s.useProxy !== false ? 'Via proxy' : 'Proxy bypassed';
                  const isSelected = selection.kind === 'server' && selection.id === s.id;
                  return (
                    <div
                      key={s.id}
                      role="listitem"
                      data-selected={isSelected || undefined}
                      onClick={() => select({ kind: 'server', id: s.id })}
                      onDoubleClick={() => connectingTo === null && onSelectServer(s)}
                      className="group wb-table-row"
                      style={{ boxShadow: s.color || s.production ? `inset 2px 0 ${s.color || 'var(--color-error)'}` : undefined }}
                    >
                      <meta.Icon size={15} strokeWidth={1.75} className="shrink-0 text-text-muted" aria-label={meta.label} />
                      <div className="min-w-0 flex-[3]">
                        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-text-primary">
                          <button type="button" onClick={() => select({ kind: 'server', id: s.id })} className="truncate text-left" title={s.name}>{s.name}</button>
                          {s.production && <span className="inline-flex shrink-0 items-center gap-1 rounded-sm bg-error/15 px-1.5 text-[12px] text-error"><ShieldAlert size={11} aria-hidden />Production</span>}
                        </h3>
                        <p className="truncate font-mono text-[12px] text-text-secondary select-text" title={t === 'local' ? s.projectPath : `${s.username}@${s.host}`}>
                          {t === 'local' ? 'This computer' : `${s.username}@${s.host}`}
                        </p>
                      </div>
                      <span className="hidden min-w-0 flex-[2] truncate text-xs text-text-secondary @2xl:block" title={authSummary(s)}>{meta.label}{proxyLabel && ` · ${proxyLabel}`}</span>
                      <span className="hidden min-w-0 flex-[3] truncate font-mono text-[12px] text-text-muted @4xl:block" title={s.projectPath || ''}>{s.projectPath || 'Home folder'}</span>
                      <div className="flex shrink-0 items-center gap-0.5" onDoubleClick={(e) => e.stopPropagation()}>
                        <button type="button" onClick={() => setDrawer({ server: s })} title="Edit" aria-label={`Edit ${s.name}`} className="wb-icon-btn"><Edit2 size={13} /></button>
                        {confirmDelete === s.id ? (
                          <Button variant="softDestructive" size="sm" onClick={() => { onRemoveServer(s.id); setConfirmDelete(null); }} onBlur={() => setConfirmDelete(null)} autoFocus>Confirm remove</Button>
                        ) : (
                          <button type="button" onClick={() => setConfirmDelete(s.id)} title="Remove" aria-label={`Remove ${s.name}`} data-danger className="wb-icon-btn"><Trash2 size={13} /></button>
                        )}
                        <Button size="sm" variant="outline" className="ml-1.5 w-20" onClick={() => onSelectServer(s)} disabled={connectingTo !== null}>
                          {connecting ? <Loader2 size={12} className="animate-spin" /> : <LogIn size={12} />}
                          {connecting ? 'Connecting' : t === 'local' ? 'Open' : 'Connect'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

          </div>
        )}

        {activeTab === 'proxy' && (
          <div className="wb-page">
            <Section id="servers-proxy" title="SOCKS proxy" note="Sends SSH connections through a SOCKS5 proxy, such as Tor on 127.0.0.1:9050. A server can opt out in its own settings.">
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="size-3.5" checked={proxy.enabled} onChange={() => onProxyChange({ ...proxy, enabled: !proxy.enabled })} />Use it for SSH connections</label>
              <FormRow label="Host" htmlFor="proxy-host"><Input size="sm" id="proxy-host" value={proxy.host} onChange={(e) => onProxyChange({ ...proxy, host: e.target.value })} placeholder="127.0.0.1" /></FormRow>
              <FormRow label="Port" htmlFor="proxy-port" hint="Tor uses 9050."><Input size="sm" id="proxy-port" type="number" value={proxy.port} onChange={(e) => onProxyChange({ ...proxy, port: Number(e.target.value) || 9050 })} placeholder="9050" /></FormRow>
            </Section>
          </div>
        )}
      </div>
      {drawer && <ServerDrawer server={drawer.server} onClose={() => setDrawer(null)} onSubmit={handleSubmit} />}
    </div>
  );
}
