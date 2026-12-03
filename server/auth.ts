/**
 * Who is calling the API. The browser sends the Supabase access token as a Bearer token; we verify
 * its signature with getClaims() (locally against the project's published signing keys, cached)
 * and trust only the user id inside it.
 */
import type { IncomingMessage } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Env } from './discover/sources.ts';

let client: SupabaseClient | null = null;
let clientFor = '';

/** Accounts are on when the Supabase project is configured (same variables the browser uses). */
export const accountsOn = (env: Env) => !!(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_PUBLISHABLE_KEY);

function supabaseFor(env: Env) {
  const url = env.VITE_SUPABASE_URL!;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY!;
  if (!client || clientFor !== url + key) {
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    clientFor = url + key;
  }
  return client;
}

/** The raw Bearer token from the request, if any. */
export function bearerToken(req: IncomingMessage): string {
  const header = String(req.headers.authorization ?? '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/** The verified user id, or null (no token, invalid or expired token, or accounts off). */
export async function userFrom(req: IncomingMessage, env: Env): Promise<string | null> {
  if (!accountsOn(env)) return null;
  const header = String(req.headers.authorization ?? '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  try {
    const { data, error } = await supabaseFor(env).auth.getClaims(token);
    if (error || !data?.claims?.sub) return null;
    return String(data.claims.sub);
  } catch {
    return null;
  }
}
