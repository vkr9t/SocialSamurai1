import assert from 'node:assert/strict';
import { test } from 'node:test';
import { originalUrl } from '../server/vercel.ts';

test('puts back the route Vercel passed as __path', () => {
  assert.equal(originalUrl('/api?__path=/sources'), '/api/sources');
  assert.equal(originalUrl('/api?__path=%2Fconnect%2Fx%2Fcallback&code=abc&state=s'), '/api/connect/x/callback?code=abc&state=s');
  assert.equal(originalUrl('/api?__path='), '/api/');
});

test('leaves a URL that already has the route alone (minus __path)', () => {
  assert.equal(originalUrl('/api/sources'), '/api/sources');
  assert.equal(originalUrl('/api/connect/x/callback?code=abc&__path=/connect/x/callback'), '/api/connect/x/callback?code=abc');
});
