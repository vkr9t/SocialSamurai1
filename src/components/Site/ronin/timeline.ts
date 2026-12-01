/**
 * The Ronin's sheathing sequence as pure functions of progress.
 *
 * `q` is sequence progress: 0 = the warrior holding his drawn katana, 1 = at rest with it sheathed.
 * Everything that moves (pose, sword, scabbard, camera, light) is computed from `q` alone, so the
 * same scroll position always produces the same frame — scrolling up plays it backwards exactly.
 * Only small ambient effects (breathing, scarf wind, particles) use wall-clock time.
 */

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** 0..1 across [a, b] */
export const span = (x: number, a: number, b: number) => clamp01((x - a) / (b - a));
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Key moments of the sequence, in q. */
export const Q = {
  /** Stage 1 → 2: the warrior starts to move */
  holdEnd: 0.1,
  /** Sword swung across the body */
  approach: 0.26,
  /** Blade tip at the scabbard mouth, aligned */
  entry: 0.4,
  /** Blade fully inside */
  seated: 0.8,
  /** Right hand leaves the handle */
  release: 0.84,
  /** Settled at rest */
  rest: 0.97,
} as const;

/** Which of the four stages q is in (for the on-page stage rail). */
export function stageOf(q: number): 0 | 1 | 2 | 3 {
  if (q < Q.holdEnd + 0.04) return 0;
  if (q < Q.entry) return 1;
  if (q < Q.release) return 2;
  return 3;
}

/** Purple energy on the blade, 1 when drawn → faint when sheathed. */
export function bladeEnergy(q: number): number {
  return lerp(1, 0.06, smooth(span(q, Q.approach, Q.seated)));
}

/* ------------------------------------------------------------------ camera */

export interface Shot {
  /** azimuth around the target, radians; 0 = in front of the Ronin */
  az: number;
  /** elevation, radians */
  el: number;
  /** distance to target */
  r: number;
  /** look-at target [x, y, z] */
  look: [number, number, number];
  /** vertical field of view, degrees */
  fov: number;
}

/** Camera keys for the hero, keyed by scroll progress. Positive az swings to the Ronin's left. */
const HERO_SHOTS: [number, Shot][] = [
  [0.0, { az: 0.0, el: 0.02, r: 3.7, look: [0, 1.14, 0], fov: 30 }],
  [0.1, { az: -0.04, el: 0.02, r: 3.4, look: [0, 1.16, 0], fov: 30 }],
  [0.3, { az: -0.62, el: 0.02, r: 3.0, look: [-0.06, 1.18, 0.08], fov: 31 }],
  [0.5, { az: 0.42, el: 0.0, r: 2.65, look: [0.02, 1.12, 0.18], fov: 32 }],
  [0.78, { az: 0.5, el: 0.02, r: 2.55, look: [0.05, 1.12, 0.14], fov: 32 }],
  [1.0, { az: 0.06, el: 0.05, r: 4.25, look: [0, 1.12, 0], fov: 30 }],
];

/**
 * Camera keys for the artwork Ronin. The painting is a plane, so the camera stays within a modest
 * arc in front of it; the depth comes from the katana and particles moving through the space.
 */
const ART_SHOTS: [number, Shot][] = [
  [0.0, { az: 0.0, el: 0.0, r: 5.0, look: [0, 1.22, 0], fov: 30 }],
  [0.1, { az: -0.04, el: 0.01, r: 4.75, look: [0, 1.2, 0], fov: 30 }],
  [0.3, { az: -0.22, el: 0.04, r: 4.2, look: [-0.12, 1.05, 0.35], fov: 31 }],
  [0.5, { az: 0.2, el: 0.02, r: 3.7, look: [0.05, 0.95, 0.5], fov: 32 }],
  [0.8, { az: 0.16, el: 0.02, r: 3.9, look: [0.2, 0.95, 0.4], fov: 31 }],
  [1.0, { az: 0.0, el: 0.0, r: 5.0, look: [0, 1.22, 0], fov: 30 }],
];

/** Closing section, artwork Ronin: straight on, slightly closer. */
export const ART_FINALE_SHOT: Shot = { az: 0.06, el: 0.0, r: 4.6, look: [0.05, 1.15, 0.1], fov: 30 };

/** Closing section: a calm three-quarter shot. */
export const FINALE_SHOT: Shot = { az: 0.22, el: 0.04, r: 3.7, look: [0, 1.15, 0], fov: 30 };

/** Catmull-Rom between keyed values; clamped at the ends, zero velocity at each key for a cinematic hold. */
function keyed(keys: [number, number][], x: number): number {
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [x0, v0] = keys[i];
    const [x1, v1] = keys[i + 1];
    if (x <= x1) return lerp(v0, v1, smoother(span(x, x0, x1)));
  }
  return keys[keys.length - 1][1];
}

export function heroShot(p: number, art = false): Shot {
  const shots = art ? ART_SHOTS : HERO_SHOTS;
  const k = (f: (s: Shot) => number) => keyed(shots.map(([x, s]) => [x, f(s)]), p);
  return {
    az: k((s) => s.az),
    el: k((s) => s.el),
    r: k((s) => s.r),
    look: [k((s) => s.look[0]), k((s) => s.look[1]), k((s) => s.look[2])],
    fov: k((s) => s.fov),
  };
}

/** Light intensities by q: the rim warms up during the sheath, the key light returns at rest. */
export function lighting(q: number) {
  const mid = Math.sin(Math.PI * span(q, Q.holdEnd, Q.rest));
  return { key: lerp(1, 0.75, mid) + 0.15 * smooth(span(q, Q.seated, 1)), rim: 1 + 0.35 * mid, swoosh: lerp(0.9, 0.55, smooth(q)) };
}
