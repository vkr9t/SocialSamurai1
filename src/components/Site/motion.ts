/** Motion helpers for the marketing site (non-component exports live here, so Fast Refresh keeps working). */
import { useEffect, useRef } from 'react';
import { useSpring } from 'framer-motion';

/** Piecewise-linear map for useTransform's function form (see Hero.tsx for why not the array form). */
export const ramp = (xs: number[], ys: number[]) => (v: number) => {
  if (v <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (v <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
};

const finePointer = () => typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;

/** Pulls an element a few pixels toward the pointer — for the main calls to action. */
export function useMagnetic<T extends HTMLElement>(strength = 0.22, max = 10) {
  const ref = useRef<T>(null);
  const x = useSpring(0, { stiffness: 260, damping: 18, mass: 0.5 });
  const y = useSpring(0, { stiffness: 260, damping: 18, mass: 0.5 });
  useEffect(() => {
    const el = ref.current;
    if (!el || !finePointer() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      x.set(Math.max(-max, Math.min(max, dx * strength)));
      y.set(Math.max(-max, Math.min(max, dy * strength)));
    };
    const leave = () => {
      x.set(0);
      y.set(0);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
    };
  }, [x, y, strength, max]);
  return { ref, style: { x, y } };
}
