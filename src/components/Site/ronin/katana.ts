/**
 * A 3D katana and its saya (scabbard). Local frames: origin at the tsuba (guard) / scabbard mouth,
 * +Y toward the tip, +Z toward the cutting edge. The saya uses the same curve as the blade, a little
 * larger, so the blade really disappears inside it as it slides in.
 */
import * as THREE from 'three';

export const PURPLE = new THREE.Color('#7628FF');

/** Blade proportions of a real katana, in metres; createKatana() scales them. */
export const KATANA = { blade: 0.7, handle: 0.27 } as const;

/**
 * A curved, single-edged blade (or, larger, its scabbard). uv.y runs 0 → 1 along the length.
 * Each of the four faces is its own strip: shading is smooth along the length (no banding on the
 * curve) and crisp across the ridges and the edge.
 */
function curvedBlade(length: number, width: number, thick: number, sori: number, tipFrac: number, rounded = false): THREE.BufferGeometry {
  const N = 64;
  const ring: THREE.Vector3[][] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const y = u * length;
    const c = -sori * u * u;
    let w = width + (width * 0.8 - width) * u;
    let t = thick + (thick * 0.7 - thick) * u;
    const tipT = Math.min(1, Math.max(0, (u - (1 - tipFrac)) / tipFrac));
    if (tipT > 0) {
      const k = rounded ? Math.sqrt(Math.max(0, 1 - tipT * tipT)) : 1 - tipT * tipT;
      w *= rounded ? Math.max(0.02, k) : Math.max(0.02, k);
      t *= rounded ? Math.max(0.02, k) : 1 - tipT;
    }
    // mune (back), side, edge, side — the side points form the shinogi ridge
    ring.push([new THREE.Vector3(0, y, c), new THREE.Vector3(t / 2, y, c + w * 0.32), new THREE.Vector3(0, y, c + w), new THREE.Vector3(-t / 2, y, c + w * 0.32)]);
  }
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let f = 0; f < 4; f++) {
    const a = f;
    const b = (f + 1) % 4;
    const base = pos.length / 3;
    for (let i = 0; i <= N; i++) {
      const pa = ring[i][a];
      const pb = ring[i][b];
      pos.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z);
      uv.push(f / 4, i / N, (f + 1) / 4, i / N);
    }
    for (let i = 0; i < N; i++) {
      const v = base + i * 2;
      idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function put(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, p: [number, number, number] = [0, 0, 0], r: [number, number, number] = [0, 0, 0], s: [number, number, number] = [1, 1, 1]) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...p);
  m.rotation.set(...r);
  m.scale.set(...s);
  parent.add(m);
  return m;
}

export interface KatanaSet {
  katana: THREE.Group;
  saya: THREE.Group;
  /** Blade length in local units (tsuba → tip). */
  bladeLength: number;
  /** 0..1 purple energy on the blade */
  setEnergy(e: number): void;
  /** Fade the sword and the scabbard independently (0..1). */
  setOpacity(katana: number, saya: number): void;
  setTime(t: number): void;
  dispose(): void;
}

/** `scale` multiplies every dimension (1 = a real katana in metres). */
export function createKatana(scale = 1): KatanaSet {
  const k = scale;
  const L = KATANA.blade * k;
  const HANDLE = KATANA.handle * k;

  // Polished dark steel; the environment map gives it a moving highlight as the camera travels
  const steel = new THREE.MeshPhysicalMaterial({ color: 0x3a3a46, metalness: 1, roughness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.06, side: THREE.DoubleSide, transparent: true });
  const iron = new THREE.MeshStandardMaterial({ color: 0x1c1c24, metalness: 0.9, roughness: 0.35, transparent: true });
  const wrap = new THREE.MeshStandardMaterial({ color: 0x1a0d2e, metalness: 0.1, roughness: 0.7, transparent: true });
  const lacquer = new THREE.MeshPhysicalMaterial({ color: 0x08080b, metalness: 0.35, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1, transparent: true });
  // The saya has its own materials so it can fade in without touching the sword
  const sayaLacquer = new THREE.MeshPhysicalMaterial({ color: 0x08080b, metalness: 0.35, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide, transparent: true });
  const sayaIron = iron.clone();
  const sayaWrap = wrap.clone();
  const energy = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 1 }, uColor: { value: PURPLE.clone().multiplyScalar(1.7) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uIntensity; uniform vec3 uColor;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.5);
        float flow = 0.62 + 0.38 * sin(vUv.y * 40.0 - uTime * 5.0) * sin(vUv.y * 11.0 + uTime * 1.9);
        float ends = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
        float a = (0.22 + fres) * flow * ends * uIntensity;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const swordMats = [steel, iron, wrap, lacquer];
  const sayaMats = [sayaLacquer, sayaIron, sayaWrap];

  // --- katana
  const katana = new THREE.Group();
  katana.name = 'Katana';
  put(katana, curvedBlade(L, 0.031 * k, 0.0075 * k, 0.028 * k, 0.07), steel, [0, 0.028 * k, 0]);
  const glow = put(katana, curvedBlade(L + 0.01 * k, 0.05 * k, 0.026 * k, 0.028 * k, 0.07), energy, [0, 0.022 * k, -0.009 * k]);
  glow.renderOrder = 2;
  put(katana, new THREE.BoxGeometry(0.012 * k, 0.032 * k, 0.036 * k), iron, [0, 0.014 * k, 0.014 * k]); // habaki
  put(katana, new THREE.CylinderGeometry(0.044 * k, 0.044 * k, 0.009 * k, 40), iron, [0, 0, 0.013 * k], [0, 0, 0], [1, 1, 1.2]); // tsuba
  put(katana, new THREE.CylinderGeometry(0.018 * k, 0.017 * k, HANDLE, 20), wrap, [0, -HANDLE / 2, 0.013 * k]); // tsuka
  for (let i = 0; i < 9; i++) put(katana, new THREE.TorusGeometry(0.0186 * k, 0.0032 * k, 6, 20), lacquer, [0, -0.025 * k - i * 0.026 * k, 0.013 * k], [Math.PI / 2, 0, (i % 2) * 0.6], [1, 1, 0.8]);
  put(katana, new THREE.CylinderGeometry(0.02 * k, 0.018 * k, 0.024 * k, 20), iron, [0, -HANDLE, 0.013 * k]); // kashira
  const light = new THREE.PointLight(PURPLE, 2, 1.6 * k, 1.5);
  light.position.set(0, L * 0.55, 0.02 * k);
  katana.add(light);

  // --- saya
  const saya = new THREE.Group();
  saya.name = 'Saya';
  const sayaLen = L * 1.08;
  put(saya, curvedBlade(sayaLen, 0.048 * k, 0.027 * k, 0.028 * k * (sayaLen / L) ** 2, 0.05, true), sayaLacquer, [0, 0, -0.009 * k]);
  put(saya, new THREE.CylinderGeometry(0.02 * k, 0.02 * k, 0.032 * k, 20), sayaIron, [0, 0.013 * k, 0.013 * k], [0, 0, 0], [0.75, 1, 1.35]); // koiguchi
  put(saya, new THREE.TorusGeometry(0.021 * k, 0.0045 * k, 6, 18), sayaWrap, [0, 0.09 * k, 0.013 * k], [Math.PI / 2, 0, 0], [0.8, 1.3, 1]); // kurikata cord

  let energyLevel = 1;
  let swordOpacity = 1;
  const applyEnergy = () => {
    energy.uniforms.uIntensity.value = energyLevel * swordOpacity;
    light.intensity = 2.4 * energyLevel * swordOpacity;
  };

  return {
    katana,
    saya,
    bladeLength: L,
    setEnergy(e) {
      energyLevel = e;
      applyEnergy();
    },
    setOpacity(o, s) {
      swordOpacity = o;
      for (const m of swordMats) m.opacity = o;
      for (const m of sayaMats) m.opacity = s;
      // Fully opaque objects render in the opaque pass (correct depth); only fading ones blend
      for (const m of swordMats) m.depthWrite = o > 0.98;
      for (const m of sayaMats) m.depthWrite = s > 0.98;
      katana.visible = o > 0.002;
      saya.visible = s > 0.002;
      applyEnergy();
    },
    setTime(t) {
      energy.uniforms.uTime.value = t;
    },
    dispose() {
      for (const g of [katana, saya]) g.traverse((o) => (o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry.dispose());
      for (const m of [...swordMats, ...sayaMats, energy]) m.dispose();
    },
  };
}
