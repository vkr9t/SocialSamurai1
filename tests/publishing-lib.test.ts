/** How the app decides to send a reply (src/lib/publishing.ts). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishKey, publishPlan, xAllowsDirect, xIntentUrl } from '../src/lib/publishing.ts';
import type { Opportunity, SocialAccount } from '../src/types/index.ts';

const convo = (o: Partial<Opportunity>) => ({ id: 'x_123', platform: 'x', text: 'any tool for this?', handle: '@someone', url: 'https://x.com/someone/status/123', ...o }) as Opportunity;
const acct = (a: Partial<SocialAccount>): SocialAccount => ({ platform: 'x', connected: true, handle: '@founder', health: 'ok', ...a });

test('X: direct only when the author mentioned you (or it’s your own post); otherwise X opens with the reply', () => {
  assert.equal(publishPlan(convo({ text: 'hey @founder, any tool for this?' }), [acct({})]).kind, 'direct');
  assert.equal(publishPlan(convo({ text: 'hey @founder_fan, any tool?' }), [acct({})]).kind, 'x-handoff', 'a longer handle is not a mention');
  assert.equal(publishPlan(convo({ text: 'mail me at a@founder.com' }), [acct({})]).kind, 'x-handoff', 'an email address is not a mention');
  assert.equal(publishPlan(convo({ handle: '@Founder' }), [acct({})]).kind, 'direct', 'your own post');
  assert.deepEqual(publishPlan(convo({}), []), { kind: 'x-handoff', reason: 'not-connected' });
  const plan = publishPlan(convo({ text: '@founder hi' }), [acct({ health: 'reconnect' })]);
  assert.equal(plan.kind === 'x-handoff' && plan.reason, 'reconnect');
  assert.equal(xAllowsDirect(convo({ text: '(@FOUNDER) thoughts?' }), '@founder'), true);
});

test('Reddit and Bluesky post directly when connected and healthy; Hacker News and Stack Exchange never', () => {
  assert.equal(publishPlan(convo({ platform: 'reddit' }), [acct({ platform: 'reddit' })]).kind, 'direct');
  assert.deepEqual(publishPlan(convo({ platform: 'reddit' }), []), { kind: 'handoff', reason: 'not-connected' });
  assert.equal(publishPlan(convo({ platform: 'bluesky' }), [acct({ platform: 'bluesky', health: 'reconnect' })]).kind, 'handoff');
  assert.deepEqual(publishPlan(convo({ platform: 'hn' }), [acct({})]), { kind: 'handoff', reason: 'no-api' });
});

test('the X compose link replies to the right post with the text filled in', () => {
  const u = new URL(xIntentUrl(convo({}), 'Try this & that — ok?')!);
  assert.equal(u.origin + u.pathname, 'https://x.com/intent/tweet');
  assert.equal(u.searchParams.get('in_reply_to'), '123');
  assert.equal(u.searchParams.get('text'), 'Try this & that — ok?');
  assert.equal(xIntentUrl(convo({ id: 'o2', url: undefined }), 'x'), null, 'no post id, no link');
});

test('publish keys: same conversation and text, same key; anything else, a new one — and always one the server accepts', () => {
  const a = publishKey('rd_abc', 'Hello there');
  assert.equal(a, publishKey('rd_abc', '  Hello there  '));
  assert.notEqual(a, publishKey('rd_abc', 'Hello there!'));
  assert.notEqual(a, publishKey('rd_abd', 'Hello there'));
  assert.notEqual(a, publishKey('rd_abc', 'Hello there', 'handoff'));
  for (const k of [a, publishKey('weird id/with spaces?'.repeat(10), 'x')]) assert.match(k, /^[A-Za-z0-9:_.-]{8,120}$/);
});
