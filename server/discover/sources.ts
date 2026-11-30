/**
 * Discover sources. Each one turns a list of phrases into raw posts.
 * Phrase matching is deliberately cheap and non-AI; judging happens in score.ts.
 */
import type { SourceType } from '../../src/types/index.ts';

export interface RawPost {
  id: string;
  source: SourceType;
  author: string;
  handle: string;
  community?: string;
  title?: string;
  text: string;
  url: string;
  createdAt: Date;
  /** Upvotes / likes / points */
  points: number;
  comments: number;
  /** The keyword this post was found with */
  matched: string;
}

export interface SourceResult {
  posts: RawPost[];
  state: 'ok' | 'not_configured' | 'error';
  message?: string;
}

export type Env = Record<string, string | undefined>;

const UA = 'SocialSamurai/0.1 (discover)';
const WEEK_S = 7 * 24 * 3600;
const TIMEOUT_MS = 12_000;

async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...init.headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 160)}` : ''}`);
  }
  return (await res.json()) as T;
}

const decodeEntities = (s: string) =>
  s
    .replace(/<p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#x2F;/g, '/')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .trim();

/** Run one search per keyword, keep going if some fail, and report the first error. */
async function perKeyword(keywords: string[], search: (k: string) => Promise<RawPost[]>): Promise<SourceResult> {
  const settled = await Promise.allSettled(keywords.map(search));
  const posts = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed.length === settled.length && failed.length > 0) {
    return { posts: [], state: 'error', message: String(failed[0].reason?.message ?? failed[0].reason) };
  }
  return { posts, state: 'ok', message: failed.length ? `${failed.length} of ${keywords.length} searches failed` : undefined };
}

/* ---------------------------------------------------------------- Hacker News */
interface HnHit {
  objectID: string;
  author: string;
  title?: string | null;
  story_title?: string | null;
  story_text?: string | null;
  comment_text?: string | null;
  url?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at_i: number;
  _tags: string[];
}

export async function searchHackerNews(keywords: string[]): Promise<SourceResult> {
  const since = Math.floor(Date.now() / 1000) - WEEK_S;
  return perKeyword(keywords, async (k) => {
    const q = new URLSearchParams({
      query: `"${k}"`,
      advancedSyntax: 'true',
      tags: '(story,comment)',
      numericFilters: `created_at_i>${since}`,
      hitsPerPage: '30',
    });
    const data = await getJson<{ hits: HnHit[] }>(`https://hn.algolia.com/api/v1/search_by_date?${q}`);
    return data.hits.map((h): RawPost => {
      const isComment = h._tags.includes('comment');
      const body = decodeEntities(h.comment_text ?? h.story_text ?? '');
      return {
        id: `hn_${h.objectID}`,
        source: 'hn',
        author: h.author,
        handle: h.author,
        community: isComment && h.story_title ? `on “${h.story_title}”` : 'Hacker News',
        title: isComment ? undefined : (h.title ?? undefined),
        text: isComment ? body : [h.title, body].filter(Boolean).join('\n\n'),
        url: `https://news.ycombinator.com/item?id=${h.objectID}`,
        createdAt: new Date(h.created_at_i * 1000),
        points: h.points ?? 0,
        comments: h.num_comments ?? 0,
        matched: k,
      };
    });
  });
}

/* --------------------------------------------------------------------- Reddit */
interface RedditChild {
  data: {
    id: string;
    name: string;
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
  };
}

let redditToken: { value: string; expires: number } | null = null;

async function redditAccessToken(id: string, secret: string): Promise<string> {
  if (redditToken && redditToken.expires > Date.now() + 60_000) return redditToken.value;
  const data = await getJson<{ access_token: string; expires_in: number }>('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  redditToken = { value: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

export async function searchReddit(keywords: string[], env: Env): Promise<SourceResult> {
  const id = env.REDDIT_CLIENT_ID;
  const secret = env.REDDIT_CLIENT_SECRET;
  if (!id || !secret) return { posts: [], state: 'not_configured', message: 'Add REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET to .env.local' };
  let token: string;
  try {
    token = await redditAccessToken(id, secret);
  } catch (e) {
    return { posts: [], state: 'error', message: `Reddit sign-in failed: ${(e as Error).message}` };
  }
  return perKeyword(keywords, async (k) => {
    const q = new URLSearchParams({ q: `"${k}"`, sort: 'new', t: 'week', limit: '25', type: 'link', raw_json: '1' });
    const data = await getJson<{ data: { children: RedditChild[] } }>(`https://oauth.reddit.com/search?${q}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return data.data.children
      .map((c) => c.data)
      .filter((d) => !d.over_18 && !d.stickied && d.author !== '[deleted]')
      .map(
        (d): RawPost => ({
          id: `rd_${d.id}`,
          source: 'reddit',
          author: d.author,
          handle: `u/${d.author}`,
          community: d.subreddit_name_prefixed,
          title: d.title,
          text: [d.title, d.selftext].filter(Boolean).join('\n\n'),
          url: `https://www.reddit.com${d.permalink}`,
          createdAt: new Date(d.created_utc * 1000),
          points: d.score,
          comments: d.num_comments,
          matched: k,
        })
      );
  });
}

/* -------------------------------------------------------------------------- X */
interface XSearch {
  data?: { id: string; text: string; author_id: string; created_at: string; public_metrics: { like_count: number; reply_count: number; retweet_count: number } }[];
  includes?: { users?: { id: string; name: string; username: string }[] };
}

export async function searchX(keywords: string[], env: Env): Promise<SourceResult> {
  const bearer = env.X_BEARER_TOKEN;
  if (!bearer) return { posts: [], state: 'not_configured', message: 'Add X_BEARER_TOKEN to .env.local' };
  return perKeyword(keywords, async (k) => {
    const q = new URLSearchParams({
      query: `"${k}" -is:retweet -is:reply lang:en`,
      max_results: '25',
      'tweet.fields': 'created_at,public_metrics,author_id',
      expansions: 'author_id',
      'user.fields': 'username,name',
    });
    const data = await getJson<XSearch>(`https://api.x.com/2/tweets/search/recent?${q}`, { headers: { Authorization: `Bearer ${bearer}` } });
    const users = new Map((data.includes?.users ?? []).map((u) => [u.id, u]));
    return (data.data ?? []).map((t): RawPost => {
      const u = users.get(t.author_id);
      return {
        id: `x_${t.id}`,
        source: 'x',
        author: u?.name ?? 'Unknown',
        handle: u ? `@${u.username}` : '',
        text: t.text,
        url: u ? `https://x.com/${u.username}/status/${t.id}` : `https://x.com/i/status/${t.id}`,
        createdAt: new Date(t.created_at),
        points: t.public_metrics.like_count + t.public_metrics.retweet_count,
        comments: t.public_metrics.reply_count,
        matched: k,
      };
    });
  });
}
