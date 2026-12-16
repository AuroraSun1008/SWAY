import test from 'node:test';
import assert from 'node:assert/strict';
import { backdrop } from '../backdrop.js';

function fixture() {
  let plane;
  const light = backdrop({
    add(mesh) {
      plane = mesh;
    },
  });
  light.resize(1382, 848, 326, -7, 310, false);
  light.setPaper('#003bff');
  return {
    plane,
    u: plane.material.uniforms,
    frame(levels = {}, state = {}) {
      light.draw(
        1 / 60,
        { low: 0, mid: 0, high: 0, ...levels },
        {
          playing: true,
          px: 0,
          py: 0,
          drag: 0,
          sweep: 0,
          transition: 1,
          reduced: false,
          live: false,
          ...state,
        }
      );
    },
  };
}

test('bass attacks expand the lens, sustained bass settles, and treble drives the glint', () => {
  const { u, frame } = fixture();
  for (let i = 0; i < 5; i++) frame({ low: 0.95 });
  const bass = u.sound.value.x;
  assert.ok(bass > 0.8);
  assert.equal(u.sound.value.y, 0);
  for (let i = 0; i < 90; i++) frame({ low: 0.95 });
  assert.ok(u.sound.value.x < 0.1);
  frame({ high: 0.8 });
  assert.ok(u.sound.value.y > 0.1);
});

test('drag is eased and the light fades for the disc swap, not during playback', () => {
  const { plane, u, frame } = fixture();
  frame({}, { drag: 0.6 });
  assert.ok(u.pull.value > 0 && u.pull.value < 0.6);
  frame({}, { transition: 0.42 });
  assert.equal(u.reveal.value, 0);
  frame();
  assert.equal(u.reveal.value, 1);
  frame({}, { live: true });
  assert.equal(plane.visible, false);
});

test('reduced motion holds the background still when music or the pointer moves', () => {
  const { u, frame } = fixture();
  frame({ low: 1, high: 1 }, { reduced: true, drag: 0.65, px: 0.6, py: 0.1 });
  assert.equal(u.t.value, 0);
  assert.equal(u.pull.value, 0);
  assert.equal(u.pointer.value.length(), 0);
  assert.equal(u.sound.value.length(), 0);
});
