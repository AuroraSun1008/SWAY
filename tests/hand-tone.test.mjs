import { strict as assert } from 'node:assert';
import test from 'node:test';
import { PoseTracker } from '../poses.js';
import { makeExpression } from '../expression.js';
import { makeHandTone } from '../hand-tone.js';

// Articulated thumb/index paths measured in palm lengths. Convert the
// rotating hand from palm coordinates to unmirrored camera coordinates.
const aspect = 9 / 16;
const mix = (a, b, t) => a.map((v, i) => v + ((b[i] ?? 0) - v) * t);
function joints(
  { gap = 1, x = 0.29, y = 0.51, size = 0.105, roll = 0, curl = 0, others = true, side = 1, pose } = {},
  ratio = aspect
) {
  const points = [
    [0, 0.8, 0],
    [-0.28, 0.55, 0],
  ];
  const thumb = [
    [-0.52, 0.06, 0],
    [-0.61, -0.2, 0],
    [-0.49, -0.39, 0],
  ];
  const spread = [
    [-0.45, 0.34, 0],
    [-0.67, 0.11, 0],
    [-0.9, 0.07, 0],
  ];
  const folded = [
    [-0.37, 0.3, 0],
    [-0.19, 0.22, 0],
    [0.11, 0.16, 0],
  ];
  for (let i = 0; i < 3; i++)
    points.push(mix(mix(thumb[i], spread[i], gap), folded[i], pose && pose !== 'thumb' ? 1 : curl));
  const curled = [
    [0, -0.15, -0.23],
    [0, 0.1, -0.31],
    [0, 0.36, -0.18],
  ];
  const pinched = [
    [-0.23, -0.55, 0],
    [-0.35, -0.61, 0],
    [-0.46, -0.41, 0],
  ];
  for (let d = 0; d < 4; d++) {
    const a = (d - 1) * 0.24;
    points.push([a, -0.2, 0]);
    for (const [j, k] of [0.45, 0.74, 1].entries()) {
      let pos = [a * (1 + 0.22 * k), -0.2 - 0.86 * k, 0];
      if (!d) pos = mix(pinched[j], pos, gap);
      const bend = pose ? Number(pose !== ['index', 'middle', 'ring', 'pinky'][d]) : d && !others ? 1 : curl;
      points.push(mix(pos, [a, -0.2 + curled[j][1], curled[j][2]], bend));
    }
  }
  return points.map(([a, b, z]) => ({
    x: 1 - x - (side * size * (a * Math.cos(roll) - z * Math.sin(roll))) / ratio,
    y: y + b * size,
    z: (size * (z * Math.cos(roll) + a * Math.sin(roll))) / ratio,
  }));
}

const rates = [8, 10, 12, 15, 24, 30, 60];
function rig(fps, ratio = aspect) {
  const tracker = new PoseTracker(),
    read = makeHandTone();
  let now = -1000 / fps;
  return (...poses) => {
    now += 1000 / fps;
    return read(
      tracker.update(
        poses.map((p) => joints(p, ratio)),
        ratio,
        now
      ),
      ratio,
      now
    );
  };
}
const unit = (x) => Math.max(0, Math.min(1, x));

test('one thumb-index spread bends upward and holds, even edge-on and with the other fingers curled', () => {
  for (const hz of rates)
    for (const ratio of [aspect, 3 / 4, 16 / 9])
      for (const roll of [0, 1.3])
        for (const others of [false, true]) {
          const read = rig(hz, ratio);
          let high = 0,
            mid = 0;
          for (let i = 0; i < 2 * hz; i++) {
            const t = i / hz,
              gap = unit(Math.min((t - 0.25) / 0.45, (1.64 - t) / 0.45));
            const { left, right } = read({ gap, others, roll });
            const label = JSON.stringify({ hz, ratio, roll, others, t, gap, left });
            assert.equal(right, null);
            assert.equal(left?.bass, 0, label);
            if (t < 0.25) assert.equal(left.semitones, 0);
            if (t > 0.37 && t < 0.65 && left.semitones > 0.2) mid++;
            if (t > 0.83 && t < 1.18 && left.semitones > 4.7) high++;
            if (t > 1.8) assert.equal(left.semitones, 0, label);
          }
          assert.ok(high && mid, [hz, ratio, roll, others]);
        }
});

test('a partly open pair can widen without requiring tip contact', () => {
  for (const hz of rates) {
    const read = rig(hz);
    let max = 0;
    for (let i = 0; i < hz; i++) {
      const { left } = read({ gap: 0.46 + 0.54 * unit((i / hz) * 2) });
      max = Math.max(max, left?.semitones ?? 0);
    }
    assert.ok(max > 4.5, String(hz));
  }
});

test('closing one hand adds bass and lowers only that side, reopening it does not raise pitch', () => {
  for (const hz of rates) {
    const read = rig(hz);
    for (let i = 0; i < hz * 2; i++) {
      const t = i / hz,
        curl = unit(Math.min((t - 0.3) / 0.25, (1.5 - t) / 0.25));
      const { left, right } = read({ curl }, { x: 0.7, side: -1 });
      const label = JSON.stringify({ hz, t, curl, left, right });
      assert.equal(right, null, label);
      assert.ok(!left || left.semitones <= 0, label);
      if (t > 0.82 && t < 1.2) assert.ok(left?.bass > 0.85 && left.semitones < -3.5, label);
      if (t > 1.7) assert.equal(left, null, label);
    }
  }
});

test('two hands play opposite intervals in either detector order, losing a hand clears only that side', () => {
  const read = rig(15);
  for (let i = 0; i < 22; i++) {
    const pair = [
      { x: 0.24, curl: unit((i - 3) / 6) },
      { x: 0.73, side: -1, gap: unit((i - 3) / 6) },
    ];
    const { left, right } = read(...(i % 2 ? pair.reverse() : pair));
    if (i > 12) {
      assert.equal(left?.semitones, -4);
      assert.equal(right?.semitones, 5);
    }
  }
  const out = read({ x: 0.73, side: -1 });
  assert.equal(out.left, null);
  assert.equal(out.right?.semitones, 5);
  assert.deepEqual(read(), { left: null, right: null });
});

test('open hand entry, depth, wrist rolls and single-finger pads cannot arm pitch', () => {
  for (const hz of rates)
    for (const pose of [undefined, 'thumb', 'index', 'middle', 'ring', 'pinky']) {
      const read = rig(hz);
      for (let i = 0; i < hz; i++) {
        const { left, right } = read({
          x: 0.32 + 0.04 * Math.sin(i),
          size: 0.11 + 0.02 * Math.sin(i * 0.4),
          roll: 1.42 * Math.sin((i / hz) * 3),
          pose,
        });
        assert.equal(right, null);
        assert.equal(left, null, JSON.stringify({ pose, i, hz, left }));
      }
    }
});

test('tremor and single-frame gaps cannot latch a note; losing identity or resetting clears bends', () => {
  const read = makeHandTone();
  let now = 0;
  const one = (tipGap, id = 1, side = 'right') =>
    read([{ id, side, tipGap, pinchReady: true, fistCurl: 0 }], aspect, (now += 65))[side];
  for (let i = 0; i < 40; i++) assert.ok(!one(i === 12 ? 0.15 : 0.68 + 0.025 * Math.cos(i))?.semitones);
  for (const d of [0.21, 0.19, 0.37, 0.54, 0.76, 1.05, 1.19]) one(d);
  assert.ok(one(1.12)?.semitones > 4.5);
  assert.equal(one(1.12, 2), null);
  for (const d of [0.21, 0.19, 0.37, 0.54, 0.76, 1.05, 1.19]) one(d);
  assert.ok(one(1.12)?.semitones > 4.5);
  read.reset();
  assert.equal(one(1.12), null);
});

test('a clear single-frame start responds immediately before pose debounce or a hold timeout', () => {
  for (const hz of [10, 15, 30]) {
    const open = rig(hz),
      close = rig(hz);
    for (let i = 0; i < 3; i++) {
      open({ gap: 0 });
      close({});
    }
    let pitch = open({ gap: 0.17 }).left;
    let low = close({ curl: 1 }).left;
    assert.ok(pitch?.semitones > 0.3 && pitch.semitones <= 1.6);
    assert.ok(low?.semitones < -0.9 && low.bass > 0);
    pitch = open({ gap: 0.78 }).left;
    low = close({ curl: 1 }).left;
    assert.ok(pitch?.semitones > 2.5 && low?.bass > 0.85);
  }
});

test('a distant hand with jitter stays neutral and re-closing a played pinch returns to the original note', () => {
  for (const gap of [0, 0.18, 0.5, 1]) {
    const tracker = new PoseTracker(),
      read = makeHandTone();
    let seed = 1293;
    const n = () => ((seed = (seed * 16807) % 2147483647) / 1073741824 - 1) * 0.0025;
    for (let i = 0; i < 150; i++) {
      const points = joints({ gap, size: 0.08 }).map((p) => ({ x: p.x + n(), y: p.y + n(), z: p.z + n() }));
      const state = read(tracker.update([points], aspect, i * 60), aspect, i * 60);
      assert.ok(!state.left?.semitones && !state.left?.bass);
    }
  }
  const read = rig(15);
  for (const gap of [0, 0, 0.3, 0.6, 0.9, 1, 0.6, 0.2, 0.13, 0.13, 0.13]) read({ gap });
  assert.equal(read({ gap: 0.13 }).left?.semitones, 0);
});

test('a gradual close starts to change the audio while the hand still reads as a palm', () => {
  for (const fps of [10, 15, 30]) {
    const read = rig(fps);
    for (let i = 0; i < 5; i++) read({});
    const first = read({ curl: 0.18 }).left;
    assert.ok(first?.bass > 0.1 && first.semitones < -0.25, JSON.stringify({ fps, first }));
    const next = read({ curl: 0.35 }).left;
    assert.ok(next.semitones <= first.semitones);
  }
});

test('portrait Flow responds to simultaneous stereo attacks, holds and releases without muting or drumming', () => {
  for (const fps of [8, 10, 12, 15, 20, 24, 30, 60])
    for (const ratio of [9 / 16, 3 / 4])
      for (const roll of [0, 0.7, 1.25])
        for (const swap of [true, false]) {
          const flow = makeExpression(),
            track = new PoseTracker();
          for (let frame = 0; frame < 16; frame++) {
            const now = (1000 * frame) / fps;
            const amount = frame <= 2 ? 0 : frame < 9 ? (frame - 2) / 6 : frame < 12 ? 1 : 0;
            const points = [0, 1].map((i) =>
              joints(
                {
                  roll,
                  x: i ? 0.72 : 0.28,
                  side: i ? -1 : 1,
                  ...(!!i === swap ? { gap: amount } : { curl: amount }),
                },
                ratio
              )
            );
            const hands = track.update(frame % 2 ? points.reverse() : points, ratio, now);
            const state = flow(hands, ratio, now);
            const up = state.tones[swap ? 'right' : 'left']?.semitones || 0;
            const down = state.tones[swap ? 'left' : 'right']?.semitones || 0;
            const label = JSON.stringify({ fps, ratio, roll, swap, frame, up, down });
            assert.ok(
              !state.hits.some(Boolean) && state.snapshot.level === 1 && state.snapshot.open === 1,
              label
            );
            if (frame === 3) assert.ok(up > 0.25 && down < -0.25, label);
            if (frame === 8) assert.ok(up > 4 && down < -3.2, label);
            if (frame === 15) assert.ok(Math.abs(down) + Math.abs(up) < 0.1, label);
          }
        }
});
