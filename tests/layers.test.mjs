import test from 'node:test';
import assert from 'node:assert/strict';
import { makeLayers, advanceLayers } from '../layers.js';
import { setupShow } from '../concert.js';

const hand = (...notes) => ({
  active: true,
  notes,
  pose: notes.length > 1 ? 'chord' : notes[0] || 'palm',
  depth: 0.5,
});
const step = (voices, input, n = 1, hz = 60) => {
  for (let i = 0; i < n; i++) advanceLayers(voices, input, 1 / hz);
};
test('Adding then removing a thumb preserves the index throughout both fades', () => {
  const voices = makeLayers();
  const [, thumb, index] = voices;
  step(voices, hand('index'), 40);
  assert.equal(index.level, 1);
  step(voices, hand('thumb', 'index'));
  assert.ok(thumb.level > 0 && thumb.level < 0.07);
  assert.equal(index.level, 1);
  step(voices, hand('thumb', 'index'), 40);
  assert.equal(index.gain, 0.5);
  assert.equal(thumb.gain, 0.5);
  step(voices, hand('index'));
  assert.ok(thumb.level > 0.9 && thumb.level < 1);
  step(voices, hand('index'), 40);
  assert.equal(thumb.level, 0);
  assert.equal(index.gain, 1);
});
test('Rapid re-triggering keeps gains continuous without sudden brightness spikes', () => {
  const voices = makeLayers();
  const phrase = [
    hand('index'),
    hand('thumb', 'index'),
    hand('thumb', 'index', 'ring'),
    hand('thumb'),
    hand('fist'),
    hand(),
    { active: false },
  ];
  for (let i = 0; i < 240; i++) {
    const before = voices.map((v) => v.gain);
    step(voices, phrase[Math.floor(i / 7) % phrase.length]);
    assert.ok(voices.every((v, j) => v.gain >= 0 && Math.abs(v.gain - before[j]) < 0.16));
    assert.ok(voices.reduce((sum, v) => sum + v.gain, 0) < 1.00001);
  }
});
test('Attack timing is consistent at 30, 60 and 120 Hz', () => {
  const states = [30, 60, 120].map((hz) => {
    const voices = makeLayers();
    step(voices, hand('pinky', 'index'), hz * 0.1, hz);
    return voices[2].level;
  });
  assert.ok(Math.max(...states) - Math.min(...states) < 1e-6);
  assert.ok(states[0] > 0.5 && states[0] < 0.8);
});
test('Two banks can hold six independent voices through fusion and after release', () => {
  const uniforms = {};
  const show = setupShow(uniforms);
  const pair = [hand('thumb', 'index', 'ring'), hand('middle', 'pinky', 'ring')];
  for (let i = 0; i < 150; i++) {
    show(i * 16, 0.016, { pair, fusion: i > 50 && i < 100 ? 1 : 0 }, [], null, i * 0.02);
    if (i === 99) assert.ok(uniforms.fusion.value > 0.98);
    if (i > 50)
      for (const [j, bank] of show.layers.entries()) {
        assert.deepEqual(
          bank
            .filter((v) => v.gain > 0.01)
            .map((v) => v.name)
            .sort(),
          [...pair[j].notes].sort()
        );
      }
  }
  assert.ok(uniforms.fusion.value < 0.001);
  assert.equal(uniforms.epicenter.value.lengthSq(), 0);
});
