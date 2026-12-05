/**
 * Per-user data in Supabase. Every query runs as the signed-in user; row-level security limits it
 * to their own rows (see supabase/migrations). The app updates its state immediately and saves in
 * the background; these functions throw on failure so the caller can tell the user.
 */
import type { BrandProfile, Draft, NotificationItem, Opportunity, PersonalityId, ReplyTone, ScheduledPost } from '../types';
import { loadSupabase } from './supabase';

const db = async () => {
  const sb = await loadSupabase();
  if (!sb) throw new Error('Accounts are not configured');
  return sb;
};

/** Throw on a failed write. */
const ok = (r: { error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
};
/** Throw on a failed read, and on a read that returned nothing. */
const must = <T,>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  if (r.data === null || r.data === undefined) throw new Error('No data returned');
  return r.data as NonNullable<T>;
};

const ageLabel = (iso: string) => {
  const m = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
};

export interface UserData {
  profile: BrandProfile & { onboarded: boolean; settings: { rules?: Record<string, boolean> } };
  keywords: string[];
  opportunities: Opportunity[];
  drafts: Draft[];
  scheduled: ScheduledPost[];
  notifications: NotificationItem[];
}

/** Everything the app needs for one user, in one round of parallel queries. */
export async function loadUserData(userId: string): Promise<UserData> {
  const s = await db();
  const [profile, keywords, opportunities, drafts, scheduled, notifications] = await Promise.all([
    s.from('profiles').select('*').eq('id', userId).single(),
    s.from('keywords').select('phrase, created_at').order('created_at'),
    s.from('opportunities').select('id, data, status, found_at').order('found_at', { ascending: false }).limit(200),
    s.from('drafts').select('*').order('updated_at', { ascending: false }),
    s.from('scheduled_posts').select('*').order('scheduled_for'),
    s.from('notifications').select('*').order('created_at', { ascending: false }).limit(50),
  ]);
  const p = must(profile);
  return {
    profile: {
      name: p.name,
      brand: p.brand,
      product: p.product,
      audience: p.audience,
      voice: p.voice,
      personality: p.personality as PersonalityId,
      onboarded: p.onboarded,
      settings: p.settings ?? {},
    },
    keywords: must(keywords).map((k) => k.phrase),
    opportunities: must(opportunities).map((o) => {
      const data = o.data as Opportunity;
      return { ...data, status: o.status as Opportunity['status'], age: data.createdAt ? ageLabel(data.createdAt) : data.age };
    }),
    drafts: must(drafts).map((d) => ({
      id: `d_${d.opportunity_id}`,
      opportunityId: d.opportunity_id,
      tone: d.tone as ReplyTone,
      text: d.body,
      status: d.status as Draft['status'],
      updatedAt: new Date(d.updated_at).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit' }),
    })),
    scheduled: must(scheduled).map(scheduledFromRow),
    notifications: must(notifications).map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      age: new Date(n.created_at).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit' }),
      read: n.read,
    })),
  };
}

export async function saveProfile(userId: string, patch: Partial<BrandProfile> & { onboarded?: boolean; settings?: object }) {
  ok(await (await db()).from('profiles').update(patch).eq('id', userId));
}

export async function addKeyword(userId: string, phrase: string) {
  ok(await (await db()).from('keywords').upsert({ user_id: userId, phrase }, { onConflict: 'user_id,phrase', ignoreDuplicates: true }));
}

export async function removeKeyword(userId: string, phrase: string) {
  ok(await (await db()).from('keywords').delete().eq('user_id', userId).eq('phrase', phrase));
}

export async function replaceKeywords(userId: string, phrases: string[]) {
  ok(await (await db()).from('keywords').delete().eq('user_id', userId));
  if (phrases.length) ok(await (await db()).from('keywords').insert(phrases.map((phrase) => ({ user_id: userId, phrase }))));
}

/** Save newly discovered conversations; existing ones keep their status (only their data refreshes). */
export async function saveDiscovered(userId: string, found: Opportunity[], known: Map<string, Opportunity['status']>) {
  if (!found.length) return;
  const rows = found.map((o) => {
    const { status: _status, drafts: _drafts, draftAdvice: _advice, ...data } = o;
    return { user_id: userId, id: o.id, data, status: known.get(o.id) ?? 'new' };
  });
  ok(await (await db()).from('opportunities').upsert(rows, { onConflict: 'user_id,id' }));
}

export async function setOpportunityStatus(userId: string, id: string, status: Opportunity['status']) {
  ok(await (await db()).from('opportunities').update({ status }).eq('user_id', userId).eq('id', id));
}

export async function restoreDismissed(userId: string) {
  ok(await (await db()).from('opportunities').update({ status: 'new' }).eq('user_id', userId).eq('status', 'dismissed'));
}

export async function saveDraft(userId: string, opportunityId: string, tone: ReplyTone, body: string, status: Draft['status']) {
  ok(await (await db()).from('drafts').upsert({ user_id: userId, opportunity_id: opportunityId, tone, body, status }, { onConflict: 'user_id,opportunity_id' }));
}

export async function deleteDraft(userId: string, opportunityId: string) {
  ok(await (await db()).from('drafts').delete().eq('user_id', userId).eq('opportunity_id', opportunityId));
}

/** A scheduled_posts row as the app sees it (older databases have only the first five columns). */
export function scheduledFromRow(x: Record<string, unknown>): ScheduledPost {
  const opt = (k: string) => (typeof x[k] === 'string' && x[k] ? (x[k] as string) : undefined);
  return {
    id: String(x.id),
    platform: x.platform as ScheduledPost['platform'],
    content: String(x.content ?? ''),
    title: opt('title'),
    community: opt('community'),
    when: String(x.scheduled_for),
    status: x.status as ScheduledPost['status'],
    url: opt('url'),
    via: opt('via'),
    error: opt('error'),
    postedAt: opt('posted_at'),
  };
}

export async function addScheduled(userId: string, p: Omit<ScheduledPost, 'id'>): Promise<string> {
  const row: Record<string, unknown> = { user_id: userId, platform: p.platform, content: p.content, scheduled_for: p.when, status: p.status };
  // Only sent when used, so X posts still save on a database without the scheduling migration
  if (p.title) row.title = p.title;
  if (p.community) row.community = p.community;
  return must(await (await db()).from('scheduled_posts').insert(row).select('id').single()).id as string;
}

/** Moves a post back into the queue (post now, retry, new time). Not while it's being posted. */
export async function rescheduleScheduled(userId: string, id: string, when: string) {
  ok(
    await (await db())
      .from('scheduled_posts')
      .update({ status: 'scheduled', scheduled_for: when, error: null })
      .eq('user_id', userId)
      .eq('id', id)
      .in('status', ['scheduled', 'failed', 'draft']),
  );
}

export async function removeScheduled(userId: string, id: string) {
  // A post being sent right now stays until it's done
  ok(await (await db()).from('scheduled_posts').delete().eq('user_id', userId).eq('id', id).neq('status', 'posting'));
}

export async function addNotification(userId: string, title: string, message: string): Promise<string> {
  const row = must(await (await db()).from('notifications').insert({ user_id: userId, title, message }).select('id').single());
  return row.id as string;
}

export async function markNotificationsRead(userId: string) {
  ok(await (await db()).from('notifications').update({ read: true }).eq('user_id', userId).eq('read', false));
}
