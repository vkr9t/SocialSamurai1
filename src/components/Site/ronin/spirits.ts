/**
 * The six Ronin spirits, one per Samurai personality. Each is the master Ronin artwork with its
 * glow recoloured in that spirit's colour (pre-rendered by scripts/make-spirits.py — only the purple
 * glow changes, the armour stays neutral), its own fire temperament and its own camera framing.
 */

export type Framing = 'eyes' | 'bust' | 'crest' | 'heroic' | 'calm' | 'shadow';

export interface Spirit {
  /** Fire, embers and glow */
  color: string;
  /** Fire length (1 = default), speed (1 = default) and strength */
  fire: { length: number; speed: number; intensity: number };
  framing: Framing;
  /** Pre-rendered artwork: 2120 px and 1060 px */
  image: string;
  imageSmall: string;
}

const art = (key: string) => ({ image: `/brand/spirits/${key}.webp`, imageSmall: `/brand/spirits/${key}-1k.webp` });

export const SPIRITS: Record<string, Spirit> = {
  // Ice blue — measured, analytical: close on the eyes, calm thin flames
  strategist: { color: '#45A8FF', fire: { length: 0.8, speed: 0.6, intensity: 0.9 }, framing: 'eyes', ...art('strategist') },
  // Brand purple — focused: three-quarter bust, sharp flames
  hunter: { color: '#7628FF', fire: { length: 1, speed: 1.15, intensity: 1 }, framing: 'bust', ...art('hunter') },
  // Magenta — expressive: the crested helmet, lively fire and many embers
  creator: { color: '#FF3FD2', fire: { length: 1.05, speed: 1.35, intensity: 1.05 }, framing: 'crest', ...art('creator') },
  // Crimson — bold: low heroic angle, wild fire
  warrior: { color: '#FF3344', fire: { length: 1.35, speed: 1.5, intensity: 1.15 }, framing: 'heroic', ...art('warrior') },
  // Gold — patient: centred and calm, slow gentle fire
  sensei: { color: '#FFB22E', fire: { length: 0.85, speed: 0.55, intensity: 0.9 }, framing: 'calm', ...art('sensei') },
  // Moonlit silver — independent: from the side, in shadow, pale quiet fire
  ronin: { color: '#B8E4FF', fire: { length: 0.95, speed: 0.8, intensity: 0.85 }, framing: 'shadow', ...art('ronin') },
};

/**
 * Still-image framing for each spirit: CSS transform-origin and scale over the artwork,
 * matching the 3D camera framings as closely as a flat crop can.
 */
export const STILL_FRAMING: Record<Framing, { origin: string; scale: number }> = {
  eyes: { origin: '55% 24%', scale: 2.4 },
  bust: { origin: '55% 30%', scale: 1.7 },
  crest: { origin: '54% 14%', scale: 2.0 },
  heroic: { origin: '50% 60%', scale: 1.05 },
  calm: { origin: '55% 38%', scale: 1.45 },
  shadow: { origin: '62% 32%', scale: 1.6 },
};
