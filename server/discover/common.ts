/** Helpers shared by the sources. */
import type { RawPost, SourceResult } from './types.ts';

export const DAY_S = 24 * 3600;
export const WEEK_S = 7 * DAY_S;

/** Runs one search per job, keeps going when some fail, and reports the first error if all of them did. */
export async function settle<J>(jobs: J[], search: (job: J) => Promise<RawPost[]>): Promise<SourceResult> {
  const settled = await Promise.allSettled(jobs.map(search));
  const posts = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  const reason = (r: PromiseRejectedResult) => String((r.reason as Error)?.message ?? r.reason);
  if (failed.length && failed.length === settled.length) return { posts: [], state: 'error', message: reason(failed[0]) };
  return { posts, state: 'ok', message: failed.length ? `${failed.length} of ${jobs.length} searches failed: ${reason(failed[0])}` : undefined };
}

/**
 * Packs phrases into OR-queries that stay under a length limit, so one request covers several
 * phrases — fewer calls against a paid or rate-limited API.
 */
export function orGroups(keywords: string[], maxLen: number, maxPerGroup: number): string[][] {
  const groups: string[][] = [];
  let cur: string[] = [];
  const len = (g: string[]) => g.reduce((n, k) => n + k.length + 2, 0) + Math.max(0, g.length - 1) * 4 + 2;
  for (const k of keywords) {
    const next = [...cur, k];
    if (cur.length && (next.length > maxPerGroup || len(next) > maxLen)) {
      groups.push(cur);
      cur = [k];
    } else cur = next;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/** `("a" OR "b")`, or just `"a"` for one phrase. */
export const orQuery = (group: string[]) => (group.length === 1 ? `"${group[0]}"` : `(${group.map((k) => `"${k}"`).join(' OR ')})`);

/** The first of your phrases that appears in the text (the phrase a grouped search found it with). */
export function firstMatch(text: string, keywords: string[]): string {
  const lower = text.toLowerCase();
  return keywords.find((k) => lower.includes(k.toLowerCase())) ?? keywords[0];
}
