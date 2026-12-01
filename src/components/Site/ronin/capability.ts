/**
 * How much 3D a device gets:
 *  - 'high'   desktop-class: antialiasing, more particles, up to 1.75× resolution
 *  - 'lite'   phones, tablets and modest laptops: no antialiasing, fewer particles, ≤1.25×, shorter scroll
 *  - 'static' no WebGL2, Save-Data on, or very low memory/CPU: the 2D artwork instead
 * Override for testing with ?ronin=high|lite|static in the URL.
 */
export type Tier = 'high' | 'lite' | 'static';

let cached: Tier | null = null;

export function detectTier(): Tier {
  if (cached) return cached;
  const forced = new URLSearchParams(window.location.search).get('ronin');
  if (forced === 'high' || forced === 'lite' || forced === 'static') return (cached = forced);

  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return (cached = 'static');
  let webgl2 = false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    webgl2 = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webgl2 = false;
  }
  if (!webgl2) return (cached = 'static');

  const mem = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 8;
  if (mem <= 2 || cores <= 2) return (cached = 'static');
  const small = window.matchMedia('(max-width: 820px)').matches;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  return (cached = small || coarse || mem <= 4 || cores <= 4 ? 'lite' : 'high');
}
