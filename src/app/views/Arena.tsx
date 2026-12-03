import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, RotateCcw, Swords } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ArenaFight, Controls, type FightResult } from '../../components/Battle/ArenaFight';
import { KINDS, LADDER, type Kind } from '../../components/Battle/engine/moves';
import { drawPortrait } from '../../components/Battle/engine/render';
import { Btn, Card, PageHeader, Tag } from '../ui';
import { preferencesAllowed } from '../../lib/consent';

type Phase = 'lobby' | 'playing' | 'results';

const BEST_KEY = 'ss-arena-best';
const readBest = () => {
  try {
    return Number(localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    return 0;
  }
};

const TIPS: { title: string; body: string }[] = [
  { title: 'Read the glint', body: 'A white glint on an enemy blade means the blow is about to land. Guard — or tap guard right then to parry.' },
  { title: 'Red means dodge', body: 'A red glow can’t be blocked. Dodge through it with Shift, then punish the recovery.' },
  { title: 'Parry for openings', body: 'A parry staggers the attacker: your next hit lands at 1.5× and fills Focus fast.' },
  { title: 'Mind your stamina', body: 'Attacks, guarding and dodges all cost stamina. Out of breath, you can’t swing — step back and recover.' },
];

export const Arena: React.FC = () => {
  const { credits, creditsMax, earnCredits, setCurrentView, profile } = useApp();
  const [phase, setPhase] = useState<Phase>('lobby');
  const [result, setResult] = useState<(FightResult & { earned: number; best: boolean }) | null>(null);
  const [best, setBest] = useState(readBest);
  const [run, setRun] = useState(0);
  const name = profile.name?.trim().split(/\s+/)[0] || 'You';

  const start = () => {
    setRun((r) => r + 1);
    setPhase('playing');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Enter starts a round from the lobby or the results
  useEffect(() => {
    if (phase === 'playing') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === 'Enter' && (!t || t === document.body)) start();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase]);

  const finish = (r: FightResult) => {
    const earned = earnCredits(r.score);
    const isBest = r.score > best;
    if (isBest) {
      setBest(r.score);
      // Remembered on this device only with preferences consent
      if (preferencesAllowed()) try {
        localStorage.setItem(BEST_KEY, String(r.score));
      } catch {
        /* private mode */
      }
    }
    setResult({ ...r, earned, best: isBest });
    setPhase('results');
  };

  return (
    <div>
      <PageHeader
        title="Arena"
        lead="Sixty seconds, three opponents. A daily challenge that rewards showing up — and earns credits for AI actions."
        actions={<Tag tone="muted">Prototype</Tag>}
      />

      {phase === 'playing' && <ArenaFight key={run} playerName={name} onFinish={finish} onQuit={() => setPhase('lobby')} />}

      {phase === 'lobby' && (
        <div className="space-y-6">
          <Card className="relative overflow-hidden" pad={false}>
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_90%_at_85%_20%,rgb(118_40_255/0.28),transparent_60%)]" />
            <p aria-hidden="true" className="si-d si-outline pointer-events-none absolute -right-6 -top-14 select-none text-[15rem] leading-none opacity-50">
              60
            </p>
            <div className="relative grid gap-8 p-6 sm:p-9 lg:grid-cols-[1.1fr_1fr] lg:items-end">
              <div>
                <p className="text-[13px] text-steel/65">Today’s challenge</p>
                <h2 className="si-d-med mt-2 text-[clamp(1.7rem,1.3rem+1.4vw,2.5rem)] leading-tight text-paper">Beat three opponents before the clock runs out.</h2>
                <p className="mt-3 max-w-[52ch] text-[14.5px] leading-relaxed text-steel/70">
                  Every hit, parry and knockout scores. Win with time to spare for a bonus. Your score earns credits, up to today’s limit.
                </p>
                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <Btn variant="primary" onClick={start} className="h-11 px-6">
                    <Swords className="h-4 w-4" aria-hidden="true" /> Enter the Arena
                  </Btn>
                  <span className="text-[12.5px] text-steel/55">
                    or press <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-paper">Enter</kbd>
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Credits today" value={`${credits} / ${creditsMax}`}>
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-samurai" style={{ width: `${(credits / creditsMax) * 100}%` }} />
                  </div>
                </Stat>
                <Stat label="Your best" value={best ? best.toLocaleString() : '—'}>
                  <p className="mt-2 text-[12px] text-steel/55">{!best ? 'Play a round to set one' : preferencesAllowed() ? 'Saved on this device' : 'Kept for this visit (preferences cookies are off)'}</p>
                </Stat>
                {credits >= creditsMax && (
                  <p className="col-span-2 text-[12.5px] text-steel/60">You’ve earned today’s credits. Rounds still count for your best score.</p>
                )}
              </div>
            </div>
          </Card>

          <section aria-labelledby="opp-h">
            <h2 id="opp-h" className="mb-4 font-sans text-[15px] font-semibold text-paper">
              Your opponents
            </h2>
            <ol className="grid gap-3 sm:grid-cols-3">
              {LADDER.map((k, i) => (
                <OpponentCard key={k} kind={k} index={i} />
              ))}
            </ol>
          </section>

          <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
            <Card>
              <h2 className="font-sans text-[15px] font-semibold text-paper">Controls</h2>
              <Controls className="mt-4" />
              <p className="mt-4 text-[12.5px] text-steel/55">On a phone or tablet, on-screen buttons appear under the fight. Esc pauses.</p>
            </Card>
            <Card>
              <h2 className="font-sans text-[15px] font-semibold text-paper">How to win</h2>
              <ul className="mt-4 grid gap-4 sm:grid-cols-2">
                {TIPS.map((t) => (
                  <li key={t.title}>
                    <p className="text-[14px] font-medium text-paper">{t.title}</p>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-steel/65">{t.body}</p>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}

      <AnimatePresence>
        {phase === 'results' && result && (
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 220, damping: 26 }}>
            <Results result={result} onAgain={start} onDone={() => setCurrentView('dashboard')} onLobby={() => setPhase('lobby')} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const Stat: React.FC<{ label: string; value: string; children?: React.ReactNode }> = ({ label, value, children }) => (
  <div className="rounded-2xl bg-black/30 p-4 ring-1 ring-white/[0.07]">
    <p className="text-[12px] text-steel/60">{label}</p>
    <p className="si-d mt-1.5 text-[26px] tabular-nums leading-none text-paper">{value}</p>
    {children}
  </div>
);

const Portrait: React.FC<{ kind: Kind; className?: string }> = ({ kind, className }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => drawPortrait(c, kind, Math.min(2, window.devicePixelRatio || 1));
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [kind]);
  return <canvas ref={ref} aria-hidden="true" className={className} />;
};

const OpponentCard: React.FC<{ kind: Kind; index: number }> = ({ kind, index }) => {
  const k = KINDS[kind];
  return (
    <li className="group relative overflow-hidden rounded-2xl bg-charcoal ring-1 ring-white/[0.06] transition hover:ring-white/15">
      <div
        aria-hidden="true"
        className="absolute inset-0 opacity-60 transition-opacity group-hover:opacity-100"
        style={{ background: `radial-gradient(ellipse 80% 70% at 50% 35%, ${k.color}2e, transparent 70%)` }}
      />
      <Portrait kind={kind} className="relative mx-auto block h-44 w-full transition-transform duration-500 group-hover:scale-[1.04]" />
      <div className="relative border-t border-white/[0.06] p-4">
        <p className="text-[12px] text-steel/55">Round {index + 1}</p>
        <p className="mt-0.5 text-[16px] font-semibold text-paper">{k.name}</p>
        <p className="mt-1 text-[13px] leading-relaxed text-steel/65">{k.title}</p>
        <p className="mt-2 flex items-center gap-1.5 text-[12px] text-steel/50">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: k.color, boxShadow: `0 0 8px ${k.color}` }} />
          {k.hp} health{k.armor ? ' · armoured' : ''}
        </p>
      </div>
    </li>
  );
};

/** Counts up to a number, for the results screen. */
function useCountUp(to: number, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setV(to);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setV(Math.round(to * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return v;
}

const Results: React.FC<{ result: FightResult & { earned: number; best: boolean }; onAgain: () => void; onDone: () => void; onLobby: () => void }> = ({
  result,
  onAgain,
  onDone,
  onLobby,
}) => {
  const score = useCountUp(result.score);
  const s = result.stats;
  const headline = result.victory ? 'Victory' : result.timeLeft <= 0 ? 'Time’s up' : 'Defeated';
  const rows: [string, string][] = [
    ['Knockouts', `${s.kos} / ${LADDER.length}`],
    ['Longest combo', String(s.maxCombo)],
    ['Parries', String(s.parries)],
    ['Hits landed', String(s.hits)],
    ['Dodges', String(s.dodges)],
    ['Damage taken', String(s.damageTaken)],
  ];
  return (
    <Card className="relative mx-auto max-w-3xl overflow-hidden" pad={false}>
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 ${result.victory ? 'bg-[radial-gradient(ellipse_60%_60%_at_50%_0%,rgb(255_200_90/0.18),transparent_70%)]' : 'bg-[radial-gradient(ellipse_60%_60%_at_50%_0%,rgb(118_40_255/0.22),transparent_70%)]'}`}
      />
      <div className="relative p-7 text-center sm:p-10">
        <p className="text-[13px] uppercase tracking-[0.25em] text-steel/60">Round over</p>
        <h2 className={`si-d mt-2 text-[clamp(2.4rem,2rem+2vw,3.6rem)] leading-none ${result.victory ? 'text-[#ffd27a]' : 'text-paper'}`}>{headline}</h2>
        <p className="si-d mt-6 text-[clamp(3rem,2.4rem+3vw,4.6rem)] tabular-nums leading-none text-paper" aria-label={`${result.score} points`}>
          {score.toLocaleString()}
        </p>
        <p className="mt-2 text-[13px] text-steel/60">points</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {result.best && result.score > 0 && <Tag tone="ok">New best</Tag>}
          <Tag tone={result.earned > 0 ? 'violet' : 'muted'}>{result.earned > 0 ? `+${result.earned} credits` : 'Daily credits already earned'}</Tag>
          {result.victory && result.timeLeft > 0 && <Tag tone="plain">{result.timeLeft}s to spare</Tag>}
        </div>

        <dl className="mx-auto mt-8 grid max-w-xl grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/[0.06] text-left ring-1 ring-white/[0.06] sm:grid-cols-3">
          {rows.map(([k, v], i) => (
            <motion.div
              key={k}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25 + i * 0.06 }}
              className="bg-charcoal p-4"
            >
              <dt className="text-[12px] text-steel/55">{k}</dt>
              <dd className="mt-1 text-[20px] font-semibold tabular-nums text-paper">{v}</dd>
            </motion.div>
          ))}
        </dl>

        <div className="mt-9 flex flex-wrap justify-center gap-2">
          <Btn variant="primary" onClick={onAgain}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Fight again
          </Btn>
          <Btn variant="secondary" onClick={onLobby}>
            Arena lobby
          </Btn>
          <Btn variant="ghost" onClick={onDone}>
            Back to overview <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Btn>
        </div>
      </div>
    </Card>
  );
};
