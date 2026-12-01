import type * as THREE from 'three';

export interface UpdateOptions {
  /** Breathing, floating, fire and other time-based motion. Off for reduced motion. */
  ambient: boolean;
  /** Pixels per world unit at 1 unit from the camera, for point sprites (embers). */
  pixel: number;
}

/**
 * Something that can play the Ronin's sequence: the artwork in 3D space with a 3D katana
 * (artRonin.ts), or the artist's rigged GLB once it exists (glb.ts).
 */
export interface RoninActor {
  object: THREE.Object3D;
  kind: 'art' | 'glb';
  /**
   * Pose the Ronin for sequence progress q (0 = drawn katana held diagonally, 1 = sheathed, at rest).
   * Must depend only on q for everything but ambient motion, so scrolling back reverses it exactly.
   */
  update(q: number, time: number, dt: number, options: UpdateOptions): void;
  /**
   * Where the action is (world space) and how much it matters right now (0..1). Narrow portrait
   * screens can't fit the whole sheath, so the camera leans toward this point.
   */
  focus?(out: THREE.Vector3): number;
  dispose(): void;
}
