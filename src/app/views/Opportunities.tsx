import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, BookmarkCheck, ExternalLink, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useApp, type DiscoverState } from '../../context/AppContext';
import type { Opportunity, SourceType } from '../../types';
import { Btn, Card, Empty, PageHeader, PlatformBadge, SOURCE_NAME, SOURCE_ORDER, ScoreDial, Tag, cx } from '../ui';

const SIGNAL_LABELS: [keyof Opportunity['signals'], string][] = [
  ['relevance', 'Keyword relevance'],
  ['intent', 'Intent'],
  ['fit', 'Audience fit'],
  ['engagement', 'Engagement'],
  ['recency', 'Recency'],
];

export const Signals: React.FC<{ o: Opportunity }> = ({ o }) => (
  <dl className="space-y-2.5">
    {SIGNAL_LABELS.map(([k, label]) => (
      <div key={k} className="grid grid-cols-[8.5rem_1fr_2rem] items-center gap-3 text-[13px]">
        <dt className="text-steel/70">{label}</dt>
        <dd className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
          <div className="h-full rounded-full bg-samurai" style={{ width: `${o.signals[k]}%` }} />
        </dd>
        <dd className="text-right tabular-nums text-paper/85">{o.signals[k]}</dd>
      </div>
    ))}
  </dl>
);

const statusTag = (s: Opportunity['status'], sent?: 'posted' | 'handoff') =>
  sent === 'posted' ? (
    <Tag tone="ok">Posted</Tag>
  ) : sent === 'handoff' ? (
    <Tag tone="violet">Handed off</Tag>
  ) : s === 'approved' ? (
    <Tag tone="ok">Approved</Tag>
  ) : s === 'drafted' ? (
    <Tag tone="plain">Draft saved</Tag>
  ) : s === 'saved' ? (
    <Tag tone="muted">Saved</Tag>
  ) : null;

type Filter = 'all' | SourceType;

const timeAgo = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

/** One line per source: what was searched, what wasn't, and why. */
const SourceBar: React.FC<{ state: DiscoverState; onSetup: () => void }> = ({ state, onSetup }) => {
  if (state.status === 'loading' && !state.live) return <p className="mb-5 text-[13px] text-steel/70">Searching for conversations…</p>;
  if (state.status === 'error') return <p className="mb-5 rounded-xl bg-white/[0.04] px-4 py-3 text-[13px] text-paper">Search failed: {state.error}</p>;
  if (!state.sources.length) return null;
  return (
    <ul className="mb-5 flex flex-wrap gap-x-5 gap-y-2 text-[12.5px] text-steel/70" aria-label="Sources searched">
      {state.sources.map((s) => (
        <li key={s.source} className="inline-flex items-center gap-1.5" title={s.message}>
          <span
            className={cx('h-1.5 w-1.5 rounded-full', s.state === 'ok' ? 'bg-emerald-400' : s.state === 'error' ? 'bg-red-400' : 'bg-white/25')}
            aria-hidden="true"
          />
          <span className="text-paper/85">{SOURCE_NAME[s.source]}</span>
          {s.state === 'ok' && <span>{s.found} found</span>}
          {s.state === 'ok' && s.message && <span className="text-steel/50">· {s.message}</span>}
          {s.state === 'not_configured' && (
            <button type="button" onClick={onSetup} className="underline decoration-white/25 underline-offset-4 hover:text-paper">
              not on — how to switch it on
            </button>
          )}
          {s.state === 'error' && <span className="max-w-[46ch] truncate">error: {s.message}</span>}
        </li>
      ))}
    </ul>
  );
};

export const Opportunities: React.FC = () => {
  const { opportunities, setOpportunityStatus, openStudio, refreshOpportunities, keywords, discoverState, runDiscover, setCurrentView, publications } = useApp();
  /** What went out for each conversation (the newest wins) */
  const sent = new Map<string, 'posted' | 'handoff'>();
  for (const p of [...publications].reverse()) if (p.opportunityId && (p.status === 'posted' || p.status === 'handoff')) sent.set(p.opportunityId, p.status);
  const searching = discoverState.status === 'loading';
  const [platform, setPlatform] = useState<Filter>('all');
  const [showHandled, setShowHandled] = useState(false);
  const list = useMemo(
    () =>
      opportunities
        .filter((o) => o.status !== 'dismissed')
        .filter((o) => (showHandled ? true : o.status !== 'approved'))
        .filter((o) => platform === 'all' || o.platform === platform)
        .sort((a, b) => b.score - a.score),
    [opportunities, platform, showHandled]
  );
  const [selected, setSelected] = useState<string | null>(list[0]?.id ?? null);
  useEffect(() => {
    if (!list.find((o) => o.id === selected)) setSelected(list[0]?.id ?? null);
  }, [list, selected]);
  const current = list.find((o) => o.id === selected);
  const dismissedCount = opportunities.filter((o) => o.status === 'dismissed').length;

  return (
    <div>
      <PageHeader
        title="Opportunities"
        lead={
          <>
            Conversations from the last week matching your{' '}
            <button type="button" onClick={() => setCurrentView('settings')} className="text-paper underline decoration-white/25 underline-offset-4 hover:decoration-white">
              {keywords.length} keywords
            </button>
            , ranked by how worth joining they are.{' '}
            {discoverState.live ? (discoverState.ranAt && `Searched ${timeAgo(discoverState.ranAt)}.`) : 'Showing sample data until the first search finishes.'}
          </>
        }
        actions={
          <>
            {dismissedCount > 0 && (
              <Btn variant="ghost" onClick={refreshOpportunities}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" /> Restore {dismissedCount} dismissed
              </Btn>
            )}
            <Btn variant="secondary" onClick={() => void runDiscover()} disabled={searching}>
              <RefreshCw className={cx('h-4 w-4', searching && 'animate-spin')} aria-hidden="true" /> {searching ? 'Searching…' : 'Search now'}
            </Btn>
          </>
        }
      />

      <SourceBar state={discoverState} onSetup={() => setCurrentView('connections')} />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Source" className="inline-flex rounded-full p-1 ring-1 ring-white/12">
          {(['all', ...SOURCE_ORDER.filter((s) => opportunities.some((o) => o.platform === s && o.status !== 'dismissed'))] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={platform === f}
              onClick={() => setPlatform(f)}
              className={cx('h-8 rounded-full px-4 text-[13px] transition-colors', platform === f ? 'bg-white text-black' : 'text-steel/75 hover:text-paper')}
            >
              {f === 'all' ? 'All' : SOURCE_NAME[f]}
            </button>
          ))}
        </div>
        <label className="ml-auto inline-flex cursor-pointer items-center gap-2 text-[13px] text-steel/75">
          <input type="checkbox" checked={showHandled} onChange={(e) => setShowHandled(e.target.checked)} className="h-4 w-4 accent-[#7628FF]" />
          Show approved
        </label>
      </div>

      {list.length === 0 ? (
        opportunities.some((o) => o.status !== 'dismissed') || dismissedCount > 0 ? (
          <Empty
            title="You’re all caught up"
            body="Every conversation here has been handled or dismissed. Search again later, or add keywords in Settings to widen the search."
            action={
              <Btn variant="secondary" onClick={() => void runDiscover()} disabled={searching}>
                Search now
              </Btn>
            }
          />
        ) : (
          <Empty
            title={searching ? 'Searching…' : 'No conversations found this week'}
            body="Try the words your customers use when they’re stuck — “alternative to”, “any recommendations for”, or the problem itself — rather than your category name."
            action={
              <Btn variant="secondary" onClick={() => setCurrentView('settings')}>
                Edit keywords
              </Btn>
            }
          />
        )
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
          <ul className="space-y-2" aria-label="Opportunities">
            {list.map((o) => {
              const on = o.id === current?.id;
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSelected(o.id)}
                    className={cx(
                      'flex w-full gap-4 rounded-2xl p-4 text-left ring-1 transition-colors',
                      on ? 'bg-charcoal ring-samurai/50' : 'ring-white/[0.06] hover:bg-white/[0.03]'
                    )}
                  >
                    <ScoreDial score={o.score} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-steel/65">
                        <PlatformBadge platform={o.platform} />
                        {o.community ?? o.handle} · {o.age} ago {statusTag(o.status, sent.get(o.id))}
                      </span>
                      <span className="mt-1.5 block text-[14px] leading-relaxed text-paper/90 line-clamp-2">{o.text}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {current && (
            <Card className="lg:sticky lg:top-24 lg:self-start">
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-steel/70">
                <PlatformBadge platform={current.platform} withLabel />
                <span>
                  {current.author} · {current.community ? `${current.community} · ` : ''}
                  {current.age} ago
                </span>
              </div>
              <p className="mt-4 max-h-80 overflow-y-auto whitespace-pre-line text-[16px] leading-relaxed text-paper">{current.text}</p>
              {current.url && (
                <a
                  href={current.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-steel/75 underline decoration-white/20 underline-offset-4 hover:text-paper"
                >
                  Open on {SOURCE_NAME[current.platform]} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Tag tone="violet">{current.intent}</Tag>
                <Tag tone="muted">matched “{current.topic}”</Tag>
              </div>

              <div className="mt-6 grid gap-6 border-t border-white/[0.07] pt-6 sm:grid-cols-[auto_1fr] sm:items-start">
                <div className="flex flex-col items-center">
                  <ScoreDial score={current.score} size={72} />
                  <p className="mt-2 text-[12px] text-steel/60">Opportunity score</p>
                </div>
                <Signals o={current} />
              </div>

              <div className="mt-6 rounded-2xl bg-black/40 p-4">
                <p className="text-[13px] font-medium text-paper">Why this was picked</p>
                <p className="mt-1.5 text-[14px] leading-relaxed text-steel/75">{current.why}</p>
              </div>

              <div className="mt-6 flex flex-wrap gap-2">
                <Btn variant="primary" onClick={() => openStudio(current.id)}>
                  {current.status === 'drafted' || current.status === 'approved' ? 'Open draft' : 'Draft a reply'}
                </Btn>
                <Btn
                  variant="secondary"
                  onClick={() => setOpportunityStatus(current.id, current.status === 'saved' ? 'new' : 'saved')}
                  disabled={current.status === 'drafted' || current.status === 'approved'}
                >
                  {current.status === 'saved' ? <BookmarkCheck className="h-4 w-4" aria-hidden="true" /> : <Bookmark className="h-4 w-4" aria-hidden="true" />}
                  {current.status === 'saved' ? 'Saved' : 'Save'}
                </Btn>
                <Btn variant="ghost" onClick={() => setOpportunityStatus(current.id, 'dismissed')}>
                  <X className="h-4 w-4" aria-hidden="true" /> Not relevant
                </Btn>
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
};
