/**
 * Scheduled posts that actually go out.
 *
 * A post is due once its time has come. Whoever runs first takes it — the server's own scheduler (every
 * 30 seconds, when SUPABASE_SECRET_KEY is set) or a signed-in browser asking POST /api/scheduled/run — by
 * moving it from 'scheduled' to 'posting' only if nobody changed it since it was read. So exactly one
 * runner posts it, however many servers and tabs are open.
 *
 * - Checked before anything is sent: the platform, the length (counted the platform's way), a title for
 *   Reddit. A post that can't go out is marked failed with the reason; nothing is half-sent.
 * - Never posted twice: a post is never retried after it was sent. When we can't tell whether it went
 *   out (a timeout, a server stopped mid-post), it's marked failed and says to check the platform first.
 * - Rate limits are the one thing waited out: the post moves to when the platform says to try again
 *   (up to 3 tries).
 * - A post more than 12 hours late (the server was off) isn't sent at all: stale posts do more harm
 *   than good. It's marked failed so you can send it now or pick a new time.
 */
import type { ConnectPlatform, ScheduledPost } from '../../src/types/index.ts';
import { measure } from '../../src/lib/textLength.ts';
import { accountsOn } from '../auth.ts';
import { keyRing } from './crypto.ts';
import type { Env } from '../discover/types.ts';
import { postNew } from './post.ts';
import { dueScheduled, NoScheduleError, serviceKey, stuckScheduled, updateScheduled, type Auth, type ScheduledRow } from './store.ts';
import { ApiError, withAccount } from './tokens.ts';

const NAMES: Record<ConnectPlatform, string> = { x: 'X', reddit: 'Reddit', bluesky: 'Bluesky' };
const PLATFORMS = new Set<string>(['x', 'reddit', 'bluesky']);
/** Later than this and the post isn't sent */
export const MISSED_MS = 12 * 3600_000;
/** 'posting' for longer than this: the server that took it stopped */
export const STUCK_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 3;
const TICK_MS = 30_000;

/** The post as the app sees it */
export const viewScheduled = (r: ScheduledRow): ScheduledPost => ({
  id: r.id,
  platform: r.platform as ConnectPlatform,
  content: r.content,
  title: r.title ?? undefined,
  community: r.community ?? undefined,
  when: r.scheduled_for,
  status: r.status,
  url: r.url ?? undefined,
  via: r.via ?? undefined,
  error: r.error ?? undefined,
  postedAt: r.posted_at ?? undefined,
});

/** Why a post can't go out as written, or null. */
export function problemWith(r: Pick<ScheduledRow, 'platform' | 'content' | 'title' | 'community'>): string | null {
  if (!PLATFORMS.has(r.platform)) return 'SocialSamurai can’t post there.';
  const text = (r.content ?? '').trim();
  if (!text) return 'The post is empty.';
  if ([...text].some((ch) => ch.charCodeAt(0) < 32 && ch !== '\n' && ch !== '\t')) return 'The post contains characters that can’t be posted.';
  const m = measure(r.platform, text);
  if (!m.fits) return `Too long for ${NAMES[r.platform as ConnectPlatform]}: ${m.length} of ${m.max}.`;
  if (r.platform === 'reddit') {
    const title = (r.title ?? '').trim();
    if (!title) return 'Reddit posts need a title.';
    if (title.length > 300) return 'Reddit titles can be 300 characters at most.';
    if (r.community && !/^[A-Za-z0-9_]{2,24}$/.test(r.community.replace(/^\/?r\//i, ''))) return 'That subreddit name isn’t valid.';
  }
  return null;
}

/** Posts one due post, if this runner gets to take it. Returns the post as it ended up, or null if someone else took it. */
export async function runOne(env: Env, auth: Auth, row: ScheduledRow, now = Date.now()): Promise<ScheduledRow | null> {
  const fail = (error: string, from: ScheduledRow = row, guard = true) => updateScheduled(env, auth, from, { status: 'failed', error: error.slice(0, 500) }, guard);
  if (now - Date.parse(row.scheduled_for) > MISSED_MS) return fail('Missed its time by more than 12 hours (SocialSamurai wasn’t running), so it wasn’t posted. Post it now or pick a new time.');
  const problem = problemWith(row);
  if (problem) return fail(problem);

  // Take it: only one runner wins this
  const taken = await updateScheduled(env, auth, row, { status: 'posting', attempts: (row.attempts ?? 0) + 1, error: null });
  if (!taken) return null;

  const platform = row.platform as ConnectPlatform;
  const user = { id: row.user_id, jwt: auth };
  try {
    const { posted, via } = await withAccount(env, user, platform, async (a) => ({
      posted: await postNew(env, a, { text: row.content.trim(), title: row.title?.trim() || undefined, community: row.community || undefined }),
      via: a.handle,
    }));
    const patch = { status: 'posted' as const, external_id: posted.id, url: posted.url, via, error: null, posted_at: new Date().toISOString() };
    // Unguarded: it went out, so that's what the row must say
    return (await updateScheduled(env, auth, taken, patch, false).catch(() => null)) ?? { ...taken, ...patch };
  } catch (e) {
    const err = e instanceof ApiError ? e : null;
    // Turned away before anything was posted: wait it out and try again
    if (err?.code === 'rate_limited' && (taken.attempts ?? 1) < MAX_ATTEMPTS) {
      const at = new Date(Date.now() + Math.max(err.retryAfter ?? 0, 60_000)).toISOString();
      return updateScheduled(env, auth, taken, { status: 'scheduled', scheduled_for: at, error: err.message.slice(0, 500) }, false);
    }
    const message = err ? err.message : `Posting failed: ${(e as Error).message}`;
    if (!err) console.error('[schedule]', e);
    return fail(message, taken, false);
  }
}

/** A server that stopped mid-post: the post may or may not have gone out, so it's never resent blindly. */
async function recoverStuck(env: Env, scope: Auth | { service: string }, now: number) {
  for (const r of await stuckScheduled(env, scope, new Date(now - STUCK_MS).toISOString())) {
    const auth: Auth = typeof scope === 'string' ? scope : { service: scope.service, userId: r.user_id };
    const name = NAMES[r.platform as ConnectPlatform] ?? r.platform;
    await updateScheduled(env, auth, r, { status: 'failed', error: `SocialSamurai stopped while posting this. It may have gone out — check ${name} before trying again.` }).catch(() => null);
  }
}

/**
 * Runs everything that's due. With a user's token: that user's posts. With the secret key: everyone's.
 * Returns the posts that changed.
 */
export async function runDue(env: Env, scope: { jwt: string } | { service: string }, now = Date.now()): Promise<ScheduledRow[]> {
  const s = 'jwt' in scope ? scope.jwt : { service: scope.service };
  await recoverStuck(env, s, now);
  const changed: ScheduledRow[] = [];
  // One at a time: no burst of posts from one account
  for (const row of await dueScheduled(env, s, new Date(now).toISOString())) {
    const auth: Auth = typeof s === 'string' ? s : { service: s.service, userId: row.user_id };
    try {
      const done = await runOne(env, auth, row, now);
      if (done) changed.push(done);
    } catch (e) {
      if (e instanceof NoScheduleError) throw e;
      console.error('[schedule]', e);
    }
  }
  return changed;
}

/**
 * Whether posts go out on their own (otherwise they go out while someone has the app open). On Vercel there's
 * no long-running server, so that takes a cron calling /api/scheduled/cron with CRON_SECRET.
 */
export const schedulerOn = (env: Env) => accountsOn(env) && !!serviceKey(env) && !!keyRing(env) && (env.VERCEL !== '1' || !!env.CRON_SECRET);

/** Starts the server's own scheduler, if it's configured. Returns a stop function. */
export function startScheduler(env: Env, every = TICK_MS): () => void {
  if (!accountsOn(env)) return () => {};
  const key = serviceKey(env);
  if (!key || !keyRing(env)) {
    console.info('[schedule] Scheduled posts go out while SocialSamurai is open in a browser. Set SUPABASE_SECRET_KEY (and CONNECT_ENCRYPTION_KEY) so the server posts them on its own.');
    return () => {};
  }
  let running = false;
  let warned = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const changed = await runDue(env, { service: key });
      const posted = changed.filter((r) => r.status === 'posted').length;
      if (changed.length) console.info(`[schedule] ${posted} posted, ${changed.length - posted} not posted`);
      warned = false;
    } catch (e) {
      // Say it once, not every 30 seconds
      if (!warned) console.warn('[schedule]', (e as Error).message);
      warned = true;
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), every);
  timer.unref?.();
  void tick();
  return () => clearInterval(timer);
}
