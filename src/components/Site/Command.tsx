import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { ArrowRight, Check } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ART, CAPABILITIES, FAQS, NAV, PERSONALITIES, PERSONALITY_PROMPT, PRICING, STATUS } from './content';
import { CountUp, Logo, Opener, Reveal, Spotlight, Tag, Words, Wrap } from './kit';
import { ramp, useMagnetic } from './motion';
import { openCookieSettings } from '../../lib/consent';
import { RoninCanvas } from './ronin/RoninCanvas';
import { detectTier } from './ronin/capability';
import { SPIRITS } from './ronin/spirits';

/* ================================================================== */
/* Personalities — six banners; the chosen one unfurls                 */
/* ================================================================== */

/** Each personality's own Ronin portrait (public/brand/ronins): 1254 px, 640 px and a 192 px face crop. */
const Portrait: React.FC<{ k: string; className?: string; sizes: string; style?: React.CSSProperties }> = ({ k, className = '', sizes, style }) => (
  <img
    src={`/brand/ronins/${k}-640.webp`}
    srcSet={`/brand/ronins/${k}-640.webp 640w, /brand/ronins/${k}.webp 1254w`}
    sizes={sizes}
    alt=""
    width={640}
    height={640}
    loading="lazy"
    decoding="async"
    style={style}
    className={className}
  />
);

export const Personalities: React.FC = () => {
  const [active, setActive] = useState(1);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const reduce = !!useReducedMotion();

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = PERSONALITIES.length;
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i - 1 + n) % n : -1;
    if (next >= 0) {
      e.preventDefault();
      setActive(next);
      refs.current[next]?.focus();
    }
  };

  return (
    <section id="personalities" aria-labelledby="pers-h" className="relative border-t si-line py-28 sm:py-36">
      <Wrap>
        <Opener
          kanji="侍"
          meaning="Samurai"
          id="pers-h"
          title="Six Samurai. Six ways to show up."
          lead="Each personality is a strategy for joining a conversation, and a Ronin with its own fire. Choose one for your brand — every reply can still be re-toned."
        />

        <Reveal delay={0.15} className="mt-8 rounded-2xl bg-charcoal/70 p-4 text-[14.5px] leading-relaxed text-steel/80 ring-1 ring-white/[0.06] sm:max-w-[70ch]">
          <span className="text-steel/60">The same post, answered six ways:</span> “{PERSONALITY_PROMPT}”
        </Reveal>

        <div className="mt-8 flex flex-col gap-2 lg:h-[560px] lg:flex-row" role="group" aria-label="Samurai personalities">
          {PERSONALITIES.map((p, i) => {
            const on = i === active;
            const spirit = SPIRITS[p.key] ?? SPIRITS.hunter;
            return (
              <motion.div
                key={p.key}
                layout
                transition={{ type: 'spring', stiffness: 260, damping: 32 }}
                style={{ boxShadow: on ? `inset 0 0 0 1px ${spirit.color}88, 0 30px 90px -40px ${spirit.color}aa` : undefined }}
                className={`group relative overflow-hidden rounded-[24px] bg-[#070709] ${on ? 'lg:flex-[5]' : 'ring-1 ring-white/[0.07] lg:flex-[1]'}`}
              >
                {/* Desktop: the Ronin fills a closed card; an open card holds him on the right, slowly breathing */}
                <div aria-hidden="true" className="absolute inset-0 hidden overflow-hidden lg:block">
                  <motion.div
                    className="absolute inset-0"
                    style={{ transformOrigin: '75% 40%' }}
                    animate={on && !reduce ? { scale: [1, 1.045, 1] } : { scale: 1 }}
                    transition={on && !reduce ? { duration: 16, ease: 'easeInOut', repeat: Infinity } : { duration: 0.6 }}
                  >
                    <Portrait
                      k={p.key}
                      sizes={on ? '(min-width: 1024px) 560px, 100vw' : '(min-width: 1024px) 120px, 100vw'}
                      // Open: square, pushed past the right edge so his face clears the text on the left
                      className={`absolute inset-y-0 h-full object-cover transition-opacity duration-700 ${
                        on ? '-right-[18%] aspect-square w-auto opacity-100 [mask-image:linear-gradient(90deg,transparent,black_30%)]' : 'right-0 w-full opacity-35 group-hover:opacity-60'
                      }`}
                    />
                  </motion.div>
                  <div
                    className={`absolute inset-0 ${
                      on ? 'bg-[linear-gradient(90deg,rgb(5_5_5/0.92)_0%,rgb(5_5_5/0.7)_32%,rgb(5_5_5/0)_58%),linear-gradient(0deg,rgb(5_5_5/0.85)_0%,rgb(5_5_5/0)_30%)]' : 'bg-gradient-to-b from-black/40 to-black/80'
                    }`}
                  />
                </div>

                <button
                  ref={(el) => {
                    refs.current[i] = el;
                  }}
                  id={`pt-${p.key}`}
                  aria-expanded={on}
                  aria-controls={`pp-${p.key}`}
                  onClick={() => setActive(i)}
                  onKeyDown={(e) => onKey(e, i)}
                  className="relative flex w-full items-center gap-4 p-3 text-left lg:h-full lg:flex-col lg:items-stretch lg:p-0"
                >
                  {/* Phones and tablets: a small portrait of the spirit */}
                  <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl lg:hidden" aria-hidden="true">
                    <img src={p.image} alt="" width={56} height={56} loading="lazy" className={`h-full w-full object-cover ${on ? '' : 'opacity-70'}`} />
                  </span>
                  <span className="lg:relative lg:z-10 lg:mt-auto lg:p-5">
                    <span className={`si-d block text-[22px] ${on ? 'text-paper' : 'text-steel/80'} ${!on ? 'lg:[writing-mode:vertical-rl] lg:rotate-180' : ''}`}>
                      {p.name}
                    </span>
                    <span className={`mt-1 block text-[13px] text-steel/70 ${!on ? 'lg:hidden' : ''}`}>
                      {p.stance}
                      <span className="mx-1.5 text-steel/40">·</span>
                      <span style={{ color: spirit.color }}>{spiritName(p.key)}</span>
                    </span>
                  </span>
                </button>

                <AnimatePresence initial={false}>
                  {on && (
                    <motion.div
                      id={`pp-${p.key}`}
                      role="region"
                      aria-labelledby={`pt-${p.key}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1, transition: { delay: 0.15 } }}
                      exit={{ opacity: 0, transition: { duration: 0.1 } }}
                      className="px-4 pb-5 lg:absolute lg:left-0 lg:top-0 lg:z-10 lg:w-[58%] lg:p-7"
                    >
                      {/* Phones and tablets: the Ronin as a banner */}
                      <div aria-hidden="true" className="relative mb-5 h-56 overflow-hidden rounded-2xl sm:h-72 lg:hidden">
                        <Portrait k={p.key} sizes="100vw" className="h-full w-full object-cover object-[50%_28%]" />
                        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black/60" />
                      </div>
                      <p className="max-w-[46ch] text-[14.5px] leading-relaxed text-steel/85">{p.description}</p>
                      <blockquote
                        className="si-d-med mt-4 max-w-[34ch] border-l-2 pl-4 text-[clamp(1.02rem,0.9rem+0.4vw,1.22rem)] leading-snug text-paper"
                        style={{ borderColor: spirit.color }}
                      >
                        {p.sample}
                      </blockquote>
                      <p className="mt-4 text-[12.5px] text-steel/60">Example reply, written to show this style.</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </div>
      </Wrap>
    </section>
  );
};

/** The spirit's element, shown next to each personality's stance. */
const spiritName = (key: string) =>
  ({ strategist: 'Ice', hunter: 'Void', creator: 'Bloom', warrior: 'Blood fire', sensei: 'Gold', ronin: 'Moonlight' })[key] ?? 'Void';

/* ================================================================== */
/* Approval — what the Samurai does vs. what you decide                */
/* ================================================================== */

const DOES = ['Finds the conversations', 'Scores and explains each one', 'Drafts a reply in your voice', 'Prepares posts and alerts on a schedule'];
const DECIDE = ['Which conversations to join', 'Every word of every reply', 'The tone, and when to regenerate', 'Whether anything is published at all'];

/** The two sides slide in from either edge as you scroll, and meet at the mark. */
export const Approval: React.FC = () => {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = !!useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.95', 'center 0.6'] });
  const left = useTransform(scrollYProgress, ramp([0, 1], reduce ? [0, 0] : [-80, 0]));
  const right = useTransform(scrollYProgress, ramp([0, 1], reduce ? [0, 0] : [80, 0]));
  const fade = useTransform(scrollYProgress, ramp([0, 0.7], [reduce ? 1 : 0.1, 1]));
  const draw = useTransform(scrollYProgress, ramp([0.35, 1], [reduce ? 1 : 0, 1]));
  const spin = useTransform(scrollYProgress, ramp([0.35, 1], [reduce ? 0 : -90, 0]));
  return (
    <section id="approval" aria-labelledby="appr-h" className="relative border-t si-line bg-graphite py-28 sm:py-36">
      <Wrap>
        <Opener
          center
          kanji="判"
          meaning="Judgement"
          id="appr-h"
          title="The AI draws. You decide."
          lead="SocialSamurai assists — it never posts on its own. Every reply and every post is a draft until you approve it."
        />
        <div ref={ref} className="mx-auto mt-16 grid max-w-5xl items-stretch gap-6 md:grid-cols-[1fr_auto_1fr]">
          <motion.div style={{ x: left, opacity: fade }}>
            <Spotlight tilt={5} className="h-full rounded-[28px] p-7 ring-1 ring-white/[0.1] sm:p-9">
              <h3 className="si-d text-[20px] text-steel/80">SocialSamurai</h3>
              <ul className="mt-6 space-y-4">
                {DOES.map((d, i) => (
                  <Reveal as="li" key={d} delay={0.15 + i * 0.09} y={10} className="flex items-center gap-3 text-[16.5px] text-steel/80">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-samurai shadow-[0_0_10px_rgb(118_40_255/0.8)]" aria-hidden="true" />
                    {d}
                  </Reveal>
                ))}
              </ul>
            </Spotlight>
          </motion.div>
          <div aria-hidden="true" className="flex items-center justify-center md:flex-col">
            <motion.span style={{ scale: draw }} className="h-px w-16 bg-gradient-to-r from-transparent to-samurai md:h-16 md:w-px md:bg-gradient-to-b" />
            <motion.img style={{ opacity: draw, rotate: spin }} src={ART.mark} alt="" width={48} height={54} className="mx-3 h-12 w-auto md:mx-0 md:my-3" />
            <motion.span style={{ scale: draw }} className="h-px w-16 bg-gradient-to-l from-transparent to-samurai md:h-16 md:w-px md:bg-gradient-to-t" />
          </div>
          <motion.div style={{ x: right, opacity: fade }}>
            <Spotlight tilt={5} className="h-full rounded-[28px] bg-paper p-7 text-black sm:p-9">
              <h3 className="si-d text-[20px]">You</h3>
              <ul className="mt-6 space-y-4">
                {DECIDE.map((d, i) => (
                  <Reveal as="li" key={d} delay={0.25 + i * 0.09} y={10} className="flex items-center gap-3 text-[16.5px] font-medium">
                    <Check className="h-4 w-4 shrink-0 text-samurai" strokeWidth={3} aria-hidden="true" />
                    {d}
                  </Reveal>
                ))}
              </ul>
            </Spotlight>
          </motion.div>
        </div>
      </Wrap>
    </section>
  );
};

/* ================================================================== */
/* Spec sheet — every capability with its honest status                */
/* ================================================================== */

const statusTone = { Live: 'violet', Preview: 'plain', Prototype: 'muted' } as const;

export const SpecSheet: React.FC = () => (
  <section aria-labelledby="spec-h" className="relative border-t si-line py-28 sm:py-36">
    <Wrap className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr]">
      <div className="lg:sticky lg:top-28 lg:self-start">
        <Opener kanji="具" meaning="Equipment" id="spec-h" title="Everything in the kit." />
        <ul className="mt-8 space-y-3 text-[14px] text-steel/75" aria-label="Status key">
          <li className="flex items-center gap-3">
            <Tag tone="violet">Preview</Tag> Try it today with sample data.
          </li>
          <li className="flex items-center gap-3">
            <Tag tone="plain">Prototype</Tag> Early version; details will change.
          </li>
          <li className="flex items-center gap-3">
            <Tag tone="muted">In development</Tag> Being built now.
          </li>
        </ul>
      </div>
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">SocialSamurai capabilities and their status</caption>
        <thead>
          <tr className="border-b si-line text-[13px] text-steel/60">
            <th scope="col" className="pb-3 pr-4 font-medium">Capability</th>
            <th scope="col" className="hidden pb-3 pr-4 font-medium sm:table-cell">What it does</th>
            <th scope="col" className="pb-3 text-right font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {CAPABILITIES.map((c, i) => (
            <motion.tr
              key={c.name}
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '0px 0px -8% 0px' }}
              transition={{ duration: 0.6, delay: Math.min(i, 8) * 0.05, ease: [0.22, 1, 0.36, 1] }}
              className="group border-b si-line align-top transition-colors hover:bg-white/[0.025]"
            >
              <th scope="row" className="py-5 pr-4 font-normal">
                <span className="si-d-med block text-[17px] text-paper transition-transform duration-300 group-hover:translate-x-1">{c.name}</span>
                <span className="mt-1 block text-[14px] leading-relaxed text-steel/70 sm:hidden">{c.does}</span>
              </th>
              <td className="hidden py-5 pr-4 text-[15px] leading-relaxed text-steel/75 sm:table-cell">{c.does}</td>
              <td className="py-5 text-right">
                <Tag tone={statusTone[c.status]}>{c.status}</Tag>
              </td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </Wrap>
  </section>
);

/* ================================================================== */
/* Arena                                                               */
/* ================================================================== */

const ArenaPreview = lazy(() => import('../Battle/ArenaPreview'));

/**
 * The Arena teaser: a live duel (the real game engine, AI against AI) and a 60 that counts down
 * as you scroll past.
 */
export const Arena: React.FC = () => {
  const { enterApp } = useApp();
  const section = useRef<HTMLElement>(null);
  const cta = useMagnetic<HTMLButtonElement>();
  const { scrollYProgress } = useScroll({ target: section, offset: ['start end', 'end start'] });
  const [sec, setSec] = useState(60);
  useMotionValueEvent(scrollYProgress, 'change', (v) => setSec(Math.round(60 - ramp([0.2, 0.8], [0, 60])(v))));
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <section ref={section} id="arena" aria-labelledby="arena-h" className="relative overflow-hidden border-t si-line py-28 sm:py-36">
      <Wrap className="grid items-center gap-12 lg:grid-cols-[1.15fr_1fr]">
        <div className="relative">
          <p aria-hidden="true" className="si-d si-outline pointer-events-none absolute -left-2 -top-24 select-none text-[clamp(8rem,5rem+12vw,17rem)] leading-[0.8] tabular-nums opacity-60 sm:-top-32">
            {String(sec).padStart(2, '0')}
          </p>
          <Reveal y={30}>
            <Spotlight tilt={5} className="rounded-[24px]">
              <div className="relative aspect-video overflow-hidden rounded-[24px] bg-[#05040a] shadow-[0_40px_120px_-50px_rgb(118_40_255/0.7)] ring-1 ring-white/10">
                {near && (
                  <Suspense fallback={null}>
                    <ArenaPreview />
                  </Suspense>
                )}
                <span className="absolute left-3 top-3 z-[2] inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[11.5px] text-white/85 ring-1 ring-white/15 backdrop-blur">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#ff4d5e]" aria-hidden="true" />
                  Live preview · AI vs AI
                </span>
              </div>
            </Spotlight>
          </Reveal>
        </div>
        <div>
          <Opener
            kanji="道場"
            meaning="Dojo"
            id="arena-h"
            title="Sixty seconds in the Arena."
            lead="A short daily challenge that rewards consistency — the habit that actually grows an audience. Win rounds, earn credits, spend them on your real work."
          />
          <ul className="mt-8 flex flex-wrap gap-2">
            {['60-second battles', 'Daily credits', 'Progression and rewards'].map((t) => (
              <li key={t}>
                <Tag tone="plain">{t}</Tag>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-[14px] text-steel/65">Three opponents, parries, dodges and a finishing draw. Early prototype — rules and rewards are still being designed.</p>
          <motion.button ref={cta.ref} style={cta.style} type="button" onClick={() => enterApp('arena')} className="si-btn si-btn-ghost group mt-8">
            Enter the Arena prototype
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </motion.button>
        </div>
      </Wrap>
    </section>
  );
};

/* ================================================================== */
/* Pricing                                                             */
/* ================================================================== */

export const Pricing: React.FC = () => {
  const { enterApp } = useApp();
  const cta = useMagnetic<HTMLButtonElement>();
  const [yearly, setYearly] = useState(true);
  const save = Math.round((1 - PRICING.yearly / (PRICING.monthly * 12)) * 100);
  const price = yearly ? PRICING.yearly : PRICING.monthly;

  return (
    <section id="pricing" aria-labelledby="price-h" className="relative overflow-hidden border-t si-line py-28 sm:py-36">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[520px] w-[720px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(91_33_182/0.32),transparent)] blur-2xl"
      />
      <Wrap className="relative text-center">
        <Opener center kanji="価" meaning="Price" id="price-h" title="One plan. Everything in it." />

        <div className="mt-10 inline-flex items-center gap-4 text-[15px]">
          <span className={yearly ? 'text-steel/60' : 'text-paper'}>Monthly</span>
          <button
            type="button"
            role="switch"
            aria-checked={yearly}
            aria-label="Bill yearly"
            onClick={() => setYearly((v) => !v)}
            className={`relative h-8 w-14 rounded-full transition-colors ${yearly ? 'bg-samurai' : 'bg-white/15'}`}
          >
            <motion.span
              layout
              transition={{ type: 'spring', stiffness: 500, damping: 34 }}
              className={`absolute top-1 h-6 w-6 rounded-full bg-white ${yearly ? 'right-1' : 'left-1'}`}
            />
          </button>
          <span className={yearly ? 'text-paper' : 'text-steel/60'}>
            Yearly <span className="text-[#d3c4fd]">· save {save}%</span>
          </span>
        </div>

        <div className="mt-10" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={price}
              initial={{ opacity: 0, filter: 'blur(8px)' }}
              animate={{ opacity: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, filter: 'blur(8px)' }}
              transition={{ duration: 0.3 }}
              className="si-d text-[clamp(5rem,3rem+9vw,10rem)] leading-none text-paper"
            >
              {PRICING.currency}
              <CountUp to={price} duration={0.9} />
            </motion.p>
          </AnimatePresence>
          <p className="mt-3 text-[16px] text-steel/75">
            {yearly
              ? `per year — ${PRICING.currency}${(PRICING.yearly / 12).toFixed(2)} a month`
              : `per month — or ${PRICING.currency}${PRICING.yearly} billed yearly`}
          </p>
        </div>

        <p className="mx-auto mt-8 max-w-[52ch] text-[15.5px] leading-relaxed text-steel/80">
          The full SocialSamurai workspace for Reddit, X and Bluesky: discovery, scoring, Reply Studio, personalities, analytics and the Arena.
        </p>

        <motion.button ref={cta.ref} style={cta.style} type="button" onClick={() => enterApp('signup')} className="si-btn si-btn-primary group mt-10">
          Start your journey
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </motion.button>
        <p className="mx-auto mt-6 max-w-[54ch] text-[13px] leading-relaxed text-steel/60">{PRICING.note}</p>
      </Wrap>
    </section>
  );
};

/* ================================================================== */
/* FAQ — all answers open, two columns                                 */
/* ================================================================== */

export const Faq: React.FC = () => (
  <section id="resources" aria-labelledby="faq-h" className="relative border-t si-line py-28 sm:py-36">
    <Wrap>
      <Opener kanji="問" meaning="Questions" id="faq-h" title="Asked and answered." lead={STATUS.long} />
      <dl className="mt-16 grid gap-x-16 gap-y-12 md:grid-cols-2">
        {FAQS.map((f, i) => (
          <Reveal key={f.q} delay={(i % 2) * 0.1 + Math.floor(i / 2) * 0.04} className="border-l border-white/[0.08] pl-5 transition-colors duration-300 hover:border-samurai">
            <dt className="si-d-med text-[19px] leading-snug text-paper">{f.q}</dt>
            <dd className="mt-3 max-w-[54ch] text-[15.5px] leading-relaxed text-steel/75">{f.a}</dd>
          </Reveal>
        ))}
      </dl>
    </Wrap>
  </section>
);

/* ================================================================== */
/* Final call                                                          */
/* ================================================================== */

/**
 * The closing scene: the Ronin returns. Hovering or focusing the CTA lifts his katana back out of
 * its scabbard into the foreground. Devices that can't run 3D get the artwork.
 */
export const FinalCall: React.FC = () => {
  const { enterApp } = useApp();
  const cta = useMagnetic<HTMLButtonElement>(0.3, 14);
  const reduce = !!useReducedMotion();
  const [tier] = useState(detectTier);
  const [ready, setReady] = useState(false);
  const art = (
    <div className="relative mx-auto h-[300px] w-[340px] sm:h-[380px] sm:w-[440px]">
      <div className="si-ember absolute inset-[15%] rounded-full bg-[radial-gradient(closest-side,rgb(118_40_255/0.45),transparent)] blur-2xl" />
      <img
        src={ART.samuraiSmall}
        alt=""
        width={640}
        height={612}
        loading="lazy"
        className="relative h-full w-full object-cover object-[52%_6%] [mask-image:radial-gradient(ellipse_50%_58%_at_50%_42%,#000_45%,transparent_100%)]"
      />
    </div>
  );
  const threeD = tier !== 'static';
  return (
    <section aria-labelledby="final-h" className="relative isolate overflow-hidden border-t si-line py-28 text-center sm:py-36">
      {threeD ? (
        <div aria-hidden="true" className="relative mx-auto -mt-16 h-[min(62svh,560px)] w-full max-w-[900px]">
          <RoninCanvas tier={tier as 'high' | 'lite'} shot="finale" reducedMotion={reduce} ready={ready} modelUrl={ART.roninModel} artUrl={tier === 'high' ? ART.samuraiHq : ART.samurai} className="absolute inset-0" fallback={art} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-b from-transparent to-[#050505]" />
        </div>
      ) : (
        <div aria-hidden="true">{art}</div>
      )}
      <Wrap className="relative z-10">
        <h2 id="final-h" className="si-d si-l mx-auto -mt-10 max-w-[16ch] text-paper">
          <Words text="Your next conversation starts here." stagger={0.07} />
        </h2>
        <Reveal as="p" delay={0.35} y={14} className="si-body si-dim mx-auto mt-6 max-w-[46ch]">
          Find the conversations worth joining, and reply with something worth reading — with you approving every word.
        </Reveal>
        <motion.button
          ref={cta.ref}
          style={cta.style}
          type="button"
          onClick={() => enterApp('signup')}
          onPointerEnter={() => setReady(true)}
          onPointerLeave={() => setReady(false)}
          onFocus={() => setReady(true)}
          onBlur={() => setReady(false)}
          className="si-btn si-btn-primary group mt-10"
        >
          Enter the Dojo
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </motion.button>
      </Wrap>
    </section>
  );
};

/* ================================================================== */
/* Footer                                                              */
/* ================================================================== */

export const Footer: React.FC = () => {
  const { enterApp } = useApp();
  const link = 'text-[14.5px] text-steel/70 transition-colors hover:text-paper';
  return (
    <footer className="border-t si-line">
      <Wrap className="flex flex-col gap-12 py-16 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-sm">
          <Logo />
          <p className="mt-5 text-[14.5px] leading-relaxed text-steel/70">
            The AI-powered social command center for finding — and joining — the conversations that matter on Reddit, X and Bluesky.
          </p>
          <p className="si-jp mt-6 text-[15px] text-samurai" lang="ja">
            会話を支配する
            <span className="ml-3 font-sans text-[13px] font-normal text-steel/60" lang="en">
              Command the conversation
            </span>
          </p>
        </div>
        <div className="grid grid-cols-2 gap-10 sm:grid-cols-3">
          <nav aria-label="Product">
            <p className="text-[13px] font-semibold text-paper">Product</p>
            <ul className="mt-4 space-y-3">
              {NAV.filter((n) => n.id !== 'resources').map((n) => (
                <li key={n.id}>
                  <a href={`#${n.id}`} className={link}>
                    {n.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Resources">
            <p className="text-[13px] font-semibold text-paper">Resources</p>
            <ul className="mt-4 space-y-3">
              <li>
                <a href="#resources" className={link}>
                  Questions
                </a>
              </li>
              <li>
                <button type="button" onClick={() => enterApp('demo')} className={link}>
                  Interactive preview
                </button>
              </li>
              <li>
                <button type="button" onClick={() => enterApp('arena')} className={link}>
                  Arena prototype
                </button>
              </li>
            </ul>
          </nav>
          <div>
            <p className="text-[13px] font-semibold text-paper">Account</p>
            <ul className="mt-4 space-y-3">
              <li>
                <button type="button" onClick={() => enterApp('login')} className={link}>
                  Log in
                </button>
              </li>
              <li>
                <button type="button" onClick={() => enterApp('signup')} className={link}>
                  Get started
                </button>
              </li>
            </ul>
          </div>
        </div>
      </Wrap>
      <Wrap className="flex flex-col gap-2 border-t si-line py-6 text-[13px] text-steel/60 sm:flex-row sm:justify-between">
        <p>© {new Date().getFullYear()} SocialSamurai · {STATUS.short}</p>
        <p>
          <button type="button" onClick={openCookieSettings} className="underline decoration-white/25 underline-offset-4 hover:text-paper">
            Cookie settings
          </button>
          <span className="mx-2 text-steel/40">·</span>
          Privacy policy and terms will be published before public launch.
        </p>
      </Wrap>
    </footer>
  );
};
