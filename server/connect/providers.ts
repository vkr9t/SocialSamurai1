/**
 * How each platform signs in, stays signed in, and says who you are.
 * - X: OAuth 2.0 authorization code with PKCE. Access tokens last ~2 hours; refresh tokens are single-use
 *   (every refresh hands out a new one), so a refreshed pair must be saved before it's used again.
 * - Reddit: OAuth 2.0 authorization code, "permanent" (refreshable). Scopes: identity, submit (post
 *   comments), edit (remove them again), read.
 * - Bluesky: an app password (its OAuth needs a public client page; app passwords are revocable). Its
 *   session tokens are stored with it and refreshed, because creating sessions is tightly rate limited.
 * Each OAuth app must list this redirect URL: <your site>/api/connect/<platform>/callback
 */
import { createHash, randomBytes } from 'node:crypto';
import type { ConnectPlatform } from '../../src/types/index.ts';
import { getJson, HttpError } from '../discover/http.ts';
import { redditUserAgent } from '../discover/sources/reddit.ts';
import type { Env } from '../discover/types.ts';

export interface Tokens {
  access: string;
  refresh?: string;
  /** ms since 1970 */
  expiresAt?: number;
  scope?: string;
}

export interface Profile {
  handle: string;
  id: string;
  name?: string;
  avatar?: string;
}

/** The stored sign-in no longer works (revoked, expired, or the app password was deleted): reconnect. */
export class ReconnectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReconnectError';
  }
}

export interface OAuthProvider {
  platform: Exclude<ConnectPlatform, 'bluesky'>;
  name: string;
  setup: string;
  configured(env: Env): boolean;
  authorizeUrl(env: Env, o: { redirectUri: string; state: string; challenge: string }): string;
  exchange(env: Env, o: { code: string; redirectUri: string; verifier: string }): Promise<Tokens>;
  /** A fresh access token (and, for X, a fresh refresh token). Throws ReconnectError when the grant is dead. */
  refresh(env: Env, t: Tokens): Promise<Tokens>;
  profile(env: Env, t: Tokens): Promise<Profile>;
  revoke(env: Env, t: Tokens): Promise<void>;
}

/** PKCE: a random verifier and its S256 challenge. */
export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const basic = (id: string, secret: string) => `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;

interface TokenReply {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
}
const toTokens = (r: TokenReply, who: string, previous?: Tokens): Tokens => {
  if (!r.access_token) throw new HttpError(400, `${who} didn’t issue a token${r.error ? ` (${r.error})` : ''}.`);
  return {
    access: r.access_token,
    // Reddit keeps the same refresh token; X sends a new one every time
    refresh: r.refresh_token ?? previous?.refresh,
    expiresAt: r.expires_in ? Date.now() + r.expires_in * 1000 : undefined,
    scope: r.scope ?? previous?.scope,
  };
};

/** Token-endpoint failures: a rejected grant means reconnect; anything else is temporary. */
function refreshFailed(who: string, e: unknown): never {
  if (e instanceof HttpError && (e.status === 400 || e.status === 401)) {
    throw new ReconnectError(`${who} no longer accepts SocialSamurai’s sign-in (it was revoked or expired). Reconnect ${who} to keep posting.`);
  }
  throw e;
}

/** HTML entities Reddit leaves in URLs */
const unescapeUrl = (u?: string) => (u ? u.replace(/&amp;/g, '&') : undefined);
/** Only https pictures, and nothing absurd */
const safeAvatar = (u?: string) => (u && /^https:\/\/[^\s"'<>]+$/.test(u) && u.length < 600 ? u : undefined);

/* ---------------------------------------------------------------------------- X */

const X_SCOPES = 'tweet.read tweet.write users.read offline.access';

function xHeaders(env: Env): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (env.X_CLIENT_SECRET) headers.Authorization = basic(env.X_CLIENT_ID!, env.X_CLIENT_SECRET);
  return headers;
}

export const xProvider: OAuthProvider = {
  platform: 'x',
  name: 'X',
  setup: 'Create an app at developer.x.com with OAuth 2.0 turned on (type: Web App), add the callback URL, and set X_CLIENT_ID (and X_CLIENT_SECRET for a confidential client).',
  configured: (env) => !!env.X_CLIENT_ID,
  authorizeUrl(env, { redirectUri, state, challenge }) {
    const q = new URLSearchParams({ response_type: 'code', client_id: env.X_CLIENT_ID!, redirect_uri: redirectUri, scope: X_SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256' });
    return `https://x.com/i/oauth2/authorize?${q}`;
  },
  async exchange(env, { code, redirectUri, verifier }) {
    const r = await getJson<TokenReply>('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers: xHeaders(env),
      body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, client_id: env.X_CLIENT_ID! }),
      retries: 0,
    });
    return toTokens(r, 'X');
  },
  async refresh(env, t) {
    if (!t.refresh) throw new ReconnectError('X didn’t give SocialSamurai a way to stay signed in. Reconnect X.');
    const r = await getJson<TokenReply>('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers: xHeaders(env),
      body: form({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: env.X_CLIENT_ID! }),
      retries: 0,
    }).catch((e) => refreshFailed('X', e));
    return toTokens(r, 'X', t);
  },
  async profile(_env, t) {
    const r = await getJson<{ data?: { id: string; username: string; name?: string; profile_image_url?: string } }>(
      'https://api.x.com/2/users/me?user.fields=name,profile_image_url',
      { headers: { Authorization: `Bearer ${t.access}` }, retries: 1, user: true },
    );
    if (!r.data) throw new HttpError(502, 'X didn’t return the account.');
    // The default picture is 48px; ask for the 200px version
    return { handle: `@${r.data.username}`, id: r.data.id, name: r.data.name, avatar: safeAvatar(r.data.profile_image_url?.replace('_normal.', '_200x200.')) };
  },
  async revoke(env, t) {
    await getJson('https://api.x.com/2/oauth2/revoke', {
      method: 'POST',
      headers: xHeaders(env),
      body: form({ token: t.refresh ?? t.access, token_type_hint: t.refresh ? 'refresh_token' : 'access_token', client_id: env.X_CLIENT_ID! }),
      retries: 0,
    });
  },
};

/* ----------------------------------------------------------------------- Reddit */

export const REDDIT_SCOPES = 'identity submit edit read';

const redditAuth = (env: Env) => ({
  Authorization: basic(env.REDDIT_CLIENT_ID!, env.REDDIT_CLIENT_SECRET ?? ''),
  'Content-Type': 'application/x-www-form-urlencoded',
  'User-Agent': redditUserAgent(env),
});

export const redditProvider: OAuthProvider = {
  platform: 'reddit',
  name: 'Reddit',
  setup: 'Create a "web app" at reddit.com/prefs/apps with the callback URL as its redirect URI, and set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET (the same app also powers Reddit search).',
  configured: (env) => !!env.REDDIT_CLIENT_ID,
  authorizeUrl(env, { redirectUri, state }) {
    const q = new URLSearchParams({ client_id: env.REDDIT_CLIENT_ID!, response_type: 'code', state, redirect_uri: redirectUri, duration: 'permanent', scope: REDDIT_SCOPES });
    return `https://www.reddit.com/api/v1/authorize?${q}`;
  },
  async exchange(env, { code, redirectUri }) {
    const r = await getJson<TokenReply>('https://www.reddit.com/api/v1/access_token', {
      method: 'POST',
      headers: redditAuth(env),
      body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
      retries: 0,
    });
    return toTokens(r, 'Reddit');
  },
  async refresh(env, t) {
    if (!t.refresh) throw new ReconnectError('Reddit didn’t give SocialSamurai a way to stay signed in. Reconnect Reddit.');
    const r = await getJson<TokenReply>('https://www.reddit.com/api/v1/access_token', {
      method: 'POST',
      headers: redditAuth(env),
      body: form({ grant_type: 'refresh_token', refresh_token: t.refresh }),
      retries: 0,
    }).catch((e) => refreshFailed('Reddit', e));
    // Reddit answers 200 with {error} for some refusals
    if (!r.access_token && r.error) refreshFailed('Reddit', new HttpError(400, r.error));
    return toTokens(r, 'Reddit', t);
  },
  async profile(env, t) {
    const r = await getJson<{ name?: string; id?: string; icon_img?: string; snoovatar_img?: string; subreddit?: { title?: string } }>('https://oauth.reddit.com/api/v1/me', {
      headers: { Authorization: `Bearer ${t.access}`, 'User-Agent': redditUserAgent(env) },
      retries: 1,
      user: true,
    });
    if (!r.name) throw new HttpError(502, 'Reddit didn’t return the account.');
    return { handle: `u/${r.name}`, id: r.id ?? r.name, name: r.subreddit?.title || undefined, avatar: safeAvatar(unescapeUrl(r.snoovatar_img || r.icon_img)) };
  },
  async revoke(env, t) {
    await getJson('https://www.reddit.com/api/v1/revoke_token', {
      method: 'POST',
      headers: redditAuth(env),
      body: form({ token: t.refresh ?? t.access, token_type_hint: t.refresh ? 'refresh_token' : 'access_token' }),
      retries: 0,
    }).catch(() => undefined);
  },
};

export const OAUTH: Record<OAuthProvider['platform'], OAuthProvider> = { x: xProvider, reddit: redditProvider };

/* ---------------------------------------------------------------------- Bluesky */

export interface BlueskySecret {
  identifier: string;
  appPassword: string;
  did: string;
  service: string;
  /** The current session, kept so posting doesn't have to sign in every time */
  access?: string;
  refresh?: string;
  /** ms since 1970 */
  accessExp?: number;
}

export const blueskyService = (env: Env) => (env.BLUESKY_SERVICE || 'https://bsky.social').replace(/\/+$/, '');

/** The expiry inside a JWT (ms since 1970), or a conservative guess. */
export function jwtExpiry(jwt: string): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')) as { exp?: number };
    if (payload.exp) return payload.exp * 1000;
  } catch {
    /* not a JWT we can read */
  }
  return Date.now() + 30 * 60_000;
}

interface SessionReply {
  did?: string;
  handle?: string;
  accessJwt?: string;
  refreshJwt?: string;
}

const withSession = (s: BlueskySecret, r: SessionReply): BlueskySecret => ({
  ...s,
  did: r.did ?? s.did,
  access: r.accessJwt,
  refresh: r.refreshJwt,
  accessExp: r.accessJwt ? jwtExpiry(r.accessJwt) : undefined,
});

async function createSession(service: string, identifier: string, appPassword: string): Promise<SessionReply> {
  return getJson<SessionReply>(`${service}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password: appPassword }),
    retries: 0,
  });
}

/** Checks an app password by signing in with it; returns what to store (including the session). */
export async function verifyBluesky(env: Env, handle: string, appPassword: string): Promise<{ profile: Profile; secret: BlueskySecret }> {
  const service = blueskyService(env);
  const r = await createSession(service, handle, appPassword).catch((e: Error) => {
    throw new HttpError(400, /401|Invalid identifier or password|AuthenticationRequired/i.test(e.message) ? 'That handle and app password don’t match.' : `Bluesky sign-in failed: ${e.message}`);
  });
  if (!r.did || !r.handle) throw new HttpError(502, 'Bluesky didn’t return the account.');
  const secret = withSession({ identifier: handle, appPassword, did: r.did, service }, r);
  const extra = await blueskyProfile(r.did).catch(() => null);
  return { profile: { handle: `@${r.handle}`, id: r.did, name: extra?.name, avatar: extra?.avatar }, secret };
}

/** Public profile details (display name, picture) from Bluesky's public API. */
export async function blueskyProfile(actor: string): Promise<{ handle?: string; name?: string; avatar?: string }> {
  const r = await getJson<{ handle?: string; displayName?: string; avatar?: string }>(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`, { retries: 1 });
  return { handle: r.handle, name: r.displayName || undefined, avatar: safeAvatar(r.avatar) };
}

/**
 * A usable session: the stored one while it's fresh, otherwise refreshed, otherwise a new sign-in with the
 * app password. Returns the (possibly updated) secret; the caller saves it when it changed.
 */
export async function blueskySession(s: BlueskySecret, force = false): Promise<BlueskySecret> {
  if (!force && s.access && (s.accessExp ?? 0) > Date.now() + 60_000) return s;
  if (s.refresh) {
    try {
      const r = await getJson<SessionReply>(`${s.service}/xrpc/com.atproto.server.refreshSession`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${s.refresh}` },
        retries: 0,
        user: true,
      });
      if (r.accessJwt) return withSession(s, r);
    } catch {
      /* fall back to signing in again */
    }
  }
  try {
    return withSession(s, await createSession(s.service, s.identifier, s.appPassword));
  } catch (e) {
    if (e instanceof HttpError && (e.status === 400 || e.status === 401)) {
      throw new ReconnectError('Bluesky no longer accepts the app password (it was deleted or changed). Reconnect Bluesky with a new app password.');
    }
    throw e;
  }
}
