import { strict as assert } from 'node:assert';
import test from 'node:test';
import { makeScratchDeck } from '../dj-deck.js';
import { PoseTracker } from '../poses.js';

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

// Feed synthetic joint chains through the actual pose debounce. The first
// detection of a hand is neutral, which can already cost 125 ms on a phone.
function landmarks(pinched, x, y, aspect) {
  const thumb = pinched
    ? [
        [-0.52, 0.06],
        [-0.61, -0.2],
        [-0.49, -0.39],
      ]
    : [
        [-0.45, 0.34],
        [-0.67, 0.11],
        [-0.87, -0.02],
      ];
  const points = [[0, 0.82], [-0.28, 0.55], ...thumb];
  for (let i = -1; i <= 2; i++) {
    for (const t of [0, 0.45, 0.74, 1])
      points.push([i * 0.24 * (1 + 0.24 * t), Math.abs(i) * 0.045 - 0.18 - t * (i === 2 ? 0.72 : 0.92)]);
  }
  if (pinched) points.splice(6, 3, [-0.23, -0.55], [-0.35, -0.61], [-0.46, -0.41]);
  return points.map(([a, b]) => ({
    x: 1 - x - ((pinched ? -1 : 1) * a * 0.15) / aspect,
    y: y + b * 0.15,
    z: 0,
  }));
}

test('one early push and pull, with the other hand cutting once, survives uneven phone frame timing', () => {
  for (const aspect of [9 / 16, 16 / 9])
    for (const fps of [8, 10, 12, 15])
      for (const start of [0, 25, 50, 80, 110])
        for (const duration of [160, 210, 260, 350])
          for (let phase = 1; phase <= 5; phase++) {
            const read = makeScratchDeck(),
              tracker = new PoseTracker();
            const travel = Math.min(0.18, (0.85 * 0.15) / aspect);
            let i = 0,
              previous = 1;
            const directions = [];
            for (let t = 0; t < 1100; t += (1000 / fps) * (1 + 0.25 * Math.cos(phase + 2 * i++))) {
              const p = Math.max(0, 1 - Math.abs(t - start - duration) / duration);
              const cut = Math.min(1, Math.max(0, (t - start) / duration));
              const hands = tracker.update(
                [
                  landmarks(false, 0.22, 0.53 - 0.135 * p, aspect),
                  landmarks(true, 0.8 - travel * cut, 0.52, aspect),
                ],
                aspect,
                t
              );
              const { speed, level } = read(hands, aspect, t);
              if (speed && Math.sign(speed) !== directions.at(-1)) directions.push(Math.sign(speed));
              if (t > start + 2 * duration + 250) assert.equal(speed, 0);
              assert.ok(level <= previous + 0.001);
              previous = level;
            }
            assert.deepEqual(directions, [1, -1]);
            assert.equal(previous, 0);
            const released = read([], aspect, 1120);
            assert.equal(released.speed, null);
            assert.equal(released.level, 1);
          }
});

test('a candidate alone, stale pickup, jump, or camera rotation cannot apply a stored displacement', () => {
  const aspect = 9 / 16;
  for (const interrupted of ['gap', 'lift', 'reset', 'rotate', 'jump', 'identity']) {
    const read = makeScratchDeck(),
      tracker = new PoseTracker();
    const pending = tracker.update(
      [landmarks(false, 0.21, 0.6, aspect), landmarks(true, 0.9, 0.5, aspect)],
      aspect,
      0
    );
    assert.ok(pending.every((h) => h.pose === 'neutral'));
    const first = read(pending, aspect, 0);
    assert.equal(first.speed, null);
    assert.equal(first.level, 1);
    if (interrupted === 'lift') read([], aspect, 45);
    if (interrupted === 'reset') read.reset();
    const next = [
      palm(interrupted === 'jump' ? 0.12 : 0.5, 0.21),
      pinch(interrupted === 'jump' ? 0.31 : 0.72),
    ];
    if (interrupted === 'identity') next.forEach((h) => (h.id += 2));
    const after = read(next, interrupted === 'rotate' ? 16 / 9 : aspect, interrupted === 'gap' ? 255 : 150);
    assert.equal(after.speed, null);
    assert.equal(after.level, 1);
  }
});
