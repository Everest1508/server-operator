import React, { useState, useRef, useEffect } from 'react';
import { Plus, X, Server, HardDrive, Shield, Cloud, ShieldAlert } from 'lucide-react';
import type { ServerConnection } from '../types';

export interface ServerTabSession {
  tabId: string;
  server: ServerConnection;
}

interface MultiServerBarProps {
  tabs: ServerTabSession[];
  activeTabId: string | null;
  onSelectTab: (tab: ServerTabSession) => void;
  onCloseTab: (tabId: string) => void;
  onOpenAddServer: () => void;
  servers?: ServerConnection[];
  onSelectServer?: (server: ServerConnection) => void;
}

export function MultiServerBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onOpenAddServer,
  servers = [],
  onSelectServer,
}: MultiServerBarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [dropdownOpen]);

  const getServerIcon = (type?: string) => {
    switch (type) {
      case 'local':
        return <HardDrive size={12} className="text-accent shrink-0" />;
      case 'cloudflare':
        return <Cloud size={12} className="text-warning shrink-0" />;
      case 'ec2':
        return <Shield size={12} className="text-success shrink-0" />;
      default:
        return <Server size={12} className="text-text-muted shrink-0" />;
    }
  };

  return (
    <div className="flex items-center gap-1 select-none relative z-40 min-w-0" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      {tabs.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto min-w-0 max-w-[36vw] [scrollbar-width:none]">
          {tabs.map((t) => {
            const isActive = activeTabId === t.tabId;
            const s = t.server;
            return (
              <div
                key={t.tabId}
                role="button"
                tabIndex={0}
                onClick={() => onSelectTab(t)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') onSelectTab(t);
                }}
                title={`${s.name} (${s.host})${s.production ? ' · production' : ''}`}
                style={s.color ? { borderColor: `color-mix(in srgb, ${s.color} ${isActive ? 80 : 40}%, transparent)` } : undefined}
                className={`flex items-center gap-1.5 px-2 h-6 rounded-md cursor-pointer shrink-0 max-w-[180px] min-w-0 group border transition-colors text-xs ${
                  isActive
                    ? `bg-bg-primary font-semibold shadow-sm ${s.production ? 'border-error/60 text-error' : 'border-border/40 text-accent'}`
                    : `bg-bg-tertiary/40 hover:bg-bg-tertiary hover:text-text-primary ${s.production ? 'border-error/30 text-error/80' : 'border-transparent text-text-secondary'}`
                }`}
              >
                {s.production ? <ShieldAlert size={12} className="text-error shrink-0" /> : getServerIcon(s.connectionType)}
                <span className="truncate min-w-0 flex-1 font-medium">{s.name}</span>
                <button
                  type="button"
                  className={`p-0.5 rounded-md hover:bg-bg-tertiary ${isActive ? 'opacity-70' : 'opacity-0'} group-hover:opacity-100 focus-visible:opacity-100 text-text-muted hover:text-error transition-all duration-100 shrink-0 cursor-pointer`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(t.tabId);
                  }}
                  title="Close server tab"
                  aria-label={`Close ${s.name}`}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="relative shrink-0" ref={dropdownRef}>
        <button
          type="button"
          onClick={() => setDropdownOpen((prev) => !prev)}
          className={`flex items-center gap-1.5 px-2 h-6 rounded-md border text-xs font-medium transition-colors shrink-0 cursor-pointer ${
            dropdownOpen
              ? 'bg-bg-tertiary border-accent/50 text-accent ring-1 ring-accent/20'
              : 'border-transparent hover:bg-bg-tertiary text-text-secondary hover:text-text-primary'
          }`}
          title="Open a server in a new tab" aria-haspopup="menu" aria-expanded={dropdownOpen}
        >
          <Plus size={13} />
          <span className={tabs.length ? 'sr-only' : ''}>Open server</span>
        </button>

        {dropdownOpen && (
          <div className="absolute left-0 top-full z-50 mt-1 w-72 rounded-md border border-border popover-surface py-1 shadow-xl">
            <div className="max-h-80 overflow-y-auto">
              {servers.length === 0 && <p className="wb-note px-3 py-1.5">No saved servers yet.</p>}
              {servers.map((s) => {
                const tab = tabs.find((t) => t.server.id === s.id);
                return (
                  <button key={s.id} type="button" className="wb-list-row !min-h-[30px]" title={s.connectionType === 'local' ? s.projectPath : s.host} onClick={() => { setDropdownOpen(false); if (onSelectServer) onSelectServer(s); else onOpenAddServer(); }}>
                    {s.production ? <ShieldAlert size={13} className="!text-error" /> : getServerIcon(s.connectionType)}
                    <span className={`max-w-[55%] shrink-0 truncate ${s.production ? 'text-error' : ''}`}>{s.name}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-text-muted">{s.connectionType === 'local' ? 'This computer' : s.host}</span>
                    {tab && <span className="shrink-0 text-text-muted">{tab.tabId === activeTabId ? 'Current' : 'Open'}</span>}
                  </button>
                );
              })}
            </div>
            <div className="mt-1 border-t border-border pt-1">
              <button type="button" className="wb-list-row !min-h-[30px] text-accent" onClick={() => { setDropdownOpen(false); onOpenAddServer(); }}><Plus size={13} className="!text-accent" />Add or edit servers…</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

