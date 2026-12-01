/**
 * The Ronin's stage: renderer, lights, environment, particles, camera path and render loop.
 * Loaded on demand (dynamic import) so three.js never weighs on the first paint.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { RoninActor } from './actor.ts';
import { createArtRonin } from './artRonin.ts';
import type { Framing, Spirit } from './spirits.ts';
import { ART_FINALE_SHOT, FINALE_SHOT, heroShot, lerp, lighting, type Shot } from './timeline.ts';

export type Quality = 'high' | 'lite';

export interface RoninSceneOptions {
  quality: Quality;
  reducedMotion: boolean;
  shot: 'hero' | 'finale' | 'card';
  /** Personality spirit for 'card' shots */
  spirit?: Spirit;
  /** Card shots: put the Ronin right of centre (text on the left) or centred. Default 'right'. */
  cardAlign?: 'right' | 'center';
  /** The artist's rigged GLB (docs/RONIN_MODEL.md); null = the artwork Ronin with a 3D katana. */
  modelUrl: string | null;
  /** The Ronin artwork, used when there is no GLB. */
  artUrl: string;
}

export interface RoninScene {
  kind: RoninActor['kind'];
  /** Scroll progress 0..1 (hero) — drives pose, camera and light. */
  setProgress(p: number): void;
  /** Finale only: the Ronin readies his sword while the CTA is hovered/focused. */
  setReady(on: boolean): void;
  resize(width: number, height: number): void;
  start(): void;
  stop(): void;
  dispose(): void;
}

const PURPLE = new THREE.Color('#7628FF');

function radialTexture(inner: string, outer: string, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, inner);
  grd.addColorStop(1, outer);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The brand crescent from the guideline art, as a thin glowing arc behind the Ronin. */
function crescent() {
  const geo = new THREE.TorusGeometry(1.25, 0.035, 6, 140, Math.PI * 1.35);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: PURPLE.clone() }, uOpacity: { value: 0.8 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uOpacity; varying vec2 vUv;
      void main(){
        float along = vUv.x;
        float fade = smoothstep(0.0, 0.35, along) * smoothstep(1.0, 0.7, along);
        vec3 c = mix(uColor, vec3(0.92, 0.9, 1.0), smoothstep(0.55, 0.95, along) * 0.6);
        float a = fade * uOpacity;
        gl_FragColor = vec4(c * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0.05, 1.35, -0.9);
  mesh.rotation.set(0.15, 0.25, 2.25);
  mesh.scale.set(1, 1.1, 1);
  return { mesh, mat };
}

function particles(count: number) {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random spread around the figure
    const r = (n: number) => {
      const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    const a = r(1) * Math.PI * 2;
    const d = 0.45 + r(2) * 1.6;
    pos.set([Math.cos(a) * d, r(3) * 2.6, Math.sin(a) * d - 0.2], i * 3);
    seed[i] = r(4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: PURPLE.clone().multiplyScalar(1.4) }, uPixel: { value: 1 }, uMap: { value: radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)', 64) } },
    vertexShader: /* glsl */ `
      attribute float seed; uniform float uTime; uniform float uPixel; varying float vA;
      void main(){
        vec3 p = position;
        float t = uTime * (0.05 + seed * 0.08);
        p.y = mod(p.y + t, 2.6);
        p.x += sin(uTime * 0.3 + seed * 20.0) * 0.08;
        p.z += cos(uTime * 0.25 + seed * 15.0) * 0.08;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vA = smoothstep(0.0, 0.4, p.y) * smoothstep(2.6, 1.8, p.y) * (0.35 + 0.65 * seed);
        // world-space size (~6–20 mm specks) projected to pixels
        gl_PointSize = (0.006 + seed * 0.014) * uPixel / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform sampler2D uMap; varying float vA;
      void main(){ float a = texture2D(uMap, gl_PointCoord).a * vA; gl_FragColor = vec4(uColor * a, a); }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return { points: new THREE.Points(geo, mat), mat };
}

export async function createRoninScene(canvas: HTMLCanvasElement, o: RoninSceneOptions): Promise<RoninScene> {
  const high = o.quality === 'high';
  // The artwork scene is light (one textured plane, a sword, sprites), so it can afford MSAA on every
  // tier; the thin blade looks jagged without it.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: high || !o.modelUrl, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps the purple purple (ACES drifts it to magenta)
  renderer.toneMappingExposure = 1.0;
  // Render at the screen's real sharpness (up to 2× on desktop, 1.5× on phones)
  let pixelRatio = Math.min(window.devicePixelRatio || 1, high ? 2 : 1.5);
  renderer.setPixelRatio(pixelRatio);
  // Cards sit over a still of the same Ronin: an opaque background lets the 3D cross-fade over it
  if (o.shot === 'card') renderer.setClearColor(0x070709, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x050505, 4.5, 9);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environment = envTex;
  scene.environmentIntensity = 0.22;

  // Lights: dim cool key from front-right, two purple rims from behind, faint fill
  const key = new THREE.DirectionalLight(0xf2f0ff, 1.6);
  key.position.set(-1.8, 2.8, 2.6);
  const rimL = new THREE.DirectionalLight(PURPLE, 2.4);
  rimL.position.set(2.2, 2.2, -2.2);
  const rimR = new THREE.DirectionalLight(0x9b6bff, 1.3);
  rimR.position.set(-2.4, 1.6, -1.8);
  const fill = new THREE.HemisphereLight(0x1c1230, 0x050505, 0.25);
  scene.add(key, rimL, rimR, fill);

  // Ground: a soft dark pool with a faint purple sheen under the feet
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(2.2, 48),
    new THREE.MeshBasicMaterial({ map: radialTexture('rgba(118,40,255,0.10)', 'rgba(5,5,5,0)'), transparent: true, depthWrite: false }),
  );
  ground.rotation.x = -Math.PI / 2;
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.55, 32), new THREE.MeshBasicMaterial({ map: radialTexture('rgba(0,0,0,0.85)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  // A soft column of light behind the figure (volumetric feel without the cost)
  const beam = new THREE.Mesh(
    new THREE.PlaneGeometry(1.8, 3.6),
    new THREE.MeshBasicMaterial({ map: radialTexture('rgba(118,40,255,0.13)', 'rgba(5,5,5,0)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  beam.position.set(0, 1.5, -1.4);
  beam.scale.set(0.9, 1.2, 1);
  const art = !o.modelUrl;
  const arc = crescent();
  const dust = particles(high ? 260 : 110);
  if (o.spirit) dust.mat.uniforms.uColor.value.set(o.spirit.color).multiplyScalar(1.3);
  // The artwork brings its own crescent and glow; the 3D extras are for the GLB character only.
  if (art) {
    scene.add(dust.points);
    dust.points.position.z = 0.4;
  } else scene.add(ground, shadow, beam, arc.mesh, dust.points);

  // The Ronin: the artist's rigged GLB when configured, otherwise the artwork in 3D space with a
  // 3D katana. If either can't load, give up and let the caller show the plain artwork.
  let actor: RoninActor;
  try {
    if (o.modelUrl) {
      const { loadGlbRonin } = await import('./glb.ts');
      actor = await loadGlbRonin(o.modelUrl);
    } else {
      const tex = await new THREE.TextureLoader().loadAsync(o.artUrl);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      actor = createArtRonin(tex, { quality: o.quality, spirit: o.spirit, sword: o.shot !== 'card' });
    }
  } catch (err) {
    envTex.dispose();
    renderer.dispose();
    throw err;
  }
  scene.add(actor.object);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30);
  /** Pixels per metre at 1 m from the camera, for point sprites. */
  const pointScale = (h: number) => (pixelRatio * h) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  const look = new THREE.Vector3();
  const focusP = new THREE.Vector3();
  const applyShot = (s: Shot, drift: number, focus = 0) => {
    // On portrait screens the horizontal view is narrow: step back so the whole figure fits...
    const tall = camera.aspect < 1 ? 1 - camera.aspect : 0;
    const r = (s.r - drift) * (1 + tall * (art ? 0.75 : 0.55));
    // ...and aim a little higher, so the helmet clears the header and the copy sits below him
    const ly = s.look[1] + tall * (art ? 0.32 : 0);
    // On narrow screens, lean toward the action so the blade stays in frame
    const lean = Math.min(0.75, tall * 1.4) * focus;
    const lx = s.look[0] + (focusP.x - s.look[0]) * lean;
    camera.position.set(lx + Math.sin(s.az) * Math.cos(s.el) * r, ly + Math.sin(s.el) * r, s.look[2] + Math.cos(s.az) * Math.cos(s.el) * r);
    look.set(lx, ly, s.look[2]);
    camera.lookAt(look);
    if (camera.fov !== s.fov) {
      camera.fov = s.fov;
      camera.updateProjectionMatrix();
    }
  };

  /** Camera framings for the personality cards (the eyes are at about (0.13, 1.83) in world space). */
  const CARD_SHOTS: Record<Framing, Shot> = {
    eyes: { az: 0.06, el: 0.02, r: 1.65, look: [0.13, 1.8, 0.1], fov: 30 },
    bust: { az: -0.18, el: 0.03, r: 2.7, look: [0.12, 1.6, 0.05], fov: 30 },
    crest: { az: 0.12, el: 0.13, r: 2.1, look: [0.1, 1.98, 0.05], fov: 30 },
    heroic: { az: 0.05, el: -0.16, r: 4.5, look: [0.05, 1.32, 0], fov: 30 },
    calm: { az: 0, el: 0.02, r: 3.1, look: [0.12, 1.55, 0.05], fov: 30 },
    shadow: { az: 0.34, el: 0.05, r: 2.7, look: [0.2, 1.66, 0.05], fov: 30 },
  };

  // State. `target` is the raw scroll progress; `progress` follows it on a critically damped spring,
  // so wheel steps and trackpad flicks turn into one smooth motion (and still end exactly on target).
  let target = 0;
  let progress = 0;
  let velocity = 0;
  const SPRING = 9; // rad/s: ~0.3 s to settle
  let ready = 0;
  let readyTarget = 0;
  let running = false;
  let raf = 0;
  let last = performance.now();
  const t0 = last;
  let dirty = true;
  // Adaptive quality: watch frame time and step the resolution down if we can't keep up
  let frames = 0;
  let frameMs = 0;

  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t = o.reducedMotion ? 0 : (now - t0) / 1000;

    if (o.reducedMotion) {
      progress = target;
      velocity = 0;
    } else {
      // Semi-implicit Euler in small steps for stability
      const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        velocity += (SPRING * SPRING * (target - progress) - 2 * SPRING * velocity) * h;
        progress += velocity * h;
      }
      if (Math.abs(target - progress) < 1e-5 && Math.abs(velocity) < 1e-4) {
        progress = target;
        velocity = 0;
      }
    }
    const pixel = pointScale(canvas.clientHeight || 1);

    if (o.shot === 'card') {
      actor.update(0, t, dt, { ambient: !o.reducedMotion, pixel });
      const S = CARD_SHOTS[o.spirit?.framing ?? 'bust'];
      // A slow, living drift around the framing
      applyShot({ ...S, az: S.az + Math.sin(t * 0.23) * 0.05, el: S.el + Math.sin(t * 0.17) * 0.015 }, 0);
      // Wide cards: slide the view so the Ronin sits right of centre and the text has the left
      if (camera.aspect > 1 && o.cardAlign !== 'center') {
        // Half the visible width at the subject, times how far right to put him (the text column is ~52%)
        const halfWidth = S.r * Math.tan(THREE.MathUtils.degToRad(S.fov) / 2) * camera.aspect;
        const shift = halfWidth * Math.min(0.46, 0.3 + (camera.aspect - 1) * 0.4);
        const side = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(-shift);
        camera.position.add(side);
        camera.updateMatrixWorld();
      }
    } else if (o.shot === 'finale') {
      // Hovering the CTA readies the sword: the sequence runs back toward the draw (q ≈ 0.62).
      ready = o.reducedMotion ? readyTarget : lerp(ready, readyTarget, Math.min(1, dt * 3.2));
      // With the artwork, the sword lifts back out of his hip into the foreground (q = 0.7).
      const q = 1 - (art ? 0.3 : 0.38) * ready;
      actor.update(q, t, dt, { ambient: !o.reducedMotion, pixel });
      const F = art ? ART_FINALE_SHOT : FINALE_SHOT;
      applyShot({ ...F, r: F.r - 0.35 * ready, look: [F.look[0], F.look[1] - 0.06 * ready, F.look[2]] }, 0);
      const L = lighting(q);
      key.intensity = 1.6 * L.key;
      rimL.intensity = 2.4 * L.rim;
    } else {
      const q = progress;
      actor.update(q, t, dt, { ambient: !o.reducedMotion, pixel });
      // Stage 1: the camera eases in slowly over the first seconds (only while at the top)
      const intro = o.reducedMotion ? 0 : (1 - Math.exp(-t / 5)) * 0.22 * (1 - Math.min(1, progress / 0.1));
      const focus = actor.focus ? actor.focus(focusP) : 0;
      applyShot(heroShot(progress, art), intro, focus);
      const L = lighting(q);
      key.intensity = 1.6 * L.key;
      rimL.intensity = 2.4 * L.rim;
      rimR.intensity = 1.3 * L.rim;
      arc.mat.uniforms.uOpacity.value = 0.55 * L.swoosh;
      arc.mesh.rotation.z = 2.25 + progress * 0.5;
    }
    dust.mat.uniforms.uTime.value = t;
    renderer.render(scene, camera);
    dirty = false;

    // Adaptive quality: every 2 s, if frames average slower than ~36 fps, step the resolution down
    // a notch (never below 1×). Small steps keep the image as sharp as the device can sustain.
    frames++;
    frameMs += dt * 1000;
    if (frames === 120) {
      if (frameMs / 120 > 28 && pixelRatio > 1) {
        pixelRatio = Math.max(1, pixelRatio - 0.25);
        renderer.setPixelRatio(pixelRatio);
        dust.mat.uniforms.uPixel.value = pointScale(canvas.clientHeight);
      }
      frames = 0;
      frameMs = 0;
    }
    if (running && (!o.reducedMotion || dirty || Math.abs(ready - readyTarget) > 1e-3 || progress !== target)) raf = requestAnimationFrame(frame);
    else raf = 0;
  };

  const kick = () => {
    dirty = true;
    if (running && !raf) raf = requestAnimationFrame(frame);
  };

  const stop = () => {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  return {
    kind: actor.kind,
    setProgress(p) {
      target = Math.min(1, Math.max(0, p));
      kick();
    },
    setReady(on) {
      readyTarget = on ? 1 : 0;
      kick();
    },
    resize(w, h) {
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      // Keep the figure framed on tall (mobile) screens by widening the lens
      camera.updateProjectionMatrix();
      dust.mat.uniforms.uPixel.value = pointScale(h);
      kick();
    },
    start() {
      if (running) return;
      running = true;
      last = performance.now();
      kick();
    },
    stop,
    dispose() {
      stop();
      actor.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh || (obj as THREE.Points).isPoints) {
          mesh.geometry.dispose();
          for (const m of ([] as THREE.Material[]).concat(mesh.material)) {
            const mat = m as THREE.MeshBasicMaterial;
            mat.map?.dispose();
            mat.dispose();
          }
        }
      });
      (dust.mat.uniforms.uMap.value as THREE.Texture).dispose();
      envTex.dispose();
      renderer.dispose();
      // Release the GL context right away (browsers cap how many can exist at once)
      renderer.forceContextLoss();
    },
  };
}
