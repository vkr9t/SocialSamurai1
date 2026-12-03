/**
 * Connected accounts in Supabase. The server acts as the signed-in user (with their own access token),
 * so row-level security applies exactly as it does in the browser — no admin key needed.
 */
import { createClient } from '@supabase/supabase-js';
import type { ConnectPlatform } from '../../src/types/index.ts';
import type { Env } from '../discover/types.ts';

export interface ConnectionRow {
  platform: ConnectPlatform;
  handle: string;
  external_id: string | null;
  secret: string;
  scopes: string | null;
  expires_at: string | null;
  created_at: string;
}

const asUser = (env: Env, jwt: string) =>
  createClient(env.VITE_SUPABASE_URL!, env.VITE_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });

const fail = (what: string, e: { message: string; code?: string }) =>
  new Error(e.code === '42P01' || /relation .*connections.* does not exist|schema cache/i.test(e.message) ? 'The connections table is missing — run the latest database migration.' : `${what}: ${e.message}`);

export async function listConnections(env: Env, jwt: string): Promise<ConnectionRow[]> {
  const { data, error } = await asUser(env, jwt).from('connections').select('platform, handle, external_id, secret, scopes, expires_at, created_at');
  if (error) throw fail('Couldn’t read connections', error);
  return (data ?? []) as ConnectionRow[];
}

export async function getConnection(env: Env, jwt: string, platform: ConnectPlatform): Promise<ConnectionRow | null> {
  const { data, error } = await asUser(env, jwt).from('connections').select('platform, handle, external_id, secret, scopes, expires_at, created_at').eq('platform', platform).maybeSingle();
  if (error) throw fail('Couldn’t read the connection', error);
  return data as ConnectionRow | null;
}

export async function saveConnection(
  env: Env,
  jwt: string,
  userId: string,
  c: { platform: ConnectPlatform; handle: string; externalId?: string; secret: string; scopes?: string; expiresAt?: Date | null },
) {
  const { error } = await asUser(env, jwt)
    .from('connections')
    .upsert(
      { user_id: userId, platform: c.platform, handle: c.handle, external_id: c.externalId ?? null, secret: c.secret, scopes: c.scopes ?? null, expires_at: c.expiresAt?.toISOString() ?? null },
      { onConflict: 'user_id,platform' },
    );
  if (error) throw fail('Couldn’t save the connection', error);
}

export async function deleteConnection(env: Env, jwt: string, platform: ConnectPlatform) {
  const { error } = await asUser(env, jwt).from('connections').delete().eq('platform', platform);
  if (error) throw fail('Couldn’t remove the connection', error);
}
