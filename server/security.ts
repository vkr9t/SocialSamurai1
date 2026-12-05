/**
 * API protection until real accounts exist:
 * - an optional access code (ACCESS_CODE) that unlocks the API with an HttpOnly cookie,
 * - per-IP rate limits, and a daily cap on AI drafts so the Anthropic bill can't run away,
 * - a same-origin check so other websites can't call the API from their visitors' browsers.
 * All state is in memory: fine for one server process, and it resets on restart.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Env } from './discover/sources.ts';

/* ------------------------------------------------------------------ client IP */
/** Behind a reverse proxy (TRUST_PROXY=1) the real client is the first X-Forwarded-For entry. */
export function clientIp(req: IncomingMessage, env: Env): string {
  if (env.TRUST_PROXY === '1') {
    const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/* ---------------------------------------------------------------- rate limits */
export interface Limit {
  /** Requests allowed per window */
  max: number;
  windowMs: number;
}

const buckets = new Map<string, { count: number; resetAt: number }>();

/** Fixed-window counter. Returns 0 if allowed, otherwise seconds until the window resets. */
export function rateLimit(key: string, limit: Limit, now = Date.now()): number {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + limit.windowMs });
    return 0;
  }
  if (b.count >= limit.max) return Math.ceil((b.resetAt - now) / 1000);
  b.count++;
  return 0;
}

// Drop expired buckets so memory doesn't grow with every IP ever seen.
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}, 60_000).unref();

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const limits = (env: Env) => ({
  discover: { max: num(env.RATE_DISCOVER_PER_MIN, 6), windowMs: 60_000 },
  draft: { max: num(env.RATE_DRAFT_PER_MIN, 10), windowMs: 60_000 },
  unlock: { max: 5, windowMs: 10 * 60_000 },
  /** Posting through connected accounts: per minute, and a ceiling per hour */
  publish: { max: num(env.RATE_PUBLISH_PER_MIN, 6), windowMs: 60_000 },
  /** The app checking in when a scheduled post is due (and on load) */
  schedule: { max: 12, windowMs: 60_000 },
  publishHour: { max: num(env.RATE_PUBLISH_PER_HOUR, 60), windowMs: 60 * 60_000 },
});

/* -------------------------------------------------------- daily AI spend cap */
let draftDay = '';
let draftsToday = 0;

/** Counts one AI draft against the daily cap (DRAFT_DAILY_LIMIT, default 200). False once the cap is reached. */
export function takeDraftBudget(env: Env, now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  if (day !== draftDay) {
    draftDay = day;
    draftsToday = 0;
  }
  if (draftsToday >= num(env.DRAFT_DAILY_LIMIT, 200)) return false;
  draftsToday++;
  return true;
}

/** Give a draft back to the budget when the call failed before Claude did any work. */
export function refundDraftBudget(userId?: string | null) {
  if (draftsToday > 0) draftsToday--;
  if (userId) {
    const u = userDrafts.get(userId);
    if (u && u.count > 0) u.count--;
  }
}

/** Per-user daily cap on AI drafts (DRAFT_USER_DAILY_LIMIT, default 40). */
const userDrafts = new Map<string, { day: string; count: number }>();
export const userDraftLimit = (env: Env) => num(env.DRAFT_USER_DAILY_LIMIT, 40);

export function takeUserDraftBudget(userId: string, env: Env, now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  const u = userDrafts.get(userId);
  if (!u || u.day !== day) {
    userDrafts.set(userId, { day, count: 1 });
    return true;
  }
  if (u.count >= userDraftLimit(env)) return false;
  u.count++;
  return true;
}

/** How many AI drafts this user has left today. */
export function userDraftsLeft(userId: string, env: Env, now = new Date()): number {
  const u = userDrafts.get(userId);
  const used = u && u.day === now.toISOString().slice(0, 10) ? u.count : 0;
  return Math.max(0, userDraftLimit(env) - used);
}

/* --------------------------------------------------------------- same origin */
/**
 * Browsers send Origin on cross-site POSTs. Reject them unless the origin is this site
 * (or listed in ALLOWED_ORIGINS). Requests without Origin (curl, server-to-server) pass;
 * the access code and rate limits cover those.
 */
export function sameOrigin(req: IncomingMessage, env: Env): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const allowed = new Set([req.headers.host, ...(env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim().replace(/^https?:\/\//, ''))].filter(Boolean));
  return allowed.has(host);
}

/* ---------------------------------------------------------------- access code */
const COOKIE = 'ss_access';
const MAX_AGE_S = 30 * 24 * 3600;

const tokenFor = (code: string) => createHmac('sha256', code).update('socialsamurai-access-v1').digest('hex');

export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const accessRequired = (env: Env) => !!env.ACCESS_CODE;

function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** True when no access code is set, or the request carries a valid access cookie. */
export function hasAccess(req: IncomingMessage, env: Env): boolean {
  if (!env.ACCESS_CODE) return true;
  const got = readCookie(req, COOKIE);
  return !!got && safeEqual(got, tokenFor(env.ACCESS_CODE));
}

export function checkCode(code: unknown, env: Env): boolean {
  return !!env.ACCESS_CODE && typeof code === 'string' && safeEqual(code.trim(), env.ACCESS_CODE);
}

const isHttps = (req: IncomingMessage, env: Env) =>
  !!(req.socket as { encrypted?: boolean }).encrypted || (env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto'] === 'https');

export function setAccessCookie(req: IncomingMessage, res: ServerResponse, env: Env) {
  const parts = [`${COOKIE}=${tokenFor(env.ACCESS_CODE!)}`, 'Path=/api', `Max-Age=${MAX_AGE_S}`, 'HttpOnly', 'SameSite=Strict'];
  if (isHttps(req, env)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/* ----------------------------------------------------------- security headers */
export function securityHeaders(req: IncomingMessage, res: ServerResponse, env: Env) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isHttps(req, env)) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
