/**
 * Marketing-site content. Copy, prices, personalities and FAQ live here.
 *
 * Honesty rules (brand brief):
 *  - No invented statistics, customers, testimonials or partnerships.
 *  - Nothing is described as live unless it is. Discovery, scoring, AI drafts and
 *    posting (replies and scheduled posts) through connected accounts work; analytics
 *    and the inbox are previews on sample data. Update STATUS when that changes.
 */

export const ART = {
  logo: '/brand/logo.webp',
  logoFallback: '/brand/logo.png',
  mark: '/brand/mark.webp',
  /** Samurai from the brand guidelines. Swap for a higher-resolution export any time. */
  samurai: '/brand/samurai.webp',
  samuraiSmall: '/brand/samurai-640.webp',
  /** 2120 px master: Real-ESRGAN ×4 reconstruction of the art (desktop 3D and close-ups) */
  samuraiHq: '/brand/samurai-hq.webp',
  helm: '/brand/samurai-helm.webp',
  /**
   * The rigged 3D Ronin (GLB). null = the artwork Ronin in a 3D scene with a 3D katana.
   * When the artist delivers the model, put it at public/models/ronin.glb and set this to
   * '/models/ronin.glb'. Spec: docs/RONIN_MODEL.md.
   */
  roninModel: null as string | null,
} as const;

export const STATUS = {
  short: 'Early access',
  long: 'SocialSamurai is in early access. Live discovery, AI drafts, posting replies and scheduled posts through connected X, Reddit and Bluesky accounts work today; analytics and the inbox are still previews on sample data.',
};

/** Proposed pricing — not final. */
export const PRICING = {
  currency: '$',
  monthly: 19,
  yearly: 140,
  note: 'Proposed launch pricing. Plan details, including credit allowances, will be confirmed before public launch.',
};

export const NAV = [
  { id: 'features', label: 'Features' },
  { id: 'how-it-works', label: 'How it works' },
  { id: 'personalities', label: 'Personalities' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'resources', label: 'Resources' },
] as const;

export const MANIFESTO =
  'Every day, people ask for recommendations, complain about the tools they use, and describe the exact problem you solve. Most of those conversations scroll past unanswered. SocialSamurai finds them, tells you which ones are worth your time, and helps you reply in your own voice — with you approving every word.';

export type Step = { key: string; kanji: string; reading: string; title: string; body: string };

export const STEPS: Step[] = [
  { key: 'discover', kanji: '発見', reading: 'Discovery', title: 'Discover', body: 'Your keywords, topics and business context, turned into a focused stream of conversations from Reddit, X, Bluesky, Hacker News and Stack Exchange.' },
  { key: 'understand', kanji: '理解', reading: 'Understanding', title: 'Understand', body: 'Each conversation is scored on relevance, intent, audience fit, engagement and recency — with a plain-language reason it was picked.' },
  { key: 'respond', kanji: '応答', reading: 'Response', title: 'Respond', body: 'A draft that fits the thread and sounds like your brand. Change the tone, regenerate it, or write your own.' },
  { key: 'engage', kanji: '承認', reading: 'Approval', title: 'Engage', body: 'You edit, approve and publish through the supported integration. Nothing leaves without your say-so.' },
  { key: 'learn', kanji: '学習', reading: 'Learning', title: 'Learn', body: 'See which replies and posts earned a response, and where your audience is most active.' },
];

export type RadarPost = {
  id: string;
  platform: 'X' | 'Reddit';
  where: string;
  age: string;
  text: string;
  tags: string[];
  base: number;
  intent: string;
  why: string;
  draft: string;
};

/** Sample conversations for the live demo. Written for illustration. */
export const RADAR_POOL: RadarPost[] = [
  {
    id: 'a', platform: 'Reddit', where: 'r/SaaS', age: '9m',
    text: 'Is there a tool that finds threads where people are asking for recommendations? Searching by hand eats my mornings.',
    tags: ['recommendations', 'social listening', 'reddit marketing'], base: 72, intent: 'Asking for a tool',
    why: 'Asks directly for a recommendation in your category and describes the pain you solve.',
    draft: 'Same problem here. What helped: search for the phrases people use when they’re stuck — “any recommendations for”, “alternative to” — instead of your category name. That’s where the intent is.',
  },
  {
    id: 'b', platform: 'X', where: '@buildinpublic_jo', age: '24m',
    text: 'Looking for an alternative to our social listening setup. It flags everything except the people who actually want to buy.',
    tags: ['alternative to', 'social listening'], base: 70, intent: 'Comparing options',
    why: 'Actively evaluating alternatives, with a specific complaint you can speak to.',
    draft: 'Most listening tools match keywords, not intent. Filtering for questions and complaints — rather than mentions — cut our noise by a lot. Happy to share how we set it up.',
  },
  {
    id: 'c', platform: 'Reddit', where: 'r/smallbusiness', age: '1h',
    text: 'Any recommendations for bookkeeping software that doesn’t need an accountant to set up?',
    tags: ['recommendations', 'bookkeeping'], base: 66, intent: 'Asking for a tool',
    why: 'Clear request with a constraint — an easy place to be genuinely helpful.',
    draft: 'Look for one that imports bank feeds automatically and categorises as you go — setup should take an afternoon, not an accountant. Check whether it exports cleanly for tax season, too.',
  },
  {
    id: 'd', platform: 'X', where: '@indie_maya', age: '2h',
    text: 'How do you all do reddit marketing without getting banned? Every post I make gets removed.',
    tags: ['reddit marketing'], base: 61, intent: 'Seeking advice',
    why: 'A how-to question where experience is valued over promotion.',
    draft: 'Lead with answers, not links. Spend a week replying to questions in the subreddit before you post anything of your own — moderators notice who contributes.',
  },
  {
    id: 'e', platform: 'Reddit', where: 'r/startups', age: '3h',
    text: 'Founders: how do you decide which conversations are worth replying to? I can’t answer everything.',
    tags: ['social listening', 'engagement'], base: 58, intent: 'Seeking advice',
    why: 'Discussion question that fits a thoughtful, non-promotional answer.',
    draft: 'I use three filters: are they asking for help, are they in my audience, and can I add something specific? If any answer is no, I skip it.',
  },
  {
    id: 'f', platform: 'X', where: '@growthnotes', age: '5h',
    text: 'Hot take: scheduling tools made social media worse. Nobody replies anymore, everyone just broadcasts.',
    tags: ['engagement', 'scheduling'], base: 49, intent: 'Opinion',
    why: 'An opinion thread — worth joining only if you have a real point of view.',
    draft: 'Agree with half of this. Scheduling is fine for posts; the mistake is treating replies the same way. Conversations can’t be queued.',
  },
];

export const RADAR_SUGGESTIONS = ['recommendations', 'alternative to', 'social listening', 'reddit marketing', 'bookkeeping'];

export type Personality = {
  key: string;
  name: string;
  image: string;
  stance: string;
  description: string;
  sample: string;
};

export const PERSONALITY_PROMPT =
  'How are you all finding threads where people are actually asking for a tool like yours? I spend an hour a day searching.';

export const PERSONALITIES: Personality[] = [
  { key: 'strategist', name: 'Strategist', image: '/brand/ronins/strategist-192.webp', stance: 'Analytical, long-term', description: 'Lays out a system before suggesting anything. For founders building authority over months.', sample: 'Treat it as a pipeline, not a search. Pick 10–15 phrases people use when they’re stuck, check them daily, and only reply where you can add something specific.' },
  { key: 'hunter', name: 'Hunter', image: '/brand/ronins/hunter-192.webp', stance: 'Opportunity-focused', description: 'Finds the threads with real intent and gets to the point fast.', sample: 'Search for the problem, not your category. “Any recommendations for…” surfaces buyers. Reply early — the first useful answers get read.' },
  { key: 'creator', name: 'Creator', image: '/brand/ronins/creator-192.webp', stance: 'Expressive, original', description: 'Turns conversations into ideas for original posts and stories.', sample: 'Every one of those threads is a post idea. Save the questions you see three times a week — that’s your content calendar, written by your audience.' },
  { key: 'warrior', name: 'Warrior', image: '/brand/ronins/warrior-192.webp', stance: 'Bold, direct', description: 'Takes a clear position and says it with confidence.', sample: 'Stop searching by hand. An hour a day is five hours a week you’re not building. Set your keywords once and spend that time on the replies.' },
  { key: 'sensei', name: 'Sensei', image: '/brand/ronins/sensei-192.webp', stance: 'Educational, patient', description: 'Explains and teaches, leaving people better informed.', sample: 'Search the words your customers use, not the words you use. Then read the whole thread before replying — the best opening is the question nobody answered.' },
  { key: 'ronin', name: 'Ronin', image: '/brand/ronins/ronin-192.webp', stance: 'Independent, adaptable', description: 'Relaxed and conversational, with an unconventional angle.', sample: 'Honestly? I stopped hunting for “my” threads. I hang out in three subreddits, answer what I know, and the right people find me.' },
];

export type Capability = { name: string; does: string; status: 'Live' | 'Preview' | 'Prototype' };

export const CAPABILITIES: Capability[] = [
  { name: 'Opportunity discovery', does: 'Finds relevant conversations from your keywords, topics and business context.', status: 'Live' },
  { name: 'Opportunity scoring', does: 'Ranks each conversation and explains why it was picked.', status: 'Live' },
  { name: 'Reply Studio', does: 'Drafts context-aware replies; switch tone, regenerate or rewrite.', status: 'Live' },
  { name: 'Brand voice', does: 'Keeps drafts aligned with your product, audience and tone.', status: 'Live' },
  { name: 'Samurai personalities', does: 'Six engagement styles that shape how drafts are written.', status: 'Live' },
  { name: 'Post generation', does: 'Original tweets, threads and Reddit posts from your brand context.', status: 'Preview' },
  { name: 'Analytics', does: 'Replies published, engagement earned and what’s working.', status: 'Preview' },
  { name: 'Scheduled posts', does: 'Pick a time and your post goes out from your connected X, Reddit or Bluesky account.', status: 'Live' },
  { name: 'Automations', does: 'Scheduled monitoring, alerts and draft preparation. Publishing still waits for you.', status: 'Preview' },
  { name: 'Arena', does: 'A 60-second daily challenge that earns credits.', status: 'Prototype' },
  { name: 'Connected accounts', does: 'Connect X, Reddit and Bluesky and post approved replies, with five seconds to undo.', status: 'Live' },
];

export type Faq = { q: string; a: string };

export const FAQS: Faq[] = [
  { q: 'What is SocialSamurai?', a: 'An AI-powered social command center. It finds conversations on Reddit, X and Bluesky that match your business, shows which ones are worth joining, and drafts replies in your voice for you to approve.' },
  { q: 'Which platforms does it support?', a: 'Discovery searches Reddit, X, Bluesky, Hacker News and Stack Exchange. Replies post through your connected X, Reddit and Bluesky accounts; for Hacker News and Stack Exchange, SocialSamurai copies your reply and opens the thread. We don’t list an integration until it works.' },
  { q: 'How does discovery work?', a: 'You add keywords and topics. SocialSamurai looks for matching conversations and scores them on relevance, intent, audience fit, engagement and recency. Live search goes through each site’s official API; the preview starts with sample conversations.' },
  { q: 'How does posting work?', a: 'Approve a reply and it posts through your connected account, with five seconds to undo. X only accepts replies from apps when the author mentioned you, so for other X posts SocialSamurai opens X with your reply already written — you press Reply. Account tokens are encrypted, renew themselves, and are revoked when you disconnect.' },
  { q: 'Can the AI publish without my approval?', a: 'No. Every reply and post stays a draft until you approve it — including anything prepared by automations.' },
  { q: 'What are Samurai personalities?', a: 'Six writing styles — Strategist, Hunter, Creator, Warrior, Sensei and Ronin. Pick one for your brand and still adjust the tone of any single reply.' },
  { q: 'What is the Arena?', a: 'An optional 60-second challenge that earns credits. An early version is playable in the preview; final rules and rewards are still being designed.' },
  { q: 'How do credits work?', a: 'Credits are planned as the measure of AI usage, such as discovering opportunities and generating drafts. Allowances will be confirmed before launch.' },
  { q: 'Who is it for?', a: 'Founders, SaaS teams, indie hackers, creators, marketers and agencies who grow by joining conversations, not just scheduling posts.' },
  { q: 'Can I change my brand voice?', a: 'Yes. Update your product, audience, keywords and voice any time; new drafts use the latest version.' },
  { q: 'Is there a free plan?', a: 'No free plan has been announced. Proposed pricing is $19 a month or $140 a year. The interactive preview is free to explore today.' },
];
