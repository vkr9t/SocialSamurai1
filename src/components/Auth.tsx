/**
 * Sign in, create an account, reset a password, set a new one (after the reset link).
 * Supabase Auth does the work and sends the confirmation / reset emails.
 */
import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useApp, type AuthScreen } from '../context/AppContext';
import { accountsEnabled, loadSupabase } from '../lib/supabase';

const field =
  'w-full rounded-xl bg-black/50 px-4 py-3 text-[15px] text-paper ring-1 ring-white/12 placeholder:text-steel/40 focus:outline-none focus:ring-2 focus:ring-samurai/70';

const TITLES: Record<Exclude<AuthScreen, null>, { title: string; lead: string; cta: string }> = {
  signin: { title: 'Welcome back.', lead: 'Sign in to your SocialSamurai workspace.', cta: 'Sign in' },
  signup: { title: 'Start your journey.', lead: 'Create your account. Your keywords, conversations and drafts are saved to it.', cta: 'Create account' },
  reset: { title: 'Reset your password.', lead: 'We’ll email you a link to choose a new one.', cta: 'Send reset link' },
  'new-password': { title: 'Choose a new password.', lead: 'At least 8 characters.', cta: 'Save password' },
};

export const AuthDialog: React.FC = () => {
  const { authScreen: screen, setAuthScreen, toast } = useApp();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setError(null);
    setSent(null);
    setPassword('');
    if (screen) window.setTimeout(() => first.current?.focus(), 50);
  }, [screen]);

  useEffect(() => {
    if (!screen) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && screen !== 'new-password' && setAuthScreen(null);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [screen, setAuthScreen]);

  if (!screen || !accountsEnabled) return null;
  const t = TITLES[screen];
  const redirectTo = window.location.origin;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const supabase = await loadSupabase();
      if (!supabase) throw new Error('Accounts are not configured.');
      if (screen === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        // onAuthStateChange in AppContext loads the workspace and closes this dialog
      } else if (screen === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { name: name.trim() }, emailRedirectTo: redirectTo } });
        if (error) throw error;
        if (!data.session) setSent(`We sent a confirmation link to ${email.trim()}. Open it to finish creating your account.`);
      } else if (screen === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
        if (error) throw error;
        setSent(`If ${email.trim()} has an account, a reset link is on its way.`);
      } else {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        toast('Password updated');
        setAuthScreen(null);
      }
    } catch (err) {
      setError(friendly((err as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="si fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="auth-title">
      <div className="relative w-full max-w-[420px] rounded-[28px] bg-[#0b0b0e] p-7 ring-1 ring-white/10 shadow-[0_40px_120px_-40px_rgb(118_40_255/0.5)] sm:p-9">
        {screen !== 'new-password' && (
          <button type="button" onClick={() => setAuthScreen(null)} aria-label="Close" className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full text-steel/60 hover:bg-white/5 hover:text-paper">
            <X className="h-4 w-4" />
          </button>
        )}
        <img src="/brand/mark.webp" alt="" width={40} height={44} className="h-10 w-auto" />
        <h2 id="auth-title" className="si-d mt-5 text-[26px] text-paper">
          {t.title}
        </h2>
        <p className="mt-2 text-[14.5px] leading-relaxed text-steel/70">{t.lead}</p>

        {sent ? (
          <p role="status" className="mt-6 rounded-xl bg-samurai/10 px-4 py-3 text-[14px] leading-relaxed text-paper ring-1 ring-samurai/30">
            {sent}
          </p>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-3">
            {screen === 'signup' && (
              <div>
                <label htmlFor="auth-name" className="sr-only">
                  Your name
                </label>
                <input ref={first} id="auth-name" autoComplete="name" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} className={field} />
              </div>
            )}
            {screen !== 'new-password' && (
              <div>
                <label htmlFor="auth-email" className="sr-only">
                  Email
                </label>
                <input
                  ref={screen === 'signup' ? undefined : first}
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={field}
                />
              </div>
            )}
            {screen !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="sr-only">
                  Password
                </label>
                <input
                  ref={screen === 'new-password' ? first : undefined}
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete={screen === 'signin' ? 'current-password' : 'new-password'}
                  placeholder={screen === 'signin' ? 'Password' : 'Password (8+ characters)'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={field}
                />
              </div>
            )}
            {error && (
              <p role="alert" className="text-[13.5px] text-[#ff8a8a]">
                {error}
              </p>
            )}
            <button type="submit" disabled={busy} className="si-btn si-btn-primary mt-2 w-full justify-center disabled:opacity-60">
              {busy ? 'One moment…' : t.cta}
            </button>
          </form>
        )}

        <div className="mt-6 space-y-2 text-[13.5px] text-steel/65">
          {screen === 'signin' && (
            <>
              <p>
                New here?{' '}
                <button type="button" onClick={() => setAuthScreen('signup')} className="text-paper underline underline-offset-4">
                  Create an account
                </button>
              </p>
              <p>
                <button type="button" onClick={() => setAuthScreen('reset')} className="underline underline-offset-4 hover:text-paper">
                  Forgot your password?
                </button>
              </p>
            </>
          )}
          {(screen === 'signup' || screen === 'reset') && (
            <p>
              Already have an account?{' '}
              <button type="button" onClick={() => setAuthScreen('signin')} className="text-paper underline underline-offset-4">
                Sign in
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

/** Supabase's messages, in plainer words where it helps. */
function friendly(message: string) {
  if (/invalid login credentials/i.test(message)) return 'That email and password don’t match an account.';
  if (/email not confirmed/i.test(message)) return 'Please confirm your email first — check your inbox for the link.';
  if (/already registered|already been registered/i.test(message)) return 'There’s already an account with that email. Try signing in.';
  if (/rate limit|too many/i.test(message)) return 'Too many attempts. Wait a minute and try again.';
  return message;
}
