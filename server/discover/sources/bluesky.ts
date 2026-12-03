/**
 * Bluesky, through the AT Protocol API with an app password — free. Bluesky's search needs a signed-in
 * session; an app password (not the account password) gives one and can be revoked any time.
 */
import { WEEK_S, settle } from '../common.ts';
import { getJson, HttpError } from '../http.ts';
import type { Env, RawPost, SourceDef } from '../types.ts';

interface BskyPost {
  uri: string;
  author: { did: string; handle: string; displayName?: string };
  record: { text?: string; createdAt?: string; reply?: unknown };
  replyCount?: number;
  repostCount?: number;
  likeCount?: number;
  quoteCount?: number;
  indexedAt: string;
}

const service = (env: Env) => (env.BLUESKY_SERVICE || 'https://bsky.social').replace(/\/+$/, '');

let session: { access: string; refresh: string; expires: number; for: string } | null = null;

/** The expiry inside a JWT (seconds since 1970), or a conservative guess. */
function expiry(jwt: string): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')) as { exp?: number };
    if (payload.exp) return payload.exp * 1000;
  } catch {
    /* not a JWT we can read */
  }
  return Date.now() + 60 * 60_000;
}

/** A session for the app password; refreshed when it nears expiry. createSession is rate limited, so it's cached. */
async function accessJwt(env: Env, force = false): Promise<string> {
  const who = `${env.BLUESKY_HANDLE}@${service(env)}`;
  if (!force && session && session.for === who && session.expires > Date.now() + 60_000) return session.access;
  if (session && session.for === who && !force) {
    try {
      const r = await getJson<{ accessJwt: string; refreshJwt: string }>(`${service(env)}/xrpc/com.atproto.server.refreshSession`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.refresh}` },
        retries: 0,
      });
      session = { access: r.accessJwt, refresh: r.refreshJwt, expires: expiry(r.accessJwt), for: who };
      return session.access;
    } catch {
      session = null;
    }
  }
  const r = await getJson<{ accessJwt: string; refreshJwt: string }>(`${service(env)}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD }),
    retries: 0,
  });
  session = { access: r.accessJwt, refresh: r.refreshJwt, expires: expiry(r.accessJwt), for: who };
  return session.access;
}

export function mapBskyPost(p: BskyPost, matched: string): RawPost {
  const rkey = p.uri.split('/').pop() ?? '';
  return {
    id: `bs_${rkey}`,
    source: 'bluesky',
    author: p.author.displayName || p.author.handle,
    handle: `@${p.author.handle}`,
    text: p.record.text ?? '',
    url: `https://bsky.app/profile/${p.author.handle}/post/${rkey}`,
    createdAt: new Date(p.record.createdAt ?? p.indexedAt),
    points: (p.likeCount ?? 0) + (p.repostCount ?? 0),
    comments: p.replyCount ?? 0,
    matched,
  };
}

export const bluesky: SourceDef = {
  type: 'bluesky',
  name: 'Bluesky',
  cost: 'free-key',
  setup: 'Free: in Bluesky, Settings → Privacy and security → App passwords. Set BLUESKY_HANDLE (e.g. you.bsky.social) and BLUESKY_APP_PASSWORD — never your main password.',
  publishes: false,
  configured: (env) => !!(env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD),
  async search(keywords, env) {
    try {
      await accessJwt(env);
    } catch (e) {
      session = null;
      return { posts: [], state: 'error', message: `Bluesky sign-in failed: ${(e as Error).message}` };
    }
    const since = new Date(Date.now() - WEEK_S * 1000).toISOString();
    return settle(keywords, async (k) => {
      const q = new URLSearchParams({ q: `"${k}"`, sort: 'latest', limit: '50', since, lang: 'en' });
      const get = async (force: boolean) =>
        getJson<{ posts: BskyPost[] }>(`${service(env)}/xrpc/app.bsky.feed.searchPosts?${q}`, {
          headers: { Authorization: `Bearer ${await accessJwt(env, force)}` },
          cacheMs: 4 * 60_000,
        });
      let data;
      try {
        data = await get(false);
      } catch (e) {
        if (!(e instanceof HttpError) || (e.status !== 400 && e.status !== 401) || !/expired|token|auth/i.test(e.message)) throw e;
        data = await get(true);
      }
      // Original posts only — replies are part of someone else's thread
      return data.posts.filter((p) => !p.record.reply && p.record.text).map((p) => mapBskyPost(p, k));
    });
  },
};
