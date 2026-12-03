/**
 * Stack Exchange — free, no key needed (300 requests a day per server; a free key raises it to 10,000).
 *
 * Software Recommendations is a whole site of people asking which tool to use. Rather than one search
 * per phrase, the collector reads each site's newest questions (one request per site) and your
 * phrases are matched locally — the number of requests stays the same however many phrases you track.
 */
import { DAY_S, firstMatch } from '../common.ts';
import { blockHost, getJson, HttpError } from '../http.ts';
import { decodeEntities, htmlToText } from '../text.ts';
import type { Env, RawPost, SourceDef, SourceResult } from '../types.ts';

const HOST = 'api.stackexchange.com';
export const DEFAULT_SITES = ['softwarerecs', 'webapps', 'superuser'];
const SITE_NAMES: Record<string, string> = {
  softwarerecs: 'Software Recommendations',
  webapps: 'Web Applications',
  superuser: 'Super User',
  stackoverflow: 'Stack Overflow',
  ux: 'User Experience',
  pm: 'Project Management',
  startups: 'Startups',
};

interface SeQuestion {
  question_id: number;
  title: string;
  body?: string;
  link: string;
  score: number;
  answer_count: number;
  creation_date: number;
  owner?: { display_name?: string; user_type?: string };
  closed_date?: number;
}

interface SeWrapper {
  items?: SeQuestion[];
  quota_remaining?: number;
  backoff?: number;
  error_id?: number;
  error_message?: string;
}

export function mapSeQuestion(q: SeQuestion, site: string, keywords: string[]): RawPost {
  const title = decodeEntities(q.title);
  const text = [title, htmlToText(q.body ?? '')].filter(Boolean).join('\n\n');
  const author = decodeEntities(q.owner?.display_name ?? 'Anonymous');
  return {
    id: `se_${site}_${q.question_id}`,
    source: 'stackexchange',
    author,
    handle: author,
    community: SITE_NAMES[site] ?? site,
    title,
    text,
    url: q.link,
    createdAt: new Date(q.creation_date * 1000),
    points: q.score,
    comments: q.answer_count,
    matched: firstMatch(text, keywords),
  };
}

const sitesFrom = (env: Env) =>
  (env.STACKEXCHANGE_SITES ?? DEFAULT_SITES.join(','))
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z0-9.-]+$/.test(s))
    .slice(0, 5);

export const stackExchange: SourceDef = {
  type: 'stackexchange',
  name: 'Stack Exchange',
  cost: 'free',
  setup: 'On without keys (300 requests a day). For more, register a free key at stackapps.com and set STACKEXCHANGE_KEY. Sites: STACKEXCHANGE_SITES (default softwarerecs, webapps, superuser).',
  publishes: false,
  configured: () => true,
  async search(keywords, env): Promise<SourceResult> {
    const sites = sitesFrom(env);
    const since = Math.floor(Date.now() / 1000) - 21 * DAY_S;
    let lowQuota: number | undefined;
    const settled = await Promise.allSettled(
      sites.map(async (site) => {
        const q = new URLSearchParams({ order: 'desc', sort: 'creation', site, fromdate: String(since), pagesize: '100', filter: 'withbody' });
        if (env.STACKEXCHANGE_KEY) q.set('key', env.STACKEXCHANGE_KEY);
        let data: SeWrapper;
        try {
          data = await getJson<SeWrapper>(`https://${HOST}/2.3/questions?${q}`, { cacheMs: 10 * 60_000 });
        } catch (e) {
          if (e instanceof HttpError && /throttle|quota/i.test(e.message)) throw new HttpError(e.status, 'Stack Exchange’s daily allowance for this server is used up — add a free STACKEXCHANGE_KEY.');
          throw e;
        }
        // The API asks clients to pause between calls sometimes; we honour it for the whole host
        if (data.backoff) blockHost(HOST, data.backoff * 1000);
        if (typeof data.quota_remaining === 'number' && data.quota_remaining < 30) lowQuota = data.quota_remaining;
        const lower = keywords.map((k) => k.toLowerCase());
        return (data.items ?? [])
          .filter((it) => !it.closed_date)
          .map((it) => mapSeQuestion(it, site, keywords))
          .filter((p) => lower.some((k) => p.text.toLowerCase().includes(k)));
      }),
    );
    const posts = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
    const failed = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed.length === settled.length && failed.length) return { posts: [], state: 'error', message: String((failed[0].reason as Error).message) };
    const notes = [
      failed.length ? `${failed.length} of ${sites.length} sites failed` : '',
      lowQuota !== undefined ? `${lowQuota} requests left today — add a free STACKEXCHANGE_KEY for more` : '',
    ].filter(Boolean);
    return { posts, state: 'ok', message: notes.join('; ') || undefined };
  },
};
