/**
 * Connected accounts, the publishing log and scheduled posts in Supabase. The server acts as the signed-in
 * user (with their own access token), so row-level security applies exactly as it does in the browser.
 *
 * The one exception is the scheduler, which posts while nobody is signed in: it uses the project's secret
 * key (SUPABASE_SECRET_KEY, server only) and every query it makes is pinned to the post's owner by hand.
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

/**
 * Who the database is used as: a signed-in user's access token, or the scheduler acting for one user
 * (secret key; row-level security doesn't apply, so `own()` adds the owner filter to every query).
 */
export type Auth = string | { service: string; userId: string };
/** The scheduler looking across all users (only for finding what's due) */
export type Everyone = { service: string };

const OPTS = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } } as const;
let serviceClient: { key: string; client: ReturnType<typeof createClient> } | null = null;

function asUser(env: Env, auth: Auth | Everyone) {
  if (typeof auth === 'string') return createClient(env.VITE_SUPABASE_URL!, env.VITE_SUPABASE_PUBLISHABLE_KEY!, { ...OPTS, global: { headers: { Authorization: `Bearer ${auth}` } } });
  const key = `${env.VITE_SUPABASE_URL}|${auth.service}`;
  if (serviceClient?.key !== key) serviceClient = { key, client: createClient(env.VITE_SUPABASE_URL!, auth.service, OPTS) };
  return serviceClient.client;
}

/** Limits a query to the user's own rows when RLS can't (the scheduler); RLS already does it for a user. */
type Filterable<Q> = { eq: (column: string, value: string) => Q };
function own<Q>(q: Q, auth: Auth): Q {
  return typeof auth === 'string' ? q : (q as Filterable<Q>).eq('user_id', auth.userId);
}

/** The server's secret key for acting without a signed-in user, if it has one. */
export const serviceKey = (env: Env): string | undefined => env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || undefined;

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

export async function listConnections(env: Env, jwt: Auth): Promise<ConnectionRow[]> {
  const { data, error } = await own(asUser(env, jwt).from('connections').select('*'), jwt);
  if (error) throw fail('Couldn’t read connections', error);
  return (data ?? []) as ConnectionRow[];
}

export async function getConnection(env: Env, jwt: Auth, platform: ConnectPlatform): Promise<ConnectionRow | null> {
  const { data, error } = await own(asUser(env, jwt).from('connections').select('*').eq('platform', platform), jwt).maybeSingle();
  if (error) throw fail('Couldn’t read the connection', error);
  return data as ConnectionRow | null;
}

export async function saveConnection(
  env: Env,
  jwt: Auth,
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
  jwt: Auth,
  platform: ConnectPlatform,
  patch: Partial<Omit<ConnectionRow, 'platform' | 'created_at'>>,
  ifSecret?: string,
): Promise<boolean> {
  const run = async (p: Record<string, unknown>) => {
    let q = own(asUser(env, jwt).from('connections').update(p).eq('platform', platform), jwt);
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

export async function deleteConnection(env: Env, jwt: Auth, platform: ConnectPlatform) {
  const { error } = await own(asUser(env, jwt).from('connections').delete().eq('platform', platform), jwt);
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

export async function findPublication(env: Env, jwt: Auth, key: string): Promise<PublicationRow | null> {
  const { data, error } = await own(asUser(env, jwt).from('publications').select('*').eq('idempotency_key', key), jwt).maybeSingle();
  if (error) throw logFail('Couldn’t read the posting history', error);
  return data as PublicationRow | null;
}

/** The latest reply posted to a conversation, if any. */
export async function postedTo(env: Env, jwt: Auth, opportunityId: string): Promise<PublicationRow | null> {
  const { data, error } = await own(asUser(env, jwt).from('publications').select('*'), jwt)
    .eq('opportunity_id', opportunityId)
    .eq('status', 'posted')
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw logFail('Couldn’t read the posting history', error);
  return ((data ?? [])[0] as PublicationRow | undefined) ?? null;
}

export async function getPublication(env: Env, jwt: Auth, id: string): Promise<PublicationRow | null> {
  const { data, error } = await own(asUser(env, jwt).from('publications').select('*').eq('id', id), jwt).maybeSingle();
  if (error) throw logFail('Couldn’t read the posting history', error);
  return data as PublicationRow | null;
}

export async function createPublication(
  env: Env,
  jwt: Auth,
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
export async function updatePublication(env: Env, jwt: Auth, id: string, patch: Partial<PublicationRow>, ifVersion?: string): Promise<PublicationRow | null> {
  let q = own(asUser(env, jwt).from('publications').update(patch).eq('id', id), jwt);
  if (ifVersion) q = q.eq('updated_at', ifVersion);
  const { data, error } = await q.select('*');
  if (error) throw logFail('Couldn’t update the posting history', error);
  return ((data ?? [])[0] as PublicationRow | undefined) ?? null;
}

export async function listPublications(env: Env, jwt: Auth, limit = 100): Promise<PublicationRow[]> {
  const { data, error } = await own(asUser(env, jwt).from('publications').select('*'), jwt).order('created_at', { ascending: false }).limit(limit);
  if (error) throw logFail('Couldn’t read the posting history', error);
  return (data ?? []) as PublicationRow[];
}

/* ------------------------------------------------------------- scheduled posts */

export interface ScheduledRow {
  id: string;
  user_id: string;
  platform: SourceType;
  content: string;
  /** Reddit: the post's title, and the subreddit (empty: your own profile) */
  title?: string | null;
  community?: string | null;
  scheduled_for: string;
  status: 'draft' | 'scheduled' | 'posting' | 'posted' | 'failed';
  external_id?: string | null;
  url?: string | null;
  via?: string | null;
  error?: string | null;
  attempts?: number;
  posted_at?: string | null;
  created_at: string;
  updated_at?: string;
}

/** Thrown when scheduled posts can't be posted yet (the 20261205 migration hasn't run). */
export class NoScheduleError extends Error {
  constructor() {
    super(`Scheduled posting isn’t set up in the database yet. ${MIGRATION_SETUP.replace('20261204000000_publishing', '20261205000000_scheduled_posting')}`);
  }
}

const scheduleFail = (what: string, e: DbError) => (missingColumn(e) || /check constraint/i.test(e.message) ? new NoScheduleError() : new Error(`${what}: ${e.message}`));

/** Narrows a cross-user query to one user, unless it's the scheduler looking at everyone. */
const scoped = <Q,>(q: Q, auth: Auth | Everyone): Q => (typeof auth !== 'string' && 'userId' in auth ? (q as Filterable<Q>).eq('user_id', auth.userId) : q);

/** Posts due by `before`, oldest first: one user's, or everyone's (the scheduler). */
export async function dueScheduled(env: Env, auth: Auth | Everyone, before: string, limit = 20): Promise<ScheduledRow[]> {
  const q = scoped(asUser(env, auth).from('scheduled_posts').select('*').eq('status', 'scheduled').lte('scheduled_for', before), auth);
  const { data, error } = await q.order('scheduled_for').limit(limit);
  if (error) throw scheduleFail('Couldn’t read scheduled posts', error);
  return (data ?? []) as ScheduledRow[];
}

/** Posts stuck in 'posting' since before `before` (a server stopped mid-post). */
export async function stuckScheduled(env: Env, auth: Auth | Everyone, before: string): Promise<ScheduledRow[]> {
  const q = scoped(asUser(env, auth).from('scheduled_posts').select('*').eq('status', 'posting').lt('updated_at', before), auth);
  const { data, error } = await q.limit(50);
  if (error) throw scheduleFail('Couldn’t read scheduled posts', error);
  return (data ?? []) as ScheduledRow[];
}

export async function listScheduled(env: Env, auth: Auth): Promise<ScheduledRow[]> {
  const { data, error } = await own(asUser(env, auth).from('scheduled_posts').select('*'), auth).order('scheduled_for').limit(500);
  if (error) throw scheduleFail('Couldn’t read scheduled posts', error);
  return (data ?? []) as ScheduledRow[];
}

/**
 * Updates a scheduled post only if it's still as it was read (same status and version) — this is how
 * exactly one server gets to post it. Null when someone else changed it first.
 */
export async function updateScheduled(env: Env, auth: Auth, row: Pick<ScheduledRow, 'id' | 'status'> & { updated_at?: string }, patch: Partial<ScheduledRow>, guard = true): Promise<ScheduledRow | null> {
  let q = own(asUser(env, auth).from('scheduled_posts').update(patch).eq('id', row.id), auth);
  if (guard) {
    q = q.eq('status', row.status);
    if (row.updated_at) q = q.eq('updated_at', row.updated_at);
  }
  const { data, error } = await q.select('*');
  if (error) throw scheduleFail('Couldn’t update the scheduled post', error);
  return ((data ?? [])[0] as ScheduledRow | undefined) ?? null;
}
