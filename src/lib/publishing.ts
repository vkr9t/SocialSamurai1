/**
 * How an approved reply leaves SocialSamurai, decided per conversation:
 * - direct:    posted through your connected account (with a few seconds to undo)
 * - x-handoff: X opens with your reply already written, in your own browser session, and you press Reply.
 *              Since February 2026 X only accepts replies from apps when the post's author mentioned or
 *              quoted you, so this is how every other X reply goes out — still one click.
 * - handoff:   the reply is copied and the thread opens (Hacker News and Stack Exchange have no posting
 *              API; Reddit and Bluesky when they aren't connected)
 */
import type { Opportunity, SocialAccount, SourceType } from '../types/index.ts';

export type PublishPlan =
  | { kind: 'direct'; account: SocialAccount }
  | { kind: 'x-handoff'; account?: SocialAccount; reason: 'no-mention' | 'not-connected' | 'reconnect' }
  | { kind: 'handoff'; account?: SocialAccount; reason: 'no-api' | 'not-connected' | 'reconnect' };

type Convo = Pick<Opportunity, 'id' | 'platform' | 'text' | 'handle' | 'url'>;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when the post @mentions this X handle (or is your own post). */
export function xAllowsDirect(o: Convo, handle?: string): boolean {
  const name = handle?.replace(/^@/, '');
  if (!name) return false;
  if (o.handle?.replace(/^@/, '').toLowerCase() === name.toLowerCase()) return true;
  return new RegExp(`(^|[^\\w@])@${escapeRe(name)}(?![\\w])`, 'i').test(o.text);
}

export function publishPlan(o: Convo, accounts: SocialAccount[]): PublishPlan {
  if (o.platform === 'hn' || o.platform === 'stackexchange') return { kind: 'handoff', reason: 'no-api' };
  const account = accounts.find((a) => a.platform === o.platform && a.connected);
  if (o.platform === 'x') {
    if (!account) return { kind: 'x-handoff', reason: 'not-connected' };
    if (account.health === 'reconnect') return { kind: 'x-handoff', account, reason: 'reconnect' };
    return xAllowsDirect(o, account.handle) ? { kind: 'direct', account } : { kind: 'x-handoff', account, reason: 'no-mention' };
  }
  if (!account) return { kind: 'handoff', reason: 'not-connected' };
  if (account.health === 'reconnect') return { kind: 'handoff', account, reason: 'reconnect' };
  return { kind: 'direct', account };
}

/** The X post id a conversation answers, from its feed id or link. */
export function xPostId(o: Pick<Opportunity, 'id' | 'url'>): string | null {
  return /^x_(\d{1,25})$/.exec(o.id)?.[1] ?? /\/status\/(\d{1,25})/.exec(o.url ?? '')?.[1] ?? null;
}

/** X's compose page, as a reply to the post, with the text filled in. */
export function xIntentUrl(o: Pick<Opportunity, 'id' | 'url'>, text: string): string | null {
  const id = xPostId(o);
  if (!id) return null;
  return `https://x.com/intent/tweet?${new URLSearchParams({ in_reply_to: id, text })}`;
}

/** FNV-1a: a short, stable fingerprint of the reply text. */
function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * The idempotency key for publishing a reply: the same conversation and the same text always give the
 * same key, so a retry or a double click lands on the first post instead of posting twice.
 */
export function publishKey(opportunityId: string, text: string, mode: 'post' | 'handoff' = 'post'): string {
  const id = opportunityId.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80);
  return `${mode === 'handoff' ? 'h' : 'p'}:${id}:${fingerprint(text.trim())}:${text.trim().length}`;
}

export const PLATFORM_NAME: Record<SourceType, string> = { x: 'X', reddit: 'Reddit', bluesky: 'Bluesky', hn: 'Hacker News', stackexchange: 'Stack Exchange' };
