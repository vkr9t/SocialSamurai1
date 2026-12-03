/**
 * Reddit, through its official OAuth API (Reddit no longer answers anonymous requests).
 * Free to set up: an "installed app" needs only REDDIT_CLIENT_ID; a "script" or "web" app also has a secret.
 * Phrases are grouped into OR-searches, so ten phrases cost two requests instead of ten.
 */
import { randomUUID } from 'node:crypto';
import { firstMatch, orGroups, orQuery, settle } from '../common.ts';
import { getJson, HttpError } from '../http.ts';
import type { Env, RawPost, SourceDef } from '../types.ts';

interface RedditPost {
  id: string;
  author: string;
  subreddit_name_prefixed: string;
  title: string;
  selftext: string;
  permalink: string;
  created_utc: number;
  score: number;
  num_comments: number;
  over_18: boolean;
  stickied: boolean;
  removed_by_category?: string | null;
}

/** Reddit asks every client for a unique, descriptive User-Agent: platform:app-id:version (by /u/name). */
export const redditUserAgent = (env: Env) =>
  env.REDDIT_USER_AGENT || `web:socialsamurai:v0.2${env.REDDIT_USERNAME ? ` (by /u/${env.REDDIT_USERNAME})` : ''}`;

let token: { value: string; expires: number; for: string } | null = null;
const deviceId = randomUUID().replace(/-/g, '').slice(0, 24);

/** An app-only access token: client_credentials with a secret, the installed-client grant without one. */
async function accessToken(env: Env): Promise<string> {
  const id = env.REDDIT_CLIENT_ID!;
  const secret = env.REDDIT_CLIENT_SECRET ?? '';
  if (token && token.for === id && token.expires > Date.now() + 60_000) return token.value;
  const body = secret ? 'grant_type=client_credentials' : `grant_type=${encodeURIComponent('https://oauth.reddit.com/grants/installed_client')}&device_id=${deviceId}`;
  const data = await getJson<{ access_token?: string; expires_in?: number; error?: string }>('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': redditUserAgent(env),
    },
    body,
    retries: 1,
  });
  if (!data.access_token) throw new HttpError(401, `Reddit didn’t issue a token${data.error ? ` (${data.error})` : ''}. Check REDDIT_CLIENT_ID${secret ? ' and REDDIT_CLIENT_SECRET' : ''}.`);
  token = { value: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000, for: id };
  return token.value;
}

export function mapRedditPost(d: RedditPost, keywords: string[]): RawPost {
  const text = [d.title, d.selftext].filter(Boolean).join('\n\n');
  return {
    id: `rd_${d.id}`,
    source: 'reddit',
    author: d.author,
    handle: `u/${d.author}`,
    community: d.subreddit_name_prefixed,
    title: d.title,
    text,
    url: `https://www.reddit.com${d.permalink}`,
    createdAt: new Date(d.created_utc * 1000),
    points: d.score,
    comments: d.num_comments,
    matched: firstMatch(text, keywords),
  };
}

export const reddit: SourceDef = {
  type: 'reddit',
  name: 'Reddit',
  cost: 'free-key',
  setup: 'Free: create an app at reddit.com/prefs/apps (an "installed app" is enough) and set REDDIT_CLIENT_ID. For a "script" app, also set REDDIT_CLIENT_SECRET. Commercial use needs Reddit’s approval.',
  publishes: true,
  configured: (env) => !!env.REDDIT_CLIENT_ID,
  async search(keywords, env) {
    let bearer: string;
    try {
      bearer = await accessToken(env);
    } catch (e) {
      return { posts: [], state: 'error', message: `Reddit sign-in failed: ${(e as Error).message}` };
    }
    return settle(orGroups(keywords, 400, 5), async (group) => {
      const q = new URLSearchParams({ q: orQuery(group), sort: 'new', t: 'week', limit: '100', type: 'link', raw_json: '1' });
      const get = (b: string) =>
        getJson<{ data: { children: { data: RedditPost }[] } }>(`https://oauth.reddit.com/search?${q}`, {
          headers: { Authorization: `Bearer ${b}`, 'User-Agent': redditUserAgent(env) },
          cacheMs: 4 * 60_000,
        });
      let data;
      try {
        data = await get(bearer);
      } catch (e) {
        // An expired or revoked token: get a fresh one and try once more
        if (!(e instanceof HttpError) || e.status !== 401) throw e;
        token = null;
        data = await get(await accessToken(env));
      }
      return data.data.children
        .map((c) => c.data)
        .filter((d) => !d.over_18 && !d.stickied && !d.removed_by_category && d.author !== '[deleted]')
        .map((d) => mapRedditPost(d, group));
    });
  },
};
