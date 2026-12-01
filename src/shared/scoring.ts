/**
 * How the five signals combine into a conversation's score out of 100.
 * Used by the server (server/discover/score.ts) and shown on the marketing site, so the page
 * always describes the weights the product actually uses.
 */
import type { Signals } from '../types/index.ts';

export const WEIGHTS: Signals = { relevance: 0.1, intent: 0.4, fit: 0.25, engagement: 0.1, recency: 0.15 };

export const SIGNAL_LABELS: Record<keyof Signals, string> = {
  relevance: 'Keyword relevance',
  intent: 'Intent',
  fit: 'Audience fit',
  engagement: 'Engagement',
  recency: 'Recency',
};

export const scoreFrom = (s: Signals) =>
  Math.round((Object.keys(WEIGHTS) as (keyof Signals)[]).reduce((sum, k) => sum + s[k] * WEIGHTS[k], 0));
