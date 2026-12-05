import React, { useRef, useState } from 'react';
import { motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform, type MotionValue } from 'framer-motion';
import { ArrowRight, Play } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ART } from './content';
import { Wrap } from './kit';
import { useMagnetic } from './motion';
import { RoninCanvas } from './ronin/RoninCanvas';
import { detectTier } from './ronin/capability';
import { stageOf } from './ronin/timeline';

const blade = [0.65, 0, 0.15, 1] as const;

/**
 * Piecewise-linear map, used through useTransform's function form. (The keyframe-array form lets
 * framer-motion hand opacity to the browser's native ViewTimeline, which measures a pinned
 * section differently from useScroll — the fades then drift out of sync with the Ronin.)
 */
const ramp = (xs: number[], ys: number[]) => (v: number) => {
  if (v <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (v <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (v - xs[i - 1])) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
};

/** The four moments of the sequence, shown on the stage rail. */
const STAGES = [
  { kanji: '構', name: 'Stance' },
  { kanji: '動', name: 'Motion' },
  { kanji: '納刀', name: 'Sheathe' },
  { kanji: '残心', name: 'Awareness' },
];

const HeroCopy: React.FC<{ animate: boolean }> = ({ animate }) => {
  const { enterApp } = useApp();
  const primary = useMagnetic<HTMLButtonElement>();
  const ghost = useMagnetic<HTMLButtonElement>();
  const fade = (delay: number) => (animate ? { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.9, ease: blade, delay } } : {});
  return (
    <>
      <h1 id="hero-h" className="si-d si-xl relative mx-auto max-w-[14ch] text-paper lg:w-fit lg:max-w-none lg:!text-[min(5.7vw,6.6rem)]">
        <span className="relative block bg-gradient-to-b from-white via-white to-[#c9c9c9] bg-clip-text text-transparent">
          {animate ? (
            <motion.span className="block" initial={{ clipPath: 'inset(0 100% 0 0)' }} animate={{ clipPath: 'inset(0 0% 0 0)' }} transition={{ duration: 1.1, ease: blade, delay: 0.35 }}>
              Find the conversations
              <br />
              worth joining.
            </motion.span>
          ) : (
            <>
              Find the conversations
              <br />
              worth joining.
            </>
          )}
        </span>
        {animate && (
          <motion.span
            aria-hidden="true"
            className="absolute top-0 h-full w-[2px] bg-samurai shadow-[0_0_24px_6px_rgb(118_40_255/0.8)]"
            initial={{ left: '0%', opacity: 0 }}
            animate={{ left: ['0%', '100%'], opacity: [0, 1, 1, 0] }}
            transition={{ duration: 1.1, ease: blade, delay: 0.35, times: [0, 0.1, 0.85, 1] }}
          />
        )}
      </h1>
      <motion.p {...fade(1.0)} className="si-body mx-auto mt-6 max-w-[46ch] text-steel/85 lg:max-w-[60ch]">
        SocialSamurai finds the Reddit, X and Bluesky threads where your customers are already talking, and helps you reply with something worth reading.
      </motion.p>
      <motion.div {...fade(1.12)} className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <motion.button ref={primary.ref} style={primary.style} type="button" onClick={() => enterApp('signup')} className="si-btn si-btn-primary group w-full sm:w-auto">
          Start your journey
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </motion.button>
        <motion.button
          ref={ghost.ref}
          style={ghost.style}
          type="button"
          onClick={() => enterApp('demo')}
          className="si-btn si-btn-ghost w-full sm:w-auto"
          aria-label="Watch the demo — opens the interactive product preview"
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          Watch the demo
        </motion.button>
      </motion.div>
      <motion.p {...fade(1.24)} className="mt-7 text-[13.5px] text-steel/60">
        You approve every reply · Built for Reddit, X and Bluesky
      </motion.p>
    </>
  );
};

/** The 2D artwork: the static hero, and the fallback if WebGL fails at runtime. */
const Artwork: React.FC<{ className?: string }> = ({ className = '' }) => (
  <img
    src={ART.samurai}
    srcSet={`${ART.samuraiSmall} 640w, ${ART.samurai} 1060w, ${ART.samuraiHq} 2120w`}
    sizes="(min-width: 1024px) 1000px, 100vw"
    alt=""
    width={1060}
    height={1014}
    fetchPriority="high"
    decoding="async"
    className={`si-art-mask object-contain ${className}`}
  />
);

const SideRails: React.FC<{ stage?: number }> = ({ stage }) => (
  <>
    <p className="absolute left-6 top-1/2 hidden -translate-y-[60%] rotate-180 text-[12.5px] tracking-[0.06em] text-steel/60 [writing-mode:vertical-rl] lg:block xl:left-10">
      Command the conversation on X and Reddit
    </p>
    {stage === undefined ? (
      <div aria-hidden="true" className="absolute right-6 top-1/2 hidden -translate-y-[60%] flex-col items-center gap-5 lg:flex xl:right-10">
        <span className="si-jp si-vertical text-[19px] text-steel/80" lang="ja">
          会話を支配する
        </span>
        <span className="h-16 w-px bg-gradient-to-b from-samurai to-transparent" />
      </div>
    ) : (
      <ol aria-hidden="true" className="absolute right-6 top-1/2 hidden -translate-y-1/2 flex-col gap-5 lg:flex xl:right-10">
        {STAGES.map((s, i) => (
          <li key={s.name} className={`flex items-center justify-end gap-3 transition-opacity duration-500 ${i === stage ? 'opacity-100' : 'opacity-35'}`}>
            <span className="text-[12px] tracking-[0.08em] text-steel/80">{s.name}</span>
            <span className={`si-jp w-10 text-right text-[18px] ${i === stage ? 'text-samurai' : 'text-steel/70'}`} lang="ja">
              {s.kanji}
            </span>
            <span className={`h-px transition-all duration-500 ${i === stage ? 'w-8 bg-samurai' : 'w-3 bg-white/30'}`} />
          </li>
        ))}
      </ol>
    )}
  </>
);

/** Short lines that appear as the Ronin moves; each fades in and out across its stretch of scroll. */
const Caption: React.FC<{ p: MotionValue<number>; at: [number, number]; side: 'left' | 'right'; stay?: boolean; children: React.ReactNode }> = ({ p, at, side, stay, children }) => {
  const [a, b] = at;
  const opacity = useTransform(p, ramp([a, a + 0.05, b - 0.05, b], [0, 1, 1, stay ? 1 : 0]));
  const y = useTransform(p, ramp([a, b], [18, -18]));
  return (
    <motion.p
      style={{ opacity, y }}
      className={`si-d-med pointer-events-none absolute bottom-[12%] max-w-[18ch] text-[clamp(1.5rem,1rem+2vw,2.8rem)] leading-[1.08] text-paper ${
        side === 'left' ? 'left-6 sm:left-12 lg:left-[9%]' : 'right-6 text-right sm:right-12 lg:right-[9%]'
      }`}
    >
      {children}
    </motion.p>
  );
};

/** The artwork hero, as on socialsamurai.dev. Also the fallback for devices that can't run 3D. */
const StaticHero: React.FC = () => {
  const reduce = useReducedMotion();
  return (
    <section id="top" aria-labelledby="hero-h" className="relative isolate overflow-hidden lg:min-h-[max(100svh,760px)]">
      <div aria-hidden="true" className="si-ember pointer-events-none absolute left-1/2 top-[8%] -z-20 h-[70%] w-[70%] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(50_16_95/0.7),rgb(118_40_255/0.12)_55%,transparent)] blur-3xl" />
      <motion.div
        aria-hidden="true"
        className="pointer-events-none relative -z-10 mx-auto mt-[68px] aspect-[1060/1014] w-[118%] max-w-none -translate-x-[8%] sm:w-[92%] sm:-translate-x-[3%] lg:absolute lg:left-1/2 lg:top-0 lg:mt-[24px] lg:h-[min(90svh,1000px)] lg:w-auto lg:-translate-x-[54%]"
        initial={reduce ? false : { scale: 1.05, filter: 'brightness(0.12)' }}
        animate={{ scale: 1, filter: 'brightness(1)' }}
        transition={{ duration: 2, ease: blade }}
      >
        <Artwork className="h-full w-full" />
      </motion.div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-40 bg-gradient-to-b from-black via-black/70 to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 hidden h-[58%] bg-gradient-to-b from-transparent via-black/75 to-black lg:block" />
      <SideRails />
      <Wrap className="relative -mt-[22%] pb-20 text-center sm:-mt-[16%] lg:absolute lg:inset-x-0 lg:bottom-0 lg:mt-0 lg:pb-[clamp(2rem,5vh,4rem)]">
        <HeroCopy animate={!reduce} />
      </Wrap>
    </section>
  );
};

/**
 * The 3D hero. The section is several screens tall; its content is pinned while you scroll
 * through it, and scroll progress drives the Ronin's sheathing sequence (and plays it back
 * in reverse when you scroll up). With reduced motion it is one screen, stage 1, no scrubbing.
 */
const RoninHero: React.FC<{ tier: 'high' | 'lite' }> = ({ tier }) => {
  const reduce = !!useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [stage, setStage] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (v) => setStage(stageOf(v)));

  const copyOpacity = useTransform(scrollYProgress, ramp([0, 0.04, 0.12], [1, 1, 0]));
  const copyY = useTransform(scrollYProgress, ramp([0, 0.12], [0, -40]));
  const copyEvents = useTransform(scrollYProgress, (v) => (v < 0.08 ? 'auto' : 'none'));
  const cueOpacity = useTransform(scrollYProgress, ramp([0, 0.03], [1, 0]));

  return (
    <section ref={ref} id="top" aria-labelledby="hero-h" className="relative" style={{ height: reduce ? undefined : tier === 'lite' ? '330svh' : '440svh' }}>
      <div className={`${reduce ? 'relative min-h-[max(100svh,700px)]' : 'sticky top-0 h-svh'} isolate overflow-hidden`}>
        <RoninCanvas
          tier={tier}
          shot="hero"
          reducedMotion={reduce}
          progress={reduce ? undefined : scrollYProgress}
          modelUrl={ART.roninModel}
          artUrl={tier === 'high' ? ART.samuraiHq : ART.samurai}
          className="absolute inset-0 -z-10"
          fallback={<Artwork className="absolute left-1/2 top-[6%] -z-10 h-[88%] w-auto -translate-x-1/2" />}
        />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[#050505] to-transparent" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-[64%] bg-gradient-to-b from-transparent via-[#050505]/85 to-[#050505] sm:h-[46%] sm:via-[#050505]/70" />

        <SideRails stage={reduce ? undefined : stage} />

        {!reduce && (
          <>
            <Caption p={scrollYProgress} at={[0.18, 0.42]} side="left">
              Every day, the right conversations scroll past.
            </Caption>
            <Caption p={scrollYProgress} at={[0.46, 0.74]} side="right">
              Choose the ones worth joining.
            </Caption>
            <Caption p={scrollYProgress} at={[0.8, 1]} side="left" stay>
              Then reply with something worth reading.
            </Caption>
          </>
        )}

        <motion.div style={reduce ? undefined : { opacity: copyOpacity, y: copyY, pointerEvents: copyEvents }} className="absolute inset-x-0 bottom-0 pb-[clamp(2.5rem,7vh,5rem)] text-center">
          <Wrap>
            <HeroCopy animate={!reduce} />
          </Wrap>
        </motion.div>

        {!reduce && (
          <motion.div style={{ opacity: cueOpacity }} aria-hidden="true" className="pointer-events-none absolute bottom-4 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-2 sm:flex [@media(max-height:820px)]:!hidden">
            <span className="text-[11px] uppercase tracking-[0.3em] text-steel/50">Scroll</span>
            <span className="si-scroll-cue h-8 w-px bg-gradient-to-b from-samurai to-transparent" />
          </motion.div>
        )}
      </div>
    </section>
  );
};

/**
 * The Ronin in 3D: the realistic artwork in a real 3D scene, with a 3D katana you sheathe by
 * scrolling (or the artist's rigged model once ART.roninModel is set). Devices that can't run it
 * get the artwork hero as on socialsamurai.dev.
 */
export const Hero: React.FC = () => {
  const [tier] = useState(detectTier);
  return tier === 'static' ? <StaticHero /> : <RoninHero tier={tier} />;
};
