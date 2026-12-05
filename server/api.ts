/**
 * The API as plain Node middleware, so the same code runs inside the Vite dev server
 * and in the production server (server/index.ts).
 *
 * Every /api request goes through the same checks, in this order:
 * method -> same origin -> JSON content type -> access code -> rate limit -> body.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DiscoverRequest, DiscoverResponse } from '../src/types/index.ts';
import { discover, parseDiscoverRequest } from './discover/index.ts';
import { sourceInfo, type Env } from './discover/sources.ts';
import { DraftRefusedError, NotConfiguredError, draftReplies, parseDraftRequest } from './respond/draft.ts';
import { accountsOn, bearerToken, userFrom } from './auth.ts';
import { HttpError as UpstreamError } from './discover/http.ts';
import { callback as connectCallback, check as checkConnection, connectBluesky, connections, disconnect, start as connectStart } from './connect/flow.ts';
import { publications, publish, removePublication } from './connect/publish.ts';
import { runDue, schedulerOn, viewScheduled } from './connect/schedule.ts';
import { listScheduled, NoScheduleError, serviceKey } from './connect/store.ts';
import { ApiError } from './connect/tokens.ts';
import {
  accessRequired,
  checkCode,
  clientIp,
  hasAccess,
  limits,
  rateLimit,
  refundDraftBudget,
  safeEqual,
  sameOrigin,
  setAccessCookie,
  takeDraftBudget,
  takeUserDraftBudget,
  userDraftsLeft,
  type Limit,
} from './security.ts';

const MAX_BODY = 32 * 1024;

class HttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) tooLarge = true;
      else chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return reject(new HttpError(413, 'Request too large'));
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new HttpError(400, 'Body must be JSON'));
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

/** Shared checks for POST endpoints. Throws HttpError when the request should stop here. */
function guardPost(req: IncomingMessage, env: Env, limit: Limit, bucket: string, opts: { needsAccess: boolean; userId?: string | null }) {
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST');
  if (!sameOrigin(req, env)) throw new HttpError(403, 'Requests from other sites are not allowed.');
  // A JSON content type forces a CORS preflight for cross-site browser requests, which we never answer.
  if (!String(req.headers['content-type'] ?? '').includes('application/json')) throw new HttpError(415, 'Send JSON (Content-Type: application/json).');
  // A signed-in account is stronger than the shared access code, so it passes the gate
  if (opts.needsAccess && !opts.userId && !hasAccess(req, env)) throw new HttpError(401, 'Enter the access code to use SocialSamurai.', 'locked');
  // Limits follow the account when there is one, otherwise the network address
  const wait = rateLimit(`${bucket}:${opts.userId ? `u:${opts.userId}` : clientIp(req, env)}`, limit);
  if (wait) throw new HttpError(429, `Too many requests. Try again in ${wait} seconds.`, 'rate_limited');
}

/* Repeat searches within a few minutes reuse the last result instead of hitting the sources again. */
const DISCOVER_TTL_MS = 5 * 60_000;
const discoverCache = new Map<string, { at: number; value: DiscoverResponse }>();
async function cachedDiscover(req: DiscoverRequest, env: Env): Promise<DiscoverResponse> {
  const key = JSON.stringify([[...req.keywords].sort(), req.profile]);
  const hit = discoverCache.get(key);
  if (hit && Date.now() - hit.at < DISCOVER_TTL_MS) return hit.value;
  const value = await discover(req, env);
  if (discoverCache.size > 500) discoverCache.clear();
  discoverCache.set(key, { at: Date.now(), value });
  return value;
}

/** Returns true if the request was an API request and has been handled. */
export async function handleApi(req: IncomingMessage, res: ServerResponse, env: Env): Promise<boolean> {
  const path = (req.url ?? '').split('?')[0];
  if (!path.startsWith('/api/')) return false;
  const L = limits(env);

  try {
    // Hosts without a long-running server (Vercel): a cron calls this to post everyone's due posts
    if (path === '/api/scheduled/cron') {
      const secret = env.CRON_SECRET;
      const key = serviceKey(env);
      if (!secret || !key || !accountsOn(env)) throw new HttpError(503, 'Set CRON_SECRET and SUPABASE_SECRET_KEY to post scheduled posts from a cron.');
      if (!safeEqual(String(req.headers.authorization ?? ''), `Bearer ${secret}`)) throw new HttpError(401, 'Not allowed');
      const changed = await runDue(env, { service: key });
      const posted = changed.filter((r) => r.status === 'posted').length;
      send(res, 200, { posted, notPosted: changed.length - posted });
      return true;
    }

    // Connected accounts (OAuth) and publishing through them; see server/connect/
    const conn = /^\/api\/connect\/(x|reddit|bluesky)(?:\/(start|callback|disconnect|check))?$/.exec(path);
    const posting = path === '/api/publish' || path === '/api/publications' || path === '/api/publications/remove' || path === '/api/scheduled/run';
    if (path === '/api/connections' || conn || posting) {
      if (!accountsOn(env)) throw new HttpError(503, 'Accounts aren’t set up on this server.');
      const platform = conn?.[1] as 'x' | 'reddit' | 'bluesky' | undefined;
      const action = conn?.[2];
      // The platform's redirect back: a plain browser navigation, checked against the sealed cookie
      if (action === 'callback') {
        if (req.method !== 'GET' || platform === 'bluesky') throw new HttpError(405, 'Use GET');
        const to = await connectCallback(req, env, platform!, new URL(req.url ?? '', 'http://x').searchParams);
        res.statusCode = 302;
        res.setHeader('Location', to);
        res.setHeader('Set-Cookie', 'ss_connect=; Path=/api/connect; HttpOnly; SameSite=Lax; Max-Age=0');
        res.setHeader('Cache-Control', 'no-store');
        res.end();
        return true;
      }
      const jwt = bearerToken(req);
      const userId = await userFrom(req, env);
      if (!userId) throw new HttpError(401, posting ? 'Sign in to post from SocialSamurai.' : 'Sign in to connect accounts.', 'signin');
      const user = { id: userId, jwt };
      if (path === '/api/connections') {
        if (req.method !== 'GET') throw new HttpError(405, 'Use GET');
        send(res, 200, await connections(env, jwt));
        return true;
      }
      if (path === '/api/publications') {
        if (req.method !== 'GET') throw new HttpError(405, 'Use GET');
        send(res, 200, await publications(env, jwt));
        return true;
      }
      if (path === '/api/publish') {
        guardPost(req, env, L.publish, 'publish', { needsAccess: false, userId });
        // A second, hourly ceiling: nobody floods a platform from here, even by accident
        const wait = rateLimit(`publish-hour:u:${userId}`, L.publishHour);
        if (wait) throw new HttpError(429, `That’s a lot of posting for one hour. Try again in ${wait} seconds.`, 'rate_limited');
        send(res, 200, { publication: await publish(env, user, await readJson(req)) });
        return true;
      }
      // Posts anything of yours that's due, then returns all your scheduled posts
      if (path === '/api/scheduled/run') {
        guardPost(req, env, L.schedule, 'schedule', { needsAccess: false, userId });
        const autonomous = schedulerOn(env);
        try {
          await runDue(env, { jwt });
          send(res, 200, { posts: (await listScheduled(env, jwt)).map(viewScheduled), autonomous });
        } catch (e) {
          if (!(e instanceof NoScheduleError)) throw e;
          send(res, 200, { posts: [], autonomous: false, setup: e.message });
        }
        return true;
      }
      if (path === '/api/publications/remove') {
        guardPost(req, env, L.publish, 'unpublish', { needsAccess: false, userId });
        send(res, 200, { publication: await removePublication(env, user, await readJson(req)) });
        return true;
      }
      guardPost(req, env, L.draft, 'connect', { needsAccess: false, userId });
      if (action === 'start') {
        if (platform === 'bluesky') throw new HttpError(404, 'Not found');
        const { url, cookie } = connectStart(req, env, platform!, user);
        res.setHeader('Set-Cookie', cookie);
        send(res, 200, { url });
        return true;
      }
      if (action === 'disconnect') {
        await disconnect(env, user, platform!);
        send(res, 200, { ok: true });
        return true;
      }
      if (action === 'check') {
        send(res, 200, { account: await checkConnection(env, user, platform!) });
        return true;
      }
      if (platform === 'bluesky' && !action) {
        send(res, 200, await connectBluesky(env, user, await readJson(req)));
        return true;
      }
      throw new HttpError(404, 'Not found');
    }

    switch (path) {
      case '/api/health':
        send(res, 200, { ok: true });
        return true;

      // Which discovery sources are switched on, and how to switch on the rest (no secrets in here)
      case '/api/sources':
        if (req.method !== 'GET') throw new HttpError(405, 'Use GET');
        send(res, 200, { sources: sourceInfo(env) });
        return true;

      case '/api/session':
        send(res, 200, { locked: !hasAccess(req, env), accessRequired: accessRequired(env) });
        return true;

      case '/api/unlock': {
        guardPost(req, env, L.unlock, 'unlock', { needsAccess: false });
        if (!accessRequired(env)) {
          send(res, 200, { ok: true });
          return true;
        }
        const body = (await readJson(req)) as { code?: unknown };
        if (!checkCode(body.code, env)) throw new HttpError(401, 'That code isn’t right.', 'bad_code');
        setAccessCookie(req, res, env);
        send(res, 200, { ok: true });
        return true;
      }

      case '/api/discover': {
        guardPost(req, env, L.discover, 'discover', { needsAccess: true, userId: await userFrom(req, env) });
        let parsed;
        try {
          parsed = parseDiscoverRequest(await readJson(req));
        } catch (e) {
          throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message);
        }
        try {
          send(res, 200, await cachedDiscover(parsed, env));
        } catch (e) {
          console.error('[discover]', e);
          throw new HttpError(500, 'Search failed. Try again in a moment.');
        }
        return true;
      }

      case '/api/draft': {
        // AI drafts cost money: with accounts on, they need a signed-in user
        const userId = await userFrom(req, env);
        if (accountsOn(env) && !userId) throw new HttpError(401, 'Sign in to draft replies with AI.', 'signin');
        guardPost(req, env, L.draft, 'draft', { needsAccess: true, userId });
        let parsed;
        try {
          parsed = parseDraftRequest(await readJson(req));
        } catch (e) {
          throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message);
        }
        if (userId && !takeUserDraftBudget(userId, env)) throw new HttpError(429, 'You’ve used today’s AI drafts. Write this one yourself, or try again tomorrow.', 'daily_limit');
        if (!takeDraftBudget(env)) {
          refundDraftBudget(userId);
          throw new HttpError(429, 'Today’s AI draft limit has been reached. Write this one yourself, or try again tomorrow.', 'daily_limit');
        }
        try {
          const result = await draftReplies(parsed, env);
          send(res, 200, userId ? { ...result, draftsLeft: userDraftsLeft(userId, env) } : result);
        } catch (e) {
          if (e instanceof NotConfiguredError) {
            refundDraftBudget(userId);
            throw new HttpError(503, e.message, 'not_configured');
          }
          if (e instanceof DraftRefusedError) throw new HttpError(422, e.message, 'refused');
          console.error('[draft]', e);
          throw new HttpError(502, 'Drafting failed. Try again in a moment.');
        }
        return true;
      }

      default:
        throw new HttpError(404, 'Not found');
    }
  } catch (e) {
    // Publishing errors carry a code the app acts on (reconnect, x_reply_restricted, already_replied…)
    if (e instanceof ApiError) {
      const secs = e.retryAfter ? Math.ceil(e.retryAfter / 1000) : 0;
      if (secs) res.setHeader('Retry-After', String(secs));
      send(res, e.status, { error: e.message, code: e.code, ...(secs && { retryAfter: secs }), ...e.extra });
      return true;
    }
    // Errors from the connect flow and the collector carry their own status and message
    const err =
      e instanceof HttpError
        ? e
        : e instanceof UpstreamError
          ? new HttpError(e.status >= 400 && e.status < 600 ? e.status : 502, e.message)
          : new HttpError(500, 'Server error');
    if (!(e instanceof HttpError) && !(e instanceof UpstreamError)) console.error('[api]', e);
    if (err.status === 429) {
      const secs = /in (\d+) seconds/.exec(err.message)?.[1];
      if (secs) res.setHeader('Retry-After', secs);
    }
    send(res, err.status, { error: err.message, ...(err.code && { code: err.code }) });
    return true;
  }
}
