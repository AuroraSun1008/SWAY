import test from 'node:test';
import assert from 'node:assert/strict';
import { Accompaniment, glideLane, scoreTrack } from '../accompany.js';
import { Deck } from '../audio.js';

const sr = 24000;
function clip(notes) {
  let seed = 94;
  const pcm = Float32Array.from({ length: sr * 4 }, (_, i) => {
    if (notes.length) return notes.reduce((sum,n) =>
      sum + .2 * Math.sin(i * 2 * Math.PI * 440 * 2 ** ((n - 69) / 12) / sr), 0);
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  });
  return { sampleRate: sr, duration: 4, numberOfChannels: 1, length: pcm.length, getChannelData: () => pcm };
}

test('local pitch and beat estimates on major, minor, off-grid and unpitched sources', () => {
  const flux = Float32Array.from({ length: 320 }, (_, i) => Number(i % 50 === 8));
  for (const [notes, root, minor] of [[[60,64,67],0,false], [[69,72,76],9,true], [[67,70,74],7,true]]) {
    const score = scoreTrack(clip(notes), 120, flux, sr * .04, sr / 100);
    assert.equal(score.root, root);
    assert.equal(score.minor, minor);
    assert.equal(score.tonal, 1);
    assert.equal(score.beat, .5);
    assert.ok(Math.abs(score.origin - .12) < 1e-6);
  }
  const noise = scoreTrack(clip([]), 0, [], 0, 240);
  assert.equal(noise.tonal, 0);
  assert.equal(noise.origin, 0);
  assert.equal(noise.beat, .5);
});

function fixture(origin = 0) {
  const events = [];
  const ctx = {
    currentTime: 0, sampleRate: sr, state: 'running',
    createBuffer(_, length) {
      const pcm = new Float32Array(length);
      return { getChannelData: () => pcm };
    },
    createGain() {
      return {
        gain: {
          cancelScheduledValues() {},
          setValueAtTime(v) { this.value = v; },
          setTargetAtTime(v, when, tau) { this.target = { v, when, tau }; },
          linearRampToValueAtTime(v, end) { this.value = v; this.end = end; },
        },
        outputs: [],
        connect(dest) { this.outputs.push(dest); },
        disconnect() { this.outputs.length = 0; },
      };
    },
    createBufferSource() {
      return {
        playbackRate: {},
        start(when) { this.startTime = when; events.push(this); },
        stop(when) { this.stopTime = when; },
        connect(dest) { this.output = dest; return dest; },
        disconnect() { this.output = null; },
      };
    },
    async decodeAudioData(clip) { return clip; },
  };
  const faders = { left: {}, right: {} };
  const score = { root: 0, minor: false, beat: .5, origin, level: 1, tonal: 1 };
  const ensemble = new Accompaniment(ctx, faders, score, {});
  return { ctx, events, faders, ensemble };
}

const glide = { mood: 'glide', pitch: 0, energy: 1 };
test('five equal-height bands are fixed per song, with a small buffer at every boundary', () => {
  assert.equal(glideLane(-.2), 0);
  assert.equal(glideLane(1.3), 4);
  assert.equal(glideLane(NaN), 2);
  for (let i = 1; i <= 4; i++) {
    const border = i / 5;
    assert.equal(glideLane(border - .015, i), i);
    assert.equal(glideLane(border + .015, i - 1), i - 1);
    assert.equal(glideLane(border - .025, i), i - 1);
    assert.equal(glideLane(border + .025, i - 1), i);
  }
  for (const [root, minor, notes] of [[0, false, [60,64,67,72,76]], [9, true, [57,60,64,69,72]]]) {
    const { ctx, ensemble, events } = fixture();
    Object.assign(ensemble.score, { root, minor });
    for (const lane of [0,1,2,3,4,2,0,4]) {
      for (let frame = 0; frame < 10; frame++) {
        ctx.currentTime += 1 / 30;
        const pitch = (lane + .5) / 5;
        assert.ok(ensemble.conduct({ ...glide, pitch, confidence: 0 }, ctx.currentTime));
      }
      assert.equal(ensemble.note, lane);
      assert.equal(events.at(-1).playbackRate.value, 2 ** ((notes[lane] - 64) / 12));
    }
    assert.equal(events.length, 8);
  }
});

test('a brief jump cannot select a new note and pressure shapes one soft note without retriggering', () => {
  for (const fps of [15, 24, 30, 60]) {
    const { ctx, ensemble, events } = fixture();
    for (let frame = 0; frame < fps; frame++) {
      ctx.currentTime = frame / fps;
      const jitter = frame % 2 ? .01 : -.01;
      const pitch = frame === Math.floor(fps / 2) ? .96 : frame ? .4 + jitter : .3;
      ensemble.conduct({ ...glide, pitch, energy: .1 + .9 * ctx.currentTime }, ctx.currentTime);
      assert.equal(ensemble.note, 1);
    }
    assert.equal(events.length, 1);
    const p = events[0].output.gain;
    assert.ok(p.target.v > 2 * p.value && p.target.v < .06);
    assert.ok(p.target.tau >= .04);
    const pcm = events[0].buffer.getChannelData(0);
    assert.equal(pcm[0], 0);
    assert.ok(pcm.at(-1) === 0);
    assert.ok(pcm.slice(0, sr * .01).every(v => Math.abs(v) < .03));
    assert.ok(pcm.every(v => Math.abs(v) <= 1));
  }
});

test('sustained high and low glides breathe at the same half-beat multiple', () => {
  for (const pitch of [0, 1]) {
    const { ctx, ensemble, events } = fixture();
    ensemble.score.root = 4; // Highest possible upper third.
    for (let frame = 0; frame < 90; frame++) {
      ctx.currentTime = frame / 30;
      ensemble.conduct({ ...glide, pitch }, ctx.currentTime);
    }
    assert.deepEqual(events.map(e => e.startTime), [0, 1, 2]);
    const audioSpan = events[0].buffer.getChannelData(0).length / sr / events[0].playbackRate.value;
    assert.ok(audioSpan > 1.5 + .12);
  }
});

test('a bass peak alone cannot authorize pitched notes, rhythmic taps still play without a key', () => {
  for (const notes of [[], [36], [60], [48, 55]]) {
    const { ensemble, events } = fixture();
    ensemble.score = scoreTrack(clip(notes), 120, [], 0, 240);
    assert.ok(ensemble.score.tonal < .45);
    assert.equal(ensemble.conduct(glide, 0), false);
    assert.equal(ensemble.note, -1);
    assert.equal(events.length, 0);
    assert.equal(ensemble.conduct({ ...glide, mood: 'pulse' }, 0), true);
    assert.equal(events.length, 1);
    assert.equal(ensemble.samples.pad, undefined);
    assert.equal(events[0].buffer, ensemble.samples.tap);
  }
});

test('cadence jitter and movement strength do not double hits or change the rhythm grid', () => {
  const { ctx, ensemble, events } = fixture();
  const pulse = { mood: 'pulse', tempo: 120, confidence: 1, energy: .2, pitch: .5 };
  for (let i = 0; i < 55; i++) {
    ctx.currentTime = i / 60;
    const tempo = i ? (i % 2 ? 89 : 92) : 120;
    ensemble.conduct({ ...pulse, tempo, energy: i % 2 ? .1 : .9 }, ctx.currentTime);
    if (!i) {
      ensemble.conduct({ ...pulse, mood: 'rush' }, 0);
      ensemble.conduct(pulse, 0);
    }
  }
  assert.deepEqual(events.map(e => +e.startTime.toFixed(3)), [0, .25, .5, .75]);
  assert.deepEqual(events.map(e => e.buffer === ensemble.samples.tap), [true, false, true, false]);
  assert.ok(events.every(e => e.output.gain.value <= .085));
  assert.equal(ensemble.samples.pad, undefined);
});

test('glide follows pentatonic hand position, ignores jitter, releases without a timer', () => {
  const { ctx, events, faders, ensemble } = fixture();
  assert.equal(ensemble.conduct(glide, 0), true);
  const first = events[0];
  assert.deepEqual(first.output.outputs, [faders.left, faders.right]);
  assert.equal(first.playbackRate.value, 2 ** (-4/12));
  assert.ok(first.output.gain.value > 0 && first.output.gain.value < .15);
  assert.ok(first.buffer.getChannelData(0).some(v => v > .4));
  ctx.currentTime = .02;
  ensemble.conduct({ ...glide, pitch: 1 }, .02);
  assert.equal(events.length, 1);
  ctx.currentTime = .18;
  ensemble.conduct({ ...glide, pitch: 1 }, .18);
  assert.equal(events.length, 2);
  assert.equal(first.stopTime, .3);
  assert.ok(events[1].playbackRate.value > 1.9);
  assert.equal(first.buffer, events[1].buffer);
  assert.equal(ensemble.conduct(null, .18), false);
  assert.ok(first.stopTime <= .205);
  assert.ok(events[1].stopTime <= .205);
  assert.equal(ensemble.voices.size, 0);
  for (const source of events) {
    assert.equal(source.output.gain.value, 0);
    source.onended();
    assert.equal(source.output, null);
  }
});

test('pulse and rush align to the song offset, with slower subdivisions for measured movement', () => {
  function render(mood, tempo, confidence = 1) {
    const { ctx, events, ensemble } = fixture(.1);
    for (let i = 0; i < 60; i++) {
      ctx.currentTime = i / 60;
      ensemble.conduct({ mood, tempo, confidence, energy: .9, pitch: .5 }, ctx.currentTime);
      assert.ok(ensemble.voices.size <= 6);
    }
    for (const source of events) {
      assert.ok(source.buffer.getChannelData(0).every(v => Math.abs(v) <= 1));
      assert.equal(source.loop, undefined);
    }
    return [...new Set(events.map(e => +e.startTime.toFixed(3)))];
  }
  assert.deepEqual(render('pulse', 120), [.1, .35, .6, .85]);
  assert.deepEqual(render('pulse', 60), [.1, .6]);
  assert.deepEqual(render('pulse', 180), [.1, .225, .35, .475, .6, .725, .85, .975]);
  assert.deepEqual(render('rush', 60), [.1, .35, .6, .85]);
  assert.deepEqual(render('rush', 60, 0), [.1, .225, .35, .475, .6, .725, .85, .975]);
});

test('transport and master mute clear only the accompaniment; manual hits are separate', async () => {
  const { ctx, events, faders } = fixture();
  const d = new Deck();
  assert.equal(d.conduct(glide), false);
  d._ctx = ctx;
  d._faders = faders;
  d._drums = { left: clip([60]) };
  await d.load(clip([60, 64, 67]), 120);
  assert.equal(d.conduct(glide), false);
  d.playing = true;
  assert.equal(d.strike('left', 1), true);
  const kick = events.at(-1);
  for (const off of [null, { mood: 'still', energy: 1 }, { ...glide, energy: 0 }, {}]) {
    assert.equal(d.conduct(glide), true);
    const pad = events.at(-1);
    assert.equal(d.conduct(off), false);
    assert.ok(pad.stopTime < .03);
    assert.equal(kick.stopTime, undefined);
  }
  d._master = { gain: { setTargetAtTime() {} } };
  d.conduct(glide);
  d.setFX({ volume: 0 });
  assert.equal(d.conduct(glide), false);
  assert.equal(d._accompaniment.voices.size, 0);
  d.setFX({ volume: 1 });
  d.conduct(glide);
  const old = d._accompaniment;
  await d.load(clip([69,72,76]), 128);
  assert.equal(old.voices.size, 0);
  assert.notEqual(old, d._accompaniment);
  assert.equal(d._accompaniment.score.root, 9);
  d.playing = true;
  d.conduct(glide);
  d.seek(d.duration);
  assert.equal(d._accompaniment.voices.size, 0);
  assert.equal(d.conduct(glide), false);
  d.playing = true;
  d.conduct(glide);
  d.pause();
  assert.equal(d.conduct(glide), false);
  assert.equal(d._accompaniment.voices.size, 0);
});
