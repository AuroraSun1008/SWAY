import assert from 'node:assert/strict';
import test from 'node:test';
import { looks, musicMotion } from '../rhythm.js';

const silence = { low: 0, mid: 0, high: 0 };
const bed = { low: 0.09, mid: 0.15, high: 0.06 };
const rates = [24, 60, 120];

function spectrum(hz, db = -14) {
  const binHz = 48000 / 2048;
  const bins = new Float32Array(1024).fill(-Infinity);
  bins[Math.round(hz / binHz)] = db;
  return { ...silence, bins, binHz };
}

test('isolated FFT peaks light one of 16 bands from sub-bass through treble, then fade', () => {
  const frequencies = [47, 70, 117, 187, 281, 398, 586, 844, 1218, 1711, 2390, 3210, 4500, 6280, 9000, 12500];
  for (const [index, hz] of frequencies.entries()) {
    const step = musicMotion();
    const { bands } = step(0, 0.02, spectrum(hz), 0);
    assert.equal(bands.length, 16);
    assert.ok(bands[index] > 0.5 && bands[index] < 1, hz + ' Hz attack');
    assert.equal(bands.filter((x) => x > 0).length, 1);
    const peak = bands[index];
    const tail = step(20, 0.02, silence, 0).bands[index];
    assert.ok(tail > 0 && tail < peak, hz + ' Hz release');
  }
  for (const hz of [0, 19000]) {
    const state = musicMotion()(0, 0.02, spectrum(hz), 0);
    assert.ok(state.bands.every((x) => x === 0));
    assert.equal(state.mix, 0);
  }
});

test('left and right drum impulses overlap, decay independently and drive different accents', () => {
  const step = musicMotion();
  const drums = [{ at: 0, strength: 0.9 }, null];
  const first = step(0, 0.02, silence, 0, drums);
  assert.deepEqual([first.left, first.right, first.air, first.impact], [0.9, 0, 0, 0]);
  for (let i = 20; i < 100; i += 20) step(i, 0.02, silence, 0, drums);
  drums[1] = { at: 100, strength: 0.8 };
  const both = step(100, 0.02, silence, 0, drums);
  assert.ok(both.left > 0 && both.left < 0.8);
  assert.equal(both.right, 0.8);
  assert.equal(both.air, 0);
  const { left, right } = both;
  for (let i = 120; i < 200; i += 20) step(i, 0.02, silence, 0, drums);
  const fading = step(200, 0.02, silence, 0, drums);
  assert.ok(fading.right / right < fading.left / left);
  assert.ok(fading.left < left && fading.right > 0);
  const solo = musicMotion()(100, 0.02, silence, 0, [null, drums[1]]);
  assert.equal(solo.left, 0);
  assert.equal(solo.right, 0.8);
  assert.equal(solo.impact, 0);
});

test('a sustained bass note decays after one attack and retriggers on the next rise', () => {
  const bass = { ...spectrum(47), low: 1 };
  for (const hz of rates) {
    const step = musicMotion();
    const tick = (i, levels) => step(i * 1000 / hz, 1 / hz, levels, 2 * i / hz).impact;
    let peak = tick(0, bass);
    assert.ok(peak > 0.8);
    for (let i = 1; i < hz; i++) {
      const next = tick(i, bass);
      assert.ok(next <= peak, 'unexpected attack at ' + i / hz + 's');
      peak = next;
    }
    for (let i = hz; i < 1.5 * hz; i++) tick(i, silence);
    assert.ok(tick(1.5 * hz, bass) > 0.8);
  }
});

test('120 BPM accents drive all four looks without cutting on every beat', () => {
  const accents = [
    { low: 1, mid: 0.14, high: 0.1 },
    { low: 0.16, mid: 0.8, high: 0.04 },
    { low: 0.21, mid: 0.72, high: 0.3 },
    { low: 0.18, mid: 0.23, high: 1 },
  ];
  for (const hz of rates) {
    const step = musicMotion();
    const scenes = new Set();
    let last = -Infinity, current, hits = 0, peak = 0;
    for (let i = 0; i < hz * 16; i++) {
      const t = i / hz;
      const attack = t % 0.5 < 0.05;
      const levels = attack ? accents[Math.floor(t / 2) % accents.length] : bed;
      const state = step(t * 1000, 1 / hz, levels, 2 * t);
      if (peak < 0.4 && state.impact >= 0.4) hits++;
      peak = state.impact;
      if (current === state.scene) continue;
      assert.ok(attack && t - last >= 1.8, 'cut on a separated accent at ' + t + 's');
      if (current) assert.equal(looks[state.previous], current);
      last = t;
      current = state.scene;
      scenes.add(current);
    }
    assert.equal(hits, 32, hz + ' Hz');
    assert.deepEqual(scenes, new Set(['Pulse', 'Flow', 'Fold', 'Scatter']));
  }
});

test('a steady tone holds its look, silence fades it out and never starts a slideshow', () => {
  const step = musicMotion();
  const tone = spectrum(586);
  const blank = spectrum(586, -Infinity);
  const tick = (i, signal) => step(i * 20, 0.02, signal, i / 25);
  for (let i = 0; i < 300; i++) assert.equal(tick(i, blank).mix, 0);
  const { mix, scene } = tick(300, tone);
  assert.ok(mix > 0 && mix < 1);
  for (let i = 301; i < 900; i++) assert.equal(tick(i, tone).scene, scene);
  assert.ok(tick(900, blank).mix > 0.99);
  for (let i = 901; i < 920; i++) assert.equal(tick(i, blank).scene, scene);
  const fading = tick(920, blank).mix;
  assert.ok(fading > 0 && fading < 0.99);
  for (let i = 921; i < 1500; i++) assert.equal(tick(i, silence).scene, scene);
  assert.ok(tick(1500, silence).mix < 0.001);
});

test('a scene transition keeps the outgoing look and completes smoothly in about half a second', () => {
  for (const hz of rates) {
    const step = musicMotion();
    const tick = (i, scene) => step(i * 1000 / hz, 1 / hz, bed, 2 * i / hz, null, scene);
    for (let i = 0; i < hz; i++) tick(i, 1);
    let progress = 0;
    for (let i = hz; i < hz * 2; i++) {
      const { previous, current, cut } = tick(i, 3);
      assert.deepEqual([previous, current], [1, 3]);
      assert.ok(cut >= progress && cut - progress < 0.1 && cut <= 1);
      const elapsed = (i - hz + 1) / hz;
      if (elapsed < 0.4) assert.ok(cut > 0 && cut < 1);
      if (elapsed >= 0.55) assert.equal(cut, 1);
      progress = cut;
    }
  }
});

test('live drums leave the music clock, cues, frequency peaks and exposure unchanged', () => {
  const dry = musicMotion(5, 13);
  const live = musicMotion(5, 13);
  for (let ms = 0; ms < 9100; ms += 20) {
    const mix = ms % 500 < 100 ? spectrum(70) : bed;
    const { left, right, ...base } = dry(ms, .02, mix, ms / 500);
    const { left: kick, right: snare, ...withFX } = live(ms, .02, mix, ms / 500, [
      { at: ms - ms % 440, strength: .78 }, { at: ms - ms % 680, strength: .64 },
    ]);
    assert.ok(kick > left && snare > right);
    assert.deepEqual(base, withFX);
  }
});
