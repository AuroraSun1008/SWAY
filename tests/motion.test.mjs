import test from 'node:test';
import assert from 'node:assert/strict';
import { makeConductor } from '../motion.js';

const rates = [15, 23, 30, 60];
const palm = (x, y, id = 1) => ({ id, palmX: x, palmY: y });
const circle = t => [palm(.45 + .14 * Math.cos(t * 2.7), .5 + .17 * Math.sin(t * 2.7))];
const pulse = (t, bpm) => [palm(.5, .51 + .115 * Math.sin(t * 2 * Math.PI * bpm / 60 + .41))];
const rush = t => [palm(.48 + .18 * Math.cos(t * 16), .5 + .2 * Math.sin(t * 19))];

function stream(hz, trace, duration = 4, aspect = 4/3) {
  const conduct = makeConductor();
  const states = [];
  for (let i = 0; i < duration * hz; i++) {
    const now = 1000 * i / hz;
    const state = conduct(trace(i/hz, i), aspect, now);
    if (state) {
      assert.ok(['glide','pulse','rush'].includes(state.mood));
      for (const key of ['energy','pitch','confidence'])
        assert.ok(state[key] >= 0 && state[key] <= 1, key + ' in range');
      assert.ok(state.tempo >= 0 && Number.isFinite(state.tempo));
    }
    states.push(state);
  }
  return states;
}

test('slow arcs and energetic multidirectional sweeps distinguish glide from rush', () => {
  for (const hz of rates) {
    const soft = stream(hz, circle).slice(-2 * hz);
    const fast = stream(hz, rush).slice(-2 * hz);
    assert.ok(soft.every(s => s?.mood === 'glide' && !s.tempo));
    assert.ok(fast.every(s => s?.mood === 'rush' && s.energy > .75));
    assert.ok(soft.every(s => s.energy < .55));
  }
});

test('movement cadence measures a full cycle across frame rates, not both extrema', () => {
  for (const hz of rates) for (const bpm of [78, 97, 120, 144, 163]) {
    const run = stream(hz, t => pulse(t, bpm));
    const final = run.slice(-hz);
    assert.ok(final.every(s => s?.mood === 'pulse'), hz + 'Hz, ' + bpm + 'BPM');
    assert.ok(final.every(s => s.confidence > .75 && Math.abs(s.tempo - bpm) <= 3));
    assert.ok(run.slice(0, Math.floor(.7 * hz)).every(s => !s?.tempo));
  }
});

test('stationary jitter, outliers and changing finger poses do not create movement', () => {
  for (const hz of rates) {
    const run = stream(hz, (t, i) => [{
      ...palm(.46 + .004 * Math.sin(54*t), .5 + .004 * Math.cos(33*t)),
      x: .4 * Math.sin(t * 5) + .5, y: .4 * Math.cos(t * 5) + .5,
      depth: .5 + .01 * Math.cos(t * 42), pose: i % 2 ? 'fist' : 'index',
      ...(i === hz || i === 2 * hz ? palm(.87, .16) : {}),
    }]);
    assert.ok(run.every(s => !s));
  }
});

test('vertical position drives pitch while palm speed stays aspect independent', () => {
  const sweep = (y, aspect) => stream(30, t => [palm(.1 + t*.19/aspect, y)], 3, aspect).at(-1);
  const high = sweep(.19, 16/9), low = sweep(.79, 4/3);
  assert.ok(high.pitch > .82 && low.pitch < .18);
  assert.ok(Math.abs(high.energy - low.energy) < .01);
  assert.equal(high.tempo, 0);
});

test('opposite hands and shuffled detection order do not cancel or retrigger movement', () => {
  for (const hz of rates) {
    const result = stream(hz, (t, i) => {
      const y = .1 * Math.sin(t * Math.PI * 4);
      const hands = [palm(.3, .3 + y, 1), palm(.7, .7 - y, 2)];
      return i % 2 ? hands.reverse() : hands;
    }).slice(-hz);
    assert.ok(result.every(s => s?.mood === 'pulse' && Math.abs(s.tempo - 120) <= 2));
    // Equal movement can make either hand lead, but detection order alone
    // must never flip the pitch from one register to the other.
    assert.ok(result.every(s => s.pitch > .58) || result.every(s => s.pitch < .42));
  }
});

test('changing movement style settles on a new class across irregular detection intervals', () => {
  const c = makeConductor();
  let ms = 0, frame = 0;
  for (const [mood, gesture] of [['glide', circle], ['pulse', t => pulse(t, 130)], ['rush', rush]]) {
    const start = ms;
    let stable = 0;
    while (ms - start <= 2200) {
      const state = c(gesture((ms - start) / 1000), 4/3, ms);
      if (ms - start >= 1200 && state?.mood === mood) stable++;
      ms += [23, 48, 36, 70, 22][frame++ % 5];
    }
    assert.ok(stable > 20, mood);
  }
});

test('loss, changed ID, a stalled camera, stillness and reset release the snapshot', () => {
  const c = makeConductor();
  const feed = (i, hands) => c(hands, 4/3, i * 40);
  function move(start) {
    let state;
    for (let i = start; i < start + 40; i++) state = feed(i, rush(i * .04));
    assert.equal(state.mood, 'rush');
  }
  move(0);
  assert.equal(feed(40, []), null);
  move(41);
  assert.equal(feed(81, [palm(.1,.1,2)]), null);
  move(82);
  assert.equal(feed(135, rush(1)), null);
  move(136);
  for (let i = 176; i < 188; i++) feed(i, [palm(.3,.55)]);
  assert.equal(feed(188, [palm(.3,.55)]), null);
  move(189);
  c.reset();
  assert.equal(feed(229, rush(0)), null);
});
