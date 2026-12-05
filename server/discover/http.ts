/**
 * The collector's HTTP client. Every source goes through it, so every request is polite and resilient:
 * - one queue per host, with a minimum gap between requests,
 * - the host's own rate-limit headers are respected (when it says "0 left", we wait for the reset),
 * - 429s and 5xx errors are retried with backoff (honouring Retry-After); every request has a timeout,
 * - responses are cached briefly, so overlapping searches don't fetch the same URL twice.
 * Official APIs and public feeds only: no logins, no browser disguise, nothing that gets around a block.
 */

export class HttpError extends Error {
  status: number;
  /** Milliseconds until the host will accept requests again, when known */
  retryAfter?: number;
  constructor(status: number, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export const USER_AGENT = 'SocialSamurai/0.2 (+https://socialsamurai.dev; conversation discovery)';

/** Minimum gap between requests to one host, in ms (from each API's published limits, with margin). */
const GAP_MS: Record<string, number> = {
  'hn.algolia.com': 120,
  'api.stackexchange.com': 250,
  'oauth.reddit.com': 700, // 100 requests a minute with OAuth
  'www.reddit.com': 1000,
  'api.x.com': 1100,
  'bsky.social': 300,
};
const DEFAULT_GAP_MS = 500;
const TIMEOUT_MS = 12_000;
/** Longest we'll wait inside one request for a rate limit; beyond this we fail fast with a clear message */
const MAX_WAIT_MS = 10_000;

const settings = { gapScale: 1, backoffMs: 800, maxWaitMs: MAX_WAIT_MS };

/** Tests use this to run without real delays. */
export function configureHttp(o: Partial<typeof settings>) {
  Object.assign(settings, o);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface HostState {
  next: number;
  blockedUntil: number;
  chain: Promise<void>;
}
const hosts = new Map<string, HostState>();
const hostState = (host: string) => {
  let h = hosts.get(host);
  if (!h) {
    h = { next: 0, blockedUntil: 0, chain: Promise.resolve() };
    hosts.set(host, h);
  }
  return h;
};

/** Mark a host as unavailable for a while (e.g. Stack Exchange's `backoff` field). */
export function blockHost(host: string, ms: number) {
  const h = hostState(host);
  h.blockedUntil = Math.max(h.blockedUntil, Date.now() + ms);
}

/** Waits for this host's turn: requests to one host go out one at a time, spaced by its gap. */
function turn(host: string): Promise<void> {
  const h = hostState(host);
  const run = h.chain.then(async () => {
    const blocked = h.blockedUntil - Date.now();
    if (blocked > settings.maxWaitMs) throw new HttpError(429, `${host} is rate limited for another ${Math.ceil(blocked / 1000)} seconds.`, blocked);
    const wait = Math.max(h.next, h.blockedUntil) - Date.now();
    if (wait > 0) await sleep(wait);
    h.next = Date.now() + (GAP_MS[host] ?? DEFAULT_GAP_MS) * settings.gapScale;
  });
  h.chain = run.catch(() => undefined);
  return run;
}

/** Retry-After as milliseconds (seconds or an HTTP date). */
function retryAfterMs(headers: Headers): number | undefined {
  const v = headers.get('retry-after');
  if (!v) return undefined;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

/**
 * Reads the common rate-limit headers (Reddit's x-ratelimit-*, X's x-rate-limit-*, Bluesky's ratelimit-*).
 * A reset value is either seconds from now or a Unix time; when nothing is left, the host waits for it.
 */
function noteRateLimit(host: string, headers: Headers) {
  const remaining = headers.get('x-ratelimit-remaining') ?? headers.get('x-rate-limit-remaining') ?? headers.get('ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset') ?? headers.get('x-rate-limit-reset') ?? headers.get('ratelimit-reset');
  if (remaining == null || reset == null) return;
  const left = Number(remaining);
  const r = Number(reset);
  if (!Number.isFinite(left) || !Number.isFinite(r) || left >= 1) return;
  const until = r > 1e9 ? r * 1000 : Date.now() + r * 1000;
  blockHost(host, until - Date.now());
}

/* A short cache of successful GETs (public search results), keyed by URL */
const cache = new Map<string, { at: number; ttl: number; body: string }>();
const CACHE_MAX = 300;

export interface RequestOptions extends Omit<RequestInit, 'signal'> {
  /** Cache a successful GET for this many ms (default 0 = no cache) */
  cacheMs?: number;
  /** Retries on 429 / 5xx / network errors (default 2) */
  retries?: number;
  /**
   * Made with one user's own token (posting, their profile): their limits are theirs alone, so it skips
   * the shared per-host queue and never blocks the host for everyone else.
   */
  user?: boolean;
}

/** Fetches a URL politely and returns the response body as text. Throws HttpError on failure. */
export async function request(url: string, opts: RequestOptions = {}): Promise<string> {
  const { cacheMs = 0, retries = 2, user = false, ...init } = opts;
  const method = (init.method ?? 'GET').toUpperCase();
  const key = method === 'GET' && cacheMs > 0 ? url : '';
  if (key) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) return hit.body;
  }
  const host = new URL(url).host;
  const headers = new Headers(init.headers);
  if (!headers.has('user-agent')) headers.set('user-agent', USER_AGENT);
  if (!headers.has('accept')) headers.set('accept', 'application/json');

  for (let attempt = 0; ; attempt++) {
    if (!user) await turn(host);
    let res: Response;
    try {
      res = await fetch(url, { ...init, method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      if (attempt < retries) {
        await sleep(settings.backoffMs * 2 ** attempt * (0.75 + Math.random() * 0.5));
        continue;
      }
      const msg = (e as Error).name === 'TimeoutError' ? 'timed out' : (e as Error).message;
      throw new HttpError(0, `Couldn’t reach ${host}: ${msg}`);
    }
    if (!user) noteRateLimit(host, res.headers);
    if (res.ok) {
      const body = await res.text();
      if (key) {
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
        cache.set(key, { at: Date.now(), ttl: cacheMs, body });
      }
      return body;
    }
    const wait = retryAfterMs(res.headers);
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const ms = wait ?? settings.backoffMs * 2 ** attempt * (0.75 + Math.random() * 0.5);
      if (ms > settings.maxWaitMs) {
        if (!user) blockHost(host, ms);
        throw new HttpError(res.status, `${host} asked us to slow down — try again in ${Math.ceil(ms / 1000)} seconds.`, ms);
      }
      await sleep(ms);
      continue;
    }
    if (res.status === 429 && wait && !user) blockHost(host, wait);
    const body = await res.text().catch(() => '');
    throw new HttpError(res.status, `${res.status} ${res.statusText}${body ? ` — ${body.replace(/\s+/g, ' ').slice(0, 180)}` : ''}`, wait);
  }
}

/** request() + JSON.parse. */
export async function getJson<T>(url: string, opts: RequestOptions = {}): Promise<T> {
  const text = await request(url, opts);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(502, `Expected JSON from ${new URL(url).host}`);
  }
}

/** Clears the cache and per-host state (tests). */
export function resetHttp() {
  cache.clear();
  hosts.clear();
}
