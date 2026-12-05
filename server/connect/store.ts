/**
 * Connected accounts and the publishing log in Supabase. The server acts as the signed-in user (with
 * their own access token), so row-level security applies exactly as it does in the browser — no admin
 * key needed.
 *
 * Built to keep working on a database that hasn't had the latest migration yet: the newer connection
 * columns (health, picture, last used) are skipped when they don't exist, and without the publications
 * table posting still works — only the history isn't kept.
 */
import { createClient } from '@supabase/supabase-js';
import type { ConnectPlatform, SourceType } from '../../src/types/index.ts';
import type { Env } from '../discover/types.ts';

export interface ConnectionRow {
  platform: ConnectPlatform;
  handle: string;
  external_id: string | null;
  secret: string;
  scopes: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at?: string;
  /** Newer columns (20261204 migration) */
  status?: 'active' | 'reconnect';
  last_error?: string | null;
  last_used_at?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
}

export interface PublicationRow {
  id: string;
  idempotency_key: string;
  platform: SourceType;
  opportunity_id: string | null;
  target_url: string | null;
  body: string;
  status: 'pending' | 'posted' | 'handoff' | 'failed' | 'removed';
  external_id: string | null;
  url: string | null;
  via: string | null;
  error: string | null;
  posted_at: string | null;
  created_at: string;
  updated_at?: string;
}

interface DbError {
  message: string;
  code?: string;
}

const asUser = (env: Env, jwt: string) =>
  createClient(env.VITE_SUPABASE_URL!, env.VITE_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });

export const MIGRATION_SETUP = 'Run the latest database migration (npm run db:migrate, or paste supabase/migrations/20261204000000_publishing.sql into the Supabase SQL editor).';

/** The table isn't there (migration not run). */
const missingTable = (e: DbError, table: string) =>
  e.code === '42P01' || e.code === 'PGRST205' || new RegExp(`relation .*${table}.* does not exist|Could not find the table .*${table}`, 'i').test(e.message);
/** A column isn't there (migration not run). */
const missingColumn = (e: DbError) => e.code === '42703' || e.code === 'PGRST204' || /column .* does not exist|Could not find the '.*' column/i.test(e.message);

const fail = (what: string, e: DbError) =>
  new Error(missingTable(e, 'connections') ? 'The connections table is missing — run the latest database migration.' : `${what}: ${e.message}`);

/** Columns added by the 20261204 migration: written when present, skipped when not. */
const EXTRA_COLUMNS = ['status', 'last_error', 'last_used_at', 'display_name', 'avatar_url'] as const;
const withoutExtras = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).filter(([k]) => !(EXTRA_COLUMNS as readonly string[]).includes(k)));

/* --------------------------------------------------------------- connections */

export async function listConnections(env: Env, jwt: string): Promise<ConnectionRow[]> {
  const { data, error } = await asUser(env, jwt).from('connections').select('*');
  if (error) throw fail('Couldn’t read connections', error);
  return (data ?? []) as ConnectionRow[];
}

export async function getConnection(env: Env, jwt: string, platform: ConnectPlatform): Promise<ConnectionRow | null> {
  const { data, error } = await asUser(env, jwt).from('connections').select('*').eq('platform', platform).maybeSingle();
  if (error) throw fail('Couldn’t read the connection', error);
  return data as ConnectionRow | null;
}

export async function saveConnection(
  env: Env,
  jwt: string,
  userId: string,
  c: { platform: ConnectPlatform; handle: string; externalId?: string; secret: string; scopes?: string; expiresAt?: Date | null; displayName?: string; avatarUrl?: string },
) {
  const row = {
    user_id: userId,
    platform: c.platform,
    handle: c.handle,
    external_id: c.externalId ?? null,
    secret: c.secret,
    scopes: c.scopes ?? null,
    expires_at: c.expiresAt?.toISOString() ?? null,
    // A fresh sign-in is healthy again
    status: 'active',
    last_error: null,
    display_name: c.displayName ?? null,
    avatar_url: c.avatarUrl ?? null,
  };
  const db = asUser(env, jwt).from('connections');
  let { error } = await db.upsert(row, { onConflict: 'user_id,platform' });
  if (error && missingColumn(error)) ({ error } = await asUser(env, jwt).from('connections').upsert(withoutExtras(row), { onConflict: 'user_id,platform' }));
  if (error) throw fail('Couldn’t save the connection', error);
}

/**
 * Updates a connection. With `ifSecret`, only when the stored secret is still that value (another request
 * may have refreshed the tokens meanwhile); returns whether a row changed.
 */
export async function updateConnection(
  env: Env,
  jwt: string,
  platform: ConnectPlatform,
  patch: Partial<Omit<ConnectionRow, 'platform' | 'created_at'>>,
  ifSecret?: string,
): Promise<boolean> {
  const run = async (p: Record<string, unknown>) => {
    let q = asUser(env, jwt).from('connections').update(p).eq('platform', platform);
    if (ifSecret) q = q.eq('secret', ifSecret);
    return q.select('platform');
  };
  let { data, error } = await run(patch);
  if (error && missingColumn(error)) {
    const core = withoutExtras(patch);
    // Only the newer columns were changing: nothing to do on an older database
    if (!Object.keys(core).length) return true;
    ({ data, error } = await run(core));
  }
  if (error) throw fail('Couldn’t update the connection', error);
  return (data ?? []).length > 0;
}

export async function deleteConnection(env: Env, jwt: string, platform: ConnectPlatform) {
  const { error } = await asUser(env, jwt).from('connections').delete().eq('platform', platform);
  if (error) throw fail('Couldn’t remove the connection', error);
}

/* --------------------------------------------------------------- publications */

/** Thrown when the publications table doesn't exist yet. */
export class NoLogError extends Error {
  constructor() {
    super(`Posting history isn’t set up. ${MIGRATION_SETUP}`);
  }
}

/** The same idempotency key was recorded at the same moment by another request. */
export class DuplicateKeyError extends Error {}

const logFail = (what: string, e: DbError) =>
  missingTable(e, 'publications') ? new NoLogError() : e.code === '23505' ? new DuplicateKeyError(e.message) : new Error(`${what}: ${e.message}`);

export async function findPublication(env: Env, jwt: string, key: string): Promise<PublicationRow | null> {
  const { data, error } = await asUser(env, jwt).from('publications').select('*').eq('idempotency_key', key).maybeSingle();
  if (error) throw logFail('Couldn’t read the posting history', error);
  return data as PublicationRow | null;
}

/** The latest reply posted to a conversation, if any. */
export async function postedTo(env: Env, jwt: string, opportunityId: string): Promise<PublicationRow | null> {
  const { data, error } = await asUser(env, jwt)
    .from('publications')
    .select('*')
    .eq('opportunity_id', opportunityId)
    .eq('status', 'posted')
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw logFail('Couldn’t read the posting history', error);
  return ((data ?? [])[0] as PublicationRow | undefined) ?? null;
}

export async function getPublication(env: Env, jwt: string, id: string): Promise<PublicationRow | null> {
  const { data, error } = await asUser(env, jwt).from('publications').select('*').eq('id', id).maybeSingle();
  if (error) throw logFail('Couldn’t read the posting history', error);
  return data as PublicationRow | null;
}

export async function createPublication(
  env: Env,
  jwt: string,
  userId: string,
  p: Pick<PublicationRow, 'idempotency_key' | 'platform' | 'opportunity_id' | 'target_url' | 'body' | 'status'> & Partial<PublicationRow>,
): Promise<PublicationRow> {
  const { data, error } = await asUser(env, jwt)
    .from('publications')
    .insert({ ...p, user_id: userId })
    .select('*')
    .single();
  if (error) throw logFail('Couldn’t record the post', error);
  return data as PublicationRow;
}

/**
 * Updates a log row. With `ifVersion` (the row's updated_at as read), only if nobody changed it since —
 * so two servers retrying the same failed post can't both pick it up. Null when nothing matched.
 */
export async function updatePublication(env: Env, jwt: string, id: string, patch: Partial<PublicationRow>, ifVersion?: string): Promise<PublicationRow | null> {
  let q = asUser(env, jwt).from('publications').update(patch).eq('id', id);
  if (ifVersion) q = q.eq('updated_at', ifVersion);
  const { data, error } = await q.select('*');
  if (error) throw logFail('Couldn’t update the posting history', error);
  return ((data ?? [])[0] as PublicationRow | undefined) ?? null;
}

export async function listPublications(env: Env, jwt: string, limit = 100): Promise<PublicationRow[]> {
  const { data, error } = await asUser(env, jwt).from('publications').select('*').order('created_at', { ascending: false }).limit(limit);
  if (error) throw logFail('Couldn’t read the posting history', error);
  return (data ?? []) as PublicationRow[];
}
