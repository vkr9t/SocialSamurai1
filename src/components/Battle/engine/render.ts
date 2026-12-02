/**
 * Draws the Arena on a 2D canvas.
 *
 * - The stage: a moonlit temple courtyard in layers that move at different speeds (parallax) and
 *   lean in with the camera's zoom; a wet stone floor that reflects the fighters.
 * - The fighters: dark silhouettes lit from behind by the moon (a rim of light on their edges),
 *   limbs that taper like real ones, armour plates, cloth that swings with physics, blade trails.
 * - The camera follows the fight, zooms with the distance between the fighters, and leans in on
 *   knockouts. Hits throw sparks and shake it.
 * All scenery is drawn as vector shapes every frame, so it stays sharp at any screen density.
 */
import { MOVES, type Kind } from './moves.ts';
import { BODY, lerpPose, skeleton, targetPose, type Pose, type Skeleton } from './pose.ts';
import { FLOOR, STAGE_W, scaleOf, type Fighter, type GameEvent, type Match } from './sim.ts';

export const VIEW_W = 960;
export const VIEW_H = 540;
/** Where the floor meets the courtyard wall, on screen */
const HORIZON = Math.round(VIEW_H * 0.8);
const MOON: [number, number] = [232, 116];

type V2 = [number, number];
type Ctx = CanvasRenderingContext2D;

interface Look {
  body: string;
  rim: string;
  eye: string;
  chest: number;
  waist: number;
  limb: number;
  helmet: 'kabuto' | 'visor' | 'titan' | 'horned';
  weapon: 'katana' | 'blade' | 'hammer' | 'nodachi';
  bladeLen: number;
  oneHanded?: boolean;
  cloth: { color: string; kind: 'scarf' | 'cape'; segs: number; seg: number; w0: number; w1: number } | null;
  /** r,g,b of the blade trail */
  trail: string;
}

export const LOOKS: Record<Kind, Look> = {
  ronin: {
    body: '#0d0c14',
    rim: '#d9d0ff',
    eye: '#b48cff',
    chest: 30,
    waist: 21,
    limb: 1,
    helmet: 'kabuto',
    weapon: 'katana',
    bladeLen: 80,
    cloth: { color: '#3b1676', kind: 'scarf', segs: 12, seg: 7, w0: 9, w1: 3.5 },
    trail: '222,210,255',
  },
  bot: { body: '#111116', rim: '#c9d2e6', eye: '#ff4d5e', chest: 26, waist: 18, limb: 0.9, helmet: 'visor', weapon: 'blade', bladeLen: 54, oneHanded: true, cloth: null, trail: '255,130,140' },
  titan: { body: '#100e0e', rim: '#e8cdb8', eye: '#ff8a3d', chest: 46, waist: 34, limb: 1.4, helmet: 'titan', weapon: 'hammer', bladeLen: 84, cloth: null, trail: '255,175,120' },
  shogun: {
    body: '#0e0a0d',
    rim: '#f2cbd8',
    eye: '#ff3d7f',
    chest: 33,
    waist: 23,
    limb: 1.05,
    helmet: 'horned',
    weapon: 'nodachi',
    bladeLen: 100,
    cloth: { color: '#4a0a19', kind: 'cape', segs: 8, seg: 9, w0: 18, w1: 30 },
    trail: '255,160,190',
  },
};

/* ------------------------------------------------------------------ helpers */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** A soft round glow in one colour, drawn additively for lights, eyes and sparks. */
const glows = new Map<string, HTMLCanvasElement>();
function glow(hex: string) {
  let c = glows.get(hex);
  if (!c) {
    const [cv, g] = makeCanvas(64, 64);
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, rgba(hex, 1));
    grad.addColorStop(0.22, rgba(hex, 0.55));
    grad.addColorStop(0.55, rgba(hex, 0.14));
    grad.addColorStop(1, rgba(hex, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glows.set(hex, cv);
    c = cv;
  }
  return c;
}

/** A limb: a tapered capsule from a (width w1) to b (width w2). */
function capsule(ctx: Ctx, a: V2, b: V2, w1: number, w2: number) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 0.001;
  const nx = -dy / len;
  const ny = dx / len;
  const an = Math.atan2(ny, nx);
  ctx.moveTo(a[0] + (nx * w1) / 2, a[1] + (ny * w1) / 2);
  ctx.lineTo(b[0] + (nx * w2) / 2, b[1] + (ny * w2) / 2);
  ctx.arc(b[0], b[1], w2 / 2, an, an + Math.PI, true);
  ctx.lineTo(a[0] - (nx * w1) / 2, a[1] - (ny * w1) / 2);
  ctx.arc(a[0], a[1], w1 / 2, an + Math.PI, an, true);
  ctx.closePath();
}

function fillShape(ctx: Ctx, draw: () => void) {
  ctx.beginPath();
  draw();
  ctx.fill();
}

/** The fighter's local frame: feet at the origin, facing right, rotated about the hips for falls and rolls. */
function enterFrame(ctx: Ctx, x: number, y: number, facing: number, s: number, pose: Pose) {
  ctx.translate(x, y);
  ctx.scale(facing * s, s);
  if (pose.rot) {
    ctx.translate(pose.hx, pose.hy);
    ctx.rotate(pose.rot);
    ctx.translate(-pose.hx, -pose.hy);
  }
}

/** A point in the fighter's local frame, in world coordinates. */
function toWorld(x: number, y: number, facing: number, s: number, pose: Pose, p: V2): V2 {
  let px = p[0];
  let py = p[1];
  if (pose.rot) {
    const c = Math.cos(pose.rot);
    const sn = Math.sin(pose.rot);
    const dx = px - pose.hx;
    const dy = py - pose.hy;
    px = pose.hx + dx * c - dy * sn;
    py = pose.hy + dx * sn + dy * c;
  }
  return [x + facing * s * px, y + s * py];
}

/* ----------------------------------------------------------- the figure */

type Mode = 'rim' | 'body' | 'reflect' | 'ghost';

function sode(ctx: Ctx, shoulder: V2, elbow: V2, w: number, len: number) {
  // A shoulder plate hanging along the upper arm
  const dx = elbow[0] - shoulder[0];
  const dy = elbow[1] - shoulder[1];
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const nx = -uy;
  const ny = ux;
  const a: V2 = [shoulder[0] - ux * 3, shoulder[1] - uy * 3];
  const b: V2 = [shoulder[0] + ux * len, shoulder[1] + uy * len];
  ctx.moveTo(a[0] + (nx * w) / 2, a[1] + (ny * w) / 2);
  ctx.lineTo(b[0] + nx * w * 0.62, b[1] + ny * w * 0.62);
  ctx.lineTo(b[0] - nx * w * 0.62, b[1] - ny * w * 0.62);
  ctx.lineTo(a[0] - (nx * w) / 2, a[1] - (ny * w) / 2);
  ctx.closePath();
}

function torso(ctx: Ctx, sk: Skeleton, look: Look, detail: boolean, emblem: string | null) {
  const T = BODY.torso;
  const c = look.chest / 2;
  const w = look.waist / 2;
  ctx.save();
  ctx.translate(sk.hip[0], sk.hip[1]);
  ctx.rotate(sk.lean);
  fillShape(ctx, () => {
    ctx.moveTo(-w, 3);
    ctx.bezierCurveTo(-w - 2, -T * 0.35, -c, -T * 0.55, -c, -T * 0.8);
    ctx.quadraticCurveTo(-c * 0.95, -T - 3, -c * 0.35, -T - 2);
    ctx.lineTo(c * 0.35, -T - 2);
    ctx.quadraticCurveTo(c * 0.95, -T - 3, c, -T * 0.8);
    ctx.bezierCurveTo(c, -T * 0.55, w + 2, -T * 0.35, w, 3);
    ctx.closePath();
  });
  // The armoured skirt (kusazuri)
  fillShape(ctx, () => {
    ctx.moveTo(-w * 1.08, -5);
    ctx.lineTo(w * 1.08, -5);
    ctx.lineTo(w * 1.38, 22);
    ctx.lineTo(-w * 1.38, 22);
    ctx.closePath();
  });
  if (look.helmet === 'titan') {
    // Heavy pauldrons
    fillShape(ctx, () => {
      ctx.arc(-c * 0.75, -T * 0.92, 13, 0, Math.PI * 2);
    });
    fillShape(ctx, () => {
      ctx.arc(c * 0.75, -T * 0.92, 13, 0, Math.PI * 2);
    });
  }
  if (detail) {
    // Lacquered plates catching a little light
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const k of [0.3, 0.44, 0.58]) {
      ctx.moveTo(-c * 0.85, -T * k);
      ctx.quadraticCurveTo(0, -T * k + 3, c * 0.85, -T * k);
    }
    for (const k of [-0.42, 0, 0.42]) {
      ctx.moveTo(w * k * 1.08, -3);
      ctx.lineTo(w * k * 1.38, 21);
    }
    ctx.stroke();
    if (emblem) {
      // The SocialSamurai emblem, glowing on the chest plate
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(glow(emblem), -9, -T * 0.72 - 9, 18, 18);
      ctx.strokeStyle = emblem;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(3.5, -T * 0.8);
      ctx.quadraticCurveTo(-3.5, -T * 0.8, -1, -T * 0.72);
      ctx.quadraticCurveTo(3.5, -T * 0.66, -3.5, -T * 0.62);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}

function head(ctx: Ctx, sk: Skeleton, look: Look, mode: Mode, now: number) {
  const r = BODY.head;
  ctx.save();
  ctx.translate(sk.head[0], sk.head[1]);
  ctx.rotate(sk.lean + sk.headTilt);
  const body = ctx.fillStyle;
  let eye: V2 = [r * 0.5, -1.5];
  switch (look.helmet) {
    case 'kabuto':
    case 'horned': {
      fillShape(ctx, () => {
        ctx.arc(0, 0, r, 0, Math.PI * 2);
      });
      // Helmet bowl, brim and flared neck guard
      fillShape(ctx, () => {
        ctx.moveTo(-r - 2.5, -1);
        ctx.quadraticCurveTo(-r, -r * 1.75, 2, -r * 1.55);
        ctx.quadraticCurveTo(r + 3, -r * 1.45, r + 2.5, -3);
        ctx.lineTo(r + 8, -2);
        ctx.lineTo(r + 1, 0.5);
        ctx.closePath();
      });
      fillShape(ctx, () => {
        ctx.moveTo(-r + 3, -4);
        ctx.lineTo(-r - 11, 10);
        ctx.lineTo(-r - 6, 14);
        ctx.lineTo(-2, 9);
        ctx.closePath();
      });
      // The crest: a crescent (the Ronin) or tall horns (the Shogun), in old gold
      const horned = look.helmet === 'horned';
      const tall = horned ? 1.45 : 0.72;
      const metal = mode === 'body' || mode === 'reflect';
      ctx.strokeStyle = metal ? (horned ? '#7d4f34' : '#8a7448') : String(body);
      ctx.lineWidth = (horned ? 2.6 : 1.7) + (metal ? 0 : 0.4);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(r * 0.55, -r * 1.25);
      ctx.quadraticCurveTo(-r * 0.4, -r * 1.7 * tall, -r * 0.3, -r * 2.75 * tall);
      ctx.moveTo(r * 0.55, -r * 1.25);
      ctx.quadraticCurveTo(r * 1.55, -r * 1.5 * tall, r * 1.6, -r * 2.55 * tall);
      ctx.stroke();
      eye = [r * 0.55, -0.5];
      break;
    }
    case 'visor': {
      fillShape(ctx, () => {
        ctx.roundRect(-r, -r * 1.05, r * 2.1, r * 1.95, 4);
      });
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = String(body);
      ctx.beginPath();
      ctx.moveTo(-3, -r);
      ctx.lineTo(-7, -r - 13);
      ctx.stroke();
      if (mode === 'body') {
        // A blinking antenna light
        const on = Math.sin(now * 6) > 0;
        ctx.fillStyle = on ? look.eye : '#3a1016';
        ctx.beginPath();
        ctx.arc(-7, -r - 14, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = body;
      }
      eye = [r * 0.6, -1];
      break;
    }
    case 'titan': {
      fillShape(ctx, () => {
        ctx.roundRect(-r - 3, -r - 5, r * 2 + 8, r * 2 + 6, 7);
      });
      if (mode === 'body') {
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = -2; i <= 2; i++) {
          ctx.moveTo(r * 0.2, i * 3);
          ctx.lineTo(r + 4, i * 3);
        }
        ctx.stroke();
      }
      eye = [r * 0.65, -4];
      break;
    }
  }
  if (mode === 'body') {
    // Glowing eyes
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(glow(look.eye), eye[0] - 13, eye[1] - 13, 26, 26);
    ctx.fillStyle = '#fff';
    ctx.globalAlpha = 0.9;
    ctx.fillRect(eye[0] - 3, eye[1] - 0.8, 7, 1.6);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}

function weapon(ctx: Ctx, sk: Skeleton, look: Look, opts: { aura: string | null; heat: number; mode: Mode }) {
  const h = sk.handF;
  const a = sk.blade;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const len = look.bladeLen;
  ctx.lineCap = 'round';
  if (look.weapon === 'hammer') {
    // A long haft and a heavy iron head
    ctx.strokeStyle = '#2b1f17';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(sk.hilt[0] - cos * 6, sk.hilt[1] - sin * 6);
    ctx.lineTo(sk.tip[0], sk.tip[1]);
    ctx.stroke();
    ctx.save();
    ctx.translate(sk.tip[0], sk.tip[1]);
    ctx.rotate(a);
    ctx.fillStyle = '#1b191f';
    ctx.beginPath();
    ctx.roundRect(-8, -16, 24, 32, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,230,210,0.18)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (opts.heat > 0 && opts.mode === 'body') {
      // Cracks glowing while it winds up the slam
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(glow('#ff6a2b'), -26, -30, 60, 60);
      ctx.globalAlpha = opts.heat;
      ctx.strokeStyle = '#ffb36b';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-4, -12);
      ctx.lineTo(2, -2);
      ctx.lineTo(-2, 5);
      ctx.lineTo(6, 12);
      ctx.moveTo(10, -14);
      ctx.lineTo(6, -4);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
    return;
  }
  // Hilt, wrapped
  ctx.strokeStyle = '#1a1520';
  ctx.lineWidth = 4.4;
  ctx.beginPath();
  ctx.moveTo(sk.hilt[0], sk.hilt[1]);
  ctx.lineTo(h[0], h[1]);
  ctx.stroke();
  // The blade, with a slight curve toward its spine (sori)
  const nx = -sin;
  const ny = cos;
  const curve = look.weapon === 'blade' ? 0 : len * 0.045;
  const mid: V2 = [h[0] + cos * len * 0.55 - nx * curve, h[1] + sin * len * 0.55 - ny * curve];
  if (opts.aura && opts.mode === 'body') {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = opts.aura;
    ctx.lineWidth = 9;
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    ctx.moveTo(h[0], h[1]);
    ctx.quadraticCurveTo(mid[0], mid[1], sk.tip[0], sk.tip[1]);
    ctx.stroke();
    ctx.restore();
  }
  ctx.strokeStyle = opts.mode === 'body' ? '#aeb2c4' : '#7c8094';
  ctx.lineWidth = look.weapon === 'nodachi' ? 3.8 : 3.3;
  ctx.beginPath();
  ctx.moveTo(h[0], h[1]);
  ctx.quadraticCurveTo(mid[0], mid[1], sk.tip[0], sk.tip[1]);
  ctx.stroke();
  if (opts.mode === 'body') {
    // The edge catches the moonlight
    ctx.strokeStyle = look.weapon === 'blade' ? 'rgba(255,120,130,0.95)' : 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(h[0] + nx * 1.2, h[1] + ny * 1.2);
    ctx.quadraticCurveTo(mid[0] + nx * 1.2, mid[1] + ny * 1.2, sk.tip[0], sk.tip[1]);
    ctx.stroke();
  }
  // Guard (tsuba)
  ctx.save();
  ctx.translate(h[0] + cos * 1.5, h[1] + sin * 1.5);
  ctx.rotate(a);
  ctx.fillStyle = '#4d3f27';
  ctx.beginPath();
  ctx.ellipse(0, 0, 1.8, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Draws one fighter in its local frame (the caller has entered it). */
function figure(ctx: Ctx, sk: Skeleton, look: Look, color: string, mode: Mode, opts: { aura: string | null; heat: number; emblem: string | null; now: number }) {
  const L = look.limb;
  const solid = mode === 'rim' || mode === 'ghost';
  ctx.fillStyle = color;
  // Back arm and leg
  fillShape(ctx, () => {
    capsule(ctx, sk.shoulderB, sk.elbowB, 11.5 * L, 9.5 * L);
    capsule(ctx, sk.elbowB, sk.handB, 9.5 * L, 7 * L);
  });
  fillShape(ctx, () => {
    capsule(ctx, sk.hip, sk.kneeB, 17.5 * L, 13 * L);
    capsule(ctx, sk.kneeB, sk.footB, 13 * L, 8 * L);
    capsule(ctx, sk.footB, [sk.footB[0] + 9 * L, sk.footB[1] + 0.5], 7 * L, 6 * L);
  });
  if (look.helmet === 'kabuto' || look.helmet === 'horned') fillShape(ctx, () => sode(ctx, sk.shoulderB, sk.elbowB, 15, 17));
  torso(ctx, sk, look, mode === 'body', mode === 'body' ? opts.emblem : null);
  ctx.fillStyle = color;
  fillShape(ctx, () => {
    capsule(ctx, sk.hip, sk.kneeF, 17.5 * L, 13 * L);
    capsule(ctx, sk.kneeF, sk.footF, 13 * L, 8 * L);
    capsule(ctx, sk.footF, [sk.footF[0] + 9 * L, sk.footF[1] + 0.5], 7 * L, 6 * L);
  });
  fillShape(ctx, () => capsule(ctx, sk.neck, sk.head, 7.5 * L, 7 * L));
  head(ctx, sk, look, mode, opts.now);
  ctx.fillStyle = color;
  if (!solid) weapon(ctx, sk, look, { aura: opts.aura, heat: opts.heat, mode });
  ctx.fillStyle = color;
  fillShape(ctx, () => {
    capsule(ctx, sk.shoulderF, sk.elbowF, 11.5 * L, 9.5 * L);
    capsule(ctx, sk.elbowF, sk.handF, 9.5 * L, 7 * L);
    ctx.moveTo(sk.handF[0] + 4.4 * L, sk.handF[1]);
    ctx.arc(sk.handF[0], sk.handF[1], 4.4 * L, 0, Math.PI * 2);
    ctx.moveTo(sk.handB[0] + 4.2 * L, sk.handB[1]);
    ctx.arc(sk.handB[0], sk.handB[1], 4.2 * L, 0, Math.PI * 2);
  });
  if (look.helmet === 'kabuto' || look.helmet === 'horned') fillShape(ctx, () => sode(ctx, sk.shoulderF, sk.elbowF, 15, 17));
}

/** The pose actually drawn: a one-handed fighter keeps its free hand up as a guard. */
function shown(pose: Pose, look: Look): Pose {
  if (look.oneHanded && !pose.off) return { ...pose, off: [pose.hx + 16, pose.hy - 36] };
  return pose;
}

/** A still portrait of a fighter, for menus. */
export function drawPortrait(canvas: HTMLCanvasElement, kind: Kind, dpr = 1) {
  const look = LOOKS[kind];
  const w = canvas.clientWidth || 160;
  const h = canvas.clientHeight || 200;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dummy = { state: 'idle', vx: 0, side: 1, t: 0, walkPhase: 0 } as unknown as Fighter;
  const pose = shown(targetPose(dummy, 0), look);
  const sk = skeleton(pose, look.bladeLen);
  const s = (h * 0.78) / 170 / (kind === 'titan' ? 1.15 : 1);
  const draw = (mode: Mode, color: string, ox: number, oy: number) => {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(w * 0.46 + ox, h * 0.93 + oy);
    ctx.scale(s, s);
    figure(ctx, sk, look, color, mode, { aura: null, heat: 0, emblem: kind === 'ronin' ? look.eye : null, now: 0 });
    ctx.restore();
  };
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  draw('rim', look.rim, -1.6, -1.4);
  draw('rim', rgba(look.eye, 0.35), 1.4, 0);
  draw('body', look.body, 0, 0);
}

/* ------------------------------------------------------------ the renderer */

interface Cloth {
  x: number;
  y: number;
  px: number;
  py: number;
}

/** One sample of a swinging blade: the hand (pivot), the blade's world angle, and the age of the sample. */
interface TrailSample {
  pivot: V2;
  angle: number;
  r1: number;
  r2: number;
  life: number;
}

interface Vis {
  pose: Pose;
  sk: Skeleton;
  trail: TrailSample[];
  cloth: Cloth[] | null;
  ghosts: { x: number; y: number; facing: number; s: number; pose: Pose; life: number; color: string }[];
  ghostFor: number;
  ghostT: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  kind: 'spark' | 'shard' | 'dust' | 'ember';
  spin: number;
}

interface Ring {
  x: number;
  y: number;
  r: number;
  grow: number;
  life: number;
  max: number;
  color: string;
  width: number;
}

interface Label {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  max: number;
  size: number;
}

interface Streak {
  from: number;
  to: number;
  y: number;
  life: number;
  max: number;
}

interface Petal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  tint: string;
}

export interface Renderer {
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  event(e: GameEvent, m: Match): void;
  draw(m: Match, dt: number): void;
}

/* Scenery geometry, made once (positions are relative to the stage centre and the horizon) */
const STARS = Array.from({ length: 140 }, (_, i) => {
  const r = Math.sin(i * 127.1) * 43758.5453;
  const r2 = Math.sin(i * 311.7) * 12345.6789;
  return { x: (r - Math.floor(r)) * (VIEW_W + 200) - 100, y: (r2 - Math.floor(r2)) * 300, a: 0.2 + ((i * 37) % 10) / 14, tw: i * 0.7 };
});
function ridge(seed: number, base: number, amp: number) {
  const pts: V2[] = [];
  for (let x = -1100; x <= 1100; x += 22) {
    const y = base - amp * (0.55 * Math.sin(x * 0.0042 + seed) + 0.3 * Math.sin(x * 0.011 + seed * 2.1) + 0.15 * Math.sin(x * 0.027 + seed * 3.7) + 0.9);
    pts.push([x, y]);
  }
  return pts;
}
const FAR_RIDGE = ridge(1.3, -40, 70);
const MID_RIDGE = ridge(4.1, -14, 46);

export function createRenderer(canvas: HTMLCanvasElement, opts: { reducedMotion?: boolean } = {}): Renderer {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const calm = !!opts.reducedMotion;
  let scale = 1;
  let now = 0;
  const cam = { x: STAGE_W / 2, zoom: 1.04, shake: 0, punch: 0, sx: 0, sy: 0 };
  let flash = 0;
  let flashRgb = '255,255,255';
  let letterbox = 40;
  const vis = new WeakMap<Fighter, Vis>();
  const particles: Particle[] = [];
  const rings: Ring[] = [];
  const labels: Label[] = [];
  const streaks: Streak[] = [];
  const departed: { x: number; y: number; facing: number; s: number; pose: Pose; look: Look; life: number }[] = [];
  let lastEnemy: Fighter | null = null;

  const petals: Petal[] = Array.from({ length: 38 }, () => newPetal(true));
  function newPetal(anywhere: boolean): Petal {
    const half = VIEW_W / 2 / cam.zoom + 120;
    return {
      x: cam.x + rand(-half, half),
      y: anywhere ? FLOOR - rand(20, 460) : FLOOR - rand(440, 520),
      vx: rand(-34, -10),
      vy: rand(16, 34),
      rot: rand(0, Math.PI * 2),
      vr: rand(-3, 3),
      size: rand(2, 3.6),
      tint: Math.random() < 0.6 ? '255,196,226' : '206,188,255',
    };
  }

  // Fog: soft blobs pre-rendered once into a strip that scrolls
  const [fog, fg] = makeCanvas(1200, 150);
  for (let i = 0; i < 70; i++) {
    const x = rand(0, 1200);
    const y = rand(40, 110);
    const r = rand(40, 110);
    const g = fg.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(200,190,235,0.07)');
    g.addColorStop(1, 'rgba(200,190,235,0)');
    fg.fillStyle = g;
    fg.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Film grain
  const [grain, gg] = makeCanvas(128, 128);
  const img = gg.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  gg.putImageData(img, 0, 0);
  const grainPattern = ctx.createPattern(grain, 'repeat');

  function visOf(f: Fighter): Vis {
    let v = vis.get(f);
    if (!v) {
      const look = LOOKS[f.kind];
      const pose = shown(targetPose(f, now), look);
      const sk = skeleton(pose, look.bladeLen);
      v = { pose, sk, trail: [], cloth: null, ghosts: [], ghostFor: 0, ghostT: 0 };
      if (look.cloth) {
        const s = scaleOf(f);
        const anchor = toWorld(f.x, f.y, f.facing, s, pose, [sk.neck[0] - 6, sk.neck[1] + 4]);
        v.cloth = Array.from({ length: look.cloth.segs }, (_, i) => ({ x: anchor[0] - f.facing * i * 2, y: anchor[1] + i * look.cloth!.seg, px: anchor[0] - f.facing * i * 2, py: anchor[1] + i * look.cloth!.seg }));
      }
      vis.set(f, v);
    }
    return v;
  }

  /* -------------------------------------------------------- effects */

  function sparks(x: number, y: number, dir: number, n: number, color: string, speed: number) {
    for (let i = 0; i < n; i++) {
      const a = (dir > 0 ? 0 : Math.PI) + rand(-0.9, 0.9) + (Math.random() < 0.25 ? Math.PI : 0) * 0.4;
      const v = speed * rand(0.35, 1);
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - rand(40, 160), life: rand(0.18, 0.42), max: 0.42, size: rand(1, 2.2), color, kind: 'spark', spin: 0 });
    }
  }
  function shards(x: number, y: number, dir: number, n: number, color: string) {
    for (let i = 0; i < n; i++) {
      const a = (dir > 0 ? 0 : Math.PI) + rand(-1.1, 1.1);
      const v = rand(120, 360);
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - rand(80, 220), life: rand(0.4, 0.8), max: 0.8, size: rand(2, 4.5), color: Math.random() < 0.5 ? color : '#9ef0ff', kind: 'shard', spin: rand(-12, 12) });
    }
  }
  function dust(x: number, n: number) {
    for (let i = 0; i < n; i++) {
      particles.push({ x: x + rand(-14, 14), y: FLOOR - rand(0, 6), vx: rand(-60, 60), vy: rand(-30, -8), life: rand(0.35, 0.7), max: 0.7, size: rand(5, 10), color: '#8f86a6', kind: 'dust', spin: 0 });
    }
  }
  function ring(x: number, y: number, color: string, grow: number, width = 2) {
    rings.push({ x, y, r: 6, grow, life: 0.32, max: 0.32, color, width });
  }
  function label(x: number, y: number, text: string, color: string, size: number, life = 0.9) {
    labels.push({ x, y, text, color, life, max: life, size });
  }
  function shake(n: number) {
    cam.shake = Math.max(cam.shake, calm ? n * 0.2 : n);
  }
  function doFlash(a: number, rgb = '255,255,255') {
    flash = Math.max(flash, calm ? Math.min(a, 0.12) : a);
    flashRgb = rgb;
  }

  /* ------------------------------------------------------- the stage */

  const par = (k: number) => -(cam.x - STAGE_W / 2) * k;

  function sky() {
    const g = ctx.createLinearGradient(0, 0, 0, HORIZON);
    g.addColorStop(0, '#04030a');
    g.addColorStop(0.55, '#0a0716');
    g.addColorStop(1, '#1a1030');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    const off = par(0.012);
    ctx.fillStyle = '#ffffff';
    for (const s of STARS) {
      ctx.globalAlpha = s.a * (0.75 + 0.25 * Math.sin(now * 1.3 + s.tw));
      ctx.fillRect(((s.x + off) % (VIEW_W + 200) + VIEW_W + 200) % (VIEW_W + 200) - 100, s.y, 1.2, 1.2);
    }
    ctx.globalAlpha = 1;
  }

  function moon() {
    const x = MOON[0] + par(0.03);
    const y = MOON[1];
    const halo = ctx.createRadialGradient(x, y, 30, x, y, 190);
    halo.addColorStop(0, 'rgba(196,178,255,0.30)');
    halo.addColorStop(0.4, 'rgba(150,120,240,0.09)');
    halo.addColorStop(1, 'rgba(120,90,220,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(x - 190, y - 190, 380, 380);
    const disc = ctx.createRadialGradient(x - 12, y - 12, 4, x, y, 46);
    disc.addColorStop(0, '#fbf8ff');
    disc.addColorStop(1, '#d9d0f5');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(x, y, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(120,105,160,0.13)';
    for (const [cx, cy, r] of [
      [-14, -8, 9],
      [10, 12, 7],
      [16, -14, 5],
      [-4, 18, 4],
      [-22, 10, 5],
    ]) {
      ctx.beginPath();
      ctx.arc(x + cx, y + cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Thin clouds drifting across
    // Thin clouds drifting across, soft-edged (stacked translucent layers)
    const drift = (now * 6) % 400;
    for (const [ox, oy, w] of [
      [-200, 22, 150],
      [40, 34, 110],
      [-60, -30, 70],
    ]) {
      const cx = x + ((ox + drift + 200) % 400) - 200;
      for (let k = 0; k < 4; k++) {
        ctx.fillStyle = 'rgba(10,8,20,0.16)';
        ctx.beginPath();
        ctx.ellipse(cx, y + oy, w * (1 - k * 0.18), 7 - k * 1.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /** A scenery layer: drawn at the horizon, moved by parallax `k` and leaning into the zoom. */
  function layer(k: number, draw: () => void) {
    ctx.save();
    ctx.translate(VIEW_W / 2 + par(k), HORIZON);
    const z = 1 + (cam.zoom - 1) * k;
    ctx.scale(z, z);
    draw();
    ctx.restore();
  }

  function fillRidge(pts: V2[], color: string, rim: string) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], 40);
    for (const p of pts) ctx.lineTo(p[0], p[1]);
    ctx.lineTo(pts[pts.length - 1][0], 40);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
  }

  function pagoda(x: number, base: number) {
    ctx.fillStyle = '#08070e';
    for (let i = 0; i < 5; i++) {
      const w = 92 - i * 13;
      const y = base - 26 - i * 30;
      ctx.fillRect(x - w * 0.32, y, w * 0.64, 26);
      ctx.beginPath();
      ctx.moveTo(x - w * 0.62, y + 2);
      ctx.quadraticCurveTo(x - w * 0.5, y - 4, x - w * 0.3, y - 10);
      ctx.lineTo(x + w * 0.3, y - 10);
      ctx.quadraticCurveTo(x + w * 0.5, y - 4, x + w * 0.62, y + 2);
      ctx.lineTo(x + w * 0.5, y + 3);
      ctx.lineTo(x - w * 0.5, y + 3);
      ctx.closePath();
      ctx.fill();
      // A few warm windows
      if (i < 3) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(255,170,90,${0.35 + 0.1 * Math.sin(now * 2 + i)})`;
        ctx.fillRect(x - 3, y + 9, 6, 8);
        ctx.restore();
        ctx.fillStyle = '#08070e';
      }
    }
    ctx.fillRect(x - 1.5, base - 26 - 5 * 30 - 34, 3, 40);
    for (let r = 0; r < 5; r++) ctx.fillRect(x - 5, base - 26 - 5 * 30 - 28 + r * 6, 10, 2);
  }

  function torii(x: number, base: number, h: number) {
    ctx.fillStyle = '#0a0812';
    ctx.fillRect(x - h * 0.42, base - h, h * 0.09, h);
    ctx.fillRect(x + h * 0.33, base - h, h * 0.09, h);
    ctx.fillRect(x - h * 0.5, base - h * 0.78, h, h * 0.07);
    ctx.beginPath();
    ctx.moveTo(x - h * 0.66, base - h * 0.98);
    ctx.quadraticCurveTo(x, base - h * 0.9, x + h * 0.66, base - h * 0.98);
    ctx.lineTo(x + h * 0.6, base - h * 1.06);
    ctx.quadraticCurveTo(x, base - h * 1.0, x - h * 0.6, base - h * 1.06);
    ctx.closePath();
    ctx.fill();
  }

  function pine(x: number, base: number, h: number) {
    ctx.fillStyle = '#07060c';
    ctx.fillRect(x - 3, base - h * 0.7, 6, h * 0.7);
    for (let i = 0; i < 4; i++) {
      const y = base - h * (0.45 + i * 0.15);
      const w = h * (0.42 - i * 0.07);
      ctx.beginPath();
      ctx.ellipse(x + (i % 2 ? 8 : -6), y, w, h * 0.06, (i % 2 ? 1 : -1) * 0.08, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function wall() {
    // The courtyard wall with its tiled cap
    ctx.fillStyle = '#0b0a12';
    ctx.fillRect(-1200, -44, 2400, 46);
    ctx.fillStyle = '#06050a';
    ctx.fillRect(-1200, -52, 2400, 9);
    ctx.strokeStyle = 'rgba(205,195,255,0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-1200, -52.5);
    ctx.lineTo(1200, -52.5);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let x = -1200; x < 1200; x += 150) ctx.fillRect(x, -43, 7, 45);
  }

  function lantern(x: number) {
    const flick = 0.82 + 0.1 * Math.sin(now * 9 + x) + 0.08 * Math.sin(now * 23 + x * 0.3);
    ctx.save();
    ctx.translate(x, FLOOR);
    // Pool of warm light on the stones
    const pool = ctx.createRadialGradient(0, 4, 2, 0, 4, 120);
    pool.addColorStop(0, `rgba(255,165,80,${0.12 * flick})`);
    pool.addColorStop(1, 'rgba(255,165,80,0)');
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.ellipse(0, 6, 120, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0c0b11';
    ctx.fillRect(-17, -9, 34, 9);
    ctx.fillRect(-6, -50, 12, 42);
    ctx.fillRect(-15, -56, 30, 7);
    ctx.fillRect(-11, -78, 22, 22);
    ctx.beginPath();
    ctx.moveTo(-25, -78);
    ctx.quadraticCurveTo(-14, -82, -10, -92);
    ctx.lineTo(10, -92);
    ctx.quadraticCurveTo(14, -82, 25, -78);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -96, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(255,190,110,${0.85 * flick})`;
    ctx.fillRect(-6, -74, 12, 13);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.55 * flick;
    ctx.drawImage(glow('#ff9d4d'), -60, -128, 120, 120);
    ctx.restore();
    if (!calm && Math.random() < 0.04) particles.push({ x: x + rand(-4, 4), y: FLOOR - 70, vx: rand(-8, 8), vy: rand(-40, -20), life: rand(1, 1.8), max: 1.8, size: rand(0.8, 1.6), color: '#ffb36b', kind: 'ember', spin: 0 });
  }

  function floor(left: number, right: number, bottom: number) {
    const g = ctx.createLinearGradient(0, FLOOR, 0, bottom);
    g.addColorStop(0, '#15111f');
    g.addColorStop(1, '#050408');
    ctx.fillStyle = g;
    ctx.fillRect(left, FLOOR, right - left, bottom - FLOOR);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(210,200,255,0.045)';
    ctx.beginPath();
    for (const d of [7, 17, 31, 51, 78, 112]) {
      ctx.moveTo(left, FLOOR + d);
      ctx.lineTo(right, FLOOR + d);
    }
    for (let x = Math.floor(left / 84) * 84; x < right; x += 84) {
      ctx.moveTo(x, FLOOR);
      ctx.lineTo(x + (x - cam.x) * 0.55, bottom);
    }
    ctx.stroke();
    // The moon's reflection, a soft streak on the wet stone
    const mx = cam.x + (MOON[0] + par(0.03) - VIEW_W / 2) / cam.zoom;
    const streak = ctx.createRadialGradient(mx, FLOOR + 40, 2, mx, FLOOR + 40, 90);
    streak.addColorStop(0, 'rgba(210,200,255,0.10)');
    streak.addColorStop(1, 'rgba(210,200,255,0)');
    ctx.fillStyle = streak;
    ctx.save();
    ctx.translate(mx, FLOOR + 40);
    ctx.scale(0.45, 1);
    ctx.translate(-mx, -(FLOOR + 40));
    ctx.fillRect(mx - 90, FLOOR, 180, 140);
    ctx.restore();
    ctx.strokeStyle = 'rgba(200,185,255,0.16)';
    ctx.beginPath();
    ctx.moveTo(left, FLOOR + 0.5);
    ctx.lineTo(right, FLOOR + 0.5);
    ctx.stroke();
  }

  function bamboo(x: number, i: number) {
    const sway = Math.sin(now * 0.7 + i * 1.7) * 0.012;
    ctx.save();
    ctx.translate(x, VIEW_H + 40);
    ctx.rotate(sway + (i % 2 ? 0.02 : -0.015));
    const h = VIEW_H + 120;
    const w = 13 - (i % 3);
    ctx.fillStyle = '#040306';
    ctx.fillRect(-w / 2, -h, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (let y = -40; y > -h; y -= 74 + (i % 3) * 9) ctx.fillRect(-w / 2 - 1, y, w + 2, 2.5);
    ctx.fillStyle = '#040306';
    for (let k = 0; k < 5; k++) {
      const y = -h * (0.55 + k * 0.08);
      ctx.beginPath();
      ctx.ellipse((k % 2 ? 1 : -1) * 22, y, 24, 4, (k % 2 ? 1 : -1) * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ---------------------------------------------------- the fighters */

  function updateVis(f: Fighter, dt: number) {
    const v = visOf(f);
    const look = LOOKS[f.kind];
    const target = shown(targetPose(f, now), look);
    // Attacks snap; everything else eases (the keyframes already carry the timing)
    const rate = f.state === 'attack' || f.state === 'hitstun' ? 34 : f.state === 'dodge' ? 26 : 14;
    v.pose = lerpPose(v.pose, target, 1 - Math.exp(-dt * rate));
    v.pose.rot = target.rot;
    // A free hand that has come back to the hilt takes the grip again
    if (!target.off && v.pose.off && Math.hypot(v.pose.off[0] - v.pose.hand[0], v.pose.off[1] - v.pose.hand[1]) < 6) v.pose.off = null;
    if (f.state === 'dodge' || f.state === 'knockdown' || f.state === 'getup' || f.state === 'ko') v.pose = lerpPose(v.pose, target, 0.5);
    v.sk = skeleton(v.pose, look.bladeLen);
    const s = scaleOf(f);

    // Blade trail while the sword is moving through a cut
    if (f.state === 'attack' && f.move && f.move !== 'kick' && f.move !== 'kunai' && f.move !== 'focus') {
      const def = MOVES[f.move];
      if (f.t >= def.startup - 2 && f.t <= def.startup + def.active + 3) {
        const local = v.sk.blade + v.pose.rot;
        v.trail.push({
          pivot: toWorld(f.x, f.y, f.facing, s, v.pose, v.sk.handF),
          angle: f.facing > 0 ? local : Math.PI - local,
          r1: look.bladeLen * 0.42 * s,
          r2: look.bladeLen * s,
          life: 1,
        });
        if (v.trail.length > 14) v.trail.shift();
      }
    }
    for (const t of v.trail) t.life -= dt * 5.5;
    while (v.trail.length && v.trail[0].life <= 0) v.trail.shift();

    // Cloth
    if (v.cloth && look.cloth) {
      const c = look.cloth;
      const anchorLocal: V2 = c.kind === 'scarf' ? [v.sk.neck[0] - 6, v.sk.neck[1] + 4] : [v.sk.neck[0] - 7, v.sk.neck[1] + 6];
      const anchor = toWorld(f.x, f.y, f.facing, s, v.pose, anchorLocal);
      const steps = Math.max(1, Math.min(3, Math.round(dt * 60)));
      for (let k = 0; k < steps; k++) stepCloth(v.cloth, anchor, c, s);
    }

    // Afterimages while dodging
    if (v.ghostFor > 0) {
      v.ghostFor -= dt;
      v.ghostT -= dt;
      if (v.ghostT <= 0) {
        v.ghostT = 0.035;
        v.ghosts.push({ x: f.x, y: f.y, facing: f.facing, s, pose: { ...v.pose }, life: 0.28, color: f.side === 0 ? '150,110,255' : '255,110,130' });
      }
    }
    for (const g of v.ghosts) g.life -= dt;
    while (v.ghosts.length && v.ghosts[0].life <= 0) v.ghosts.shift();
  }

  function stepCloth(pts: Cloth[], anchor: V2, c: NonNullable<Look['cloth']>, s: number) {
    const h = 1 / 60;
    pts[0].x = anchor[0];
    pts[0].y = anchor[1];
    pts[0].px = anchor[0];
    pts[0].py = anchor[1];
    const wind = -38 + Math.sin(now * 1.7) * 26 + Math.sin(now * 4.3) * 10;
    const grav = c.kind === 'scarf' ? 380 : 900;
    const windK = c.kind === 'scarf' ? 6 : 1.6;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      const vx = (p.x - p.px) * 0.955;
      const vy = (p.y - p.py) * 0.955;
      p.px = p.x;
      p.py = p.y;
      // Turbulence travelling down the cloth makes it ripple instead of hanging straight
      const flutter = Math.sin(now * 9 - i * 0.9) * (c.kind === 'scarf' ? 260 : 90) * (i / pts.length);
      p.x += vx + wind * windK * h * h;
      p.y += vy + (grav + flutter) * h * h;
    }
    const seg = c.seg * s;
    for (let it = 0; it < 5; it++) {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const diff = (d - seg) / d;
        if (i === 1) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else {
          a.x += dx * diff * 0.5;
          a.y += dy * diff * 0.5;
          b.x -= dx * diff * 0.5;
          b.y -= dy * diff * 0.5;
        }
      }
    }
    for (const p of pts) if (p.y > FLOOR - 1) p.y = FLOOR - 1;
  }

  function drawCloth(v: Vis, look: Look, s: number) {
    if (!v.cloth || !look.cloth) return;
    const pts = v.cloth;
    const n = pts.length;
    const left: V2[] = [];
    const right: V2[] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n - 1, i + 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const w = (lerp(look.cloth.w0, look.cloth.w1, i / (n - 1)) * s) / 2;
      const ripple = 1 + 0.12 * Math.sin(now * 7 + i * 1.3);
      left.push([pts[i].x + (-dy / d) * w * ripple, pts[i].y + (dx / d) * w * ripple]);
      right.push([pts[i].x - (-dy / d) * w * ripple, pts[i].y - (dx / d) * w * ripple]);
    }
    ctx.fillStyle = look.cloth.color;
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < n; i++) ctx.lineTo(left[i][0], left[i][1]);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = rgba(look.rim, 0.16);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < n; i++) ctx.lineTo(left[i][0], left[i][1]);
    ctx.stroke();
  }

  function drawFighter(f: Fighter) {
    const v = visOf(f);
    const look = LOOKS[f.kind];
    const s = scaleOf(f);
    const def = f.state === 'attack' && f.move ? MOVES[f.move] : null;
    const winding = !!def && f.t < def.startup;
    const danger = winding && !!def?.unblockable && f.move !== 'focus';
    const extras = {
      aura: f.side === 0 ? (f.focus >= 100 || f.move === 'focus' ? '#b48cff' : null) : danger ? '#ff3b3b' : null,
      heat: danger ? Math.min(1, f.t / def!.startup) : 0,
      emblem: f.kind === 'ronin' ? look.eye : null,
      now,
    };

    drawCloth(v, look, s);

    const pass = (mode: Mode, color: string, ox: number, oy: number) => {
      ctx.save();
      enterFrame(ctx, f.x + ox, f.y + oy, f.facing, s, v.pose);
      figure(ctx, v.sk, look, color, mode, extras);
      ctx.restore();
    };

    if (danger) {
      // Red outline: this one can't be blocked
      const a = 0.45 + 0.35 * Math.sin(now * 30);
      for (const [ox, oy] of [
        [2.6, 0],
        [-2.6, 0],
        [0, 2.6],
        [0, -2.6],
      ]) pass('rim', `rgba(255,45,45,${a})`, ox, oy);
    }
    pass('rim', rgba(look.rim, 0.7), -1.25, -1.1);
    pass('rim', 'rgba(255,165,95,0.14)', 1.1, 0.4);
    const hurt = f.hurtT < 2 && f.state !== 'ko';
    pass('body', hurt ? '#2c2640' : look.body, 0, 0);

    // A glint at the blade tip just before an enemy blow lands — the cue to block or parry
    if (def && f.side === 1 && f.t >= def.startup - 9 && f.t <= def.startup - 3) {
      const tip = toWorld(f.x, f.y, f.facing, s, v.pose, v.sk.tip);
      const c = def.unblockable ? '#ff4040' : '#ffffff';
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(glow(c), tip[0] - 22, tip[1] - 22, 44, 44);
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.4;
      const k = 1 - Math.abs(f.t - (def.startup - 6)) / 4;
      ctx.beginPath();
      ctx.moveTo(tip[0] - 14 * k, tip[1]);
      ctx.lineTo(tip[0] + 14 * k, tip[1]);
      ctx.moveTo(tip[0], tip[1] - 14 * k);
      ctx.lineTo(tip[0], tip[1] + 14 * k);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawReflection(f: Fighter) {
    const v = visOf(f);
    const look = LOOKS[f.kind];
    ctx.save();
    enterFrame(ctx, f.x, f.y, f.facing, scaleOf(f), v.pose);
    figure(ctx, v.sk, look, '#1a1626', 'reflect', { aura: null, heat: 0, emblem: null, now });
    ctx.restore();
  }

  function drawGhosts(f: Fighter) {
    const v = visOf(f);
    const look = LOOKS[f.kind];
    for (const g of v.ghosts) {
      const sk = skeleton(g.pose, look.bladeLen);
      ctx.save();
      enterFrame(ctx, g.x, g.y, g.facing, g.s, g.pose);
      figure(ctx, sk, look, `rgba(${g.color},${(g.life / 0.28) * 0.28})`, 'ghost', { aura: null, heat: 0, emblem: null, now });
      ctx.restore();
    }
  }

  function shadow(f: Fighter) {
    const s = scaleOf(f);
    const k = clamp(1 - (FLOOR - f.y) / 260, 0.3, 1);
    ctx.fillStyle = `rgba(0,0,0,${0.55 * k})`;
    ctx.beginPath();
    ctx.ellipse(f.x, FLOOR + 1, 34 * s * k, 6 * s * k, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * The smear a fast blade leaves: the samples are joined by arcs around the hand (not straight
   * lines), so a cut reads as a curved sweep that is brightest at the tip and fades behind it.
   */
  function trails(f: Fighter) {
    const v = visOf(f);
    if (v.trail.length < 2) return;
    const look = LOOKS[f.kind];
    // Subdivide between samples, interpolating the angle the short way round
    const pts: { p: V2; a: number; r1: number; r2: number; life: number }[] = [];
    for (let i = 1; i < v.trail.length; i++) {
      const A = v.trail[i - 1];
      const B = v.trail[i];
      let d = B.angle - A.angle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const n = Math.max(1, Math.ceil(Math.abs(d) / 0.07));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        const t = k / n;
        pts.push({ p: [lerp(A.pivot[0], B.pivot[0], t), lerp(A.pivot[1], B.pivot[1], t)], a: A.angle + d * t, r1: lerp(A.r1, B.r1, t), r2: lerp(A.r2, B.r2, t), life: lerp(A.life, B.life, t) });
      }
    }
    const at = (q: (typeof pts)[number], r: number): V2 => [q.p[0] + Math.cos(q.a) * r, q.p[1] + Math.sin(q.a) * r];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1];
      const q = pts[i];
      const age = i / pts.length;
      const a = Math.max(0, Math.min(p.life, q.life)) * 0.3 * age;
      if (a <= 0.005) continue;
      const p1 = at(p, p.r1);
      const p2 = at(p, p.r2);
      const q1 = at(q, q.r1);
      const q2 = at(q, q.r2);
      const g = ctx.createLinearGradient((p1[0] + q1[0]) / 2, (p1[1] + q1[1]) / 2, (p2[0] + q2[0]) / 2, (p2[1] + q2[1]) / 2);
      g.addColorStop(0, `rgba(${look.trail},0)`);
      g.addColorStop(1, `rgba(${look.trail},${a})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.lineTo(q2[0], q2[1]);
      ctx.lineTo(q1[0], q1[1]);
      ctx.closePath();
      ctx.fill();
      // A bright edge along the path of the tip
      ctx.strokeStyle = `rgba(255,255,255,${a * 1.6})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(p2[0], p2[1]);
      ctx.lineTo(q2[0], q2[1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* -------------------------------------------------------- per frame */

  function updateCamera(m: Match, dt: number) {
    const p = m.player;
    const e = m.enemy;
    let tx = (p.x + e.x) / 2;
    const dist = Math.abs(p.x - e.x);
    let tz = clamp(1.32 - dist / 950, 1.0, 1.24);
    if (m.phase === 'intro' || m.phase === 'between') tz = 1.04;
    if (m.phase === 'ko' && m.phaseT < 80) {
      const down = p.state === 'ko' ? p : e;
      tx = lerp(tx, down.x, 0.45);
      tz = 1.36;
    }
    cam.zoom += (tz - cam.zoom) * (1 - Math.exp(-dt * 3));
    cam.punch *= Math.exp(-dt * 7);
    const z = cam.zoom + cam.punch;
    const half = VIEW_W / 2 / z;
    tx = clamp(tx, half, STAGE_W - half);
    cam.x += (tx - cam.x) * (1 - Math.exp(-dt * 5));
    cam.x = clamp(cam.x, half, STAGE_W - half);
    cam.shake *= Math.exp(-dt * 11);
    cam.sx = (Math.random() - 0.5) * 2 * cam.shake;
    cam.sy = (Math.random() - 0.5) * 2 * cam.shake * 0.6;
  }

  function updateFx(dt: number) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'spark') p.vy += 900 * dt;
      else if (p.kind === 'shard') {
        p.vy += 1100 * dt;
        if (p.y > FLOOR) {
          p.y = FLOOR;
          p.vy *= -0.3;
          p.vx *= 0.6;
        }
      } else if (p.kind === 'dust') {
        p.vx *= 0.94;
        p.vy *= 0.94;
      } else p.vx += Math.sin(now * 2 + p.y * 0.05) * 6 * dt;
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.life -= dt;
      r.r += r.grow * dt * 4;
      if (r.life <= 0) rings.splice(i, 1);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const l = labels[i];
      l.life -= dt;
      l.y -= 34 * dt;
      if (l.life <= 0) labels.splice(i, 1);
    }
    for (let i = streaks.length - 1; i >= 0; i--) {
      streaks[i].life -= dt;
      if (streaks[i].life <= 0) streaks.splice(i, 1);
    }
    for (let i = departed.length - 1; i >= 0; i--) {
      departed[i].life -= dt * 1.4;
      if (departed[i].life <= 0) departed.splice(i, 1);
    }
    const half = VIEW_W / 2 / cam.zoom + 140;
    for (let i = 0; i < petals.length; i++) {
      const p = petals[i];
      p.x += (p.vx + Math.sin(now * 1.4 + i) * 14) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.y > FLOOR + 30 || p.x < cam.x - half || p.x > cam.x + half) petals[i] = newPetal(false);
    }
    flash *= Math.exp(-dt * 9);
  }

  function drawFx() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const a = p.life / p.max;
      if (p.kind === 'spark') {
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = Math.min(1, a * 1.6);
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022);
        ctx.stroke();
      } else if (p.kind === 'ember') {
        ctx.globalAlpha = Math.min(1, a);
        ctx.drawImage(glow(p.color), p.x - 4, p.y - 4, 8, 8);
      }
    }
    for (const r of rings) {
      ctx.globalAlpha = (r.life / r.max) * 0.9;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const s of streaks) {
      const a = s.life / s.max;
      ctx.globalAlpha = a;
      ctx.strokeStyle = 'rgba(190,160,255,0.55)';
      ctx.lineWidth = 12 * a;
      ctx.beginPath();
      ctx.moveTo(s.from, s.y);
      ctx.lineTo(s.to, s.y);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5 * a;
      ctx.beginPath();
      ctx.moveTo(s.from, s.y);
      ctx.lineTo(s.to, s.y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    for (const p of particles) {
      const a = p.life / p.max;
      if (p.kind === 'shard') {
        ctx.globalAlpha = Math.min(1, a * 1.4);
        ctx.fillStyle = p.color;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin * (p.max - p.life));
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, (p.size * 2) / 3);
        ctx.restore();
      } else if (p.kind === 'dust') {
        ctx.globalAlpha = a * 0.22;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1.6 - a * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    for (const l of labels) {
      const age = l.max - l.life;
      const pop = age < 0.12 ? 1 + 0.35 * (1 - age / 0.12) : 1;
      ctx.globalAlpha = Math.min(1, l.life / 0.3);
      ctx.font = `700 ${Math.round(l.size * pop)}px "Archivo Variable", "Geist Variable", system-ui, sans-serif`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(5,4,10,0.85)';
      ctx.strokeText(l.text, l.x, l.y);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, l.x, l.y);
    }
    ctx.restore();
  }

  function drawPetals() {
    for (const p of petals) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = `rgba(${p.tint},0.5)`;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawProjectiles(m: Match) {
    for (const p of m.projectiles) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createLinearGradient(p.x - p.vx * 3, p.y - p.vy * 3, p.x, p.y);
      g.addColorStop(0, 'rgba(220,210,255,0)');
      g.addColorStop(1, 'rgba(220,210,255,0.6)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p.x - p.vx * 3, p.y - p.vy * 3);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(now * 28);
      ctx.fillStyle = '#c9cbd6';
      ctx.beginPath();
      ctx.moveTo(-7, 0);
      ctx.lineTo(0, -2.4);
      ctx.lineTo(7, 0);
      ctx.lineTo(0, 2.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function trackEnemy(m: Match) {
    if (lastEnemy && lastEnemy !== m.enemy) {
      // The beaten opponent breaks apart into glitching shards
      const v = visOf(lastEnemy);
      const look = LOOKS[lastEnemy.kind];
      departed.push({ x: lastEnemy.x, y: lastEnemy.y, facing: lastEnemy.facing, s: scaleOf(lastEnemy), pose: v.pose, look, life: 1 });
      shards(lastEnemy.x, lastEnemy.y - 20, 1, 14, look.eye);
      shards(lastEnemy.x, lastEnemy.y - 20, -1, 14, look.eye);
    }
    lastEnemy = m.enemy;
  }

  return {
    resize(cssWidth, cssHeight, dpr) {
      const w = Math.max(1, Math.round(cssWidth * dpr));
      const h = Math.max(1, Math.round(cssHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      scale = w / VIEW_W;
    },

    event(e, m) {
      switch (e.type) {
        case 'hit': {
          const target = e.by === 0 ? m.enemy : m.player;
          const look = LOOKS[target.kind];
          sparks(e.x, e.y, e.dir, 10 + Math.min(16, e.power), e.crit ? '#ffffff' : '#ffd9a8', 360 + e.power * 16);
          if (target.kind !== 'ronin') shards(e.x, e.y, e.dir, 5 + Math.round(e.power / 2), look.eye);
          else sparks(e.x, e.y, e.dir, 8, '#ff5a6e', 260);
          ring(e.x, e.y, e.crit ? '#ffffff' : look.eye, e.crit ? 80 : 44);
          shake(3 + e.power * 0.4 + (e.crit ? 6 : 0));
          if (e.crit) {
            doFlash(0.22);
            cam.punch += calm ? 0 : 0.04;
            label(e.x, e.y - 34, 'CRITICAL', '#ffd27a', 19);
          }
          label(e.x + rand(-8, 8), e.y - 12, String(e.power), e.by === 0 ? '#f4f0ff' : '#ff8f9b', 13, 0.6);
          break;
        }
        case 'block':
          sparks(e.x, e.y, e.dir, 14, '#ffb35c', 420);
          ring(e.x, e.y, '#ffb35c', 26, 1.5);
          shake(2.5);
          break;
        case 'parry':
          ring(e.x, e.y, '#ffffff', 110, 3);
          sparks(e.x, e.y, e.dir, 28, '#ffe9b0', 540);
          doFlash(0.32);
          shake(6);
          cam.punch += calm ? 0 : 0.05;
          label(e.x, e.y - 36, 'PARRY', '#ffffff', 22);
          break;
        case 'guardbreak':
          sparks(e.x, e.y, e.dir, 22, '#ff9d4d', 480);
          doFlash(0.16, '255,170,100');
          shake(7);
          label(e.x, e.y - 34, 'GUARD BREAK', '#ffb35c', 18);
          break;
        case 'whiff':
          if (e.by === 1) label(e.x, e.y - 24, 'DODGED', '#a5e3ff', 15);
          break;
        case 'jump':
          dust(e.x, 4);
          break;
        case 'land':
          dust(e.x, 7);
          break;
        case 'dodge': {
          dust(e.x, 6);
          const f = e.side === 0 ? m.player : m.enemy;
          const v = visOf(f);
          v.ghostFor = 0.3;
          v.ghostT = 0;
          break;
        }
        case 'winded': {
          const f = e.side === 0 ? m.player : m.enemy;
          label(f.x, f.y - 170 * scaleOf(f), 'WINDED', '#a1a1b5', 14);
          break;
        }
        case 'focus': {
          streaks.push({ from: e.from, to: e.to, y: e.y, life: 0.5, max: 0.5 });
          const v = visOf(m.player);
          for (let i = 0; i < 7; i++) {
            v.ghosts.push({ x: lerp(e.from, e.to, i / 7), y: FLOOR, facing: e.to > e.from ? 1 : -1, s: 1, pose: { ...v.pose }, life: 0.28 - i * 0.02, color: '170,130,255' });
          }
          doFlash(0.5, '205,185,255');
          shake(10);
          cam.punch += calm ? 0 : 0.08;
          if (e.hit) sparks((e.from + e.to) / 2, e.y, e.to > e.from ? 1 : -1, 36, '#e9ddff', 620);
          break;
        }
        case 'ko':
          doFlash(0.45);
          shake(14);
          cam.punch += calm ? 0 : 0.1;
          ring(e.x, FLOOR - 70, '#ffffff', 160, 3);
          break;
        default:
          break;
      }
    },

    draw(m, dtIn) {
      const dt = Math.min(0.05, Math.max(0, dtIn));
      now += dt;
      trackEnemy(m);
      updateCamera(m, dt);
      updateVis(m.player, dt);
      updateVis(m.enemy, dt);
      updateFx(dt);

      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';

      // Sky, moon, mountains, the temple and the courtyard wall — far to near
      sky();
      moon();
      layer(0.07, () => fillRidge(FAR_RIDGE.map(([x, y]) => [x, y - 60] as V2), '#130f22', 'rgba(200,185,255,0.07)'));
      layer(0.12, () => {
        const mist = ctx.createLinearGradient(0, -150, 0, 0);
        mist.addColorStop(0, 'rgba(170,150,230,0)');
        mist.addColorStop(1, 'rgba(170,150,230,0.06)');
        ctx.fillStyle = mist;
        ctx.fillRect(-1200, -150, 2400, 160);
      });
      layer(0.16, () => fillRidge(MID_RIDGE.map(([x, y]) => [x, y - 52] as V2), '#0d0a18', 'rgba(200,185,255,0.06)'));
      layer(0.32, () => {
        pine(-560, -40, 150);
        torii(-250, -40, 120);
        pine(-110, -40, 120);
        pagoda(260, -40);
        pine(470, -40, 170);
        pine(640, -40, 130);
      });
      ctx.globalAlpha = 0.55;
      ctx.drawImage(fog, ((-now * 8 + par(0.4)) % 1200) - 1200, HORIZON - 150, 1200, 150);
      ctx.drawImage(fog, ((-now * 8 + par(0.4)) % 1200), HORIZON - 150, 1200, 150);
      ctx.drawImage(fog, ((-now * 8 + par(0.4)) % 1200) + 1200, HORIZON - 150, 1200, 150);
      ctx.globalAlpha = 1;
      layer(0.55, wall);

      // The world, through the camera
      const z = cam.zoom + cam.punch;
      ctx.save();
      ctx.translate(VIEW_W / 2 + cam.sx, HORIZON + cam.sy);
      ctx.scale(z, z);
      ctx.translate(-cam.x, -FLOOR);
      const left = cam.x - VIEW_W / 2 / z - 60;
      const right = cam.x + VIEW_W / 2 / z + 60;
      const bottom = FLOOR + (VIEW_H - HORIZON) / z + 20;
      floor(left, right, bottom);
      lantern(150);
      lantern(STAGE_W - 150);

      // Reflections in the wet stone
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, FLOOR, right - left, bottom - FLOOR);
      ctx.clip();
      ctx.translate(0, FLOOR * 2);
      ctx.scale(1, -1);
      ctx.globalAlpha = 0.2;
      drawReflection(m.enemy);
      drawReflection(m.player);
      ctx.restore();
      const gloss = ctx.createLinearGradient(0, FLOOR, 0, FLOOR + 130);
      gloss.addColorStop(0, 'rgba(10,8,16,0)');
      gloss.addColorStop(1, 'rgba(7,6,11,0.9)');
      ctx.fillStyle = gloss;
      ctx.fillRect(left, FLOOR, right - left, 140);

      shadow(m.enemy);
      shadow(m.player);
      for (const d of departed) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, d.life) * 0.9;
        enterFrame(ctx, d.x, d.y, d.facing, d.s, d.pose);
        figure(ctx, skeleton(d.pose, d.look.bladeLen), d.look, d.look.body, 'ghost', { aura: null, heat: 0, emblem: null, now });
        ctx.restore();
      }
      drawGhosts(m.player);
      drawGhosts(m.enemy);
      // Whoever is attacking is drawn in front
      const order = m.enemy.state === 'attack' && m.player.state !== 'attack' ? [m.player, m.enemy] : [m.enemy, m.player];
      for (const f of order) drawFighter(f);
      trails(m.player);
      trails(m.enemy);
      drawProjectiles(m);
      drawPetals();
      drawFx();
      ctx.restore();

      // Low fog over the floor, in front of the fighters' feet
      ctx.globalAlpha = 0.45;
      const fx = ((-now * 14 + par(1)) % 1200) - 1200;
      for (let k = 0; k < 3; k++) ctx.drawImage(fog, fx + k * 1200, HORIZON - 60, 1200, 120);
      ctx.globalAlpha = 1;

      // Bamboo in the foreground, moving faster than the world
      const fgOff = par(0.42);
      for (const [i, x] of [
        [0, -34],
        [1, 4],
        [2, 34],
        [3, VIEW_W - 30],
        [4, VIEW_W + 4],
      ] as const)
        bamboo(x + fgOff, i);

      // Vignette, grain, flash, letterbox
      const vg = ctx.createRadialGradient(VIEW_W / 2, VIEW_H * 0.55, VIEW_H * 0.3, VIEW_W / 2, VIEW_H * 0.55, VIEW_H);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, m.phase === 'ko' ? 'rgba(0,0,0,0.78)' : 'rgba(0,0,0,0.6)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      if (grainPattern) {
        ctx.save();
        ctx.globalAlpha = 0.045;
        ctx.translate(Math.random() * 128, Math.random() * 128);
        ctx.fillStyle = grainPattern;
        ctx.fillRect(-128, -128, VIEW_W + 256, VIEW_H + 256);
        ctx.restore();
      }
      if (flash > 0.01) {
        ctx.fillStyle = `rgba(${flashRgb},${flash})`;
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      }
      const lbTarget = m.phase === 'fight' ? 0 : m.phase === 'ko' ? 30 : 44;
      letterbox += (lbTarget - letterbox) * (1 - Math.exp(-dt * 5));
      if (letterbox > 0.5) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, VIEW_W, letterbox);
        ctx.fillRect(0, VIEW_H - letterbox, VIEW_W, letterbox);
      }
    },
  };
}
