/**
 * Body animation. Each state and move is a set of key poses; a pose places the hips, the feet,
 * the sword hand and the blade angle, and inverse kinematics finds the knees and elbows — so feet
 * stay planted, both hands stay on the hilt, and every joint bends the way a body does.
 * Coordinates are local to the fighter, facing right: x forward, y up is negative, 0 = the floor.
 */
import { MOVES, type MoveId } from './moves.ts';
import type { Fighter } from './sim.ts';

export interface Pose {
  /** Hip position */
  hx: number;
  hy: number;
  /** Torso lean (radians, + forward) and head tilt */
  lean: number;
  head: number;
  footF: [number, number];
  footB: [number, number];
  /** The sword hand, and the blade's angle (0 = pointing forward, − up, + down) */
  hand: [number, number];
  blade: number;
  /** The free hand (null = both hands on the hilt) */
  off: [number, number] | null;
  /** Whole-body rotation about the hips (falls, rolls) */
  rot: number;
}

export const BODY = { thigh: 37, shin: 36, torso: 50, neck: 7, head: 11.5, upper: 26, fore: 24, shoulderW: 7 };

const P = (o: Partial<Pose>, base: Pose = STANCE): Pose => ({ ...base, ...o });

const STANCE: Pose = { hx: -2, hy: -70, lean: 0.12, head: 0.05, footF: [24, 0], footB: [-28, 0], hand: [30, -100], blade: -0.8, off: null, rot: 0 };

type Anim = 'diagonal' | 'rising' | 'overhead' | 'thrust' | 'kick' | 'air' | 'throw' | 'iai' | 'poke' | 'low';

const ANIM_OF: Record<MoveId, Anim> = {
  slash1: 'diagonal',
  slash2: 'rising',
  slash3: 'overhead',
  heavy: 'thrust',
  kick: 'kick',
  air: 'air',
  kunai: 'throw',
  focus: 'iai',
  jab: 'poke',
  lunge: 'thrust',
  smash: 'overhead',
  sweep: 'low',
  cut: 'diagonal',
  thrust: 'thrust',
  rising: 'rising',
};

/** Wind-up, strike and follow-through for each attack. */
const ATTACKS: Record<Anim, [Pose, Pose, Pose]> = {
  diagonal: [
    P({ hand: [4, -128], blade: -2.35, lean: -0.04, hy: -71 }),
    P({ hand: [46, -92], blade: 0.55, lean: 0.28, hy: -66, footF: [34, 0] }),
    P({ hand: [34, -78], blade: 1.15, lean: 0.24, hy: -67, footF: [32, 0] }),
  ],
  rising: [
    P({ hand: [20, -74], blade: 1.4, lean: 0.2, hy: -66 }),
    P({ hand: [42, -128], blade: -1.15, lean: 0.06, hy: -71, footF: [32, 0] }),
    P({ hand: [22, -136], blade: -1.95, lean: -0.02, hy: -72, footF: [30, 0] }),
  ],
  overhead: [
    P({ hand: [-6, -142], blade: -2.85, lean: -0.16, hy: -74, head: -0.1 }),
    P({ hand: [52, -84], blade: 0.38, lean: 0.4, hy: -60, footF: [46, 0], footB: [-42, 0] }),
    P({ hand: [44, -68], blade: 0.95, lean: 0.38, hy: -60, footF: [46, 0], footB: [-42, 0] }),
  ],
  thrust: [
    P({ hand: [-12, -98], blade: -0.12, lean: -0.12, hy: -68, footB: [-34, 0] }),
    P({ hand: [60, -100], blade: -0.04, lean: 0.32, hy: -60, footF: [50, 0], footB: [-46, 0] }),
    P({ hand: [54, -98], blade: 0.05, lean: 0.3, hy: -61, footF: [50, 0], footB: [-46, 0] }),
  ],
  poke: [
    P({ hand: [8, -100], blade: -0.2, lean: 0.02, hy: -68 }),
    P({ hand: [50, -102], blade: -0.08, lean: 0.26, hy: -64, footF: [36, 0] }),
    P({ hand: [44, -98], blade: 0.02, lean: 0.22, hy: -65, footF: [34, 0] }),
  ],
  low: [
    P({ hand: [-16, -86], blade: 2.6, lean: 0.1, hy: -62, footB: [-38, 0] }),
    P({ hand: [46, -70], blade: 0.25, lean: 0.36, hy: -56, footF: [48, 0], footB: [-44, 0] }),
    P({ hand: [40, -74], blade: -0.5, lean: 0.3, hy: -58, footF: [46, 0], footB: [-44, 0] }),
  ],
  kick: [
    P({ hand: [12, -108], blade: -1.05, footF: [14, -34], lean: -0.04, hy: -72 }),
    P({ hand: [4, -112], blade: -1.2, footF: [70, -66], lean: -0.3, hy: -74, footB: [-20, 0] }),
    P({ hand: [8, -110], blade: -1.1, footF: [40, -22], lean: -0.14, hy: -72 }),
  ],
  air: [
    P({ hand: [0, -132], blade: -2.4, lean: -0.06, footF: [18, -28], footB: [-18, -18], hy: -80 }),
    P({ hand: [46, -82], blade: 0.85, lean: 0.34, footF: [22, -22], footB: [-14, -12], hy: -80 }),
    P({ hand: [36, -76], blade: 1.2, lean: 0.3, footF: [20, -20], footB: [-14, -10], hy: -80 }),
  ],
  throw: [
    P({ hand: [16, -86], blade: 1.2, off: [-20, -112], lean: -0.06 }),
    P({ hand: [12, -88], blade: 1.15, off: [56, -108], lean: 0.22, footF: [32, 0] }),
    P({ hand: [14, -88], blade: 1.15, off: [40, -96], lean: 0.16 }),
  ],
  iai: [
    P({ hand: [-4, -70], blade: 2.7, lean: 0.42, hy: -56, footF: [40, 0], footB: [-46, 0], head: 0.2 }),
    P({ hand: [64, -112], blade: -0.3, lean: 0.3, hy: -58, footF: [50, 0], footB: [-50, 0] }),
    P({ hand: [58, -114], blade: -0.4, lean: 0.24, hy: -60, footF: [48, 0], footB: [-48, 0] }),
  ],
};

const BLOCK = P({ hy: -68, lean: 0.04, footF: [28, 0], footB: [-32, 0], hand: [26, -98], blade: -1.52 });
const PARRY = P({ hy: -70, lean: -0.06, hand: [30, -122], blade: -2.25, footF: [28, 0], footB: [-32, 0] });
const HURT = P({ hy: -70, lean: -0.38, head: -0.35, hand: [12, -94], blade: -0.2, footF: [18, 0], footB: [-30, 0] });
const STAGGER = P({ hy: -66, lean: -0.5, head: -0.5, hand: [-2, -86], blade: 0.9, off: [26, -118], footF: [12, 0], footB: [-36, 0] });
const LYING = P({ hx: 0, hy: -13, lean: 0, head: 0.2, rot: -1.5, footF: [62, -6], footB: [58, -14], hand: [10, -60], blade: 0.5, off: [-8, -70] });
const CROUCH = P({ hy: -48, lean: 0.5, footF: [26, 0], footB: [-26, 0], hand: [24, -64], blade: 0.4, head: 0.1 });
const VICTORY = P({ hy: -72, lean: 0.02, head: -0.08, footF: [14, 0], footB: [-14, 0], hand: [0, -68], blade: 2.75, off: [8, -70] });
const JUMP_UP = P({ hy: -82, lean: 0.06, footF: [20, -30], footB: [-14, -22], hand: [24, -112], blade: -1.0 });
const JUMP_DOWN = P({ hy: -78, lean: 0.12, footF: [22, -8], footB: [-20, -4], hand: [28, -104], blade: -0.85 });

/* ------------------------------------------------------------------ helpers */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp2 = (a: [number, number], b: [number, number], t: number): [number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
const ease = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
const easeOut = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  // A free hand blends from/to the hilt, so letting go of the sword is smooth
  const off = a.off || b.off ? lerp2(a.off ?? a.hand, b.off ?? b.hand, t) : null;
  return {
    hx: lerp(a.hx, b.hx, t),
    hy: lerp(a.hy, b.hy, t),
    lean: lerp(a.lean, b.lean, t),
    head: lerp(a.head, b.head, t),
    footF: lerp2(a.footF, b.footF, t),
    footB: lerp2(a.footB, b.footB, t),
    hand: lerp2(a.hand, b.hand, t),
    blade: lerp(a.blade, b.blade, t),
    off,
    rot: lerp(a.rot, b.rot, t),
  };
}

/** The pose a fighter should be in this frame. `time` is in seconds (for breathing and sway). */
export function targetPose(f: Fighter, time: number): Pose {
  const breathe = Math.sin(time * 2.4 + f.side * 2) * 1.3;
  switch (f.state) {
    case 'idle':
    case 'enter': {
      if (f.state === 'enter' || Math.abs(f.vx) > 0.4) return walk(f);
      return P({ hy: STANCE.hy + breathe, hand: [STANCE.hand[0], STANCE.hand[1] + breathe * 0.8], blade: STANCE.blade + Math.sin(time * 1.3) * 0.03 });
    }
    case 'walk':
      return walk(f);
    case 'block':
      return P({ hy: BLOCK.hy + breathe * 0.5 }, BLOCK);
    case 'parry':
      return lerpPose(PARRY, STANCE, ease(f.t / 14));
    case 'jump':
      return lerpPose(JUMP_UP, JUMP_DOWN, ease((f.vy + 6) / 12));
    case 'attack':
      return attackPose(f);
    case 'hitstun': {
      const base = f.staggered ? STAGGER : HURT;
      // Snap into the recoil, ease back out
      const k = f.t < 4 ? easeOut(f.t / 4) : 1 - ease((f.t - 4) / Math.max(8, f.stun + f.t - 4)) * 0.6;
      return lerpPose(STANCE, base, k);
    }
    case 'knockdown':
    case 'ko': {
      if (!f.grounded) return lerpPose(HURT, P({ rot: -1.1, hy: -58 }, HURT), ease(f.t / 14));
      return LYING;
    }
    case 'getup': {
      const k = f.t / 18;
      return k < 0.5 ? lerpPose(LYING, CROUCH, ease(k * 2)) : lerpPose(CROUCH, STANCE, ease(k * 2 - 1));
    }
    case 'dodge': {
      const k = f.t / 22;
      if (f.dodgeDir === f.facing) {
        // Forward roll: tuck and spin
        const tuck = P({ hy: -40, lean: 0.6, footF: [16, -10], footB: [-10, -6], hand: [18, -60], blade: 1.0 });
        const p = lerpPose(STANCE, tuck, Math.sin(Math.min(1, k) * Math.PI));
        p.rot = Math.min(1, k * 1.15) * Math.PI * 2;
        return p;
      }
      // Backstep: low and leaning away
      const back = P({ hy: -60, lean: -0.22, footF: [34, 0], footB: [-20, -10], hand: [20, -96], blade: -1.2 });
      return lerpPose(back, STANCE, ease((k - 0.4) / 0.6));
    }
    case 'victory':
      return lerpPose(STANCE, VICTORY, ease(f.t / 40));
  }
}

function walk(f: Fighter): Pose {
  const ph = f.walkPhase;
  const s = Math.sin(ph);
  const c = Math.cos(ph);
  return P({
    hy: STANCE.hy - Math.abs(c) * 2.4,
    lean: STANCE.lean + 0.04,
    footF: [22 + s * 15, -Math.max(0, c) * 9],
    footB: [-26 - s * 15, -Math.max(0, -c) * 9],
    hand: [30 + s * 2, -100 + Math.abs(c) * 1.5],
  });
}

function attackPose(f: Fighter): Pose {
  const id = f.move!;
  const def = MOVES[id];
  const [wind, strike, follow] = ATTACKS[ANIM_OF[id]];
  const t = f.t;
  if (t < def.startup) return lerpPose(STANCE, wind, easeOut(t / Math.max(1, def.startup * 0.75)));
  const after = t - def.startup;
  // The strike itself is fast: a couple of frames from wind-up to contact
  if (after < def.active) return lerpPose(wind, strike, easeOut((after + 1) / Math.min(3, def.active)));
  const r = (after - def.active) / def.recovery;
  if (r < 0.45) return lerpPose(strike, follow, ease(r / 0.45));
  return lerpPose(follow, STANCE, ease((r - 0.45) / 0.55));
}

/* -------------------------------------------------------------- the skeleton */

export interface Skeleton {
  hip: [number, number];
  neck: [number, number];
  head: [number, number];
  shoulderF: [number, number];
  shoulderB: [number, number];
  kneeF: [number, number];
  kneeB: [number, number];
  footF: [number, number];
  footB: [number, number];
  elbowF: [number, number];
  elbowB: [number, number];
  handF: [number, number];
  handB: [number, number];
  /** Hilt end and blade tip */
  hilt: [number, number];
  tip: [number, number];
  blade: number;
  lean: number;
  headTilt: number;
}

/** Two-bone IK: the middle joint for a limb from `a` reaching `t`. `bend` picks which way it folds. */
function ik(a: [number, number], t: [number, number], l1: number, l2: number, bend: 1 | -1): [number, number] {
  const dx = t[0] - a[0];
  const dy = t[1] - a[1];
  const d = Math.min(Math.hypot(dx, dy), l1 + l2 - 0.01);
  const base = Math.atan2(dy, dx);
  const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * Math.max(d, 0.01));
  const ang = base + bend * Math.acos(Math.max(-1, Math.min(1, cos)));
  return [a[0] + Math.cos(ang) * l1, a[1] + Math.sin(ang) * l1];
}

/** Clamps a target to what a limb can reach, so a hand or foot never detaches. */
function reach(a: [number, number], t: [number, number], len: number): [number, number] {
  const dx = t[0] - a[0];
  const dy = t[1] - a[1];
  const d = Math.hypot(dx, dy);
  if (d <= len) return t;
  return [a[0] + (dx / d) * len, a[1] + (dy / d) * len];
}

/** Places every joint for a pose. `blade` is the blade length for this fighter. */
export function skeleton(p: Pose, bladeLen: number, hiltLen = 15): Skeleton {
  const B = BODY;
  const hip: [number, number] = [p.hx, p.hy];
  const neck: [number, number] = [hip[0] + Math.sin(p.lean) * B.torso, hip[1] - Math.cos(p.lean) * B.torso];
  const head: [number, number] = [neck[0] + Math.sin(p.lean + p.head) * (B.neck + B.head), neck[1] - Math.cos(p.lean + p.head) * (B.neck + B.head)];
  const sh = (side: number): [number, number] => [neck[0] + side * B.shoulderW * Math.cos(p.lean) * 0.5, neck[1] + 6];
  const shoulderF = sh(1);
  const shoulderB = sh(-1);

  const legLen = B.thigh + B.shin;
  const footF = reach(hip, p.footF, legLen - 0.5);
  const footB = reach(hip, p.footB, legLen - 0.5);
  const kneeF = ik(hip, footF, B.thigh, B.shin, -1);
  const kneeB = ik(hip, footB, B.thigh, B.shin, -1);

  const armLen = B.upper + B.fore;
  const handF = reach(shoulderF, p.hand, armLen - 0.5);
  const elbowF = ik(shoulderF, handF, B.upper, B.fore, 1);
  // Two-handed: the rear hand sits just below the front hand on the hilt
  const grip: [number, number] = [handF[0] - Math.cos(p.blade) * 10, handF[1] - Math.sin(p.blade) * 10];
  const handB = reach(shoulderB, p.off ?? grip, armLen - 0.5);
  const elbowB = ik(shoulderB, handB, B.upper, B.fore, 1);

  const hilt: [number, number] = [handF[0] - Math.cos(p.blade) * hiltLen, handF[1] - Math.sin(p.blade) * hiltLen];
  const tip: [number, number] = [handF[0] + Math.cos(p.blade) * bladeLen, handF[1] + Math.sin(p.blade) * bladeLen];
  return { hip, neck, head, shoulderF, shoulderB, kneeF, kneeB, footF, footB, elbowF, elbowB, handF, handB, hilt, tip, blade: p.blade, lean: p.lean, headTilt: p.head };
}
