/** The production file server (server/static.ts), against a temporary dist folder. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { serveStatic } from '../server/static.ts';

const dist = mkdtempSync(join(tmpdir(), 'ss-dist-'));
mkdirSync(join(dist, 'assets'));
const HTML = '<!doctype html><title>SocialSamurai</title>';
const JS = `console.log(${JSON.stringify('x'.repeat(5000))});`;
writeFileSync(join(dist, 'index.html'), HTML);
writeFileSync(join(dist, 'assets', 'app-abc123.js'), JS);
writeFileSync(join(dist, 'robots.txt'), 'User-agent: *\nAllow: /\n');
writeFileSync(join(dist, 'logo.webp'), Buffer.alloc(4000, 1));

interface Got {
  status: number;
  headers: Record<string, string | number>;
  body: Buffer;
}

function get(path: string, headers: Record<string, string> = {}, method = 'GET'): Got {
  const got: Got = { status: 0, headers: {}, body: Buffer.alloc(0) };
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader: (k: string, v: string | number) => (got.headers[k.toLowerCase()] = v),
    end: (b?: Buffer | string) => {
      got.status = res.statusCode;
      got.body = b === undefined ? Buffer.alloc(0) : Buffer.from(b);
    },
  } as unknown as ServerResponse & { statusCode: number };
  serveStatic({ method, url: path, headers } as IncomingMessage, res, dist);
  return got;
}

test('the home page is served and must be revalidated', () => {
  const r = get('/');
  assert.equal(r.status, 200);
  assert.equal(r.body.toString(), HTML);
  assert.equal(r.headers['cache-control'], 'no-cache');
  assert.match(String(r.headers['content-type']), /text\/html/);
});

test('app routes without a file fall back to the page', () => {
  const r = get('/opportunities');
  assert.equal(r.status, 200);
  assert.equal(r.body.toString(), HTML);
});

test('a missing file is a 404, not the HTML page', () => {
  const r = get('/assets/app-old999.js');
  assert.equal(r.status, 404);
  assert.match(String(r.headers['content-type']), /text\/plain/);
});

test('fingerprinted assets are cached for a year', () => {
  const r = get('/assets/app-abc123.js');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.match(String(r.headers['content-type']), /text\/javascript/);
});

test('text is compressed with Brotli or gzip, as the browser allows', () => {
  const br = get('/assets/app-abc123.js', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(br.headers.vary, 'Accept-Encoding');
  assert.ok(br.body.length < JS.length / 10);
  assert.equal(brotliDecompressSync(br.body).toString(), JS);

  const gz = get('/assets/app-abc123.js', { 'accept-encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(gz.body).toString(), JS);

  const plain = get('/assets/app-abc123.js');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.body.toString(), JS);
});

test('images are sent as they are', () => {
  const r = get('/logo.webp', { 'accept-encoding': 'br' });
  assert.equal(r.headers['content-type'], 'image/webp');
  assert.equal(r.headers['content-encoding'], undefined);
  assert.equal(r.body.length, 4000);
});

test('robots.txt has a text content type', () => {
  assert.match(String(get('/robots.txt').headers['content-type']), /text\/plain/);
});

test('an unchanged file answers 304', () => {
  const first = get('/assets/app-abc123.js');
  const again = get('/assets/app-abc123.js', { 'if-modified-since': String(first.headers['last-modified']) });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
});

test('HEAD sends headers only', () => {
  const r = get('/', {}, 'HEAD');
  assert.equal(r.status, 200);
  assert.equal(r.body.length, 0);
  assert.equal(r.headers['content-length'], Buffer.byteLength(HTML));
});

test('paths cannot escape the dist folder', () => {
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/assets/../../secret.txt']) {
    const r = get(p);
    assert.notEqual(r.status, 200, p);
  }
  assert.equal(get('/%E0%A4%A').status, 400);
});

test('only GET and HEAD are allowed', () => {
  const r = get('/', {}, 'POST');
  assert.equal(r.status, 405);
  assert.equal(r.headers.allow, 'GET, HEAD');
});
