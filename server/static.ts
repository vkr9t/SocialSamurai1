/**
 * Serves the built site from dist/:
 * - fingerprinted files under /assets are cached forever, everything else is revalidated,
 * - text files (JS, CSS, HTML, SVG, JSON…) are compressed with Brotli or gzip, once per file version,
 * - a missing file (a path with an extension) is a 404; any other path gets index.html, so the app's
 *   own routes work on reload.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt', '.xml', '.webmanifest']);

type Encoding = 'br' | 'gzip' | 'identity';
/** Compressed bodies, keyed by file + modification time + encoding. Built files never change in place. */
const cache = new Map<string, Buffer>();

function pickEncoding(req: IncomingMessage): Encoding {
  const accept = String(req.headers['accept-encoding'] ?? '');
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return 'identity';
}

function body(file: string, mtime: number, enc: Encoding): Buffer {
  const key = `${file}|${mtime}|${enc}`;
  let buf = cache.get(key);
  if (!buf) {
    const raw = readFileSync(file);
    buf =
      enc === 'br'
        ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
        : enc === 'gzip'
          ? gzipSync(raw, { level: 9 })
          : raw;
    if (cache.size > 400) cache.clear();
    cache.set(key, buf);
  }
  return buf;
}

export function serveStatic(req: IncomingMessage, res: ServerResponse, dist: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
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
  const root = normalize(dist);
  let file = normalize(join(root, urlPath));
  const inside = file === root || file.startsWith(root + sep);
  const found = inside && existsSync(file) && statSync(file).isFile();
  if (!found) {
    // A missing script or image must not get the HTML page back (the browser would report a confusing error)
    if (!inside || extname(urlPath)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end('Not found');
      return;
    }
    file = join(root, 'index.html');
  }

  const ext = extname(file).toLowerCase();
  const stat = statSync(file);
  res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
  // Vite fingerprints everything under /assets, so those can be cached forever; the rest must be revalidated.
  res.setHeader('Cache-Control', file.startsWith(join(root, 'assets') + sep) ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.setHeader('Last-Modified', stat.mtime.toUTCString());

  const since = Date.parse(String(req.headers['if-modified-since'] ?? ''));
  if (!Number.isNaN(since) && Math.floor(stat.mtimeMs / 1000) <= Math.floor(since / 1000)) {
    res.statusCode = 304;
    res.end();
    return;
  }

  const compressible = COMPRESSIBLE.has(ext) && stat.size > 1024;
  if (compressible) res.setHeader('Vary', 'Accept-Encoding');
  const enc = compressible ? pickEncoding(req) : 'identity';
  if (enc !== 'identity') res.setHeader('Content-Encoding', enc);
  const out = body(file, stat.mtimeMs, enc);
  res.setHeader('Content-Length', out.length);
  res.statusCode = 200;
  res.end(req.method === 'HEAD' ? undefined : out);
}
