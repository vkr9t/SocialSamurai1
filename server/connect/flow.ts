/**
 * Connecting accounts.
 *
 * OAuth (X, Reddit):
 * 1. POST /api/connect/<p>/start (signed in): makes a state value and a PKCE pair, and puts them —
 *    with the user's session — in a short-lived, encrypted, HttpOnly cookie. Returns the platform's
 *    sign-in URL; the browser goes there.
 * 2. The platform sends the browser back to GET /api/connect/<p>/callback?code&state. The cookie must
 *    match the state (so nobody else's sign-in can be slipped in). The code is exchanged for tokens,
 *    the account name is read, and the tokens are encrypted and saved for that user.
 * 3. The browser lands back in the app at /?connect=<p>&result=ok (or result=error&reason=…).
 * Bluesky: POST /api/connect/bluesky with a handle and an app password, checked by signing in.
 * Disconnect: POST /api/connect/<p>/disconnect removes the row and revokes the tokens at the platform.
 */
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { ConnectPlatform, ConnectionsResponse, SocialAccount } from '../../src/types/index.ts';
import { HttpError } from '../discover/http.ts';
import type { Env } from '../discover/types.ts';
import { encryptionKey, open, seal } from './crypto.ts';
import { OAUTH, pkce, verifyBluesky, type OAuthProvider, type Tokens } from './providers.ts';
import { deleteConnection, getConnection, listConnections, saveConnection } from './store.ts';

export const COOKIE = 'ss_connect';
const FLOW_MS = 10 * 60_000;

export const KEY_SETUP = 'Set CONNECT_ENCRYPTION_KEY on the server (32 random bytes, base64) so account tokens can be stored encrypted.';
const BLUESKY_SETUP = 'Always available: connect with your handle and an app password.';

interface Flow {
  platform: OAuthProvider['platform'];
  state: string;
  verifier: string;
  userId: string;
  jwt: string;
  exp: number;
}

const isHttps = (req: IncomingMessage, env: Env) =>
  !!(req.socket as { encrypted?: boolean }).encrypted || (env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto'] === 'https');

/** This site's public address: PUBLIC_URL, or the request's own origin. */
export function siteOrigin(req: IncomingMessage, env: Env): string {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/+$/, '');
  return `${isHttps(req, env) ? 'https' : 'http'}://${req.headers.host}`;
}

export const redirectUri = (req: IncomingMessage, env: Env, platform: string) => `${siteOrigin(req, env)}/api/connect/${platform}/callback`;

const needKey = (env: Env) => {
  const key = encryptionKey(env);
  if (!key) throw new HttpError(503, KEY_SETUP);
  return key;
};

export function flowCookie(value: string | null, req: IncomingMessage, env: Env): string {
  const parts = [`${COOKIE}=${value ?? ''}`, 'Path=/api/connect', 'HttpOnly', 'SameSite=Lax', `Max-Age=${value ? FLOW_MS / 1000 : 0}`];
  if (isHttps(req, env)) parts.push('Secure');
  return parts.join('; ');
}

function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

/* ------------------------------------------------------------------ status */

export async function connections(env: Env, jwt: string): Promise<ConnectionsResponse> {
  const ready = !!encryptionKey(env);
  const rows = ready ? await listConnections(env, jwt).catch((e: Error) => {
    throw new HttpError(503, e.message);
  }) : [];
  const accounts: SocialAccount[] = (['x', 'reddit', 'bluesky'] as ConnectPlatform[]).map((platform) => {
    const row = rows.find((r) => r.platform === platform);
    const p = platform === 'bluesky' ? null : OAUTH[platform];
    const available = ready && (p ? p.configured(env) : true);
    return {
      platform,
      connected: !!row,
      handle: row?.handle,
      since: row?.created_at,
      available,
      setup: !ready ? KEY_SETUP : p ? (p.configured(env) ? undefined : p.setup) : BLUESKY_SETUP,
    };
  });
  return { ready, setup: ready ? undefined : KEY_SETUP, accounts };
}

/* ------------------------------------------------------------------- OAuth */

export function start(req: IncomingMessage, env: Env, platform: OAuthProvider['platform'], user: { id: string; jwt: string }) {
  const key = needKey(env);
  const p = OAUTH[platform];
  if (!p.configured(env)) throw new HttpError(503, p.setup);
  const state = randomBytes(18).toString('base64url');
  const { verifier, challenge } = pkce();
  const flow: Flow = { platform, state, verifier, userId: user.id, jwt: user.jwt, exp: Date.now() + FLOW_MS };
  return { url: p.authorizeUrl(env, { redirectUri: redirectUri(req, env, platform), state, challenge }), cookie: flowCookie(seal(flow, key), req, env) };
}

/** Handles the platform's redirect back. Returns where to send the browser (and the cookie to clear). */
export async function callback(req: IncomingMessage, env: Env, platform: OAuthProvider['platform'], query: URLSearchParams): Promise<string> {
  const done = (result: 'ok' | 'error', reason?: string) =>
    `/?connect=${platform}&result=${result}${reason ? `&reason=${encodeURIComponent(reason.slice(0, 200))}` : ''}`;
  const key = encryptionKey(env);
  if (!key) return done('error', KEY_SETUP);
  const denied = query.get('error');
  if (denied) return done('error', denied === 'access_denied' ? 'You cancelled the sign-in.' : `The platform said: ${denied}`);
  const raw = readCookie(req, COOKIE);
  const flow = raw ? open<Flow>(raw, key) : null;
  const state = query.get('state');
  if (!flow || flow.platform !== platform || !state || state !== flow.state) return done('error', 'This sign-in link isn’t valid any more. Please try connecting again.');
  if (flow.exp < Date.now()) return done('error', 'The sign-in took too long. Please try again.');
  const code = query.get('code');
  if (!code) return done('error', 'The platform didn’t send a sign-in code.');
  const p = OAUTH[platform];
  try {
    const tokens = await p.exchange(env, { code, redirectUri: redirectUri(req, env, platform), verifier: flow.verifier });
    const profile = await p.profile(env, tokens);
    await saveConnection(env, flow.jwt, flow.userId, {
      platform,
      handle: profile.handle,
      externalId: profile.id,
      secret: seal(tokens, key),
      scopes: tokens.scope,
      expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : null,
    });
    return done('ok');
  } catch (e) {
    const msg = (e as Error).message;
    return done('error', /JWT|expired|401/i.test(msg) && /supabase|connections|JWT/i.test(msg) ? 'Your SocialSamurai session expired during the sign-in. Please try again.' : msg);
  }
}

/* ----------------------------------------------------------------- Bluesky */

export async function connectBluesky(env: Env, user: { id: string; jwt: string }, body: unknown) {
  const key = needKey(env);
  const b = (body ?? {}) as { handle?: unknown; appPassword?: unknown };
  const handle = typeof b.handle === 'string' ? b.handle.trim().replace(/^@/, '') : '';
  const appPassword = typeof b.appPassword === 'string' ? b.appPassword.trim() : '';
  if (!handle || !/^[\w.-]+(\.[\w-]+)+$|^did:/.test(handle)) throw new HttpError(400, 'Enter your Bluesky handle, like you.bsky.social.');
  if (!/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i.test(appPassword)) throw new HttpError(400, 'Use an app password (xxxx-xxxx-xxxx-xxxx) from Bluesky’s settings — not your main password.');
  const { profile, secret } = await verifyBluesky(env, handle, appPassword);
  await saveConnection(env, user.jwt, user.id, { platform: 'bluesky', handle: profile.handle, externalId: profile.id, secret: seal(secret, key) });
  return { handle: profile.handle };
}

/* -------------------------------------------------------------- disconnect */

export async function disconnect(env: Env, user: { jwt: string }, platform: ConnectPlatform) {
  const key = encryptionKey(env);
  const row = await getConnection(env, user.jwt, platform);
  if (!row) return;
  await deleteConnection(env, user.jwt, platform);
  // Best effort: also revoke the tokens at the platform (Bluesky app passwords are revoked in Bluesky)
  if (key && platform !== 'bluesky') {
    const tokens = open<Tokens>(row.secret, key);
    if (tokens) await OAUTH[platform].revoke(env, tokens).catch(() => undefined);
  }
}
