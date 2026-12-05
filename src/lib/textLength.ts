/**
 * How long a reply is, counted the way each platform counts it. Shared by the browser (the live
 * counter in Reply Studio) and the server (the check before anything is posted).
 *
 * - X: weighted characters, max 280. Most Latin-script characters count 1; CJK and most other
 *   characters count 2; an emoji counts 2 however many code points it has; every link counts 23.
 * - Bluesky: graphemes (what a reader sees as one character), max 300.
 * - Reddit: characters, max 10,000.
 */
import type { SourceType } from '../types/index.ts';

export interface LengthRule {
  max: number;
  count: (text: string) => number;
}

const graphemeSegmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Splits text into user-perceived characters. */
function graphemes(text: string): string[] {
  if (graphemeSegmenter) return Array.from(graphemeSegmenter.segment(text), (s) => s.segment);
  return Array.from(text);
}

export const graphemeLength = (text: string) => graphemes(text).length;

/** Links the way X finds them: http(s) URLs, and bare domains on common endings. */
const LINK_RE = /\bhttps?:\/\/[^\s<>"'`]+|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|io|dev|app|ai|co|xyz|me|so|gg|ly|sh|tech|tools|site|link|page)\b(?:\/[^\s<>"'`]*)?/gi;
/** Punctuation that ends a sentence rather than a link */
const TRAILING = /[.,!?;:)\]}'"]+$/;
/** Code points X counts as 1 (twitter-text v3 config); everything else counts 2. */
const light = (cp: number) => cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037);
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

export const X_LINK_LENGTH = 23;

export function xLength(text: string): number {
  let n = 0;
  const rest = text.normalize('NFC').replace(LINK_RE, (m) => {
    const tail = TRAILING.exec(m)?.[0] ?? '';
    n += X_LINK_LENGTH;
    return tail; // trailing punctuation still counts as text
  });
  for (const g of graphemes(rest)) {
    if (EMOJI.test(g)) n += 2;
    else for (const ch of g) n += light(ch.codePointAt(0)!) ? 1 : 2;
  }
  return n;
}

export const LENGTH_RULES: Record<SourceType, LengthRule> = {
  x: { max: 280, count: xLength },
  bluesky: { max: 300, count: graphemeLength },
  reddit: { max: 10_000, count: (t) => t.length },
  hn: { max: 10_000, count: (t) => t.length },
  stackexchange: { max: 30_000, count: (t) => t.length },
};

/** Length and limit for a platform, and whether the text fits. */
export function measure(platform: SourceType, text: string) {
  const rule = LENGTH_RULES[platform];
  const length = rule.count(text);
  return { length, max: rule.max, fits: length <= rule.max };
}
