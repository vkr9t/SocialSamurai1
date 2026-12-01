import React, { useEffect, useRef, useState } from 'react';
import type { MotionValue } from 'framer-motion';
import type { RoninScene } from './scene';
import type { Tier } from './capability';
import type { Spirit } from './spirits';

interface Props {
  tier: Exclude<Tier, 'static'>;
  shot: 'hero' | 'finale' | 'card';
  /** Personality spirit (card shots) */
  spirit?: Spirit;
  cardAlign?: 'right' | 'center';
  reducedMotion: boolean;
  /** Hero: scroll progress 0..1 */
  progress?: MotionValue<number>;
  /** Finale: ready the sword (CTA hovered/focused) */
  ready?: boolean;
  /** Artist's GLB, or null for the artwork Ronin with a 3D katana */
  modelUrl: string | null;
  artUrl: string;
  /** Shown if WebGL fails at runtime */
  fallback: React.ReactNode;
  className?: string;
}

/**
 * Mounts the Ronin scene into a canvas. three.js is loaded only when this mounts; the scene
 * renders only while the canvas is on screen and is disposed on unmount.
 */
export const RoninCanvas: React.FC<Props> = ({ tier, shot, reducedMotion, progress, ready = false, modelUrl, artUrl, spirit, cardAlign, fallback, className = '' }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const scene = useRef<RoninScene | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    let disposed = false;
    let io: IntersectionObserver | null = null;
    let ro: ResizeObserver | null = null;
    let unsub: (() => void) | null = null;
    // Every scene gets its own canvas. Disposing a scene releases its GL context for good, so a
    // canvas is never reused (a new context on it would come back already lost).
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 h-full w-full opacity-0 transition-opacity duration-[1400ms] ease-out';
    wrap.current?.appendChild(canvas);
    (async () => {
      try {
        const { createRoninScene } = await import('./scene');
        if (disposed || !wrap.current) return;
        const s = await createRoninScene(canvas, { quality: tier, reducedMotion, shot, modelUrl, artUrl, spirit, cardAlign });
        if (disposed) {
          s.dispose();
          return;
        }
        scene.current = s;
        const el = wrap.current;
        s.resize(el.clientWidth, el.clientHeight);
        if (progress) {
          s.setProgress(progress.get());
          unsub = progress.on('change', (v) => s.setProgress(v));
        }
        ro = new ResizeObserver(() => s.resize(el.clientWidth, el.clientHeight));
        ro.observe(el);
        io = new IntersectionObserver(([entry]) => (entry.isIntersecting ? s.start() : s.stop()), { rootMargin: '120px' });
        io.observe(el);
        canvas.classList.replace('opacity-0', 'opacity-100');
        setState('ready');
      } catch (err) {
        console.warn('[ronin] 3D scene unavailable, showing the artwork instead:', err);
        if (!disposed) setState('failed');
      }
    })();
    return () => {
      disposed = true;
      unsub?.();
      io?.disconnect();
      ro?.disconnect();
      scene.current?.dispose();
      scene.current = null;
      canvas.remove();
    };
  }, [tier, shot, reducedMotion, progress, modelUrl, artUrl, spirit, cardAlign]);

  useEffect(() => {
    scene.current?.setReady(ready);
  }, [ready, state]);

  if (state === 'failed') return <>{fallback}</>;
  return (
    // The canvas is created and removed by the effect above, one per scene
    <div ref={wrap} className={/\b(absolute|fixed|sticky)\b/.test(className) ? className : `relative ${className}`} aria-hidden="true" />
  );
};
