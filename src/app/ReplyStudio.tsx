import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, Check, Copy, ExternalLink, Loader2, RefreshCw, Send } from 'lucide-react';
import { POST_DELAY_MS, useApp, type PostJob } from '../context/AppContext';
import type { Opportunity, Publication, ReplyTone } from '../types';
import { PERSONALITIES } from '../components/Site/content';
import { measure } from '../lib/textLength';
import { PLATFORM_NAME, publishPlan, type PublishPlan } from '../lib/publishing';
import { Dialog } from './Shell';
import { Btn, PlatformBadge, Tag, cx, inputCls } from './ui';
import { timeAgo } from '../lib/time';

const TONES: ReplyTone[] = ['Helpful', 'Professional', 'Technical', 'Casual', 'Concise', 'Bold'];

/** Prepared variations so regenerate visibly does something in the preview. */
const restyle = (base: string, tone: ReplyTone, n: number): string => {
  if (!base.trim()) return '';
  const first = base.split(/(?<=[.!?])\s+/)[0];
  const variants: Record<ReplyTone, string[]> = {
    Helpful: [base, `Had the same issue. ${base}`],
    Professional: [`A practical approach: ${base.charAt(0).toLowerCase()}${base.slice(1)}`, `In our experience, ${base.charAt(0).toLowerCase()}${base.slice(1)}`],
    Technical: [`Concretely: ${base}`, `${base} Happy to share the exact query setup.`],
    Casual: [`Honestly? ${first}`, `${first} Worked for us, anyway.`],
    Concise: [first, first.replace(/,.*$/, '.')],
    Bold: [`${first} Most people skip this.`, `Unpopular opinion: ${first.charAt(0).toLowerCase()}${first.slice(1)}`],
  };
  const list = variants[tone];
  return list[n % list.length];
};

/** The send button's words and the line under it, for how this reply will go out. */
function sendCopy(o: Opportunity, plan: PublishPlan): { label: string; icon: React.ReactNode; note: string } {
  const name = PLATFORM_NAME[o.platform];
  if (plan.kind === 'direct') {
    return {
      label: 'Approve & post',
      icon: <Send className="h-4 w-4" aria-hidden="true" />,
      note: plan.account.simulated
        ? `Posts as ${plan.account.handle} — a simulated connection, so nothing actually leaves the preview.`
        : `Posts on ${name} as ${plan.account.handle}. You get ${POST_DELAY_MS / 1000} seconds to undo.`,
    };
  }
  if (plan.kind === 'x-handoff') {
    return {
      label: 'Approve & open in X',
      icon: <ExternalLink className="h-4 w-4" aria-hidden="true" />,
      note:
        plan.reason === 'no-mention'
          ? 'X only accepts replies from apps when the author mentioned you, so X opens with your reply already written — you press Reply.'
          : plan.reason === 'reconnect'
            ? 'X needs reconnecting. Meanwhile, X opens with your reply already written — you press Reply.'
            : 'X opens with your reply already written — you press Reply. Connect X to post directly when someone mentions you.',
    };
  }
  const icon = <Copy className="h-4 w-4" aria-hidden="true" />;
  if (o.platform === 'stackexchange') {
    return { label: 'Approve & copy', icon, note: 'Copies the reply and opens the question. Post it as an answer only if it fully answers it — and say you build the product, as Stack Exchange requires.' };
  }
  if (plan.reason === 'no-api') return { label: 'Approve & copy', icon, note: `${name} has no posting API: the reply is copied and the thread opens — paste it there.` };
  if (plan.reason === 'reconnect') return { label: 'Approve & copy', icon, note: `${name} needs reconnecting — until then the reply is copied and the thread opens.` };
  return { label: 'Approve & copy', icon, note: `The reply is copied and the thread opens. Connect ${name} to post from here instead.` };
}

/** The undo window: a draining bar and an Undo button. */
const Countdown: React.FC<{ until: number; label: string; onUndo: () => void }> = ({ until, label, onUndo }) => {
  const [left, setLeft] = useState(() => Math.max(0, until - Date.now()));
  useEffect(() => {
    const t = window.setInterval(() => setLeft(Math.max(0, until - Date.now())), 150);
    return () => window.clearInterval(t);
  }, [until]);
  const start = useMemo(() => Math.max(0, until - Date.now()), [until]);
  return (
    <div className="rounded-2xl bg-samurai/10 p-4 ring-1 ring-samurai/35" role="status">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[14px] text-paper">
          {label} in <span className="tabular-nums">{Math.ceil(left / 1000)}</span>s…
        </p>
        <Btn size="sm" variant="primary" onClick={onUndo}>
          Undo
        </Btn>
      </div>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
        <motion.div className="h-full origin-left rounded-full bg-samurai" initial={{ scaleX: start / POST_DELAY_MS }} animate={{ scaleX: 0 }} transition={{ duration: start / 1000, ease: 'linear' }} />
      </div>
    </div>
  );
};

/** What went wrong, and the one next step that fixes it. */
const PostError: React.FC<{ o: Opportunity; job: PostJob; retry: (force?: boolean) => void; handOff: () => void; dismiss: () => void; reconnect: () => void }> = ({ o, job, retry, handOff, dismiss, reconnect }) => {
  const name = PLATFORM_NAME[o.platform];
  return (
    <div role="alert" className="rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/12">
      <p className="flex gap-2 text-[13.5px] leading-relaxed text-paper">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#ffb86b]" aria-hidden="true" />
        <span>{job.error}</span>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {job.code === 'x_reply_restricted' && (
          <Btn size="sm" variant="primary" onClick={handOff}>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Open in X with your reply
          </Btn>
        )}
        {job.code === 'reconnect' && (
          <Btn size="sm" variant="primary" onClick={reconnect}>
            Reconnect {name}
          </Btn>
        )}
        {job.code === 'already_replied' && (
          <>
            {job.url && (
              <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold text-paper ring-1 ring-inset ring-white/15 hover:bg-white/[0.05]">
                See your earlier reply <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
            <Btn size="sm" variant="primary" onClick={() => retry(true)}>
              Post another anyway
            </Btn>
          </>
        )}
        {job.code === 'uncertain' && o.url && (
          <a href={o.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold text-paper ring-1 ring-inset ring-white/15 hover:bg-white/[0.05]">
            Check the thread <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        )}
        {!['x_reply_restricted', 'reconnect', 'already_replied', 'closed', 'gone', 'too_long'].includes(job.code ?? '') && (
          <Btn size="sm" variant={job.code === 'uncertain' ? 'secondary' : 'primary'} onClick={() => retry()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
          </Btn>
        )}
        {['closed', 'gone', 'platform_refused'].includes(job.code ?? '') && (
          <Btn size="sm" variant="secondary" onClick={handOff}>
            <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy it instead
          </Btn>
        )}
        <Btn size="sm" variant="ghost" onClick={dismiss}>
          Dismiss
        </Btn>
      </div>
    </div>
  );
};

/** The reply that went out for this conversation. */
const Sent: React.FC<{ p: Publication; onRemove: () => Promise<void> | void }> = ({ p, onRemove }) => {
  const name = PLATFORM_NAME[p.platform];
  const [removing, setRemoving] = useState(false);
  return (
    <div className="rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/12">
      <div className="flex flex-wrap items-center gap-2">
        <Tag tone="ok">
          <Check className="h-3 w-3" aria-hidden="true" /> {p.status === 'posted' ? 'Posted' : p.status === 'removed' ? 'Removed' : 'Handed off'}
        </Tag>
        <span className="text-[13px] text-steel/70">
          {p.status === 'posted' ? `on ${name}${p.via ? ` as ${p.via}` : ''}` : p.status === 'removed' ? `from ${name}` : `to ${name} — you post it there`} · {timeAgo(p.at)}
          {p.simulated && ' · simulated'}
        </span>
      </div>
      {(p.url || p.status === 'posted') && (
        <div className="mt-3 flex flex-wrap gap-2">
          {p.url && p.status === 'posted' && (
            <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-semibold text-black hover:shadow-[0_0_0_3px_rgb(118_40_255/0.35)]">
              View on {name} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
          {p.status === 'posted' && (
            <Btn
              size="sm"
              variant="ghost"
              disabled={removing}
              onClick={async () => {
                setRemoving(true);
                await onRemove();
                setRemoving(false);
              }}
            >
              {removing ? 'Removing…' : `Remove from ${name}`}
            </Btn>
          )}
        </div>
      )}
    </div>
  );
};

export const ReplyStudio: React.FC = () => {
  const {
    studioFor,
    closeStudio,
    opportunities,
    drafts,
    saveDraft,
    discardDraft,
    profile,
    draftJobs,
    requestDrafts,
    draftsLeft,
    accounts,
    publications,
    postJobs,
    publishReply,
    handOffReply,
    cancelPost,
    clearPostError,
    removePublication,
    setCurrentView,
  } = useApp();
  const o = opportunities.find((x) => x.id === studioFor);
  const existing = drafts.find((d) => d.opportunityId === studioFor);
  const firstTone = useMemo<ReplyTone>(() => ((o && (Object.keys(o.drafts)[0] as ReplyTone | undefined)) ?? 'Helpful'), [o]);
  const [tone, setTone] = useState<ReplyTone>('Helpful');
  const [text, setText] = useState('');
  const [round, setRound] = useState(0);
  const personality = PERSONALITIES.find((p) => p.key === profile.personality);
  const job = studioFor ? draftJobs[studioFor] : undefined;
  const drafting = job?.status === 'loading';
  /** Sample conversations ship with prepared drafts; everything else is drafted by the AI. */
  const isSample = !!o && Object.keys(o.drafts).length > 0 && !o.draftAdvice;

  useEffect(() => {
    if (!o) return;
    const t = existing?.tone ?? firstTone;
    setTone(t);
    setText(existing?.text ?? o.drafts[t] ?? restyle(o.drafts[firstTone] ?? '', t, 0));
    setRound(0);
    // Live results arrive without drafts: ask for them as soon as the studio opens.
    if (!existing && Object.keys(o.drafts).length === 0) void requestDrafts(o.id);
  }, [studioFor]); // eslint-disable-line react-hooks/exhaustive-deps

  // When AI drafts land, fill the box, unless you've already started writing.
  const aiDrafts = o?.draftAdvice ? o.drafts : undefined;
  useEffect(() => {
    if (aiDrafts?.[tone]) setText((cur) => (cur.trim() ? cur : (aiDrafts[tone] ?? '')));
  }, [aiDrafts]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!o) return null;

  const base = o.drafts[firstTone] ?? '';
  const pickTone = (t: ReplyTone) => {
    setTone(t);
    setRound(0);
    setText(o.drafts[t] ?? restyle(base, t, 0));
  };
  const regenerate = async () => {
    if (isSample) {
      const n = round + 1;
      setRound(n);
      setText(restyle(o.drafts[tone] ?? base, tone, n));
      return;
    }
    const fresh = await requestDrafts(o.id);
    if (fresh) setText(fresh[tone]);
  };

  const m = measure(o.platform, text);
  const counted = o.platform === 'x' || o.platform === 'bluesky';
  const plan = publishPlan(o, accounts);
  const send = sendCopy(o, plan);
  const postJob = postJobs[o.id];
  const busy = postJob?.status === 'countdown' || postJob?.status === 'posting';
  /** Newest first: the latest reply that went out (or was taken down) for this conversation */
  const latest = publications.find((p) => p.opportunityId === o.id && p.status !== 'failed' && p.status !== 'pending');
  const alreadyPosted = latest?.status === 'posted';
  const approved = existing?.status === 'approved' && existing.text === text;
  const go = (force = false) => publishReply(o.id, tone, text, { force: force || alreadyPosted });
  const toConnections = () => {
    closeStudio();
    setCurrentView('connections');
  };

  return (
    <Dialog open={!!studioFor} onClose={closeStudio} title="Reply Studio" wide>
      <div className="grid gap-6 md:grid-cols-[0.9fr_1.1fr]">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-steel/70">
            <PlatformBadge platform={o.platform} withLabel />
            <span>
              {o.author}
              {o.community ? ` · ${o.community}` : ''}
            </span>
          </div>
          <p className="mt-3 max-h-72 overflow-y-auto whitespace-pre-line text-[15px] leading-relaxed text-paper">{o.text}</p>
          {o.url && (
            <a href={o.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-[13px] text-steel/75 underline decoration-white/20 underline-offset-4 hover:text-paper">
              Read the full thread
            </a>
          )}
          <div className="mt-5 rounded-2xl bg-black/40 p-4">
            <p className="text-[13px] font-medium text-paper">Context used</p>
            <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-steel/70">
              <li>Intent: {o.intent.toLowerCase()}</li>
              <li>Brand voice: {profile.voice}</li>
              <li>Personality: {personality?.name ?? '—'}</li>
            </ul>
          </div>
          {o.draftAdvice && (
            <div className="mt-3 rounded-2xl p-4 ring-1 ring-samurai/30">
              <p className="text-[13px] font-medium text-paper">Should you mention {profile.brand}?</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-steel/75">{o.draftAdvice}</p>
            </div>
          )}
        </div>

        <div>
          <p className="mb-2 text-[13px] font-medium text-steel/85">Tone</p>
          <div role="radiogroup" aria-label="Tone" className="flex flex-wrap gap-1.5">
            {TONES.map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={tone === t}
                disabled={busy}
                onClick={() => pickTone(t)}
                className={cx(
                  'rounded-full px-3 py-1.5 text-[13px] ring-1 ring-inset transition-colors disabled:opacity-50',
                  tone === t ? 'bg-samurai/20 text-paper ring-samurai/60' : 'text-steel/70 ring-white/12 hover:text-paper hover:ring-white/30'
                )}
              >
                {t}
              </button>
            ))}
          </div>

          <label htmlFor="studio-text" className="mt-5 mb-2 block text-[13px] font-medium text-steel/85">
            Your reply
          </label>
          <textarea
            id="studio-text"
            rows={7}
            value={text}
            readOnly={busy}
            onChange={(e) => setText(e.target.value)}
            placeholder={drafting ? 'Drafting in your voice…' : 'Write your reply.'}
            aria-busy={drafting}
            aria-describedby="studio-count"
            className={cx(inputCls, 'resize-y leading-relaxed', drafting && !text && 'animate-pulse', busy && 'opacity-70')}
          />
          {job?.status === 'error' && (
            <p className="mt-2 text-[12.5px] leading-relaxed text-paper" role="alert">
              {job.error}{' '}
              {!job.notConfigured && (
                <button type="button" onClick={() => void regenerate()} className="underline underline-offset-4">
                  Try again
                </button>
              )}
            </p>
          )}
          <div className="mt-2 flex items-center justify-between text-[12.5px]">
            {job?.notConfigured ? (
              <span className="text-steel/55">AI drafts are off — write your own</span>
            ) : (
              <span className="inline-flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void regenerate()}
                  disabled={drafting || draftsLeft === 0 || busy}
                  className="inline-flex items-center gap-1.5 text-steel/75 hover:text-paper disabled:opacity-60"
                >
                  <RefreshCw className={cx('h-3.5 w-3.5', drafting && 'animate-spin')} aria-hidden="true" /> {drafting ? 'Drafting…' : 'Regenerate'}
                </button>
                {draftsLeft !== null && (
                  <span className="text-steel/55 tabular-nums">
                    {draftsLeft === 1 ? '1 AI draft left today' : `${draftsLeft} AI drafts left today`}
                  </span>
                )}
              </span>
            )}
            <span id="studio-count" className={cx('tabular-nums', !m.fits ? 'font-semibold text-[#ffb86b]' : counted && m.length > m.max * 0.9 ? 'text-paper' : 'text-steel/55')}>
              {counted ? `${m.length} / ${m.max}` : m.length.toLocaleString()}
              <span className="sr-only">{counted ? ` ${o.platform === 'x' ? 'characters, counted the way X counts them' : 'characters'}` : ' characters'}</span>
            </span>
          </div>
          {!m.fits && (
            <p className="mt-1 text-[12.5px] text-paper">
              Too long for {PLATFORM_NAME[o.platform]} by {m.length - m.max} — shorten it or choose Concise.
              {o.platform === 'x' && ' (X counts every link as 23, and emoji and CJK characters as 2.)'}
            </p>
          )}

          <div className="mt-6 space-y-3">
            {latest && <Sent p={latest} onRemove={() => removePublication(latest.id)} />}
            {postJob?.status === 'countdown' && postJob.until && (
              <Countdown until={postJob.until} label={plan.kind === 'direct' ? `Posting as ${plan.account.handle}` : 'Posting'} onUndo={() => cancelPost(o.id)} />
            )}
            {postJob?.status === 'posting' && (
              <p className="flex items-center gap-2 rounded-2xl bg-white/[0.04] p-4 text-[14px] text-paper ring-1 ring-white/12" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Posting to {PLATFORM_NAME[o.platform]}…
              </p>
            )}
            {postJob?.status === 'error' && (
              <PostError o={o} job={postJob} retry={(force) => go(force)} handOff={() => handOffReply(o.id, text)} dismiss={() => clearPostError(o.id)} reconnect={toConnections} />
            )}
          </div>

          {!busy && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Btn variant="primary" disabled={!text.trim() || !m.fits} onClick={() => go()}>
                {send.icon} {alreadyPosted && plan.kind === 'direct' ? 'Post another reply' : send.label}
              </Btn>
              <Btn variant="secondary" disabled={!text.trim()} onClick={() => saveDraft(o.id, tone, text)}>
                Save draft
              </Btn>
              {existing && !alreadyPosted && (
                <Btn
                  variant="ghost"
                  onClick={() => {
                    discardDraft(o.id);
                    closeStudio();
                  }}
                >
                  Discard
                </Btn>
              )}
            </div>
          )}
          <p className="mt-3 text-[12.5px] leading-relaxed text-steel/60">
            {send.note}{' '}
            {plan.kind !== 'direct' && (plan.reason === 'not-connected' || plan.reason === 'reconnect') && o.platform !== 'hn' && o.platform !== 'stackexchange' && (
              <button type="button" onClick={toConnections} className="text-paper underline decoration-white/30 underline-offset-4 hover:decoration-white">
                {plan.reason === 'reconnect' ? `Reconnect ${PLATFORM_NAME[o.platform]}` : `Connect ${PLATFORM_NAME[o.platform]}`}
              </button>
            )}
          </p>
          {approved && !latest && !busy && (
            <div className="mt-3">
              <Tag tone="plain">
                <Check className="h-3 w-3" aria-hidden="true" /> Approved — not sent yet
              </Tag>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
};
