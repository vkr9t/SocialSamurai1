/**
 * Where the collector looks for conversations. Each source turns your phrases into raw posts;
 * judging them happens in score.ts. All of them use official APIs or public endpoints meant for
 * programs — nothing signs in as a person or gets around a block.
 *
 * | Source         | Cost                                   | Switch on with                          |
 * |----------------|----------------------------------------|-----------------------------------------|
 * | Reddit         | free app (commercial use needs approval)| REDDIT_CLIENT_ID (+ REDDIT_CLIENT_SECRET)|
 * | X              | paid API plan                          | X_BEARER_TOKEN                          |
 * | Bluesky        | free app password                      | BLUESKY_HANDLE + BLUESKY_APP_PASSWORD   |
 * | Stack Exchange | free (a free key raises the quota)     | always on (STACKEXCHANGE_KEY optional)  |
 * | Hacker News    | free                                   | always on                               |
 */
import type { SourceInfo } from '../../src/types/index.ts';
import { bluesky } from './sources/bluesky.ts';
import { hackerNews } from './sources/hn.ts';
import { reddit } from './sources/reddit.ts';
import { stackExchange } from './sources/stackexchange.ts';
import { x } from './sources/x.ts';
import type { Env, SourceDef } from './types.ts';

export type { Env, RawPost, SourceDef, SourceResult } from './types.ts';

export const SOURCES: SourceDef[] = [reddit, x, bluesky, stackExchange, hackerNews];

/** Which sources this server has switched on, and how to switch on the rest. */
export function sourceInfo(env: Env): SourceInfo[] {
  return SOURCES.map((s) => ({ source: s.type, name: s.name, ready: s.configured(env), cost: s.cost, setup: s.setup, publishes: s.publishes }));
}
