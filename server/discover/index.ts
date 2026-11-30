import type { DiscoverRequest, DiscoverResponse, SourceStatus, SourceType } from '../../src/types/index.ts';
import { scorePost } from './score.ts';
import { searchHackerNews, searchReddit, searchX, type Env, type RawPost, type SourceResult } from './sources.ts';

const MAX_KEYWORDS = 10;
const MAX_RESULTS = 60;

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

export async function discover(req: DiscoverRequest, env: Env): Promise<DiscoverResponse> {
  const runs: [SourceType, Promise<SourceResult>][] = [
    ['reddit', searchReddit(req.keywords, env)],
    ['x', searchX(req.keywords, env)],
    ['hn', searchHackerNews(req.keywords)],
  ];
  const results = await Promise.all(runs.map(([, p]) => p.catch((e: Error): SourceResult => ({ posts: [], state: 'error', message: e.message }))));

  // Deduplicate across keywords (same post found by two phrases).
  const byId = new Map<string, RawPost>();
  for (const r of results) for (const p of r.posts) if (!byId.has(p.id)) byId.set(p.id, p);

  const now = Date.now();
  const scored = [...byId.values()].map((p) => scorePost(p, req, now)).filter((o) => o !== null);
  scored.sort((a, b) => b.score - a.score);
  const opportunities = scored.slice(0, MAX_RESULTS);

  const sources: SourceStatus[] = runs.map(([source], i) => ({
    source,
    state: results[i].state,
    message: results[i].message,
    found: opportunities.filter((o) => o.platform === source).length,
  }));

  return { opportunities, sources, ranAt: new Date(now).toISOString() };
}
