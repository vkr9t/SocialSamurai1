/**
 * Using a connected account. `withAccount` hands a working access token to a piece of work:
 * - tokens are refreshed shortly before they expire, and once more if the platform says 401 anyway,
 * - one refresh at a time per account (X refresh tokens are single-use, so two parallel refreshes
 *   would break the connection) — and when two servers race, the database decides who wins
 *   (the save only lands if the stored secret is still the one we started from),
 * - secrets sealed with an older encryption key are re-sealed with the current one,
 * - a platform that no longer accepts the sign-in marks the account "reconnect", with the reason.
 */
import type { ConnectPlatform } from '../../src/types/index.ts';
import { HttpError } from '../discover/http.ts';
import type { Env } from '../discover/types.ts';
import { keyRing, needsReseal, open, seal, secretLabel, type KeyRing } from './crypto.ts';
import { blueskySession, OAUTH, ReconnectError, type BlueskySecret, type Tokens } from './providers.ts';
import { getConnection, updateConnection, type Auth, type ConnectionRow } from './store.ts';

/** Whose account: the user, and how the database is reached for them (their token, or the scheduler's key). */
export interface UserRef {
  id: string;
  jwt: Auth;
}

/** A user signed in right now (their own access token). */
export interface SignedIn extends UserRef {
  jwt: string;
}

/** What the work gets: a token, and who it's acting as. */
export type Access =
  | { platform: 'x' | 'reddit'; token: string; handle: string; externalId: string | null }
  | { platform: 'bluesky'; token: string; handle: string; did: string; service: string };

export const KEY_SETUP = 'Set CONNECT_ENCRYPTION_KEY on the server (32 random bytes, base64) so account tokens can be stored encrypted.';

export function needRing(env: Env): KeyRing {
  const ring = keyRing(env);
  if (!ring) throw new HttpError(503, KEY_SETUP);
  return ring;
}

/** An error the API turns into a response with a code the app acts on. */
export class ApiError extends Error {
  status: number;
  code: string;
  retryAfter?: number;
  /** Extra fields for the response body (e.g. the link to an earlier reply) */
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, code: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const NAMES: Record<ConnectPlatform, string> = { x: 'X', reddit: 'Reddit', bluesky: 'Bluesky' };

/** Refreshes in progress, per user and platform */
const inflight = new Map<string, Promise<ConnectionRow>>();

type Secret = Tokens | BlueskySecret;

function openSecret(row: ConnectionRow, ring: KeyRing, userId: string): Secret {
  const s = open<Secret>(row.secret, ring, secretLabel(userId, row.platform));
  if (!s) throw new ReconnectError(`The saved ${NAMES[row.platform]} sign-in can’t be read any more (the server’s encryption key changed). Reconnect ${NAMES[row.platform]}.`);
  return s;
}

async function markReconnect(env: Env, user: UserRef, platform: ConnectPlatform, reason: string) {
  await updateConnection(env, user.jwt, platform, { status: 'reconnect', last_error: reason.slice(0, 300) }).catch(() => undefined);
}

/**
 * Refreshes the stored sign-in (single-flight). Saves the result only if nobody else changed it in the
 * meantime; if someone did, their fresh tokens are used instead.
 */
function renew(env: Env, user: UserRef, row: ConnectionRow, ring: KeyRing): Promise<ConnectionRow> {
  const k = `${user.id}:${row.platform}`;
  const running = inflight.get(k);
  if (running) return running;
  const job = (async () => {
    const current = openSecret(row, ring, user.id);
    let next: Secret;
    let expiresAt: number | undefined;
    if (row.platform === 'bluesky') {
      next = await blueskySession(current as BlueskySecret, true);
      expiresAt = (next as BlueskySecret).accessExp;
    } else {
      next = await OAUTH[row.platform].refresh(env, current as Tokens);
      expiresAt = (next as Tokens).expiresAt;
    }
    const sealed = seal(next, ring.current, secretLabel(user.id, row.platform));
    const patch = { secret: sealed, expires_at: expiresAt ? new Date(expiresAt).toISOString() : null, status: 'active' as const, last_error: null };
    if (await updateConnection(env, user.jwt, row.platform, patch, row.secret)) return { ...row, ...patch };
    // Another request refreshed first: its tokens are the live ones
    const latest = await getConnection(env, user.jwt, row.platform);
    if (!latest) throw new ApiError(409, `${NAMES[row.platform]} was disconnected.`, 'not_connected');
    return latest;
  })().finally(() => inflight.delete(k));
  inflight.set(k, job);
  return job;
}

const accessOf = (row: ConnectionRow, s: Secret): Access =>
  row.platform === 'bluesky'
    ? { platform: 'bluesky', token: (s as BlueskySecret).access ?? '', handle: row.handle, did: (s as BlueskySecret).did, service: (s as BlueskySecret).service }
    : { platform: row.platform, token: (s as Tokens).access, handle: row.handle, externalId: row.external_id };

/** Whether the stored access token is (nearly) expired. */
function expiring(row: ConnectionRow, s: Secret): boolean {
  if (row.platform === 'bluesky') {
    const b = s as BlueskySecret;
    return !b.access || (b.accessExp ?? 0) < Date.now() + 60_000;
  }
  const exp = (s as Tokens).expiresAt;
  return !!exp && exp < Date.now() + 120_000;
}

/** The platform refused the access token (Bluesky says 400 ExpiredToken for an expired one). */
const unauthorized = (e: unknown) => e instanceof HttpError && (e.status === 401 || (e.status === 400 && /ExpiredToken|InvalidToken/.test(e.message)));

/**
 * Runs `work` with a working token for the user's account on a platform. Throws ApiError with code
 * 'not_connected' or 'reconnect' when that's what the user needs to fix.
 */
export async function withAccount<T>(
  env: Env,
  user: UserRef,
  platform: ConnectPlatform,
  work: (a: Access) => Promise<T>,
  opts: { retest?: boolean } = {},
): Promise<T> {
  const ring = needRing(env);
  let row = await getConnection(env, user.jwt, platform);
  if (!row) throw new ApiError(409, `Connect ${NAMES[platform]} first.`, 'not_connected');
  // A known-broken sign-in fails fast (no wasted calls), unless we're checking whether it recovered
  if (row.status === 'reconnect' && !opts.retest) throw new ApiError(409, row.last_error || `Reconnect ${NAMES[platform]} to keep posting.`, 'reconnect');
  try {
    let secret = openSecret(row, ring, user.id);
    let renewed = false;
    if (expiring(row, secret)) {
      row = await renew(env, user, row, ring);
      secret = openSecret(row, ring, user.id);
      renewed = true;
    } else if (needsReseal(row.secret, ring)) {
      // Quietly move it to the current key (and the current, labelled format)
      const resealed = seal(secret, ring.current, secretLabel(user.id, platform));
      if (await updateConnection(env, user.jwt, platform, { secret: resealed }, row.secret).catch(() => false)) row = { ...row, secret: resealed };
    }
    let result: T;
    try {
      result = await work(accessOf(row, secret));
    } catch (e) {
      if (!unauthorized(e) || renewed) throw e;
      // The token was refused before its time (revoked, or the clock lied): renew once and retry
      row = await renew(env, user, row, ring);
      result = await work(accessOf(row, openSecret(row, ring, user.id)));
    }
    const healed = row.status === 'reconnect' ? { status: 'active' as const, last_error: null } : {};
    void updateConnection(env, user.jwt, platform, { last_used_at: new Date().toISOString(), ...healed }).catch(() => undefined);
    return result;
  } catch (e) {
    if (e instanceof ReconnectError) {
      await markReconnect(env, user, platform, e.message);
      throw new ApiError(409, e.message, 'reconnect');
    }
    if (unauthorized(e)) {
      const reason = `${NAMES[platform]} refused SocialSamurai’s sign-in. Reconnect ${NAMES[platform]} to keep posting.`;
      await markReconnect(env, user, platform, reason);
      throw new ApiError(409, reason, 'reconnect');
    }
    throw e;
  }
}
