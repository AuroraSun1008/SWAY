import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSweep, sweepOccupied } from '../sweep.js';
import { makeExpression } from '../expression.js';

const palm = (extra = {}) => ({
  id: 1,
  side: 'left',
  palmX: 0.48,
  palmY: 0.5,
  pose: 'palm',
  open: 1,
  turn: 0.5,
  depth: 0.5,
  size: 0.13,
  ...extra,
});
const phone = 9 / 16;
const rates = [8, 10, 12, 15, 20, 24, 30, 60];
function run(fps, path, aspect = phone, flow = false) {
  const read = makeSweep(),
    expression = makeExpression();
  return Array.from({ length: fps * 2 + 1 }, (_, i) => {
    const t = i / fps;
    const hands = [palm(path(t, i))];
    const busy = flow && sweepOccupied(expression(hands, aspect, t * 1000));
    return read(hands, aspect, t * 1000, busy);
  });
}
const ramp = (t) => Math.min(1, Math.max(0, (t - 0.3) / 0.84));
test('slow, small movements have a predictable color and a dry release across mobile frame rates', () => {
  for (const fps of rates)
    for (const aspect of [phone, 3 / 4, 16 / 9])
      for (const dir of [-1, 1]) {
        const moves = run(fps, (t) => ({ palmX: 0.48 + dir * 0.075 * ramp(t) }), aspect, true);
        const wet = moves.filter(Boolean);
        assert.ok(wet.length && wet.some((m) => m.amount > 0.2), String(fps));
        assert.ok(wet.every((m) => m.amount <= 1 && (m.color - 0.5) * dir > 0));
        assert.equal(moves[0], null);
        assert.equal(moves.at(-1), null);
      }
});
test('wrist rotation, height, and depth also color a free movement without a preset pose', () => {
  for (const fps of rates)
    for (const path of [
      (t) => ({ palmY: 0.55 - 0.13 * ramp(t) }),
      (t) => ({ size: 0.105 + 0.085 * ramp(t) }),
      (t) => ({ orientation: [0, 1, 0, 0, 0, 0.9 * ramp(t)] }),
    ]) {
      const moves = run(fps, path);
      assert.ok(moves.some((m) => m?.amount > 0.2 && m.color > 0.5));
      assert.equal(moves.at(-1), null);
    }
});
test('random tremor, a one-frame jump and hand changes do not launch a sweep', () => {
  for (const fps of rates) {
    assert.ok(
      run(fps, (_, i) => ({
        palmX: i === 4 ? 0.74 : 0.5 + 0.002 * Math.sin(i),
        palmY: 0.5 + 0.003 * Math.cos(i),
      })).every((m) => !m)
    );
    assert.ok(run(fps, (_, i) => ({ id: 1 + (i % 2), palmX: i % 2 ? 0.56 : 0.42 })).every((m) => !m));
  }
});
test('confirmed actions, lost tracking, rotation, clock gaps and resets clear the motion path', () => {
  for (const reason of ['occupied', 'lost', 'rotate', 'gap', 'reset']) {
    const read = makeSweep();
    let last;
    for (let i = 0; i < 5; i++) last = read([palm({ palmX: 0.25 + 0.03 * i })], phone, 60 * i);
    assert.ok(last);
    if (reason === 'reset') read.reset();
    assert.equal(
      read(
        reason === 'lost' ? [] : [palm()],
        reason === 'rotate' ? 16 / 9 : phone,
        reason === 'gap' ? 600 : 300,
        reason === 'occupied'
      ),
      null
    );
    assert.equal(read([palm()], phone, reason === 'gap' ? 650 : 350), null);
  }
});
test('Flow keeps a wave, a drum or a dedicated control ahead of a sweep', () => {
  const neutral = makeExpression()([palm()], phone, 10);
  assert.equal(sweepOccupied(neutral), false);
  for (const value of [{ wave: {} }, { note: {} }, { hits: [0.8, 0] }])
    assert.equal(sweepOccupied({ ...neutral, ...value }), true);
  for (const value of [{ speed: 1 }, { fusion: 0.2 }, { open: 0.5 }, { level: 0.8 }, { turn: 0.2 }])
    assert.equal(sweepOccupied({ ...neutral, snapshot: { ...neutral.snapshot, ...value } }), true);
});

test('a held finger chord can be colored without starting another effect', () => {
  for (const fps of rates) {
    const flow = makeExpression(),
      sweep = makeSweep();
    let heard = false;
    for (let i = 0; i <= 2 * fps; i++) {
      const t = i / fps;
      const hands = [
        palm({ pose: 'chord', fingers: ['index', 'middle'], palmX: 0.39 + 0.08 * ramp(t - 0.4) }),
      ];
      const state = flow(hands, phone, 1000 * t);
      const color = sweep(hands, phone, 1000 * t, sweepOccupied(state));
      if (t > 0.65) assert.deepEqual(state.snapshot.left, ['index', 'middle']);
      if (color) heard = true;
      assert.equal(state.hits.some(Boolean), false);
      assert.ok(!state.wave && !state.snapshot.speed);
    }
    assert.ok(heard);
  }
});
