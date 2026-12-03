import React, { useEffect, useState } from 'react';
import { Lock, Plus, ShieldCheck, X as XIcon } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { ConnectPlatform, PersonalityId, SourceInfo } from '../../types';
import { PERSONALITIES } from '../../components/Site/content';
import { openCookieSettings } from '../../lib/consent';
import { Dialog } from '../Shell';
import { Btn, Card, Field, PageHeader, SectionTitle, SourceGlyph, Tag, Toggle, cx, inputCls } from '../ui';

/* ================================================================== */
/* Connections                                                         */
/* ================================================================== */

const PLATFORM_INFO: Record<ConnectPlatform, { name: string; does: string[]; how: string }> = {
  x: { name: 'X', does: ['Publish replies you approve', 'Post from your Create drafts', 'Read your account name'], how: 'Signs in on X — SocialSamurai never sees your password.' },
  reddit: { name: 'Reddit', does: ['Publish comments you approve', 'Post to subreddits you choose', 'Read your account name'], how: 'Signs in on Reddit — SocialSamurai never sees your password.' },
  bluesky: { name: 'Bluesky', does: ['Publish replies you approve', 'Uses an app password you can revoke any time', 'Read your account name'], how: 'Uses an app password from Bluesky’s settings, stored encrypted.' },
};

const since = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export const Connections: React.FC = () => {
  const { accounts, connectAccount, disconnectAccount, realConnections, connectionsInfo, accountsEnabled, user, setAuthScreen } = useApp();
  const [pending, setPending] = useState<ConnectPlatform | null>(null);
  const [bluesky, setBluesky] = useState(false);
  const [busy, setBusy] = useState<ConnectPlatform | null>(null);

  const connect = (p: ConnectPlatform) => {
    if (!accountsEnabled) return setPending(p);
    if (!user) return setAuthScreen('signin');
    if (p === 'bluesky') return setBluesky(true);
    setBusy(p);
    connectAccount(p);
  };

  return (
    <div>
      <PageHeader title="Connections" lead="Link the accounts you publish through, and see where SocialSamurai looks for conversations." />
      {accountsEnabled && !user && (
        <Card className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[14px] text-steel/75">Sign in to connect your real accounts. Connections are saved to your SocialSamurai account.</p>
          <Btn variant="primary" onClick={() => setAuthScreen('signin')}>
            Sign in
          </Btn>
        </Card>
      )}
      {realConnections && connectionsInfo && !connectionsInfo.ready && (
        <Card className="mb-5">
          <p className="text-[14px] font-medium text-paper">Connections aren’t available on this server yet</p>
          <p className="mt-1 text-[13.5px] leading-relaxed text-steel/70">{connectionsInfo.setup}</p>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {accounts.map((a) => {
          const info = PLATFORM_INFO[a.platform];
          const unavailable = realConnections && a.available === false;
          return (
            <Card key={a.platform} className="flex flex-col">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.07] text-paper">
                  <SourceGlyph source={a.platform} className={a.platform === 'reddit' ? 'h-6 w-6' : 'h-5 w-5'} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-semibold text-paper">{info.name}</p>
                  <p className="truncate text-[13px] text-steel/65">{a.connected ? `${a.handle}${a.since ? ` · since ${since(a.since)}` : ''}` : unavailable ? 'Not set up on this server' : 'Not connected'}</p>
                </div>
                {a.connected ? <Tag tone="violet">{a.simulated ? 'Connected · simulated' : 'Connected'}</Tag> : <Tag tone="muted">{unavailable ? 'Unavailable' : 'Not connected'}</Tag>}
              </div>
              <ul className="mt-5 flex-1 space-y-2 text-[13.5px] text-steel/75">
                {info.does.map((d) => (
                  <li key={d} className="flex gap-2">
                    <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-steel/50" />
                    {d}
                  </li>
                ))}
              </ul>
              {unavailable && a.setup ? (
                <p className="mt-5 rounded-xl bg-white/[0.04] p-3 text-[12.5px] leading-relaxed text-steel/65">
                  {a.setup}
                  {a.platform !== 'bluesky' && (
                    <>
                      {' '}
                      Callback URL:{' '}
                      <code className="break-all font-mono text-[11.5px] text-paper">
                        {window.location.origin}/api/connect/{a.platform}/callback
                      </code>
                    </>
                  )}
                </p>
              ) : (
                <p className="mt-5 text-[12.5px] text-steel/55">{info.how}</p>
              )}
              <div className="mt-4">
                {a.connected ? (
                  <Btn variant="secondary" onClick={() => disconnectAccount(a.platform)}>
                    Disconnect
                  </Btn>
                ) : (
                  <Btn variant="primary" disabled={unavailable || busy === a.platform} onClick={() => connect(a.platform)}>
                    {busy === a.platform ? 'Opening sign-in…' : `Connect ${info.name}`}
                  </Btn>
                )}
              </div>
            </Card>
          );
        })}
      </div>
      <Card className="mt-6 flex items-start gap-4">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-samurai" aria-hidden="true" />
        <p className="text-[14px] leading-relaxed text-steel/75">
          X and Reddit use their own sign-in pages, so SocialSamurai never sees your password. Account tokens are encrypted on the server and only ever used for posts you approve.
          Disconnecting deletes them and revokes the access.
        </p>
      </Card>

      <DiscoverySources />

      <BlueskyDialog open={bluesky} onClose={() => setBluesky(false)} />

      <Dialog open={!!pending} onClose={() => setPending(null)} title={`Connect ${pending ? PLATFORM_INFO[pending].name : ''}`}>
        <p className="text-[14.5px] leading-relaxed text-steel/75">
          This preview runs without accounts, so connections can only be simulated here — no account is linked and nothing is posted.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Btn variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Btn>
          <Btn
            variant="primary"
            onClick={() => {
              if (pending) connectAccount(pending);
              setPending(null);
            }}
          >
            Simulate connection
          </Btn>
        </div>
      </Dialog>
    </div>
  );
};

/** Connect Bluesky with an app password (checked by signing in). */
const BlueskyDialog: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { connectBluesky } = useApp();
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await connectBluesky(handle, password);
    setBusy(false);
    if (err) setError(err);
    else {
      setPassword('');
      onClose();
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Connect Bluesky">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-[14px] leading-relaxed text-steel/75">
          In Bluesky, open Settings → Privacy and security → App passwords and create one for SocialSamurai. Don’t use your main password — an app password can be revoked any time.
        </p>
        <Field label="Handle" htmlFor="bs-handle">
          <input id="bs-handle" className={inputCls} placeholder="you.bsky.social" autoComplete="username" value={handle} onChange={(e) => setHandle(e.target.value)} required />
        </Field>
        <Field label="App password" htmlFor="bs-pass">
          <input id="bs-pass" type="password" className={inputCls} placeholder="xxxx-xxxx-xxxx-xxxx" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {error && (
          <p role="alert" className="text-[13.5px] text-[#ff8a8a]">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn variant="primary" type="submit" disabled={busy}>
            {busy ? 'Checking…' : 'Connect'}
          </Btn>
        </div>
      </form>
    </Dialog>
  );
};

const COST: Record<SourceInfo['cost'], string> = { free: 'Free', 'free-key': 'Free key', paid: 'Paid API' };

/** Where conversations are collected from, read from the server (GET /api/sources). */
const DiscoverySources: React.FC = () => {
  const [list, setList] = useState<SourceInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch('/api/sources')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { sources: SourceInfo[] }) => live && setList(d.sources))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className="mt-10" aria-labelledby="sources-h">
      <SectionTitle>
        <span id="sources-h">Where SocialSamurai looks</span>
      </SectionTitle>
      <p className="-mt-2 mb-4 max-w-[70ch] text-[13.5px] leading-relaxed text-steel/65">
        Conversations are collected through each site’s official API or public endpoints — nothing signs in as you or scrapes behind a login. Sources are switched on with keys on the
        server, in <code className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[12px] text-paper">.env.local</code>.
      </p>
      {failed ? (
        <Card>
          <p className="text-[14px] text-steel/70">Couldn’t reach the server to check the sources.</p>
        </Card>
      ) : !list ? (
        <Card>
          <p className="text-[14px] text-steel/60">Checking sources…</p>
        </Card>
      ) : (
        <Card pad={false}>
          <ul className="divide-y divide-white/[0.06]">
            {list.map((s) => (
              <li key={s.source} className="flex gap-4 p-4 sm:p-5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-paper">
                  <SourceGlyph source={s.source} className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-paper">{s.name}</span>
                    <Tag tone="muted">{COST[s.cost]}</Tag>
                    {!s.publishes && <span className="text-[12px] text-steel/50">you post replies yourself</span>}
                  </p>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-steel/70">{s.ready && s.cost !== 'free' ? 'Searching your keywords.' : s.setup}</p>
                </div>
                <div className="shrink-0">{s.ready ? <Tag tone="violet">On</Tag> : <Tag tone="muted">Off</Tag>}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
};

/* ================================================================== */
/* Automations                                                         */
/* ================================================================== */

export const Automations: React.FC = () => {
  const { rules, toggleRule } = useApp();
  return (
    <div>
      <PageHeader title="Automations" lead="Let SocialSamurai do the repetitive work on a schedule. Rules run on sample data in the preview." />
      <Card pad={false}>
        <ul className="divide-y divide-white/[0.06]">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-4 p-5 sm:p-6">
              <div className="flex-1">
                <p className="text-[15px] font-medium text-paper">{r.title}</p>
                <p className="mt-1 text-[13.5px] leading-relaxed text-steel/70">{r.description}</p>
              </div>
              <Toggle checked={r.enabled} onChange={() => toggleRule(r.id)} label={r.title} />
            </li>
          ))}
          <li className="flex items-center gap-4 bg-black/30 p-5 sm:p-6">
            <div className="flex-1">
              <p className="flex items-center gap-2 text-[15px] font-medium text-paper">
                <Lock className="h-4 w-4 text-samurai" aria-hidden="true" /> Publishing requires your approval
              </p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-steel/70">Automations can find conversations and prepare drafts. They can never publish on their own.</p>
            </div>
            <Toggle checked onChange={() => undefined} label="Publishing requires approval (always on)" disabled />
          </li>
        </ul>
      </Card>
    </div>
  );
};

/* ================================================================== */
/* Settings                                                            */
/* ================================================================== */

export const Settings: React.FC = () => {
  const { profile, updateProfile, keywords, addKeyword, removeKeyword, toast, setPricingOpen, user, accountsEnabled, signOut, setAuthScreen } = useApp();
  const [form, setForm] = useState(profile);
  const [kw, setKw] = useState('');
  const dirty = JSON.stringify(form) !== JSON.stringify(profile);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div>
      <PageHeader title="Settings" lead="Your brand context shapes every opportunity score and every draft." />
      {accountsEnabled && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-charcoal px-5 py-4 ring-1 ring-white/[0.06]">
          {user ? (
            <>
              <p className="text-[14px] text-steel/80">
                Signed in as <span className="text-paper">{user.email}</span> · changes save automatically
              </p>
              <Btn variant="secondary" onClick={() => void signOut()}>
                Sign out
              </Btn>
            </>
          ) : (
            <>
              <p className="text-[14px] text-steel/80">You’re in the demo. Nothing here is saved.</p>
              <Btn variant="primary" onClick={() => setAuthScreen('signup')}>
                Create an account
              </Btn>
            </>
          )}
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <Card>
          <SectionTitle>Brand profile</SectionTitle>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              updateProfile(form);
              toast('Brand profile saved');
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Your name" htmlFor="s-name">
                <input id="s-name" value={form.name} onChange={set('name')} className={inputCls} />
              </Field>
              <Field label="Brand" htmlFor="s-brand">
                <input id="s-brand" value={form.brand} onChange={set('brand')} className={inputCls} />
              </Field>
            </div>
            <Field label="What you offer" htmlFor="s-product">
              <textarea id="s-product" rows={2} value={form.product} onChange={set('product')} className={cx(inputCls, 'resize-y')} />
            </Field>
            <Field label="Audience" htmlFor="s-aud">
              <input id="s-aud" value={form.audience} onChange={set('audience')} className={inputCls} />
            </Field>
            <Field label="Brand voice" htmlFor="s-voice" hint="A few words, e.g. helpful, direct, no hype.">
              <input id="s-voice" value={form.voice} onChange={set('voice')} className={inputCls} />
            </Field>
            <div className="flex gap-2 pt-1">
              <Btn type="submit" variant="primary" disabled={!dirty}>
                Save changes
              </Btn>
              {dirty && (
                <Btn variant="ghost" onClick={() => setForm(profile)}>
                  Reset
                </Btn>
              )}
            </div>
          </form>
        </Card>

        <div className="space-y-6">
          <Card>
            <SectionTitle>Keywords</SectionTitle>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                addKeyword(kw);
                setKw('');
              }}
            >
              <label htmlFor="s-kw" className="sr-only">
                Add keyword
              </label>
              <input id="s-kw" value={kw} onChange={(e) => setKw(e.target.value)} placeholder="Add a phrase" className={inputCls} />
              <Btn type="submit" variant="secondary" disabled={!kw.trim()} aria-label="Add keyword">
                <Plus className="h-4 w-4" />
              </Btn>
            </form>
            <ul className="mt-4 flex flex-wrap gap-2">
              {keywords.map((k) => (
                <li key={k} className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] py-1.5 pl-3 pr-1.5 text-[13px] text-paper">
                  {k}
                  <button type="button" aria-label={`Remove ${k}`} onClick={() => removeKeyword(k)} className="flex h-5 w-5 items-center justify-center rounded-full text-steel/60 hover:bg-white/10 hover:text-paper">
                    <XIcon className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <SectionTitle>Samurai personality</SectionTitle>
            <div role="radiogroup" aria-label="Samurai personality" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PERSONALITIES.map((p) => {
                const on = profile.personality === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      updateProfile({ personality: p.key as PersonalityId });
                      setForm((f) => ({ ...f, personality: p.key as PersonalityId }));
                    }}
                    className={cx('flex items-center gap-2.5 rounded-xl p-2.5 text-left ring-1 transition-colors', on ? 'bg-samurai/10 ring-samurai/50' : 'ring-white/10 hover:ring-white/25')}
                  >
                    <img src={p.image} alt="" className="h-9 w-9 rounded-lg object-cover" />
                    <span>
                      <span className="block text-[13.5px] font-medium text-paper">{p.name}</span>
                      <span className="block text-[11.5px] text-steel/60">{p.stance}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card>
            <SectionTitle>Plan</SectionTitle>
            <p className="text-[14px] leading-relaxed text-steel/75">You’re using the free interactive preview. Paid plans aren’t available yet.</p>
            <Btn variant="secondary" className="mt-4" onClick={() => setPricingOpen(true)}>
              See proposed pricing
            </Btn>
          </Card>

          <Card>
            <SectionTitle>Privacy</SectionTitle>
            <p className="text-[14px] leading-relaxed text-steel/75">SocialSamurai stores only what it needs in your browser, plus optional preferences. No ads or tracking.</p>
            <Btn variant="secondary" className="mt-4" onClick={openCookieSettings}>
              Cookie settings
            </Btn>
          </Card>
        </div>
      </div>
    </div>
  );
};
