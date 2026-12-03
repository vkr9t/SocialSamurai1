import type { DiscoverRequest, DiscoverResponse, SourceStatus } from '../../src/types/index.ts';
import { scorePost } from './score.ts';
import { SOURCES, type Env, type RawPost, type SourceResult } from './sources.ts';

const MAX_KEYWORDS = 10;
const MAX_RESULTS = 80;

export function parseDiscoverRequest(body: unknown): DiscoverRequest {
  const b = (body ?? {}) as Partial<DiscoverRequest>;
  const keywords = Array.isArray(b.keywords)
    ? [...new Set(b.keywords.filter((k): k is string => typeof k === 'string').map((k) => k.trim()).filter((k) => k.length >= 3 && k.length <= 80))]
    : [];
  if (!keywords.length) throw new Error('Add at least one keyword (3+ characters).');
  return {
    keywords: keywords.slice(0, MAX_KEYWORDS),
    profile: {
      product: String(b.profile?.product ?? '').slice(0, 500),
      audience: String(b.profile?.audience ?? '').slice(0, 500),
    },
  };
}

/** A rough fingerprint of a post's words, to spot the same post cross-posted in several places. */
const fingerprint = (p: RawPost) =>
  p.text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 180);

/**
 * Drops repeats: the same post found by two phrases (same id or link), and the same text
 * cross-posted to several communities. Posts that share any of these are grouped, and the most
 * engaged copy of each group is kept.
 */
export function dedupe(posts: RawPost[]): RawPost[] {
  const parent = posts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const owner = new Map<string, number>();
  posts.forEach((p, i) => {
    const fp = fingerprint(p);
    for (const k of [`id:${p.id}`, `url:${p.url}`, fp.length >= 60 ? `fp:${fp}` : '']) {
      if (!k) continue;
      const j = owner.get(k);
      if (j === undefined) owner.set(k, i);
      else parent[find(i)] = find(j);
    }
  });
  const best = new Map<number, RawPost>();
  posts.forEach((p, i) => {
    const root = find(i);
    const cur = best.get(root);
    if (!cur || p.points + 2 * p.comments > cur.points + 2 * cur.comments) best.set(root, p);
  });
  return [...best.values()];
}

export async function discover(req: DiscoverRequest, env: Env): Promise<DiscoverResponse> {
  const results = await Promise.all(
    SOURCES.map((s): Promise<SourceResult> => {
      // A source that isn't switched on reports how to switch it on, without a request
      if (!s.configured(env)) return Promise.resolve({ posts: [], state: 'not_configured', message: s.setup });
      return s.search(req.keywords, env).catch((e: Error): SourceResult => ({ posts: [], state: 'error', message: e.message }));
    }),
  );

  const now = Date.now();
  const scored = dedupe(results.flatMap((r) => r.posts))
    .map((p) => scorePost(p, req, now))
    .filter((o) => o !== null);
  scored.sort((a, b) => b.score - a.score);
  const opportunities = scored.slice(0, MAX_RESULTS);

  const sources: SourceStatus[] = SOURCES.map((s, i) => ({
    source: s.type,
    state: results[i].state,
    message: results[i].message,
    found: opportunities.filter((o) => o.platform === s.type).length,
  }));

  return { opportunities, sources, ranAt: new Date(now).toISOString() };
}
