/**
 * Rule-based first pass of "Understand": every signal is computed from the post itself,
 * so the score and the reason can always be explained. AI judging can refine this later.
 */
import type { DiscoverRequest, Intent, Opportunity, Signals } from '../../src/types/index.ts';
import type { RawPost } from './sources.ts';
import { WEIGHTS } from '../../src/shared/scoring.ts';

const INTENT_RULES: { intent: Intent; score: number; test: RegExp; reason: string }[] = [
  {
    intent: 'Asking for a tool',
    score: 95,
    test: /\b(any|looking for|need|recommend\w*|suggest\w*|know of)\b[^.?!\n]{0,60}\b(tool|app|software|service|platform|saas|solution|product)s?\b|\bis there (a|an|any) (tool|app|service|software|platform)\b|\bwhat (tool|app|software|service)s? (do|should|would|are)\b/i,
    reason: 'Asks directly for a tool',
  },
  {
    intent: 'Comparing options',
    score: 85,
    test: /\balternatives? (to|for)\b|\bvs\.?\s|\bversus\b|\bcompared to\b|\bswitch(ing|ed)? (from|to|away)\b|\bbetter than\b|\breplace(ment)? for\b/i,
    reason: 'Is comparing options or looking to switch',
  },
  {
    intent: 'Seeking advice',
    score: 70,
    test: /\bhow (do|can|should|would) (i|we|you)\b|\bis there (a|any) (good |easy |simple |better )?way\b|\bany (tips|advice|ideas|recommendations|suggestions)\b|\bwhat('s| is) the best way\b|\bwhere (do|can|should) (i|we)\b/i,
    reason: 'Is asking for advice or recommendations',
  },
  {
    intent: 'Problem aware',
    score: 60,
    test: /\b(struggl\w*|frustrat\w*|hate|annoy\w*|tired of|pain(ful)?|waste\w* (time|hours)|can'?t (find|figure)|doesn'?t work|nightmare)\b/i,
    reason: 'Describes a problem they want solved',
  },
];

const STOP = new Set(
  'a an and are as at be by for from has have i in is it its of on or our that the their them they this to was we what which who will with you your into than then just more most about over very also can like use using based'.split(
    ' '
  )
);

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
  );

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function ageLabel(d: Date, now = Date.now()): string {
  const m = Math.max(1, Math.round((now - d.getTime()) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}


/** A sentence that asks for something, rather than just mentioning it. */
const REQUEST =
  /\?|\b(looking for|searching for|need(ing)?|anyone (know|use|tried|have)|does anyone|can anyone|(please |can you |could you )?(recommend|suggest)( me| a| an| any|$)|is there|are there|what do (you|people|y'?all) use|help me (find|choose|pick)|any (good|decent|tips|ideas))\b/i;

const sentences = (s: string) =>
  s
    .split(/(?<=[.?!])\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);

export function scorePost(p: RawPost, req: DiscoverRequest, now = Date.now()): Opportunity | null {
  // Drop quoted lines ("> ...") — on HN/Reddit they quote someone else, not the author's own words.
  const own = p.text
    .split('\n')
    .filter((l) => !l.trim().startsWith('>'))
    .join('\n');
  const text = own.replace(/\s+/g, ' ').trim();
  if (text.length < 25) return null;
  const lower = text.toLowerCase();

  // Relevance: the exact phrase must appear (search APIs can be fuzzy); more matched phrases → higher.
  const phrases = req.keywords.filter((k) => lower.includes(k.toLowerCase()));
  if (!phrases.length) return null;
  const relevance = clamp(80 + (phrases.length - 1) * 10);

  // Intent: judged on the sentences that contain a phrase AND ask for something.
  // A phrase used in a statement ("X is an alternative to Y") is only a discussion.
  const hits = sentences(own).filter((s) => phrases.some((k) => s.toLowerCase().includes(k.toLowerCase())));
  const asking = hits.filter((s) => REQUEST.test(s));
  const rule = asking.length ? INTENT_RULES.find((r) => asking.some((s) => r.test.test(s))) : undefined;
  const isQuestion = asking.some((s) => s.includes('?'));
  const intent = clamp(rule ? rule.score + (isQuestion ? 5 : 0) : asking.length ? 50 : 20);

  // Audience fit: overlap between the post and how you describe your product and audience.
  const profileWords = words(`${req.profile.product} ${req.profile.audience}`);
  const postWords = words(text);
  const overlap = [...profileWords].filter((w) => postWords.has(w));
  const fit = clamp(20 + overlap.length * 16);

  // Engagement: log-scaled, so a lively thread helps but doesn't drown out intent.
  const engagement = clamp(Math.log2(1 + p.points + 2 * p.comments) * 14);

  // Recency: half-life of about a day.
  const hours = Math.max(0, (now - p.createdAt.getTime()) / 3_600_000);
  const recency = clamp(100 * Math.pow(0.5, hours / 24));

  const signals: Signals = { relevance, intent, fit, engagement, recency };
  const score = clamp((Object.keys(WEIGHTS) as (keyof Signals)[]).reduce((s, k) => s + signals[k] * WEIGHTS[k], 0));

  const reasons = [
    rule ? rule.reason : asking.length ? 'Asks a question around your phrase' : 'Uses your phrase in passing, without asking for anything',
    `matches “${phrases[0]}”${phrases.length > 1 ? ` and ${phrases.length - 1} more of your phrases` : ''}`,
  ];
  if (overlap.length >= 2) reasons.push(`talks about ${overlap.slice(0, 3).join(', ')}`);
  else if (overlap.length === 0) reasons.push('little overlap with your product description');
  if (p.comments >= 5) reasons.push(`${p.comments} replies so far`);
  reasons.push(`posted ${ageLabel(p.createdAt, now)} ago`);
  const why = `${reasons[0]}; ${reasons.slice(1).join(', ')}.`;

  return {
    id: p.id,
    platform: p.source,
    author: p.author,
    handle: p.handle,
    community: p.community,
    age: ageLabel(p.createdAt, now),
    url: p.url,
    createdAt: p.createdAt.toISOString(),
    text: text.length > 1200 ? `${text.slice(0, 1200)}…` : text,
    topic: phrases[0],
    intent: rule?.intent ?? (asking.length ? 'Seeking advice' : 'Discussion'),
    score,
    signals,
    why,
    drafts: {},
    status: 'new',
  };
}
