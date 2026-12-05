/** Scheduled posts (server/connect/schedule.ts): due posts go out once, through the right account, with honest failures. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';
import { seal, secretLabel } from '../server/connect/crypto.ts';
import { MISSED_MS, problemWith, runDue, schedulerOn, STUCK_MS } from '../server/connect/schedule.ts';
import { configureHttp, resetHttp } from '../server/discover/http.ts';

const KEY = randomBytes(32);
const SECRET = 'sb_secret_test';
const env: Record<string, string> = {
  CONNECT_ENCRYPTION_KEY: KEY.toString('base64'),
  VITE_SUPABASE_URL: 'https://db.example.test',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  X_CLIENT_ID: 'x-client',
  X_CLIENT_SECRET: 'x-secret',
  REDDIT_CLIENT_ID: 'rd-client',
  REDDIT_CLIENT_SECRET: 'rd-secret',
};
const alice = { id: '11111111-1111-1111-1111-111111111111', jwt: 'alice.jwt' };
const bob = { id: '22222222-2222-2222-2222-222222222222', jwt: 'bob.jwt' };
const USERS: Record<string, string> = { [alice.jwt]: alice.id, [bob.jwt]: bob.id };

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
/** Every database request: who it ran as, and its filters */
let dbCalls: { as: string; table: string; method: string; filters: [string, string][] }[] = [];
let seq = 0;
const stamp = () => new Date(Date.now() + seq++).toISOString();
const realFetch = globalThis.fetch;
const json = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...headers } });

/** PostgREST filters: eq, neq, lt, lte, in */
function test1(value: unknown, f: string): boolean {
  const [op, ...rest] = f.split('.');
  const want = rest.join('.');
  const v = String(value);
  switch (op) {
    case 'eq':
      return v === want;
    case 'neq':
      return v !== want;
    case 'lt':
      return v < want;
    case 'lte':
      return v <= want;
    case 'in':
      return want.replace(/^\(|\)$/g, '').split(',').includes(v);
    default:
      throw new Error(`filter ${f} not supported by the stand-in`);
  }
}

/** A small stand-in for Supabase's REST API, with row-level security for user tokens. */
function rest(c: Call): Response | undefined {
  const u = new URL(c.url);
  const m = /^\/rest\/v1\/(\w+)$/.exec(u.pathname);
  if (u.origin !== 'https://db.example.test' || !m) return undefined;
  const table = m[1];
  const token = (c.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const service = token === SECRET;
  const owner = USERS[token];
  assert.ok(service || owner, `unknown database caller: ${token}`);
  const rows = (db[table] ??= []);
  const filters = [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'on_conflict', 'columns'].includes(k));
  dbCalls.push({ as: service ? 'service' : owner, table, method: c.method, filters });
  // RLS: a user sees only their own rows; the secret key sees everything
  const match = (r: Row) => (service || r.user_id === owner) && filters.every(([k, f]) => test1(r[k], f));
  const one = c.headers.get('accept')?.includes('vnd.pgrst.object');
  const wantsRows = (c.headers.get('prefer') ?? '').includes('return=representation');
  const reply = (list: Row[], status = 200) => (one ? json(list[0] ?? null, status) : json(list, status));
  if (c.method === 'GET') {
    let list = rows.filter(match);
    const order = u.searchParams.get('order');
    if (order) {
      const [col, dir] = order.split('.');
      list = [...list].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (dir === 'desc' ? -1 : 1));
    }
    const limit = Number(u.searchParams.get('limit'));
    return reply(limit ? list.slice(0, limit) : list);
  }
  if (c.method === 'PATCH') {
    const patch = JSON.parse(c.body) as Row;
    const hit = rows.filter(match);
    for (const r of hit) Object.assign(r, patch, { updated_at: stamp() });
    return wantsRows ? reply(hit.map((r) => ({ ...r }))) : new Response(null, { status: 204 });
  }
  if (c.method === 'POST') {
    const body = JSON.parse(c.body) as Row;
    rows.push({ ...body, updated_at: stamp() });
    return wantsRows ? reply([body], 201) : new Response(null, { status: 201 });
  }
  return undefined;
}

beforeEach(() => {
  calls = [];
  dbCalls = [];
  routes = [rest];
  db = { connections: [], scheduled_posts: [] };
  resetHttp();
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
  await new Promise((r) => setTimeout(r, 10));
  globalThis.fetch = realFetch;
});

function connect(user: { id: string }, platform: 'x' | 'reddit' | 'bluesky', secret: unknown, handle?: string) {
  handle ??= platform === 'x' ? '@founder' : platform === 'reddit' ? 'u/founder' : '@founder.bsky.social';
  db.connections.push({ user_id: user.id, platform, handle, external_id: '42', secret: seal(secret, KEY, secretLabel(user.id, platform)), scopes: null, expires_at: null, created_at: '2026-12-03T10:00:00Z', status: 'active' });
}
const freshX = (access = 'AT') => ({ access, refresh: 'RT', expiresAt: Date.now() + 3600_000 });
function schedule(user: { id: string }, over: Row = {}): Row {
  const row = {
    id: randomUUID(),
    user_id: user.id,
    platform: 'x',
    content: 'Replying beats broadcasting.',
    title: null,
    community: null,
    scheduled_for: new Date(Date.now() - 60_000).toISOString(),
    status: 'scheduled',
    attempts: 0,
    created_at: '2026-12-05T08:00:00Z',
    updated_at: stamp(),
    ...over,
  };
  db.scheduled_posts.push(row);
  return row;
}
const tweets = () => calls.filter((c) => c.url === 'https://api.x.com/2/tweets' && c.method === 'POST');
const xOk = (id = '777') => (c: Call) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id } }, 201) : undefined);

/* -------------------------------------------------------------------- posting */

test('X: a due post goes out once, as a new post (not a reply), and the row says where', async () => {
  connect(alice, 'x', freshX());
  const row = schedule(alice);
  routes.unshift(xOk());
  const changed = await runDue(env, { jwt: alice.jwt });
  assert.equal(tweets().length, 1);
  assert.deepEqual(JSON.parse(tweets()[0].body), { text: 'Replying beats broadcasting.' });
  assert.equal(tweets()[0].headers.get('authorization'), 'Bearer AT');
  assert.equal(changed.length, 1);
  assert.equal(row.status, 'posted');
  assert.equal(row.url, 'https://x.com/founder/status/777');
  assert.equal(row.via, '@founder');
  assert.equal(row.attempts, 1);
  assert.ok(row.posted_at);
  // Nothing left to do
  await runDue(env, { jwt: alice.jwt });
  assert.equal(tweets().length, 1);
});

test('not due yet, or a draft: nothing is sent', async () => {
  connect(alice, 'x', freshX());
  schedule(alice, { scheduled_for: new Date(Date.now() + 60_000).toISOString() });
  schedule(alice, { status: 'draft' });
  routes.unshift(xOk());
  assert.deepEqual(await runDue(env, { jwt: alice.jwt }), []);
  assert.equal(tweets().length, 0);
});

test('two runners at once (two tabs, or a tab and the server): the post goes out exactly once', async () => {
  connect(alice, 'x', freshX());
  const row = schedule(alice);
  routes.unshift(xOk());
  await Promise.all([runDue(env, { jwt: alice.jwt }), runDue(env, { jwt: alice.jwt }), runDue(env, { service: SECRET })]);
  assert.equal(tweets().length, 1);
  assert.equal(row.status, 'posted');
});

test('Bluesky: a post record without reply refs, links as facets', async () => {
  connect(alice, 'bluesky', { identifier: 'founder.bsky.social', appPassword: 'xxxx-xxxx-xxxx-xxxx', did: 'did:plc:founder', service: 'https://pds.example.test', access: 'BA', refresh: 'BR', accessExp: Date.now() + 3600_000 });
  const row = schedule(alice, { platform: 'bluesky', content: 'New write-up: https://example.com/post' });
  let record: Row = {};
  routes.unshift((c) => {
    if (c.url !== 'https://pds.example.test/xrpc/com.atproto.repo.createRecord') return undefined;
    record = (JSON.parse(c.body) as { record: Row }).record;
    return json({ uri: 'at://did:plc:founder/app.bsky.feed.post/3kabc', cid: 'bafy' });
  });
  await runDue(env, { jwt: alice.jwt });
  assert.equal(row.status, 'posted');
  assert.equal(row.url, 'https://bsky.app/profile/founder.bsky.social/post/3kabc');
  assert.equal(record.reply, undefined, 'a post of your own, not a reply');
  assert.equal((record.facets as { features: { uri: string }[] }[])[0].features[0].uri, 'https://example.com/post');
});

test('Reddit: a text post with its title, on your profile unless a subreddit is set', async () => {
  connect(alice, 'reddit', freshX('RA'));
  const mine = schedule(alice, { platform: 'reddit', title: 'What we learned', content: 'Body text' });
  const sub = schedule(alice, { platform: 'reddit', title: 'Question', content: 'Body', community: 'SaaS', scheduled_for: new Date(Date.now() - 30_000).toISOString() });
  const sent: URLSearchParams[] = [];
  routes.unshift((c) => {
    if (!c.url.startsWith('https://oauth.reddit.com/api/submit')) return undefined;
    sent.push(new URLSearchParams(c.body));
    const id = `p${sent.length}`;
    return json({ json: { errors: [], data: { id, name: `t3_${id}`, url: `https://www.reddit.com/r/x/comments/${id}/t/` } } });
  });
  await runDue(env, { jwt: alice.jwt });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].get('sr'), 'u_founder');
  assert.equal(sent[0].get('kind'), 'self');
  assert.equal(sent[0].get('title'), 'What we learned');
  assert.equal(sent[0].get('text'), 'Body text');
  assert.equal(sent[1].get('sr'), 'SaaS');
  assert.equal(mine.status, 'posted');
  assert.equal(sub.url, 'https://www.reddit.com/r/x/comments/p2/t/');
});

test('Reddit: a subreddit that refuses text posts fails with the reason', async () => {
  connect(alice, 'reddit', freshX('RA'));
  const row = schedule(alice, { platform: 'reddit', title: 'T', content: 'B', community: 'pics' });
  routes.unshift((c) => (c.url.startsWith('https://oauth.reddit.com/api/submit') ? json({ json: { errors: [['NO_SELFS', 'This community doesn’t allow text posts', 'sr']] } }) : undefined));
  await runDue(env, { jwt: alice.jwt });
  assert.equal(row.status, 'failed');
  assert.match(String(row.error), /r\/pics doesn’t allow text posts/);
});

/* ------------------------------------------------------------------- failures */

test('checked before sending: too long, no title, or no account — failed with the reason, nothing sent', async () => {
  connect(alice, 'x', freshX());
  const long = schedule(alice, { content: 'a'.repeat(281) });
  const untitled = schedule(alice, { platform: 'reddit', content: 'Body' });
  const unconnected = schedule(alice, { platform: 'bluesky', content: 'hi' });
  routes.unshift(xOk());
  await runDue(env, { jwt: alice.jwt });
  assert.equal(calls.filter((c) => !c.url.startsWith('https://db.example.test')).length, 0);
  assert.equal(long.status, 'failed');
  assert.match(String(long.error), /Too long for X: 281 of 280/);
  assert.equal(untitled.error, 'Reddit posts need a title.');
  assert.equal(unconnected.status, 'failed');
  assert.match(String(unconnected.error), /Connect Bluesky first/);
});

test('more than 12 hours late: not sent (stale posts do harm), marked so you can decide', async () => {
  connect(alice, 'x', freshX());
  const row = schedule(alice, { scheduled_for: new Date(Date.now() - MISSED_MS - 60_000).toISOString() });
  routes.unshift(xOk());
  await runDue(env, { jwt: alice.jwt });
  assert.equal(tweets().length, 0);
  assert.equal(row.status, 'failed');
  assert.match(String(row.error), /Missed its time/);
});

test('rate limited: moved to when the platform says, tried again, then given up on after 3 tries', async () => {
  connect(alice, 'x', freshX());
  const row = schedule(alice);
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ title: 'Too Many Requests' }, 429, { 'retry-after': '120' }) : undefined));
  await runDue(env, { jwt: alice.jwt });
  assert.equal(row.status, 'scheduled');
  assert.equal(row.attempts, 1);
  assert.ok(Date.parse(String(row.scheduled_for)) >= Date.now() + 100_000, 'waits as long as X asked');
  assert.match(String(row.error), /posting limit/);
  for (let i = 0; i < 2; i++) {
    row.scheduled_for = new Date(Date.now() - 1000).toISOString();
    await runDue(env, { jwt: alice.jwt });
  }
  assert.equal(row.status, 'failed');
  assert.equal(row.attempts, 3);
  assert.equal(tweets().length, 3);
});

test('a timeout: may have gone out, so it is failed (with a warning), never resent on its own', async () => {
  connect(alice, 'x', freshX());
  const row = schedule(alice);
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? new Response('upstream error', { status: 503 }) : undefined));
  await runDue(env, { jwt: alice.jwt });
  assert.equal(row.status, 'failed');
  assert.match(String(row.error), /may still have gone out/);
  await runDue(env, { jwt: alice.jwt });
  assert.equal(tweets().length, 1);
});

test('a server that stopped mid-post: the post is marked failed with a warning, not posted again', async () => {
  connect(alice, 'x', freshX());
  const row = schedule(alice, { status: 'posting', updated_at: new Date(Date.now() - STUCK_MS - 1000).toISOString() });
  const fresh = schedule(alice, { status: 'posting', updated_at: new Date().toISOString() });
  routes.unshift(xOk());
  await runDue(env, { jwt: alice.jwt });
  assert.equal(tweets().length, 0);
  assert.equal(row.status, 'failed');
  assert.match(String(row.error), /may have gone out — check X/);
  assert.equal(fresh.status, 'posting', 'one still in progress is left alone');
});

/* ------------------------------------------------------------- the server runner */

test('the server runner (secret key): everyone’s due posts, each through its owner’s account only', async () => {
  connect(alice, 'x', freshX('ALICE'));
  connect(bob, 'x', freshX('BOB'), '@bob');
  const a = schedule(alice);
  const b = schedule(bob, { content: 'From Bob' });
  let n = 0;
  routes.unshift((c) => (c.url === 'https://api.x.com/2/tweets' ? json({ data: { id: String(++n) } }, 201) : undefined));
  await runDue(env, { service: SECRET });
  assert.equal(tweets().length, 2);
  const byToken = Object.fromEntries(tweets().map((t) => [t.headers.get('authorization'), JSON.parse(t.body).text]));
  assert.equal(byToken['Bearer ALICE'], 'Replying beats broadcasting.');
  assert.equal(byToken['Bearer BOB'], 'From Bob');
  assert.equal(a.via, '@founder');
  assert.equal(b.via, '@bob');
  // Without RLS, every query about one user's account or post is pinned to that user
  const unpinned = dbCalls.filter((c) => c.as === 'service' && (c.table === 'connections' || c.method === 'PATCH') && !c.filters.some(([k]) => k === 'user_id'));
  assert.deepEqual(unpinned, []);
});

test('a user’s run only ever touches their own posts', async () => {
  connect(alice, 'x', freshX());
  connect(bob, 'x', freshX('BOB'), '@bob');
  const b = schedule(bob);
  routes.unshift(xOk());
  await runDue(env, { jwt: alice.jwt });
  assert.equal(tweets().length, 0);
  assert.equal(b.status, 'scheduled');
});

test('problemWith and schedulerOn', () => {
  assert.equal(problemWith({ platform: 'x', content: 'ok' }), null);
  assert.equal(problemWith({ platform: 'hn', content: 'ok' }), 'SocialSamurai can’t post there.');
  assert.equal(problemWith({ platform: 'x', content: '  ' }), 'The post is empty.');
  assert.equal(problemWith({ platform: 'reddit', content: 'b', title: 't', community: 'no spaces' }), 'That subreddit name isn’t valid.');
  assert.equal(problemWith({ platform: 'bluesky', content: 'a'.repeat(301) }), 'Too long for Bluesky: 301 of 300.');
  assert.equal(schedulerOn(env), false, 'no secret key: posts go out while the app is open');
  assert.equal(schedulerOn({ ...env, SUPABASE_SECRET_KEY: SECRET }), true);
});
