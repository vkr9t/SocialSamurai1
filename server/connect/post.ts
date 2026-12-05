/**
 * Posting a reply, and taking it down again, on each platform.
 *
 * Posts are never retried automatically: a timeout may still have posted, and a second try would post
 * twice. When we can't tell whether a post went out, the error says so ('uncertain').
 *
 * - X: POST /2/tweets as a reply. Since February 2026 X only accepts API replies when the post's author
 *   mentioned or quoted you; anything else comes back as 'x_reply_restricted' so the app can open X with
 *   the reply ready instead.
 * - Reddit: /api/comment on the post (or comment) being answered.
 * - Bluesky: a post record with reply refs (root + parent, so it threads correctly) and rich-text facets
 *   (links, #tags and @mentions become clickable).
 */
import { getJson, HttpError, request } from '../discover/http.ts';
import { redditUserAgent } from '../discover/sources/reddit.ts';
import type { Env } from '../discover/types.ts';
import { ApiError, type Access } from './tokens.ts';

export interface Posted {
  /** The platform's id for the reply (tweet id, t1_ name, at:// uri) */
  id: string;
  url: string;
}

/* ------------------------------------------------------------------ targets */

export type ReplyTarget =
  | { platform: 'x'; tweetId: string; url?: string }
  | { platform: 'reddit'; thing: string; url?: string }
  | { platform: 'bluesky'; actor: string; rkey: string; url?: string };

const HANDLE_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const DID_RE = /^did:(plc|web):[a-z0-9._:%-]{1,200}$/i;

/** What a reply answers, from the conversation's feed id and link. Null when it can't be told. */
export function parseTarget(platform: string, t: { id?: string; url?: string }): ReplyTarget | null {
  const id = typeof t.id === 'string' ? t.id : '';
  const url = typeof t.url === 'string' && t.url.length < 500 ? t.url : '';
  if (platform === 'x') {
    const tweetId = /^x_(\d{1,25})$/.exec(id)?.[1] ?? /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^/]+\/status\/(\d{1,25})(?:[/?#].*)?$/i.exec(url)?.[1];
    return tweetId ? { platform: 'x', tweetId, url: url || undefined } : null;
  }
  if (platform === 'reddit') {
    const m = /^https:\/\/(?:www\.|old\.|new\.)?reddit\.com\/r\/[\w]+\/comments\/([a-z0-9]{1,12})(?:\/[^/?#]*(?:\/([a-z0-9]{1,12}))?)?\/?(?:[?#].*)?$/i.exec(url);
    if (m) return { platform: 'reddit', thing: m[2] ? `t1_${m[2].toLowerCase()}` : `t3_${m[1].toLowerCase()}`, url };
    const post = /^rd_([a-z0-9]{1,12})$/i.exec(id)?.[1];
    return post ? { platform: 'reddit', thing: `t3_${post.toLowerCase()}`, url: url || undefined } : null;
  }
  if (platform === 'bluesky') {
    const m = /^https:\/\/bsky\.app\/profile\/([^/?#]+)\/post\/([a-z0-9]{1,64})\/?$/i.exec(url);
    if (!m) return null;
    const actor = decodeURIComponent(m[1]);
    return HANDLE_RE.test(actor) || DID_RE.test(actor) ? { platform: 'bluesky', actor, rkey: m[2], url } : null;
  }
  return null;
}

/* ------------------------------------------------------------- error mapping */

const retryText = (ms?: number) => (ms ? ` — try again in ${ms >= 90_000 ? `${Math.ceil(ms / 60_000)} minutes` : `${Math.max(1, Math.ceil(ms / 1000))} seconds`}` : ' — try again later');

/** The useful part of an error body: X's "detail", an XRPC "message", or the raw text. */
const detail = (m: string) =>
  (/"detail"\s*:\s*"([^"]{1,200})/.exec(m)?.[1] ?? /"message"\s*:\s*"([^"]{1,200})/.exec(m)?.[1] ?? m.replace(/^\d+\s*[^—]*—\s*/, '')).slice(0, 200);

/** Failures every platform shares: rate limits, timeouts, outages. */
function common(name: string, e: HttpError): ApiError | null {
  if (e.status === 429) return new ApiError(429, `${name}’s posting limit was reached${retryText(e.retryAfter)}.`, 'rate_limited', e.retryAfter);
  if (e.status === 0) return new ApiError(504, `${name} didn’t answer in time. The reply may still have gone out — check ${name} before trying again.`, 'uncertain');
  if (e.status >= 500) return new ApiError(502, `${name} had a problem. The reply may still have gone out — check ${name} before trying again.`, 'uncertain');
  return null;
}

function xError(e: unknown): unknown {
  if (!(e instanceof HttpError) || e.status === 401) return e; // 401: the tokens layer renews and retries
  const m = e.message;
  if (e.status === 403 && /mentioned|engaged|quoted|Reply to this conversation is not allowed/i.test(m)) {
    return new ApiError(403, 'X only lets apps post a reply when the author mentioned or quoted you. Open X with your reply ready and post it there.', 'x_reply_restricted');
  }
  if (e.status === 403 && /duplicate/i.test(m)) return new ApiError(409, 'X turned this down as a duplicate of something you already posted.', 'duplicate');
  if (e.status === 402 || /CreditsDepleted|client-not-enrolled|usage cap/i.test(m)) {
    return new ApiError(402, 'The X app on this server can’t post right now (its API access or credits ran out).', 'platform_refused');
  }
  if (e.status === 404) return new ApiError(410, 'That post is gone (deleted, or hidden from you).', 'gone');
  return common('X', e) ?? new ApiError(422, `X refused the post: ${detail(m)}`, 'platform_refused');
}

function redditHttpError(e: unknown): unknown {
  if (!(e instanceof HttpError) || e.status === 401) return e;
  if (e.status === 403) return new ApiError(403, 'Reddit refused the comment — the subreddit may be restricted, or you may be banned there.', 'platform_refused');
  if (e.status === 404) return new ApiError(410, 'That Reddit post is gone.', 'gone');
  return common('Reddit', e) ?? new ApiError(422, `Reddit refused the comment: ${detail(e.message)}`, 'platform_refused');
}

/** Reddit reports most refusals as 200 + json.errors: [code, message, field]. */
function redditRefusal([code, message]: [string, string?, string?]): Error {
  const msg = message ?? code;
  switch (code) {
    case 'RATELIMIT': {
      const mins = /(\d+)\s*minute/i.exec(msg)?.[1];
      const secs = /(\d+)\s*second/i.exec(msg)?.[1];
      const ms = mins ? Number(mins) * 60_000 : secs ? Number(secs) * 1000 : undefined;
      return new ApiError(429, `Reddit asked you to slow down${retryText(ms)}.`, 'rate_limited', ms);
    }
    case 'THREAD_LOCKED':
      return new ApiError(409, 'This thread is locked — Reddit doesn’t allow new comments.', 'closed');
    case 'TOO_OLD':
      return new ApiError(409, 'This thread is archived — Reddit doesn’t allow new comments.', 'closed');
    case 'DELETED_LINK':
    case 'DELETED_COMMENT':
    case 'NO_THING_ID':
      return new ApiError(410, 'That Reddit post is gone (deleted or removed).', 'gone');
    case 'USER_REQUIRED':
      return new HttpError(401, 'USER_REQUIRED');
    case 'TOO_LONG':
      return new ApiError(400, 'Too long for Reddit.', 'too_long');
    default:
      return new ApiError(422, `Reddit refused the comment: ${msg}`, 'platform_refused');
  }
}

function blueskyError(e: unknown): unknown {
  if (!(e instanceof HttpError)) return e;
  if (e.status === 401 || (e.status === 400 && /ExpiredToken|InvalidToken/.test(e.message))) return e;
  return common('Bluesky', e) ?? new ApiError(422, `Bluesky refused the post: ${detail(e.message)}`, 'platform_refused');
}

/* ----------------------------------------------------------------------- X */

async function postX(a: Access, text: string, t: Extract<ReplyTarget, { platform: 'x' }>): Promise<Posted> {
  const r = await getJson<{ data?: { id?: string } }>('https://api.x.com/2/tweets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, reply: { in_reply_to_tweet_id: t.tweetId } }),
    retries: 0,
    user: true,
  }).catch((e) => {
    throw xError(e);
  });
  if (!r.data?.id) throw new ApiError(502, 'X didn’t confirm the post. Check X before trying again.', 'uncertain');
  return { id: r.data.id, url: `https://x.com/${a.handle.replace(/^@/, '')}/status/${r.data.id}` };
}

/* ------------------------------------------------------------------ Reddit */

interface RedditCommentReply {
  json?: {
    errors?: [string, string?, string?][];
    data?: { things?: { kind?: string; data?: { id?: string; name?: string; permalink?: string } }[] };
  };
}

async function postReddit(env: Env, a: Access, text: string, t: Extract<ReplyTarget, { platform: 'reddit' }>): Promise<Posted> {
  const r = await getJson<RedditCommentReply>('https://oauth.reddit.com/api/comment?raw_json=1', {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': redditUserAgent(env) },
    body: new URLSearchParams({ api_type: 'json', thing_id: t.thing, text }).toString(),
    retries: 0,
    user: true,
  }).catch((e) => {
    throw redditHttpError(e);
  });
  const errors = r.json?.errors ?? [];
  if (errors.length) throw redditRefusal(errors[0]);
  const c = r.json?.data?.things?.[0]?.data;
  if (!c?.id) throw new ApiError(502, 'Reddit didn’t confirm the comment. Check the thread before trying again.', 'uncertain');
  const base = t.url ? t.url.replace(/[?#].*$/, '').replace(/\/?$/, '/') : '';
  const url = c.permalink ? `https://www.reddit.com${c.permalink}` : base ? `${base}${c.id}/` : `https://www.reddit.com/comments/${t.thing.slice(3)}/_/${c.id}/`;
  return { id: c.name ?? `t1_${c.id}`, url };
}

/* ----------------------------------------------------------------- Bluesky */

const PUBLIC_API = 'https://public.api.bsky.app';

interface StrongRef {
  uri: string;
  cid: string;
}

async function resolveDid(actor: string): Promise<string> {
  if (actor.startsWith('did:')) return actor;
  const r = await getJson<{ did?: string }>(`${PUBLIC_API}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(actor)}`, { retries: 1, cacheMs: 10 * 60_000 });
  if (!r.did || !DID_RE.test(r.did)) throw new ApiError(410, 'That Bluesky account couldn’t be found.', 'gone');
  return r.did;
}

/** Root and parent of the reply: the post being answered, and the top of its thread. */
async function replyRefs(t: Extract<ReplyTarget, { platform: 'bluesky' }>): Promise<{ root: StrongRef; parent: StrongRef }> {
  const did = await resolveDid(t.actor).catch((e) => {
    throw e instanceof ApiError ? e : new ApiError(410, 'That Bluesky account couldn’t be found.', 'gone');
  });
  const uri = `at://${did}/app.bsky.feed.post/${t.rkey}`;
  const r = await getJson<{ posts?: { uri: string; cid: string; record?: { reply?: { root?: Partial<StrongRef> } } }[] }>(
    `${PUBLIC_API}/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`,
    { retries: 1 },
  );
  const p = r.posts?.[0];
  if (!p?.cid) throw new ApiError(410, 'That Bluesky post is gone (deleted, or hidden).', 'gone');
  const parent = { uri: p.uri, cid: p.cid };
  const root = p.record?.reply?.root;
  return { root: root?.uri && root.cid ? { uri: root.uri, cid: root.cid } : parent, parent };
}

export interface Facet {
  index: { byteStart: number; byteEnd: number };
  features: ({ $type: 'app.bsky.richtext.facet#link'; uri: string } | { $type: 'app.bsky.richtext.facet#tag'; tag: string } | { $type: 'app.bsky.richtext.facet#mention'; did: string })[];
}

/** Links, #tags and @mentions as Bluesky facets (byte ranges in the UTF-8 text). */
export async function facets(text: string, resolve: (handle: string) => Promise<string> = resolveDid): Promise<Facet[]> {
  const enc = new TextEncoder();
  const bytes = (i: number) => enc.encode(text.slice(0, i)).length;
  const out: Facet[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`]+/g)) {
    const uri = m[0].replace(/[.,!?;:)\]}'"]+$/, '');
    out.push({ index: { byteStart: bytes(m.index), byteEnd: bytes(m.index + uri.length) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri }] });
  }
  for (const m of text.matchAll(/(^|\s)#([^\s#.,!?;:()[\]{}'"]{1,64})/gu)) {
    const tag = m[2];
    if (/^\d+$/.test(tag)) continue;
    const start = m.index + m[1].length;
    out.push({ index: { byteStart: bytes(start), byteEnd: bytes(start + 1 + tag.length) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag }] });
  }
  const mentions = [...text.matchAll(/(^|[\s(])@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)/gi)].slice(0, 5);
  for (const m of mentions) {
    const handle = m[2];
    const did = await resolve(handle).catch(() => null);
    if (!did) continue;
    const start = m.index + m[1].length;
    out.push({ index: { byteStart: bytes(start), byteEnd: bytes(start + 1 + handle.length) }, features: [{ $type: 'app.bsky.richtext.facet#mention', did }] });
  }
  return out.sort((x, y) => x.index.byteStart - y.index.byteStart);
}

async function postBluesky(a: Extract<Access, { platform: 'bluesky' }>, text: string, t: Extract<ReplyTarget, { platform: 'bluesky' }>): Promise<Posted> {
  const reply = await replyRefs(t);
  const rich = await facets(text);
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), reply, ...(rich.length && { facets: rich }) };
  const r = await getJson<{ uri?: string; cid?: string }>(`${a.service}/xrpc/com.atproto.repo.createRecord`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ repo: a.did, collection: 'app.bsky.feed.post', record }),
    retries: 0,
    user: true,
  }).catch((e) => {
    throw blueskyError(e);
  });
  if (!r.uri) throw new ApiError(502, 'Bluesky didn’t confirm the post. Check Bluesky before trying again.', 'uncertain');
  return { id: r.uri, url: `https://bsky.app/profile/${a.handle.replace(/^@/, '')}/post/${r.uri.split('/').pop()}` };
}

/* ------------------------------------------------------------------ dispatch */

export function postReply(env: Env, a: Access, text: string, target: ReplyTarget): Promise<Posted> {
  if (target.platform === 'x' && a.platform === 'x') return postX(a, text, target);
  if (target.platform === 'reddit' && a.platform === 'reddit') return postReddit(env, a, text, target);
  if (target.platform === 'bluesky' && a.platform === 'bluesky') return postBluesky(a, text, target);
  throw new ApiError(400, 'That account can’t post there.', 'bad_request');
}

/* ------------------------------------------------------------ new posts */

/** A post of your own (not a reply): what the scheduler sends. */
export interface NewPost {
  text: string;
  /** Reddit: the title, and the subreddit to post in (empty: your own profile, u/you) */
  title?: string;
  community?: string;
}

async function newX(a: Access, text: string): Promise<Posted> {
  const r = await getJson<{ data?: { id?: string } }>('https://api.x.com/2/tweets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    retries: 0,
    user: true,
  }).catch((e) => {
    throw xError(e);
  });
  if (!r.data?.id) throw new ApiError(502, 'X didn’t confirm the post. Check X before trying again.', 'uncertain');
  return { id: r.data.id, url: `https://x.com/${a.handle.replace(/^@/, '')}/status/${r.data.id}` };
}

/** Reddit's refusals for a new post, on top of the ones comments share. */
function redditSubmitRefusal(err: [string, string?, string?], sr: string): Error {
  const [code, message] = err;
  switch (code) {
    case 'SUBREDDIT_NOEXIST':
      return new ApiError(422, `r/${sr} doesn’t exist.`, 'platform_refused');
    case 'SUBREDDIT_NOTALLOWED':
    case 'SUBREDDIT_REQUIRED':
      return new ApiError(403, `You’re not allowed to post in r/${sr}.`, 'platform_refused');
    case 'NO_SELFS':
      return new ApiError(422, `r/${sr} doesn’t allow text posts.`, 'platform_refused');
    case 'NO_TEXT':
      return new ApiError(400, 'Reddit needs a title for the post.', 'bad_request');
    case 'ALREADY_SUB':
      return new ApiError(409, 'That was already posted there.', 'duplicate');
    default: {
      const e = redditRefusal(err);
      return e instanceof ApiError && e.code === 'platform_refused' ? new ApiError(422, `Reddit refused the post: ${message ?? code}`, 'platform_refused') : e;
    }
  }
}

async function newReddit(env: Env, a: Access, p: NewPost): Promise<Posted> {
  const name = a.handle.replace(/^u\//, '');
  const sr = p.community?.replace(/^\/?r\//i, '') || `u_${name}`;
  if (!/^[A-Za-z0-9_]{2,24}$/.test(sr)) throw new ApiError(400, 'That subreddit name isn’t valid.', 'bad_request');
  const title = (p.title ?? '').trim();
  if (!title) throw new ApiError(400, 'Reddit posts need a title.', 'bad_request');
  const r = await getJson<{ json?: { errors?: [string, string?, string?][]; data?: { id?: string; name?: string; url?: string } } }>('https://oauth.reddit.com/api/submit?raw_json=1', {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': redditUserAgent(env) },
    body: new URLSearchParams({ api_type: 'json', kind: 'self', sr, title: title.slice(0, 300), text: p.text, resubmit: 'true', sendreplies: 'true' }).toString(),
    retries: 0,
    user: true,
  }).catch((e) => {
    throw redditHttpError(e);
  });
  const errors = r.json?.errors ?? [];
  if (errors.length) throw redditSubmitRefusal(errors[0], sr);
  const d = r.json?.data;
  if (!d?.id) throw new ApiError(502, 'Reddit didn’t confirm the post. Check Reddit before trying again.', 'uncertain');
  return { id: d.name ?? `t3_${d.id}`, url: d.url && /^https:\/\/(www\.)?reddit\.com\//.test(d.url) ? d.url : `https://www.reddit.com/comments/${d.id}/` };
}

async function newBluesky(a: Extract<Access, { platform: 'bluesky' }>, text: string): Promise<Posted> {
  const rich = await facets(text);
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), ...(rich.length && { facets: rich }) };
  const r = await getJson<{ uri?: string }>(`${a.service}/xrpc/com.atproto.repo.createRecord`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ repo: a.did, collection: 'app.bsky.feed.post', record }),
    retries: 0,
    user: true,
  }).catch((e) => {
    throw blueskyError(e);
  });
  if (!r.uri) throw new ApiError(502, 'Bluesky didn’t confirm the post. Check Bluesky before trying again.', 'uncertain');
  return { id: r.uri, url: `https://bsky.app/profile/${a.handle.replace(/^@/, '')}/post/${r.uri.split('/').pop()}` };
}

/** Publishes a post of your own on the account's platform. Never retried (see the top of this file). */
export function postNew(env: Env, a: Access, p: NewPost): Promise<Posted> {
  if (a.platform === 'x') return newX(a, p.text);
  if (a.platform === 'reddit') return newReddit(env, a, p);
  if (a.platform === 'bluesky') return newBluesky(a, p.text);
  throw new ApiError(400, 'That account can’t post.', 'bad_request');
}

/** Takes a posted reply down. Already gone counts as done. */
export async function removeReply(env: Env, a: Access, id: string): Promise<void> {
  const gone = (e: unknown) => {
    if (e instanceof HttpError && (e.status === 404 || e.status === 410)) return;
    if (e instanceof HttpError && e.status === 401) throw e;
    throw e instanceof HttpError ? new ApiError(e.status >= 500 || e.status === 0 ? 502 : 422, `Couldn’t remove it: ${detail(e.message)}`, 'platform_refused') : e;
  };
  if (a.platform === 'x') {
    if (!/^\d{1,25}$/.test(id)) throw new ApiError(400, 'Not an X post id.', 'bad_request');
    await request(`https://api.x.com/2/tweets/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${a.token}` }, retries: 0, user: true }).catch(gone);
    return;
  }
  if (a.platform === 'reddit') {
    if (!/^t1_[a-z0-9]{1,12}$/.test(id)) throw new ApiError(400, 'Not a Reddit comment id.', 'bad_request');
    await request('https://oauth.reddit.com/api/del', {
      method: 'POST',
      headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': redditUserAgent(env) },
      body: new URLSearchParams({ id }).toString(),
      retries: 0,
      user: true,
    }).catch(gone);
    return;
  }
  if (a.platform !== 'bluesky') throw new ApiError(400, 'That account can’t remove it.', 'bad_request');
  const m = /^at:\/\/(did:[^/]+)\/app\.bsky\.feed\.post\/([a-z0-9]{1,64})$/i.exec(id);
  if (!m || m[1] !== a.did) throw new ApiError(400, 'Not one of your Bluesky posts.', 'bad_request');
  await request(`${a.service}/xrpc/com.atproto.repo.deleteRecord`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ repo: a.did, collection: 'app.bsky.feed.post', rkey: m[2] }),
    retries: 0,
    user: true,
  }).catch(gone);
}
