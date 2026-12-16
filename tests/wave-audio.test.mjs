import assert from 'node:assert/strict';
import test from 'node:test';
import { Deck } from '../audio.js';
import { SoundRack } from '../sound.js';

// Evaluate the actual linear and exponential automation scheduled by the rack, including
// superseded release events. The rendered stereo test lives in wave-audio.html.
class Param {
  value = 0;
  events = [];
  cancelScheduledValues(t) { this.events = this.events.filter(e => e.t < t); }
  setTargetAtTime(value, t, tau) { this.events.push({ value, t, tau }); }
  setValueAtTime(value, t) { this.events.push({ value, t, tau: 0 }); }
  linearRampToValueAtTime(value, t) { this.events.push({ value, t, ramp: true }); }
  at(time) {
    let x = this.value, previous;
    const advance = t => previous?.tau
      ? previous.value + (x - previous.value) * Math.exp((previous.t - t) / previous.tau)
      : x;
    for (const e of this.events) {
      if (e.t > time) {
        if (e.ramp && previous) return x + (e.value - x) * (time - previous.t) / (e.t - previous.t);
        break;
      }
      x = e.tau ? advance(e.t) : e.value;
      previous = e;
    }
    return advance(time);
  }
}

function rig() {
  const node = () => ({
    gain: new Param(), delayTime: new Param(), frequency: new Param(), Q: {},
    outputs: [], connect(dest) { this.outputs.push(dest); return dest; },
    disconnect() { this.outputs.length = 0; }, stop() {},
  });
  const deck = new Deck();
  const ctx = { currentTime: 0, sampleRate: 44100, createGain: node, createDelay: node, createBiquadFilter: node };
  deck._ctx = ctx;
  deck._master = node();
  deck._rack = new SoundRack(ctx, node(), 120, {});
  deck.duration = 60;
  deck._buffer = {};
  deck._voice = { node: node(), gain: node(), start: 0, position: 2, speed: 1, from: 1 };
  deck.playing = true;
  return { deck, ctx, rack: deck._rack };
}
const rise = { amount: 1, bend: 1, rate: 1, direction: 0 };

test('one unity stereo insert without a parallel dry copy feeds the existing filters', () => {
  const { deck, ctx, rack } = rig();
  assert.equal(new Deck().wave(rise), false);
  const { line, color, neutral } = rack.swell;
  assert.equal(line.delayTime.value, 110 / ctx.sampleRate, 'whole-sample headroom at 44.1 kHz');
  assert.equal(deck.wave(null), false);
  assert.equal(line.delayTime.at(0), neutral);
  assert.deepEqual(rack.direct.outputs, [line]);
  assert.ok(deck.wave(rise));
  assert.deepEqual(rack.input.outputs, [rack.direct]);
  assert.deepEqual(rack.direct.outputs, [line]);
  assert.deepEqual(line.outputs, [color]);
  assert.deepEqual(color.outputs, [rack.low]);
  assert.equal(rack.oscillators.length, 0);
  assert.equal(color.type, 'highshelf');
  assert.equal(color.frequency.value, 2400);
  assert.ok(line.delayTime.at(.12) < neutral * .4);
  assert.ok(color.gain.at(.12) > 1.4 && color.gain.at(.12) < 1.5);
  ctx.currentTime = .12;
  deck.wave({ ...rise, bend: -1 });
  assert.ok(line.delayTime.at(.24) > .0025 && color.gain.at(.24) < -1.4);
  assert.equal(rack.swell.line, line);
});

function gesture(fps, seconds, sample) {
  const { deck, ctx, rack } = rig();
  for (let i = 0; i < seconds * fps; i++) {
    const t = ctx.currentTime = i / fps;
    const state = sample(t);
    deck.wave(state && { ...rise, ...state });
    assert.equal(rack.direct.gain.at(t), 1);
    assert.equal(deck.time(), 2 + t);
  }
  const { line, color, neutral } = rack.swell;
  assert.equal(line.delayTime.at(seconds + .44), neutral);
  assert.equal(color.gain.at(seconds + .44), 0);
  // Reading t - delay(t) gives a local pitch ratio of 1 - delay'(t).
  const cents = [];
  for (let i = 0; i < (seconds + .45) * 200; i++) {
    const t = i / 200, d = line.delayTime.at(t);
    assert.ok(d >= -1e-10 && d <= .0050001, '0–5 ms stereo delay');
    const speed = 1 - (line.delayTime.at(t + .005) - d) / .005;
    assert.ok(speed > .95 && speed < 1.05, 'safety cap includes onset, reversal and release');
    cents.push(1200 * Math.log2(speed));
  }
  return { cents, line, color, neutral };
}

test('steady hand motion at 15/30/60 fps is expressive but stays within 70 cents', () => {
  for (const fps of [15, 30, 60]) {
    for (const [rate, floor] of [[.35, 7], [1, 20], [2.5, 40], [3, 40]]) {
      const seconds = Math.max(2, 1.2 / rate);
      const { cents } = gesture(fps, seconds, t => ({ rate, bend: Math.sin(2 * Math.PI * t * rate) }));
      const normal = cents.slice(50, seconds * 200);
      const lo = Math.min(...normal), hi = Math.max(...normal);
      assert.ok(lo < -floor && lo >= -70 && hi > floor && hi <= 70, fps + ' fps ' + rate + ' Hz: ' + lo + ' / ' + hi);
    }
    const { cents } = gesture(fps, 2, t => ({
      bend: Math.sin(2 * Math.PI * t), amount: .6 - .4 * Math.cos(t * Math.PI),
    }));
    assert.ok(Math.min(...cents) < -12 && Math.max(...cents) > 12);
  }
});

test('one lift or dip from rest immediately bends the right way and reverses on return', () => {
  for (const fps of [15, 30, 60]) for (const direction of [-1, 1]) {
    const { cents, line, neutral } = gesture(fps, .65, t => {
      if (t > .32) return null;
      const height = Math.sin(Math.PI * t / .32);
      return { single: true, amount: .5 + .43 * height, bend: direction * (.23 + .66 * height) };
    });
    const signed = cents.map(c => c * direction);
    assert.ok(signed[5] > 1.5, 'respond within 30 ms');
    assert.ok(signed.slice(0, 32).every(c => c >= -1e-6), 'no opposing bend before the lift peaks');
    assert.ok(Math.max(...signed.slice(0, 32)) > 12 && Math.min(...signed.slice(52, 80)) < -12);
    assert.ok(signed.every(c => Math.abs(c) < 70));
    assert.equal(line.delayTime.at(.57), neutral);
  }
});

test('single, repeating and released states can switch mid-stroke without retiming or snapping', () => {
  for (const fps of [15, 30, 60]) for (const single of [true, false]) {
    const perform = change => gesture(fps, 1.5, t => {
      if (t > .53 && t < .63) return null;
      return { single: change && t > .12 && t < .73 ? !single : single, bend: t < .22 || t >= .62 ? 1 : -1 };
    });
    const { cents } = perform(true);
    assert.deepEqual(cents, perform(false).cents, 'switches retain the in-flight pitch envelope');
    assert.ok(cents.every((c, i) => i === 0 || Math.abs(c - cents[i - 1]) < 16));
  }
});

test('abrupt reversals and interrupted releases stay within a semitone with no held pitch drift', () => {
  for (const fps of [15, 30, 60]) {
    const { cents } = gesture(fps, 2, t => t > 1 && t < 1.13 ? null : { bend: t < .4 || t >= .8 && t < 1.3 ? 1 : -1 });
    assert.ok(Math.min(...cents) < -70 && Math.max(...cents) > 70);
    assert.ok(cents.every(c => Math.abs(c) < 100));
    assert.ok(cents.slice(140, 158).every(c => Math.abs(c) < .01));
    assert.ok(cents.every((c, i) => i === 0 || Math.abs(c - cents[i - 1]) < 16), 'smooth pitch slew');
  }
});

test('fixed hand height maps consistently regardless of reported rate and visual travel direction', () => {
  const render = (rate, direction) => gesture(30, 1, t => ({ rate, direction, bend: t < .5 ? -.75 : .75, amount: .6 }));
  const slow = render(.35, -1), quick = render(3, 1);
  assert.deepEqual(slow.cents, quick.cents);
  assert.deepEqual(slow.color.gain.events, quick.color.gain.events);
  assert.ok(Math.abs(slow.line.delayTime.at(.4) - slow.neutral * 1.45) < 1e-9);
  assert.ok(Math.abs(slow.line.delayTime.at(.9) - slow.neutral * .55) < 1e-9);
});

test('repeated updates on a suspended audio clock leave only the latest gesture and one fail-safe', () => {
  const { deck, ctx, rack } = rig();
  for (let i = 0; i < 100; i++) deck.wave({ ...rise, bend: i % 2 ? -1 : 1 });
  const { line, neutral, history } = rack.swell;
  assert.equal(history.length, 2);
  assert.ok(line.delayTime.at(.13) > .003);
  ctx.currentTime = .8;
  deck.wave(rise);
  assert.equal(line.delayTime.at(.79), neutral);
  assert.ok(line.delayTime.at(.94) < neutral * .3);
});

test('lost hands, mute, scratch, invalid data and pause all restore bypass', () => {
  for (const end of [d => d.wave(null), d => d.setFX({ volume: 0 }), d => d.scratch(0),
    d => d.wave({ ...rise, bend: NaN }), d => d.wave({ ...rise, amount: 0 }), d => d.pause()]) {
    const { deck, ctx, rack } = rig();
    deck.wave({ ...rise, bend: -1 });
    ctx.currentTime = .1;
    const { line, color, neutral } = rack.swell;
    assert.ok(line.delayTime.at(.1) > neutral + .001 && color.gain.at(.1) < -1.4);
    end(deck);
    assert.ok(Math.abs(color.gain.at(.15)) < .12);
    assert.equal(rack.direct.gain.at(.36), 1);
    assert.equal(line.delayTime.at(.36), neutral);
    assert.equal(color.gain.at(.36), 0);
    if (!deck.playing || !deck._fx.volume || deck._scratching) assert.equal(deck.wave(rise), false);
  }
});
