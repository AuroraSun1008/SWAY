import assert from 'node:assert/strict';
import test from 'node:test';
import { deckTheme, paperForRim, reflection, samplePaper } from '../paper.js';

const gold = [255, 174, 50, 255];
const blue = [116, 220, 255, 255];

function print(rim, rest = rim) {
  const data = new Uint8ClampedArray(40 * 40 * 4);
  for (let i = 0; i < 1600; i++) {
    const radius = Math.hypot((i % 40) - 19.5, Math.floor(i / 40) - 19.5);
    data.set(radius >= 16 && radius < 20 ? rim : rest, i * 4);
  }
  return data;
}

test('warm and cool disc edges get contrasting backgrounds', () => {
  const warm = paperForRim(print(gold), 40);
  const cool = paperForRim(print(blue), 40);
  const [r, , b] = reflection(warm);
  const [r2, , b2] = reflection(cool);
  assert.ok(b > r);
  assert.ok(r2 > b2);
});

test('large central artwork and cropped square corners do not shift the background', () => {
  assert.equal(paperForRim(print(gold, blue), 40), paperForRim(print(gold), 40));
  assert.equal(paperForRim(print(blue, gold), 40), paperForRim(print(blue), 40));
});

test('each rim colour family gets its contrasting paper', () => {
  for (const [rim, expected] of [
    [[255, 74, 1], '#003bff'],
    [[244, 27, 8], '#003bff'],
    [[20, 63, 177], '#ff5a00'],
    [[116, 220, 255], '#ff5a00'],
    [[154, 74, 241], '#e4ff00'],
    [[255, 98, 184], '#35ff62'],
    [[34, 214, 84], '#ff2492'],
    [[6, 237, 235], '#ff4627'],
    [[17, 16, 20], '#00edff'],
    [[239, 233, 221], '#003bff'],
  ])
    assert.equal(paperForRim(print([...rim, 255]), 40), expected, rim.join(','));
});

test('a red-orange rim stays royal blue through dark shadows and transparent patches', () => {
  const colors = [
    [255, 87, 0, 255],
    [205, 28, 9, 255],
    [253, 25, 35, 255],
    [17, 12, 14, 255],
    [30, 15, 27, 255],
    [35, 36, 92, 255],
    [12, 154, 255, 0],
    [0, 223, 255, 65],
  ];
  const pixels = print(blue);
  for (let i = 0; i < 1600; i++) pixels.set(colors[i % colors.length], i * 4);
  assert.equal(paperForRim(pixels, 40), '#003bff');
});

test('keep the original colour when canvas readback is unavailable', () => {
  assert.equal(samplePaper(null, '#ff5a00'), '#ff5a00');
});

test('the deck labels and actions remain legible in all colourways', () => {
  function luminance(hex) {
    return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
      const v = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
      return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
  }
  function contrast(a, b) {
    const x = luminance(a),
      y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  for (const paper of [
    '#003bff',
    '#d60040',
    '#ff5a00',
    '#ff4627',
    '#e4ff00',
    '#ff2492',
    '#35ff62',
    '#00edff',
  ]) {
    const { ink, action, label } = deckTheme(paper);
    assert.ok(contrast(ink, paper) >= 4.5, paper);
    assert.ok(contrast(action, label) >= 4.5, paper);
    assert.ok(contrast(action, paper) >= 3, paper);
  }
});
