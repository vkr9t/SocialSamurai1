/** The API's protections: rate limits, AI draft caps, same-origin check and access code. */
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';
import {
  checkCode,
  hasAccess,
  rateLimit,
  refundDraftBudget,
  sameOrigin,
  takeDraftBudget,
  takeUserDraftBudget,
  userDraftsLeft,
} from '../server/security.ts';

const req = (headers: Record<string, string>) => ({ headers, socket: {} }) as unknown as IncomingMessage;

test('rate limit allows up to the max, then says how long to wait', () => {
  const limit = { max: 3, windowMs: 60_000 };
  const t = 1_000_000;
  assert.equal(rateLimit('t1', limit, t), 0);
  assert.equal(rateLimit('t1', limit, t), 0);
  assert.equal(rateLimit('t1', limit, t), 0);
  assert.equal(rateLimit('t1', limit, t + 1_000), 59);
  // Other callers have their own bucket
  assert.equal(rateLimit('t2', limit, t), 0);
  // A new window starts once the old one ends
  assert.equal(rateLimit('t1', limit, t + 60_000), 0);
});

test('each user has a daily AI draft cap, and it resets the next day', () => {
  const env = { DRAFT_USER_DAILY_LIMIT: '2' };
  const day1 = new Date('2026-12-01T10:00:00Z');
  assert.equal(userDraftsLeft('u1', env, day1), 2);
  assert.equal(takeUserDraftBudget('u1', env, day1), true);
  assert.equal(takeUserDraftBudget('u1', env, day1), true);
  assert.equal(takeUserDraftBudget('u1', env, day1), false);
  assert.equal(userDraftsLeft('u1', env, day1), 0);
  // Another user is unaffected
  assert.equal(takeUserDraftBudget('u2', env, day1), true);
  const day2 = new Date('2026-12-02T00:00:01Z');
  assert.equal(userDraftsLeft('u1', env, day2), 2);
  assert.equal(takeUserDraftBudget('u1', env, day2), true);
});

test('a refund gives the user their draft back', () => {
  const env = { DRAFT_USER_DAILY_LIMIT: '1' };
  const now = new Date();
  assert.equal(takeUserDraftBudget('u3', env, now), true);
  assert.equal(userDraftsLeft('u3', env, now), 0);
  refundDraftBudget('u3');
  assert.equal(userDraftsLeft('u3', env, now), 1);
});

test('the global daily cap stops drafts for everyone', () => {
  const env = { DRAFT_DAILY_LIMIT: '2' };
  const day = new Date('2027-01-01T12:00:00Z');
  assert.equal(takeDraftBudget(env, day), true);
  assert.equal(takeDraftBudget(env, day), true);
  assert.equal(takeDraftBudget(env, day), false);
  assert.equal(takeDraftBudget(env, new Date('2027-01-02T12:00:00Z')), true);
});

test('only this site (or listed origins) may call the API from a browser', () => {
  assert.equal(sameOrigin(req({ host: 'app.test' }), {}), true); // no Origin: curl, server-to-server
  assert.equal(sameOrigin(req({ host: 'app.test', origin: 'https://app.test' }), {}), true);
  assert.equal(sameOrigin(req({ host: 'app.test', origin: 'https://evil.test' }), {}), false);
  assert.equal(sameOrigin(req({ host: 'app.test', origin: 'not a url' }), {}), false);
  assert.equal(sameOrigin(req({ host: 'app.test', origin: 'https://www.app.test' }), { ALLOWED_ORIGINS: 'https://www.app.test' }), true);
});

test('the access code is checked exactly, and unlocks with its cookie only', () => {
  const env = { ACCESS_CODE: 'open-sesame' };
  assert.equal(checkCode('open-sesame', env), true);
  assert.equal(checkCode(' open-sesame ', env), true);
  assert.equal(checkCode('open-sesam', env), false);
  assert.equal(checkCode(42, env), false);
  assert.equal(checkCode('anything', {}), false);
  assert.equal(hasAccess(req({}), {}), true); // no code set: open
  assert.equal(hasAccess(req({}), env), false);
  assert.equal(hasAccess(req({ cookie: 'ss_access=forged' }), env), false);
});
