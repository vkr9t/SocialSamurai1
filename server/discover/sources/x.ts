/**
 * X, through its official API (recent search is a paid tier). X doesn't allow search without signing
 * in, so there's no keyless route. Phrases are grouped into OR-queries to keep paid usage down.
 */
import { firstMatch, orGroups, orQuery, settle } from '../common.ts';
import { getJson } from '../http.ts';
import type { RawPost, SourceDef } from '../types.ts';

interface XTweet {
  id: string;
  text: string;
  author_id: string;
  created_at: string;
  public_metrics: { like_count: number; reply_count: number; retweet_count: number };
}
interface XUser {
  id: string;
  name: string;
  username: string;
}
export interface XSearch {
  data?: XTweet[];
  includes?: { users?: XUser[] };
}

export function mapXSearch(data: XSearch, keywords: string[]): RawPost[] {
  const users = new Map((data.includes?.users ?? []).map((u) => [u.id, u]));
  return (data.data ?? []).map((t): RawPost => {
    const u = users.get(t.author_id);
    return {
      id: `x_${t.id}`,
      source: 'x',
      author: u?.name ?? 'Unknown',
      handle: u ? `@${u.username}` : '',
      text: t.text,
      url: u ? `https://x.com/${u.username}/status/${t.id}` : `https://x.com/i/status/${t.id}`,
      createdAt: new Date(t.created_at),
      points: t.public_metrics.like_count + t.public_metrics.retweet_count,
      comments: t.public_metrics.reply_count,
      matched: firstMatch(t.text, keywords),
    };
  });
}

export const x: SourceDef = {
  type: 'x',
  name: 'X',
  cost: 'paid',
  setup: 'Paid: an app bearer token from developer.x.com (recent search needs a paid API plan). Set X_BEARER_TOKEN.',
  publishes: true,
  configured: (env) => !!env.X_BEARER_TOKEN,
  search(keywords, env) {
    // Room for the filters at the end of a 512-character query
    return settle(orGroups(keywords, 440, 8), async (group) => {
      const q = new URLSearchParams({
        query: `${orQuery(group)} -is:retweet -is:reply lang:en`,
        max_results: '100',
        'tweet.fields': 'created_at,public_metrics,author_id',
        expansions: 'author_id',
        'user.fields': 'username,name',
      });
      const data = await getJson<XSearch>(`https://api.x.com/2/tweets/search/recent?${q}`, {
        headers: { Authorization: `Bearer ${env.X_BEARER_TOKEN}` },
        cacheMs: 4 * 60_000,
      });
      return mapXSearch(data, group);
    });
  },
};
