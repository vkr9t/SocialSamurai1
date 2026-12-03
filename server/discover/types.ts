import type { SourceType } from '../../src/types/index.ts';

export type Env = Record<string, string | undefined>;

/** A post as a source found it, before scoring. */
export interface RawPost {
  id: string;
  source: SourceType;
  author: string;
  handle: string;
  community?: string;
  title?: string;
  text: string;
  url: string;
  createdAt: Date;
  /** Upvotes / likes / points */
  points: number;
  /** Replies / answers */
  comments: number;
  /** One of your phrases that this post contains */
  matched: string;
}

export interface SourceResult {
  posts: RawPost[];
  state: 'ok' | 'not_configured' | 'error';
  message?: string;
}

/** One place the collector looks for conversations. */
export interface SourceDef {
  type: SourceType;
  name: string;
  /** What it costs */
  cost: 'free' | 'free-key' | 'paid';
  /** How to switch it on (shown in Settings when it isn't) */
  setup: string;
  /** Whether replies can be posted through SocialSamurai one day (otherwise you post them yourself) */
  publishes: boolean;
  configured(env: Env): boolean;
  search(keywords: string[], env: Env): Promise<SourceResult>;
}
