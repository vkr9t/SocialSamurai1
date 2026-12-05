/**
 * Production server: serves the built site from dist/ and the API from /api.
 *   npm run build && npm start
 */
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { handleApi } from './api.ts';
import { startScheduler } from './connect/schedule.ts';
import { securityHeaders } from './security.ts';
import { serveStatic } from './static.ts';

for (const f of ['.env', '.env.local']) if (existsSync(f)) process.loadEnvFile(f);

if (!process.env.ACCESS_CODE) {
  console.warn('[security] ACCESS_CODE is not set: anyone who can reach this server can use the API. Set it before going public.');
}
if (!process.env.TRUST_PROXY) {
  console.warn('[security] TRUST_PROXY is not set. Behind a reverse proxy or load balancer, set TRUST_PROXY=1 so rate limits see real client IPs.');
}

const DIST = join(import.meta.dirname, '..', 'dist');
const PORT = Number(process.env.PORT ?? 8787);

createServer(async (req, res) => {
  try {
    securityHeaders(req, res, process.env);
    if (await handleApi(req, res, process.env)) return;
    serveStatic(req, res, DIST);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.statusCode = 500;
    res.end('Server error');
  }
}).listen(PORT, () => console.log(`SocialSamurai on http://localhost:${PORT}`));

// Scheduled posts go out on time even when nobody has the app open
startScheduler(process.env);
