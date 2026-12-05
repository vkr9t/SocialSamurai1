/**
 * The Supabase client for the browser, loaded on demand. Configured from VITE_SUPABASE_URL and
 * VITE_SUPABASE_PUBLISHABLE_KEY (the publishable/anon key is meant to be public; row-level
 * security in the database keeps users' data apart). Without them the site runs in demo mode.
 *
 * The client library is large, so it isn't part of the first download: it loads right away only
 * when this browser has a session or arrived from a sign-in link, and otherwise when someone opens
 * sign-in. Anonymous visitors to the homepage never download it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const accountsEnabled = !!(url && key);

let pending: Promise<SupabaseClient | null> | null = null;
let loaded = false;

/** The client (loading it the first time). Null when accounts aren't configured. */
export function loadSupabase(): Promise<SupabaseClient | null> {
  if (!accountsEnabled) return Promise.resolve(null);
  pending ??= import('@supabase/supabase-js').then(({ createClient }) => {
    loaded = true;
    return createClient(url!, key!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  });
  return pending;
}

/** True when this browser may be signed in, or arrived from an email link (confirm, reset, magic link). */
export function hasAuthHint(): boolean {
  if (!accountsEnabled) return false;
  try {
    if (Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k))) return true;
  } catch {
    /* storage unavailable */
  }
  return /access_token=|refresh_token=|type=(recovery|signup|invite|magiclink)|[?&]code=|error_description=/.test(window.location.hash + window.location.search);
}

/**
 * A token that stays valid for at least `minSeconds` — refreshing the session first if it wouldn't.
 * Used before a platform sign-in, whose callback still needs the token up to ten minutes later.
 */
export async function freshAccessToken(minSeconds: number): Promise<string | null> {
  const sb = await loadSupabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  const s = data.session;
  if (!s) return null;
  if ((s.expires_at ?? 0) * 1000 - Date.now() > minSeconds * 1000) return s.access_token;
  const { data: next } = await sb.auth.refreshSession();
  return next.session?.access_token ?? s.access_token;
}

/** The signed-in user's access token, for calls to our own API (null for visitors who never signed in). */
export async function accessToken(): Promise<string | null> {
  if (!loaded && !hasAuthHint()) return null;
  const sb = await loadSupabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.access_token ?? null;
}
