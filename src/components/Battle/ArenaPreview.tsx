/**
 * A live, silent preview of the Arena for the homepage: the same engine and renderer, with the
 * AI playing both sides. It runs only while on screen; with reduced motion it shows one still frame.
 */
import React, { useEffect, useRef } from 'react';
import { aiInput, createMatch, step, type Match } from './engine/sim';
import { createRenderer } from './engine/render';

const STEP = 1 / 60;

function demoMatch(seed: number): Match {
  const m = createMatch(seed);
  m.player.ai = { think: 24, react: null, reactMove: null, seen: -1, holdBlock: 0 };
  return m;
}

const ArenaPreview: React.FC = () => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Calm mode: no screen shake or flashes on the homepage
    const renderer = createRenderer(cv, { reducedMotion: true });
    const fit = () => {
      const r = cv.getBoundingClientRect();
      renderer.resize(r.width, r.height, Math.min(window.devicePixelRatio || 1, 2));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(cv);

    let seed = 11;
    let m = demoMatch(seed);
    const advance = (n: number) => {
      for (let i = 0; i < n; i++) step(m, aiInput(m, m.player, m.enemy));
      for (const e of m.events) renderer.event(e, m);
      m.events.length = 0;
    };

    if (reduce) {
      // One still frame from mid-fight
      advance(320);
      renderer.draw(m, 1 / 60);
      return () => ro.disconnect();
    }

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let visible = false;
    let overAt = 0;
    const loop = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const slow = m.slowmo > 0 ? 0.32 : 1;
      acc += dt * slow;
      let n = 0;
      while (acc >= STEP && n < 6) {
        advance(1);
        acc -= STEP;
        n++;
      }
      if (n === 6) acc = 0;
      renderer.draw(m, dt * slow);
      // A new duel a moment after this one ends
      if (m.phase === 'over') {
        if (!overAt) overAt = t;
        else if (t - overAt > 2200) {
          m = demoMatch(++seed);
          overAt = 0;
        }
      }
      if (visible) raf = requestAnimationFrame(loop);
    };
    const io = new IntersectionObserver(([e]) => {
      const was = visible;
      visible = e.isIntersecting && document.visibilityState === 'visible';
      if (visible && !was) {
        last = performance.now();
        raf = requestAnimationFrame(loop);
      }
    });
    io.observe(cv);
    return () => {
      visible = false;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="absolute inset-0 h-full w-full" />;
};

export default ArenaPreview;
