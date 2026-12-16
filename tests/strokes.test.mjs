import test from 'node:test';
import assert from 'node:assert/strict';
import { PoseTracker } from '../poses.js';
import { makeStrokes } from '../strokes.js';

// A synthetic palm and articulated fingers in palm-length units. Feed actual
// landmarks through the tracker so its smoothing and role assignment run too.
function hand(aspect, { size = 0.16, x = 0.3, y = 0.53, angle = 0, width = 1, length = 1, digits = 2 } = {}) {
  const joints = [
    [0, 0.8],
    [-0.28, 0.55],
    [-0.46, 0.35],
    [-0.68, 0.16],
    [-0.9, -0.06],
  ];
  for (let i = 0; i < 4; i++) {
    const a = (i - 1) * 0.24;
    joints.push([a, -0.2]);
    if (i + 1 < digits) joints.push([a, -0.59], [a, -0.87], [a, -1.1]);
    else joints.push([a, -0.3, -0.2], [a, -0.1, -0.33], [a, 0.15, -0.17]);
  }
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return joints.map(([a, b, z = 0]) => ({
    x: 1 - x - (size * (width * a * c - length * b * s)) / aspect,
    y: y + size * (width * a * s + length * b * c),
    z: (z * size) / aspect,
  }));
}

const rates = [15, 20, 30, 40];
function rig(hz, aspect = 4 / 3) {
  const tracker = new PoseTracker(),
    strokes = makeStrokes(),
    hits = [[], []];
  let now = 0;
  function step(options, frames = 1, skip = 0) {
    now += skip;
    for (let i = 0; i < frames; i++) {
      const hands = tracker.update(
        options.map((o) => hand(aspect, o)),
        aspect,
        now
      );
      strokes(hands, aspect, now).forEach((strength, side) => {
        assert.ok(strength >= 0 && strength <= 1);
        if (strength)
          hits[side].push({
            now,
            strength,
            pose: hands.find((h) => h.side === (side ? 'right' : 'left')).pose,
          });
      });
      now += 1000 / hz;
    }
  }
  return { step, hits };
}

test('A quick push with thumb + index held produces one hit and stays silent at full extension', () => {
  for (const hz of rates) {
    const { step, hits } = rig(hz);
    step([{}], hz);
    const n = Math.round(0.13 * hz);
    for (let i = 1; i <= n; i++) step([{ size: 0.16 + (0.05 * i) / n }]);
    step([{ size: 0.21 }], hz);
    step([{ size: 0.14 }]);
    step([{ size: 0.21 }], hz);
    step([]);
    step([{ size: 0.21 }], hz);
    assert.deepEqual(
      hits.map((h) => h.length),
      [1, 0]
    );
    assert.equal(hits[0][0].pose, 'chord');
    assert.ok(hits[0][0].now - 1000 < 160);
  }
});

test('At 15 Hz a peak between frames still registers once per stroke', () => {
  const { step, hits } = rig(15);
  step([{}], 15);
  for (let i = 0; i < 75; i++) {
    const t = ((i + 0.07) / 15) % 0.5;
    const pulse = t < 0.25 ? (1 - Math.cos((t * Math.PI) / 0.125)) / 2 : 0;
    step([{ size: 0.16 * (1 + 0.27 * pulse) }]);
  }
  assert.equal(hits[0].length, 10);
});

test('Repeated pushes rearm on pullback, with both hands striking independently', () => {
  for (const hz of rates) {
    const { step, hits } = rig(hz, 16 / 9);
    const n = Math.round(hz * 0.13);
    const pair = (left, right) => [
      { x: 0.69, size: 0.19 * right, digits: 5 },
      { x: 0.27, size: 0.135 * left },
    ];
    step(pair(1, 1), hz);
    for (let beat = 0; beat < 6; beat++) {
      for (let i = 1; i <= 2 * n; i++) {
        const size = 1 + 0.32 * (1 - Math.abs(i / n - 1));
        step(pair(size, beat % 2 === 0 ? size : 1));
      }
    }
    step(pair(1, 1), hz);
    assert.deepEqual(
      hits.map((h) => h.length),
      [6, 3],
      hz + ' Hz'
    );
    assert.deepEqual(
      hits[1].map((h) => h.now),
      hits[0].filter((_, i) => i % 2 === 0).map((h) => h.now)
    );
  }
});

test('Velocity determines strength, while a gradual reach stays silent', () => {
  const push = (frames) => {
    const { step, hits } = rig(30);
    step([{}], 15);
    for (let i = 1; i <= frames; i++) step([{ size: 0.16 + (0.06 * i) / frames }]);
    step([{ size: 0.22 }], 15);
    return hits[0];
  };
  assert.equal(push(35).length, 0);
  assert.ok(push(3)[0].strength > push(7)[0].strength);
});

test('A single high or low outlier, camera gap, or reacquisition at a new depth cannot strike', () => {
  for (const hz of rates) {
    const { step, hits } = rig(hz);
    step([{}], hz);
    for (const size of [0.25, 0.085]) {
      step([{ size }]);
      step([{}], hz);
    }
    step([]);
    step([{ size: 0.215 }], hz);
    step([{ size: 0.28 }], hz, 170);
    step([], hz);
    step([{ size: 0.12 }], hz);
    assert.deepEqual(hits, [[], []]);
  }
});

test('Wrist rotation, foreshortening, horizontal scratching and note changes do not strike', () => {
  for (const hz of rates) {
    for (const gesture of [
      (u) => ({ angle: 1.2 * u, size: 0.16 + 0.04 * u }),
      (u) => ({ length: 0.58 + 0.42 * u }),
      (u) => ({ width: 0.66 + 0.34 * u }),
      (u) => ({ x: 0.26 + 0.4 * u, size: 0.16 + 0.047 * u }),
      (u) => ({ digits: Math.floor(1 + 4 * u), width: 1 + 0.08 * u }),
    ]) {
      const { step, hits } = rig(hz);
      step([gesture(0)], hz);
      const n = Math.round(hz * 0.13);
      for (let i = 1; i <= n; i++) step([gesture(i / n)]);
      step([gesture(1)], hz);
      assert.deepEqual(hits, [[], []], hz + ' Hz: ' + gesture);
    }
  }
});

test('on a phone the initial rise can be faster than the final peak, and still only strikes once', () => {
  for (const hz of [10, 12, 15, 20, 24]) {
    const { step, hits } = rig(hz, 9 / 16);
    step([{ size: 0.12 }], 4);
    for (const scale of [1.03, 1.24, 1.26, 1.26, 1.2, 1.05, 1]) {
      step([{ size: 0.12 * scale }]);
    }
    step([{ size: 0.12 }], hz);
    assert.equal(hits[0].length, 1, String(hz));
    assert.deepEqual(hits[1], []);
  }
});

test('low frame rate support requires independent growth on both axes, never one enlarged frame', () => {
  for (const hz of [8, 10, 12]) {
    for (const scale of [1, 1.05]) {
      const { step, hits } = rig(hz, 9 / 16);
      step([{ size: 0.12 }], 5);
      step([{ size: 0.12, width: scale }]);
      step([{ size: 0.16 }]);
      step([{ size: 0.12 }], 5);
      assert.deepEqual(hits, [[], []]);
    }
  }
});
