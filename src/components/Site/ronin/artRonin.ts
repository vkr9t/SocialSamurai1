/**
 * The realistic Ronin: the brand artwork placed in a real 3D scene.
 *
 *  - The painting sits on a gently curved plane, so camera movement and the particles in front of
 *    and behind it give real depth. The whole figure floats, slowly.
 *  - Purple fire pours from his eyes and floats away as embers (eyeFire.ts).
 *  - A 3D katana starts over the blade in his hand, lifts off the painting, and slides into a 3D
 *    saya in the foreground; the sheathed sword then returns to the painted sword at his hip and
 *    melts into it (swordPath.ts).
 *
 * Pose depends only on q (0 = drawn, 1 = sheathed), so scrolling back reverses it exactly.
 */
import * as THREE from 'three';
import type { RoninActor, UpdateOptions } from './actor.ts';
import { createEyeFire, type EyeSpec } from './eyeFire.ts';
import { KATANA, createKatana } from './katana.ts';
import type { Spirit } from './spirits.ts';
import { createSwordPath } from './swordPath.ts';
import { bladeEnergy, clamp01, lerp, smooth, span } from './timeline.ts';

/** Height of the painting in world units; it is centred at (0, ART_Y, 0). */
export const ART_H = 2.4;
export const ART_Y = 1.25;

/**
 * Landmarks in public/brand/samurai.webp, as fractions of its width/height from the top-left.
 * Measured from the image (the eyes by their glow); re-measure if the artwork is replaced.
 */
export const ART_POINTS = {
  eyeL: { centre: [0.5158, 0.264], corner: [0.505, 0.2575], angle: -0.45 },
  eyeR: { centre: [0.5856, 0.2599], corner: [0.598, 0.2515], angle: 0.52 },
  /** The drawn blade in his hand: its guard, and where the blade points */
  drawnGuard: [0.279, 0.822],
  drawnTip: [0.135, 1.04],
  /** The sheathed sword at his hip: end of the handle, guard, and the far end of the scabbard */
  hipKashira: [0.509, 0.528],
  hipGuard: [0.679, 0.661],
  hipEnd: [1.0, 0.963],
} as const;

/** The painting's gentle bulge (centre forward), in plane-local fractions. */
const bulge = (x01: number, y01: number) => {
  const u = x01 - 0.5;
  const v = 0.5 - y01 + 0.05;
  return 0.28 * Math.exp(-(u * u) / 0.06 - (v * v) / 0.1);
};

function alphaMask(size = 512) {
  // Same soft ellipse as the CSS .si-art-mask: radial-gradient(62% 64% at 50% 44%, #000 52%, transparent)
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.save();
  g.translate(size * 0.5, size * 0.44);
  g.scale(1, 0.64 / 0.62);
  const r = size * 0.62;
  const grd = g.createRadialGradient(0, 0, 0, 0, 0, r);
  grd.addColorStop(0.52, '#fff');
  grd.addColorStop(1, '#000');
  g.fillStyle = grd;
  g.fillRect(-r, -r, r * 2, r * 2);
  g.restore();
  return new THREE.CanvasTexture(c);
}

const frameQ = (dir: THREE.Vector3, edgeRef: THREE.Vector3) => {
  const Y = dir.clone().normalize();
  const Z = edgeRef.clone().addScaledVector(Y, -edgeRef.dot(Y)).normalize();
  const X = new THREE.Vector3().crossVectors(Y, Z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
};

export interface ArtRoninOptions {
  quality: 'high' | 'lite';
  /** One of the six personality spirits: colours the fire (the art passed in is already recoloured). */
  spirit?: Spirit;
  /** The scroll-driven katana (hero and finale). Spirit cards leave it out. Default true. */
  sword?: boolean;
}

export function createArtRonin(art: THREE.Texture, opts: ArtRoninOptions): RoninActor {
  const withSword = opts.sword !== false;
  const spirit = opts.spirit;
  const img = art.image as { width: number; height: number };
  const W = ART_H * (img.width / img.height);
  /** A point on the painting's surface (in the Ronin's local space), lifted `lift` toward the viewer. */
  const surface = ([x, y]: readonly [number, number] | readonly number[], lift = 0) => new THREE.Vector3((x - 0.5) * W, ART_Y + (0.5 - y) * ART_H, bulge(x, y) + lift);

  const root = new THREE.Group();
  root.name = 'Ronin';

  // --- The painting on its bulged plane
  const geo = new THREE.PlaneGeometry(W, ART_H, 64, 64);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, bulge(p.getX(i) / W + 0.5, 0.5 - p.getY(i) / ART_H));
  geo.computeVertexNormals();
  const mask = alphaMask();
  const artMat = new THREE.MeshBasicMaterial({ map: art, alphaMap: mask, transparent: true, alphaTest: 0.02, toneMapped: false });
  // Shader addition: a light unsharp mask at texel scale, so edges stay crisp when the camera moves in.
  const uTexel = { value: new THREE.Vector2(1 / img.width, 1 / img.height) };
  // The upscaled master already has real detail, so it needs only a touch
  const uSharp = { value: img.width > 1500 ? 0.2 : 0.5 };
  artMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uTexel, uSharp });
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec2 uTexel;\nuniform float uSharp;\nvoid main() {')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          vec3 around = texture2D( map, vMapUv + vec2( uTexel.x, 0.0 ) ).rgb + texture2D( map, vMapUv - vec2( uTexel.x, 0.0 ) ).rgb
            + texture2D( map, vMapUv + vec2( 0.0, uTexel.y ) ).rgb + texture2D( map, vMapUv - vec2( 0.0, uTexel.y ) ).rgb;
          sampledDiffuseColor.rgb = max( sampledDiffuseColor.rgb + ( sampledDiffuseColor.rgb - around * 0.25 ) * uSharp, 0.0 );
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
  };
  artMat.customProgramCacheKey = () => 'ronin-art';
  const plane = new THREE.Mesh(geo, artMat);
  plane.position.y = ART_Y;
  root.add(plane);

  // --- Eye fire
  const eye = (e: { centre: readonly number[]; corner: readonly number[]; angle: number }, dir: [number, number]): EyeSpec => ({
    centre: surface(e.centre, 0.012),
    corner: surface(e.corner, 0.016),
    dir: new THREE.Vector2(...dir).normalize(),
    angle: e.angle,
  });
  const fire = createEyeFire([eye(ART_POINTS.eyeL, [-1, 0.28]), eye(ART_POINTS.eyeR, [1, 0.28])], {
    length: 0.58 * (spirit?.fire.length ?? 1),
    width: 0.12,
    embers: opts.quality === 'high' ? 90 : 45,
    style: spirit ? { color: spirit.color, speed: spirit.fire.speed } : undefined,
  });
  const fireStrength = spirit?.fire.intensity ?? 1;
  root.add(fire.group);

  // --- The katana, sized so its handle matches the painted handle at his hip
  const kashira = surface(ART_POINTS.hipKashira, 0.03);
  const hipGuard = surface(ART_POINTS.hipGuard, 0.03);
  const hipEnd = surface(ART_POINTS.hipEnd, 0.03);
  const set = createKatana(kashira.distanceTo(hipGuard) / KATANA.handle);
  if (withSword) root.add(set.katana, set.saya);

  const UP = new THREE.Vector3(0, 1, 0);
  const TOWARD = new THREE.Vector3(0, 0, 1);
  const holdP = surface(ART_POINTS.drawnGuard, 0.05);
  const holdDir = surface(ART_POINTS.drawnTip, 0.05).sub(holdP);
  const hipDir = hipEnd.clone().sub(hipGuard);
  const path = createSwordPath({
    holdP,
    holdQ: frameQ(holdDir, TOWARD),
    liftP: new THREE.Vector3(-0.78, 1.0, 0.75),
    liftQ: frameQ(new THREE.Vector3(0.95, 0.24, -0.2), UP),
    sayaP: new THREE.Vector3(0.45, 0.78, 0.45),
    sayaQ: frameQ(new THREE.Vector3(0.86, -0.42, -0.28), UP),
    hipP: hipGuard,
    hipQ: frameQ(hipDir, TOWARD.clone().add(UP)),
    bladeLength: set.bladeLength,
  });

  const sway = new THREE.Quaternion();
  const e = new THREE.Euler();
  let reveal = 0;
  let lastQ = 0;
  let wind = 0;

  const update = (qIn: number, t: number, dt: number, o: UpdateOptions) => {
    const q = clamp01(qIn);
    const amb = o.ambient ? 1 : 0;

    // Painting fades up from the dark on first load, like the original hero
    // (spirit cards appear over their still image, so they start fully lit)
    reveal = o.ambient && withSword ? Math.min(1, reveal + dt / 1.8) : 1;
    artMat.color.setScalar(0.12 + 0.88 * smooth(reveal));

    // Floating: a slow rise and fall with a faint drift
    root.position.set(Math.sin(t * 0.5) * 0.006 * amb, Math.sin(t * 0.85) * 0.022 * amb, 0);
    root.rotation.z = Math.sin(t * 0.6) * 0.004 * amb;

    // Wind from scrolling: the fire leans back and the embers stream when you move
    const speed = dt > 0 ? Math.abs(q - lastQ) / dt : 0;
    lastQ = q;
    wind = lerp(wind, Math.min(1.5, speed * 3), dt > 0 ? Math.min(1, dt * 2.5) : 1);

    // Sword and scabbard
    const s = path.pose(withSword ? q : 1);
    set.katana.position.copy(s.swordP);
    set.katana.quaternion.copy(s.swordQ);
    // A faint breath in the guard while he holds it, fading out as the motion starts
    const hold = (1 - smooth(span(q, 0.02, 0.14))) * amb;
    if (hold > 0) {
      e.set(Math.sin(t * 1.1) * 0.02 * hold, 0, Math.sin(t * 0.8) * 0.025 * hold);
      set.katana.quaternion.multiply(sway.setFromEuler(e));
    }
    set.saya.position.copy(s.sayaP);
    set.saya.quaternion.copy(s.sayaQ);
    set.setOpacity(s.opacity, s.sayaOpacity * s.opacity);
    set.setEnergy(bladeEnergy(q));
    set.setTime(t);

    // Eye fire: always burning; a little hotter while the blade is drawn, and in the wind
    const heat = (0.9 + (withSword ? 0.15 * bladeEnergy(q) : 0.1) + 0.2 * Math.min(1, wind)) * fireStrength;
    fire.update(o.ambient ? t : 0, heat * (0.94 + 0.06 * Math.sin(t * 1.7) * amb), wind, o.pixel);
  };

  const along = new THREE.Vector3();
  let lastQForFocus = 0;
  return {
    object: root,
    kind: 'art',
    update(q, t, dt, o) {
      lastQForFocus = q;
      update(q, t, dt, o);
    },
    focus(out) {
      if (!withSword) return 0;
      // The middle of the visible blade (guard → a third of the way to the tip)
      set.katana.getWorldPosition(out);
      along.set(0, set.bladeLength * 0.35, 0).applyQuaternion(set.katana.getWorldQuaternion(new THREE.Quaternion()));
      out.add(along);
      // Matters while the sword is moving; not in the opening pose or once it's back at his hip
      return smooth(span(lastQForFocus, 0.12, 0.24)) * (1 - smooth(span(lastQForFocus, 0.78, 0.92)));
    },
    dispose() {
      set.dispose();
      fire.dispose();
      geo.dispose();
      artMat.dispose();
      mask.dispose();
    },
  };
}
