import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLayers, advanceLayers } from '../layers.js';
import { columns, makeResonance } from '../resonance.js';
import { setupShow } from '../concert.js';

function hold(bank, notes, frames = 1) {
  const pose = notes.length > 1 ? 'chord' : notes[0];
  for (let i = 0; i < frames; i++) advanceLayers(bank, { active: true, pose, notes }, 1 / 60);
}

test('Overlapping solo fades do not make a chord, even with stale notes on an inactive bank', () => {
  const bank = makeLayers();
  hold(bank, ['index'], 40);
  hold(bank, ['thumb'], 4);
  assert.ok(bank[1].level > 0.2 && bank[2].level > 0.2);
  assert.ok(bank.every((v) => v.links.every((n) => n === 0)));
  advanceLayers(bank, { active: false, notes: ['thumb', 'index'] }, 1 / 60);
  assert.equal(bank[1].links[1], 0);
});

test('A third digit adds two symmetric links without restarting the pair, then releases independently', () => {
  const left = makeLayers(),
    right = makeLayers();
  const [, thumb, index, , , pinky] = left;
  hold(left, ['thumb', 'index'], 60);
  hold(right, ['thumb', 'pinky'], 60);
  assert.equal(thumb.links[1], 1);
  assert.equal(thumb.links[4], 0);
  hold(left, ['index', 'pinky', 'thumb']);
  assert.equal(index.links[0], 1);
  assert.ok(pinky.links[0] > 0 && pinky.links[0] < 1);
  assert.equal(pinky.links[0], thumb.links[4]);
  assert.equal(pinky.links[1], index.links[4]);
  hold(left, ['thumb', 'index', 'pinky'], 60);
  assert.deepEqual([...pinky.links], [1, 1, 0, 0, 0]);
  hold(left, ['pinky', 'index']);
  assert.ok(index.links[0] > 0 && index.links[0] < 1);
  assert.equal(index.links[4], 1);
  hold(left, ['pinky', 'index'], 50);
  assert.deepEqual([...thumb.links], [0, 0, 0, 0, 0]);
  assert.deepEqual([...index.links], [0, 0, 0, 0, 1]);
  assert.deepEqual([...pinky.links], [0, 1, 0, 0, 0]);
  assert.equal(right[1].links[4], 1);
});

const zero = new Float32Array(128);
const spikes = zero.slice();
spikes[50] = 1;
spikes[77] = -1;
const center = (columns - 1) / 2;

test('Only the left low-cut chord drives the shared wave and only Dub links the main rim', () => {
  const u = {};
  const draw = setupShow(u);
  let time = 0;
  const play = (left, right, frames = 50) => {
    const pair = [left, right].map((notes) => ({ active: notes.length > 0, depth: 0.5, notes }));
    for (let i = 0; i < frames; i++) draw((time += 16), 0.016, { pair, fusion: 0 }, [], null, time / 500);
  };
  play(['index'], ['thumb', 'index']);
  assert.equal(u.waveLink.value, 0);
  assert.equal(u.echoLink.value, 0);
  play(['thumb', 'index'], []);
  assert.equal(u.waveLink.value, 1);
  assert.equal(u.echoLink.value, 1);
  const texture = u.displacement.value.image;
  assert.equal(texture.width, columns);
  assert.ok(texture.data.some((value) => value !== 0));
  assert.equal(texture.data[center * 2], 0);
  play(['thumb', 'ring'], [], 3);
  assert.ok(u.echoLink.value > 0 && u.echoLink.value < 1);
  play(['thumb', 'ring'], []);
  assert.equal(u.waveLink.value, 1);
  assert.equal(u.echoLink.value, 0);
  play(['ring'], []);
  assert.equal(u.waveLink.value, 0);
});

// Subtract an otherwise identical performance to isolate the waveform from the moving carrier.
function response(x, y) {
  const driven = makeResonance(),
    base = makeResonance();
  for (let i = 0; i < 60; i++) {
    driven.advance(1 / 60, 0.105, { x, y }, spikes, 0.15, 0.34);
    base.advance(1 / 60, 0.105, { x, y }, zero, 0.15, 0.34);
  }
  return driven.height.map((h, i) => h - base.height[i]);
}

test('Signed impulses spread locally and each side stretches away from center independently', () => {
  const rest = response(0, 0),
    left = response(1, 0),
    right = response(0, 1);
  assert.ok(rest[50] > 0.1 && rest[49] > 0 && rest[51] > 0);
  assert.ok(rest[78] < -0.1 && rest[77] < 0 && rest[79] < 0);
  assert.ok(left.indexOf(Math.max(...left)) < 40 && Math.max(...left) > 0.1);
  assert.ok(right.indexOf(Math.min(...right)) > 88 && Math.min(...right) < -0.1);
  assert.deepEqual(left.slice(center), rest.slice(center));
  assert.deepEqual(right.slice(0, center), rest.slice(0, center));
});

test('The spring responds over time, with a delayed wake that catches up to a held signal', () => {
  function step(r, hz, n) {
    for (let i = 0; i < n; i++) r.advance(1 / hz, 0, { x: 0, y: 0 }, spikes, 0.2, 0.3);
  }
  const r = makeResonance(),
    fast = makeResonance();
  step(r, 60, 1);
  const first = r.height[50];
  assert.ok(r.wake[50] > 0 && r.wake[50] < first);
  step(r, 60, 5);
  assert.ok(r.height[50] > first && r.wake[50] < r.height[50]);
  step(fast, 120, 12);
  assert.ok(Math.abs(fast.height[50] - r.height[50]) < 1e-5);
  step(r, 60, 90);
  assert.ok(Math.abs(r.height[50] - r.wake[50]) < 0.001);
});

test('The carrier evolves while the center and outer boundaries of both traces stay pinned', () => {
  const r = makeResonance();
  const values = [];
  for (let i = 0; i < 120; i++) {
    r.advance(1 / 60, i / 60, { x: 0.65, y: 0.2 }, spikes, 0.4, 0.6);
    for (const channel of [r.height, r.wake]) {
      for (const index of [0, center, columns - 1]) assert.equal(channel[index], 0);
    }
    if (i > 40) values.push(r.height[32]);
  }
  assert.ok(Math.max(...values) - Math.min(...values) > 0.1);
});
