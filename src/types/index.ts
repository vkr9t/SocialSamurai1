/* SocialSamurai app types. Platforms are limited to what the product supports. */

export type PlatformType = 'x' | 'reddit';

/**
 * Where a discovered conversation came from. X, Reddit and Bluesky are the platforms you connect and publish
 * through; the others are searched for conversations and you reply on the site yourself.
 */
export type SourceType = PlatformType | 'hn' | 'stackexchange' | 'bluesky';

export type PersonalityId = 'strategist' | 'hunter' | 'creator' | 'warrior' | 'sensei' | 'ronin';

export type ReplyTone = 'Helpful' | 'Professional' | 'Technical' | 'Casual' | 'Concise' | 'Bold';

export type Intent = 'Asking for a tool' | 'Comparing options' | 'Problem aware' | 'Seeking advice' | 'Discussion';

export interface Signals {
  relevance: number;
  intent: number;
  fit: number;
  engagement: number;
  recency: number;
}

export interface Opportunity {
  id: string;
  platform: SourceType;
  author: string;
  handle: string;
  /** Subreddit for Reddit, empty for X */
  community?: string;
  age: string;
  /** Link to the original conversation (live results only) */
  url?: string;
  /** ISO time the conversation was posted (live results only) */
  createdAt?: string;
  text: string;
  topic: string;
  intent: Intent;
  score: number;
  signals: Signals;
  why: string;
  drafts: Partial<Record<ReplyTone, string>>;
  /** AI note on whether to mention the product in this thread */
  draftAdvice?: string;
  status: 'new' | 'saved' | 'drafted' | 'approved' | 'dismissed';
}

export interface Draft {
  id: string;
  opportunityId: string;
  tone: ReplyTone;
  text: string;
  status: 'awaiting' | 'approved';
  updatedAt: string;
}

export interface ScheduledPost {
  id: string;
  platform: ConnectPlatform;
  content: string;
  /** Reddit: the post's title, and the subreddit (empty: your own profile) */
  title?: string;
  community?: string;
  /** ISO date-time */
  when: string;
  /** draft → scheduled → posting → posted, or failed (with the reason in `error`) */
  status: 'draft' | 'scheduled' | 'posting' | 'posted' | 'failed';
  url?: string;
  /** The account it went out as */
  via?: string;
  error?: string;
  postedAt?: string;
  /** Preview only: nothing was really posted */
  simulated?: boolean;
}

/** POST /api/scheduled/run: your scheduled posts after anything due went out */
export interface ScheduledRunResponse {
  posts: ScheduledPost[];
  /** True when the server posts on its own; otherwise posts go out while the app is open */
  autonomous: boolean;
  /** Set when the database needs the scheduling migration */
  setup?: string;
}

export interface InboxItem {
  id: string;
  platform: PlatformType;
  author: string;
  handle: string;
  kind: 'mention' | 'reply' | 'question';
  text: string;
  summary: string;
  suggestedReply: string;
  age: string;
  read: boolean;
}

/** Accounts you can connect to publish approved replies. */
export type ConnectPlatform = 'x' | 'reddit' | 'bluesky';

export interface SocialAccount {
  platform: ConnectPlatform;
  connected: boolean;
  handle?: string;
  /** The account's display name and picture, when the platform shares them */
  displayName?: string;
  avatarUrl?: string;
  /** Preview only: no real sign-in happened */
  simulated?: boolean;
  /** When it was connected (ISO) */
  since?: string;
  /** Last time SocialSamurai posted (or checked) through it (ISO) */
  lastUsedAt?: string;
  /** 'reconnect' once the platform stopped accepting the stored sign-in */
  health?: 'ok' | 'reconnect';
  /** Why it needs reconnecting */
  problem?: string;
  /** This server can connect it (its app keys are set) */
  available?: boolean;
  /** How to make it available, when it isn't */
  setup?: string;
}

/** GET /api/connections */
export interface ConnectionsResponse {
  /** Tokens can be stored (CONNECT_ENCRYPTION_KEY is set) */
  ready: boolean;
  setup?: string;
  accounts: SocialAccount[];
}

/**
 * A reply that left SocialSamurai.
 * - posted: published through a connected account
 * - handoff: opened on the platform with the reply ready (or copied), for you to post yourself
 * - failed / removed: didn't go out, or was taken down again from SocialSamurai
 */
export interface Publication {
  id: string;
  platform: SourceType;
  opportunityId?: string;
  text: string;
  status: 'pending' | 'posted' | 'handoff' | 'failed' | 'removed';
  /** The reply itself on the platform */
  url?: string;
  /** The conversation it answers */
  targetUrl?: string;
  /** The account it went out as */
  via?: string;
  error?: string;
  /** ISO time */
  at: string;
  /** Preview only: nothing was posted */
  simulated?: boolean;
}

/** POST /api/publish */
export interface PublishRequest {
  platform: SourceType;
  opportunityId?: string;
  /** The conversation being answered: its id in the feed and its link */
  target: { id?: string; url?: string };
  text: string;
  /** Same key, same post: retries and double clicks never post twice */
  key: string;
  /** 'handoff' only records that you're posting it yourself */
  mode?: 'post' | 'handoff';
  /** Post even though you've already replied to this conversation */
  force?: boolean;
}

export interface PublishResponse {
  publication: Publication;
}

/** GET /api/publications */
export interface PublicationsResponse {
  /** The history can be stored (the database has the publications table) */
  ready: boolean;
  setup?: string;
  publications: Publication[];
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  age: string;
  read: boolean;
}

export interface BrandProfile {
  name: string;
  brand: string;
  product: string;
  audience: string;
  voice: string;
  personality: PersonalityId;
}

/** How one source fared in a Discover run. */
export interface SourceStatus {
  source: SourceType;
  state: 'ok' | 'not_configured' | 'error';
  found: number;
  message?: string;
}

/** A discovery source and whether this server has it switched on (GET /api/sources). */
export interface SourceInfo {
  source: SourceType;
  name: string;
  ready: boolean;
  cost: 'free' | 'free-key' | 'paid';
  /** How to switch it on */
  setup: string;
  /** Replies can be posted through a connected account; otherwise you post them yourself */
  publishes: boolean;
}

export interface DiscoverRequest {
  keywords: string[];
  profile: Pick<BrandProfile, 'product' | 'audience'>;
}

export interface DiscoverResponse {
  opportunities: Opportunity[];
  sources: SourceStatus[];
  ranAt: string;
}

export interface DraftRequest {
  opportunity: Pick<Opportunity, 'platform' | 'text' | 'author' | 'community' | 'intent' | 'topic'>;
  profile: { brand: string; product: string; audience: string; voice: string; personality: string };
}

export interface DraftResponse {
  drafts: Record<ReplyTone, string>;
  /** One line for the writer: whether to mention the product here, and why. */
  advice: string;
  /** Signed-in users: AI drafts left today after this one. */
  draftsLeft?: number;
}

export interface AutomationRule {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
}

export type ViewTab =
  | 'landing'
  | 'dashboard'
  | 'opportunities'
  | 'drafts'
  | 'create'
  | 'inbox'
  | 'calendar'
  | 'analytics'
  | 'battle'
  | 'connections'
  | 'automation'
  | 'settings';
