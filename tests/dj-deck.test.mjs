import { strict as assert } from 'node:assert';
import test from 'node:test';
import { makeScratchDeck } from '../dj-deck.js';

const palm = (y = 0.5, x = 0.28) => ({ pose: 'palm', palmX: x, palmY: y, id: 1, size: 0.15 });
const pinch = (x = 0.8) => ({ pose: 'pinch', palmX: x, palmY: 0.5, id: 2, size: 0.15 });
const arm = (read) => {
  assert.equal(read([palm()], 1, 0).speed, null);
  assert.equal(read([palm()], 1, 60).speed, null);
  assert.equal(read([palm()], 1, 120).speed, 0);
};

test('single baby scratch on a stationary hold, across frame rates and camera orientations', () => {
  for (const aspect of [9 / 16, 16 / 9]) {
    for (const rate of [15, 24, 30, 60]) {
      const read = makeScratchDeck();
      let forward = false,
        reverse = false;
      for (let i = 0; i <= rate; i++) {
        const t = i / rate;
        const y = 0.5 - 0.6 * Math.max(0, 0.25 - Math.abs(t - 0.5));
        const { speed, level } = read([palm(y)], aspect, t * 1000);
        if (t < 0.12) assert.equal(speed, null);
        else if (t <= 0.25 || t > 0.85) assert.equal(speed, 0);
        else if (t > 0.33 && t <= 0.5) {
          assert.ok(speed > 0.95 && speed < 1.3);
          forward = true;
        } else if (t > 0.58 && t <= 0.75) {
          assert.ok(speed < -0.95 && speed > -1.3);
          reverse = true;
        }
        assert.equal(level, 1);
      }
      assert.ok(forward && reverse);
      assert.equal(read([{ ...palm(), pose: 'fist' }], aspect, 1030).speed, null);
    }
  }
});

test('right-hand pinch cuts independently, even when the tracker changes detection order', () => {
  for (const aspect of [9 / 16, 16 / 9]) {
    const read = makeScratchDeck();
    for (let i = 0; i <= 5; i++) read([palm()], aspect, i * 40);
    const travel = Math.min(0.18, (0.85 * 0.15) / aspect);
    let previous = 1;
    for (let i = 0; i <= 4; i++) {
      const hands = [palm(0.5 - 0.025 * i), pinch(0.8 - (travel * i) / 4)];
      const { speed, level } = read(i % 2 ? hands.reverse() : hands, aspect, 240 + 40 * i);
      if (i) {
        assert.ok(speed > 0);
        assert.ok(level < previous);
      }
      previous = level;
    }
    assert.equal(previous, 0);
    assert.equal(read([pinch(0.8 - travel)], aspect, 440).speed, null);
    assert.equal(read([pinch(0.8 - travel / 2)], aspect, 480).level.toFixed(1), '0.5');
    assert.equal(read([pinch(0.8)], aspect, 520).level, 1);
    read([pinch(0.8 - travel / 2)], aspect, 560);
    assert.equal(read([], aspect, 600).level, 1);
  }
});

test('wrong side, fingertip changes, position jitter and tracker gaps cannot make a scratch', () => {
  const read = makeScratchDeck();
  assert.equal(read([palm(0.5, 0.76), pinch(0.28)], 1, -40).speed, null);
  arm(read);
  for (let t = 140; t < 600; t += 20) {
    assert.equal(read([{ ...palm(0.5 + 0.002 * Math.cos(t)), y: Math.sin(t) }], 1, t).speed, 0);
  }
  assert.equal(read([palm(0.1)], 1, 600).speed, null);
  assert.equal(read([palm()], 1, 890).speed, null);
  assert.equal(read([], 1, 930).speed, null);
  assert.equal(read([palm(0.42)], 1, 970).speed, null);
  read.reset();
  arm(read);
  assert.equal(read([{ ...palm(0.48), id: 5 }], 1, 160).speed, null);
  assert.equal(read([palm(0.45)], 9 / 16, 200).speed, null);
});
