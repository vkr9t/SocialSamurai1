/**
 * The six Ronin spirits, one per Samurai personality: the colour of each one's glow, used for the
 * personality cards' outline, shadow and element label. The portraits are in public/brand/ronins.
 */

export interface Spirit {
  color: string;
}

export const SPIRITS: Record<string, Spirit> = {
  strategist: { color: '#45A8FF' }, // Ice blue
  hunter: { color: '#7628FF' }, // Brand purple
  creator: { color: '#FF3FD2' }, // Magenta
  warrior: { color: '#FF3344' }, // Crimson
  sensei: { color: '#FFB22E' }, // Gold
  ronin: { color: '#B8E4FF' }, // Moonlit silver
};
