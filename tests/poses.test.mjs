import { strict as assert } from 'node:assert';
import test from 'node:test';
import { PoseTracker } from '../poses.js';

// Synthetic joint chains in palm lengths, converted to MediaPipe image coordinates.
// Exercise geometry independently of the camera model and its detection quality.
const digits = ['index', 'middle', 'ring', 'pinky'];
const allDigits = ['thumb', ...digits];
function sample(pose, x = 0.3, { size = 0.16, aspect = 4 / 3, angle = 0, flip = 1, y = 0.55 } = {}) {
  const raised = Array.isArray(pose) ? pose : [pose];
  const joints = [
    [0, 0.82],
    [-0.28, 0.55],
    [-0.37, 0.3],
    [-0.19, 0.22],
    [0.11, 0.16],
  ];
  for (const [i, name] of digits.entries()) {
    const spread = (i - 1) * 0.24;
    const base = Math.abs(i - 1) * 0.045 - 0.18;
    const extended = raised.includes(name) || pose === 'palm' || pose === 'pinch';
    joints.push([spread, base]);
    if (extended) {
      const length = i === 3 ? 0.72 : 0.92;
      for (const k of [0.45, 0.74, 1]) joints.push([spread * (1 + 0.24 * k), base - k * length]);
    } else {
      joints.push(
        [spread, base - 0.15, -0.23],
        [spread, base + 0.1, -0.31],
        [spread, base + 0.36, -0.18]
      );
    }
  }
  if (pose === 'palm') joints.splice(2, 3, [-0.45, 0.34], [-0.67, 0.11], [-0.87, -0.02]);
  if (raised.includes('thumb')) joints.splice(2, 3, [-0.44, 0.19], [-0.52, -0.14], [-0.64, -0.48]);
  if (pose === 'pinch') {
    joints.splice(2, 3, [-0.52, 0.06], [-0.61, -0.2], [-0.49, -0.39]);
    joints.splice(6, 3, [-0.23, -0.55], [-0.35, -0.61], [-0.46, -0.41]);
  }
  const sin = Math.sin(angle),
    cos = Math.cos(angle);
  return joints.map(([a, b, z = 0]) => ({
    x: 1 - x - ((flip * a * cos - b * sin) * size) / aspect,
    y: y + (flip * a * sin + b * cos) * size,
    z: (z * size) / aspect,
  }));
}
const near = (a, b, e = 0.001) => assert.ok(Math.abs(a - b) < e, `${a} should be within ${e} of ${b}`);
function steady(frames, aspect = 4 / 3) {
  const tracker = new PoseTracker();
  let result;
  for (let i = 0; i < 5; i++) result = tracker.update(frames, aspect, i * 33);
  return result;
}

test('Each isolated finger selects its own tip across camera shapes, sizes and wrist angles', () => {
  for (const [i, pose] of ['thumb', ...digits].entries()) {
    for (const opts of [
      { aspect: 4 / 3, angle: 0, flip: 1, size: 0.13 },
      { aspect: 16 / 9, angle: 1.4, flip: -1, size: 0.2 },
      { aspect: 0.75, angle: -1.65, flip: 1, size: 0.115 },
    ]) {
      const [hand] = steady([sample(pose, 0.5, opts)], opts.aspect);
      assert.equal(hand.pose, pose);
      assert.deepEqual(hand.fingers, [pose]);
      assert.equal(hand.open, 1);
      const tip = hand.points[(i + 1) * 4];
      assert.equal(hand.x, tip.x);
      assert.equal(hand.y, tip.y);
    }
  }
});

test('Touching tips in a fist do not trigger pinch, open hands release all notes', () => {
  const closed = sample('fist');
  closed[4] = { ...closed[8] };
  const [hand] = steady([closed]);
  assert.equal(hand.pose, 'fist');
  assert.deepEqual(hand.fingers, []);
  near(hand.palmX, hand.x);
  near(hand.palmY, hand.y);
  const [pinch] = steady([sample('pinch')]);
  assert.equal(pinch.pose, 'pinch');
  assert.deepEqual(pinch.fingers, []);
  near(pinch.open, 0);
  near(pinch.x, (pinch.points[4].x + pinch.points[8].x) / 2);
  near(pinch.y, (pinch.points[4].y + pinch.points[8].y) / 2);
  const [palm] = steady([sample('palm')]);
  assert.equal(palm.pose, 'palm');
  assert.deepEqual(palm.fingers, []);
  near(palm.open, 1);
  near(palm.turn, 0.5);
  near(palm.points[0].x, 0.3);
});

test('Every two- and three-digit combination plays together and four or five fingers release', () => {
  // Walk all bit masks, including both left and right thumb + index.
  for (let mask = 1; mask < 32; mask++) {
    const raised = allDigits.filter((_, i) => mask & (1 << i));
    if (raised.length < 2) continue;
    const hands = steady([
      sample(raised, 0.72, { flip: -1, angle: 0.52 }),
      sample(raised, 0.24, { flip: 1, angle: -0.34 }),
    ]);
    for (const hand of hands) {
      const release = raised.length >= 4;
      assert.equal(hand.pose, release ? 'palm' : 'chord', raised.join('+'));
      assert.deepEqual(hand.fingers, release ? [] : raised);
      near(hand.x, hand.palmX);
      near(hand.y, hand.palmY);
      // A released palm is free to sweep the filter; notes must leave it open.
      if (!release) near(hand.open, 1);
    }
  }
});

test('Resting thumb against a curled index does not mute other notes, even during palm release', () => {
  const tracker = new PoseTracker();
  let frame = 0;
  const read = (hand) => tracker.update([hand], 4 / 3, frame++ * 33)[0];
  for (let i = 0; i < 4; i++) read(sample('palm'));
  for (const fingers of [['middle', 'ring', 'pinky'], ['middle', 'ring'], ['middle']]) {
    const chord = sample(fingers);
    chord[4] = { ...chord[8] };
    let hand;
    for (let i = 0; i < 6; i++) {
      hand = read(chord);
      assert.equal(hand.open, 1);
      assert.notEqual(hand.pose, 'pinch');
    }
    assert.deepEqual(hand.fingers, fingers);
  }
});

test('An index note composes with a sideways thumb then changes chord with no silent frame', () => {
  const tracker = new PoseTracker();
  let tick = 0;
  const read = (landmarks) => tracker.update([landmarks], 4 / 3, tick++ * 30)[0];
  let hand;
  for (let i = 0; i < 5; i++) hand = read(sample('index'));
  const addThumb = sample('palm').slice(0, 5).concat(sample('index').slice(5));
  const first = hand.fingers;
  assert.equal(read(addThumb).fingers, first);
  assert.equal(read(sample('index')).fingers, first);
  for (const [landmarks, expected] of [
    [addThumb, ['thumb', 'index']],
    [sample(['index', 'middle']), ['index', 'middle']],
    [sample('index'), ['index']],
  ]) {
    const before = hand.fingers;
    for (let i = 0; i < 5; i++) {
      hand = read(landmarks);
      assert.ok(hand.fingers === before || hand.fingers.join() === expected.join());
      assert.equal(hand.open, 1);
    }
    assert.deepEqual(hand.fingers, expected);
    assert.equal(hand.side, 'left');
  }
});

test('Opening a hand passes through short-lived finger combinations without triggering them', () => {
  const tracker = new PoseTracker();
  let tick = 0;
  const read = (pose) => tracker.update([sample(pose)], 4 / 3, tick++ * 33)[0];
  for (let i = 0; i < 5; i++) read('thumb');
  for (const step of [
    ['thumb', 'index'],
    ['thumb', 'index', 'middle'],
  ]) {
    for (let i = 0; i < 3; i++) assert.deepEqual(read(step).fingers, ['thumb']);
  }
  for (let i = 0; i < 5; i++) {
    const hand = read('palm');
    assert.ok(hand.pose === 'thumb' || hand.pose === 'palm');
  }
  assert.deepEqual(read('palm').fingers, []);
});

test('Apparent depth follows palm scale independently of pinch, with initial baseline per hand', () => {
  const tracker = new PoseTracker();
  let ms = 0;
  function next(pose, size) {
    return tracker.update([sample(pose, 0.35, { size })], 4 / 3, (ms += 34))[0];
  }
  const start = next('palm', 0.16);
  near(start.depth, 0.5);
  near(start.size, 0.16);
  for (let i = 0; i < 10; i++) near(next('pinch', 0.16).depth, 0.5);
  let hand;
  for (let i = 0; i < 10; i++) hand = next('palm', 0.25);
  assert.ok(hand.depth > 0.8);
  for (let i = 0; i < 12; i++) hand = next('palm', 0.1);
  assert.ok(hand.depth < 0.18);
  assert.equal(hand.id, start.id);
});

test('Side and identity survive detector reordering, crossing and brief occlusion', () => {
  const tracker = new PoseTracker();
  const a = (x) => sample('index', x);
  const b = (x) => sample('middle', x, { flip: -1 });
  const run = (list, t) => tracker.update(list, 4 / 3, t);
  const initial = run([b(0.75), a(0.25)], 0);
  const roles = (hands) => hands.map((h) => [h.id, h.side]);
  assert.deepEqual(
    initial.map((h) => h.side),
    ['left', 'right']
  );
  const sequence = [
    [a(0.36), b(0.64)],
    [b(0.54), a(0.46)],
    [a(0.56), b(0.44)],
    [b(0.36), a(0.64)],
  ];
  sequence.forEach((list, i) => assert.deepEqual(roles(run(list, (i + 1) * 33)), roles(initial)));
  const lone = run([a(0.71)], 170)[0];
  assert.equal(lone.side, 'left');
  assert.equal(lone.id, initial[0].id);
  assert.ok(lone.palmX > 0.5);
  assert.deepEqual(run([], 212), []);
  const recovered = run([a(0.73), b(0.29)], 300);
  assert.deepEqual(roles(recovered), roles(initial));
  assert.equal(recovered[0].pose, 'index');
  const [newHand] = run([a(0.71)], 801);
  assert.equal(newHand.side, 'right');
  assert.notEqual(newHand.id, initial[0].id);
});

test('A single hand retains its role across center and ignores one-frame misclassification', () => {
  const tracker = new PoseTracker();
  const run = (x, t, pose = 'palm') => tracker.update([sample(pose, x)], 4 / 3, t)[0];
  const id = run(0.25, 0).id;
  run(0.35, 33);
  assert.equal(run(0.45, 66).pose, 'palm');
  assert.equal(run(0.55, 99, 'fist').pose, 'palm');
  const next = run(0.65, 132);
  assert.equal(next.pose, 'palm');
  assert.equal(next.side, 'left');
  assert.equal(next.id, id);
  const pair = tracker.update([sample('palm', 0.72), sample('index', 0.24, { flip: -1 })], 4 / 3, 165);
  assert.equal(pair[0].id, id);
  assert.equal(pair[1].side, 'right');
});

test('Bad detections are ignored without extrapolating ghost hands', () => {
  const tracker = new PoseTracker();
  tracker.update([sample('palm')], 4 / 3, 0);
  const broken = sample('palm');
  broken[4].x = NaN;
  assert.deepEqual(tracker.update([broken, [], sample('index', 0.25, { size: 0 })], 4 / 3, 34), []);
});

test('Sustained gestures still register with a slow inference loop', () => {
  const tracker = new PoseTracker();
  const toFrame = (ms) => tracker.update([sample('index')], 4 / 3, ms)[0];
  assert.equal(toFrame(0).pose, 'neutral');
  assert.equal(toFrame(180).pose, 'index');
  assert.equal(toFrame(360).pose, 'index');
});

test('Index and thumb overlapping only in projection do not count as a pinch', () => {
  const sample3d = sample('pinch');
  sample3d[4].z = -0.06;
  assert.notEqual(steady([sample3d])[0].pose, 'pinch');
});

test('A relaxed pinch outside the palm still works while the other three fingers curl', () => {
  const pinch = sample('pinch'),
    fold = sample('fist');
  const [hand] = steady([pinch.slice(0, 9).concat(fold.slice(9))]);
  assert.equal(hand.pose, 'pinch');
  near(hand.open, 0);
});
