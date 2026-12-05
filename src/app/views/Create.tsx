import React, { useState } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PLATFORM_NAME } from '../../lib/publishing';
import { measure } from '../../lib/textLength';
import type { ConnectPlatform } from '../../types';
import { Btn, Card, Field, PageHeader, PlatformBadge, cx, inputCls } from '../ui';

const PLATFORMS: ConnectPlatform[] = ['x', 'reddit', 'bluesky'];

const ideasFor = (platform: ConnectPlatform, idea: string, brand: string) => {
  const i = idea.trim().replace(/[.?!]+$/, '');
  if (platform !== 'reddit')
    return [
      `${i.charAt(0).toUpperCase()}${i.slice(1)}. Here’s what we learned building ${brand}:`,
      `Unpopular opinion: ${i.charAt(0).toLowerCase()}${i.slice(1)}. Most teams find out too late.`,
      `How are you handling this? ${i.charAt(0).toUpperCase()}${i.slice(1)}. Curious what’s working for you.`,
    ];
  return [
    `We’ve been building ${brand} and kept running into this. A few things that actually helped:\n\n1. \n2. \n3. \n\nWhat’s worked for you?`,
    `Context: we’re a small team building ${brand}. Would love to hear how others approach it.`,
  ];
};

const titleFor = (idea: string) => {
  const i = idea.trim().replace(/[.?!]+$/, '');
  return i ? `${i.charAt(0).toUpperCase()}${i.slice(1)}: what we learned` : '';
};

const pad = (n: number) => String(n).padStart(2, '0');
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const defaultWhen = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return local(d);
};

export const Create: React.FC = () => {
  const { profile, schedulePost, setCurrentView, accounts, realConnections, scheduleInfo, user, setAuthScreen } = useApp();
  const [platform, setPlatform] = useState<ConnectPlatform>('x');
  const [idea, setIdea] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [community, setCommunity] = useState('');
  const [when, setWhen] = useState(defaultWhen());

  const name = PLATFORM_NAME[platform];
  const m = measure(platform, text.trim());
  const account = accounts.find((a) => a.platform === platform);
  const handle = account?.handle;
  const sub = community.trim().replace(/^\/?r\//i, '');
  const subOk = !sub || /^[A-Za-z0-9_]{2,24}$/.test(sub);
  const at = when ? new Date(when) : null;
  const past = !!at && at.getTime() < Date.now() - 60_000;

  // What stops it going out, in the order you'd fix it
  const blocker = !text.trim()
    ? null
    : !m.fits
      ? `Over ${name}’s limit: ${m.length} of ${m.max}. Trim it first.`
      : platform === 'reddit' && !title.trim()
        ? 'Reddit posts need a title.'
        : platform === 'reddit' && title.length > 300
          ? 'Reddit titles can be 300 characters at most.'
          : platform === 'reddit' && !subOk
            ? 'That subreddit name isn’t valid.'
            : realConnections && !account?.connected
              ? `Connect ${name} to post there.`
              : null;
  const ready = !!text.trim() && !blocker;

  const generate = () => {
    const o = ideasFor(platform, idea, profile.brand || 'our product');
    setOptions(o);
    setText(o[0]);
    if (platform === 'reddit' && !title.trim()) setTitle(titleFor(idea));
  };

  const submit = (status: 'scheduled' | 'draft', now = false) => {
    schedulePost({
      platform,
      content: text.trim(),
      title: platform === 'reddit' ? title.trim() || undefined : undefined,
      community: platform === 'reddit' ? sub || undefined : undefined,
      when: now ? new Date().toISOString() : new Date(when).toISOString(),
      status,
    });
    setText('');
    setTitle('');
    setIdea('');
    setOptions([]);
  };

  const how = !user
    ? 'Preview: posting is simulated. Sign in and connect an account to post for real.'
    : scheduleInfo?.setup
      ? scheduleInfo.setup
      : scheduleInfo?.autonomous
        ? `Goes out from your ${name} account at this time, even with SocialSamurai closed.`
        : `Goes out from your ${name} account at this time, while SocialSamurai is open in a browser tab.`;

  return (
    <div>
      <PageHeader title="Create post" lead="Turn an idea into a post for X, Reddit or Bluesky, in your brand voice. It goes out from your connected account at the time you pick." />
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <Card className="space-y-5">
          <div>
            <p className="mb-2 text-[13px] font-medium text-steel/85">Platform</p>
            <div role="radiogroup" aria-label="Platform" className="inline-flex rounded-full p-1 ring-1 ring-white/12">
              {PLATFORMS.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={platform === p}
                  onClick={() => {
                    setPlatform(p);
                    setOptions([]);
                  }}
                  className={cx('flex h-8 items-center gap-2 rounded-full px-4 text-[13px]', platform === p ? 'bg-white text-black' : 'text-steel/75 hover:text-paper')}
                >
                  {PLATFORM_NAME[p]}
                </button>
              ))}
            </div>
          </div>
          <Field label="What do you want to say?" htmlFor="idea" hint={`Written in your voice: ${profile.voice.toLowerCase()}.`}>
            <textarea
              id="idea"
              rows={3}
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              placeholder="e.g. Replying beats broadcasting for early-stage founders"
              className={cx(inputCls, 'resize-y')}
            />
          </Field>
          <Btn variant="accent" disabled={idea.trim().length < 6} onClick={generate}>
            <Sparkles className="h-4 w-4" aria-hidden="true" /> Draft it for me
          </Btn>
          {options.length > 0 && (
            <div>
              <p className="mb-2 text-[13px] font-medium text-steel/85">Options</p>
              <ul className="space-y-2">
                {options.map((o, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => setText(o)}
                      className={cx(
                        'w-full whitespace-pre-line rounded-xl p-3 text-left text-[13.5px] leading-relaxed ring-1 transition-colors line-clamp-3',
                        text === o ? 'bg-samurai/10 text-paper ring-samurai/50' : 'text-steel/80 ring-white/10 hover:ring-white/25'
                      )}
                    >
                      {o}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <PlatformBadge platform={platform} withLabel />
              {handle && account?.connected && <span className="text-[12.5px] text-steel/60">as {handle}</span>}
            </span>
            <span className={cx('text-[12.5px] tabular-nums', m.fits ? 'text-steel/55' : 'text-paper')} aria-live="polite">
              {m.length.toLocaleString()} / {m.max.toLocaleString()}
            </span>
          </div>
          {platform === 'reddit' && (
            <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
              <Field label="Title" htmlFor="post-title">
                <input id="post-title" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder="What the post is about" className={inputCls} />
              </Field>
              <Field label="Subreddit" htmlFor="post-sub" hint={sub ? undefined : 'Empty: your own profile.'}>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[14.5px] text-steel/50">r/</span>
                  <input id="post-sub" value={community} onChange={(e) => setCommunity(e.target.value)} placeholder={handle ? handle.replace(/^u\//, 'u_') : 'your profile'} className={cx(inputCls, 'pl-8')} />
                </div>
              </Field>
            </div>
          )}
          <Field label="Post" htmlFor="post-text">
            <textarea id="post-text" rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write here, or draft it from an idea." className={cx(inputCls, 'resize-y leading-relaxed')} />
          </Field>
          {blocker && (
            <p className="text-[13px] text-paper" role="status">
              {blocker}{' '}
              {realConnections && !account?.connected && (
                <button type="button" className="underline underline-offset-2 hover:text-white" onClick={() => setCurrentView('connections')}>
                  Connections
                </button>
              )}
            </p>
          )}
          {account?.connected && account.health === 'reconnect' && (
            <p className="text-[13px] text-paper" role="status">
              {name} needs reconnecting before this can go out.{' '}
              <button type="button" className="underline underline-offset-2 hover:text-white" onClick={() => setCurrentView('connections')}>
                Connections
              </button>
            </p>
          )}
          <Field label="Publish time" htmlFor="when" hint={how}>
            <input id="when" type="datetime-local" min={local(new Date())} value={when} onChange={(e) => setWhen(e.target.value)} className={cx(inputCls, '[color-scheme:dark]')} />
          </Field>
          {past && <p className="text-[13px] text-paper">That time has passed. Pick a time in the future, or post it now.</p>}
          <div className="flex flex-wrap gap-2">
            <Btn variant="primary" disabled={!ready || !when || past} onClick={() => submit('scheduled')}>
              Schedule
            </Btn>
            <Btn variant="secondary" disabled={!ready} onClick={() => submit('scheduled', true)}>
              <Send className="h-4 w-4" aria-hidden="true" /> Post now
            </Btn>
            <Btn variant="ghost" disabled={!text.trim()} onClick={() => submit('draft')}>
              Save as draft
            </Btn>
            <Btn variant="ghost" onClick={() => setCurrentView('calendar')}>
              View calendar
            </Btn>
          </div>
          {!user && (
            <p className="text-[12.5px] text-steel/60">
              <button type="button" className="underline underline-offset-2 hover:text-paper" onClick={() => setAuthScreen('signin')}>
                Sign in
              </button>{' '}
              to post for real.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
};
