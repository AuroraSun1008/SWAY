import { strict as assert } from 'node:assert';
import test from 'node:test';
import { makeIntent } from '../intent.js';
import { PoseTracker } from '../poses.js';
import { interpret } from '../performance.js';

const aspect = 4 / 3,
  tau = 2 * Math.PI;
function hand(pose = 'index', props = {}) {
  const fingers =
    pose === 'chord' ? ['thumb', 'index'] : ['index', 'thumb', 'ring'].includes(pose) ? [pose] : [];
  return {
    side: 'left',
    id: 1,
    pose,
    fingers,
    palmX: 0.3,
    palmY: 0.5,
    open: 1,
    turn: 0.5,
    depth: 0.5,
    size: 0.15,
    ...props,
  };
}
const replay = (hz, trace, seconds = 4) => {
  const read = makeIntent(),
    data = [];
  for (let i = 0; i <= hz * seconds; i++) {
    const t = i / hz;
    data.push(read([trace(t, i)], aspect, t * 1000));
  }
  return data;
};

test('Flow rejects single-frame shapes and drifting fingers across camera rates', () => {
  for (const hz of [10, 15, 24, 30, 60]) {
    const data = replay(hz, (_, i) => hand(['index', 'chord', 'thumb', 'fist'][i % 4]));
    assert.ok(data.every((s) => s.hands[0].pose === 'neutral' && !s.wave));
    const drift = replay(hz, (t) => hand('index', { palmX: 0.2 + t * 0.11 }));
    assert.ok(drift.every((s) => s.hands[0].pose === 'neutral'));
  }
});

function shape(digits, x, lift, roll = 0) {
  const raw = joints(roll, lift, x);
  if (!digits.includes('thumb')) {
    raw[3] = { ...raw[0], y: raw[0].y - 0.07 };
    raw[4] = { ...raw[0], y: raw[0].y - 0.09 };
  }
  for (const [i, name] of ['index', 'middle', 'ring', 'pinky'].entries()) {
    if (digits.includes(name)) continue;
    const base = raw[5 + i * 4];
    for (const [j, dy] of [-0.16, 0.1, 0.34].entries())
      raw[6 + i * 4 + j] = { ...base, y: base.y + 0.15 * dy, z: (-0.15 * 0.21) / aspect };
  }
  return raw;
}
test('Flow plays on the first confirmed frame and keeps the first note through a chord change', () => {
  for (const fps of [10, 15, 24, 30, 60]) {
    const read = makeIntent(),
      play = interpret(),
      tracker = new PoseTracker();
    let i = 0;
    function frame(digits) {
      const t = (i++ * 1000) / fps;
      const h = tracker.update([shape(digits)], aspect, t)[0];
      const { hands } = read([h], aspect, t);
      assert.equal(hands[0].pending, undefined);
      return { h, notes: play(hands, aspect, t)[h.side] };
    }
    let last = [];
    for (const digits of [
      ['index'],
      ['index', 'middle'],
      ['index'],
      [],
      ['index', 'middle', 'ring', 'pinky'],
    ]) {
      const expected = digits.length > 3 ? [] : digits.length ? digits : ['fist'];
      const delay = expected.length > 1 ? 72 : 42;
      const steps = Math.ceil((delay * fps) / 1000);
      for (let j = 0; j <= steps; j++) {
        const { h, notes } = frame(digits);
        assert.equal(h.poseSettled, j === steps, [fps, digits, j].join('/'));
        assert.deepEqual(notes, h.poseSettled ? expected : last, [fps, digits, j, h.pose].join('/'));
      }
      last = expected;
    }
  }
});

test('A short moving gesture suppresses new Flow pads while a stationary note stays latched', () => {
  for (const fps of [10, 15, 24, 30, 60]) {
    const read = makeIntent(),
      tracker = new PoseTracker();
    for (let i = 0; i <= fps; i++) {
      const t = i / fps;
      const h = tracker.update([shape(['index'], 0.21 + 0.36 * t)], aspect, t * 1000);
      assert.deepEqual(read(h, aspect, t * 1000).hands[0].fingers, []);
    }
    for (let i = 1; i <= fps; i++) {
      const t = 1 + i / fps;
      const raw = t < 1.5 ? shape(['index'], 0.57) : shape(['index', 'middle'], 0.57 - 0.42 * (t - 1.5));
      const h = tracker.update([raw], aspect, t * 1000);
      const out = read(h, aspect, t * 1000);
      if (t >= 1.4) assert.deepEqual(out.hands[0].fingers, ['index']);
    }
  }
});

test('Pushing a finger towards the lens cannot arm a pad at the crest of each strike', () => {
  for (const fps of [10, 15, 24, 30, 60]) {
    const read = makeIntent(),
      tracker = new PoseTracker();
    for (let i = 0; i <= fps * 2; i++) {
      const t = i / fps;
      const size = 1 + 0.39 * Math.sin(tau * t);
      const raw = shape(['index']).map((p) => ({
        x: 0.66 + (p.x - 0.66) * size,
        y: 0.53 + (p.y - 0.53) * size,
        z: p.z * size,
      }));
      const h = tracker.update([raw], aspect, t * 1000);
      assert.deepEqual(read(h, aspect, t * 1000).hands[0].fingers, [], [fps, i].join('/'));
    }
  }
});

test('Continuous sweeps follow the actual hand height, speed and direction, including slow crests', () => {
  for (const hz of [15, 24, 30, 60])
    for (const f of [0.42, 0.65, 1, 1.35, 2.1]) {
      const data = replay(
        hz,
        (t) => hand('ring', { palmX: 0.8 - 0.09 * t, palmY: 0.5 - 0.11 * Math.sin(t * tau * f) }),
        6
      );
      const stable = data.slice(Math.ceil((1.55 * hz) / f));
      const matched = stable.filter((s) => s.wave);
      const label = hz + ' Hz camera, ' + f + ' Hz gesture, ' + matched.length + '/' + stable.length;
      assert.ok(matched.length >= stable.length * 0.94, label);
      assert.ok(
        matched.every((s) => s.wave.direction === -1 && s.wave.kind === 'wave'),
        label
      );
      assert.ok(
        matched.every((s) => Math.abs(s.wave.rate / f - 1) < 0.2),
        label
      );
      assert.ok(
        data.every((s) => s.hands[0].pose !== 'ring'),
        label
      );
      let mse = 0;
      data.forEach(({ wave }, i) => {
        if (wave) mse += (wave.bend - Math.sin((i / hz) * tau * f)) ** 2;
      });
      assert.ok(mse / matched.length < 0.12, label);
    }
});

// Rotate full landmark chains about the middle of the palm, including Z.
// This exercises the tracker and the classifier, not the webcam model.
function joints(roll, lift = 0, x = 0.34) {
  const points = [
    [0, 0.78],
    [-0.22, 0.55],
    [-0.38, 0.24],
    [-0.52, 0.08],
    [-0.65, -0.07],
  ];
  for (const col of [-0.33, 0, 0.28, 0.56]) {
    for (const length of [0.19, 0.53, 0.82, 1.02]) points.push([col, -length]);
  }
  return points.map(([a, b]) => ({
    x: 1 - x - (0.15 * a * Math.cos(roll)) / aspect,
    y: 0.53 + 0.15 * b - lift,
    z: (0.15 * a * Math.sin(roll)) / aspect,
  }));
}
test('Front and edge-on knuckles can lead a roll or draw a travelling wave with irregular camera timing', () => {
  for (const base of [0, 1.52])
    for (const kind of ['wave', 'roll']) {
      const tracker = new PoseTracker(),
        read = makeIntent();
      let matched = 0,
        total = 0;
      for (let t = 0, i = 0; t < 4550; t += [38, 41, 62, 33, 28][i++ % 5]) {
        const s = Math.sin(t * 0.006);
        const raw = kind === 'roll' ? joints(base + 0.63 * s) : joints(base, s * 0.092, 0.26 + t * 0.00007);
        const hands = tracker.update([raw], aspect, t);
        assert.equal(hands.length, 1);
        const out = read(hands, aspect, t);
        if (t < 1440) continue;
        total++;
        if (out.wave?.kind === kind && out.wave.amount > 0.35) matched++;
        assert.deepEqual(out.hands[0].fingers, []);
      }
      assert.ok(matched / total > 0.92, kind + ' base ' + base + ' detected ' + matched + '/' + total);
    }
});
test('Jitter, slow drift and sudden tracking jumps do not bend the track', () => {
  for (const hz of [15, 30, 60])
    for (const path of [
      (t, i) => 0.52 + 0.008 * Math.sin(56 * t) + (i === hz ? 0.18 : 0),
      (t) => 0.23 + 0.12 * t,
      (t, i) => 0.5 + (i === 2 ? 0.16 : 0),
      (t) => 0.5 + (t >= 0.5 ? 0.25 : 0),
    ]) {
      const data = replay(hz, (t, i) => hand('palm', { palmY: path(t, i) }));
      assert.ok(
        data.every((s) => !s.wave),
        hz + ' ' + path
      );
    }
});
test('Stop, loss, long camera gaps, identity changes and mode switches cannot leave a note or bend running', () => {
  const read = makeIntent();
  function cycle() {
    read.reset();
    let last;
    for (let i = 0; i <= 60; i++)
      last = read(
        [hand('ring', { palmY: 0.5 + 0.12 * Math.sin((tau * i) / 30), palmX: 0.3 + 0.003 * i })],
        aspect,
        (i * 1000) / 30
      );
    assert.equal(last.wave?.kind, 'wave');
  }
  cycle();
  for (let t = 2040; t < 3600; t += 40) {
    const state = read([hand('ring', { palmX: 0.48 })], aspect, t);
    if (t > 2360) assert.equal(state.wave, null);
    assert.notEqual(state.hands[0].pose, 'ring');
  }
  cycle();
  assert.deepEqual(read([], aspect, 2040), { wave: null, hands: [] });
  assert.equal(read([hand()], aspect, 2080).hands[0].pose, 'neutral');
  cycle();
  assert.equal(read([hand()], aspect, 2340).wave, null);
  cycle();
  assert.equal(read([hand('index', { id: 3 })], aspect, 2040).wave, null);
  cycle();
  assert.deepEqual(read([hand()], aspect, 2040, false), { wave: null, hands: [hand()] });
  assert.equal(read([hand()], aspect, 2080).hands[0].pose, 'neutral');
});
test('A wave in one hand leaves an independent chord in the other', () => {
  const read = makeIntent(),
    play = interpret();
  for (let i = 0; i <= 120; i++) {
    const a = hand('thumb', { palmX: 0.15 + i * 0.003, palmY: 0.5 - 0.1 * Math.cos(i * 0.23) });
    const b = hand('chord', { palmX: 0.8, side: 'right', id: 2 });
    const { hands, wave } = read(i % 2 ? [a, b] : [b, a], aspect, i * 33);
    const out = play(hands, aspect, i * 33);
    if (i > 44) {
      assert.deepEqual(out.right, ['thumb', 'index']);
      assert.deepEqual(out.left, []);
      assert.equal(wave?.kind, 'wave');
    }
  }
});

test('Finger pads can be disabled in Flow without losing bends, pinches or Manual pads', () => {
  const read = makeIntent();
  for (let t = 0; t < 2000; t += 40) {
    const out = read([hand(t < 1000 ? 'chord' : 'fist')], aspect, t, true, false);
    assert.equal(out.hands[0].pose, 'neutral');
    assert.equal(out.hands[0].pending, undefined);
  }
  for (let i = 0; i <= 60; i++) {
    const out = read(
      [hand('index', { palmY: 0.5 + 0.12 * Math.sin((tau * i) / 30), palmX: 0.3 + 0.003 * i })],
      aspect,
      2000 + (i * 1000) / 30,
      true,
      false
    );
    if (i > 40) assert.equal(out.wave?.kind, 'wave');
  }
  read.reset();
  for (let t = 4100; t < 4450; t += 40) {
    const out = read([hand('pinch')], aspect, t, true, false);
    if (t >= 4250) assert.equal(out.hands[0].pose, 'pinch');
  }
  assert.equal(read([hand('fist')], aspect, 4500, false, false).hands[0].pose, 'fist');
});

test('A coordinated ripple through the fingers can lead a roll but alternating two pad fingers cannot', () => {
  for (const angle of [0, 1.46])
    for (const count of [2, 4]) {
      const tracker = new PoseTracker(),
        read = makeIntent();
      let detected = 0;
      for (let i = 0; i < 120; i++) {
        const raw = joints(angle);
        for (let digit = 0; digit < count; digit++) {
          const base = 5 + digit * 4,
            start = raw[base];
          const bend = (1 + Math.sin((tau * i) / 30 - 0.29 * digit)) * 0.88;
          for (let n = 1; n <= 3; n++) {
            const p = raw[base + n],
              len = start.y - p.y;
            p.y = start.y - len * Math.cos(bend);
            p.x -= (len * Math.sin(bend) * Math.sin(angle)) / aspect;
            p.z += (len * Math.sin(bend) * Math.cos(angle)) / aspect;
          }
        }
        const hands = tracker.update([raw], aspect, i * 33);
        const { wave } = read(hands, aspect, i * 33);
        if (wave?.kind === 'roll') detected++;
      }
      if (count === 2) assert.equal(detected, 0);
      else assert.ok(detected > 70);
    }
});

test('A flowing gesture survives a brief gap and changes travel direction without rearming', () => {
  const read = makeIntent();
  for (let i = 0; i <= 120; i++) {
    if (i === 55 || i === 89) continue;
    const t = i / 30;
    const h = hand('thumb', {
      palmX: 0.21 + 0.21 * (2 - Math.abs(t - 2)),
      palmY: 0.49 - 0.1 * Math.sin(tau * t),
    });
    const out = read([h], aspect, t * 1000);
    if (t > 1.3) assert.equal(out.wave?.kind, 'wave');
    if (t > 1.3 && t < 2) assert.equal(out.wave.direction, 1);
    if (t > 2.3) assert.equal(out.wave.direction, -1);
  }
});

test('one wrist roll or vertical arc works face-on and edge-on before its peak, including uneven frame timing', () => {
  for (const base of [0, 1.52])
    for (const kind of ['wave', 'roll'])
      for (const sign of [-1, 1]) {
        const tracker = new PoseTracker(),
          read = makeIntent(),
          frames = [];
        for (let i = 0, t = 0; t < 1910; t += [38, 41, 62, 33, 28][i++ % 5]) {
          const s = sign * Math.sin(Math.PI * Math.max(0, Math.min(1, (t - 450) / 820)));
          const raw = kind === 'roll' ? joints(base + 0.6 * s) : joints(base, 0.12 * s);
          const { wave, hands } = read(tracker.update([raw], aspect, t), aspect, t);
          assert.deepEqual(hands[0].fingers, []);
          if (wave) frames.push({ t, kind: wave.kind, bend: sign * wave.bend });
        }
        const label = [base, kind, sign].join(' ');
        assert.ok(frames[0]?.t >= 450 && frames[0].t < 625, label);
        assert.ok(
          frames.every((p) => p.kind === kind && p.bend > -0.05),
          label
        );
        assert.ok(
          frames.some((p) => p.t >= 810 && p.t <= 910 && p.bend > 0.65),
          label
        );
        assert.ok(frames.at(-1).t < 1640 && Math.abs(frames.at(-1).bend) < 0.035, label);
      }
});
