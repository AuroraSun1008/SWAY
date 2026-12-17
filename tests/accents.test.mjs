import test from 'node:test';
import assert from 'node:assert/strict';
import { Accents, matchStyle } from '../accents.js';
import { bank } from '../music/style-bank.js';
import { makeSweep, sweepOccupied } from '../sweep.js';
import { makeExpression } from '../expression.js';
import { makeConductor } from '../motion.js';

function rig(name, tonal = 1) {
  const sources = [];
  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    createBuffer(_, n) {
      const data = new Float32Array(n);
      return { getChannelData: () => data };
    },
    createBufferSource() {
      const v = {
        playbackRate: {},
        connect(g) {
          this.g = g;
          return g;
        },
        start(when) {
          this.at = when;
        },
        stop(when) {
          this.end = when;
        },
      };
      sources.push(v);
      return v;
    },
    createGain() {
      return {
        gain: { setTargetAtTime() {} },
        connect(side) {
          this.side = side;
        },
      };
    },
  };
  const score = {
    root: 3,
    tonal,
    level: 0.85,
    beat: 0.5,
    origin: 0.27,
    features: bank.find((r) => r[0] === name).slice(1),
  };
  const fx = new Accents(ctx, { left: 'L', right: 'R' }, score);
  return { ctx, fx, sources };
}
const glide = { side: 'left', amount: 0.54, color: 0.42, height: 0.48, mood: 'glide' };

test('style matching uses local audio descriptors, including tracks not in the reference set', () => {
  assert.equal(matchStyle(null), 'Ambient');
  assert.equal(matchStyle([NaN]), 'Ambient');
  let hits = 0;
  for (const row of bank) {
    const [name, ...x] = row;
    assert.equal(matchStyle(x), name);
    if (
      matchStyle(
        x,
        bank.filter((y) => y !== row)
      ) === name
    )
      hits++;
  }
  assert.ok(hits >= bank.length * 0.7);
});

test('first accent starts on the audio clock, uses one channel and respects the track key', () => {
  const clips = new Set();
  for (const style of new Set(bank.map((row) => row[0]))) {
    const { ctx, fx, sources } = rig(style);
    assert.equal(fx.play(glide, 4).side, 'left');
    const voice = sources[0];
    const samples = voice.buffer.getChannelData(0);
    assert.equal(voice.at, 0);
    assert.equal(voice.g.side, 'L');
    assert.equal(voice.playbackRate.value, 2 ** (1 / 12));
    assert.ok(samples.some((x) => Math.abs(x) > 0.3) && samples.every(Number.isFinite));
    clips.add(samples[231]);
    ctx.currentTime = 0.034;
    assert.equal(fx.play(glide, 4.034), undefined);
    ctx.currentTime = 0.9;
    assert.equal(fx.play({ ...glide, side: 'right', mood: 'rush' }, 4.9).name, 'Brush');
    assert.equal(sources[1].g.side, 'R');
    fx.stop();
    assert.ok(sources.every((s) => s.end <= 0.922));
    assert.equal(fx.voices.size, 0);
  }
  assert.equal(clips.size, 6);
  assert.equal(rig('House', 0).fx.play(glide, 4).name, 'Brush');
});

test('the first small move sweeps, the confirmed motion adds a short accent, holding and depth remain quiet', () => {
  for (const fps of [8, 10, 15, 30, 60])
    for (const moving of ['hand', 'still', 'depth', 'shake']) {
      const flow = makeExpression(),
        sweep = makeSweep(),
        classify = makeConductor();
      const { fx, ctx, sources } = rig('Jazz');
      for (let i = 0; i < 2 * fps; i++) {
        const t = i / fps,
          ms = t * 1000;
        const hands = [
          {
            id: 1,
            side: 'left',
            pose: 'palm',
            palmX:
              0.3 +
              (moving === 'hand' ? Math.min(0.14, i * 0.022) : moving === 'shake' ? 0.002 * Math.sin(i) : 0),
            palmY: 0.54,
            open: 1,
            turn: 0.5,
            depth: 0.5,
            size: 0.13 + (moving === 'depth' ? 0.03 * Math.sin(4 * t) : 0),
          },
        ];
        ctx.currentTime = t;
        const state = flow(hands, 9 / 16, ms);
        const motion = sweep(hands, 9 / 16, ms, sweepOccupied(state));
        const guess = classify(hands, 9 / 16, ms);
        if (i === 1 && moving === 'hand') assert.ok(motion?.amount > 0);
        if (motion?.side) fx.play({ ...motion, mood: guess?.mood || 'glide' }, t);
      }
      if (moving === 'hand') {
        assert.ok(sources.length >= 1 && sources[0].at <= Math.max(0.1, 2 / fps), String(fps));
        assert.ok(sources.every((v) => v.at < 8 / fps + 0.16));
      } else assert.equal(sources.length, 0, moving);
    }
});
