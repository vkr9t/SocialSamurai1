/** The collector (server/discover): the polite HTTP client, each source, and how Discover combines them. */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { dedupe, discover } from '../server/discover/index.ts';
import { configureHttp, getJson, HttpError, request, resetHttp } from '../server/discover/http.ts';
import { bluesky } from '../server/discover/sources/bluesky.ts';
import { reddit } from '../server/discover/sources/reddit.ts';
import { stackExchange } from '../server/discover/sources/stackexchange.ts';
import { x } from '../server/discover/sources/x.ts';
import { htmlToText } from '../server/discover/text.ts';
import type { RawPost } from '../server/discover/types.ts';

/* A scripted network: each call is recorded and answered by the first matching route. */
interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string;
}
type Route = (c: Call) => Response | undefined;
let calls: Call[] = [];
let routes: Route[] = [];
const realFetch = globalThis.fetch;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

beforeEach(() => {
  calls = [];
  routes = [];
  resetHttp();
  configureHttp({ gapScale: 0, backoffMs: 1, maxWaitMs: 200 });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const c: Call = { url: String(input), method: (init?.method ?? 'GET').toUpperCase(), headers: new Headers(init?.headers), body: String(init?.body ?? '') };
    calls.push(c);
    for (const r of routes) {
      const res = r(c);
      if (res) return res;
    }
    return new Response('no route', { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const now = Math.floor(Date.now() / 1000);

/* ------------------------------------------------------------- the HTTP client */

test('a 429 with Retry-After is waited out and retried', async () => {
  let n = 0;
  routes.push((c) => (c.url.includes('flaky') ? (++n === 1 ? new Response('slow down', { status: 429, headers: { 'retry-after': '0' } }) : json({ ok: true })) : undefined));
  assert.deepEqual(await getJson('https://api.example.test/flaky'), { ok: true });
  assert.equal(n, 2);
});

test('5xx errors are retried, then reported', async () => {
  routes.push(() => new Response('down', { status: 503, statusText: 'Service Unavailable' }));
  await assert.rejects(request('https://api.example.test/down', { retries: 2 }), (e: HttpError) => e.status === 503);
  assert.equal(calls.length, 3);
});

test('a long Retry-After fails fast and pauses that host', async () => {
  routes.push((c) => (c.url.includes('limited') ? new Response('', { status: 429, headers: { 'retry-after': '120' } }) : json({ ok: true })));
  await assert.rejects(request('https://slow.example.test/limited'), (e: HttpError) => e.status === 429 && /slow down/.test(e.message));
  // The next request to the same host doesn't even go out
  await assert.rejects(request('https://slow.example.test/other'), /rate limited/);
  assert.equal(calls.length, 1);
  // Other hosts are unaffected
  assert.deepEqual(await getJson('https://fine.example.test/x'), { ok: true });
});

test('"0 requests left" headers pause the host until the reset', async () => {
  routes.push(() => json({ ok: true }, 200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '300' }));
  await request('https://oauth.example.test/a');
  await assert.rejects(request('https://oauth.example.test/b'), /rate limited/);
});

test('cached GETs are not fetched twice', async () => {
  routes.push(() => json({ n: calls.length }));
  const a = await getJson('https://cache.example.test/q', { cacheMs: 60_000 });
  const b = await getJson('https://cache.example.test/q', { cacheMs: 60_000 });
  assert.deepEqual(a, b);
  assert.equal(calls.length, 1);
});

test('every request identifies itself with a User-Agent', async () => {
  routes.push(() => json({}));
  await request('https://ua.example.test/');
  assert.match(calls[0].headers.get('user-agent') ?? '', /SocialSamurai/);
});

/* ----------------------------------------------------------------------- text */

test('HTML becomes readable text; quoted blocks become "> " lines', () => {
  const t = htmlToText('<p>Is there a tool for &quot;invoices&quot;&#39;s?</p><blockquote><p>someone else said this</p></blockquote><ul><li>one</li><li>two</li></ul>Tom &amp; Jerry&nbsp;&#x1F600;');
  assert.match(t, /Is there a tool for "invoices"'s\?/);
  assert.match(t, /^> someone else said this$/m);
  assert.match(t, /• one\n\n?• two|• one\n• two/);
  assert.match(t, /Tom & Jerry 😀/);
});

/* -------------------------------------------------------------- Stack Exchange */

test('Stack Exchange: one request per site, phrases matched locally, closed questions dropped', async () => {
  routes.push((c) =>
    c.url.includes('api.stackexchange.com')
      ? json({
          items: [
            { question_id: 1, title: 'Looking for a tool to track invoices &amp; receipts', body: '<p>Any recommendations?</p>', link: 'https://softwarerecs.stackexchange.com/q/1', score: 3, answer_count: 1, creation_date: now - 3600, owner: { display_name: 'Ana &lt;3' } },
            { question_id: 2, title: 'Unrelated question', body: '<p>Nothing here</p>', link: 'https://x/q/2', score: 0, answer_count: 0, creation_date: now - 3600 },
            { question_id: 3, title: 'Looking for a tool (closed)', body: '', link: 'https://x/q/3', score: 0, answer_count: 0, creation_date: now - 3600, closed_date: now },
          ],
          quota_remaining: 250,
        })
      : undefined,
  );
  const r = await stackExchange.search(['looking for a tool', 'invoice software'], { STACKEXCHANGE_SITES: 'softwarerecs,webapps' });
  assert.equal(r.state, 'ok');
  assert.equal(calls.length, 2, 'one request per site, not per phrase');
  assert.ok(calls.every((c) => c.url.includes('filter=withbody') && c.url.includes('sort=creation')));
  // Same question id on both sites in this fake → two posts, one per site
  assert.equal(r.posts.length, 2);
  const p = r.posts[0];
  assert.equal(p.source, 'stackexchange');
  assert.equal(p.title, 'Looking for a tool to track invoices & receipts');
  assert.equal(p.author, 'Ana <3');
  assert.equal(p.community, 'Software Recommendations');
  assert.equal(p.matched, 'looking for a tool');
});

test('Stack Exchange: a nearly spent daily quota is reported', async () => {
  routes.push(() => json({ items: [], quota_remaining: 12 }));
  const r = await stackExchange.search(['anything'], { STACKEXCHANGE_SITES: 'softwarerecs' });
  assert.match(r.message ?? '', /12 requests left today/);
});

test('Stack Exchange: a throttled server gets a clear message', async () => {
  routes.push(() => json({ error_id: 502, error_name: 'throttle_violation', error_message: 'too many requests from this IP' }, 400));
  const r = await stackExchange.search(['anything'], { STACKEXCHANGE_SITES: 'softwarerecs' });
  assert.equal(r.state, 'error');
  assert.match(r.message ?? '', /STACKEXCHANGE_KEY/);
});

/* --------------------------------------------------------------------- Reddit */

const redditPost = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  data: { id, author: 'maker', subreddit_name_prefixed: 'r/SaaS', title, selftext: '', permalink: `/r/SaaS/comments/${id}/x/`, created_utc: now - 600, score: 4, num_comments: 2, over_18: false, stickied: false, ...extra },
});

test('Reddit: off without a client id', () => {
  assert.equal(reddit.configured({}), false);
  assert.equal(reddit.configured({ REDDIT_CLIENT_ID: 'abc' }), true);
});

test('Reddit: an installed app signs in with just the client id, and phrases share one OR-search', async () => {
  routes.push((c) => (c.url.includes('access_token') ? json({ access_token: 'tok-installed', expires_in: 3600 }) : undefined));
  routes.push((c) =>
    c.url.includes('oauth.reddit.com/search')
      ? json({ data: { children: [redditPost('a1', 'Any tool for invoicing?'), redditPost('a2', 'NSFW', { over_18: true }), redditPost('a3', 'Pinned', { stickied: true }), redditPost('a4', 'gone', { author: '[deleted]' })] } })
      : undefined,
  );
  const r = await reddit.search(['tool for invoicing', 'invoice app'], { REDDIT_CLIENT_ID: 'installed-id' });
  assert.equal(r.state, 'ok');
  const auth = calls.find((c) => c.url.includes('access_token'))!;
  assert.match(auth.body, /installed_client/);
  assert.equal(auth.headers.get('authorization'), `Basic ${Buffer.from('installed-id:').toString('base64')}`);
  const searches = calls.filter((c) => c.url.includes('/search?'));
  assert.equal(searches.length, 1, 'two phrases, one request');
  assert.equal(new URL(searches[0].url).searchParams.get('q'), '("tool for invoicing" OR "invoice app")');
  assert.equal(searches[0].headers.get('authorization'), 'Bearer tok-installed');
  assert.match(searches[0].headers.get('user-agent') ?? '', /^web:socialsamurai:/);
  assert.deepEqual(r.posts.map((p) => p.id), ['rd_a1']);
  assert.equal(r.posts[0].url, 'https://www.reddit.com/r/SaaS/comments/a1/x/');
});

test('Reddit: a script app uses client credentials; a rejected token is renewed once', async () => {
  let tokens = 0;
  routes.push((c) => (c.url.includes('access_token') ? json({ access_token: `tok-${++tokens}`, expires_in: 3600 }) : undefined));
  routes.push((c) => {
    if (!c.url.includes('oauth.reddit.com/search')) return undefined;
    return c.headers.get('authorization') === 'Bearer tok-1' ? new Response('expired', { status: 401 }) : json({ data: { children: [redditPost('b1', 'Looking for a CRM')] } });
  });
  const r = await reddit.search(['looking for a crm'], { REDDIT_CLIENT_ID: 'script-id', REDDIT_CLIENT_SECRET: 's3cret' });
  assert.equal(r.state, 'ok');
  assert.equal(r.posts.length, 1);
  assert.match(calls.find((c) => c.url.includes('access_token'))!.body, /client_credentials/);
  assert.equal(tokens, 2);
});

/* -------------------------------------------------------------------------- X */

test('X: phrases are grouped into one query and mapped to posts', async () => {
  routes.push((c) =>
    c.url.includes('api.x.com')
      ? json({
          data: [{ id: '99', text: 'is there a tool for social listening?', author_id: 'u1', created_at: new Date().toISOString(), public_metrics: { like_count: 3, reply_count: 2, retweet_count: 1 } }],
          includes: { users: [{ id: 'u1', name: 'Sam', username: 'sam' }] },
        })
      : undefined,
  );
  const r = await x.search(['social listening', 'brand monitoring', 'find customers'], { X_BEARER_TOKEN: 'bearer' });
  assert.equal(calls.length, 1);
  const q = new URL(calls[0].url).searchParams.get('query')!;
  assert.equal(q, '("social listening" OR "brand monitoring" OR "find customers") -is:retweet -is:reply lang:en');
  assert.equal(r.posts[0].url, 'https://x.com/sam/status/99');
  assert.equal(r.posts[0].points, 4);
  assert.equal(r.posts[0].matched, 'social listening');
});

/* -------------------------------------------------------------------- Bluesky */

test('Bluesky: signs in with the app password once, searches, and skips replies', async () => {
  routes.push((c) => (c.url.endsWith('createSession') ? json({ accessJwt: 'a.eyJleHAiOjk5OTk5OTk5OTl9.s', refreshJwt: 'r' }) : undefined));
  routes.push((c) =>
    c.url.includes('searchPosts')
      ? json({
          posts: [
            { uri: 'at://did:plc:1/app.bsky.feed.post/3kabc', author: { did: 'did:plc:1', handle: 'ana.bsky.social', displayName: 'Ana' }, record: { text: 'anyone know a tool for scheduling posts?', createdAt: new Date().toISOString() }, likeCount: 2, repostCount: 1, replyCount: 4, indexedAt: new Date().toISOString() },
            { uri: 'at://did:plc:2/app.bsky.feed.post/3kdef', author: { did: 'did:plc:2', handle: 'bo.bsky.social' }, record: { text: 'reply about a tool for scheduling posts', reply: {} }, indexedAt: new Date().toISOString() },
          ],
        })
      : undefined,
  );
  const env = { BLUESKY_HANDLE: 'me.bsky.social', BLUESKY_APP_PASSWORD: 'xxxx-xxxx-xxxx-xxxx' };
  const r = await bluesky.search(['tool for scheduling', 'scheduling posts'], env);
  assert.equal(r.state, 'ok');
  assert.equal(calls.filter((c) => c.url.endsWith('createSession')).length, 1, 'one sign-in for both searches');
  const login = calls.find((c) => c.url.endsWith('createSession'))!;
  assert.deepEqual(JSON.parse(login.body), { identifier: 'me.bsky.social', password: 'xxxx-xxxx-xxxx-xxxx' });
  assert.ok(calls.filter((c) => c.url.includes('searchPosts')).every((c) => c.headers.get('authorization')?.startsWith('Bearer a.')));
  assert.equal(r.posts.length, 2, 'the original post, once per phrase (deduplicated later)');
  assert.ok(r.posts.every((p) => p.id === 'bs_3kabc'));
  assert.equal(r.posts[0].url, 'https://bsky.app/profile/ana.bsky.social/post/3kabc');
  assert.equal(r.posts[0].handle, '@ana.bsky.social');
});

test('Bluesky: a wrong app password is reported as a sign-in failure', async () => {
  routes.push((c) => (c.url.endsWith('createSession') ? json({ error: 'AuthenticationRequired', message: 'Invalid identifier or password' }, 401) : undefined));
  const r = await bluesky.search(['anything'], { BLUESKY_HANDLE: 'wrong.bsky.social', BLUESKY_APP_PASSWORD: 'nope' });
  assert.equal(r.state, 'error');
  assert.match(r.message ?? '', /Bluesky sign-in failed/);
});

/* -------------------------------------------------------------------- Discover */

const post = (id: string, text: string, extra: Partial<RawPost> = {}): RawPost => ({
  id,
  source: 'reddit',
  author: 'a',
  handle: 'u/a',
  text,
  url: `https://example.test/${id}`,
  createdAt: new Date(),
  points: 1,
  comments: 0,
  matched: 'x',
  ...extra,
});

test('duplicates are dropped: same id, same link, or the same text cross-posted (most engaged copy kept)', () => {
  const long = 'Looking for a tool that finds conversations about my product on social media sites every day';
  const kept = dedupe([
    post('1', 'first one, a short post'),
    post('1', 'first one, a short post'),
    post('2', 'another', { url: 'https://example.test/1' }),
    post('3', long, { points: 2 }),
    post('4', `${long}!`, { points: 40, comments: 5, community: 'r/other' }),
    post('5', 'unique post'),
  ]);
  assert.deepEqual(kept.map((p) => p.id).sort(), ['1', '4', '5']);
});

test('Discover: sources that are off say how to switch on, without any request; the rest are scored together', async () => {
  routes.push((c) =>
    c.url.includes('hn.algolia.com')
      ? json({ hits: [{ objectID: '7', author: 'pg', title: null, story_title: 'Ask HN', comment_text: '<p>Is there a tool for social listening that founders actually use?</p>', created_at_i: now - 1800, _tags: ['comment'], points: 0, num_comments: 0 }] })
      : c.url.includes('api.stackexchange.com')
        ? json({ items: [] })
        : undefined,
  );
  const res = await discover({ keywords: ['social listening'], profile: { product: 'social listening for founders', audience: 'founders' } }, { STACKEXCHANGE_SITES: 'softwarerecs' });
  const by = Object.fromEntries(res.sources.map((s) => [s.source, s]));
  for (const s of ['reddit', 'x', 'bluesky'] as const) {
    assert.equal(by[s].state, 'not_configured');
    assert.ok(by[s].message && by[s].message.length > 20, `${s} explains how to switch it on`);
  }
  assert.ok(!calls.some((c) => /reddit|api\.x\.com|bsky/.test(c.url)), 'no requests to sources that are off');
  assert.equal(by.hn.state, 'ok');
  assert.equal(by.hn.found, 1);
  assert.equal(res.opportunities[0].platform, 'hn');
  assert.equal(res.opportunities[0].intent, 'Asking for a tool');
});
