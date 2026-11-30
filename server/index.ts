/**
 * Production server: serves the built site from dist/ and the API from /api.
 *   npm run build && npm start
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { handleApi } from './api.ts';
import { securityHeaders } from './security.ts';

for (const f of ['.env', '.env.local']) if (existsSync(f)) process.loadEnvFile(f);

if (!process.env.ACCESS_CODE) {
  console.warn('[security] ACCESS_CODE is not set: anyone who can reach this server can use the API. Set it before going public.');
}
if (!process.env.TRUST_PROXY) {
  console.warn('[security] TRUST_PROXY is not set. Behind a reverse proxy or load balancer, set TRUST_PROXY=1 so rate limits see real client IPs.');
}

const DIST = join(import.meta.dirname, '..', 'dist');
const PORT = Number(process.env.PORT ?? 8787);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

createServer(async (req, res) => {
  try {
    securityHeaders(req, res, process.env);
    if (await handleApi(req, res, process.env)) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.end();
      return;
    }
    let urlPath: string;
    try {
      urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    } catch {
      res.statusCode = 400;
      res.end('Bad request');
      return;
    }
    let file = normalize(join(DIST, urlPath));
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    // Vite fingerprints everything under /assets, so those can be cached forever; the HTML must not be.
    res.setHeader('Cache-Control', file.includes(`${join(DIST, 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.end('Server error');
  }
}).listen(PORT, () => console.log(`SocialSamurai on http://localhost:${PORT}`));
