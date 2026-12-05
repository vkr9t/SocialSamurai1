import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { Publication } from '../../types';
import { PLATFORM_NAME } from '../../lib/publishing';
import { Btn, Card, Empty, PageHeader, PlatformBadge, Tag, cx } from '../ui';
import { timeAgo } from '../../lib/time';

type Tab = 'awaiting' | 'approved' | 'sent';

const STATUS: Record<Publication['status'], { label: string; tone: 'ok' | 'plain' | 'muted' | 'violet' | 'warn' }> = {
  posted: { label: 'Posted', tone: 'ok' },
  handoff: { label: 'Handed off', tone: 'violet' },
  removed: { label: 'Removed', tone: 'muted' },
  failed: { label: 'Didn’t post', tone: 'warn' },
  pending: { label: 'Posting…', tone: 'plain' },
};

const linkCls = 'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold text-paper ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/[0.05] hover:ring-white/30';

export const Drafts: React.FC = () => {
  const { drafts, opportunities, openStudio, setCurrentView, publications, publicationsInfo, removePublication, realConnections } = useApp();
  const [tab, setTab] = useState<Tab>('awaiting');
  const [removing, setRemoving] = useState<string | null>(null);
  const sentFor = new Set(publications.filter((p) => p.status === 'posted' || p.status === 'handoff').map((p) => p.opportunityId));
  const awaiting = drafts.filter((d) => d.status === 'awaiting');
  const approved = drafts.filter((d) => d.status === 'approved' && !sentFor.has(d.opportunityId));
  const counts: Record<Tab, number> = { awaiting: awaiting.length, approved: approved.length, sent: publications.length };
  const labels: Record<Tab, string> = { awaiting: 'Awaiting approval', approved: 'Ready to send', sent: 'Sent' };
  /** Phone-width labels, so all three tabs fit */
  const short: Record<Tab, string> = { awaiting: 'To review', approved: 'Ready', sent: 'Sent' };
  const list = tab === 'awaiting' ? awaiting : approved;

  return (
    <div>
      <PageHeader title="Drafts" lead="Replies you’ve started, ready to send, and sent. Nothing leaves SocialSamurai until you approve it." />
      <div role="tablist" aria-label="Draft status" className="mb-5 inline-flex max-w-full overflow-x-auto rounded-full p-1 ring-1 ring-white/12">
        {(['awaiting', 'approved', 'sent'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cx('h-8 shrink-0 rounded-full px-3.5 text-[13px] transition-colors sm:px-4', tab === t ? 'bg-white text-black' : 'text-steel/75 hover:text-paper')}
          >
            <span className="sm:hidden">{short[t]}</span>
            <span className="hidden sm:inline">{labels[t]}</span> · {counts[t]}
          </button>
        ))}
      </div>

      {tab === 'sent' ? (
        <>
          {realConnections && publicationsInfo && !publicationsInfo.ready && publicationsInfo.setup && (
            <p className="mb-4 rounded-xl bg-white/[0.04] px-4 py-3 text-[13px] leading-relaxed text-steel/70">{publicationsInfo.setup}</p>
          )}
          {publications.length === 0 ? (
            <Empty
              title="Nothing sent yet"
              body="Replies you post — or hand off to a platform to post yourself — are listed here with links back to them."
              action={
                <Btn variant="secondary" onClick={() => setCurrentView('opportunities')}>
                  Go to opportunities
                </Btn>
              }
            />
          ) : (
            <ul className="space-y-3">
              {publications.map((p) => {
                const o = p.opportunityId ? opportunities.find((x) => x.id === p.opportunityId) : undefined;
                const s = STATUS[p.status];
                return (
                  <li key={p.id}>
                    <Card className="grid gap-4 md:grid-cols-[1fr_1.2fr_auto] md:items-start">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[12.5px] text-steel/65">
                          <PlatformBadge platform={p.platform} /> {o?.community ?? o?.handle ?? PLATFORM_NAME[p.platform]}
                        </div>
                        {o ? (
                          <p className="mt-2 text-[13.5px] leading-relaxed text-steel/70 line-clamp-3">{o.text}</p>
                        ) : (
                          p.targetUrl && <p className="mt-2 truncate text-[13px] text-steel/55">{p.targetUrl}</p>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Tag tone={s.tone}>{s.label}</Tag>
                          <span className="text-[12px] text-steel/55">
                            {p.via ? `as ${p.via} · ` : ''}
                            {timeAgo(p.at)}
                            {p.simulated ? ' · simulated' : ''}
                          </span>
                        </div>
                        <p className={cx('mt-2 whitespace-pre-line text-[14px] leading-relaxed', p.status === 'removed' ? 'text-steel/50 line-through decoration-white/20' : 'text-paper/90')}>{p.text}</p>
                        {p.status === 'failed' && p.error && <p className="mt-2 text-[12.5px] leading-relaxed text-[#ffb86b]">{p.error}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2 md:flex-col md:items-end">
                        {p.url && p.status === 'posted' && (
                          <a href={p.url} target="_blank" rel="noopener noreferrer" className={linkCls}>
                            View reply <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}
                        {p.targetUrl && p.status !== 'posted' && (
                          <a href={p.targetUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>
                            Thread <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}
                        {p.status === 'failed' && o && (
                          <Btn size="sm" variant="primary" onClick={() => openStudio(o.id)}>
                            Try again
                          </Btn>
                        )}
                        {p.status === 'posted' && (
                          <Btn
                            size="sm"
                            variant="ghost"
                            disabled={removing === p.id}
                            onClick={async () => {
                              setRemoving(p.id);
                              await removePublication(p.id);
                              setRemoving(null);
                            }}
                          >
                            {removing === p.id ? 'Removing…' : 'Remove'}
                          </Btn>
                        )}
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : list.length === 0 ? (
        <Empty
          title={tab === 'awaiting' ? 'No drafts waiting' : 'Nothing waiting to send'}
          body={tab === 'awaiting' ? 'Open an opportunity and draft a reply. Saved drafts appear here for review.' : 'Approved replies that haven’t gone out yet appear here.'}
          action={
            <Btn variant="secondary" onClick={() => setCurrentView('opportunities')}>
              Go to opportunities
            </Btn>
          }
        />
      ) : (
        <ul className="space-y-3">
          {list.map((d) => {
            const o = opportunities.find((x) => x.id === d.opportunityId);
            if (!o) return null;
            return (
              <li key={d.id}>
                <Card className="grid gap-4 md:grid-cols-[1fr_1.2fr_auto] md:items-start">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[12.5px] text-steel/65">
                      <PlatformBadge platform={o.platform} /> {o.community ?? o.handle}
                    </div>
                    <p className="mt-2 text-[13.5px] leading-relaxed text-steel/70 line-clamp-3">{o.text}</p>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Tag tone="plain">{d.tone}</Tag>
                      <span className="text-[12px] text-steel/55">Updated {d.updatedAt}</span>
                    </div>
                    <p className="mt-2 text-[14px] leading-relaxed text-paper/90">{d.text}</p>
                  </div>
                  <Btn size="sm" variant="primary" onClick={() => openStudio(o.id)}>
                    {tab === 'awaiting' ? 'Review' : 'Send'}
                  </Btn>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
