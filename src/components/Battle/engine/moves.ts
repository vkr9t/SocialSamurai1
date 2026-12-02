/**
 * Frame data for every attack (at 60 steps a second) and the stats of each fighter.
 * startup: wind-up frames before the blade can connect; active: frames it can connect;
 * recovery: frames before the fighter can act again. Reach is measured from the body's centre.
 */

export type MoveId =
  | 'slash1'
  | 'slash2'
  | 'slash3'
  | 'heavy'
  | 'kick'
  | 'air'
  | 'kunai'
  | 'focus'
  // enemies
  | 'jab'
  | 'lunge'
  | 'smash'
  | 'sweep'
  | 'cut'
  | 'thrust'
  | 'rising';

export interface MoveDef {
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  reach: number;
  /** Horizontal shove on hit */
  knock: number;
  hitstun: number;
  stamina: number;
  /** Sends the target to the floor */
  knockdown?: boolean;
  /** Can't be blocked or parried — dodge it (shown with a red glow while it winds up) */
  unblockable?: boolean;
  /** Stamina the defender loses blocking it (default: damage × 2.5) */
  guardDamage?: number;
  /** Forward step during the wind-up/strike */
  lunge?: number;
  /** Freeze frames on hit — the weight of the blow */
  hitstop: number;
  /** The next move this one can be cancelled into while it recovers */
  chain?: MoveId;
}

export const MOVES: Record<MoveId, MoveDef> = {
  // The Ronin
  slash1: { startup: 5, active: 4, recovery: 11, damage: 6, reach: 96, knock: 2.5, hitstun: 17, stamina: 7, hitstop: 4, chain: 'slash2', lunge: 1.2 },
  slash2: { startup: 5, active: 4, recovery: 12, damage: 7, reach: 98, knock: 3, hitstun: 18, stamina: 7, hitstop: 4, chain: 'slash3', lunge: 1.4 },
  slash3: { startup: 9, active: 5, recovery: 20, damage: 12, reach: 108, knock: 9, hitstun: 24, stamina: 10, hitstop: 8, knockdown: true, lunge: 2.4 },
  heavy: { startup: 17, active: 5, recovery: 24, damage: 17, reach: 116, knock: 7, hitstun: 28, stamina: 20, hitstop: 9, guardDamage: 45, lunge: 3.2 },
  kick: { startup: 8, active: 4, recovery: 15, damage: 7, reach: 82, knock: 7, hitstun: 20, stamina: 10, hitstop: 5, guardDamage: 38 },
  air: { startup: 4, active: 7, recovery: 8, damage: 8, reach: 96, knock: 3, hitstun: 18, stamina: 8, hitstop: 5 },
  kunai: { startup: 7, active: 1, recovery: 14, damage: 5, reach: 0, knock: 1.5, hitstun: 12, stamina: 6, hitstop: 3 },
  focus: { startup: 24, active: 6, recovery: 30, damage: 30, reach: 380, knock: 6, hitstun: 30, stamina: 0, hitstop: 14, knockdown: true, unblockable: true },
  // Spam Bot: quick and relentless, weak
  jab: { startup: 7, active: 4, recovery: 13, damage: 5, reach: 88, knock: 2, hitstun: 15, stamina: 6, hitstop: 3 },
  lunge: { startup: 15, active: 6, recovery: 20, damage: 9, reach: 92, knock: 5, hitstun: 20, stamina: 12, hitstop: 5, lunge: 6 },
  // Slop Titan: slow, armoured, hits like a truck
  smash: { startup: 24, active: 6, recovery: 28, damage: 18, reach: 124, knock: 8, hitstun: 30, stamina: 18, hitstop: 10, knockdown: true, unblockable: true },
  sweep: { startup: 15, active: 5, recovery: 22, damage: 10, reach: 118, knock: 6, hitstun: 22, stamina: 12, hitstop: 6 },
  // Bot Shogun: a real swordsman
  cut: { startup: 6, active: 4, recovery: 12, damage: 7, reach: 102, knock: 3, hitstun: 17, stamina: 7, hitstop: 4 },
  thrust: { startup: 13, active: 4, recovery: 18, damage: 11, reach: 104, knock: 5, hitstun: 20, stamina: 11, hitstop: 6, lunge: 5 },
  rising: { startup: 19, active: 6, recovery: 24, damage: 15, reach: 112, knock: 8, hitstun: 26, stamina: 15, hitstop: 9, knockdown: true, unblockable: true },
};

export type Kind = 'ronin' | 'bot' | 'titan' | 'shogun';

export interface KindDef {
  name: string;
  /** One line for the round card */
  title: string;
  hp: number;
  /** Walk speed (px per step) */
  speed: number;
  /** Visual scale of the body */
  scale: number;
  /** Light hits don't interrupt its attacks */
  armor: boolean;
  /** Glow of the eyes and weapon */
  color: string;
  moves: MoveId[];
  ai: {
    /** 0..1 — how eagerly it attacks */
    aggression: number;
    /** Frames before it reacts to an attack */
    reaction: number;
    block: number;
    parry: number;
    dodge: number;
    /** Distance it likes to fight at */
    range: number;
  };
}

export const KINDS: Record<Kind, KindDef> = {
  // The Ronin's AI is only used for the homepage preview, where two AIs duel
  ronin: { name: 'You', title: '', hp: 100, speed: 4.2, scale: 1, armor: false, color: '#b48cff', moves: ['slash1', 'slash1', 'heavy', 'kick'], ai: { aggression: 0.62, reaction: 12, block: 0.4, parry: 0.18, dodge: 0.22, range: 90 } },
  bot: {
    name: 'Spam Bot',
    title: 'Fast, weak, never stops',
    hp: 72,
    speed: 4.6,
    scale: 0.92,
    armor: false,
    color: '#ff4d5e',
    moves: ['jab', 'jab', 'lunge'],
    ai: { aggression: 0.85, reaction: 20, block: 0.12, parry: 0, dodge: 0.08, range: 80 },
  },
  titan: {
    name: 'Slop Titan',
    title: 'Slow and armoured — dodge the red slam',
    hp: 130,
    speed: 2.5,
    scale: 1.28,
    armor: true,
    color: '#ff8a3d',
    moves: ['sweep', 'smash'],
    ai: { aggression: 0.55, reaction: 24, block: 0.3, parry: 0, dodge: 0, range: 104 },
  },
  shogun: {
    name: 'Bot Shogun',
    title: 'Parries, feints, punishes',
    hp: 122,
    speed: 3.9,
    scale: 1.04,
    armor: false,
    color: '#ff3d7f',
    moves: ['cut', 'cut', 'thrust', 'rising'],
    ai: { aggression: 0.65, reaction: 11, block: 0.42, parry: 0.28, dodge: 0.22, range: 96 },
  },
};

/** The three opponents, in order. */
export const LADDER: Kind[] = ['bot', 'titan', 'shogun'];
