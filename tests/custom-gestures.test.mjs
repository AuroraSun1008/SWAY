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
  assert.equal(matches[0].now, frames.find((f) => f.hand.poseSettled).now);
  assert.ok(matches.at(-1).now > 1500);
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

test('Custom poses fire on the first confirmed frame and reject moving or one-frame matches', () => {
  for (const fps of [10, 15, 24, 30, 60]) {
    const options = { fps, aspect: 9 / 16, seconds: 1.2 };
    const frames = take(() => ({}), options);
    const matches = hits(perform(frames, binding(pose)));
    assert.deepEqual(
      matches.map((m) => m.now),
      [(Math.ceil((72 * fps) / 1000) * 1000) / fps]
    );
    for (const path of [
      (t) => ({ x: 0.26 + 0.35 * t }),
      (t) => ({ y: 0.5 + 0.12 * Math.sin(t * 6.28) }),
      (t) => ({ size: 0.14 + 0.055 * Math.sin(t * 6.28) }),
      (t) => ({ angle: 0.68 * Math.sin(t * 6.28) }),
      (t) => ({ digits: Math.round(t * fps) === 6 ? '1100' : '0011' }),
    ])
      assert.equal(hits(perform(take(path, options), binding(pose))).length, 0, [fps, path].join(' '));
  }
});

test('Switching custom pads bypasses the release grace on a different confirmed pose', () => {
  const other = captureGesture(take(() => ({ digits: '0001' })));
  for (const fps of [10, 15, 24, 30, 60]) {
    const frames = take((t) => ({ digits: t < 1 ? '1100' : '0001' }), { fps, aspect: 9 / 16 });
    const matches = hits(perform(frames, binding(pose), binding(other, 'either', 'two')));
    assert.deepEqual(
      matches.map((m) => m.id),
      ['one', 'two']
    );
    assert.equal(matches[1].now, frames.find((f) => f.now >= 1000 && f.hand.poseSettled).now);
  }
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

test('pose releases and rearms on the next confirmed shape, IDs stay separate and reset cancels history', () => {
  const frames = take((t) => ({ digits: t > 0.5 && t < 1 ? '0011' : '1100' }));
  const matches = hits(perform(frames, binding(pose)));
  assert.equal(matches.length, 2);
  assert.equal(matches[1].now, frames.find((f) => f.now >= 1000 && f.hand.poseSettled).now);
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

// 9:16 streamed palm paths through the same smoothing as a phone, with
// independent changes in speed, range, sampling rate and a lost detection.
function phoneTrace(move, seconds = 0.65, amount = 1, start = 0.36) {
  return (t) => {
    const w = Math.min(1, Math.max(0, (t - start) / seconds));
    const u = (1 - Math.cos(w * Math.PI)) * 0.5;
    const arc = Math.sin(w * Math.PI);
    const step = 0.2 * amount;
    switch (move) {
      case 'right':
        return { x: 0.26 + (u * step) / (9 / 16) };
      case 'left':
        return { x: 0.68 - (u * step) / (9 / 16) };
      case 'up':
        return { x: 0.37, y: 0.61 - step * u };
      case 'lift':
        return { x: 0.37, y: 0.61 - arc * step };
      case 'down':
        return { x: 0.37, y: 0.39 + step * u };
      case 'loop':
        return {
          x: 0.48 + (0.1 * amount * Math.cos(w * 2 * Math.PI)) / (9 / 16),
          y: 0.51 - 0.12 * amount * Math.sin(w * 2 * Math.PI),
        };
      case 'wrist':
        return { x: 0.49, angle: 0.9 * u * amount };
      case 'roll':
        return { x: 0.45, angle: arc * amount };
      case 'in':
        return { x: 0.45, size: 0.1 + 0.08 * amount * u };
    }
  };
}
const phone = (path, fps, drop = false, noise = 0.0026) =>
  take(path, { fps, aspect: 9 / 16, noise, seconds: 2.1, scale: 0.135 }).filter(
    (_, i) => !drop || i !== Math.round(fps * 0.72)
  );
const onPhone = (move) => binding(captureGesture(phone(phoneTrace(move), 24, false, 0.001)), 'either', move);
const phoneRates = [10, 12, 15, 20, 24];

test('A 10 Hz pose survives one missing or incorrect frame without firing the drum twice', () => {
  for (const fps of phoneRates) {
    const held = phone(() => ({}), fps, true);
    assert.equal(hits(perform(held, binding(pose))).length, 1);
    const glitch = phone(() => ({}), fps);
    const i = Math.round(fps * 0.68);
    glitch[i].hand = phone(() => ({ digits: '0000' }), fps)[i].hand;
    assert.equal(hits(perform(glitch, binding(pose))).length, 1);
  }
});

test('One complete mobile gesture triggers once at different rates, speeds and reaches', () => {
  for (const move of ['right', 'lift', 'down', 'wrist', 'roll', 'in', 'loop']) {
    const fx = onPhone(move);
    for (const fps of phoneRates)
      for (const seconds of [0.46, 0.7, 0.9])
        for (const amount of [0.8, 1, 1.15])
          for (const drop of [true, false]) {
            const played = phone(phoneTrace(move, seconds, amount, 0.315), fps, drop);
            assert.equal(hits(perform(played, fx)).length, 1, [move, fps, seconds, amount, drop].join(' / '));
          }
  }
});

test('A loop is not two opposing swipes and a landmark discontinuity cannot play a swipe', () => {
  const fx = ['left', 'right', 'down', 'loop'].map(onPhone);
  for (const fps of phoneRates) {
    const circle = phone(phoneTrace('loop'), fps);
    assert.deepEqual(
      hits(perform(circle, ...fx)).map((m) => m.id),
      ['loop']
    );
    const jump = phone((t) => ({ x: t < 0.55 ? 0.26 : 0.62 }), fps);
    assert.equal(hits(perform(jump, ...fx)).length, 0);
  }
});

test('If both a push and a push-return are mapped, play exactly the completed motion', () => {
  const fx = ['up', 'down', 'lift', 'wrist', 'roll'].map(onPhone);
  for (const fps of phoneRates)
    for (const move of ['up', 'lift', 'wrist', 'roll']) {
      const trace = phone(phoneTrace(move, 0.7, 0.91, 0.315), fps, true, 0.0028);
      assert.deepEqual(
        hits(perform(trace, ...fx)).map((m) => m.id),
        [move],
        move + ' at ' + fps + ' Hz'
      );
    }
});
