import { useState, useCallback } from 'react';
import { RefreshCw, Plus, Trash2, Globe, ScanSearch } from 'lucide-react';
import { Message, Section, Status, ViewBar } from './ui/view';
import type { ServerConnection, ProxySettings } from '../types';
import { Select } from './Select';
import { confirmDialog } from '../utils/confirm';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { SecurityScan } from './SecurityScan';

interface FirewallViewProps {
  currentServer: ServerConnection;
  proxy?: ProxySettings;
}

interface OpenPort {
  proto: string;
  port: string;
  process: string;
  addresses: string[];
}

interface UfwRule {
  to: string;
  action: string;
  from: string;
}

interface SecurityGroup {
  name: string;
  rules: { port: string; proto: string; from: string; action?: string }[];
}

const PRESET_GROUPS: SecurityGroup[] = [
  { name: 'Web server', rules: [{ port: '80', proto: 'tcp', from: 'any' }, { port: '443', proto: 'tcp', from: 'any' }] },
  { name: 'SSH only', rules: [{ port: '22', proto: 'tcp', from: 'any' }] },
  { name: 'Database (this server only)', rules: [{ port: '3306', proto: 'tcp', from: '127.0.0.1' }, { port: '5432', proto: 'tcp', from: '127.0.0.1' }] },
  { name: 'Mail server', rules: [{ port: '25', proto: 'tcp', from: 'any' }, { port: '587', proto: 'tcp', from: 'any' }, { port: '993', proto: 'tcp', from: 'any' }] },
];

// Values go into shell commands on the server, so accept only what UFW and nmap actually take.
const isPortSpec = (v: string) => /^\d{1,5}(:\d{1,5})?$/.test(v.trim());
const isAddrSpec = (v: string) => /^(any|[0-9a-fA-F:.]+(\/\d{1,3})?)$/.test(v.trim());
const isScanPorts = (v: string) => /^\d{1,5}([,-]\d{1,5})*$/.test(v.trim());
const touchesSsh = (to: string) => /^(22(\/|\s|$)|OpenSSH|SSH)/i.test(to.trim());

export function FirewallView({ currentServer, proxy }: FirewallViewProps) {
  const [openPorts, setOpenPorts] = useState<OpenPort[]>([]);
  const [portsLoading, setPortsLoading] = useState(false);
  const [portsError, setPortsError] = useState<string | null>(null);

  const [ufwStatus, setUfwStatus] = useState<string | null>(null);
  const [ufwRules, setUfwRules] = useState<UfwRule[]>([]);
  const [ufwLoading, setUfwLoading] = useState(false);
  const [ufwError, setUfwError] = useState<string | null>(null);
  const [ufwEnabled, setUfwEnabled] = useState<boolean | null>(null);

  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add rule form
  const [rulePort, setRulePort] = useState('');
  const [ruleProto, setRuleProto] = useState<'tcp' | 'udp' | 'any'>('tcp');
  const [ruleAction, setRuleAction] = useState<'allow' | 'deny'>('allow');
  const [ruleFrom, setRuleFrom] = useState('any');

  // Security group tab
  const [tab, setTab] = useState<'security' | 'ports' | 'firewall' | 'groups' | 'scanner'>('security');

  // Network scanner
  const [scanCidr, setScanCidr] = useState('');
  const [scanPort, setScanPort] = useState('22');
  const [scanResults, setScanResults] = useState<{ ip: string; open: boolean }[]>([]);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanTool, setScanTool] = useState<'nmap' | 'bash'>('nmap');

  // Active tunnels from scanner
  const [activeTunnels, setActiveTunnels] = useState<Record<string, { localPort: number; tunnelId: string }>>({});
  const [tunnelLoading, setTunnelLoading] = useState<string | null>(null);

  const run = useCallback(async (command: string) => {
    if (!window.serverOperator) throw new Error('Not available');
    const res = await window.serverOperator.runCommand({
      connection: currentServer,
      command,
      proxy: proxy?.enabled ? proxy : undefined,
    });
    if (res.code !== 0 && !res.stdout) throw new Error(res.stderr || `Exit ${res.code}`);
    return res.stdout || res.stderr || '';
  }, [currentServer, proxy]);

  const loadOpenPorts = useCallback(async () => {
    setPortsLoading(true);
    setPortsError(null);
    try {
      // Try ss first, fall back to netstat
      let out = '';
      try {
        out = await run("ss -tlnup 2>/dev/null || netstat -tlnup 2>/dev/null");
      } catch {
        out = await run("cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | head -100");
      }
      const ports = parseListenPorts(out);
      setOpenPorts(ports);
    } catch (e: any) {
      setPortsError(e.message);
    } finally {
      setPortsLoading(false);
    }
  }, [run]);

  const loadUfw = useCallback(async () => {
    setUfwLoading(true);
    setUfwError(null);
    try {
      const out = await run('sudo ufw status verbose 2>&1');
      setUfwStatus(out);
      setUfwEnabled(out.toLowerCase().includes('status: active'));
      setUfwRules(parseUfwRules(out));
    } catch (e: any) {
      setUfwError(e.message);
    } finally {
      setUfwLoading(false);
    }
  }, [run]);

  const ufwAction = async (cmd: string, key: string) => {
    setActionLoading(key);
    setActionMsg(null);
    try {
      const out = await run(cmd);
      setActionMsg({ type: 'ok', text: out.trim().split('\n').pop() || 'Done' });
      await loadUfw();
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e.message });
    } finally {
      setActionLoading(null);
    }
  };

  const handleAddRule = async () => {
    if (!isPortSpec(rulePort)) return setActionMsg({ type: 'err', text: 'Enter a port like 80, or a range like 8000:9000.' });
    if (!isAddrSpec(ruleFrom || 'any')) return setActionMsg({ type: 'err', text: 'From must be "any", an IP address, or a range like 10.0.0.0/24.' });
    if (ruleAction === 'deny' && Number(rulePort.split(':')[0]) <= 22 && 22 <= Number(rulePort.split(':').pop()) && !await confirmDialog('This rule blocks SSH (port 22). If it applies to your connection you will be locked out of this server.\n\nAdd it anyway?', { confirmLabel: 'Add rule' })) return;
    const portPart = ruleProto === 'any' ? rulePort : `${rulePort}/${ruleProto}`;
    const fromPart = ruleFrom && ruleFrom !== 'any' ? ` from ${ruleFrom}` : '';
    ufwAction(`sudo ufw ${ruleAction}${fromPart} to any port ${portPart} 2>&1`, 'add');
  };

  const handleDeleteRule = async (rule: UfwRule, idx: number) => {
    const sshWarning = rule.action.includes('ALLOW') && touchesSsh(rule.to) ? '\n\nThis rule allows SSH. Deleting it may lock you out of this server.' : '';
    if (!await confirmDialog(`Delete rule ${idx + 1}: ${rule.action} ${rule.to} from ${rule.from}?${sshWarning}`, { confirmLabel: 'Delete rule' })) return;
    setActionLoading(`del-${idx}`);
    setActionMsg(null);
    try {
      // ufw deletes by number, so check that number still points at this rule before deleting.
      const numbered = await run('sudo ufw status numbered 2>&1');
      const line = numbered.split('\n').map((l) => l.match(/^\[\s*(\d+)\]\s+(.*)$/)).find((m) => m && Number(m[1]) === idx + 1);
      if (!line || !line[2].replace(/\s+/g, ' ').startsWith(rule.to.replace(/\s+/g, ' '))) {
        setActionMsg({ type: 'err', text: 'The rule list has changed since it was loaded. Check the refreshed list and try again.' });
        setActionLoading(null);
        await loadUfw();
        return;
      }
    } catch (e: any) {
      setActionMsg({ type: 'err', text: e.message });
      setActionLoading(null);
      return;
    }
    await ufwAction(`echo y | sudo ufw delete ${idx + 1} 2>&1`, `del-${idx}`);
  };

  const handleToggleUfw = async () => {
    if (ufwEnabled) {
      if (!await confirmDialog('Turn the firewall off? Every port on this server becomes reachable until you turn it back on.', { confirmLabel: 'Turn off' })) return;
    } else {
      const sshAllowed = ufwRules.some((r) => r.action.includes('ALLOW') && touchesSsh(r.to));
      const msg = sshAllowed
        ? 'Turn the firewall on? Only ports with an Allow rule will stay reachable.'
        : 'No rule allows SSH (port 22). If you turn the firewall on now, you will probably lose access to this server.\n\nAdd an Allow rule for SSH first, or use the "SSH only" preset. Turn it on anyway?';
      if (!await confirmDialog(msg, { confirmLabel: 'Turn on', danger: !sshAllowed })) return;
    }
    const cmd = ufwEnabled ? 'echo y | sudo ufw disable 2>&1' : 'echo y | sudo ufw enable 2>&1';
    ufwAction(cmd, 'toggle');
  };

  const applySecurityGroup = async (group: SecurityGroup) => {
    const list = group.rules.map((r) => `allow ${r.port}/${r.proto}${r.from !== 'any' ? ` from ${r.from}` : ''}`).join('\n');
    if (!await confirmDialog(`Apply "${group.name}"?\n\nThis adds:\n${list}`, { confirmLabel: 'Apply', danger: false })) return;
    const cmds = group.rules.map(r => {
      const fromPart = r.from !== 'any' ? ` from ${r.from}` : '';
      return `sudo ufw allow${fromPart} to any port ${r.port}/${r.proto}`;
    }).join(' && ');
    ufwAction(`${cmds} 2>&1`, `group-${group.name}`);
  };

  const handleScan = async () => {
    if (!scanCidr.trim() || !scanPort.trim()) return;
    if (!isAddrSpec(scanCidr) || scanCidr.trim() === 'any') return setScanError('Enter a subnet like 192.168.1.0/24.');
    if (!isScanPorts(scanPort)) return setScanError('Enter a port, a list like 22,80, or a range like 8000-8100.');
    setScanLoading(true);
    setScanError(null);
    setScanResults([]);
    try {
      if (scanTool === 'nmap') {
        const out = await run(`nmap -p ${scanPort} --open -T4 ${scanCidr} 2>&1`);
        const hosts: { ip: string; open: boolean }[] = [];
        let lastIp = '';
        for (const line of out.split('\n')) {
          const ipMatch = line.match(/report for (?:\S+ \()?([\d.]+)\)?/);
          if (ipMatch) { lastIp = ipMatch[1]; continue; }
          if (lastIp && /open/.test(line)) { hosts.push({ ip: lastIp, open: true }); lastIp = ''; }
        }
        setScanResults(hosts);
      } else {
        // bash /dev/tcp fallback — derive base from CIDR, scan .1–.254
        const base = scanCidr.replace(/\.(\d+)(\/\d+)?$/, '');
        const out = await run(
          `for i in $(seq 1 254); do (timeout 0.5 bash -c "echo >/dev/tcp/${base}.$i/${scanPort}" 2>/dev/null && echo "OPEN ${base}.$i") & done; wait`
        );
        setScanResults(out.split('\n').filter(l => l.startsWith('OPEN ')).map(l => ({ ip: l.slice(5).trim(), open: true })));
      }
    } catch (e: any) {
      setScanError(e.message);
    } finally {
      setScanLoading(false);
    }
  };

  const autoDetectCidr = async () => {
    try {
      const out = await run("ip -o -f inet addr show | awk '/scope global/ {print $4}' | head -1");
      const cidr = out.trim();
      if (cidr) setScanCidr(cidr);
    } catch { /* ignore */ }
  };

  const tunnelKey = (ip: string) => `${ip}:${scanPort}`;

  const handleTunnelToggle = async (ip: string) => {
    const key = tunnelKey(ip);
    const existing = activeTunnels[key];
    if (existing) {
      // Close tunnel
      setTunnelLoading(key);
      try {
        await window.serverOperator?.closeTunnel({ tunnelId: existing.tunnelId });
        setActiveTunnels(prev => { const n = { ...prev }; delete n[key]; return n; });
      } finally { setTunnelLoading(null); }
    } else {
      if (!/^\d{1,5}$/.test(scanPort.trim())) return setScanError('Forwarding needs a single port. Scan one port to forward it.');
      // Open tunnel
      setTunnelLoading(key);
      try {
        const res = await window.serverOperator?.openTunnel({
          connection: currentServer,
          proxy: proxy?.enabled ? proxy : undefined,
          remoteHost: ip,
          remotePort: Number(scanPort),
        });
        if (res?.ok && res.localPort && res.tunnelId) {
          setActiveTunnels(prev => ({ ...prev, [key]: { localPort: res.localPort!, tunnelId: res.tunnelId! } }));
        } else {
          setScanError(res?.error || 'Tunnel failed');
        }
      } finally { setTunnelLoading(null); }
    }
  };

  const connectHint = (localPort: number) => {
    const p = Number(scanPort);
    if (p === 3389) return `mstsc /v:127.0.0.1:${localPort}  (or Remmina / MS Remote Desktop)`;
    if (p === 5900 || p === 5901) return `vncviewer 127.0.0.1:${localPort}`;
    if (p === 22) return `ssh -p ${localPort} user@127.0.0.1`;
    return `Connect to 127.0.0.1:${localPort}`;
  };

  return (
    <div className="flex-grow flex flex-col bg-bg-primary text-text-primary min-h-0 font-sans">
      <ViewBar
        label="Security"
        tabs={[{ id: 'security', label: 'Security check' }, { id: 'ports', label: 'Open ports' }, { id: 'firewall', label: 'Firewall rules' }, { id: 'groups', label: 'Presets' }, { id: 'scanner', label: 'Port scanner' }]}
        active={tab}
        onChange={(id) => { setTab(id); if (id === 'ports' && openPorts.length === 0) loadOpenPorts(); if (id === 'firewall' && ufwStatus === null) loadUfw(); }}
      />

      <div className="wb-page">

        {/* ── Security check ── */}
        {tab === 'security' && <div className="p-3"><SecurityScan currentServer={currentServer} proxy={proxy} /></div>}

        {/* ── Open Ports ── */}
        {tab === 'ports' && (
          <Section id="fw-ports" title="Open ports" count={openPorts.length || undefined} note="What this server listens on. The firewall may still block a port from outside." actions={<Reload busy={portsLoading} onClick={loadOpenPorts} />}>
            {portsError && <ErrorBox text={portsError} />}
            {portsLoading && !openPorts.length && <LoadingRow />}
            {!openPorts.length && !portsLoading && !portsError && <p className="wb-note">Nothing found.</p>}
            {openPorts.length > 0 && (
              <table className="wb-grid">
                <thead><tr>{['Port', 'Protocol', 'Program', 'Reachable from', 'Address'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {openPorts.map((p) => {
                    const from = reach(p.addresses);
                    return (
                      <tr key={`${p.proto}:${p.port}:${p.process}`}>
                        <td className="font-medium tabular-nums">{p.port}</td>
                        <td className="text-text-secondary">{p.proto.toUpperCase()}</td>
                        <td>{p.process || <span className="text-text-muted" title="Only root can see the program of another user">not shown</span>}</td>
                        <td><Status tone={from.tone}>{from.text}</Status></td>
                        <td className="font-mono text-text-muted" title={p.addresses.join('\n')}>{p.addresses.slice(0, 2).join(', ')}{p.addresses.length > 2 && ` +${p.addresses.length - 2}`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Section>
        )}

        {/* ── UFW Rules ── */}
        {tab === 'firewall' && (
          <Section id="fw-rules" title="Firewall (UFW)" count={ufwRules.length || undefined} actions={
            <span className="flex items-center gap-2">
              {ufwEnabled !== null && <Status tone={ufwEnabled ? 'success' : 'error'}>{ufwEnabled ? 'On' : 'Off'}</Status>}
              {ufwEnabled !== null && <Button variant={ufwEnabled ? 'softDestructive' : 'outline'} size="sm" onClick={handleToggleUfw} loading={actionLoading === 'toggle'}>{ufwEnabled ? 'Turn off' : 'Turn on'}</Button>}
              <Reload busy={ufwLoading} onClick={loadUfw} />
            </span>
          }>
            {ufwError && <ErrorBox text={ufwError} />}
            {actionMsg && <ActionMsg msg={actionMsg} />}
            {ufwLoading && ufwStatus === null && <LoadingRow />}

            {/* Add rule form */}
            {ufwStatus !== null && (
              <div className="flex flex-col gap-2 border-b border-border pb-3">
                <h4 className="text-xs text-text-muted select-none">Add a rule</h4>
                <div className="flex flex-wrap gap-2 items-end">
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-text-secondary">Action</label>
                    <Select
                      value={ruleAction}
                      onChange={val => setRuleAction(val as any)}
                      size="sm"
                      containerClassName="w-24"
                      options={[
                        { value: 'allow', label: 'Allow' },
                        { value: 'deny', label: 'Deny' },
                      ]}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-text-secondary">Port</label>
                    <Input size="sm" type="text" aria-label="Port" value={rulePort} onChange={e => setRulePort(e.target.value)} placeholder="80 or 8000:9000" className="w-32" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-text-secondary">Protocol</label>
                    <Select
                      value={ruleProto}
                      onChange={val => setRuleProto(val as any)}
                      size="sm"
                      containerClassName="w-20"
                      options={[
                        { value: 'tcp', label: 'TCP' },
                        { value: 'udp', label: 'UDP' },
                        { value: 'any', label: 'Any' },
                      ]}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs text-text-secondary">From</label>
                    <Input size="sm" type="text" aria-label="From" value={ruleFrom} onChange={e => setRuleFrom(e.target.value)} placeholder="any" className="w-36" />
                  </div>
                  <Button onClick={handleAddRule} disabled={!rulePort.trim() || actionLoading === 'add'}>
                    {actionLoading === 'add' ? <RefreshCw size={12} className="animate-spin" /> : <Plus size={12} />}
                    Add rule
                  </Button>
                </div>
              </div>
            )}

            {/* Rules table */}
            {ufwRules.length > 0 && (
              <table className="wb-grid">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>To</th>
                    <th>Action</th>
                    <th>From</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {ufwRules.map((r, i) => (
                    <tr key={i}>
                      <td className="text-text-muted">{i + 1}</td>
                      <td className="font-medium">{r.to}</td>
                      <td>
                        <Status tone={r.action.includes('ALLOW') ? 'success' : 'error'}>{r.action}</Status>
                      </td>
                      <td className="text-text-muted">{r.from}</td>
                      <td>
                        <button type="button" aria-label={`Delete rule ${i + 1}`} title="Delete rule" onClick={() => handleDeleteRule(r, i)} disabled={actionLoading === `del-${i}`} className="wb-icon-btn" data-danger>
                          {actionLoading === `del-${i}` ? <RefreshCw size={11} className="animate-spin" /> : <Trash2 size={11} />}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {ufwStatus !== null && ufwRules.length === 0 && !ufwLoading && (
              <p className="wb-note">No rules yet. Add one above.</p>
            )}
          </Section>
        )}

        {/* ── Security Groups ── */}
        {tab === 'groups' && (
          <Section id="fw-presets" title="Presets" flush note="Adds the usual Allow rules for a role in one go. You can delete each one afterwards in Firewall rules.">
            {actionMsg && <div className="px-3 pb-2"><ActionMsg msg={actionMsg} /></div>}
            {PRESET_GROUPS.map((group) => (
              <div key={group.name} className="wb-list-row !min-h-[32px] max-w-[760px]">
                <span className="w-48 shrink-0">{group.name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-text-muted">{group.rules.map((r) => `${r.port}/${r.proto}${r.from !== 'any' ? ` from ${r.from}` : ''}`).join(', ')}</span>
                <Button variant="outline" size="sm" onClick={() => applySecurityGroup(group)} loading={actionLoading === `group-${group.name}`}>Apply</Button>
              </div>
            ))}
          </Section>
        )}

        {/* ── Network Scanner ── */}
        {tab === 'scanner' && (
          <Section id="fw-scan" title="Port scanner" note="Finds machines on the server's network that have a port open. It runs on the server, with nmap if that is installed, or plain bash.">
            {/* Scan form */}
            <div className="flex flex-col gap-2 border-b border-border pb-3">
              <div className="flex flex-wrap gap-2 items-end">
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-text-secondary">Subnet</label>
                  <div className="flex gap-1.5">
                    <Input size="sm"
                      type="text"
                      aria-label="Subnet"
                      value={scanCidr}
                      onChange={e => setScanCidr(e.target.value)}
                      placeholder="192.168.1.0/24" className="w-40 font-mono"
                    />
                    <Button variant="outline" onClick={autoDetectCidr} title="Fill in the server's own subnet">
                      Auto
                    </Button>
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-text-secondary">Port</label>
                  <Input size="sm"
                    type="text"
                    aria-label="Port"
                    value={scanPort}
                    onChange={e => setScanPort(e.target.value)}
                    placeholder="22" className="w-20 font-mono"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-xs text-text-secondary">Tool</label>
                  <Select
                    value={scanTool}
                    onChange={val => setScanTool(val as any)}
                    size="sm"
                    containerClassName="w-36"
                    options={[
                      { value: 'nmap', label: 'nmap' },
                      { value: 'bash', label: 'bash (fallback)' },
                    ]}
                  />
                </div>
                <Button
                  onClick={handleScan}
                  disabled={scanLoading || !scanCidr.trim() || !scanPort.trim()}
                >
                  {scanLoading ? <RefreshCw size={12} className="animate-spin" /> : <ScanSearch size={12} />}
                  {scanLoading ? 'Scanning…' : 'Scan'}
                </Button>
              </div>
            </div>

            {scanError && <ErrorBox text={scanError} />}

            {scanLoading && (
              <div className="flex items-center gap-2 py-6 justify-center text-xs text-text-muted select-none">
                <RefreshCw size={14} className="animate-spin text-accent" />
                Scanning {scanCidr} for port {scanPort}. This can take a minute.
              </div>
            )}

            {!scanLoading && scanResults.length === 0 && !scanError && !scanLoading && (
              <p className="wb-note">Enter a subnet and a port, then Scan.</p>
            )}

            {scanResults.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 select-none">
                  <span className="text-xs font-semibold text-text-secondary">Results</span>
                  <span className="text-text-muted">{scanResults.length} host{scanResults.length !== 1 ? 's' : ''} with port {scanPort} open</span>
                </div>
                <table className="wb-grid">
                  <thead>
                    <tr>
                      <th>IP address</th>
                      <th>Port {scanPort}</th>
                      <th>Connect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scanResults.map((r, i) => {
                      const key = tunnelKey(r.ip);
                      const tunnel = activeTunnels[key];
                      const loading = tunnelLoading === key;
                      return (
                        <tr key={i}>
                          <td className="font-medium">{r.ip}</td>
                          <td>
                            <Status tone="success">Open</Status>
                          </td>
                          <td>
                            {tunnel ? (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-2">
                                  <span className="select-text font-mono">
                                    127.0.0.1:{tunnel.localPort}
                                  </span>
                                  <Button variant="softDestructive" size="sm" onClick={() => handleTunnelToggle(r.ip)} disabled={loading}>
                                    Close
                                  </Button>
                                </div>
                                <span className="text-[12px] text-text-muted select-text">{connectHint(tunnel.localPort)}</span>
                              </div>
                            ) : (
                              <Button variant="soft" size="sm" onClick={() => handleTunnelToggle(r.ip)} disabled={loading}>
                                {loading ? <RefreshCw size={10} className="animate-spin" /> : <Globe size={10} />}
                                Forward to this computer
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** `0.0.0.0:22`, `[::]:22` or `[fe80::1]%eth0:546` as address and port. */
const splitAddress = (text: string): [string, string] => { const i = text.lastIndexOf(':'); return [text.slice(0, i).replace(/[[\]]/g, '') || '*', text.slice(i + 1)]; };

function parseListenPorts(raw: string): OpenPort[] {
  const found = new Map<string, OpenPort>();
  for (const line of raw.split('\n')) {
    const c = line.trim().split(/\s+/);
    if (!/^(tcp|udp)6?$/i.test(c[0] ?? '')) continue;
    // ss: Netid State Recv-Q Send-Q Local Peer Process. netstat: Proto Recv-Q Send-Q Local Foreign [State] PID/Program
    const ss = /^[A-Z]/i.test(c[1] ?? '');
    const [address, port] = splitAddress((ss ? c[4] : c[3]) ?? '');
    if (!/^\d+$/.test(port)) continue;
    const process = ss ? [...new Set([...line.matchAll(/\("([^"]+)",pid=\d+/g)].map((m) => m[1]))].join(', ') : (c.find((x) => /^\d+\/\D/.test(x))?.replace(/^\d+\/|:$/g, '') ?? '');
    const proto = c[0].slice(0, 3).toLowerCase();
    // One line per port and program, with every address it can be reached on.
    const key = `${proto}:${port}:${process}`;
    const known = found.get(key);
    if (!known) found.set(key, { proto, port, process, addresses: [address] });
    else if (!known.addresses.includes(address)) known.addresses.push(address);
  }
  return [...found.values()].sort((a, b) => a.proto.localeCompare(b.proto) || Number(a.port) - Number(b.port));
}

/** Who can reach a port, as far as the address it listens on says. The firewall may still block it. */
function reach(addresses: string[]): { tone: 'warning' | 'success' | 'muted'; text: string } {
  const bare = addresses.map((a) => a.replace(/%.*$/, ''));
  if (bare.some((a) => a === '*' || a === '0.0.0.0' || a === '::')) return { tone: 'warning', text: 'Any network' };
  if (bare.every((a) => a.startsWith('127.') || a === '::1')) return { tone: 'success', text: 'This server only' };
  return { tone: 'muted', text: 'Some addresses' };
}

function parseUfwRules(raw: string): UfwRule[] {
  const rules: UfwRule[] = [];
  const lines = raw.split('\n');
  let inRules = false;
  for (const line of lines) {
    if (line.includes('--') && line.includes('Action')) { inRules = true; continue; }
    if (!inRules) continue;
    const m = line.match(/^(.+?)\s+(ALLOW|DENY|REJECT|LIMIT)\s+(IN|OUT)?\s*(.*)/i);
    if (m) {
      rules.push({ to: m[1].trim(), action: (m[2] + (m[3] ? ' ' + m[3] : '')).trim(), from: m[4].trim() || 'Anywhere' });
    }
  }
  return rules;
}

const ErrorBox = ({ text }: { text: string }) => <Message>{text}</Message>;
const ActionMsg = ({ msg }: { msg: { type: 'ok' | 'err'; text: string } }) => <Message tone={msg.type === 'ok' ? 'success' : 'error'}>{msg.text}</Message>;

const Reload = ({ busy, onClick }: { busy: boolean; onClick: () => void }) => <button type="button" className="wb-icon-btn" title="Read again" aria-label="Read again" disabled={busy} onClick={onClick}><RefreshCw size={12} className={busy ? 'animate-spin' : ''} /></button>;

function LoadingRow() {
  return (
    <div className="flex items-center justify-center py-8 gap-2 text-text-muted text-xs select-none">
      <RefreshCw size={14} className="animate-spin text-accent" />
      Loading…
    </div>
  );
}
