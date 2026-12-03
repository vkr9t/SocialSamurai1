/** The rule-based scorer (server/discover/score.ts): what counts as intent, and when a post is dropped. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scorePost } from '../server/discover/score.ts';
import type { RawPost } from '../server/discover/types.ts';

const req = (keywords: string[]) => ({ keywords, profile: { product: 'social listening tool for founders', audience: 'founders and marketers' } });
const post = (text: string, extra: Partial<RawPost> = {}): RawPost => ({
  id: 'p1',
  source: 'reddit',
  author: 'a',
  handle: 'u/a',
  text,
  url: 'https://example.test/p1',
  createdAt: new Date(),
  points: 3,
  comments: 2,
  matched: '',
  ...extra,
});

test('asking for a tool is the strongest intent', () => {
  const o = scorePost(post('Can anyone recommend a social listening tool for a small startup?'), req(['social listening']))!;
  assert.equal(o.intent, 'Asking for a tool');
  assert.ok(o.signals.intent >= 95);
});

test('"is there a way" is a request for advice, not for a tool', () => {
  const o = scorePost(post('Is there a way to track social listening mentions without paying?'), req(['social listening']))!;
  assert.equal(o.intent, 'Seeking advice');
});

test('"is there an app" still asks for a tool', () => {
  const o = scorePost(post('Is there an app for social listening that works on Reddit?'), req(['social listening']))!;
  assert.equal(o.intent, 'Asking for a tool');
});

test('looking to switch counts as comparing options', () => {
  const o = scorePost(post('We need an alternative to Brand24 for social listening, what do you use?'), req(['social listening']))!;
  assert.equal(o.intent, 'Comparing options');
});

test('a phrase used in passing is only a discussion', () => {
  const o = scorePost(post('Social listening is overrated and most teams never act on it anyway.'), req(['social listening']))!;
  assert.equal(o.intent, 'Discussion');
  assert.ok(o.signals.intent <= 20);
});

test('quoted lines are someone else’s words and are ignored', () => {
  const o = scorePost(post('> can anyone recommend a social listening tool?\nI agree with this, social listening matters a lot for us.'), req(['social listening']))!;
  assert.equal(o.intent, 'Discussion');
});

test('posts without your phrase, or too short, are dropped', () => {
  assert.equal(scorePost(post('Can anyone recommend a CRM for a tiny agency team please?'), req(['social listening'])), null);
  assert.equal(scorePost(post('social listening?'), req(['social listening'])), null);
});

test('fresher, better-fitting posts score higher', () => {
  const text = 'Can anyone recommend a social listening tool for founders and marketers?';
  const fresh = scorePost(post(text), req(['social listening']))!;
  const old = scorePost(post(text, { createdAt: new Date(Date.now() - 5 * 86_400_000) }), req(['social listening']))!;
  assert.ok(fresh.score > old.score);
  assert.ok(fresh.signals.fit > 20, 'overlaps with the product description');
  assert.match(fresh.why, /Asks directly for a tool/);
});
