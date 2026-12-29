import { useState } from 'react';
import { Minus, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getCrmBaseUrl } from '../api/client';
import { Button } from './ui/Button';
import { SeropMark } from './SeropMark';

type Phase = 'idle' | 'waiting' | 'error';

/** What went wrong and what to do about it, from the raw sign-in error. */
function explain(raw: string) {
  const message = raw.replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  if (/could not reach/i.test(message)) {
    return { title: "Couldn't reach the CRM", detail: 'Check your connection or VPN, then try again. You can still work as a guest.' };
  }
  if (/timed out/i.test(message)) {
    return { title: 'Sign-in took too long', detail: "Serop stopped waiting for the browser after 5 minutes. Try again when you're ready." };
  }
  return { title: "Sign-in didn't work", detail: message };
}

export function AuthView() {
  const { guestLogin, crmLogin } = useAuth();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState({ title: '', detail: '' });
  const api = window.serverOperator;
  const isMac = /mac/i.test(navigator.platform);

  const fail = (err: unknown) => {
    const raw = err instanceof Error ? err.message : String(err);
    if (/cancelled/i.test(raw)) { setPhase('idle'); return; }
    setError(explain(raw));
    setPhase('error');
  };
  const signIn = () => {
    setPhase('waiting');
    crmLogin().catch(fail);
  };
  const guest = () => { guestLogin().catch(fail); };

  const copy = {
    idle: { title: 'Sign in to Serop', detail: 'Your CRM account brings in your teams, projects and inbox.' },
    waiting: { title: 'Finish in your browser', detail: "Sign in on the CRM page that opens. Serop will continue on its own once you're done." },
    error,
  }[phase];

  return (
    <div className="relative flex h-screen bg-bg-primary text-text-primary">
      <div className="absolute inset-x-0 top-0 z-10 flex h-10 justify-end" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
        {!isMac && (
          <div className="flex h-full" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            <button type="button" aria-label="Minimize" onClick={() => api?.minimizeWindow?.()} className="flex h-full w-11 items-center justify-center text-text-secondary hover:bg-bg-tertiary/60 hover:text-text-primary">
              <Minus size={14} />
            </button>
            <button type="button" aria-label="Close" onClick={() => api?.closeWindow?.()} className="flex h-full w-11 items-center justify-center text-text-secondary hover:bg-error hover:text-white">
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Brand navy in every theme, like the app icon */}
      <div className="flex w-[46%] shrink-0 items-center justify-center bg-[#0c2033]">
        <SeropMark state={phase} className="w-[58%] max-w-[420px]" />
      </div>

      <main className="flex min-w-0 flex-1 flex-col justify-center px-[8%] pb-8 pt-10">
        <div role={phase === 'error' ? 'alert' : 'status'}>
          <h1 className="text-balance text-[26px] font-semibold leading-tight tracking-tight">{copy.title}</h1>
          <p className="mt-2 max-w-[46ch] text-pretty break-words text-sm leading-relaxed text-text-primary/75">{copy.detail}</p>
        </div>

        {/* Fixed height so nothing jumps between states */}
        <div key={phase} className="mt-7 min-h-[100px]">
          <div className="flex flex-wrap gap-2.5">
            {phase === 'waiting' ? (
              <>
                <Button size="lg" variant="outline" className="border-text-secondary/60" autoFocus onClick={() => api?.crmLoginReopen?.()}>Open the page again</Button>
                <Button size="lg" variant="ghost" onClick={() => api?.crmLoginCancel?.()}>Cancel</Button>
              </>
            ) : (
              <>
                <Button size="lg" autoFocus={phase === 'error'} onClick={signIn}>{phase === 'error' ? 'Try again' : 'Sign in with CRM'}</Button>
                <Button size="lg" variant="outline" className="border-text-secondary/60" onClick={guest}>Continue as guest</Button>
              </>
            )}
          </div>
          {phase === 'idle' && (
            <p className="mt-3.5 max-w-[46ch] text-pretty text-[13px] leading-relaxed text-text-primary/75">
              Guests can use servers saved on this computer. Teams and projects need an account.
            </p>
          )}
        </div>

        <p className="mt-6 truncate font-mono text-xs text-text-primary/75" title={getCrmBaseUrl()}>
          CRM: {getCrmBaseUrl().replace(/^https?:\/\//, '')}
        </p>
      </main>
    </div>
  );
}
