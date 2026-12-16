import test from 'node:test';
import assert from 'node:assert/strict';
import { PoseTracker } from '../poses.js';
import { captureGesture, validGesture, similarGesture, makeGestureMatcher } from '../custom-gestures.js';

// Synthetic joint chains through the actual mirror, smoothing and hand tracker.
function take(
  path = () => ({}),
  { fps = 30, seconds = 1.7, aspect = 4 / 3, flip = 1, scale = 0.14, noise = 0 } = {}
) {
  const tracker = new PoseTracker();
  let seed = 76;
  const jitter = () => noise * ((seed = (seed * 16807) % 2147483647) / 1073741824 - 1);
  return Array.from({ length: Math.floor(fps * seconds) + 1 }, (_, i) => {
    const now = (i * 1000) / fps;
    const { x = 0.27, y = 0.51, angle = 0, size = scale, digits = '1100', thumb = 0 } = path(i / fps);
    const joints = [
      [0, 0.8],
      [-0.34, 0.51],
      [-0.43, 0.27],
      [-0.31 - 0.25 * thumb, 0.19],
      [-0.08 - 0.82 * thumb, 0.09],
    ];
    for (let d = 0; d < 4; d++) {
      const a = (d - 1) * 0.24;
      joints.push([a, -0.2]);
      for (const k of [0.4, 0.77, 1]) joints.push([a, -0.2 + (+digits[d] ? -0.87 * k : -0.12 + 0.44 * k)]);
    }
    const landmarks = joints.map(([a, b]) => ({
      x: 1 - x - ((a * flip * Math.cos(angle) - b * Math.sin(angle)) * size) / aspect + jitter(),
      y: y + (a * flip * Math.sin(angle) + b * Math.cos(angle)) * size + jitter(),
      z: 0,
    }));
    return { hand: tracker.update([landmarks], aspect, now)[0], now, aspect };
  });
}
const binding = (template, side = 'either', id = 'one') => ({ id, template, side });
function perform(frames, ...bindings) {
  const read = makeGestureMatcher();
  return frames.flatMap(({ hand, aspect, now }) =>
    read([hand], aspect, now, bindings).map((m) => ({ ...m, now }))
  );
}
const hits = (matches) => matches.filter((m) => m.trigger);
const reach = (t, seconds = 0.63) => Math.max(0, Math.min(1, (t - 0.36) / seconds));
const swipe = (t) => ({ x: 0.21 + 0.27 * reach(t) });
const pose = captureGesture(take()),
  move = captureGesture(take(swipe));

test('compact pose and trimmed motion templates survive JSON without storing landmark frames', () => {
  for (const t of [pose, move]) {
    assert.ok(validGesture(JSON.parse(JSON.stringify(t))));
    assert.ok(JSON.stringify(t).length < 2000);
    assert.deepEqual(t.rows[0].slice(0, 3), [0, 0, 0]);
    assert.ok(similarGesture(t, JSON.parse(JSON.stringify(t))));
  }
  assert.equal(pose.kind, 'pose');
  assert.equal(move.kind, 'motion');
  assert.ok(move.ms > 450 && move.ms < 800);
  assert.equal(similarGesture(pose, move), false);
  assert.ok(similarGesture(move, captureGesture(take((t) => ({ x: 0.22 + 0.25 * reach(t, 0.8) })))));
  assert.equal(similarGesture(move, captureGesture(take((t) => ({ x: 0.44 - 0.25 * reach(t) })))), false);
});

test('invalid storage, detector losses, degenerate palms and short samples never arm', () => {
  for (const t of [
    null,
    {},
    { ...move, ms: 1e9 },
    { ...pose, rows: [[]] },
    { ...pose, v: 2 },
    { ...pose, rows: [Array(22).fill(NaN)] },
    { ...pose, rows: [Array(22)] },
    { ...move, rows: Array(13).fill(pose.rows[0]) },
  ]) {
    assert.equal(validGesture(t), false);
    assert.deepEqual(makeGestureMatcher()([], 1, 200, [binding(t)]), []);
  }
  assert.equal(captureGesture(take().slice(0, 5)), null);
  assert.equal(captureGesture(take(), 'motion'), null);
  assert.equal(captureGesture(take().map((f) => ({ ...f, hand: { ...f.hand, id: f.now } }))), null);
  assert.equal(
    captureGesture(
      take().map((f) => ({ ...f, hand: { ...f.hand, points: Array(21).fill({ x: 0.3, y: 0.4 }) } }))
    ),
    null
  );
});

test('pose tolerates scale, position, slight rotation, noise and opposite mirror, respects explicit side', () => {
  const frames = take(() => ({ x: 0.77, y: 0.66, angle: 0.19 }), {
    aspect: 16 / 9,
    scale: 0.105,
    flip: -1,
    noise: 0.002,
  });
  const matches = perform(frames, binding(pose, 'right'));
  assert.equal(hits(matches).length, 1);
  assert.ok(matches[0].now >= 130 && matches[0].now < 250 && matches.at(-1).now > 1500);
  assert.equal(perform(frames, binding(pose, 'left')).length, 0);
  for (const wrong of [
    { digits: '1000' },
    { digits: '1110' },
    { digits: '1111' },
    { digits: '0000' },
    { thumb: 1 },
    { angle: 1 },
  ])
    assert.equal(
      perform(
        take(() => wrong),
        binding(pose)
      ).length,
      0,
      JSON.stringify(wrong)
    );
  assert.equal(perform(frames, binding(pose), binding(pose, 'right', 'two')).length, 0);
});

test('a single stroke fires once at different speeds and camera rates without a repeat', () => {
  for (const fps of [15, 30, 60])
    for (const seconds of [0.4, 0.65, 0.93]) {
      const frames = take((t) => ({ x: 0.63 + (0.29 * reach(t, seconds)) / (16 / 9), y: 0.62 }), {
        fps,
        aspect: 16 / 9,
        scale: 0.11,
        flip: -1,
        noise: 0.0015,
        seconds: 2,
      });
      const matches = perform(frames, binding(move));
      assert.equal(hits(matches).length, 1, [fps, seconds].join(' / '));
      assert.ok(matches[0].now > 360 + seconds * 600);
      assert.ok(matches.at(-1).now - matches[0].now >= 200);
    }
});

test('wrong directions, incomplete strokes, wrong hand shapes, holds and a tracking spike are rejected', () => {
  for (const path of [
    () => ({}),
    (t) => ({ x: 0.46 - 0.27 * reach(t) }),
    (t) => ({ y: 0.38 + 0.24 * reach(t) }),
    (t) => ({ x: 0.25 + 0.09 * reach(t) }),
    (t) => ({ ...swipe(t), digits: '0000' }),
    (t) => ({ x: t === 0.8 ? 0.56 : 0.25 }),
  ])
    assert.equal(hits(perform(take(path, { noise: 0.002 }), binding(move))).length, 0, path.toString());
});

test('one reach, wrist turn, curl or drawn loop is distinct from a translation', () => {
  for (const path of [
    (t) => ({ size: 0.1 + 0.082 * reach(t) }),
    (t) => ({ angle: 1.02 * reach(t) }),
    (t) => ({ digits: t < 0.67 ? '1111' : '0000' }),
    (t) => ({
      x: 0.32 + 0.11 * Math.cos(2 * Math.PI * reach(t)),
      y: 0.45 + 0.15 * Math.sin(2 * Math.PI * reach(t)),
    }),
  ]) {
    const template = captureGesture(take(path));
    assert.equal(template?.kind, 'motion', path.toString());
    assert.equal(hits(perform(take(path), binding(template))).length, 1, path.toString());
    assert.equal(hits(perform(take(swipe), binding(template))).length, 0);
  }
});

test('pose releases and rearms with a fresh hold, IDs stay separate and reset cancels history', () => {
  const frames = take((t) => ({ digits: t > 0.5 && t < 1 ? '0011' : '1100' }));
  const matches = hits(perform(frames, binding(pose)));
  assert.equal(matches.length, 2);
  assert.ok(matches[1].now > 1100);
  const read = makeGestureMatcher();
  const both = frames
    .slice(0, 10)
    .map(({ hand, aspect, now }) =>
      read([hand, { ...hand, id: 9, side: 'right' }], aspect, now, [
        binding(pose, 'left', 'L'),
        binding(pose, 'right', 'R'),
      ])
    );
  assert.deepEqual(
    both.at(-1).map((m) => m.id),
    ['L', 'R']
  );
  read.reset();
  assert.deepEqual(read([frames[0].hand], 4 / 3, 330, [binding(pose)]), []);
});

test('single-frame pose glitches, duplicate camera callbacks and brief loss never generate a second hit', () => {
  const frames = take();
  const impostor = take(() => ({ digits: '0000' }));
  frames[16] = impostor[16];
  frames[23].hand = null;
  const matches = perform(
    frames.flatMap((f) => [f, f]),
    binding(pose)
  );
  assert.equal(hits(matches).length, 1);
  assert.ok(matches.at(-1).now > 1500);
});

test('motion overrides an already held pose with the same fingers; another stroke can fire after returning', () => {
  const path = (t) => ({ x: 0.19 + 0.26 * (reach(t) - reach(t - 0.77) + reach(t - 1.62)) });
  const frames = take(path, { seconds: 3.2 });
  const matches = hits(perform(frames, binding(pose, 'either', 'hold'), binding(move, 'either', 'stroke')));
  assert.equal(matches[0].id, 'hold');
  const strokes = matches.filter((m) => m.id === 'stroke');
  assert.equal(strokes.length, 2);
  assert.ok(strokes[0].now < 1100 && strokes[1].now > 2150);
});

test('do not match a motion across a camera interruption or infer a gesture from a location jump', () => {
  const samples = take(swipe);
  const read = makeGestureMatcher();
  const sequence = samples.filter((f) => f.now < 480 || f.now > 930);
  for (const { hand, aspect, now } of sequence) {
    assert.equal(read([hand], aspect, now, [binding(move)]).length, 0);
  }
  const jump = take((t) => ({ x: t < 0.7 ? 0.22 : 0.5 }));
  assert.equal(hits(perform(jump, binding(move))).length, 0);
});

test('a single long directional sweep cannot trigger the same action twice before release', () => {
  const frames = take((t) => ({ x: 0.12 + 0.74 * reach(t, 1.74) }), { seconds: 2.8 });
  assert.equal(hits(perform(frames, binding(move))).length, 1);
});

test('return stroke can play a separate binding in the opposite direction', () => {
  const reverse = captureGesture(take((t) => ({ x: 0.48 - 0.27 * reach(t) })));
  const sequence = take((t) => ({ x: 0.21 + 0.27 * (reach(t) - reach(t - 0.63)) }), { seconds: 2.3 });
  const events = hits(perform(sequence, binding(move, 'either', 'R'), binding(reverse, 'either', 'L')));
  assert.deepEqual(
    events.map((m) => m.id),
    ['R', 'L']
  );
});
