import assert from 'node:assert/strict';
import test from 'node:test';
import { crate } from '../crate.js';
import { day } from '../music/day/tracks.js';
import { night } from '../music/night/tracks.js';
import { trackScore } from '../score.js';

const clip = {
  file: { name: 'mix.m4a' },
  duration: 92.81,
  bpm: 128,
  palette: 4,
  waveform: [0.12, 0.9, 0.52, 1],
};

test('the nine built-ins keep their designated shapes, even when titles are edited', () => {
  const library = [
    { url: 'prism.m4a', title: 'Prism Rush' },
    { url: 'undertow.m4a', title: 'Undertow' },
    { url: 'after.m4a', title: 'After Hours' },
    ...crate,
  ];
  assert.equal(library.length, 9);
  for (const [shape, track] of library.entries()) {
    assert.equal(trackScore({ title: track.title }).shape, shape);
    assert.equal(trackScore({ ...track, title: 'renamed', waveform: clip.waveform }).shape, shape);
  }
  assert.equal(new Set(library.map((t) => trackScore(t).seed)).size, 9);
});

test('file scores use audio, independent of late tags, artwork, filenames and array storage', () => {
  const expected = trackScore(clip);
  const renamed = {
    ...clip,
    file: { name: 'other.wav' },
    title: 'Still',
    artist: 'New',
    cover: 'blob:cover',
  };
  assert.deepEqual(trackScore(renamed), expected);
  assert.deepEqual(trackScore({ ...clip, waveform: Float32Array.from(clip.waveform) }), expected);
  for (const edit of [
    { waveform: [...clip.waveform].reverse() },
    { bpm: 115 },
    { duration: 95 },
    { palette: 1 },
  ]) {
    assert.notEqual(trackScore({ ...clip, ...edit }).seed, expected.seed);
  }
});

test('tempo, sustained energy and envelope contrast each affect motion', () => {
  const drive = (bpm, waveform) => trackScore({ ...clip, bpm, waveform }).drive;
  assert.ok(drive(170) > drive(80));
  assert.ok(drive(120, [1, 1]) > drive(120, [0.3, 0.3]));
  assert.ok(drive(120, [0.1, 0.9]) > drive(120, [0.5, 0.5]));
});

test('imports span multiple shapes, with stable bounded outputs for missing and malformed measurements', () => {
  const clips = Array.from({ length: 48 }, (_, i) => ({ ...clip, waveform: [1, i / 48, 0.3] }));
  assert.ok(new Set(clips.map((t) => trackScore(t).shape)).size >= 6);
  for (const t of [
    ...clips,
    null,
    {},
    { title: 'demo' },
    { bpm: NaN, duration: Infinity, waveform: [-2, NaN, 9] },
  ]) {
    const score = trackScore(t);
    assert.deepEqual(trackScore(t), score);
    assert.ok(Number.isInteger(score.shape) && score.shape >= 0 && score.shape < 9);
    assert.ok(score.seed >= 0 && score.seed <= 1);
    assert.ok(score.drive >= 0 && score.drive <= 1);
  }
});

test('each library track keeps a distinct form and automatic palette pair after analysis', () => {
  const files = ['prism.m4a', 'undertow.m4a', 'after.m4a', ...[...crate, ...day, ...night].map((t) => t.url)];
  const pairs = new Set();
  for (const url of files) {
    const original = trackScore({ url });
    const decoded = trackScore({ url, waveform: clip.waveform, duration: 100, bpm: 130, palette: 4 });
    assert.deepEqual([decoded.shape, decoded.color], [original.shape, original.color], url);
    assert.ok(decoded.shape >= 0 && decoded.shape < 9 && decoded.color >= 0 && decoded.color < 12);
    const key = decoded.shape + '/' + decoded.color;
    assert.ok(!pairs.has(key), url + ' has a repeated pairing');
    pairs.add(key);
  }
});
