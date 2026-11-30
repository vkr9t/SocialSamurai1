import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Btn, inputCls } from './ui';

/** Shown over the workspace when the server requires an access code (ACCESS_CODE). */
export const UnlockGate: React.FC = () => {
  const { locked, unlock, setCurrentView } = useApp();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!locked) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setError(await unlock(code.trim()));
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="unlock-title">
      <form onSubmit={submit} className="w-full max-w-sm rounded-3xl bg-charcoal p-7 ring-1 ring-white/10">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-samurai/20 text-paper">
          <Lock className="h-4.5 w-4.5" aria-hidden="true" />
        </span>
        <h2 id="unlock-title" className="mt-4 text-[20px] font-semibold text-paper">
          Private beta
        </h2>
        <p className="mt-2 text-[14px] leading-relaxed text-steel/70">Enter your access code to search conversations and draft replies.</p>
        <label htmlFor="unlock-code" className="mt-5 mb-2 block text-[13px] font-medium text-steel/85">
          Access code
        </label>
        <input
          id="unlock-code"
          type="password"
          autoComplete="off"
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? 'unlock-error' : undefined}
          className={inputCls}
        />
        {error && (
          <p id="unlock-error" role="alert" className="mt-2 text-[13px] text-paper">
            {error}
          </p>
        )}
        <div className="mt-5 flex items-center gap-2">
          <Btn type="submit" variant="primary" disabled={!code.trim() || busy}>
            {busy ? 'Checking…' : 'Unlock'}
          </Btn>
          <Btn variant="ghost" onClick={() => setCurrentView('landing')}>
            Back to website
          </Btn>
        </div>
      </form>
    </div>
  );
};
