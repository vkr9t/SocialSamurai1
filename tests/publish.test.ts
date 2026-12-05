/** Publishing approved replies (server/connect): tokens that renew themselves, posting, the log, removal. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';
import { open, seal, secretLabel } from '../server/connect/crypto.ts';
import { check, connectBluesky } from '../server/connect/flow.ts';
import { facets, parseTarget } from '../server/connect/post.ts';
import { publications, publish, removePublication, resetPublishMemory } from '../server/connect/publish.ts';
import { configureHttp, resetHttp } from '../server/discover/http.ts';
import { graphemeLength, measure, xLength } from '../src/lib/textLength.ts';

const KEY = randomBytes(32);
const env: Record<string, string> = {
  CONNECT_ENCRYPTION_KEY: KEY.toString('base64'),
  VITE_SUPABASE_URL: 'https://db.example.test',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  X_CLIENT_ID: 'x-client',
  X_CLIENT_SECRET: 'x-secret',
  REDDIT_CLIENT_ID: 'rd-client',
  REDDIT_CLIENT_SECRET: 'rd-secret',
};
const user = { id: '11111111-1111-1111-1111-111111111111', jwt: 'user.jwt.token' };

type Row = Record<string, unknown>;
interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string;
}
let calls: Call[] = [];
let routes: ((c: Call) => Response | undefined)[] = [];
let db: Record<string, Row[]> = {};
/** Simulate a database without the latest migration */
let missingTables = new Set<string>();
let missingColumns = false;
const realFetch = globalThis.fetch;
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...headers } });
const NEW_COLUMNS = ['status', 'last_error', 'last_used_at', 'display_name', 'avatar_url'];

/** A small stand-in for Supabase's REST API (PostgREST): filters, upsert, insert, update, delete. */
function rest(c: Call): Response | undefined {
  const u = new URL(c.url);
  const m = /^\/rest\/v1\/(\w+)$/.exec(u.pathname);
  if (u.origin !== 'https://db.example.test' || !m) return undefined;
  assert.equal(c.headers.get('authorization'), `Bearer ${user.jwt}`, 'the database is used as the signed-in user');
  const table = m[1];
  if (missingTables.has(table)) return json({ code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }, 404);
  const rows = (db[table] ??= []);
  const filters = [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'on_conflict', 'columns'].includes(k)).map(([k, v]) => [k, v.replace(/^eq\./, '')] as const);
  const match = (r: Row) => filters.every(([k, v]) => String(r[k]) === v);
  const one = c.headers.get('accept')?.includes('vnd.pgrst.object');
  const wantsRows = (c.headers.get('prefer') ?? '').includes('return=representation');
  const reply = (list: Row[], status = 200) => (one ? json(list[0] ?? null, status) : json(list, status));
  const badColumn = (r: Row) => missingColumns && table === 'connections' && NEW_COLUMNS.some((k) => k in r);
  const columnError = () => json({ code: 'PGRST204', message: "Could not find the 'avatar_url' column of 'connections' in the schema cache" }, 400);
  if (c.method === 'GET') {
    let list = rows.filter(match);
    if (u.searchParams.get('order')?.endsWith('.desc')) list = [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const limit = Number(u.searchParams.get('limit'));
    return reply(limit ? list.slice(0, limit) : list);
  }
  if (c.method === 'POST') {
    const body = JSON.parse(c.body) as Row | Row[];
    const incoming = Array.isArray(body) ? body : [body];
    if (incoming.some(badColumn)) return columnError();
    const out: Row[] = [];
    for (const r of incoming) {
      const now = new Date(Date.now() + out.length).toISOString();
      if (table === 'connections') {
        db.connections = rows.filter((x) => !(x.user_id === r.user_id && x.platform === r.platform));
        const row = { status: missingColumns ? undefined : 'active', ...r, created_at: '2026-12-03T10:00:00Z', updated_at: now };
        db.connections.push(row);
        out.push(row);
      } else {
        if (rows.some((x) => x.user_id === r.user_id && x.idempotency_key === r.idempotency_key)) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
        const row = { id: randomUUID(), created_at: now, updated_at: now, external_id: null, url: null, via: null, error: null, posted_at: null, ...r };
        rows.push(row);
        out.push(row);
      }
    }
    return wantsRows ? reply(out, 201) : new Response(null, { status: 201 });
  }
  if (c.method === 'PATCH') {
    const patch = JSON.parse(c.body) as Row;
    if (badColumn(patch)) return columnError();
    const hit = rows.filter(match);
    for (const r of hit) Object.assign(r, patch, { updated_at: new Date().toISOString() });
    return wantsRows ? reply(hit) : new Response(null, { status: 204 });
  }
  if (c.method === 'DELETE') {
    db[table] = rows.filter((r) => !match(r));
    return new Response(null, { status: 204 });
  }
  return undefined;
}

beforeEach(() => {
  calls = [];
  routes = [rest];
  db = { connections: [], publications: [] };
  missingTables = new Set();
  missingColumns = false;
  resetHttp();
  resetPublishMemory();
  configureHttp({ gapScale: 0, backoffMs: 1, maxWaitMs: 200 });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const c: Call = {
      url: req ? req.url : String(input),
      method: (init?.method ?? req?.method ?? 'GET').toUpperCase(),
      headers: new Headers(init?.headers ?? req?.headers),
      body: init?.body ? String(init.body) : req ? await req.text() : '',
    };
    calls.push(c);
    for (const r of routes) {
      const res = r(c);
      if (res) return res;
    }
    return new Response('no route', { status: 404 });
  }) as typeof fetch;
});
afterEach(async () => {
  // Let background writes (last used, …) finish against the stand-in
  await new Promise((r) => setTimeout(r, 10));
  globalThis.fetch = realFetch;
});

/** A connected account, as the callback would have saved it */
function connect(platform: 'x' | 'reddit' | 'bluesky', secret: unknown, extra: Row = {}, key = KEY) {
  const handle = platform === 'x' ? '@founder' : platform === 'reddit' ? 'u/founder' : '@founder.bsky.social';
  db.connections.push({ user_id: user.id, platform, handle, external_id: '42', secret: seal(secret, key, secretLabel(user.id, platform)), scopes: null, expires_at: null, created_at: '2026-12-03T10:00:00Z', status: 'active', ...extra });
}
const freshX = () => ({ access: 'AT', refresh: 'RT', expiresAt: Date.now() + 3600_000 });
const xReply = (over: Row = {}) => ({ platform: 'x', opportunityId: 'x_123', target: { id: 'x_123', url: 'https://x.com/someone/status/123' }, text: 'Hey @founder — here is how we handle this.', key: 'k-x-0001', ...over });
const tweets = () => calls.filter((c) => c.url === 'https://api.x.com/2/tweets' && c.method === 'POST');
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

/* ------------------------------------------------------------------- text length */

test('length: X counts links as 23, emoji and CJK as 2; Bluesky counts graphemes', () => {
  assert.equal(xLength('hello'), 5);
  assert.equal(xLength('see https://example.com/a/very/long/path?with=query'), 4 + 23);
  assert.equal(xLength('docs at socialsamurai.dev.'), 'docs at '.length + 23 + 1);
  assert.equal(xLength('日本'), 4);
  assert.equal(xLength('👩‍👩‍👧‍👦'), 2, 'one emoji, however many code points');
  assert.equal(graphemeLength('👩‍👩‍👧‍👦 hi'), 4);
  assert.equal(measure('x', 'a'.repeat(281)).fits, false);
  assert.equal(measure('x', `${'a'.repeat(250)} https://example.com/${'b'.repeat(100)}`).fits, true, 'a long link still counts 23');
});

/* ------------------------------------------------------------------------ targets */

test('targets: replies need a real post — X status ids, Reddit posts or comments, Bluesky post links', () => {
  assert.deepEqual(parseTarget('x', { id: 'x_123' }), { platform: 'x', tweetId: '123', url: undefined });
  assert.equal(parseTarget('x', { url: 'https://twitter.com/a/status/987?s=20' })?.platform, 'x');
  assert.equal(parseTarget('x', { url: 'https://evil.example/status/1' }), null);
  assert.equal((parseTarget('reddit', { url: 'https://www.reddit.com/r/SaaS/comments/abc12/some_title/' }) as { thing: string }).thing, 't3_abc12');
  assert.equal((parseTarget('reddit', { url: 'https://www.reddit.com/r/SaaS/comments/abc12/some_title/def34/' }) as { thing: string }).thing, 't1_def34');
  assert.equal((parseTarget('reddit', { id: 'rd_abc12' }) as { thing: string }).thing, 't3_abc12');
  assert.deepEqual(parseTarget('bluesky', { url: 'https://bsky.app/profile/alice.bsky.social/post/3kxyz2abc' }), { platform: 'bluesky', actor: 'alice.bsky.social', rkey: '3kxyz2abc', url: 'https://bsky.app/profile/alice.bsky.social/post/3kxyz2abc' });
  assert.equal(parseTarget('bluesky', { url: 'https://bsky.app/profile/..%2F..%2Fetc/post/abc' }), null);
  assert.equal(parseTarget('hn', { id: 'hn_1' }), null);
});

/* ----------------------------------------------------------------------------- X */

test('X: a reply goes out as the connected account, and is logged with its link', async () => {
  connect('x', freshX());
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: '999', text: 'ok' } }, 201) : undefined));
  const p = await publish(env, user, xReply());
  assert.equal(p.status, 'posted');
  assert.equal(p.url, 'https://x.com/founder/status/999');
  assert.equal(p.via, '@founder');
  const call = tweets()[0];
  assert.equal(call.headers.get('authorization'), 'Bearer AT');
  assert.deepEqual(JSON.parse(call.body), { text: xReply().text, reply: { in_reply_to_tweet_id: '123' } });
  const row = db.publications[0];
  assert.equal(row.status, 'posted');
  assert.equal(row.external_id, '999');
  assert.equal(row.opportunity_id, 'x_123');
});

test('X: the same key never posts twice — double clicks and retries get the first result', async () => {
  connect('x', freshX());
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: '999' } }, 201) : undefined));
  const [a, b] = await Promise.allSettled([publish(env, user, xReply()), publish(env, user, xReply())]);
  const again = await publish(env, user, xReply());
  assert.equal(tweets().length, 1);
  const ok = [a, b].filter((r) => r.status === 'fulfilled');
  assert.ok(ok.length >= 1);
  for (const r of [a, b]) if (r.status === 'rejected') assert.ok(code('in_progress')(r.reason));
  assert.equal(again.url, 'https://x.com/founder/status/999');
});

test('X: a reply X won’t take from apps (no mention) comes back as x_reply_restricted, logged as failed', async () => {
  connect('x', freshX());
  routes.unshift((c) =>
    c.url === 'https://api.x.com/2/tweets'
      ? json({ title: 'Forbidden', detail: 'Reply to this conversation is not allowed because you have not been mentioned or otherwise engaged by the author of the post you are replying to.', status: 403 }, 403)
      : undefined,
  );
  await assert.rejects(publish(env, user, xReply()), code('x_reply_restricted'));
  assert.equal(db.publications[0].status, 'failed');
  assert.match(String(db.publications[0].error), /mentioned or quoted/);
  assert.equal(tweets().length, 1, 'a refused post is not retried');
});

test('X: a token about to expire is renewed first, and the new (single-use) refresh token is saved', async () => {
  connect('x', { access: 'OLD', refresh: 'RT1', expiresAt: Date.now() + 30_000 });
  routes.unshift((c) => (c.url === 'https://api.x.com/2/oauth2/token' ? json({ access_token: 'NEW', refresh_token: 'RT2', expires_in: 7200 }) : undefined));
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: '1000' } }, 201) : undefined));
  await publish(env, user, xReply());
  const refresh = new URLSearchParams(calls.find((c) => c.url.endsWith('/oauth2/token'))!.body);
  assert.equal(refresh.get('grant_type'), 'refresh_token');
  assert.equal(refresh.get('refresh_token'), 'RT1');
  assert.equal(tweets()[0].headers.get('authorization'), 'Bearer NEW');
  const saved = open<{ access: string; refresh: string }>(String(db.connections[0].secret), KEY, secretLabel(user.id, 'x'))!;
  assert.equal(saved.access, 'NEW');
  assert.equal(saved.refresh, 'RT2');
});

test('X: two posts at once share one renewal (X refresh tokens only work once)', async () => {
  connect('x', { access: 'OLD', refresh: 'RT1', expiresAt: Date.now() + 30_000 });
  routes.unshift((c) => (c.url === 'https://api.x.com/2/oauth2/token' ? json({ access_token: 'NEW', refresh_token: 'RT2', expires_in: 7200 }) : undefined));
  let n = 0;
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: String(2000 + n++) } }, 201) : undefined));
  await Promise.all([publish(env, user, xReply()), publish(env, user, xReply({ key: 'k-x-0002', opportunityId: 'x_124', target: { id: 'x_124' } }))]);
  assert.equal(calls.filter((c) => c.url.endsWith('/oauth2/token')).length, 1);
  assert.equal(tweets().length, 2);
});

test('X: a refused 401 is renewed once and retried', async () => {
  connect('x', freshX());
  routes.unshift((c) => (c.url === 'https://api.x.com/2/oauth2/token' ? json({ access_token: 'NEW', refresh_token: 'RT2', expires_in: 7200 }) : undefined));
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? (c.headers.get('authorization') === 'Bearer NEW' ? json({ data: { id: '3000' } }, 201) : json({ title: 'Unauthorized' }, 401)) : undefined));
  const p = await publish(env, user, xReply());
  assert.equal(p.url, 'https://x.com/founder/status/3000');
  assert.equal(tweets().length, 2);
});

test('X: a dead grant marks the account “reconnect”, and later posts fail fast without calling X', async () => {
  connect('x', { access: 'OLD', refresh: 'RT1', expiresAt: Date.now() - 1000 });
  routes.unshift((c) => (c.url === 'https://api.x.com/2/oauth2/token' ? json({ error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }, 400) : undefined));
  await assert.rejects(publish(env, user, xReply()), code('reconnect'));
  assert.equal(db.connections[0].status, 'reconnect');
  assert.match(String(db.connections[0].last_error), /Reconnect X/);
  const before = calls.length;
  await assert.rejects(publish(env, user, xReply({ key: 'k-x-0003' })), code('reconnect'));
  assert.ok(!calls.slice(before).some((c) => c.url.includes('api.x.com')), 'no calls to X');
});

test('X: text over 280 (counted X’s way) is refused before anything is sent', async () => {
  connect('x', freshX());
  await assert.rejects(publish(env, user, xReply({ text: '日本語'.repeat(50) })), code('too_long'));
  assert.equal(tweets().length, 0);
});

/* ------------------------------------------------------------- one reply per thread */

test('a second reply to the same conversation needs a deliberate “post anyway”', async () => {
  connect('x', freshX());
  let n = 0;
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: String(4000 + n++) } }, 201) : undefined));
  await publish(env, user, xReply());
  await assert.rejects(publish(env, user, xReply({ key: 'k-x-0004', text: 'Hey @founder, another thought.' })), (e: unknown) => code('already_replied')(e) && (e as { extra?: { url?: string } }).extra?.url === 'https://x.com/founder/status/4000');
  const p = await publish(env, user, xReply({ key: 'k-x-0004', text: 'Hey @founder, another thought.', force: true }));
  assert.equal(p.status, 'posted');
  assert.equal(tweets().length, 2);
});

/* ------------------------------------------------------------------------ Reddit */

const redditReply = (over: Row = {}) => ({ platform: 'reddit', opportunityId: 'rd_abc12', target: { id: 'rd_abc12', url: 'https://www.reddit.com/r/SaaS/comments/abc12/how_do_you/' }, text: 'We track this with a weekly review.', key: 'k-rd-0001', ...over });

test('Reddit: a comment is posted on the thread and links to itself', async () => {
  connect('reddit', freshX());
  routes.unshift((c) =>
    c.url.startsWith('https://oauth.reddit.com/api/comment')
      ? json({ json: { errors: [], data: { things: [{ kind: 't1', data: { id: 'c0mm3', name: 't1_c0mm3', permalink: '/r/SaaS/comments/abc12/how_do_you/c0mm3/' } }] } } })
      : undefined,
  );
  const p = await publish(env, user, redditReply());
  assert.equal(p.url, 'https://www.reddit.com/r/SaaS/comments/abc12/how_do_you/c0mm3/');
  const call = calls.find((c) => c.url.startsWith('https://oauth.reddit.com/api/comment'))!;
  const body = new URLSearchParams(call.body);
  assert.equal(body.get('thing_id'), 't3_abc12');
  assert.equal(body.get('api_type'), 'json');
  assert.match(call.headers.get('user-agent') ?? '', /SocialSamurai/i);
  assert.equal(db.publications[0].external_id, 't1_c0mm3');
});

test('Reddit: “slow down” and locked threads come back as clear, typed errors', async () => {
  connect('reddit', freshX());
  let answer: unknown = { json: { errors: [['RATELIMIT', "Looks like you've been doing that a lot. Take a break for 9 minutes before trying again.", 'ratelimit']] } };
  routes.unshift((c) => (c.url.startsWith('https://oauth.reddit.com/api/comment') ? json(answer) : undefined));
  await assert.rejects(publish(env, user, redditReply()), (e: unknown) => code('rate_limited')(e) && (e as { retryAfter?: number }).retryAfter === 9 * 60_000);
  answer = { json: { errors: [['THREAD_LOCKED', 'that thread is locked', 'parent']] } };
  await assert.rejects(publish(env, user, redditReply({ key: 'k-rd-0002' })), code('closed'));
});

/* ----------------------------------------------------------------------- Bluesky */

const bskyReply = (over: Row = {}) => ({ platform: 'bluesky', opportunityId: 'bs_3kpar', target: { id: 'bs_3kpar', url: 'https://bsky.app/profile/alice.bsky.social/post/3kpar' }, text: '🚀 We wrote it up: https://example.com/guide. #buildinpublic', key: 'k-bs-0001', ...over });

test('Bluesky: replies thread correctly (root + parent) with clickable links and tags, reusing the stored session', async () => {
  connect('bluesky', { identifier: 'founder.bsky.social', appPassword: 'abcd-efgh-ijkl-mnop', did: 'did:plc:me', service: 'https://bsky.social', access: 'ACCESS', refresh: 'REFRESH', accessExp: Date.now() + 3600_000 });
  routes.unshift((c) => (c.url.includes('com.atproto.identity.resolveHandle') ? json({ did: 'did:plc:alice' }) : undefined));
  routes.unshift((c) =>
    c.url.includes('app.bsky.feed.getPosts')
      ? json({ posts: [{ uri: 'at://did:plc:alice/app.bsky.feed.post/3kpar', cid: 'cidParent', record: { text: 'q', reply: { root: { uri: 'at://did:plc:bob/app.bsky.feed.post/3kroot', cid: 'cidRoot' }, parent: { uri: 'x', cid: 'y' } } } }] })
      : undefined,
  );
  routes.unshift((c) => (c.url === 'https://bsky.social/xrpc/com.atproto.repo.createRecord' ? json({ uri: 'at://did:plc:me/app.bsky.feed.post/3kmine', cid: 'c' }) : undefined));
  const p = await publish(env, user, bskyReply());
  assert.equal(p.url, 'https://bsky.app/profile/founder.bsky.social/post/3kmine');
  assert.ok(!calls.some((c) => c.url.includes('createSession') || c.url.includes('refreshSession')), 'the stored session is reused');
  const create = calls.find((c) => c.url.endsWith('createRecord'))!;
  assert.equal(create.headers.get('authorization'), 'Bearer ACCESS');
  const { repo, collection, record } = JSON.parse(create.body);
  assert.equal(repo, 'did:plc:me');
  assert.equal(collection, 'app.bsky.feed.post');
  assert.deepEqual(record.reply, { root: { uri: 'at://did:plc:bob/app.bsky.feed.post/3kroot', cid: 'cidRoot' }, parent: { uri: 'at://did:plc:alice/app.bsky.feed.post/3kpar', cid: 'cidParent' } });
  // Byte offsets: the rocket is 4 bytes in UTF-8, so the link starts at byte 23, not character 21
  const text = bskyReply().text;
  const link = record.facets.find((f: { features: { $type: string }[] }) => f.features[0].$type.endsWith('#link'));
  assert.equal(link.features[0].uri, 'https://example.com/guide');
  assert.equal(Buffer.from(text).subarray(link.index.byteStart, link.index.byteEnd).toString(), 'https://example.com/guide');
  const tag = record.facets.find((f: { features: { $type: string }[] }) => f.features[0].$type.endsWith('#tag'));
  assert.equal(Buffer.from(text).subarray(tag.index.byteStart, tag.index.byteEnd).toString(), '#buildinpublic');
});

test('Bluesky: an expired session is refreshed, and a deleted app password asks for a reconnect', async () => {
  connect('bluesky', { identifier: 'founder.bsky.social', appPassword: 'abcd-efgh-ijkl-mnop', did: 'did:plc:me', service: 'https://bsky.social', access: 'OLD', refresh: 'REFRESH', accessExp: Date.now() - 1 });
  routes.unshift((c) => (c.url.endsWith('refreshSession') ? json({ error: 'ExpiredToken' }, 400) : undefined));
  routes.unshift((c) => (c.url.endsWith('createSession') ? json({ error: 'AuthenticationRequired', message: 'Invalid identifier or password' }, 401) : undefined));
  await assert.rejects(publish(env, user, bskyReply()), code('reconnect'));
  assert.equal(db.connections[0].status, 'reconnect');
  assert.match(String(db.connections[0].last_error), /app password/);
});

test('facets: mentions resolve to DIDs; unknown handles stay plain text', async () => {
  const f = await facets('thanks @alice.bsky.social and @ghost.example.com!', async (h) => {
    if (h === 'alice.bsky.social') return 'did:plc:alice';
    throw new Error('not found');
  });
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].features[0], { $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:alice' });
  assert.equal('thanks @alice.bsky.social and @ghost.example.com!'.slice(f[0].index.byteStart, f[0].index.byteEnd), '@alice.bsky.social');
});

/* ---------------------------------------------------------------- remove + history */

test('remove: a posted reply is deleted on the platform, logged as removed, and can be posted again', async () => {
  connect('x', freshX());
  let n = 0;
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: String(5000 + n++) } }, 201) : undefined));
  routes.unshift((c) => (c.method === 'DELETE' && c.url.startsWith('https://api.x.com/2/tweets/') ? json({ data: { deleted: true } }) : undefined));
  const p = await publish(env, user, xReply());
  const removed = await removePublication(env, user, { id: p.id });
  assert.equal(removed.status, 'removed');
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.url === 'https://api.x.com/2/tweets/5000'));
  const again = await publish(env, user, xReply());
  assert.equal(again.url, 'https://x.com/founder/status/5001');
  const history = await publications(env, user.jwt);
  assert.equal(history.ready, true);
  assert.equal(history.publications.length, 1, 'the same key reuses its row');
});

test('handoff: replies you post yourself are logged without touching any platform', async () => {
  const p = await publish(env, user, { platform: 'hn', opportunityId: 'hn_1', target: { url: 'https://news.ycombinator.com/item?id=1' }, text: 'Good question.', key: 'k-hn-0001', mode: 'handoff' });
  assert.equal(p.status, 'handoff');
  assert.equal(calls.filter((c) => !c.url.startsWith('https://db.example.test')).length, 0);
  await assert.rejects(publish(env, user, { platform: 'hn', target: {}, text: 'x', key: 'k-hn-0002' }), /no posting API/);
});

/* ------------------------------------------------------- older database (no migration) */

test('without the publications table, posting still works and still never posts twice', async () => {
  missingTables.add('publications');
  connect('x', freshX());
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: '6000' } }, 201) : undefined));
  const a = await publish(env, user, xReply());
  const b = await publish(env, user, xReply());
  assert.equal(a.url, 'https://x.com/founder/status/6000');
  assert.equal(b.url, a.url);
  assert.equal(tweets().length, 1);
  const history = await publications(env, user.jwt);
  assert.equal(history.ready, false);
  assert.match(history.setup ?? '', /migration/);
});

test('without the new connection columns, connecting still saves the account', async () => {
  missingColumns = true;
  routes.unshift((c) => (c.url.endsWith('createSession') ? json({ did: 'did:plc:me', handle: 'me.bsky.social', accessJwt: 'a.b.c', refreshJwt: 'r' }) : undefined));
  routes.unshift((c) => (c.url.includes('app.bsky.actor.getProfile') ? json({ handle: 'me.bsky.social', displayName: 'Me', avatar: 'https://cdn.bsky.app/img/avatar/me.jpg' }) : undefined));
  const r = await connectBluesky(env, user, { handle: 'me.bsky.social', appPassword: 'abcd-efgh-ijkl-mnop' });
  assert.equal(r.handle, '@me.bsky.social');
  assert.equal(db.connections.length, 1);
  assert.ok(!('avatar_url' in db.connections[0]));
});

/* ------------------------------------------------------------- check + key rotation */

test('check: a “reconnect” account that works again is healthy, with its name and picture updated', async () => {
  connect('x', freshX(), { status: 'reconnect', last_error: 'X refused' });
  routes.unshift((c) => (c.url.startsWith('https://api.x.com/2/users/me') ? json({ data: { id: '42', username: 'founder2', name: 'Founder', profile_image_url: 'https://pbs.twimg.com/p/me_normal.png' } }) : undefined));
  const a = await check(env, user, 'x');
  assert.equal(a.health, 'ok');
  assert.equal(a.handle, '@founder2');
  assert.equal(a.avatarUrl, 'https://pbs.twimg.com/p/me_200x200.png');
  assert.equal(a.displayName, 'Founder');
});

test('key rotation: tokens sealed with the old key keep working and are re-sealed with the new one', async () => {
  const oldKey = randomBytes(32);
  connect('x', freshX(), {}, oldKey);
  const rotated = { ...env, CONNECT_ENCRYPTION_KEYS_OLD: oldKey.toString('base64') };
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: '7000' } }, 201) : undefined));
  await publish(rotated, user, xReply());
  assert.equal(tweets()[0].headers.get('authorization'), 'Bearer AT');
  const secret = String(db.connections[0].secret);
  assert.equal(open<{ access: string }>(secret, KEY, secretLabel(user.id, 'x'))?.access, 'AT', 're-sealed with the current key');
});

/* --------------------------------------------------------------------------- races */

test('race: three identical requests at once in one server post exactly once, even without the log', async () => {
  missingTables.add('publications');
  connect('x', freshX());
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: '8000' } }, 201) : undefined));
  const results = await Promise.allSettled([publish(env, user, xReply()), publish(env, user, xReply()), publish(env, user, xReply())]);
  assert.equal(tweets().length, 1);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  for (const r of results) if (r.status === 'rejected') assert.ok(code('in_progress')(r.reason));
});

test('race: a failed attempt another server already picked up is not posted a second time', async () => {
  connect('x', freshX());
  db.publications.push({ id: randomUUID(), user_id: user.id, idempotency_key: 'k-x-0001', platform: 'x', opportunity_id: 'x_123', target_url: null, body: 'old', status: 'failed', external_id: null, url: null, via: null, error: 'X had a problem', posted_at: null, created_at: '2026-12-04T09:00:00.000Z', updated_at: '2026-12-04T09:00:00.000Z' });
  // This server reads the row as it was before another server took it over (its updated_at moved on)
  routes.unshift((c) => {
    if (c.method !== 'GET' || !c.url.includes('/rest/v1/publications') || !c.url.includes('idempotency_key')) return undefined;
    const row = { ...db.publications[0] };
    db.publications[0].updated_at = '2026-12-04T09:00:05.000Z';
    db.publications[0].status = 'pending';
    return json([row]);
  });
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: '9000' } }, 201) : undefined));
  await assert.rejects(publish(env, user, xReply()), code('in_progress'));
  assert.equal(tweets().length, 0);
});
