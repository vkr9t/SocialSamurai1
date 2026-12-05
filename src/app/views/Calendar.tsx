import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Clock, ExternalLink, Loader2, Plus, Send, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { PLATFORM_NAME } from '../../lib/publishing';
import type { ScheduledPost } from '../../types';
import { Dialog } from '../Shell';
import { Btn, Card, PageHeader, PlatformBadge, Tag, cx, inputCls } from '../ui';
import { fmtWhen } from './Overview';

const startOfDay = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};
const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** Where a post sits on the calendar: when it went out, or when it's due */
const dayOf = (p: ScheduledPost) => startOfDay(new Date(p.status === 'posted' && p.postedAt ? p.postedAt : p.when)).getTime();

const STATUS: Record<ScheduledPost['status'], { label: string; tone: 'violet' | 'plain' | 'muted' | 'ok' | 'warn'; Icon: React.FC<{ className?: string }> }> = {
  draft: { label: 'Draft', tone: 'muted', Icon: Clock },
  scheduled: { label: 'Scheduled', tone: 'plain', Icon: Clock },
  posting: { label: 'Posting…', tone: 'violet', Icon: Loader2 },
  posted: { label: 'Posted', tone: 'ok', Icon: CheckCircle2 },
  failed: { label: 'Not posted', tone: 'warn', Icon: AlertTriangle },
};

const StatusTag: React.FC<{ post: ScheduledPost }> = ({ post }) => {
  const s = STATUS[post.status];
  return (
    <Tag tone={s.tone}>
      <s.Icon className={cx('h-3.5 w-3.5', post.status === 'posting' && 'animate-spin')} aria-hidden="true" />
      {s.label}
      {post.simulated && ' (simulated)'}
    </Tag>
  );
};

export const Calendar: React.FC = () => {
  const { scheduled, removePost, postNow, reschedulePost, setCurrentView, scheduleInfo, user } = useApp();
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const open = scheduled.find((p) => p.id === openId) ?? null;
  const show = (p: ScheduledPost) => {
    setOpenId(p.id);
    const due = new Date(p.when);
    setMoveTo(localInput(due.getTime() > Date.now() ? due : new Date(Date.now() + 3600_000)));
  };

  const start = startOfDay(new Date());
  start.setDate(start.getDate() + offset * 7);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
  const today = startOfDay(new Date()).getTime();
  const drafts = scheduled.filter((s) => s.status === 'draft');
  const failed = scheduled.filter((s) => s.status === 'failed');
  const label = `${days[0].toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;

  const lead = !user
    ? 'Your posts for X, Reddit and Bluesky. In the preview, posting is simulated.'
    : scheduleInfo?.autonomous
      ? 'Your posts for X, Reddit and Bluesky. Each goes out from your connected account at its time, even with SocialSamurai closed.'
      : 'Your posts for X, Reddit and Bluesky. Each goes out from your connected account at its time, while SocialSamurai is open in a browser tab.';
  const movable = open && (open.status === 'scheduled' || open.status === 'failed' || open.status === 'draft');
  const moveAt = moveTo ? new Date(moveTo) : null;
  const moveOk = !!moveAt && moveAt.getTime() > Date.now();

  return (
    <div>
      <PageHeader
        title="Calendar"
        lead={lead}
        actions={
          <Btn variant="primary" onClick={() => setCurrentView('create')}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New post
          </Btn>
        }
      />
      {scheduleInfo?.setup && (
        <p className="mb-4 rounded-xl bg-white/[0.04] p-3.5 text-[13.5px] leading-relaxed text-steel/80 ring-1 ring-white/10" role="status">
          {scheduleInfo.setup}
        </p>
      )}

      {failed.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-paper">
            <AlertTriangle className="h-4 w-4 text-[#f5c26b]" aria-hidden="true" /> Didn’t go out
          </h2>
          <ul className="divide-y divide-white/[0.06]">
            {failed.map((p) => (
              <li key={p.id} className="flex flex-wrap items-start gap-3 py-3">
                <PlatformBadge platform={p.platform} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] leading-relaxed text-paper/90 line-clamp-2">{p.title ? `${p.title} — ${p.content}` : p.content}</p>
                  <p className="mt-1 text-[12.5px] text-steel/65">{p.error}</p>
                </div>
                <div className="flex gap-1.5">
                  <Btn size="sm" variant="secondary" onClick={() => postNow(p.id)}>
                    Try again
                  </Btn>
                  <Btn size="sm" variant="ghost" onClick={() => show(p)}>
                    Details
                  </Btn>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-4 flex items-center gap-2">
        <Btn size="sm" variant="secondary" aria-label="Previous week" onClick={() => setOffset((o) => o - 1)}>
          <ChevronLeft className="h-4 w-4" />
        </Btn>
        <Btn size="sm" variant="secondary" aria-label="Next week" onClick={() => setOffset((o) => o + 1)}>
          <ChevronRight className="h-4 w-4" />
        </Btn>
        <p className="ml-2 text-[14px] font-medium text-paper">{label}</p>
        {offset !== 0 && (
          <Btn size="sm" variant="ghost" onClick={() => setOffset(0)}>
            This week
          </Btn>
        )}
      </div>

      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
        {days.map((d) => {
          const posts = scheduled.filter((s) => s.status !== 'draft' && dayOf(s) === d.getTime());
          const isToday = d.getTime() === today;
          return (
            <li key={d.toISOString()} className={cx('min-h-[160px] rounded-2xl p-3 ring-1', isToday ? 'bg-charcoal ring-samurai/40' : 'ring-white/[0.06]')}>
              <p className={cx('text-[12.5px]', isToday ? 'text-paper' : 'text-steel/60')}>
                {d.toLocaleDateString(undefined, { weekday: 'short' })} <span className="tabular-nums">{d.getDate()}</span>
                {isToday && <span className="ml-1.5 text-[#c4b0fb]">· Today</span>}
              </p>
              <ul className="mt-3 space-y-2">
                {posts.map((p) => {
                  const S = STATUS[p.status];
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => show(p)}
                        className={cx('w-full rounded-xl p-2.5 text-left hover:bg-white/[0.09]', p.status === 'failed' ? 'bg-[#f5c26b]/[0.08] ring-1 ring-inset ring-[#f5c26b]/30' : 'bg-white/[0.05]', p.status === 'posted' && 'opacity-80')}
                      >
                        <span className="flex items-center gap-1.5 text-[11.5px] text-steel/65">
                          <PlatformBadge platform={p.platform} />
                          {new Date(p.status === 'posted' && p.postedAt ? p.postedAt : p.when).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                          <S.Icon className={cx('ml-auto h-3.5 w-3.5', p.status === 'posting' && 'animate-spin', p.status === 'posted' && 'text-[#8fe0b0]', p.status === 'failed' && 'text-[#f5c26b]')} aria-label={S.label} />
                        </span>
                        <span className="mt-1.5 block text-[12.5px] leading-snug text-paper/90 line-clamp-3">{p.title || p.content}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>

      <Card className="mt-6">
        <h2 className="mb-4 text-[15px] font-semibold text-paper">Unscheduled drafts</h2>
        {drafts.length === 0 ? (
          <p className="text-[14px] text-steel/65">No drafts. Posts saved as drafts from Create land here.</p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {drafts.map((p) => (
              <li key={p.id} className="flex items-start gap-3 py-3">
                <PlatformBadge platform={p.platform} />
                <button type="button" onClick={() => show(p)} className="flex-1 whitespace-pre-line text-left text-[13.5px] leading-relaxed text-paper/90 line-clamp-3 hover:text-paper">
                  {p.title ? `${p.title} — ${p.content}` : p.content}
                </button>
                <Btn size="sm" variant="ghost" onClick={() => show(p)}>
                  Schedule
                </Btn>
                <Btn size="sm" variant="ghost" aria-label="Delete draft" onClick={() => removePost(p.id)}>
                  <Trash2 className="h-4 w-4" />
                </Btn>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Dialog open={!!open} onClose={() => setOpenId(null)} title={open?.status === 'draft' ? 'Draft' : 'Scheduled post'}>
        {open && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <PlatformBadge platform={open.platform} withLabel />
              {open.community && <Tag tone="plain">r/{open.community}</Tag>}
              <StatusTag post={open} />
              <span className="text-[12.5px] text-steel/60">{open.status === 'posted' && open.postedAt ? `${fmtWhen(open.postedAt)}${open.via ? ` as ${open.via}` : ''}` : open.status !== 'draft' ? fmtWhen(open.when) : ''}</span>
            </div>
            {open.title && <p className="mt-4 text-[16px] font-semibold text-paper">{open.title}</p>}
            <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-paper">{open.content}</p>
            {open.error && (
              <p className={cx('mt-4 rounded-xl p-3 text-[13.5px] leading-relaxed ring-1', open.status === 'failed' ? 'bg-[#f5c26b]/[0.08] text-paper ring-[#f5c26b]/30' : 'text-steel/75 ring-white/10')}>{open.error}</p>
            )}
            {open.status === 'posting' && <p className="mt-4 text-[13.5px] text-steel/75">Publishing to {PLATFORM_NAME[open.platform]} now…</p>}

            {movable && (
              <div className="mt-6 flex flex-wrap items-end gap-2">
                <label className="min-w-[14rem] flex-1 text-[13px] font-medium text-steel/85">
                  {open.status === 'draft' ? 'Schedule for' : 'Move to'}
                  <input type="datetime-local" min={localInput(new Date())} value={moveTo} onChange={(e) => setMoveTo(e.target.value)} className={cx(inputCls, 'mt-2 [color-scheme:dark]')} />
                </label>
                <Btn variant="secondary" disabled={!moveOk} onClick={() => moveAt && reschedulePost(open.id, moveAt.toISOString())}>
                  {open.status === 'draft' ? 'Schedule' : 'Move'}
                </Btn>
              </div>
            )}

            <div className="mt-6 flex flex-wrap justify-end gap-2">
              {open.status !== 'posting' && (
                <Btn
                  variant="ghost"
                  onClick={() => {
                    removePost(open.id);
                    setOpenId(null);
                  }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> {open.status === 'posted' ? 'Remove from calendar' : 'Delete'}
                </Btn>
              )}
              {open.url && (
                <a href={open.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-[14px] text-paper ring-1 ring-white/15 hover:bg-white/[0.06]">
                  <ExternalLink className="h-4 w-4" aria-hidden="true" /> Open on {PLATFORM_NAME[open.platform]}
                </a>
              )}
              {movable && (
                <Btn variant="primary" onClick={() => postNow(open.id)}>
                  <Send className="h-4 w-4" aria-hidden="true" /> {open.status === 'failed' ? 'Try again now' : 'Post now'}
                </Btn>
              )}
              {!movable && (
                <Btn variant="primary" onClick={() => setOpenId(null)}>
                  Done
                </Btn>
              )}
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
};
