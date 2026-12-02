/**
 * Story sections added for the 3D site:
 *  - Strategy: how a conversation is scored, on a restrained holographic panel
 *  - CommandCenter: the real workspace views, rendered live (sample data), plus the five-step loop
 */
import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { SIGNAL_LABELS, WEIGHTS, scoreFrom } from '../../shared/scoring';
import type { Signals } from '../../types';
import { RADAR_POOL, STEPS } from './content';
import { Opener, Reveal, Tag, Wrap } from './kit';
import { useMagnetic } from './motion';

/** Piecewise-linear map for useTransform's function form (see Hero.tsx for why not the array form). */
const ramp = (xs: number[], ys: number[]) => (v: number) => {
  if (v <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (v <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
};

/* ================================================================== */
/* Strategy — 理解 Understand                                           */
/* ================================================================== */

const SAMPLE = RADAR_POOL[0];
const SAMPLE_SIGNALS: Signals = { relevance: 92, intent: 95, fit: 88, engagement: 64, recency: 97 };
const ORDER = (Object.keys(WEIGHTS) as (keyof Signals)[]).sort((a, b) => WEIGHTS[b] - WEIGHTS[a]);

export const Strategy: React.FC = () => {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.85', 'center 0.45'] });
  const fill = useTransform(scrollYProgress, ramp([0, 1], [reduce ? 1 : 0, 1]));
  const tilt = useTransform(scrollYProgress, ramp([0, 1], reduce ? [-8, -8] : [-18, -7]));
  const [shown, setShown] = useState(reduce ? 1 : 0);
  useEffect(() => fill.on('change', (v) => setShown(v)), [fill]);
  const total = scoreFrom(SAMPLE_SIGNALS);

  return (
    <section id="how-it-works" aria-labelledby="strat-h" className="relative overflow-hidden border-t si-line py-28 sm:py-36">
      <Wrap>
        <div className="grid items-center gap-14 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <Opener
              kanji="理解"
              meaning="Understand"
              id="strat-h"
              title="Every conversation, weighed."
              lead="Phrase matching finds the candidates cheaply. Then each one is scored out of 100 on five signals, with a plain-language reason — so you can disagree with the ranking instead of trusting it blindly."
            />
            <dl className="mt-10 space-y-3">
              {ORDER.map((k) => (
                <div key={k} className="flex items-baseline justify-between gap-6 border-b border-white/[0.07] pb-3">
                  <dt className="text-[15.5px] text-paper/90">{SIGNAL_LABELS[k]}</dt>
                  <dd className="tabular-nums text-[14px] text-steel/65">{Math.round(WEIGHTS[k] * 100)}% of the score</dd>
                </div>
              ))}
            </dl>
            <p className="mt-6 max-w-[52ch] text-[13.5px] leading-relaxed text-steel/55">
              Scoring is rule-based today, so every number can be explained. Intent counts only when the sentence with your phrase actually asks for something.
            </p>
          </div>

          {/* The holographic panel */}
          <div ref={ref} className="[perspective:1400px]">
            <motion.figure
              style={{ rotateY: tilt, rotateX: 5 }}
              className="si-holo relative rounded-[28px] p-6 sm:p-8"
              aria-label={`Sample conversation scored ${total} out of 100`}
            >
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-steel/65">
                <Tag tone="muted">Sample</Tag>
                <span>
                  {SAMPLE.platform} · {SAMPLE.where} · {SAMPLE.age} ago
                </span>
              </div>
              <blockquote className="mt-4 text-[17px] leading-relaxed text-paper/95">“{SAMPLE.text}”</blockquote>

              <div className="mt-7 grid gap-7 sm:grid-cols-[auto_1fr] sm:items-center">
                <div className="relative mx-auto h-28 w-28" aria-hidden="true">
                  <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                    <circle cx="50" cy="50" r="44" fill="none" stroke="rgb(255 255 255 / 0.08)" strokeWidth="5" />
                    <circle cx="50" cy="50" r="44" fill="none" stroke="#7628FF" strokeWidth="5" strokeLinecap="round" strokeDasharray={2 * Math.PI * 44} strokeDashoffset={2 * Math.PI * 44 * (1 - (total / 100) * shown)} />
                  </svg>
                  <span className="si-d absolute inset-0 flex items-center justify-center text-[30px] tabular-nums text-paper">{Math.round(total * shown)}</span>
                </div>
                <ul className="space-y-2.5">
                  {ORDER.map((k, i) => {
                    const local = Math.min(1, Math.max(0, shown * 1.4 - i * 0.08));
                    return (
                      <li key={k} className="grid grid-cols-[7.5rem_1fr_2rem] items-center gap-3 text-[12.5px]">
                        <span className="text-steel/70">{SIGNAL_LABELS[k]}</span>
                        <span className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                          <span className="block h-full rounded-full bg-samurai" style={{ width: `${SAMPLE_SIGNALS[k] * local}%` }} />
                        </span>
                        <span className="text-right tabular-nums text-paper/80">{Math.round(SAMPLE_SIGNALS[k] * local)}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="mt-7 border-t border-white/[0.08] pt-5">
                <p className="text-[12.5px] uppercase tracking-[0.14em] text-steel/50">Why this was picked</p>
                <p className="mt-2 text-[15px] leading-relaxed text-steel/85">{SAMPLE.why}</p>
              </div>
            </motion.figure>
          </div>
        </div>
      </Wrap>
    </section>
  );
};

/* ================================================================== */
/* Command Center — the real workspace, live                           */
/* ================================================================== */

const Overview = lazy(() => import('../../app/views/Overview').then((m) => ({ default: m.Overview })));
const Opportunities = lazy(() => import('../../app/views/Opportunities').then((m) => ({ default: m.Opportunities })));
const Drafts = lazy(() => import('../../app/views/Drafts').then((m) => ({ default: m.Drafts })));

const VIEWS = [
  { id: 'overview', label: 'Overview', C: Overview },
  { id: 'opportunities', label: 'Opportunities', C: Opportunities },
  { id: 'drafts', label: 'Drafts', C: Drafts },
] as const;

/** Renders a real workspace view at desktop width, scaled to fit, and inert (look, don't touch). */
const LiveFrame: React.FC<{ view: (typeof VIEWS)[number]['id'] }> = ({ view }) => {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1280));
    ro.observe(el);
    // Load the workspace code only when the section is close to the viewport
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: '600px' });
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, []);
  const V = VIEWS.find((v) => v.id === view)!.C;
  return (
    <div ref={box} className="relative overflow-hidden" style={{ height: 760 * scale }}>
      <div inert className="absolute left-0 top-0 w-[1280px] origin-top-left bg-graphite px-8 py-8 text-paper" style={{ transform: `scale(${scale})` }}>
        {near && (
          <Suspense fallback={<div className="h-[700px]" />}>
            <V />
          </Suspense>
        )}
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-b from-transparent to-graphite" />
    </div>
  );
};

export const CommandCenter: React.FC = () => {
  const { enterApp } = useApp();
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('overview');
  const reduce = !!useReducedMotion();
  const cta = useMagnetic<HTMLButtonElement>();
  // The product window tilts up into place as it scrolls in
  const frame = useRef<HTMLElement>(null);
  const { scrollYProgress: rise } = useScroll({ target: frame, offset: ['start end', 'start 0.35'] });
  const rotateX = useTransform(rise, ramp([0, 1], reduce ? [0, 0] : [16, 0]));
  const scale = useTransform(rise, ramp([0, 1], reduce ? [1, 1] : [0.92, 1]));
  const lift = useTransform(rise, ramp([0, 1], reduce ? [1, 1] : [0.35, 1]));
  // The five steps light up one by one as you scroll through them
  const steps = useRef<HTMLOListElement>(null);
  const { scrollYProgress: walk } = useScroll({ target: steps, offset: ['start 0.9', 'end 0.55'] });
  const bar = useTransform(walk, ramp([0, 1], [reduce ? 1 : 0, 1]));
  const [reached, setReached] = useState(reduce ? STEPS.length : 0);
  useMotionValueEvent(walk, 'change', (v) => setReached(reduce ? STEPS.length : Math.ceil(v * STEPS.length - 0.05)));
  return (
    <section id="command-center" aria-labelledby="cmd-h" className="relative border-t si-line py-28 sm:py-36">
      <Wrap>
        <Opener
          center
          kanji="司令"
          meaning="Command"
          id="cmd-h"
          title="The command center."
          lead="This is the actual product, running right here with sample data — not a mock-up. Open it to search and draft for real."
        />

        <div className="mt-14 [perspective:1600px]">
        <motion.figure
          ref={frame}
          style={{ rotateX, scale, opacity: lift, transformOrigin: '50% 0%' }}
          className="mx-auto max-w-[1100px] overflow-hidden rounded-[22px] bg-graphite ring-1 ring-white/[0.08] shadow-[0_40px_120px_-40px_rgb(118_40_255/0.45)]"
        >
          <div className="flex items-center gap-3 border-b border-white/[0.07] px-4 py-3">
            <span aria-hidden="true" className="flex gap-1.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-2.5 w-2.5 rounded-full bg-white/15" />
              ))}
            </span>
            <div role="tablist" aria-label="Workspace view" className="mx-auto flex gap-1 rounded-full bg-black/40 p-1">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  role="tab"
                  aria-selected={view === v.id}
                  onClick={() => setView(v.id)}
                  className={`h-7 rounded-full px-3.5 text-[12.5px] transition-colors ${view === v.id ? 'bg-white text-black' : 'text-steel/70 hover:text-paper'}`}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <span className="w-[46px]" aria-hidden="true" />
          </div>
          <LiveFrame view={view} />
          <figcaption className="sr-only">Live, non-interactive preview of the SocialSamurai workspace, {view} view, with sample data.</figcaption>
        </motion.figure>
        </div>

        <div className="mt-10 flex justify-center">
          <motion.button ref={cta.ref} style={cta.style} type="button" onClick={() => enterApp('demo')} className="si-btn si-btn-primary group">
            Open the command center
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </motion.button>
        </div>

        {/* The loop: the five steps, in order */}
        <div className="relative mx-auto mt-20 max-w-[1100px]">
          {/* A blade of light runs along the top as you scroll through the steps */}
          <motion.span
            aria-hidden="true"
            style={{ scaleX: bar }}
            className="absolute inset-x-0 -top-px z-10 hidden h-[2px] origin-left bg-gradient-to-r from-[#7628ff] via-[#b48cff] to-white shadow-[0_0_14px_rgb(118_40_255/0.8)] sm:block"
          />
          <ol ref={steps} className="grid gap-px overflow-hidden rounded-[22px] bg-white/[0.06] sm:grid-cols-5" aria-label="How SocialSamurai works">
            {STEPS.map((s, i) => {
              const on = i < reached;
              return (
                <Reveal as="li" key={s.key} delay={i * 0.06} y={16} className="group bg-[#050505] p-6 transition-colors duration-500 hover:bg-[#0b0814]">
                  <p className="flex items-center justify-between text-[12px] text-steel/50">
                    <span className={`tabular-nums transition-colors duration-500 ${on ? 'text-paper' : ''}`}>0{i + 1}</span>
                    <span
                      className={`si-jp text-[16px] transition-[color,text-shadow] duration-500 ${on ? 'text-samurai [text-shadow:0_0_14px_rgb(118_40_255/0.9)]' : 'text-samurai/40'}`}
                      lang="ja"
                      aria-hidden="true"
                    >
                      {s.kanji}
                    </span>
                  </p>
                  <h3 className={`si-d mt-4 text-[18px] transition-colors duration-500 ${on ? 'text-paper' : 'text-paper/55'}`}>{s.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-steel/65">{s.body}</p>
                </Reveal>
              );
            })}
          </ol>
        </div>
      </Wrap>
    </section>
  );
};
