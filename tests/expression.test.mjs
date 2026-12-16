import { strict as assert } from 'node:assert';
import test from 'node:test';
import { makeExpression, shadeAt } from '../expression.js';
import { glideLane } from '../accompany.js';

const rates = [15, 24, 30, 60];
function hand(y = 0.5, x = 0.35, more = {}) {
  return {
    id: 1,
    side: 'left',
    pose: 'palm',
    fingers: [],
    open: 1,
    turn: 0.5,
    depth: 0.5,
    palmX: x,
    palmY: y,
    x,
    y,
    size: 0.15,
    ...more,
  };
}
function run(hz, path, options = {}, duration = 3, aspect = 4 / 3) {
  const read = makeExpression();
  return Array.from({ length: Math.round(hz * duration) + 1 }, (_, i) => {
    const p = path(i / hz, i);
    return read(Array.isArray(p) ? p : [p], aspect, (1000 * i) / hz, options);
  });
}
function noExtra(frames) {
  assert.ok(frames.every((s) => !s.note && !s.wave && !s.snapshot.speed && !s.hits.some(Boolean)));
}

test('absolute tone, a neutral centre and repeatability from opposite approaches', () => {
  assert.equal(shadeAt(0.02), 3);
  assert.equal(shadeAt(0.9), -6);
  assert.equal(shadeAt(NaN), 0);
  for (const hz of rates) {
    const rest = run(hz, (t) => hand(0.5 + 0.034 * Math.sin(40 * t)));
    noExtra(rest);
    assert.ok(rest.every((s) => s.shade === 0));
    for (const y of [0.13, 0.34, 0.5, 0.63, 0.82]) {
      for (const sign of [-1, 1]) {
        const approach = run(hz, (t) => hand(y + sign * 0.12 * Math.max(0, 1 - t)));
        noExtra(approach);
        assert.ok(Math.abs(approach.at(-1).shade - shadeAt(y)) <= 0.026);
      }
    }
  }
});

test('the right hand sets tone while both hands keep independent depth', () => {
  const left = hand(0.7, 0.22, { depth: 0.58 });
  const right = hand(0.26, 0.78, { id: 2, side: 'right', depth: 0.36 });
  const frames = run(30, (t, i) => (i % 2 ? [left, right] : [right, left]));
  noExtra(frames);
  const end = frames.at(-1);
  assert.equal(end.lead, 'right');
  assert.ok(Math.abs(end.shade - shadeAt(0.26)) < 0.026);
  assert.deepEqual(
    end.snapshot.pair.map((h) => h.depth),
    [0.58, 0.36]
  );
});

test('short repositioning, one lost landmark and a passing wrist tilt cannot play a note, echo or scratch', () => {
  for (const hz of rates) {
    for (const motion of [
      (t) => hand(0.51, 0.18 + Math.min(0.22, t * 0.8)),
      (t, i) => hand(0.5, i === hz ? 0.88 : 0.21),
      (t) => hand(0.46, 0.48, { turn: 0.5 + 0.35 * Math.exp(-(((t - 1) / 0.15) ** 2)), open: 0.3 }),
      (t) => hand(0.5 + 0.091 * t, 0.21 + 0.22 * t),
      (t) => hand(0.5, 0.33, { depth: 0.5 + 0.15 * Math.sin(t * 6) }),
    ]) {
      const frames = run(hz, motion);
      noExtra(frames);
      assert.ok(frames.every((s) => s.snapshot.turn === 0.5 && s.snapshot.open === 1));
    }
  }
});

test('a steady lateral glide lands on each fixed lane across camera sizes, rates and directions', () => {
  for (const hz of rates)
    for (const aspect of [1, 4 / 3, 16 / 9])
      for (let lane = 0; lane < 5; lane++) {
        const y = 0.5 - (lane - 2) * 0.152;
        const frames = run(
          hz,
          (t) => hand(y + 0.004 * Math.sin(38 * t), lane % 2 ? 0.8 - t * 0.21 : 0.17 + t * 0.21),
          {},
          2,
          aspect
        );
        const onset = frames.findIndex((s) => s.note);
        assert.ok(onset / hz >= 0.4 && onset / hz <= 0.52);
        assert.ok(
          frames.slice(onset).every((s) => s.note?.mood === 'glide' && glideLane(s.note.pitch) === lane)
        );
      }
});

test('repeated vertical taps enter quantized percussion, isolated lifts stay unaccompanied', () => {
  for (const hz of rates) {
    const taps = run(hz, (t) => hand(0.5 + 0.087 * Math.sin(Math.PI * 4 * t)));
    assert.ok(taps.slice(0, 0.7 * hz).every((s) => !s.note));
    assert.ok(
      taps.slice(-hz).every((s) => s.note?.mood === 'pulse' && Math.abs(s.note.tempo - 120) < 4 && !s.wave)
    );
    const lift = run(hz, (t) => hand(0.45 + 0.14 * Math.sin(Math.PI * Math.min(1, t))));
    assert.ok(lift.slice(0, Math.ceil(0.3 * hz)).some((s) => s.wave?.bend < -0.1));
    assert.ok(lift.every((s) => !s.note && !s.snapshot.speed && !s.hits.some(Boolean)));
    noExtra(lift.slice(-hz));
  }
});

test('a larger drawn wave makes a larger bend, with no automatic notes, scratches or conflicting FX', () => {
  for (const hz of rates) {
    function strength(size) {
      const states = run(hz, (t) => hand(0.5 + size * Math.sin(2 * Math.PI * t), 0.25 + 0.135 * t));
      assert.ok(states.every((s) => !s.note && !s.snapshot.speed && s.snapshot.turn === 0.5));
      return Math.max(...states.slice(-hz).map((s) => Math.abs(s.wave.bend) * s.wave.amount));
    }
    const small = strength(0.048),
      medium = strength(0.083),
      large = strength(0.141);
    assert.ok(small > 0 && medium > small * 1.6 && large > medium * 1.6);
  }
});

test('a deliberate flick, settled echo or pinch is still available independently', () => {
  for (const hz of rates) {
    const fast = run(hz, (t) => hand(0.5, 0.16 + Math.min(0.7, t * 2.5)));
    assert.ok(fast.some((s) => s.snapshot.speed > 1));
    assert.ok(fast.every((s) => !s.note));
    const tilt = run(hz, (t) => hand(0.5, 0.4, { turn: 0.87 }));
    assert.equal(tilt[1].snapshot.turn, 0.5);
    assert.ok(tilt.at(-1).snapshot.turn > 0.63);
    const pinch = run(hz, (t) => hand(0.5, 0.36, { pose: 'pinch', open: 0.06 }));
    assert.ok(pinch.at(-1).snapshot.open < 0.1);
    assert.equal(pinch.at(-1).note, null);
  }
});

test('quiet accompaniment, manual and reset keep their own controls', () => {
  const slide = (t) => hand(0.29, 0.18 + 0.21 * t);
  const music = run(30, slide);
  assert.equal(music.at(-1).note.mood, 'glide');
  const free = run(30, slide, { accompany: false });
  noExtra(free);
  assert.ok(free.at(-1).shade > 0);
  const read = makeExpression();
  read([hand(0.2)], 1.5, 0);
  read([hand(0.2)], 1.5, 140);
  const empty = read([], 1.5, 185);
  assert.equal(empty.shade, 0);
  const manual = read([hand(0.25, 0.4, { pose: 'index', fingers: ['index'] })], 1.5, 220, {
    following: false,
  });
  assert.equal(manual.shade, 0);
  assert.equal(manual.note, null);
  assert.deepEqual(manual.snapshot.left, ['index']);
});

test('the first arc follows an arbitrary crest and return from either direction without accompaniment', () => {
  for (const hz of rates)
    for (const sign of [1, -1])
      for (const [height, rise, fall, dx] of [
        [0.15, 0.21, 0.24, 0],
        [0.117, 0.24, 0.7, 0.21],
        [0.075, 0.7, 0.3, 0],
        [0.125, 0.83, 0.62, -0.25],
      ]) {
        const path = (t) => {
          const q = Math.max(0, t - 0.4);
          const progress = Math.max(0, q <= rise ? q / rise : 1 - (q - rise) / fall);
          return hand(
            0.5 - sign * height * Math.sin((progress * Math.PI) / 2),
            0.5 + dx * Math.min(q, rise + fall)
          );
        };
        const frames = run(hz, path);
        const label = [hz, sign, height, rise, fall, dx].join(' ');
        const bends = frames.map((s) => (s.wave?.bend ?? 0) * sign);
        const peak = Math.max(...bends);
        const start = frames.findIndex((s) => s.wave) / hz;
        assert.ok(start >= 0.4 && start < 0.4 + rise * 0.8, label + ' starts before the crest');
        assert.ok(
          peak > 0.5 && Math.abs(bends.indexOf(peak) / hz - 0.4 - rise) < 0.083,
          label + ' follows the crest'
        );
        assert.ok(Math.min(...bends) > -0.08, label + ' no extra trough');
        assert.equal(
          frames.filter((s, i) => s.wave && !frames[i - 1]?.wave).length,
          1,
          label + ' no retrigger'
        );
        assert.ok(
          frames.every((s) => !s.note && !s.hits.some(Boolean) && !s.snapshot.speed),
          label
        );
        noExtra(frames.slice(Math.ceil((0.4 + rise + fall + 0.34) * hz)));
      }
});

test('a quiet hand after one gesture releases with tracking noise, with auto accompaniment on or off', () => {
  for (const hz of rates)
    for (const accompany of [true, false]) {
      const frames = run(
        hz,
        (t) => hand(0.5 - 0.14 * Math.exp(-(((t - 1) / 0.31) ** 2)) + 0.0038 * Math.sin(33 * t)),
        { accompany }
      );
      assert.ok(frames.some((s) => s.wave?.bend > 0.65));
      noExtra(frames.slice(-hz));
      const pulses = run(hz, (t) => hand(0.45 + 0.08 * Math.sin(2 * Math.PI * 1.32 * t)), { accompany });
      assert.ok(pulses.slice(0, Math.ceil(hz * 0.2)).some((s) => s.wave && !s.note));
      assert.ok(
        pulses.slice(-hz).every((s) => (accompany ? s.note?.mood === 'pulse' && !s.wave : s.wave && !s.note))
      );
    }
});

test('portrait flicks use frame widths even if the camera provides only three samples', () => {
  for (const hz of [8, 10, 12, 15, 24, 30]) {
    for (const dir of [-1, 1]) {
      const flick = run(hz, t => hand(.5, .5 + dir * (Math.min(.72, t * 2.7) - .36)), {}, .8, 9/16);
      assert.ok(flick.some(s => dir * s.snapshot.speed > 1), String(hz));
      assert.ok(flick.every(s => dir * s.snapshot.speed >= 0));
      const spike = run(hz, (_, i) => hand(.5, i === 2 ? .89 : .12), {}, .8, 9/16);
      assert.ok(spike.every(s => !s.snapshot.speed));
    }
  }
});

test('one slow arc stays continuous over a rounded peak and a dropped phone frame', () => {
  for (const fps of [10, 12, 15, 20, 24]) {
    const read = makeExpression();
    let previous = false, starts = 0;
    for (let i = 0; i < 3 * fps; i++) {
      const t = i / fps;
      if (i === Math.round(.9 * fps)) continue;
      const phi = Math.PI * Math.max(0, Math.min(1,(t - .4)));
      const state = read([hand(.5 - .12 * Math.sin(phi))],9/16,t*1000);
      if (state.wave && !previous) starts++;
      previous = !!state.wave;
      assert.ok(!state.note && !state.snapshot.speed && !state.hits.some(Boolean));
    }
    assert.equal(starts,1,String(fps));
    assert.equal(previous,false);
  }
});
