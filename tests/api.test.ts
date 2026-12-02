/** The API's request checks, end to end through handleApi (no network: requests stop before any source or AI call). */
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { handleApi } from '../server/api.ts';

interface Sent {
  status: number;
  body: { error?: string; code?: string; ok?: boolean; locked?: boolean };
  headers: Record<string, string>;
}

async function call(opts: { method?: string; path: string; headers?: Record<string, string>; body?: string; env?: Record<string, string>; ip?: string }): Promise<Sent> {
  const req = Readable.from(opts.body ? [Buffer.from(opts.body)] : []) as unknown as IncomingMessage;
  Object.assign(req, {
    method: opts.method ?? 'POST',
    url: opts.path,
    headers: { host: 'app.test', 'content-type': 'application/json', ...opts.headers },
    // Each test call comes from its own address unless one is given, so rate limits don't leak between tests
    socket: { remoteAddress: opts.ip ?? `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
  });
  const out: Sent = { status: 0, body: {}, headers: {} };
  const res = {
    statusCode: 200,
    setHeader: (k: string, v: string) => (out.headers[k.toLowerCase()] = v),
    end: (s: string) => {
      out.status = res.statusCode;
      out.body = JSON.parse(s);
    },
  } as unknown as ServerResponse & { statusCode: number };
  const handled = await handleApi(req, res, opts.env ?? {});
  assert.equal(handled, true);
  return out;
}

const ACCOUNTS = { VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' };

test('health answers', async () => {
  const r = await call({ method: 'GET', path: '/api/health' });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
});

test('non-API paths are left alone', async () => {
  const req = { url: '/pricing', headers: {} } as IncomingMessage;
  assert.equal(await handleApi(req, {} as ServerResponse, {}), false);
});

test('unknown endpoints are 404', async () => {
  assert.equal((await call({ path: '/api/nope' })).status, 404);
});

test('POST endpoints refuse other methods', async () => {
  assert.equal((await call({ method: 'GET', path: '/api/discover' })).status, 405);
});

test('requests from other websites are refused', async () => {
  const r = await call({ path: '/api/discover', headers: { origin: 'https://evil.test' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('only JSON bodies are accepted', async () => {
  const r = await call({ path: '/api/discover', headers: { 'content-type': 'text/plain' }, body: 'hi' });
  assert.equal(r.status, 415);
});

test('with an access code set, the API is locked until it is entered', async () => {
  const env = { ACCESS_CODE: 'open-sesame' };
  const r = await call({ path: '/api/discover', body: '{}', env });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'locked');
  const bad = await call({ path: '/api/unlock', body: JSON.stringify({ code: 'wrong' }), env });
  assert.equal(bad.status, 401);
  const good = await call({ path: '/api/unlock', body: JSON.stringify({ code: 'open-sesame' }), env });
  assert.equal(good.status, 200);
  assert.match(good.headers['set-cookie'] ?? '', /ss_access=.*HttpOnly/);
});

test('with accounts on, AI drafts need a signed-in user', async () => {
  const r = await call({ path: '/api/draft', body: '{}', env: ACCOUNTS });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'signin');
  // A token that isn't a valid Supabase JWT is treated as signed out
  const forged = await call({ path: '/api/draft', body: '{}', env: ACCOUNTS, headers: { authorization: 'Bearer not-a-jwt' } });
  assert.equal(forged.status, 401);
  assert.equal(forged.body.code, 'signin');
});

test('oversized bodies are refused', async () => {
  const r = await call({ path: '/api/discover', body: JSON.stringify({ keywords: ['x'.repeat(40_000)] }) });
  assert.equal(r.status, 413);
});

test('bad JSON is a 400', async () => {
  const r = await call({ path: '/api/discover', body: '{not json' });
  assert.equal(r.status, 400);
});

test('rate limits answer 429 with Retry-After', async () => {
  // The discover limit is 6 a minute; bad JSON stops each request before it reaches the sources
  const send = () => call({ path: '/api/discover', body: '{bad', ip: '10.9.9.9' });
  for (let i = 0; i < 6; i++) assert.equal((await send()).status, 400);
  const limited = await send();
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, 'rate_limited');
  assert.ok(Number(limited.headers['retry-after']) > 0);
});
