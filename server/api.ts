/**
 * The API as plain Node middleware, so the same code runs inside the Vite dev server
 * and in the production server (server/index.ts).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { discover, parseDiscoverRequest } from './discover/index.ts';
import type { Env } from './discover/sources.ts';
import { DraftRefusedError, NotConfiguredError, draftReplies, parseDraftRequest } from './respond/draft.ts';

const MAX_BODY = 32 * 1024;

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Request too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('Body must be JSON'));
      }
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Returns true if the request was an API request and has been handled. */
export async function handleApi(req: IncomingMessage, res: ServerResponse, env: Env): Promise<boolean> {
  const path = (req.url ?? '').split('?')[0];
  if (!path.startsWith('/api/')) return false;

  if (path === '/api/health') {
    send(res, 200, { ok: true });
    return true;
  }

  if (path === '/api/discover') {
    if (req.method !== 'POST') {
      send(res, 405, { error: 'Use POST' });
      return true;
    }
    let parsed;
    try {
      parsed = parseDiscoverRequest(await readJson(req));
    } catch (e) {
      send(res, 400, { error: (e as Error).message });
      return true;
    }
    try {
      send(res, 200, await discover(parsed, env));
    } catch (e) {
      console.error('[discover]', e);
      send(res, 500, { error: 'Search failed. Try again in a moment.' });
    }
    return true;
  }

  if (path === '/api/draft') {
    if (req.method !== 'POST') {
      send(res, 405, { error: 'Use POST' });
      return true;
    }
    let parsed;
    try {
      parsed = parseDraftRequest(await readJson(req));
    } catch (e) {
      send(res, 400, { error: (e as Error).message });
      return true;
    }
    try {
      send(res, 200, await draftReplies(parsed, env));
    } catch (e) {
      if (e instanceof NotConfiguredError) send(res, 503, { error: e.message, code: 'not_configured' });
      else if (e instanceof DraftRefusedError) send(res, 422, { error: e.message, code: 'refused' });
      else {
        console.error('[draft]', e);
        send(res, 502, { error: 'Drafting failed. Try again in a moment.' });
      }
    }
    return true;
  }

  send(res, 404, { error: 'Not found' });
  return true;
}
