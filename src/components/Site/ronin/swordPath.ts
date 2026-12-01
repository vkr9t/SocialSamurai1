/**
 * The katana's path for the artwork Ronin, as one smooth motion.
 *
 * The swing follows a centripetal Catmull-Rom spline (the blade in his hand → lifted across his
 * chest → its turning point above the scabbard mouth), sampled by arc length; then the blade slides
 * straight down the scabbard's axis. Timing runs through monotone cubics, so the sword never stalls
 * or jerks: it only comes to rest where a swordsman would (at the start, at the turn with the tip
 * lined up, and as the blade seats). Orientation arrives at the scabbard's alignment exactly as the
 * guard reaches the turn, then stays locked to it.
 *
 * Pure three.js math, no DOM — so it can be checked headlessly. Depends only on q.
 */
import * as THREE from 'three';
import { Q, clamp01, smoother, span } from './timeline.ts';

export interface PathFrames {
  /** Guard over the drawn blade in his hand, and the blade's orientation there */
  holdP: THREE.Vector3;
  holdQ: THREE.Quaternion;
  /** Lifted toward the viewer, swung across his chest */
  liftP: THREE.Vector3;
  liftQ: THREE.Quaternion;
  /** Scabbard mouth in the foreground (still while the blade goes in) */
  sayaP: THREE.Vector3;
  sayaQ: THREE.Quaternion;
  /** Scabbard mouth on the painted sword at his hip */
  hipP: THREE.Vector3;
  hipQ: THREE.Quaternion;
  bladeLength: number;
}

export interface SwordPose {
  swordP: THREE.Vector3;
  swordQ: THREE.Quaternion;
  sayaP: THREE.Vector3;
  sayaQ: THREE.Quaternion;
  /** 0..1 scabbard visibility, and 0..1 visibility of the whole set (it melts into the painting) */
  sayaOpacity: number;
  opacity: number;
}

/** Monotone cubic (Fritsch–Butland slopes) through [x, y] keys, with chosen end slopes. */
export function monotoneCubic(keys: [number, number][], startSlope = 0, endSlope = 0) {
  const n = keys.length;
  const h = keys.slice(0, -1).map(([x], i) => keys[i + 1][0] - x);
  const d = keys.slice(0, -1).map(([, y], i) => (keys[i + 1][1] - y) / h[i]);
  const m = keys.map((_, i) => {
    if (i === 0) return startSlope;
    if (i === n - 1) return endSlope;
    const d0 = d[i - 1];
    const d1 = d[i];
    if (d0 * d1 <= 0) return 0;
    const h0 = h[i - 1];
    const h1 = h[i];
    return (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
  });
  return (x: number) => {
    if (x <= keys[0][0]) return keys[0][1];
    if (x >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 0;
    while (x > keys[i + 1][0]) i++;
    const t = (x - keys[i][0]) / h[i];
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * keys[i][1] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * keys[i + 1][1] + (t3 - t2) * h[i] * m[i + 1];
  };
}

const Y = new THREE.Vector3(0, 1, 0);

/** The moment the guard reaches its turning point, blade aligned, just before the tip goes in. */
const TURN = 0.335;

export function createSwordPath(f: PathFrames) {
  const L = f.bladeLength;
  const axis = Y.clone().applyQuaternion(f.sayaQ);
  const entryP = f.sayaP.clone().addScaledVector(axis, -L);
  // The guard has to travel past the mouth (up the scabbard's axis) and then come back down it.
  // That reversal is where a swordsman comes to a calm stop with the tip lined up; so the path is
  // two pieces that meet there at zero speed, instead of one curve whipping through the turn.
  const preP = entryP.clone().addScaledVector(axis, -0.15 * L);
  const swing = new THREE.CatmullRomCurve3([f.holdP, f.liftP, preP], false, 'centripetal', 0.5);
  // Fine arc-length table: three.js interpolates it linearly, and a coarse one makes the speed step.
  swing.arcLengthDivisions = 4000;
  const lengths = swing.getLengths(4000);
  const aLift = lengths[2000] / lengths[4000];
  // Swing: one unhurried move from the hold to the turning point, easing out of and into rest.
  const swingAt = monotoneCubic([
    [Q.holdEnd, 0],
    [TURN, 1],
  ]);
  // Slide: from the turning point straight down the axis — the tip meets the mouth about a third
  // of the way, then the blade glides in and seats softly at Q.seated.
  const slideLen = 1.15 * L;
  const slideAt = monotoneCubic([
    [TURN, 0],
    [Q.seated, 1],
  ]);

  const a = new THREE.Quaternion();
  const b = new THREE.Quaternion();
  const out: SwordPose = {
    swordP: new THREE.Vector3(),
    swordQ: new THREE.Quaternion(),
    sayaP: new THREE.Vector3(),
    sayaQ: new THREE.Quaternion(),
    sayaOpacity: 0,
    opacity: 1,
  };

  return {
    /** Where the swing passes the lift point (fraction of its length), and the turn time; for tests. */
    keys: { aLift, turn: TURN },
    pose(qIn: number): SwordPose {
      const q = clamp01(qIn);

      // Scabbard: glides in from the right while the sword lifts, waits for the blade, then the
      // sheathed sword returns to his hip along a gentle arc.
      const appear = smoother(span(q, 0.13, 0.32));
      const back = smoother(span(q, Q.seated, Q.rest));
      out.sayaP.lerpVectors(f.sayaP, f.hipP, back);
      out.sayaP.x += (1 - appear) * 0.45;
      out.sayaP.y -= (1 - appear) * 0.08;
      out.sayaP.z += Math.sin(Math.PI * back) * 0.12;
      out.sayaQ.slerpQuaternions(f.sayaQ, f.hipQ, back);
      out.sayaOpacity = appear;

      // Sword
      if (q >= Q.seated) {
        // Seated: rides with the scabbard
        out.swordP.copy(out.sayaP);
        out.swordQ.copy(out.sayaQ);
      } else if (q < TURN) {
        const u = Math.min(1, Math.max(0, swingAt(q)));
        swing.getPointAt(u, out.swordP);
        // Quadratic Bézier on quaternions: the blade turns through the lift pose and arrives aligned
        // with the scabbard exactly as the guard stops at the turning point
        a.slerpQuaternions(f.holdQ, f.liftQ, u);
        b.slerpQuaternions(f.liftQ, f.sayaQ, u);
        out.swordQ.slerpQuaternions(a, b, u);
      } else {
        out.swordP.copy(preP).addScaledVector(axis, slideLen * slideAt(q));
        out.swordQ.copy(f.sayaQ);
      }

      // The whole set melts into the painted sword at the very end
      out.opacity = 1 - smoother(span(q, 0.92, 1));
      return out;
    },
  };
}
