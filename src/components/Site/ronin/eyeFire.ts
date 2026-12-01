/**
 * Purple fire streaming from the Ronin's eyes.
 *
 * For each eye: a hot glowing core on the slit, flame tongues that pour out of the outer corner and
 * curl upward like fire (a noise shader on a ribbon that sways along its length), and embers that
 * break off the flame and float away. Everything is GPU-animated from uniforms; nothing is
 * simulated on the CPU, so it costs almost nothing per frame.
 */
import * as THREE from 'three';

export interface EyeSpec {
  /** Centre of the glowing slit (in the Ronin's local space) */
  centre: THREE.Vector3;
  /** Outer corner, where the flame leaves the eye (local space) */
  corner: THREE.Vector3;
  /** Direction the flame leaves in, in the picture plane (x right, y up) */
  dir: THREE.Vector2;
  /** Slit angle (radians) for the core glow */
  angle: number;
}

/** Value noise + fbm, shared by the flame shader. */
const NOISE = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int k = 0; k < 4; k++) { v += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
  }
`;

function flameMaterial(seed: number) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOrigin: { value: new THREE.Vector3() },
      uDir: { value: new THREE.Vector2(1, 0) },
      uLen: { value: 0.6 },
      uWidth: { value: 0.07 },
      uWind: { value: 0 },
      uIntensity: { value: 1 },
      uSeed: { value: seed },
      uDeep: { value: new THREE.Color(0.2, 0.04, 0.42) },
      uMid: { value: new THREE.Color(0.47, 0.17, 1.0) },
      uHot: { value: new THREE.Color(0.82, 0.66, 1.0) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime, uLen, uWidth, uWind, uSeed;
      uniform vec3 uOrigin; uniform vec2 uDir;
      varying float vS; varying float vW;
      void main() {
        float s = position.x + 0.5;          // 0 at the eye → 1 at the tip of the flame
        float w = position.y * 2.0;          // -1 … 1 across
        vec2 along = normalize(uDir);
        vec2 perp = vec2(-along.y, along.x);
        float len = uLen * (1.0 + 0.35 * uWind);
        // The flame leaves the eye, curls upward as it burns, and sways more toward its tip
        vec2 c = along * s * len;
        c += vec2(0.0, 1.0) * s * s * len * 0.42;
        c += vec2(1.0, 0.0) * s * s * len * 0.12 * uWind;
        c += perp * (sin(s * 5.5 - uTime * 3.6 + uSeed) * 0.09 + sin(s * 12.0 - uTime * 6.7 + uSeed * 2.0) * 0.035) * s * s * len;
        // The ribbon is wider than the visible flame so the fire can lick past its centre line
        float width = uWidth * (0.35 + 0.65 * smoothstep(0.0, 0.18, s)) * (1.0 - 0.45 * s);
        vec3 p = uOrigin + vec3(c + perp * w * width * 0.5, 0.0);
        vS = s; vW = w;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uIntensity, uSeed;
      uniform vec3 uDeep, uMid, uHot;
      varying float vS; varying float vW;
      ${NOISE}
      void main() {
        // Two layers of noise flowing out along the flame: one bends its edges, one tears its tip
        float n1 = fbm(vec2(vS * 4.2 - uTime * 2.6, vW * 1.8 + uSeed));
        float n2 = fbm(vec2(vS * 8.5 - uTime * 4.1, vW * 3.4 - uSeed * 1.7));
        // Edges lick in and out, more so toward the tip; the flame narrows as it burns away
        float wd = abs(vW + (n1 - 0.5) * 1.1 * (0.25 + vS));
        float edge = 1.0 - smoothstep(0.05, 0.85 - 0.45 * vS, wd);
        // Ragged, torn end instead of a clean taper
        float tip = 1.0 - smoothstep(0.3, 0.95, vS + (n2 - 0.5) * 0.55);
        float f = edge * tip * (0.55 + 0.9 * n2);
        float flame = smoothstep(0.14, 0.62, f);
        // White-hot where it leaves the eye, violet through the body, smoky purple at the tips
        float heat = flame * (1.0 - vS) * (0.7 + 0.5 * n1);
        vec3 c = mix(uDeep, uMid, smoothstep(0.05, 0.35, heat));
        c = mix(c, uHot, smoothstep(0.38, 0.7, heat));
        c = mix(c, vec3(1.0, 0.97, 1.0), smoothstep(0.72, 0.95, heat));
        float a = flame * (0.55 + 0.45 * (1.0 - vS)) * uIntensity * smoothstep(0.0, 0.025, vS);
        gl_FragColor = vec4(c * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/** The soft body of light under each fan of flames, so the fire glows instead of being only strands. */
function glowMaterial(seed: number) {
  const m = flameMaterial(seed);
  m.fragmentShader = /* glsl */ `
    uniform float uTime, uIntensity, uSeed;
    uniform vec3 uDeep, uMid, uHot;
    varying float vS; varying float vW;
    ${NOISE}
    void main() {
      float shimmer = 0.75 + 0.25 * fbm(vec2(vS * 3.0 - uTime * 1.5, vW + uSeed));
      float a = pow(max(0.0, 1.0 - abs(vW)), 2.2) * pow(1.0 - vS, 1.6) * smoothstep(0.0, 0.06, vS) * 0.42 * shimmer * uIntensity;
      vec3 c = mix(uMid, uHot, pow(1.0 - vS, 4.0));
      gl_FragColor = vec4(c * a, a);
    }`;
  return m;
}

function emberMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOrigin: { value: new THREE.Vector3() },
      uDir: { value: new THREE.Vector2(1, 0) },
      uLen: { value: 0.6 },
      uWind: { value: 0 },
      uIntensity: { value: 1 },
      uPixel: { value: 800 },
      uMid: { value: new THREE.Color(0.46, 0.16, 1.0) },
      uHot: { value: new THREE.Color(0.9, 0.78, 1.0) },
    },
    vertexShader: /* glsl */ `
      attribute float seed;
      uniform float uTime, uLen, uWind, uPixel;
      uniform vec3 uOrigin; uniform vec2 uDir;
      varying float vA; varying float vHot;
      void main() {
        // Stateless particles: each one loops through its life from its own seed
        float life = fract(uTime * (0.16 + seed * 0.14) + seed * 7.31);
        vec2 along = normalize(uDir);
        vec2 perp = vec2(-along.y, along.x);
        vec2 c = along * life * uLen * 1.35;
        c += vec2(0.0, 1.0) * life * life * uLen * 1.1;
        c += vec2(1.0, 0.0) * life * life * uLen * 0.25 * uWind;
        c += perp * (seed - 0.5) * 0.16 * life * uLen;
        c += perp * sin(life * 9.0 + seed * 40.0 + uTime * 1.3) * 0.05 * life * uLen;
        vec4 mv = modelViewMatrix * vec4(uOrigin + vec3(c, 0.004 * seed), 1.0);
        vA = smoothstep(0.0, 0.06, life) * pow(1.0 - life, 1.4) * (0.55 + 0.45 * sin(uTime * 11.0 + seed * 31.0));
        vHot = 1.0 - life;
        gl_PointSize = (0.01 + seed * 0.018) * (1.0 - 0.5 * life) * uPixel / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform vec3 uMid, uHot;
      varying float vA; varying float vHot;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = pow(max(0.0, 1.0 - d), 1.6) * vA * uIntensity * 1.3;
        vec3 c = mix(uMid, uHot, vHot * vHot);
        gl_FragColor = vec4(c * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

function coreTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,250,255,1)');
  grd.addColorStop(0.18, 'rgba(214,190,255,0.85)');
  grd.addColorStop(0.45, 'rgba(118,40,255,0.35)');
  grd.addColorStop(1, 'rgba(50,16,95,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface EyeFire {
  group: THREE.Group;
  /** intensity ~1; wind 0 (calm) … ~1.5 (moving fast); pixel = point-sprite scale */
  update(time: number, intensity: number, wind: number, pixel: number): void;
  dispose(): void;
}

export interface FireStyle {
  /** The spirit's colour; deep and hot tones are derived from it */
  color: THREE.ColorRepresentation;
  /** How fast the flames move (1 = default) */
  speed?: number;
}

export function createEyeFire(eyes: EyeSpec[], opts: { length: number; width: number; embers: number; style?: FireStyle }): EyeFire {
  const group = new THREE.Group();
  group.name = 'EyeFire';
  const flames: THREE.ShaderMaterial[] = [];
  const emberMats: THREE.ShaderMaterial[] = [];
  const cores: { sprite: THREE.Sprite; base: THREE.Vector2 }[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const tex = coreTexture();
  const ribbon = new THREE.PlaneGeometry(1, 1, 64, 6);
  geos.push(ribbon);
  const speed = opts.style?.speed ?? 1;
  let clock = 0;
  let lastT: number | null = null;

  eyes.forEach((eye, i) => {
    // Three tongues fanning out of the eye: the main flame, a taller one, and a short low one
    const side = eye.dir.x > 0 ? 1 : -1;
    const fan = (angle: number) => eye.dir.clone().rotateAround(new THREE.Vector2(), side * angle);
    const tongues = [
      { len: opts.length, width: opts.width, seed: 1.3 + i * 5.1, dir: fan(0) },
      { len: opts.length * 0.78, width: opts.width * 0.75, seed: 3.7 + i * 2.9, dir: fan(0.4) },
      { len: opts.length * 0.52, width: opts.width * 0.6, seed: 6.1 + i * 1.7, dir: fan(-0.32) },
    ];
    // Soft glow first (drawn under the flames)
    {
      const g = glowMaterial(9.1 + i);
      g.uniforms.uOrigin.value.copy(eye.corner);
      g.uniforms.uDir.value.copy(fan(0.08));
      g.uniforms.uLen.value = opts.length * 0.95;
      g.uniforms.uWidth.value = opts.width * 2.6;
      const mesh = new THREE.Mesh(ribbon, g);
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      group.add(mesh);
      flames.push(g);
    }
    for (const t of tongues) {
      const m = flameMaterial(t.seed);
      m.uniforms.uOrigin.value.copy(eye.corner);
      m.uniforms.uDir.value.copy(t.dir);
      m.uniforms.uLen.value = t.len;
      m.uniforms.uWidth.value = t.width;
      const mesh = new THREE.Mesh(ribbon, m);
      mesh.frustumCulled = false; // positioned in the shader
      mesh.renderOrder = 5;
      group.add(mesh);
      flames.push(m);
    }

    // Embers
    const n = opts.embers;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const seeds = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const x = Math.sin((k + 1) * 12.9898 + i * 78.233) * 43758.5453;
      seeds[k] = x - Math.floor(x);
    }
    g.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
    geos.push(g);
    const em = emberMaterial();
    em.uniforms.uOrigin.value.copy(eye.corner);
    em.uniforms.uDir.value.copy(eye.dir);
    em.uniforms.uLen.value = opts.length;
    const pts = new THREE.Points(g, em);
    pts.frustumCulled = false;
    pts.renderOrder = 6;
    group.add(pts);
    emberMats.push(em);

    // Hot core on the slit
    const sm = new THREE.SpriteMaterial({ map: tex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, rotation: eye.angle });
    const sprite = new THREE.Sprite(sm);
    sprite.position.copy(eye.centre);
    const base = new THREE.Vector2(opts.width * 2.4, opts.width * 1.05);
    sprite.scale.set(base.x, base.y, 1);
    sprite.renderOrder = 7;
    group.add(sprite);
    cores.push({ sprite, base });
  });

  // Colour every flame, glow, ember and core from the spirit colour
  if (opts.style) {
    const mid = new THREE.Color(opts.style.color);
    const deep = mid.clone().multiplyScalar(0.42);
    const hot = mid.clone().lerp(new THREE.Color(1, 1, 1), 0.62);
    for (const m of flames) {
      m.uniforms.uDeep.value.copy(deep);
      m.uniforms.uMid.value.copy(mid);
      m.uniforms.uHot.value.copy(hot);
    }
    for (const m of emberMats) {
      m.uniforms.uMid.value.copy(mid);
      m.uniforms.uHot.value.copy(hot);
    }
    for (const { sprite } of cores) (sprite.material as THREE.SpriteMaterial).color.copy(hot.clone().lerp(mid, 0.25));
  }

  return {
    group,
    update(timeIn, intensity, wind, pixel) {
      // Flames run on their own clock so a slower or faster spirit never jumps
      clock += lastT === null ? 0 : Math.max(0, timeIn - lastT) * speed;
      lastT = timeIn;
      const time = clock + 2.4;
      for (const m of flames) {
        m.uniforms.uTime.value = time;
        m.uniforms.uIntensity.value = intensity;
        m.uniforms.uWind.value = wind;
      }
      for (const m of emberMats) {
        m.uniforms.uTime.value = time;
        m.uniforms.uIntensity.value = intensity;
        m.uniforms.uWind.value = wind;
        m.uniforms.uPixel.value = pixel;
      }
      cores.forEach(({ sprite, base }, i) => {
        const pulse = 1 + 0.08 * Math.sin(time * 2.3 + i * 1.7) + 0.05 * Math.sin(time * 5.1 + i);
        sprite.scale.set(base.x * pulse, base.y * pulse, 1);
        (sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, intensity);
      });
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of [...flames, ...emberMats]) m.dispose();
      for (const { sprite } of cores) sprite.material.dispose();
      tex.dispose();
    },
  };
}
