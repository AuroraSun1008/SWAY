import assert from 'node:assert/strict';
import test from 'node:test';
import { setupShow } from '../concert.js';

const palm = (x, y = 0.5) => ({ x, y, palmX: x, palmY: y });

// Keep one show alive so a change in input also tests the previous frame's state.
function show() {
  const U = {};
  const advance = setupShow(U);
  assert.ok(U.wavePush?.value?.isVector2, 'the two expansion controls share a Vector2');
  const waveform = Float32Array.from({ length: 128 }, (_, i) => 0.3 * Math.sin(i / 8));
  let t = 0;
  let lastOrigins, lastCount;
  return (left = null, right = null) => {
    const anchors = [left, right];
    const count = anchors.filter(Boolean).length;
    const pair = anchors.map((hand) => ({
      active: !!hand,
      pose: hand ? 'palm' : 'none',
      selected: 'none',
      depth: 0.5,
    }));
    const state = { pair, left: 'none', right: 'none', depthL: 0.5, depthR: 0.5, fusion: 0 };
    for (let i = 0; i < 80; i++) {
      t += 16;
      advance(t, 0.016, state, anchors, waveform, t / 500);
      assert.equal(U.epicenter.value.lengthSq(), 0, 'the show must stay centered');
      if (count === lastCount) {
        assert.ok(U.originL.value.distanceTo(lastOrigins[0]) < 0.0001, 'left origin must stay anchored');
        assert.ok(U.originR.value.distanceTo(lastOrigins[1]) < 0.0001, 'right origin must stay anchored');
      }
    }
    const { x, y } = U.wavePush.value;
    assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, 'expansion stays in range');
    lastCount = count;
    lastOrigins = [U.originL.value.clone(), U.originR.value.clone()];
    return { left: x, right: y };
  };
}

test('A single palm expands the half it occupies, even when its assigned bank stays the same', () => {
  const settle = show();
  const l = settle(palm(0.15));
  const r = settle(palm(0.85));
  const center = settle(palm(0.5));
  assert.ok(l.left > 0.55 && l.right < 0.05);
  assert.ok(r.right > 0.55 && r.left < 0.05);
  assert.ok(center.left < 0.01 && center.right < 0.01);
});

test('Vertical travel changes neither origin nor horizontal expansion', () => {
  const settle = show();
  const high = settle(null, palm(0.85, 0.12));
  const low = settle(null, palm(0.85, 0.87));
  assert.ok(high.right > 0.55 && high.left < 0.05);
  assert.ok(Math.abs(high.left - low.left) < 0.001 && Math.abs(high.right - low.right) < 0.001);
});

test('Two palms expand both halves independently and losing both releases the wave', () => {
  const settle = show();
  const wide = settle(palm(0.15), palm(0.85));
  const inward = settle(palm(0.5, 0.2), palm(0.85, 0.8));
  const restored = settle(palm(0.15), palm(0.85));
  assert.ok(wide.left > 0.55 && wide.right > 0.55);
  assert.ok(inward.left < 0.01 && inward.right > 0.55);
  assert.ok(restored.left > 0.55 && restored.right > 0.55);
  const lost = settle();
  assert.ok(lost.left < 0.01 && lost.right < 0.01);
});
