/**
 * Respond: draft a reply to one conversation in all six tones, in one Claude call,
 * so switching tone in Reply Studio is instant. Nothing here publishes anything.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema';
import type { DraftRequest, ReplyTone } from '../../src/types/index.ts';
import type { Env } from '../discover/sources.ts';

export const TONES: ReplyTone[] = ['Helpful', 'Professional', 'Technical', 'Casual', 'Concise', 'Bold'];

const MODEL = 'claude-opus-5-5';

export class NotConfiguredError extends Error {}
export class DraftRefusedError extends Error {}

const SYSTEM = `You write replies to public conversations on behalf of a company's founder or marketer. They review and edit every draft before anything is posted.

The goal is to be genuinely useful to the person in the thread. A reply that only plugs a product gets ignored or removed, and it damages the brand. So:
- Answer what they actually asked, with something specific they can use, before anything else.
- Mention the product only when it really fits what they asked for. When you mention it, say plainly that it's the writer's own product ("I build X", "disclosure: I work on X"). Never pretend to be an independent user.
- If the product doesn't fit, write a helpful reply that doesn't mention it at all.
- Match the platform. X replies are short and must be 280 characters or fewer; Bluesky replies must be 300 characters or fewer. Reddit and Hacker News readers dislike marketing language, so write like a knowledgeable person in the community. On Stack Exchange, write an answer that fully answers the question on its own terms (steps, trade-offs, alternatives); a product mention is only acceptable inside a genuinely complete answer and must disclose the affiliation, as the site requires.
- No hashtags, no emoji, no exclamation-mark hype, no "Great question". No links, since the writer adds them if they want.
- Don't invent facts about the product beyond its description, and don't invent numbers or customer stories.

Write one draft per tone:
- Helpful: warm, practical, leads with the most useful advice.
- Professional: measured and polished.
- Technical: concrete specifics, how it works, the details an expert would want.
- Casual: relaxed, like talking to a peer.
- Concise: the single most useful point, one or two sentences.
- Bold: a clear, confident position; direct without being rude.

Also write a short note to the writer (one sentence) saying whether mentioning the product is a good idea in this thread and why.`;

const OUTPUT = betaJSONSchemaOutputFormat({
  type: 'object',
  properties: {
    drafts: {
      type: 'object',
      properties: Object.fromEntries(TONES.map((t) => [t, { type: 'string' }])),
      required: TONES,
      additionalProperties: false,
    },
    advice: { type: 'string' },
  },
  required: ['drafts', 'advice'],
  additionalProperties: false,
} as const);

const PLATFORM: Record<DraftRequest['opportunity']['platform'], string> = {
  x: 'X (reply, 280 characters max)',
  reddit: 'Reddit',
  hn: 'Hacker News',
  bluesky: 'Bluesky (reply, 300 characters max)',
  stackexchange: 'Stack Exchange (an answer to the question)',
};

export function parseDraftRequest(body: unknown): DraftRequest {
  const b = (body ?? {}) as Partial<DraftRequest>;
  const o = b.opportunity;
  if (!o || typeof o.text !== 'string' || !o.text.trim()) throw new Error('Missing the conversation to reply to.');
  if (!Object.hasOwn(PLATFORM, o.platform)) throw new Error('Unknown platform.');
  const s = (v: unknown, max: number) => String(v ?? '').slice(0, max);
  return {
    opportunity: {
      platform: o.platform,
      text: s(o.text, 4000),
      author: s(o.author, 100),
      community: o.community ? s(o.community, 200) : undefined,
      intent: s(o.intent, 50) as DraftRequest['opportunity']['intent'],
      topic: s(o.topic, 100),
    },
    profile: {
      brand: s(b.profile?.brand, 100),
      product: s(b.profile?.product, 600),
      audience: s(b.profile?.audience, 400),
      voice: s(b.profile?.voice, 200),
      personality: s(b.profile?.personality, 300),
    },
  };
}

let client: Anthropic | null = null;
let clientKey: string | undefined;

export async function draftReplies(req: DraftRequest, env: Env): Promise<{ drafts: Record<ReplyTone, string>; advice: string }> {
  const key = env.ANTHROPIC_API_KEY;
  if (!key) throw new NotConfiguredError('Add ANTHROPIC_API_KEY to .env.local to turn on AI drafts.');
  if (!client || clientKey !== key) {
    client = new Anthropic({ apiKey: key });
    clientKey = key;
  }

  const { opportunity: o, profile: p } = req;
  const where = `${PLATFORM[o.platform]}${o.community ? `, ${o.community}` : ''}`;
  const user = `<brand>
Name: ${p.brand}
Product: ${p.product}
Audience: ${p.audience}
Voice: ${p.voice}
Engagement style: ${p.personality}
</brand>

<conversation platform="${where}" author="${o.author}" detected_intent="${o.intent}" matched_phrase="${o.topic}">
${o.text}
</conversation>

Draft the replies.`;

  const response = await client.beta.messages
    .parse({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'medium', format: OUTPUT },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{ role: 'user', content: user }],
  })
    .catch((e: unknown) => {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
        throw new NotConfiguredError('The ANTHROPIC_API_KEY in .env.local was rejected. Check the key and restart the server.');
      }
      throw e;
    });

  if (response.stop_reason === 'refusal') throw new DraftRefusedError('Claude declined to draft a reply to this conversation.');
  const out = response.parsed_output;
  if (!out) throw new Error(`No draft returned (stop reason: ${response.stop_reason}).`);
  const drafts = Object.fromEntries(TONES.map((t) => [t, out.drafts[t].trim()])) as Record<ReplyTone, string>;
  return { drafts, advice: out.advice.trim() };
}
