/**
 * The API as one Vercel function. scripts/vercel-output.mjs bundles this into .vercel/output, and every
 * /api request is routed here; the site itself is served as static files.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApi } from './api.ts';
import { securityHeaders } from './security.ts';

// Vercel's edge sits in front of every request and sets X-Forwarded-For / -Proto
const env = { TRUST_PROXY: '1', ...process.env } as Record<string, string>;

/** Puts back the URL the browser asked for: /api/<__path>?<the rest of the query> */
export function originalUrl(url: string): string {
  const u = new URL(url, 'http://x');
  const path = u.searchParams.get('__path');
  if (path === null) return url;
  u.searchParams.delete('__path');
  const route = u.pathname.startsWith('/api/') ? u.pathname : `/api${path.startsWith('/') ? path : `/${path}`}`;
  return route + u.search;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    req.url = originalUrl(req.url ?? '/api');
    securityHeaders(req, res, env);
    if (await handleApi(req, res, env)) return;
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Not found' }));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.statusCode = 500;
    res.end('Server error');
  }
}
