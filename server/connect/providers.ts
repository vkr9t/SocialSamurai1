/**
 * How each platform connects.
 * - X: OAuth 2.0 authorization code with PKCE (scopes to read, post replies and stay signed in).
 * - Reddit: OAuth 2.0 authorization code, "permanent" (refreshable), scopes identity, submit, read.
 * - Bluesky: an app password (its OAuth needs a public client page; app passwords are revocable).
 * Each provider app must list this redirect URL: <your site>/api/connect/<platform>/callback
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
}

export interface OAuthProvider {
  platform: Exclude<ConnectPlatform, 'bluesky'>;
  name: string;
  setup: string;
  configured(env: Env): boolean;
  authorizeUrl(env: Env, o: { redirectUri: string; state: string; challenge: string }): string;
  exchange(env: Env, o: { code: string; redirectUri: string; verifier: string }): Promise<Tokens>;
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
const toTokens = (r: TokenReply, who: string): Tokens => {
  if (!r.access_token) throw new HttpError(400, `${who} didn’t issue a token${r.error ? ` (${r.error})` : ''}.`);
  return { access: r.access_token, refresh: r.refresh_token, expiresAt: r.expires_in ? Date.now() + r.expires_in * 1000 : undefined, scope: r.scope };
};

/* ---------------------------------------------------------------------------- X */

const X_SCOPES = 'tweet.read tweet.write users.read offline.access';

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
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (env.X_CLIENT_SECRET) headers.Authorization = basic(env.X_CLIENT_ID!, env.X_CLIENT_SECRET);
    const r = await getJson<TokenReply>('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers,
      body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, client_id: env.X_CLIENT_ID! }),
      retries: 0,
    });
    return toTokens(r, 'X');
  },
  async profile(_env, t) {
    const r = await getJson<{ data?: { id: string; username: string } }>('https://api.x.com/2/users/me', { headers: { Authorization: `Bearer ${t.access}` } });
    if (!r.data) throw new HttpError(502, 'X didn’t return the account.');
    return { handle: `@${r.data.username}`, id: r.data.id };
  },
  async revoke(env, t) {
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (env.X_CLIENT_SECRET) headers.Authorization = basic(env.X_CLIENT_ID!, env.X_CLIENT_SECRET);
    await getJson('https://api.x.com/2/oauth2/revoke', { method: 'POST', headers, body: form({ token: t.refresh ?? t.access, token_type_hint: t.refresh ? 'refresh_token' : 'access_token', client_id: env.X_CLIENT_ID! }), retries: 0 });
  },
};

/* ----------------------------------------------------------------------- Reddit */

const REDDIT_SCOPES = 'identity submit read';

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
      headers: { Authorization: basic(env.REDDIT_CLIENT_ID!, env.REDDIT_CLIENT_SECRET ?? ''), 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': redditUserAgent(env) },
      body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
      retries: 0,
    });
    return toTokens(r, 'Reddit');
  },
  async profile(env, t) {
    const r = await getJson<{ name?: string; id?: string }>('https://oauth.reddit.com/api/v1/me', { headers: { Authorization: `Bearer ${t.access}`, 'User-Agent': redditUserAgent(env) } });
    if (!r.name) throw new HttpError(502, 'Reddit didn’t return the account.');
    return { handle: `u/${r.name}`, id: r.id ?? r.name };
  },
  async revoke(env, t) {
    await getJson('https://www.reddit.com/api/v1/revoke_token', {
      method: 'POST',
      headers: { Authorization: basic(env.REDDIT_CLIENT_ID!, env.REDDIT_CLIENT_SECRET ?? ''), 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': redditUserAgent(env) },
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
}

/** Checks an app password by signing in with it; returns what to store. */
export async function verifyBluesky(env: Env, handle: string, appPassword: string): Promise<{ profile: Profile; secret: BlueskySecret }> {
  const service = (env.BLUESKY_SERVICE || 'https://bsky.social').replace(/\/+$/, '');
  const r = await getJson<{ did?: string; handle?: string }>(`${service}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: handle, password: appPassword }),
    retries: 0,
  }).catch((e: Error) => {
    throw new HttpError(400, /401|Invalid identifier or password/i.test(e.message) ? 'That handle and app password don’t match.' : `Bluesky sign-in failed: ${e.message}`);
  });
  if (!r.did || !r.handle) throw new HttpError(502, 'Bluesky didn’t return the account.');
  return { profile: { handle: `@${r.handle}`, id: r.did }, secret: { identifier: handle, appPassword, did: r.did, service } };
}
