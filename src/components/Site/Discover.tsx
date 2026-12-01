import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionValue, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { Check, Plus, X as XIcon } from 'lucide-react';
import { MANIFESTO, RADAR_POOL, RADAR_SUGGESTIONS, RadarPost } from './content';
import { Opener, Tag, Wrap } from './kit';

/* ================================================================== */
/* Manifesto — words light up as you scroll                            */
/* ================================================================== */

const Word: React.FC<{ word: string; progress: MotionValue<number>; range: [number, number] }> = ({ word, progress, range }) => {
  const opacity = useTransform(progress, range, [0.5, 1]);
  return (
    <motion.span style={{ opacity }} className="inline">
      {word}{' '}
    </motion.span>
  );
};

/** Fragments of the kinds of threads SocialSamurai looks for, drifting at three depths. */
const DRIFT = [
  { text: 'any recommendations for…', x: '6%', y: '12%', depth: 0 },
  { text: 'alternative to', x: '72%', y: '8%', depth: 1 },
  { text: 'is there a tool that', x: '58%', y: '62%', depth: 2 },
  { text: 'what do you use for', x: '14%', y: '70%', depth: 1 },
  { text: 'tired of doing this by hand', x: '80%', y: '40%', depth: 0 },
  { text: 'switching from', x: '36%', y: '88%', depth: 2 },
];

const Fragment: React.FC<{ f: (typeof DRIFT)[number]; progress: MotionValue<number> }> = ({ f, progress }) => {
  const span = [60, 120, 200][f.depth];
  const y = useTransform(progress, (v) => (0.5 - v) * span);
  return (
    <motion.span
      style={{ y, left: f.x, top: f.y, fontSize: [13, 15, 18][f.depth] }}
      className={`absolute whitespace-nowrap rounded-full px-3 py-1 ring-1 ring-white/[0.07] ${['text-steel/20 blur-[1.5px]', 'text-steel/25 blur-[0.5px]', 'text-steel/35'][f.depth]}`}
    >
      {f.text}
    </motion.span>
  );
};

export const Manifesto: React.FC = () => {
  const ref = useRef<HTMLParagraphElement>(null);
  const section = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.85', 'end 0.5'] });
  const { scrollYProgress: pass } = useScroll({ target: section, offset: ['start end', 'end start'] });
  const words = MANIFESTO.split(' ');
  return (
    <section ref={section} aria-labelledby="manifesto-h" className="relative overflow-hidden py-28 sm:py-40">
      {!reduce && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden md:block">
          {DRIFT.map((f) => (
            <Fragment key={f.text} f={f} progress={pass} />
          ))}
        </div>
      )}
      <Wrap className="relative">
        <h2 id="manifesto-h" className="flex items-center gap-3 text-[14px] text-steel/70">
          <span className="si-jp text-[20px] text-samurai" lang="ja">
            聞
          </span>
          Your customers are already talking.
        </h2>
        <p className="si-d mt-8 max-w-[18ch] text-[clamp(2.2rem,1.2rem+4vw,5rem)] leading-[1] text-paper">Are you part of the conversation?</p>
        <p ref={ref} className="si-d-med mt-10 max-w-[34ch] text-[clamp(1.25rem,0.9rem+1.4vw,2.2rem)] leading-[1.25] text-paper">
          {reduce
            ? MANIFESTO
            : words.map((w, i) => <Word key={i} word={w} progress={scrollYProgress} range={[i / words.length, (i + 1) / words.length]} />)}
        </p>
      </Wrap>
    </section>
  );
};

/* ================================================================== */
/* Radar — a live, client-side demo with sample conversations          */
/* ================================================================== */

function scorePost(p: RadarPost, kws: string[]) {
  const hay = (p.text + ' ' + p.tags.join(' ')).toLowerCase();
  const matched = kws.filter((k) => hay.includes(k.toLowerCase().trim()));
  const score = matched.length ? Math.min(98, p.base + 14 * matched.length) : Math.max(12, p.base - 34);
  return { score, matched };
}

export const Radar: React.FC = () => {
  const [kws, setKws] = useState<string[]>(['recommendations', 'alternative to']);
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState<string>('a');

  const ranked = useMemo(
    () =>
      RADAR_POOL.map((p) => ({ p, ...scorePost(p, kws) })).sort((a, b) => b.score - a.score),
    [kws]
  );
  const current = ranked.find((r) => r.p.id === selected) ?? ranked[0];

  const add = (k: string) => {
    const v = k.trim().toLowerCase();
    if (!v || kws.includes(v) || kws.length >= 6) return;
    setKws([...kws, v]);
  };

  return (
    <section id="features" aria-labelledby="radar-h" className="relative border-t si-line py-28 sm:py-36">
      <Wrap>
        <Opener
          kanji="探"
          meaning="Search"
          id="radar-h"
          title="Type what your customers say."
          lead="Add the phrases people use when they need something like your product. SocialSamurai ranks the conversations by how worth joining they are, and tells you why."
        />

        <div className="mt-14 grid gap-6 lg:grid-cols-[1.15fr_1fr]">
          {/* Left: keywords + ranked feed */}
          <div className="rounded-[28px] bg-charcoal p-5 ring-1 ring-white/[0.06] sm:p-7">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                add(draft);
                setDraft('');
              }}
              className="flex flex-wrap items-center gap-2 rounded-2xl bg-black/50 p-2 ring-1 ring-white/10 focus-within:ring-samurai/60"
            >
              {kws.map((k) => (
                <span key={k} className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] py-1.5 pl-3 pr-1.5 text-[13.5px] text-paper">
                  {k}
                  <button
                    type="button"
                    onClick={() => setKws(kws.filter((x) => x !== k))}
                    aria-label={`Remove ${k}`}
                    className="flex h-5 w-5 items-center justify-center rounded-full text-steel/70 hover:bg-white/10 hover:text-paper"
                  >
                    <XIcon className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              ))}
              <label htmlFor="radar-input" className="sr-only">
                Add a keyword
              </label>
              <input
                id="radar-input"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={kws.length >= 6 ? 'Up to 6 keywords' : 'Add a phrase and press Enter'}
                disabled={kws.length >= 6}
                className="min-w-[10rem] flex-1 bg-transparent px-2 py-1.5 text-[14.5px] text-paper placeholder:text-steel/45 focus:outline-none"
              />
            </form>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {RADAR_SUGGESTIONS.filter((s) => !kws.includes(s)).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => add(s)}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] text-steel/70 ring-1 ring-white/12 transition-colors hover:text-paper hover:ring-white/30"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  {s}
                </button>
              ))}
            </div>

            <ul className="mt-6 space-y-2" aria-label="Ranked conversations">
              {ranked.map(({ p, score, matched }) => {
                const on = current.p.id === p.id;
                const weak = matched.length === 0;
                return (
                  <motion.li key={p.id} layout transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
                    <button
                      type="button"
                      onClick={() => setSelected(p.id)}
                      aria-pressed={on}
                      className={`grid w-full grid-cols-[3.25rem_1fr] items-start gap-4 rounded-2xl p-3.5 text-left transition-[background-color,opacity] ${
                        on ? 'bg-white/[0.07] ring-1 ring-samurai/50' : 'hover:bg-white/[0.035]'
                      }`}
                    >
                      <span className="flex flex-col items-center">
                        <span className={`si-d text-[24px] tabular-nums ${weak && !on ? 'text-steel/70' : 'text-paper'}`}>{score}</span>
                        <span className="mt-1 h-1 w-9 overflow-hidden rounded-full bg-white/10">
                          <span className="block h-full rounded-full bg-samurai" style={{ width: `${score}%` }} />
                        </span>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[12.5px] text-steel/70">
                          {p.platform} · {p.where} · {p.age} ago
                        </span>
                        <span className={`mt-1 block text-[14px] leading-relaxed line-clamp-2 ${weak && !on ? 'text-steel/75' : 'text-paper/90'}`}>{p.text}</span>
                      </span>
                    </button>
                  </motion.li>
                );
              })}
            </ul>
          </div>

          {/* Right: why + draft */}
          <div className="rounded-[28px] p-5 ring-1 ring-white/[0.1] sm:p-7" aria-live="polite">
            <AnimatePresence mode="wait">
              <motion.div
                key={current.p.id + current.score}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25 }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Tag tone="violet">{current.p.intent}</Tag>
                  {current.matched.map((m) => (
                    <Tag key={m} tone="muted">
                      matches “{m}”
                    </Tag>
                  ))}
                </div>
                <p className="mt-5 text-[15.5px] leading-relaxed text-paper">{current.p.text}</p>
                <div className="mt-6 border-t si-line pt-5">
                  <p className="text-[13px] font-medium text-steel/80">Why it’s worth joining</p>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-steel/80">
                    {current.matched.length ? current.p.why : 'None of your phrases appear here, so it ranks low. Add a matching phrase to see it rise.'}
                  </p>
                </div>
                <div className="mt-6 rounded-2xl bg-charcoal p-4">
                  <p className="text-[13px] font-medium text-steel/80">Suggested reply</p>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-paper/90">{current.p.draft}</p>
                  <p className="mt-4 flex items-center gap-2 text-[12.5px] text-steel/65">
                    <Check className="h-3.5 w-3.5 text-samurai" aria-hidden="true" />
                    Waits for your approval. This demo never posts.
                  </p>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
        <p className="mt-5 text-[13px] text-steel/60">Sample conversations, written for this demo. Scores are illustrative.</p>
      </Wrap>
    </section>
  );
};
