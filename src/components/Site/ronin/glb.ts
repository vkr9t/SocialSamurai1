/**
 * Plays the artist's rigged Ronin (GLB) from scroll progress. The contract it expects is in
 * docs/RONIN_MODEL.md: clips named Hold, Sheath and Rest (Draw and Idle optional), plus a few
 * named nodes/materials for the blade energy, eyes and scarf.
 *
 * Clips are never left to play on their own: each frame the Sheath clip's time is set from q,
 * and Hold/Rest only loop for ambient breathing while their weight is up. So scrolling scrubs
 * the animation and scrolling back reverses it exactly.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { RoninActor, UpdateOptions } from './actor.ts';
import { Q, bladeEnergy, clamp01, smooth, span } from './timeline.ts';

const clipNamed = (clips: THREE.AnimationClip[], name: string) => clips.find((c) => c.name.toLowerCase() === name.toLowerCase());

export async function loadGlbRonin(url: string): Promise<RoninActor> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const root = gltf.scene;
  root.name = 'Ronin';

  const sheathClip = clipNamed(gltf.animations, 'Sheath');
  if (!sheathClip) throw new Error(`${url} has no "Sheath" animation clip (see docs/RONIN_MODEL.md).`);
  const mixer = new THREE.AnimationMixer(root);
  const action = (clip: THREE.AnimationClip | undefined) => {
    if (!clip) return null;
    const a = mixer.clipAction(clip);
    a.play();
    a.paused = true; // we drive time ourselves
    a.setEffectiveWeight(0);
    return a;
  };
  const hold = action(clipNamed(gltf.animations, 'Hold'));
  const sheath = action(sheathClip)!;
  const rest = action(clipNamed(gltf.animations, 'Rest') ?? clipNamed(gltf.animations, 'Idle'));

  // Optional hooks the artist can name (all case-sensitive, see the spec)
  const energyMats: THREE.MeshStandardMaterial[] = [];
  const eyeMats: THREE.MeshStandardMaterial[] = [];
  const scarfBones: { bone: THREE.Object3D; rest: THREE.Quaternion; i: number }[] = [];
  let bladeLight: THREE.PointLight | null = null;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.frustumCulled = false; // skinned bounds don't follow the animation
      for (const m of ([] as THREE.Material[]).concat(mesh.material)) {
        if (m.name === 'RoninEnergy') energyMats.push(m as THREE.MeshStandardMaterial);
        if (m.name === 'RoninEyes') eyeMats.push(m as THREE.MeshStandardMaterial);
      }
    }
    if (/^Scarf/i.test(o.name) && (o as THREE.Bone).isBone) scarfBones.push({ bone: o, rest: o.quaternion.clone(), i: scarfBones.length });
  });
  const katana = root.getObjectByName('Katana');
  if (katana) {
    bladeLight = new THREE.PointLight('#7628FF', 2.2, 1.4, 1.6);
    bladeLight.position.set(0, 0.35, 0);
    katana.add(bladeLight);
  }

  const tmp = new THREE.Quaternion();
  const e = new THREE.Euler();
  let lastQ = 0;

  const update = (q: number, t: number, dt: number, o: UpdateOptions) => {
    q = clamp01(q);
    // Weights: Hold at the start, Sheath through the middle, Rest at the end — short cross-fades.
    const wHold = hold ? 1 - smooth(span(q, Q.holdEnd - 0.03, Q.holdEnd + 0.03)) : 0;
    const wRest = rest ? smooth(span(q, Q.rest - 0.06, Q.rest)) : 0;
    const wSheath = Math.max(0, 1 - wHold - wRest);
    // The Sheath clip spans the whole sequence: its time is q itself.
    sheath.time = span(q, Q.holdEnd, 1) * sheathClip.duration;
    sheath.setEffectiveWeight(wSheath);
    if (hold) {
      hold.time = o.ambient ? t % hold.getClip().duration : 0;
      hold.setEffectiveWeight(wHold);
    }
    if (rest) {
      rest.time = o.ambient ? t % rest.getClip().duration : 0;
      rest.setEffectiveWeight(wRest);
    }
    // Reset scarf bones first: if the clips animate them the mixer overwrites this, and if not,
    // the wind below starts from rest every frame instead of accumulating.
    for (const s of scarfBones) s.bone.quaternion.copy(s.rest);
    mixer.update(0);

    // Scarf bones: small procedural wind on top of the animation, stronger while moving.
    const speed = dt > 0 ? Math.min(1.4, (Math.abs(q - lastQ) / dt) * 4) : 0;
    lastQ = q;
    const wind = o.ambient ? 0.5 + speed : 0;
    for (const s of scarfBones) {
      e.set(Math.sin(t * 1.7 + s.i * 0.8) * 0.08 * wind, 0, Math.sin(t * 2.2 + s.i) * 0.12 * wind);
      s.bone.quaternion.multiply(tmp.setFromEuler(e));
    }

    const energy = bladeEnergy(q);
    for (const m of energyMats) m.emissiveIntensity = 3 * energy;
    for (const m of eyeMats) m.emissiveIntensity = 3 + (o.ambient ? Math.sin(t * 2.1) * 0.5 : 0);
    if (bladeLight) bladeLight.intensity = 2.4 * energy;
  };

  return {
    object: root,
    kind: 'glb',
    update,
    dispose() {
      mixer.stopAllAction();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry.dispose();
          for (const m of ([] as THREE.Material[]).concat(mesh.material)) m.dispose();
        }
      });
    },
  };
}
