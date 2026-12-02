import React, { useEffect, useRef, useState } from 'react';
import { motion, useInView, useReducedMotion, useSpring, type MotionStyle } from 'framer-motion';
import { ART } from './content';

export const Wrap: React.FC<{ className?: string; children: React.ReactNode }> = ({ className = '', children }) => (
  <div className={`mx-auto w-full max-w-[1320px] px-5 sm:px-8 lg:px-12 ${className}`}>{children}</div>
);

export const Logo: React.FC<{ className?: string; onClick?: () => void }> = ({ className = 'h-9 sm:h-10', onClick }) => (
  <a href="#top" onClick={onClick} aria-label="SocialSamurai home" className="inline-flex shrink-0 items-center">
    <picture>
      <source srcSet={ART.logo} type="image/webp" />
      <img src={ART.logoFallback} alt="SocialSamurai" width={323} height={96} className={`${className} w-auto`} decoding="async" />
    </picture>
  </a>
);

/* ------------------------------------------------------------------ motion */

const EASE = [0.22, 1, 0.36, 1] as const;
const VIEW = { once: true, margin: '0px 0px -12% 0px' } as const;

/** Fades and lifts its content in the first time it scrolls into view. */
export const Reveal: React.FC<{ children: React.ReactNode; delay?: number; y?: number; className?: string; as?: 'div' | 'li' | 'p' | 'span' }> = ({
  children,
  delay = 0,
  y = 22,
  className,
  as = 'div',
}) => {
  const C = motion[as];
  return (
    <C
      className={className}
      initial={{ opacity: 0, y, filter: 'blur(6px)' }}
      whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      viewport={VIEW}
      transition={{ duration: 0.8, delay, ease: EASE }}
    >
      {children}
    </C>
  );
};

/** A heading whose words rise into place one after another. */
export const Words: React.FC<{ text: string; delay?: number; stagger?: number }> = ({ text, delay = 0, stagger = 0.06 }) => {
  const words = text.split(' ');
  return (
    <motion.span className="inline" initial="hidden" whileInView="shown" viewport={VIEW} transition={{ staggerChildren: stagger, delayChildren: delay }}>
      {words.map((w, i) => (
        <React.Fragment key={i}>
          <span className="inline-block overflow-hidden pb-[0.08em] align-bottom">
            <motion.span
              className="inline-block"
              variants={{ hidden: { y: '105%', opacity: 0 }, shown: { y: '0%', opacity: 1, transition: { duration: 0.75, ease: EASE } } }}
            >
              {w}
            </motion.span>
          </span>
          {i < words.length - 1 && ' '}
        </React.Fragment>
      ))}
    </motion.span>
  );
};

/** Counts up to a number the first time it is seen. */
export const CountUp: React.FC<{ to: number; duration?: number; format?: (n: number) => string; className?: string }> = ({ to, duration = 1.2, format, className }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, margin: '0px 0px -10% 0px' });
  const reduce = useReducedMotion();
  const [v, setV] = useState(reduce ? to : 0);
  useEffect(() => {
    if (!seen) return;
    if (reduce) {
      setV(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / (duration * 1000));
      setV(to * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seen, to, duration, reduce]);
  return (
    <span ref={ref} className={className}>
      {format ? format(v) : Math.round(v)}
    </span>
  );
};

/**
 * A card that follows the pointer: a soft violet light under the cursor, and (optionally) a slight
 * tilt toward it. Touch screens and reduced motion get a still card.
 */
export const Spotlight: React.FC<{ children: React.ReactNode; className?: string; tilt?: number; style?: React.CSSProperties }> = ({ children, className = '', tilt = 0, style }) => {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const rx = useSpring(0, { stiffness: 180, damping: 18 });
  const ry = useSpring(0, { stiffness: 180, damping: 18 });
  const live = !reduce && tilt > 0;
  const move = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    el.style.setProperty('--mx', `${x}px`);
    el.style.setProperty('--my', `${y}px`);
    if (live) {
      ry.set((x / r.width - 0.5) * tilt);
      rx.set(-(y / r.height - 0.5) * tilt);
    }
  };
  const leave = () => {
    rx.set(0);
    ry.set(0);
  };
  return (
    <motion.div
      ref={ref}
      onPointerMove={move}
      onPointerLeave={leave}
      style={{ ...(style as MotionStyle), ...(live ? { rotateX: rx, rotateY: ry, transformPerspective: 1000 } : {}) }}
      className={`group/spot relative ${className}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] rounded-[inherit] opacity-0 mix-blend-screen transition-opacity duration-300 group-hover/spot:opacity-100"
        style={{ background: 'radial-gradient(380px circle at var(--mx, 50%) var(--my, 50%), rgb(140 90 255 / 0.18), transparent 55%)' }}
      />
      {children}
    </motion.div>
  );
};

/* ---------------------------------------------------------------- openers */

/** Section opener: kanji + its English meaning, then the heading. They brush and rise in on scroll. */
export const Opener: React.FC<{
  kanji: string;
  meaning: string;
  id: string;
  title: React.ReactNode;
  lead?: React.ReactNode;
  center?: boolean;
  className?: string;
}> = ({ kanji, meaning, id, title, lead, center, className = '' }) => (
  <header className={`${center ? 'mx-auto text-center' : ''} max-w-4xl ${className}`}>
    <motion.p
      className={`flex items-center gap-3 text-[14px] text-steel/70 ${center ? 'justify-center' : ''}`}
      initial="hidden"
      whileInView="shown"
      viewport={VIEW}
    >
      {/* The kanji is brushed on from left to right */}
      <motion.span
        className="si-jp text-[20px] text-samurai"
        lang="ja"
        variants={{ hidden: { clipPath: 'inset(0 100% 0 0)', opacity: 0.4 }, shown: { clipPath: 'inset(0 0% 0 0)', opacity: 1, transition: { duration: 0.9, ease: EASE } } }}
      >
        {kanji}
      </motion.span>
      <motion.span variants={{ hidden: { opacity: 0, x: -8 }, shown: { opacity: 1, x: 0, transition: { duration: 0.6, delay: 0.35, ease: EASE } } }}>{meaning}</motion.span>
    </motion.p>
    <h2 id={id} className="si-d si-l mt-5 text-paper">
      {typeof title === 'string' ? <Words text={title} delay={0.1} /> : <Reveal as="span" className="block">{title}</Reveal>}
    </h2>
    {lead && (
      <Reveal as="p" delay={0.3} y={14} className={`si-body si-dim mt-6 max-w-[58ch] ${center ? 'mx-auto' : ''}`}>
        {lead}
      </Reveal>
    )}
  </header>
);

export const Tag: React.FC<{ children: React.ReactNode; tone?: 'violet' | 'plain' | 'muted' }> = ({ children, tone = 'plain' }) => {
  const tones = {
    violet: 'bg-samurai/15 text-[#d3c4fd] ring-samurai/40',
    plain: 'bg-white/[0.06] text-steel ring-white/15',
    muted: 'bg-transparent text-steel/70 ring-white/15',
  };
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium leading-none ring-1 ring-inset ${tones[tone]}`}>
      {children}
    </span>
  );
};
