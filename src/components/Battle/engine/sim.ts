/**
 * The Arena's rules, as a pure step function at 60 steps a second (no DOM, no clock), so a round
 * plays the same on every screen and can be tested.
 *
 * Fighting model:
 * - attacks have a wind-up, an active window and recovery (moves.ts); the light string chains,
 * - holding block guards from the front and costs stamina; raising it just before a hit parries,
 *   which staggers the attacker so the next hit deals 1.5×,
 * - a dodge has invulnerable frames; red (unblockable) attacks must be dodged,
 * - stamina limits attacks, blocks and dodges; landing hits fills Focus, which powers the Moonlit Draw,
 * - hits freeze both fighters for a few frames (hitstop) — that's what makes them feel heavy.
 */
import { KINDS, LADDER, MOVES, type Kind, type MoveId } from './moves.ts';

export const FLOOR = 440;
export const STAGE_W = 1400;
const BOUND_L = 70;
const BOUND_R = STAGE_W - 70;
export const ROUND_FRAMES = 60 * 60;
const PARRY_WINDOW = 8;
const GRAVITY = 0.72;
const KUNAI_MAX = 3;
const KUNAI_RECHARGE = 240;
const DODGE_FRAMES = 22;
const DODGE_COST = 16;

export type Action = 'light' | 'heavy' | 'kick' | 'dodge' | 'throw' | 'focus';

export interface Input {
  left: boolean;
  right: boolean;
  up: boolean;
  block: boolean;
  /** Pressed this step (edge), not held */
  action?: Action;
  /** AI only: the move to start */
  move?: MoveId;
}

export const NO_INPUT: Input = { left: false, right: false, up: false, block: false };

export type FState = 'idle' | 'walk' | 'jump' | 'attack' | 'block' | 'parry' | 'dodge' | 'hitstun' | 'knockdown' | 'getup' | 'ko' | 'enter' | 'victory';

export interface AiState {
  think: number;
  react: number | null;
  reactMove: MoveId | null;
  seen: number;
  holdBlock: number;
}

export interface Fighter {
  kind: Kind;
  side: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  stamina: number;
  focus: number;
  state: FState;
  /** Frames in the current state */
  t: number;
  move: MoveId | null;
  /** Counts every move started, so the AI reacts to each one once */
  moveN: number;
  moveHit: boolean;
  grounded: boolean;
  airUsed: boolean;
  stun: number;
  /** After being parried or guard-broken: the next hit lands at 1.5× */
  staggered: boolean;
  dodgeDir: number;
  buffer: { action: Action; t: number } | null;
  kunai: number;
  kunaiT: number;
  walkPhase: number;
  /** Frames since the fighter was last hit (for the hurt flash) */
  hurtT: number;
  enterX: number;
  ai: AiState | null;
}

export interface Projectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  owner: 0 | 1;
  life: number;
}

export type GameEvent =
  | { type: 'hit'; x: number; y: number; dir: number; power: number; crit: boolean; by: 0 | 1 }
  | { type: 'block' | 'parry' | 'guardbreak' | 'whiff'; x: number; y: number; dir: number; by: 0 | 1 }
  | { type: 'swing'; side: 0 | 1; move: MoveId }
  | { type: 'jump' | 'land' | 'dodge' | 'winded' | 'throw'; side: 0 | 1; x: number }
  | { type: 'focus'; from: number; to: number; y: number; hit: boolean }
  | { type: 'ko'; side: 0 | 1; x: number }
  | { type: 'round'; round: number; name: string; title: string }
  | { type: 'fight' }
  | { type: 'perfect' }
  | { type: 'over'; victory: boolean };

export interface Stats {
  hits: number;
  parries: number;
  maxCombo: number;
  kos: number;
  damageTaken: number;
  dodges: number;
}

export interface Match {
  rng: () => number;
  frame: number;
  timeLeft: number;
  phase: 'intro' | 'fight' | 'ko' | 'between' | 'over';
  phaseT: number;
  round: number;
  player: Fighter;
  enemy: Fighter;
  projectiles: Projectile[];
  /** Filled by step(); the renderer drains it */
  events: GameEvent[];
  hitstop: number;
  /** Frames of slow motion left (the renderer slows the clock) */
  slowmo: number;
  score: number;
  combo: number;
  roundDamage: number;
  stats: Stats;
  result: { victory: boolean } | null;
}

/** Small deterministic RNG (mulberry32) so a seed replays the same fight. */
export function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fighter(kind: Kind, side: 0 | 1, x: number): Fighter {
  const k = KINDS[kind];
  return {
    kind,
    side,
    x,
    y: FLOOR,
    vx: 0,
    vy: 0,
    facing: side === 0 ? 1 : -1,
    hp: k.hp,
    maxHp: k.hp,
    stamina: 100,
    focus: side === 0 ? 20 : 0,
    state: side === 0 ? 'idle' : 'enter',
    t: 0,
    move: null,
    moveN: 0,
    moveHit: false,
    grounded: true,
    airUsed: false,
    stun: 0,
    staggered: false,
    dodgeDir: 0,
    buffer: null,
    kunai: KUNAI_MAX,
    kunaiT: 0,
    walkPhase: 0,
    hurtT: 99,
    enterX: x,
    ai: side === 1 ? { think: 30, react: null, reactMove: null, seen: -1, holdBlock: 0 } : null,
  };
}

function spawnEnemy(m: Match) {
  const kind = LADDER[m.round];
  // Walks in from the side away from the player
  const fromRight = m.player.x < STAGE_W / 2;
  const e = fighter(kind, 1, fromRight ? Math.min(STAGE_W + 60, m.player.x + 620) : Math.max(-60, m.player.x - 620));
  e.enterX = Math.max(BOUND_L + 40, Math.min(BOUND_R - 40, m.player.x + (fromRight ? 300 : -300)));
  e.facing = fromRight ? -1 : 1;
  m.enemy = e;
  m.roundDamage = 0;
  m.combo = 0;
  const k = KINDS[kind];
  m.events.push({ type: 'round', round: m.round + 1, name: k.name, title: k.title });
}

export function createMatch(seed = Date.now()): Match {
  const m: Match = {
    rng: rngFrom(seed),
    frame: 0,
    timeLeft: ROUND_FRAMES,
    phase: 'intro',
    phaseT: 0,
    round: 0,
    player: fighter('ronin', 0, STAGE_W / 2 - 180),
    enemy: fighter('bot', 1, STAGE_W),
    projectiles: [],
    events: [],
    hitstop: 0,
    slowmo: 0,
    score: 0,
    combo: 0,
    roundDamage: 0,
    stats: { hits: 0, parries: 0, maxCombo: 0, kos: 0, damageTaken: 0, dodges: 0 },
    result: null,
  };
  spawnEnemy(m);
  return m;
}

export const secondsLeft = (m: Match) => Math.ceil(m.timeLeft / 60);
export const scaleOf = (f: Fighter) => KINDS[f.kind].scale;

/** Invulnerable frames: mid-dodge, getting up, during the Moonlit Draw, walking in, KO'd. */
export function invulnerable(f: Fighter) {
  if (f.state === 'dodge') return f.t >= 2 && f.t <= 15;
  return f.state === 'getup' || f.state === 'enter' || f.state === 'ko' || f.state === 'victory' || (f.state === 'attack' && f.move === 'focus');
}

const canAct = (f: Fighter) => f.state === 'idle' || f.state === 'walk' || f.state === 'block';

/* ------------------------------------------------------------------ the step */

export function step(m: Match, input: Input) {
  if (m.phase === 'over') return;
  m.frame++;
  m.phaseT++;
  if (m.slowmo > 0) m.slowmo--;

  // The clock runs while fighting (not while the next opponent walks in)
  if (m.phase === 'fight' || m.phase === 'ko') {
    m.timeLeft = Math.max(0, m.timeLeft - 1);
    if (m.timeLeft === 0 && m.phase !== 'ko') return end(m, false);
  }

  if (m.phase === 'intro' || m.phase === 'between') {
    if (m.enemy.state === 'idle' && m.phaseT > 40) {
      m.phase = 'fight';
      m.phaseT = 0;
      m.events.push({ type: 'fight' });
    }
  } else if (m.phase === 'ko' && m.phaseT > 95) {
    if (m.player.state === 'ko') return end(m, false);
    if (m.round >= LADDER.length - 1) return end(m, true);
    m.round++;
    // A breather between opponents
    m.player.hp = Math.min(m.player.maxHp, m.player.hp + 30);
    m.player.stamina = 100;
    m.phase = 'between';
    m.phaseT = 0;
    if (m.player.state === 'victory') setState(m.player, 'idle');
    spawnEnemy(m);
  }

  if (m.hitstop > 0) {
    m.hitstop--;
    return;
  }

  const fighting = m.phase === 'fight';
  const pIn = fighting ? input : NO_INPUT;
  const eIn = fighting ? aiInput(m, m.enemy, m.player) : NO_INPUT;
  update(m, m.player, m.enemy, pIn);
  update(m, m.enemy, m.player, eIn);
  separate(m.player, m.enemy);
  projectiles(m);

  // The combo ends when the opponent recovers
  const e = m.enemy;
  if (m.combo > 0 && e.state !== 'hitstun' && e.state !== 'knockdown' && e.state !== 'ko') m.combo = 0;
}

function end(m: Match, victory: boolean) {
  if (m.phase === 'over') return;
  if (victory) m.score += secondsLeft(m) * 60;
  m.phase = 'over';
  m.result = { victory };
  m.events.push({ type: 'over', victory });
}

function setState(f: Fighter, s: FState) {
  f.state = s;
  f.t = 0;
  if (s !== 'attack') f.move = null;
}

/* ---------------------------------------------------------------- a fighter */

function update(m: Match, f: Fighter, o: Fighter, input: Input) {
  const k = KINDS[f.kind];
  f.t++;
  f.hurtT++;

  // Stamina comes back while not attacking (slowly behind a guard)
  if (f.state !== 'attack' && f.state !== 'dodge') f.stamina = Math.min(100, f.stamina + (f.state === 'block' ? 0.18 : 0.42));
  if (f.kunai < KUNAI_MAX && ++f.kunaiT >= KUNAI_RECHARGE) {
    f.kunai++;
    f.kunaiT = 0;
  }

  // Buffer presses for a few frames, so a press slightly early still counts
  if (input.action) f.buffer = { action: input.action, t: 8 };
  else if (f.buffer && --f.buffer.t <= 0) f.buffer = null;

  if (canAct(f) || (f.state === 'jump' && f.t < 2)) f.facing = o.x >= f.x ? 1 : -1;

  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  switch (f.state) {
    case 'enter': {
      const d = f.enterX - f.x;
      f.facing = o.x >= f.x ? 1 : -1;
      f.vx = Math.sign(d) * Math.min(Math.abs(d), Math.max(4.5, k.speed));
      f.walkPhase += Math.abs(f.vx) * 0.06;
      if (Math.abs(d) < 3) setState(f, 'idle');
      break;
    }
    case 'idle':
    case 'walk':
    case 'block': {
      if (input.move) {
        startMove(m, f, input.move);
        break;
      }
      if (f.buffer && tryAction(m, f, f.buffer.action, dir)) break;
      if (input.block && f.grounded) {
        if (f.state !== 'block') setState(f, 'block');
        f.vx *= 0.6;
        break;
      }
      if (f.state === 'block') setState(f, 'idle');
      if (input.up && f.grounded) {
        setState(f, 'jump');
        f.grounded = false;
        f.airUsed = false;
        f.vy = -13.2;
        f.vx = dir * k.speed;
        m.events.push({ type: 'jump', side: f.side, x: f.x });
        break;
      }
      if (dir) {
        // Walking backwards is slower — it's a guarded retreat
        const back = dir !== f.facing;
        const target = dir * k.speed * (back ? 0.72 : 1);
        f.vx += (target - f.vx) * 0.32;
        if (f.state !== 'walk') setState(f, 'walk');
        f.walkPhase += Math.abs(f.vx) * 0.055 * (back ? -1 : 1);
      } else {
        f.vx *= 0.7;
        if (f.state !== 'idle') setState(f, 'idle');
      }
      break;
    }
    case 'jump':
      if (dir) f.vx = Math.max(-k.speed, Math.min(k.speed, f.vx + dir * 0.28));
      if (f.buffer?.action === 'light' && !f.airUsed) {
        f.buffer = null;
        f.airUsed = true;
        startMove(m, f, 'air');
      }
      break;
    case 'attack':
      runMove(m, f, o);
      break;
    case 'parry':
      f.vx *= 0.8;
      if (f.t >= 14) setState(f, 'idle');
      break;
    case 'dodge':
      f.vx = f.dodgeDir * 8 * Math.max(0, 1 - f.t / DODGE_FRAMES) ** 0.7;
      if (f.t >= DODGE_FRAMES) setState(f, 'idle');
      break;
    case 'hitstun':
      f.vx *= 0.86;
      if (--f.stun <= 0 && f.grounded) {
        f.staggered = false;
        setState(f, 'idle');
      }
      break;
    case 'knockdown':
      if (f.grounded) f.vx *= 0.8;
      if (f.grounded && f.t >= 48) setState(f, 'getup');
      break;
    case 'getup':
      f.vx = 0;
      if (f.t >= 18) setState(f, 'idle');
      break;
    case 'ko':
    case 'victory':
      if (f.grounded) f.vx *= 0.85;
      break;
  }

  // Physics
  f.x += f.vx;
  if (!f.grounded) {
    f.vy += GRAVITY;
    f.y += f.vy;
    if (f.y >= FLOOR) {
      f.y = FLOOR;
      f.vy = 0;
      f.grounded = true;
      m.events.push({ type: 'land', side: f.side, x: f.x });
      if (f.state === 'jump' || (f.state === 'attack' && f.move === 'air')) setState(f, 'idle');
    }
  } else if (f.state === 'hitstun') f.vx *= 0.92;
  f.x = Math.max(BOUND_L, Math.min(BOUND_R, f.x));
}

function tryAction(m: Match, f: Fighter, action: Action, dir: number): boolean {
  const clear = () => (f.buffer = null);
  switch (action) {
    case 'light':
      clear();
      return startMove(m, f, f.grounded ? 'slash1' : 'air');
    case 'heavy':
      clear();
      return startMove(m, f, 'heavy');
    case 'kick':
      clear();
      return startMove(m, f, 'kick');
    case 'throw':
      clear();
      if (f.kunai <= 0) return false;
      return startMove(m, f, 'kunai');
    case 'focus':
      clear();
      if (f.focus < 100) return false;
      return startMove(m, f, 'focus');
    case 'dodge':
      clear();
      return dodge(m, f, dir);
  }
}

function dodge(m: Match, f: Fighter, dir: number): boolean {
  if (!f.grounded) return false;
  if (f.stamina < DODGE_COST) {
    m.events.push({ type: 'winded', side: f.side, x: f.x });
    return false;
  }
  f.stamina -= DODGE_COST;
  // No direction: step back, away from the opponent
  f.dodgeDir = dir || -f.facing;
  setState(f, 'dodge');
  if (f.side === 0) m.stats.dodges++;
  m.events.push({ type: 'dodge', side: f.side, x: f.x });
  return true;
}

function startMove(m: Match, f: Fighter, id: MoveId): boolean {
  const def = MOVES[id];
  if (f.stamina < def.stamina) {
    m.events.push({ type: 'winded', side: f.side, x: f.x });
    return false;
  }
  f.stamina -= def.stamina;
  if (id === 'focus') f.focus = 0;
  f.state = 'attack';
  f.t = 0;
  f.move = id;
  f.moveN++;
  f.moveHit = false;
  m.events.push({ type: 'swing', side: f.side, move: id });
  return true;
}

function runMove(m: Match, f: Fighter, o: Fighter) {
  const id = f.move!;
  const def = MOVES[id];
  const t = f.t;
  const strike = def.startup;
  const end = def.startup + def.active + def.recovery;

  // Step into the blow
  if (def.lunge && t >= strike * 0.5 && t < strike + def.active) f.vx = f.facing * def.lunge;
  else if (f.grounded) f.vx *= 0.75;

  if (id === 'focus') {
    if (t === strike) moonlitDraw(m, f, o);
  } else if (id === 'kunai') {
    if (t === strike) {
      f.kunai--;
      m.projectiles.push({ x: f.x + f.facing * 30, y: f.y - 96, vx: f.facing * 15, vy: -1.2, owner: f.side, life: 90 });
      m.events.push({ type: 'throw', side: f.side, x: f.x });
    }
  } else if (t >= strike && t < strike + def.active && !f.moveHit && inReach(f, o, def.reach)) {
    resolveHit(m, f, o, def);
  }

  // Cancels: the light string chains, and a landed blow can be cancelled into a dodge
  if (t >= strike + def.active && f.buffer) {
    if (def.chain && f.buffer.action === 'light') {
      f.buffer = null;
      startMove(m, f, def.chain);
      return;
    }
    if (f.moveHit && f.buffer.action === 'dodge') {
      f.buffer = null;
      dodge(m, f, 0);
      return;
    }
  }
  if (t >= end) setState(f, f.grounded ? 'idle' : 'jump');
}

function inReach(f: Fighter, o: Fighter, reach: number) {
  if (o.state === 'ko') return false;
  // No hitting a fighter who is already on the floor
  if (o.state === 'knockdown' && o.grounded && o.t > 6) return false;
  const dx = (o.x - f.x) * f.facing;
  return dx > -16 && dx <= reach * scaleOf(f) && Math.abs(o.y - f.y) < 90;
}

/** The Moonlit Draw: a single cut that crosses the stage. Unblockable; a dodge still beats it. */
function moonlitDraw(m: Match, f: Fighter, o: Fighter) {
  const def = MOVES.focus;
  const dx = (o.x - f.x) * f.facing;
  const from = f.x;
  const hit = dx > 0 && dx <= def.reach && !invulnerable(o) && o.state !== 'ko';
  f.x = Math.max(BOUND_L, Math.min(BOUND_R, hit ? o.x + f.facing * 80 : f.x + f.facing * Math.min(def.reach, 260)));
  f.moveHit = true;
  m.events.push({ type: 'focus', from, to: f.x, y: f.y - 90, hit });
  if (hit) {
    damage(m, f, o, def, true);
    f.facing = (-f.facing) as 1 | -1;
  }
}

function facingToward(d: Fighter, a: Fighter) {
  return Math.sign(a.x - d.x) === d.facing || a.x === d.x;
}

function resolveHit(m: Match, a: Fighter, d: Fighter, def: (typeof MOVES)[MoveId], fromProjectile = false) {
  a.moveHit = true;
  const y = d.y - 96 * scaleOf(d);
  if (invulnerable(d)) {
    m.events.push({ type: 'whiff', x: d.x, y, dir: a.facing, by: a.side });
    return;
  }
  if (!def.unblockable && d.state === 'block' && facingToward(d, a)) {
    if (d.t <= PARRY_WINDOW && !fromProjectile) {
      // Parry: the attacker is thrown off balance and open to a 1.5× hit
      setState(d, 'parry');
      setState(a, 'hitstun');
      a.stun = 40;
      a.staggered = true;
      a.vx = -a.facing * 3.5;
      d.focus = Math.min(100, d.focus + 25);
      m.hitstop = 11;
      if (d.side === 0) {
        m.score += 300;
        m.stats.parries++;
      }
      m.events.push({ type: 'parry', x: (a.x + d.x) / 2, y, dir: a.facing, by: d.side });
      return;
    }
    d.stamina -= def.guardDamage ?? def.damage * 2.5;
    d.vx = a.facing * def.knock * 0.8;
    a.focus = Math.min(100, a.focus + 4);
    m.hitstop = 3;
    if (d.stamina <= 0) {
      d.stamina = 0;
      setState(d, 'hitstun');
      d.stun = 46;
      d.staggered = true;
      m.hitstop = 8;
      m.events.push({ type: 'guardbreak', x: d.x, y, dir: a.facing, by: a.side });
    } else m.events.push({ type: 'block', x: d.x + d.facing * 18, y, dir: a.facing, by: a.side });
    return;
  }
  damage(m, a, d, def, false);
}

function damage(m: Match, a: Fighter, d: Fighter, def: (typeof MOVES)[MoveId], cinematic: boolean) {
  const crit = d.staggered;
  const dmg = Math.round(def.damage * (crit ? 1.5 : 1));
  d.hp = Math.max(0, d.hp - dmg);
  d.hurtT = 0;
  d.staggered = false;
  a.focus = Math.min(100, a.focus + dmg * 1.4);
  d.focus = Math.min(100, d.focus + dmg * 0.6);

  // Armour: light blows don't stop a big fighter mid-swing
  const armoured = KINDS[d.kind].armor && d.state === 'attack' && !def.knockdown && def.damage < 12 && d.hp > 0;
  if (!armoured) {
    if (def.knockdown || d.hp <= 0) {
      setState(d, d.hp <= 0 ? 'ko' : 'knockdown');
      d.grounded = false;
      d.vy = -7.5;
      d.vx = a.facing * def.knock * 0.9;
    } else {
      setState(d, 'hitstun');
      d.stun = def.hitstun;
      d.vx = a.facing * def.knock;
    }
  }
  m.hitstop = def.hitstop + (crit ? 4 : 0);
  m.events.push({ type: 'hit', x: d.x, y: d.y - 96 * scaleOf(d), dir: a.facing, power: dmg, crit: crit || cinematic, by: a.side });

  if (a.side === 0) {
    m.combo++;
    m.stats.hits++;
    m.stats.maxCombo = Math.max(m.stats.maxCombo, m.combo);
    m.score += Math.round(dmg * 12 * (1 + (m.combo - 1) * 0.15) * (crit ? 1.5 : 1));
  } else {
    m.stats.damageTaken += dmg;
    m.roundDamage += dmg;
  }

  if (d.hp <= 0) {
    m.phase = 'ko';
    m.phaseT = 0;
    m.slowmo = 75;
    m.events.push({ type: 'ko', side: d.side, x: d.x });
    if (d.side === 1) {
      m.stats.kos++;
      m.score += 1500 * (m.round + 1);
      if (m.roundDamage === 0) {
        m.score += 1000;
        m.events.push({ type: 'perfect' });
      }
      a.state = 'victory';
      a.t = 0;
    }
  }
}

/** Keeps the two bodies from overlapping (except mid-dodge, which rolls through). */
function separate(a: Fighter, b: Fighter) {
  const solid = (f: Fighter) => f.state !== 'dodge' && f.state !== 'ko' && f.state !== 'enter' && !(f.state === 'attack' && f.move === 'focus');
  if (!solid(a) || !solid(b) || Math.abs(a.y - b.y) > 70) return;
  const min = 44 * ((scaleOf(a) + scaleOf(b)) / 2);
  const dx = b.x - a.x;
  if (Math.abs(dx) >= min) return;
  const push = (min - Math.abs(dx)) / 2;
  const s = dx === 0 ? (a.facing === 1 ? 1 : -1) : Math.sign(dx);
  a.x = Math.max(BOUND_L, Math.min(BOUND_R, a.x - s * push));
  b.x = Math.max(BOUND_L, Math.min(BOUND_R, b.x + s * push));
}

function projectiles(m: Match) {
  for (let i = m.projectiles.length - 1; i >= 0; i--) {
    const p = m.projectiles[i];
    p.x += p.vx;
    p.vy += 0.1;
    p.y += p.vy;
    p.life--;
    const target = p.owner === 0 ? m.enemy : m.player;
    const owner = p.owner === 0 ? m.player : m.enemy;
    const s = scaleOf(target);
    if (Math.abs(p.x - target.x) < 22 * s && p.y > target.y - 150 * s && p.y < target.y - 8 && target.state !== 'ko') {
      m.projectiles.splice(i, 1);
      if (invulnerable(target)) continue;
      const saved = owner.moveHit;
      resolveHit(m, owner, target, MOVES.kunai, true);
      owner.moveHit = saved;
      continue;
    }
    if (p.life <= 0 || p.y > FLOOR || p.x < 0 || p.x > STAGE_W) m.projectiles.splice(i, 1);
  }
}

/* ----------------------------------------------------------------------- AI */

/** The enemy decides through the same Input a player uses, so it plays by the same rules. */
export function aiInput(m: Match, f: Fighter, o: Fighter): Input {
  const input: Input = { left: false, right: false, up: false, block: false };
  const ai = f.ai;
  // No AI: a training dummy (used by the tests)
  if (!ai) return input;
  const k = KINDS[f.kind].ai;
  const rnd = m.rng;
  if (!canAct(f) && f.state !== 'attack') return input;

  // Notice each new attack once, then react after this fighter's reaction time
  if (o.state === 'attack' && o.move && o.moveN !== ai.seen) {
    const def = MOVES[o.move];
    const dist = Math.abs(o.x - f.x);
    if (o.move === 'focus' || o.move === 'kunai' || dist <= def.reach * scaleOf(o) + 40) {
      ai.seen = o.moveN;
      ai.react = Math.max(1, k.reaction + Math.floor(rnd() * 6) - 2);
      ai.reactMove = o.move;
    }
  }

  if (f.state === 'attack') {
    // A swordsman who lands a cut follows through with the rest of the string
    if (f.move && MOVES[f.move].chain && f.moveHit && rnd() < 0.6) input.action = 'light';
    return input;
  }

  if (ai.holdBlock > 0) {
    ai.holdBlock--;
    input.block = true;
    return input;
  }

  if (ai.react !== null && --ai.react <= 0) {
    ai.react = null;
    const id = ai.reactMove!;
    const def = MOVES[id];
    if (o.state === 'attack' && o.move === id) {
      const untilHit = def.startup - o.t;
      const roll = rnd();
      if (!def.unblockable && roll < k.parry && untilHit >= 0 && untilHit <= PARRY_WINDOW - 2) {
        input.block = true;
        ai.holdBlock = untilHit + def.active + 4;
        return input;
      }
      if (!def.unblockable && roll < k.parry + k.block) {
        input.block = true;
        ai.holdBlock = Math.max(0, untilHit) + def.active + 6;
        return input;
      }
      if (roll < k.parry + k.block + k.dodge || (def.unblockable && rnd() < k.dodge * 2)) {
        input.action = 'dodge';
        return input;
      }
    }
  }

  const dx = o.x - f.x;
  const dist = Math.abs(dx);
  const toward = dx > 0 ? 'right' : 'left';
  const away = dx > 0 ? 'left' : 'right';

  // Punish: the opponent is open (recovering from a whiff, or staggered)
  const open = o.state === 'hitstun' || (o.state === 'attack' && o.move && o.t > MOVES[o.move].startup + MOVES[o.move].active);
  const moves = KINDS[f.kind].moves;
  const inRange = moves.filter((id) => MOVES[id].reach * scaleOf(f) >= dist - 6);

  if (ai.think > 0) ai.think--;
  if (inRange.length && (ai.think <= 0 || (open && rnd() < 0.5))) {
    if (open || rnd() < k.aggression) {
      // Fastest move to punish; otherwise a weighted pick
      const pick = open ? inRange.reduce((a, b) => (MOVES[a].startup <= MOVES[b].startup ? a : b)) : inRange[Math.floor(rnd() * inRange.length)];
      if (f.stamina >= MOVES[pick].stamina) {
        input.move = pick;
        ai.think = Math.floor((1 - k.aggression) * 46 + rnd() * 26 + 14);
        return input;
      }
    }
    ai.think = 8 + Math.floor(rnd() * 10);
  }

  if (dist > k.range + 16) input[toward] = true;
  else if (dist < k.range - 36 && rnd() < 0.5) input[away] = true;
  else if (f.kind === 'shogun' && rnd() < 0.02) input[away] = true; // a feint step
  return input;
}
