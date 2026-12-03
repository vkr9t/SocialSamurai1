/** Hacker News, through Algolia's public search API — free, no keys. */
import { WEEK_S, settle } from '../common.ts';
import { getJson } from '../http.ts';
import { htmlToText } from '../text.ts';
import type { RawPost, SourceDef } from '../types.ts';

interface HnHit {
  objectID: string;
  author: string;
  title?: string | null;
  story_title?: string | null;
  story_text?: string | null;
  comment_text?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at_i: number;
  _tags: string[];
}

export function mapHnHit(h: HnHit, matched: string): RawPost {
  const isComment = h._tags.includes('comment');
  const body = htmlToText(h.comment_text ?? h.story_text ?? '');
  return {
    id: `hn_${h.objectID}`,
    source: 'hn',
    author: h.author,
    handle: h.author,
    community: isComment && h.story_title ? `on “${h.story_title}”` : 'Hacker News',
    title: isComment ? undefined : (h.title ?? undefined),
    text: isComment ? body : [h.title, body].filter(Boolean).join('\n\n'),
    url: `https://news.ycombinator.com/item?id=${h.objectID}`,
    createdAt: new Date(h.created_at_i * 1000),
    points: h.points ?? 0,
    comments: h.num_comments ?? 0,
    matched,
  };
}

export const hackerNews: SourceDef = {
  type: 'hn',
  name: 'Hacker News',
  cost: 'free',
  setup: 'Always on — no keys needed.',
  publishes: false,
  configured: () => true,
  search(keywords) {
    const since = Math.floor(Date.now() / 1000) - WEEK_S;
    return settle(keywords, async (k) => {
      const q = new URLSearchParams({ query: `"${k}"`, advancedSyntax: 'true', tags: '(story,comment)', numericFilters: `created_at_i>${since}`, hitsPerPage: '40' });
      const data = await getJson<{ hits: HnHit[] }>(`https://hn.algolia.com/api/v1/search_by_date?${q}`, { cacheMs: 4 * 60_000 });
      return data.hits.map((h) => mapHnHit(h, k));
    });
  },
};
