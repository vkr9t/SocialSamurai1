/**
 * The Supabase client for the browser. Configured from VITE_SUPABASE_URL and
 * VITE_SUPABASE_PUBLISHABLE_KEY (the publishable/anon key is meant to be public; row-level
 * security in the database keeps users' data apart). Without them the site runs in demo mode:
 * the preview works with sample data and nothing is saved.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
    : null;

export const accountsEnabled = !!supabase;

/** The signed-in user's access token, for calls to our own API. */
export async function accessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
