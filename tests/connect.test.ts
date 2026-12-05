/** Connecting accounts (server/connect): sealing, the OAuth round trip, Bluesky, disconnect. */
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { afterEach, beforeEach, test } from 'node:test';
import { callback, connectBluesky, connections, disconnect, start } from '../server/connect/flow.ts';
import { FLOW_LABEL, open, seal, secretLabel } from '../server/connect/crypto.ts';
import { pkce } from '../server/connect/providers.ts';
import { configureHttp, resetHttp } from '../server/discover/http.ts';

const KEY = randomBytes(32);
const env = {
  CONNECT_ENCRYPTION_KEY: KEY.toString('base64'),
  VITE_SUPABASE_URL: 'https://db.example.test',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  X_CLIENT_ID: 'x-client',
  X_CLIENT_SECRET: 'x-secret',
  REDDIT_CLIENT_ID: 'rd-client',
  REDDIT_CLIENT_SECRET: 'rd-secret',
};
const user = { id: '11111111-1111-1111-1111-111111111111', jwt: 'user.jwt.token' };

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string;
}
let calls: Call[] = [];
let routes: ((c: Call) => Response | undefined)[] = [];
let table: Record<string, unknown>[] = [];
const realFetch = globalThis.fetch;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls = [];
  routes = [];
  table = [];
  resetHttp();
  configureHttp({ gapScale: 0, backoffMs: 1, maxWaitMs: 200 });
  // A tiny stand-in for the Supabase REST API (the connections table), and the providers
  routes.push((c) => {
    if (!c.url.startsWith('https://db.example.test/rest/v1/connections')) return undefined;
    assert.equal(c.headers.get('authorization'), `Bearer ${user.jwt}`, 'writes run as the signed-in user');
    if (c.method === 'POST') {
      const row = JSON.parse(c.body) as Record<string, unknown>;
      table = table.filter((r) => r.platform !== row.platform);
      table.push({ ...row, created_at: '2026-12-03T10:00:00Z' });
      return new Response(null, { status: 201 });
    }
    if (c.method === 'DELETE') {
      const p = new URL(c.url).searchParams.get('platform')?.replace('eq.', '');
      table = table.filter((r) => r.platform !== p);
      return new Response(null, { status: 204 });
    }
    const p = new URL(c.url).searchParams.get('platform')?.replace('eq.', '');
    const rows = p ? table.filter((r) => r.platform === p) : table;
    return c.headers.get('accept')?.includes('vnd.pgrst.object') ? json(rows[0] ?? null) : json(rows);
  });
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
afterEach(() => {
  globalThis.fetch = realFetch;
});

const fakeReq = (cookie = '', host = 'localhost:5173') => ({ headers: { host, cookie }, socket: {} }) as unknown as IncomingMessage;
const cookieValue = (setCookie: string) => setCookie.split(';')[0].split('=').slice(1).join('=');

/* ------------------------------------------------------------------ sealing */

test('sealed values open with the right key, and not when tampered with or with another key', () => {
  const s = seal({ access: 'tok', n: 1 }, KEY);
  assert.deepEqual(open(s, KEY), { access: 'tok', n: 1 });
  assert.equal(open(s, randomBytes(32)), null);
  const parts = s.split('.');
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
  assert.equal(open(parts.join('.'), KEY), null);
  assert.equal(open('garbage', KEY), null);
});

test('sealing: a rotated-out key still opens what it sealed; v1 values from before labels still open', () => {
  const oldKey = randomBytes(32);
  const sealedOld = seal({ access: 'old' }, oldKey, 'label');
  const ring = { current: KEY, all: [KEY, oldKey] };
  assert.deepEqual(open(sealedOld, ring, 'label'), { access: 'old' });
  assert.equal(open(sealedOld, KEY, 'label'), null, 'not without the old key');
  // The v1 format: v1.<iv>.<tag>.<ciphertext>, no key id, no label
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', oldKey, iv);
  const body = Buffer.concat([c.update(JSON.stringify({ access: 'legacy' }), 'utf8'), c.final()]);
  const v1 = ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
  assert.deepEqual(open(v1, ring, 'any-label'), { access: 'legacy' });
});

test('sealing: a shortened authentication tag is refused', () => {
  const s = seal({ a: 1 }, KEY).split('.');
  s[3] = Buffer.from(s[3], 'base64url').subarray(0, 4).toString('base64url');
  assert.equal(open(s.join('.'), KEY), null);
});

test('PKCE: the challenge is the S256 hash of the verifier', () => {
  const { verifier, challenge } = pkce();
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
});

/* -------------------------------------------------------------------- start */

test('start: X sign-in URL with PKCE, state and the callback; the flow rides in a sealed HttpOnly cookie', () => {
  const { url, cookie } = start(fakeReq(), env, 'x', user);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://x.com/i/oauth2/authorize');
  assert.equal(u.searchParams.get('client_id'), 'x-client');
  assert.equal(u.searchParams.get('redirect_uri'), 'http://localhost:5173/api/connect/x/callback');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.match(u.searchParams.get('scope')!, /tweet\.write/);
  assert.match(u.searchParams.get('scope')!, /offline\.access/);
  assert.match(cookie, /^ss_connect=v2\./);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\/api\/connect/);
  const flow = open<{ state: string; userId: string; verifier: string }>(cookieValue(cookie), KEY, FLOW_LABEL)!;
  assert.equal(flow.state, u.searchParams.get('state'));
  assert.equal(flow.userId, user.id);
  assert.equal(createHash('sha256').update(flow.verifier).digest('base64url'), u.searchParams.get('code_challenge'));
});

test('start: Reddit asks for a permanent grant with identity, submit, edit (to remove a reply) and read', () => {
  const u = new URL(start(fakeReq(), env, 'reddit', user).url);
  assert.equal(u.origin + u.pathname, 'https://www.reddit.com/api/v1/authorize');
  assert.equal(u.searchParams.get('duration'), 'permanent');
  assert.equal(u.searchParams.get('scope'), 'identity submit edit read');
});

test('start: a platform without app keys, or a server without the encryption key, says how to fix it', () => {
  assert.throws(() => start(fakeReq(), { ...env, X_CLIENT_ID: '' }, 'x', user), /developer\.x\.com/);
  assert.throws(() => start(fakeReq(), { ...env, CONNECT_ENCRYPTION_KEY: '' }, 'x', user), /CONNECT_ENCRYPTION_KEY/);
});

/* ----------------------------------------------------------------- callback */

test('callback: the code becomes encrypted tokens saved for the user, and the browser returns to the app', async () => {
  routes.unshift((c) => (c.url === 'https://api.x.com/2/oauth2/token' ? json({ access_token: 'AT', refresh_token: 'RT', expires_in: 7200, scope: 'tweet.write' }) : undefined));
  routes.unshift((c) => (c.url.startsWith('https://api.x.com/2/users/me') ? json({ data: { id: '42', username: 'founder', name: 'The Founder', profile_image_url: 'https://pbs.twimg.com/profile_images/1/me_normal.jpg' } }) : undefined));
  const { url, cookie } = start(fakeReq(), env, 'x', user);
  const state = new URL(url).searchParams.get('state')!;
  const to = await callback(fakeReq(`ss_connect=${cookieValue(cookie)}`), env, 'x', new URLSearchParams({ code: 'CODE', state }));
  assert.equal(to, '/?connect=x&result=ok');
  const tokenCall = calls.find((c) => c.url.endsWith('/oauth2/token'))!;
  const body = new URLSearchParams(tokenCall.body);
  assert.equal(body.get('code'), 'CODE');
  assert.ok(body.get('code_verifier'), 'the PKCE verifier is sent');
  assert.equal(tokenCall.headers.get('authorization'), `Basic ${Buffer.from('x-client:x-secret').toString('base64')}`);
  assert.equal(table.length, 1);
  const row = table[0] as { handle: string; secret: string; user_id: string };
  assert.equal(row.handle, '@founder');
  assert.equal(row.user_id, user.id);
  assert.ok(!row.secret.includes('AT'), 'tokens are not stored in the clear');
  assert.deepEqual(open<{ access: string; refresh: string }>(row.secret, KEY, secretLabel(user.id, 'x'))?.refresh, 'RT');
  assert.equal(open(row.secret, KEY), null, 'the sealed tokens only open for this user and platform');
  assert.equal(open(row.secret, KEY, secretLabel('someone-else', 'x')), null);
  assert.equal((row as { avatar_url?: string }).avatar_url, 'https://pbs.twimg.com/profile_images/1/me_200x200.jpg', 'the bigger picture is kept');
});

test('callback: a state that doesn’t match the cookie is refused (no one else’s sign-in can be slipped in)', async () => {
  const { cookie } = start(fakeReq(), env, 'x', user);
  const to = await callback(fakeReq(`ss_connect=${cookieValue(cookie)}`), env, 'x', new URLSearchParams({ code: 'C', state: 'attacker-state' }));
  assert.match(to, /result=error/);
  assert.equal(calls.length, 0, 'no token exchange happened');
});

test('callback: no cookie, an expired flow, or the wrong platform are refused', async () => {
  assert.match(await callback(fakeReq(), env, 'x', new URLSearchParams({ code: 'C', state: 's' })), /result=error/);
  const stale = seal({ platform: 'x', state: 's', verifier: 'v', userId: user.id, jwt: user.jwt, exp: Date.now() - 1 }, KEY, FLOW_LABEL);
  assert.match(decodeURIComponent(await callback(fakeReq(`ss_connect=${stale}`), env, 'x', new URLSearchParams({ code: 'C', state: 's' }))), /took too long/);
  const { url, cookie } = start(fakeReq(), env, 'x', user);
  const state = new URL(url).searchParams.get('state')!;
  assert.match(await callback(fakeReq(`ss_connect=${cookieValue(cookie)}`), env, 'reddit', new URLSearchParams({ code: 'C', state })), /result=error/);
});

test('callback: cancelling on the platform comes back as a clear message', async () => {
  const to = await callback(fakeReq(), env, 'reddit', new URLSearchParams({ error: 'access_denied', state: 's' }));
  assert.equal(to, `/?connect=reddit&result=error&reason=${encodeURIComponent('You cancelled the sign-in.')}`);
});

/* ------------------------------------------------------------ status + Bluesky */

test('connections: every platform with its state; Bluesky is always available', async () => {
  const r = await connections({ ...env, X_CLIENT_ID: '' }, user.jwt);
  assert.equal(r.ready, true);
  const by = Object.fromEntries(r.accounts.map((a) => [a.platform, a]));
  assert.equal(by.x.available, false);
  assert.match(by.x.setup ?? '', /X_CLIENT_ID/);
  assert.equal(by.reddit.available, true);
  assert.equal(by.bluesky.available, true);
  assert.ok(r.accounts.every((a) => !a.connected));
});

test('connections: without the encryption key nothing is available, and the fix is named', async () => {
  const r = await connections({ ...env, CONNECT_ENCRYPTION_KEY: '' }, user.jwt);
  assert.equal(r.ready, false);
  assert.ok(r.accounts.every((a) => a.available === false));
  assert.match(r.setup ?? '', /CONNECT_ENCRYPTION_KEY/);
});

test('Bluesky: only app passwords are accepted, and they are checked by signing in', async () => {
  await assert.rejects(connectBluesky(env, user, { handle: 'me.bsky.social', appPassword: 'my-real-password' }), /app password/);
  await assert.rejects(connectBluesky(env, user, { handle: 'not a handle', appPassword: 'abcd-efgh-ijkl-mnop' }), /handle/);
  routes.unshift((c) => (c.url.endsWith('createSession') ? json({ did: 'did:plc:me', handle: 'me.bsky.social', accessJwt: 'a', refreshJwt: 'r' }) : undefined));
  const r = await connectBluesky(env, user, { handle: '@me.bsky.social', appPassword: 'abcd-efgh-ijkl-mnop' });
  assert.equal(r.handle, '@me.bsky.social');
  const row = table[0] as { platform: string; secret: string };
  assert.equal(row.platform, 'bluesky');
  assert.ok(!row.secret.includes('abcd-efgh'), 'the app password is stored encrypted');
});

test('disconnect: the row is deleted and the token is revoked at the platform', async () => {
  table.push({ platform: 'reddit', handle: 'u/me', external_id: 'me', secret: seal({ access: 'AT', refresh: 'RT' }, KEY, secretLabel(user.id, 'reddit')), scopes: null, expires_at: null, created_at: 'now' });
  routes.unshift((c) => (c.url.endsWith('/revoke_token') ? json({}) : undefined));
  await disconnect(env, user, 'reddit');
  assert.equal(table.length, 0);
  const revoke = calls.find((c) => c.url.endsWith('/revoke_token'))!;
  assert.equal(new URLSearchParams(revoke.body).get('token'), 'RT');
});
