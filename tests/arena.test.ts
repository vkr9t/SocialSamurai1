/** The Arena's fight rules (src/components/Battle/engine/sim.ts). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOVES } from '../src/components/Battle/engine/moves.ts';
import { createMatch, NO_INPUT, ROUND_FRAMES, step, type Input, type Match } from '../src/components/Battle/engine/sim.ts';

/** A match already in the fight phase, with the enemy as a passive dummy `gap` px in front of the player. */
function duel(gap = 70, seed = 1): Match {
  const m = createMatch(seed);
  for (let i = 0; i < 400 && m.phase !== 'fight'; i++) step(m, NO_INPUT);
  assert.equal(m.phase, 'fight');
  m.enemy.ai = null;
  m.player.x = 600;
  m.enemy.x = 600 + gap;
  m.player.facing = 1;
  m.enemy.facing = -1;
  m.events.length = 0;
  return m;
}

const press = (action: Input['action']): Input => ({ ...NO_INPUT, action });
const run = (m: Match, frames: number, input: Input = NO_INPUT) => {
  for (let i = 0; i < frames; i++) step(m, input);
};
const has = (m: Match, type: string) => m.events.some((e) => e.type === type);

test('a match opens with the first opponent walking in, then the fight starts', () => {
  const m = createMatch(7);
  assert.equal(m.phase, 'intro');
  assert.ok(m.events.some((e) => e.type === 'round' && e.name === 'Spam Bot'));
  run(m, 300);
  assert.equal(m.phase, 'fight');
  assert.ok(has(m, 'fight'));
  // The clock didn't run during the walk-in
  assert.ok(m.timeLeft > ROUND_FRAMES - 300);
});

test('a slash in range lands after its wind-up, not before', () => {
  const m = duel();
  step(m, press('light'));
  run(m, MOVES.slash1.startup - 2);
  assert.equal(m.enemy.hp, m.enemy.maxHp, 'no damage during the wind-up');
  run(m, 4);
  assert.equal(m.enemy.hp, m.enemy.maxHp - MOVES.slash1.damage);
  assert.equal(m.enemy.state, 'hitstun');
  assert.ok(has(m, 'hit'));
});

test('a slash out of reach misses', () => {
  const m = duel(200);
  step(m, press('light'));
  run(m, 30);
  assert.equal(m.enemy.hp, m.enemy.maxHp);
});

test('the light string chains into three hits and counts a combo', () => {
  const m = duel(60);
  for (let i = 0; i < 70; i++) step(m, i % 6 === 0 ? press('light') : NO_INPUT);
  const total = MOVES.slash1.damage + MOVES.slash2.damage + MOVES.slash3.damage;
  assert.equal(m.enemy.maxHp - m.enemy.hp, total);
  assert.equal(m.stats.maxCombo, 3);
  // The finisher knocks the opponent down
  assert.ok(m.enemy.state === 'knockdown' || m.enemy.state === 'getup');
});

test('a hit freezes both fighters for a moment (hitstop)', () => {
  const m = duel();
  step(m, press('light'));
  for (let i = 0; i < 20 && !has(m, 'hit'); i++) step(m, NO_INPUT);
  assert.ok(m.hitstop > 0);
  const x = m.enemy.x;
  step(m, NO_INPUT);
  assert.equal(m.enemy.x, x);
});

test('holding block early guards: no damage, but it costs stamina', () => {
  const m = duel();
  // Guard is up well before the enemy swings — too early to parry
  run(m, 20, { ...NO_INPUT, block: true });
  const hp = m.player.hp;
  stepWithEnemy(m, { ...NO_INPUT, block: true }, { ...NO_INPUT, move: 'jab' });
  run(m, 20, { ...NO_INPUT, block: true });
  assert.equal(m.player.hp, hp);
  assert.ok(m.player.stamina < 100);
  assert.ok(has(m, 'block'));
});

test('raising the guard just before the blow parries and staggers the attacker', () => {
  const m = duel();
  stepWithEnemy(m, NO_INPUT, { ...NO_INPUT, move: 'jab' });
  // Wait until a few frames before the jab connects, then block
  run(m, MOVES.jab.startup - 4);
  run(m, 10, { ...NO_INPUT, block: true });
  assert.ok(has(m, 'parry'), 'parried');
  assert.equal(m.player.hp, m.player.maxHp);
  assert.equal(m.enemy.staggered, true);
  assert.equal(m.stats.parries, 1);
  // The next hit on a staggered opponent deals 1.5×
  m.events.length = 0;
  run(m, 14);
  step(m, press('light'));
  run(m, 12);
  assert.equal(m.enemy.maxHp - m.enemy.hp, Math.round(MOVES.slash1.damage * 1.5));
});

test('a red (unblockable) attack goes through a guard', () => {
  const m = duel();
  m.enemy.kind = 'titan';
  stepWithEnemy(m, { ...NO_INPUT, block: true }, { ...NO_INPUT, move: 'smash' });
  run(m, 40, { ...NO_INPUT, block: true });
  assert.equal(m.player.hp, m.player.maxHp - MOVES.smash.damage);
});

test('a dodge at the right moment avoids the blow', () => {
  const m = duel();
  stepWithEnemy(m, NO_INPUT, { ...NO_INPUT, move: 'jab' });
  run(m, MOVES.jab.startup - 4);
  step(m, press('dodge'));
  run(m, 20);
  assert.equal(m.player.hp, m.player.maxHp);
  assert.equal(m.stats.dodges, 1);
});

test('stamina runs out: a winded fighter cannot keep attacking', () => {
  const m = duel(300);
  m.player.stamina = 5;
  step(m, press('heavy'));
  assert.ok(has(m, 'winded'));
  assert.notEqual(m.player.state, 'attack');
});

test('the Moonlit Draw needs a full Focus meter and crosses the stage', () => {
  const m = duel(300);
  m.player.focus = 50;
  step(m, press('focus'));
  assert.notEqual(m.player.move, 'focus');
  run(m, 10);
  m.player.focus = 100;
  step(m, press('focus'));
  run(m, MOVES.focus.startup + 2);
  assert.ok(m.events.some((e) => e.type === 'focus' && e.hit));
  assert.equal(m.enemy.maxHp - m.enemy.hp, MOVES.focus.damage);
  assert.ok(m.player.x > m.enemy.x, 'cut through to the other side');
});

test('kunai fly, hit and run out', () => {
  const m = duel(300);
  for (let i = 0; i < 3; i++) {
    step(m, press('throw'));
    run(m, 40);
  }
  assert.equal(m.player.kunai, 0);
  assert.equal(m.enemy.maxHp - m.enemy.hp, MOVES.kunai.damage * 3);
  step(m, press('throw'));
  assert.notEqual(m.player.move, 'kunai');
});

test('knocking out an opponent brings the next one; beating all three wins', () => {
  const m = duel();
  for (let round = 0; round < 3; round++) {
    m.enemy.hp = 1;
    m.enemy.ai = null;
    m.player.x = 600;
    m.enemy.x = 670;
    m.player.facing = 1;
    m.enemy.facing = -1;
    m.enemy.state = 'idle';
    step(m, press('light'));
    run(m, 12);
    assert.ok(has(m, 'ko'), `KO in round ${round + 1}`);
    m.events.length = 0;
    for (let i = 0; i < 500 && m.phase !== 'fight' && m.phase !== 'over'; i++) step(m, NO_INPUT);
  }
  assert.equal(m.phase, 'over');
  assert.deepEqual(m.result, { victory: true });
  assert.equal(m.stats.kos, 3);
});

test('the round ends when the 60 seconds run out', () => {
  const m = duel(400);
  run(m, ROUND_FRAMES + 10);
  assert.equal(m.phase, 'over');
  assert.deepEqual(m.result, { victory: false });
});

test('the same seed and inputs replay the same fight', () => {
  const play = () => {
    const m = createMatch(42);
    for (let i = 0; i < 2400; i++) step(m, i % 9 === 0 ? press('light') : { ...NO_INPUT, right: i % 200 < 60 });
    return [m.score, m.player.hp, m.enemy.hp, m.round, m.phase, m.frame].join('|');
  };
  assert.equal(play(), play());
});

test('the AI fights back: a passive player takes damage', () => {
  const m = createMatch(3);
  run(m, 1500);
  assert.ok(m.player.hp < m.player.maxHp);
});

/** The dummy enemy starts an attack (as the AI would), then one step runs with the player's input. */
function stepWithEnemy(m: Match, player: Input, enemy: Input) {
  const e = m.enemy;
  if (enemy.move) {
    e.state = 'attack';
    e.t = 0;
    e.move = enemy.move;
    e.moveN++;
    e.moveHit = false;
  }
  step(m, player);
}
