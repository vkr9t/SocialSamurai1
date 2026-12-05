/**
 * Publishing approved replies.
 *
 * POST /api/publish { platform, opportunityId, target: { id, url }, text, key, mode?, force? }
 * - The text is checked against the platform's limit, counted the platform's way, before anything is sent.
 * - Same key, same result: a double click, a retry or a dropped connection never posts twice.
 * - Already replied to that conversation? It says so (code 'already_replied') unless `force` is set, so
 *   nobody double-replies to a thread by accident.
 * - Every attempt is logged in `publications`: posted (with the link), failed (with the reason), or
 *   'handoff' — opened on the platform for you to post yourself (X without a mention, Hacker News…).
 *   Without that table (migration not run yet) posting still works, guarded in memory instead.
 *
 * POST /api/publications/remove { id } takes a posted reply down again; GET /api/publications lists them.
 */
import type { ConnectPlatform, Publication, PublicationsResponse, PublishRequest, SourceType } from '../../src/types/index.ts';
import { measure } from '../../src/lib/textLength.ts';
import type { Env } from '../discover/types.ts';
import { parseTarget, postReply, removeReply, type Posted } from './post.ts';
import { createPublication, DuplicateKeyError, findPublication, getPublication, listPublications, MIGRATION_SETUP, NoLogError, postedTo, updatePublication, type PublicationRow } from './store.ts';
import { ApiError, withAccount, type UserRef } from './tokens.ts';

const PLATFORMS: SourceType[] = ['x', 'reddit', 'bluesky', 'hn', 'stackexchange'];
const CONNECTABLE = new Set<SourceType>(['x', 'reddit', 'bluesky']);
const NAMES: Record<SourceType, string> = { x: 'X', reddit: 'Reddit', bluesky: 'Bluesky', hn: 'Hacker News', stackexchange: 'Stack Exchange' };
/** A pending attempt older than this is treated as abandoned (the server restarted mid-post, say) */
const STUCK_MS = 2 * 60_000;

const bad = (message: string) => new ApiError(400, message, 'bad_request');

export function parsePublish(body: unknown): Required<Pick<PublishRequest, 'platform' | 'text' | 'key' | 'mode' | 'force'>> & Pick<PublishRequest, 'opportunityId' | 'target'> {
  const b = (body ?? {}) as Record<string, unknown>;
  const platform = b.platform as SourceType;
  if (!PLATFORMS.includes(platform)) throw bad('Unknown platform.');
  const mode = b.mode === 'handoff' ? 'handoff' : 'post';
  if (mode === 'post' && !CONNECTABLE.has(platform)) throw bad(`${NAMES[platform]} has no posting API — post it yourself.`);
  const text = typeof b.text === 'string' ? b.text.replace(/\r\n/g, '\n').trim() : '';
  if (!text) throw bad('Write the reply first.');
  // Control characters other than tab and newline can't go out (and have no business in a reply)
  const control = [...text].some((ch) => {
    const c = ch.charCodeAt(0);
    return c < 32 && c !== 9 && c !== 10;
  });
  if (control) throw bad('The reply contains characters that can’t be posted.');
  const m = measure(platform, text);
  if (!m.fits) throw new ApiError(400, `Too long for ${NAMES[platform]}: ${m.length} of ${m.max}. Shorten it first.`, 'too_long');
  const key = typeof b.key === 'string' ? b.key : '';
  if (!/^[A-Za-z0-9:_.-]{8,120}$/.test(key)) throw bad('Missing or malformed key.');
  const opportunityId = typeof b.opportunityId === 'string' && /^[\w.:-]{1,120}$/.test(b.opportunityId) ? b.opportunityId : undefined;
  const t = (b.target && typeof b.target === 'object' ? b.target : {}) as Record<string, unknown>;
  const target = {
    id: typeof t.id === 'string' ? t.id.slice(0, 120) : undefined,
    url: typeof t.url === 'string' && /^https:\/\//.test(t.url) ? t.url.slice(0, 500) : undefined,
  };
  return { platform, mode, text, key, opportunityId, target, force: b.force === true };
}

/** A log row as the app sees it */
export const view = (r: PublicationRow): Publication => ({
  id: r.id,
  platform: r.platform,
  opportunityId: r.opportunity_id ?? undefined,
  text: r.body,
  status: r.status,
  url: r.url ?? undefined,
  targetUrl: r.target_url ?? undefined,
  via: r.via ?? undefined,
  error: r.error ?? undefined,
  at: r.posted_at ?? r.updated_at ?? r.created_at,
});

/* Memory guard: in-flight keys, finished results, and replied-to conversations. It covers a database without
   the publications table, and requests racing inside one server before the database can tell them apart. */
const DAY_MS = 24 * 3600_000;
const recent = new Map<string, { at: number; running: boolean; result?: Publication }>();
const replied = new Map<string, { at: number; publication: Publication }>();
function prune() {
  if (recent.size + replied.size < 5000) return;
  const old = Date.now() - DAY_MS;
  for (const [k, v] of recent) if (v.at < old) recent.delete(k);
  for (const [k, v] of replied) if (v.at < old) replied.delete(k);
}

/** For tests */
export function resetPublishMemory() {
  recent.clear();
  replied.clear();
}

/** Posts (or records a hand-off of) an approved reply. */
export async function publish(env: Env, user: UserRef, body: unknown): Promise<Publication> {
  const req = parsePublish(body);
  const memKey = `${user.id}:${req.key}`;
  const mem = recent.get(memKey);
  if (mem?.running) throw new ApiError(409, 'This reply is already being posted.', 'in_progress');
  // Claimed before the first await, so a racing request in this server is turned away at once; only this
  // request's own marker is ever cleared
  const mine = { at: Date.now(), running: true };
  recent.set(memKey, mine);
  prune();
  const inProgress = () => new ApiError(409, 'This reply is already being posted.', 'in_progress');
  /** Already sent: the same request again gets the same answer */
  const finished = (p: Pick<Publication, 'status'>) => p.status === 'posted' || (p.status === 'handoff' && req.mode === 'handoff');
  try {
    // The log is the source of truth when it exists (it also guards across servers, and knows about
    // removals made elsewhere); memory stands in only when there is no log
    let logged = true;
    let row: PublicationRow | null = null;
    try {
      row = await findPublication(env, user.jwt, req.key);
    } catch (e) {
      if (!(e instanceof NoLogError)) throw e;
      logged = false;
    }
    if (!logged && mem?.result && finished(mem.result)) {
      recent.set(memKey, mem);
      return mem.result;
    }
    if (row && finished(row)) return view(row);
    if (row?.status === 'pending' && Date.now() - Date.parse(row.updated_at ?? row.created_at) < STUCK_MS) throw inProgress();

    const target = req.mode === 'post' ? parseTarget(req.platform, req.target) : null;
    if (req.mode === 'post' && !target) throw new ApiError(400, `SocialSamurai can’t tell which ${NAMES[req.platform]} post this answers.`, 'bad_target');

    // One reply per conversation, unless you mean it
    if (req.mode === 'post' && req.opportunityId && !req.force) {
      const prior = logged
        ? await postedTo(env, user.jwt, req.opportunityId).then((r) => (r ? view(r) : null))
        : (replied.get(`${user.id}:${req.opportunityId}`)?.publication ?? null);
      if (prior && prior.status === 'posted') {
        const e = new ApiError(409, `You already replied to this conversation${prior.via ? ` as ${prior.via}` : ''}. Post another reply anyway?`, 'already_replied');
        e.extra = { url: prior.url };
        throw e;
      }
    }

    const base = { idempotency_key: req.key, platform: req.platform, opportunity_id: req.opportunityId ?? null, target_url: req.target?.url ?? null, body: req.text };
    if (logged) {
      const status = req.mode === 'handoff' ? 'handoff' : 'pending';
      try {
        if (row) {
          // Retrying a failed (or removed, or abandoned) attempt: take it over only if it's unchanged since we read it
          const taken = await updatePublication(env, user.jwt, row.id, { body: req.text, status, error: null, url: null, external_id: null, posted_at: null }, row.updated_at ?? row.created_at);
          if (!taken) throw inProgress();
          row = taken;
        } else {
          row = await createPublication(env, user.jwt, user.id, { ...base, status });
        }
      } catch (e) {
        if (e instanceof DuplicateKeyError) throw inProgress();
        throw e;
      }
    }
    const now = new Date().toISOString();
    if (req.mode === 'handoff') {
      const result = row ? view(row) : view({ ...base, id: `local-${req.key}`, status: 'handoff', external_id: null, url: null, via: null, error: null, posted_at: null, created_at: now });
      recent.set(memKey, { at: Date.now(), running: false, result });
      return result;
    }

    let posted: Posted;
    let via: string;
    try {
      ({ posted, via } = await withAccount(env, user, req.platform as ConnectPlatform, async (a) => ({ posted: await postReply(env, a, req.text, target!), via: a.handle })));
    } catch (e) {
      if (row) await updatePublication(env, user.jwt, row.id, { status: 'failed', error: (e as Error).message.slice(0, 500) }).catch(() => undefined);
      throw e;
    }
    const patch = { status: 'posted' as const, external_id: posted.id, url: posted.url, via, error: null, posted_at: now };
    const saved = row ? await updatePublication(env, user.jwt, row.id, patch).catch(() => null) : null;
    const result = view(saved ?? { ...base, ...(row ?? { id: `local-${req.key}`, created_at: now }), ...patch });
    recent.set(memKey, { at: Date.now(), running: false, result });
    if (req.opportunityId) replied.set(`${user.id}:${req.opportunityId}`, { at: Date.now(), publication: result });
    return result;
  } finally {
    if (recent.get(memKey) === mine) recent.delete(memKey);
  }
}

/** Takes a reply posted through SocialSamurai down again. */
export async function removePublication(env: Env, user: UserRef, body: unknown): Promise<Publication> {
  const id = typeof (body as { id?: unknown })?.id === 'string' ? (body as { id: string }).id : '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw bad('Missing or malformed id.');
  const row = await getPublication(env, user.jwt, id).catch((e) => {
    throw e instanceof NoLogError ? new ApiError(503, e.message, 'no_log') : e;
  });
  if (!row) throw new ApiError(404, 'That post isn’t in your history.', 'not_found');
  if (row.status === 'removed') return view(row);
  if (row.status !== 'posted' || !row.external_id || !CONNECTABLE.has(row.platform)) {
    throw new ApiError(409, 'Only replies posted through SocialSamurai can be removed from here.', 'not_removable');
  }
  await withAccount(env, user, row.platform as ConnectPlatform, (a) => removeReply(env, a, row.external_id!));
  const updated = (await updatePublication(env, user.jwt, row.id, { status: 'removed' })) ?? { ...row, status: 'removed' as const };
  // Posting the same text again is allowed now
  recent.delete(`${user.id}:${row.idempotency_key}`);
  if (row.opportunity_id) replied.delete(`${user.id}:${row.opportunity_id}`);
  return view(updated);
}

export async function publications(env: Env, jwt: string): Promise<PublicationsResponse> {
  try {
    return { ready: true, publications: (await listPublications(env, jwt)).map(view) };
  } catch (e) {
    if (e instanceof NoLogError) return { ready: false, setup: `Posting works, but its history isn’t saved yet. ${MIGRATION_SETUP}`, publications: [] };
    throw e;
  }
}
