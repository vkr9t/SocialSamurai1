/**
 * The Arena fight: the engine (engine/sim.ts) stepped at a fixed 60 steps a second, drawn by
 * engine/render.ts, with the HUD, round cards, pause, sound and touch controls in the DOM on top.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Maximize2, Minimize2, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { sounds } from '../../utils/audio';
import { KINDS, LADDER } from './engine/moves';
import { createMatch, secondsLeft, step, type Action, type GameEvent, type Match, type Stats } from './engine/sim';
import { createRenderer, VIEW_H, VIEW_W, type Renderer } from './engine/render';

export interface FightResult {
  score: number;
  victory: boolean;
  stats: Stats;
  timeLeft: number;
  round: number;
}

interface Props {
  playerName: string;
  onFinish: (result: FightResult) => void;
  onQuit: () => void;
}

interface Hud {
  hp: number;
  maxHp: number;
  stamina: number;
  focus: number;
  kunai: number;
  eHp: number;
  eMax: number;
  eName: string;
  eColor: string;
  time: number;
  round: number;
  combo: number;
  score: number;
}

interface Banner {
  id: number;
  kicker?: string;
  title: string;
  sub?: string;
  tone: 'plain' | 'red' | 'gold' | 'violet';
}

const STEP = 1 / 60;

const KEYS: Record<string, { hold?: 'left' | 'right' | 'block'; jump?: true; action?: Action; pause?: true }> = {
  a: { hold: 'left' },
  arrowleft: { hold: 'left' },
  d: { hold: 'right' },
  arrowright: { hold: 'right' },
  s: { hold: 'block' },
  arrowdown: { hold: 'block' },
  w: { jump: true },
  arrowup: { jump: true },
  ' ': { jump: true },
  j: { action: 'light' },
  k: { action: 'heavy' },
  l: { action: 'kick' },
  shift: { action: 'dodge' },
  i: { action: 'throw' },
  u: { action: 'focus' },
  escape: { pause: true },
  p: { pause: true },
};

function snapshot(m: Match): Hud {
  const e = m.enemy;
  return {
    hp: m.player.hp,
    maxHp: m.player.maxHp,
    stamina: m.player.stamina,
    focus: m.player.focus,
    kunai: m.player.kunai,
    eHp: e.hp,
    eMax: e.maxHp,
    eName: KINDS[e.kind].name,
    eColor: KINDS[e.kind].color,
    time: secondsLeft(m),
    round: m.round,
    combo: m.combo,
    score: m.score,
  };
}

export const ArenaFight: React.FC<Props> = ({ playerName, onFinish, onQuit }) => {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [firstMatch] = useState(createMatch);
  const match = useRef<Match>(firstMatch);
  const held = useRef({ left: false, right: false, block: false });
  const jump = useRef(false);
  const queue = useRef<Action[]>([]);
  const pausedRef = useRef(false);
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState<Hud>(() => snapshot(firstMatch));
  const [banner, setBanner] = useState<Banner | null>(null);
  const [muted, setMuted] = useState(() => sounds.isMuted());
  const [full, setFull] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [touch] = useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
  const bannerId = useRef(0);
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  const show = useCallback((b: Omit<Banner, 'id'>, ms = 1300) => {
    const id = ++bannerId.current;
    setBanner({ ...b, id });
    window.setTimeout(() => setBanner((cur) => (cur?.id === id ? null : cur)), ms);
  }, []);

  const setPause = useCallback((v: boolean) => {
    if (match.current.phase === 'over') return;
    pausedRef.current = v;
    setPaused(v);
    held.current = { left: false, right: false, block: false };
  }, []);

  /* Sound and banners for what happened in the fight */
  const onEvent = useCallback(
    (e: GameEvent, m: Match) => {
      switch (e.type) {
        case 'swing':
          if (e.side === 0) {
            if (e.move === 'heavy' || e.move === 'focus') sounds.playSwordSwish();
            else if (e.move !== 'kick' && e.move !== 'kunai') sounds.playSlash();
          } else sounds.playSwordSwish();
          break;
        case 'hit':
          if (e.crit) sounds.playCritical();
          else sounds.playHit();
          break;
        case 'block':
          sounds.playBlock();
          break;
        case 'parry':
          sounds.playParry();
          break;
        case 'guardbreak':
          sounds.playCritical();
          break;
        case 'focus':
          sounds.playSpecialAbility();
          show({ kicker: '月光 · Moonlit Draw', title: e.hit ? 'Clean cut' : 'Missed', tone: 'violet' }, 1100);
          break;
        case 'round': {
          show({ kicker: `Round ${e.round} of ${LADDER.length}`, title: e.name, sub: e.title, tone: 'plain' }, 1900);
          setAnnounce(`Round ${e.round}: ${e.name}. ${e.title}.`);
          break;
        }
        case 'fight':
          show({ title: 'Fight', tone: 'plain' }, 700);
          break;
        case 'ko':
          sounds.playCritical();
          if (e.side === 1) {
            const last = m.round >= LADDER.length - 1;
            show({ title: 'K.O.', sub: last ? undefined : 'Next opponent incoming', tone: 'red' }, 1500);
            setAnnounce(`Knockout. ${last ? '' : 'Next opponent incoming.'}`);
          } else {
            show({ title: 'Defeated', tone: 'red' }, 2200);
            setAnnounce('You were knocked out.');
          }
          break;
        case 'perfect':
          window.setTimeout(() => show({ title: 'Perfect', sub: '+1,000 · no damage taken', tone: 'gold' }, 1300), 900);
          break;
        case 'over':
          if (e.victory) {
            sounds.playVictory();
            show({ kicker: 'All three defeated', title: 'Victory', tone: 'gold' }, 2400);
            setAnnounce('Victory. All three opponents defeated.');
          } else {
            sounds.playGameOver();
            if (m.player.hp > 0) {
              show({ title: 'Time', sub: 'The 60 seconds are up', tone: 'plain' }, 2400);
              setAnnounce('Time is up.');
            }
          }
          break;
        default:
          break;
      }
    },
    [show],
  );

  /* The loop: fixed 60 Hz simulation, drawn every display frame */
  useEffect(() => {
    const cv = canvas.current;
    const box = frame.current;
    if (!cv || !box) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const renderer: Renderer = createRenderer(cv, { reducedMotion: reduce });
    const fit = () => {
      const r = cv.getBoundingClientRect();
      renderer.resize(r.width, r.height, Math.min(window.devicePixelRatio || 1, 2));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(cv);

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let hudAt = 0;
    let finished = false;
    let finishTimer = 0;
    const m = match.current;
    // Development only: lets a test script watch the fight
    if (import.meta.env.DEV) (window as unknown as { __arena?: Match }).__arena = m;

    const loop = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const slow = m.slowmo > 0 ? 0.32 : 1;
      if (!pausedRef.current) {
        acc += dt * slow;
        let n = 0;
        while (acc >= STEP && n < 6) {
          step(m, { ...held.current, up: jump.current, action: queue.current.shift() });
          jump.current = false;
          acc -= STEP;
          n++;
        }
        if (n === 6) acc = 0;
        for (const e of m.events) {
          renderer.event(e, m);
          onEvent(e, m);
        }
        m.events.length = 0;
      }
      renderer.draw(m, pausedRef.current ? 0 : dt * slow);
      if (t - hudAt > 66) {
        hudAt = t;
        setHud(snapshot(m));
      }
      if (m.phase === 'over' && !finished) {
        finished = true;
        finishTimer = window.setTimeout(
          () => finishRef.current({ score: m.score, victory: !!m.result?.victory, stats: { ...m.stats }, timeLeft: secondsLeft(m), round: m.round }),
          2000,
        );
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(finishTimer);
      ro.disconnect();
    };
  }, [onEvent]);

  /* Keyboard */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const k = KEYS[e.key.toLowerCase()];
      if (!k) return;
      e.preventDefault();
      if (k.pause) {
        if (!e.repeat) setPause(!pausedRef.current);
        return;
      }
      if (pausedRef.current) return;
      if (k.hold) held.current[k.hold] = true;
      if (k.jump && !e.repeat) jump.current = true;
      if (k.action && !e.repeat && queue.current.length < 3) queue.current.push(k.action);
    };
    const up = (e: KeyboardEvent) => {
      const k = KEYS[e.key.toLowerCase()];
      if (k?.hold) held.current[k.hold] = false;
    };
    // Leaving the tab pauses the fight
    const away = () => {
      if (match.current.phase !== 'over') setPause(true);
    };
    const vis = () => document.visibilityState === 'hidden' && away();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [setPause]);

  /* Fullscreen */
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen?.().catch(() => undefined);
  };

  const press = (a: Action) => {
    if (!pausedRef.current && queue.current.length < 3) queue.current.push(a);
  };
  const hold = (k: 'left' | 'right' | 'block', v: boolean) => {
    held.current[k] = v;
  };

  const hpPct = (hud.hp / hud.maxHp) * 100;
  const ePct = (hud.eHp / hud.eMax) * 100;
  const focusFull = hud.focus >= 100;

  return (
    <div className="select-none">
      <div
        ref={frame}
        className={`relative mx-auto overflow-hidden bg-black ${full ? 'flex h-full w-full items-center justify-center' : 'rounded-[20px] ring-1 ring-white/10 shadow-[0_40px_120px_-50px_rgb(118_40_255/0.55)]'}`}
      >
        <div className={`relative w-full ${full ? 'max-h-screen max-w-[calc(100vh*16/9)]' : ''}`} style={{ aspectRatio: `${VIEW_W} / ${VIEW_H}` }}>
          <canvas
            ref={canvas}
            className="absolute inset-0 h-full w-full"
            role="img"
            aria-label={`Arena fight: ${playerName} against ${hud.eName}. ${hud.time} seconds left.`}
          />

          {/* HUD */}
          <div className="pointer-events-none absolute inset-x-0 top-0 grid grid-cols-[1fr_auto_1fr] items-start gap-3 px-3 pt-3 sm:gap-6 sm:px-6 sm:pt-5">
            <FighterBar side="left" name={playerName} pct={hpPct} color="#a78bfa" low={hpPct < 25}>
              <div className="mt-1.5 flex items-center gap-2">
                <Meter label="Stamina" pct={hud.stamina} className="h-[5px] w-[42%] bg-white/10" fill={hud.stamina < 20 ? 'bg-[#ff8a3d]' : 'bg-white/70'} />
                <FocusMeter pct={hud.focus} />
                <span className="flex gap-1" aria-label={`${hud.kunai} kunai`}>
                  {[0, 1, 2].map((i) => (
                    <span key={i} className={`h-2.5 w-1 rotate-45 rounded-[1px] ${i < hud.kunai ? 'bg-white/85' : 'bg-white/15'}`} />
                  ))}
                </span>
              </div>
              {focusFull && (
                <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-[#7628ff]/30 px-2 py-0.5 text-[10.5px] font-semibold tracking-wide text-[#e4d8ff] ring-1 ring-[#b48cff]/50 sm:text-[11.5px]">
                  <kbd className="rounded bg-black/50 px-1 font-mono">U</kbd> Moonlit Draw ready
                </p>
              )}
            </FighterBar>

            <div className="flex flex-col items-center">
              <span
                className={`si-d tabular-nums leading-none drop-shadow-[0_2px_12px_rgba(0,0,0,0.8)] ${hud.time <= 10 ? 'animate-pulse text-[#ff5a6e]' : 'text-white'} text-[28px] sm:text-[42px]`}
                aria-hidden="true"
              >
                {hud.time}
              </span>
              <span className="mt-1.5 flex gap-1.5" aria-hidden="true">
                {LADDER.map((k, i) => (
                  <span
                    key={k}
                    className={`h-1.5 w-4 rounded-full ${i < hud.round ? 'bg-white' : i === hud.round ? 'bg-white/60' : 'bg-white/15'}`}
                    style={i === hud.round ? { boxShadow: `0 0 10px ${KINDS[k].color}` } : undefined}
                  />
                ))}
              </span>
            </div>

            <FighterBar side="right" name={hud.eName} pct={ePct} color={hud.eColor} low={false}>
              <p className="mt-1.5 text-right text-[11px] tabular-nums text-white/60 sm:text-[12.5px]">
                Score <span className="font-semibold text-white">{hud.score.toLocaleString()}</span>
              </p>
            </FighterBar>
          </div>

          {/* Combo */}
          <AnimatePresence>
            {hud.combo > 1 && (
              <motion.div
                key={hud.combo}
                initial={{ opacity: 0, x: -12, scale: 1.25 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                className="pointer-events-none absolute left-4 top-[34%] sm:left-7"
              >
                <p className="si-d text-[30px] leading-none text-white drop-shadow-[0_0_18px_rgba(167,139,250,0.8)] sm:text-[44px]">{hud.combo}</p>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#c4b5fd]">hits</p>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Round cards and results */}
          <AnimatePresence>
            {banner && (
              <motion.div
                key={banner.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.25 } }}
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="text-center">
                  {banner.kicker && (
                    <motion.p
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="text-[11px] font-semibold uppercase tracking-[0.3em] text-white/70 sm:text-[13px]"
                    >
                      {banner.kicker}
                    </motion.p>
                  )}
                  <motion.p
                    initial={{ opacity: 0, scale: 1.35, letterSpacing: '0.4em', filter: 'blur(10px)' }}
                    animate={{ opacity: 1, scale: 1, letterSpacing: '0.06em', filter: 'blur(0px)' }}
                    transition={{ type: 'spring', stiffness: 260, damping: 22 }}
                    className={`si-d mt-1 text-[44px] uppercase leading-none sm:text-[84px] ${
                      banner.tone === 'red'
                        ? 'text-[#ff4d5e] drop-shadow-[0_0_30px_rgba(255,77,94,0.7)]'
                        : banner.tone === 'gold'
                          ? 'text-[#ffd27a] drop-shadow-[0_0_30px_rgba(255,190,90,0.6)]'
                          : banner.tone === 'violet'
                            ? 'text-[#e4d8ff] drop-shadow-[0_0_30px_rgba(167,139,250,0.8)]'
                            : 'text-white drop-shadow-[0_0_24px_rgba(0,0,0,0.9)]'
                    }`}
                  >
                    {banner.title}
                  </motion.p>
                  {banner.sub && (
                    <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.2 } }} className="mt-3 text-[13px] text-white/75 sm:text-[15px]">
                      {banner.sub}
                    </motion.p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Corner buttons */}
          <div className="absolute bottom-3 right-3 flex gap-1.5 sm:bottom-4 sm:right-4">
            <CornerButton label={paused ? 'Resume' : 'Pause (Esc)'} onClick={() => setPause(!paused)}>
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </CornerButton>
            <CornerButton label={muted ? 'Sound on' : 'Mute'} onClick={() => setMuted(sounds.toggleMute())}>
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </CornerButton>
            <CornerButton label={full ? 'Exit full screen' : 'Full screen'} onClick={toggleFull}>
              {full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </CornerButton>
          </div>

          {/* Pause */}
          <AnimatePresence>
            {paused && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
                role="dialog"
                aria-modal="true"
                aria-label="Paused"
              >
                <div className="w-full max-w-[560px] text-center">
                  <p className="si-d text-[34px] text-white sm:text-[44px]">Paused</p>
                  <Controls className="mx-auto mt-5 text-left" />
                  <div className="mt-6 flex justify-center gap-2">
                    <button type="button" autoFocus onClick={() => setPause(false)} className="h-10 rounded-full bg-white px-5 text-[14px] font-semibold text-black">
                      Resume
                    </button>
                    <button type="button" onClick={onQuit} className="h-10 rounded-full px-5 text-[14px] text-white/80 ring-1 ring-white/20 hover:bg-white/5">
                      Leave the round
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {/* Touch controls (also clickable with a mouse) */}
      {touch ? (
        <div className="mt-3 grid grid-cols-[auto_1fr] items-end gap-3">
          {/* Movement pad */}
          <div className="grid grid-cols-2 gap-2">
            <HoldButton label="◀" aria="Move left" onChange={(v) => hold('left', v)} />
            <HoldButton label="▶" aria="Move right" onChange={(v) => hold('right', v)} />
            <TapButton label="Jump" onTap={() => (jump.current = true)} />
            <HoldButton label="Guard" aria="Guard" onChange={(v) => hold('block', v)} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <TapButton label="Slash" onTap={() => press('light')} strong />
            <TapButton label="Thrust" onTap={() => press('heavy')} />
            <TapButton label="Kick" onTap={() => press('kick')} />
            <TapButton label="Dodge" onTap={() => press('dodge')} />
            <TapButton label="Kunai" onTap={() => press('throw')} />
            <TapButton label="Draw" onTap={() => press('focus')} glow={focusFull} />
          </div>
        </div>
      ) : (
        <Controls compact className="mt-4" />
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ parts */

const FighterBar: React.FC<{ side: 'left' | 'right'; name: string; pct: number; color: string; low: boolean; children?: React.ReactNode }> = ({ side, name, pct, color, low, children }) => {
  const right = side === 'right';
  const p = Math.max(0, Math.min(100, pct));
  return (
    <div className={right ? 'text-right' : ''}>
      <p className="truncate text-[12px] font-semibold uppercase tracking-[0.14em] text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)] sm:text-[14px]">{name}</p>
      <div className="relative mt-1.5 h-2.5 overflow-hidden rounded-full bg-black/60 ring-1 ring-white/15 sm:h-3.5" role="meter" aria-label={`${name} health`} aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
        {/* The damage you just took drains away a moment later */}
        <div
          className={`absolute inset-y-0 ${right ? 'right-0' : 'left-0'} bg-white/70 transition-[width] delay-300 duration-700 ease-out`}
          style={{ width: `${p}%` }}
        />
        <div
          className={`absolute inset-y-0 ${right ? 'right-0' : 'left-0'} transition-[width] duration-100 ${low ? 'animate-pulse' : ''}`}
          style={{ width: `${p}%`, background: `linear-gradient(${right ? 270 : 90}deg, ${color}, ${color}cc)`, boxShadow: `0 0 14px ${color}` }}
        />
      </div>
      {children}
    </div>
  );
};

const Meter: React.FC<{ label: string; pct: number; className: string; fill: string }> = ({ label, pct, className, fill }) => (
  <div className={`overflow-hidden rounded-full ${className}`} role="meter" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
    <div className={`h-full rounded-full transition-[width] duration-150 ${fill}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
  </div>
);

/** Focus fills in four segments, like a gauge you can read at a glance. */
const FocusMeter: React.FC<{ pct: number }> = ({ pct }) => (
  <div className="flex flex-1 gap-[3px]" role="meter" aria-label="Focus" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
    {[0, 1, 2, 3].map((i) => {
      const fill = Math.max(0, Math.min(1, pct / 25 - i));
      return (
        <div key={i} className="h-[5px] flex-1 overflow-hidden rounded-full bg-white/10">
          <div
            className={`h-full rounded-full ${pct >= 100 ? 'bg-[#c4b5fd] shadow-[0_0_10px_#a78bfa]' : 'bg-[#8b5cf6]'}`}
            style={{ width: `${fill * 100}%` }}
          />
        </div>
      );
    })}
  </div>
);

const CornerButton: React.FC<{ label: string; onClick: () => void; children: React.ReactNode }> = ({ label, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white/80 ring-1 ring-white/15 backdrop-blur transition hover:bg-black/75 hover:text-white"
  >
    {children}
  </button>
);

const HoldButton: React.FC<{ label: string; aria: string; onChange: (down: boolean) => void }> = ({ label, aria, onChange }) => (
  <button
    type="button"
    aria-label={aria}
    onPointerDown={(e) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      onChange(true);
    }}
    onPointerUp={() => onChange(false)}
    onPointerCancel={() => onChange(false)}
    onLostPointerCapture={() => onChange(false)}
    onContextMenu={(e) => e.preventDefault()}
    className="h-12 min-w-[52px] touch-none rounded-2xl bg-white/[0.07] px-2 text-[13px] font-semibold text-white ring-1 ring-white/12 active:bg-[#7628ff]/40"
  >
    {label}
  </button>
);

const TapButton: React.FC<{ label: string; onTap: () => void; strong?: boolean; glow?: boolean }> = ({ label, onTap, strong, glow }) => (
  <button
    type="button"
    onPointerDown={(e) => {
      e.preventDefault();
      onTap();
    }}
    onContextMenu={(e) => e.preventDefault()}
    className={`h-12 min-w-0 touch-none rounded-2xl px-2 text-[13px] font-semibold ring-1 active:scale-95 ${
      glow
        ? 'bg-[#7628ff] text-white ring-[#c4b5fd] shadow-[0_0_24px_rgb(118_40_255/0.7)]'
        : strong
          ? 'bg-white text-black ring-white'
          : 'bg-white/[0.07] text-white ring-white/12 active:bg-white/15'
    }`}
  >
    {label}
  </button>
);

const CONTROLS: [string[], string][] = [
  [['A', 'D'], 'Move'],
  [['W', 'Space'], 'Jump'],
  [['S'], 'Guard — tap just before a hit to parry'],
  [['J'], 'Slash (press again to chain three)'],
  [['K'], 'Thrust — slow, heavy, breaks guards'],
  [['L'], 'Kick — crushes a guard'],
  [['Shift'], 'Dodge — beats red attacks'],
  [['I'], 'Throw a kunai (3, they recharge)'],
  [['U'], 'Moonlit Draw, when Focus is full'],
];

export const Controls: React.FC<{ compact?: boolean; className?: string }> = ({ compact, className = '' }) => (
  <ul className={`grid gap-x-6 gap-y-2 ${compact ? 'grid-cols-2 text-[12.5px] sm:grid-cols-3 lg:grid-cols-5' : 'grid-cols-1 text-[13.5px] sm:grid-cols-2'} ${className}`}>
    {(compact ? CONTROLS.filter((_, i) => i !== 1) : CONTROLS).map(([keys, what]) => (
      <li key={what} className="flex items-center gap-2 text-steel/70">
        <span className="flex shrink-0 gap-1">
          {keys.map((k) => (
            <kbd key={k} className="min-w-[22px] rounded-md bg-white/[0.08] px-1.5 py-0.5 text-center font-mono text-[11px] text-paper ring-1 ring-white/15">
              {k}
            </kbd>
          ))}
        </span>
        <span className={compact ? 'truncate' : ''}>{compact ? what.split(' —')[0].split(' (')[0] : what}</span>
      </li>
    ))}
  </ul>
);
