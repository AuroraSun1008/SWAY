import assert from 'node:assert/strict';
import test from 'node:test';
import { banks, controls, fingers, interpret, proximity } from '../performance.js';
const sample = (side, x, pose = 'palm', extra = {}) => ({
  id: side === 'right' ? 2 : 1,
  side,
  size: 0.15,
  depth: 0.5,
  pose,
  turn: 0.5,
  open: 1,
  palmX: x,
  palmY: 0.5,
  x,
  y: 0.5,
  ...extra,
});

test('The two independent banks have a shortcut for every digit and fist', () => {
  const keys = banks.flatMap((b) => [...b.keys]);
  assert.equal(keys.length, 2 * fingers.length);
  assert.equal(new Set(keys.concat(['F', 'B'])).size, keys.length + 2);
});
test('Fusion uses the palm size and camera aspect, not the active tip', () => {
  const a = sample('left', 0.4, 'index', { x: 0.1 }),
    b = sample('right', 0.5, 'ring', { x: 0.94 });
  assert.equal(proximity(a, b, 1.5), 1);
  assert.equal(proximity(a, sample('right', 0.84), 1.5), 0);
  assert.equal(proximity(a, { ...b, size: 0.3, palmX: 0.55 }, 1.5), 1);
});
test('Approaching hands fuse, tolerate a dropped frame, then release without scratching', () => {
  const route = interpret();
  let state;
  const loop = (d, t) => route([sample('right', 0.5 + d), sample('left', 0.5 - d)], 1.6, t);
  loop(0.28, 0);
  loop(0.11, 50);
  for (let i = 100; i < 400; i += 40) state = loop(0.047, i);
  assert.ok(state.fusion > 0.96);
  assert.equal(route([sample('right', 0.54)], 1.6, 440).pair[0].side, 'left');
  assert.equal(loop(0.33, 500).speed, 0);
  assert.ok(loop(0.33, 720).fusion < 0.04);
  assert.equal(route([], 1.6, 800).fusion, 0);
});
test('Two pinches have independent jobs and curled fingers never close the filter', () => {
  const route = interpret();
  const left = sample('left', 0.2, 'pinch', { open: 0 });
  const right = sample('right', 0.8, 'fist', { open: 0 });
  const state = route([right, left], 1.5, 0);
  assert.equal(state.open, 1);
  assert.equal(state.level, 0.14);
  assert.equal(route([left], 1.5, 600).open, 0);
  assert.equal(route([right], 1.5, 900).level, 1);
});
test('Fast motion scratches only with an open palm, not as a finger changes', () => {
  const route = interpret();
  route([sample('right', 0.6, 'fist')], 1.7, 0);
  assert.equal(route([sample('right', 0.74, 'palm')], 1.7, 60).speed, 0);
  assert.ok(route([sample('right', 0.87, 'palm')], 1.7, 120).speed > 1);
  assert.equal(route([sample('right', 0.7, 'index')], 1.7, 180).speed, 0);
});

test('Touching both index tips fuses separated palms, lifting a different digit does not', () => {
  const a = sample('left', 0.35, 'index'),
    b = sample('right', 0.65, 'index');
  a.points = Array(21).fill({ x: 0.49, y: 0.35 });
  b.points = Array(21).fill({ x: 0.51, y: 0.35 });
  assert.equal(proximity(a, b, 1.5), 1);
  assert.equal(proximity(a, { ...b, pose: 'pinky' }, 1.5), 0);
});

test('Camera chords survive a dropped hand without engaging continuous controls', () => {
  const route = interpret();
  const left = sample('left', 0.21, 'chord', { fingers: ['index', 'thumb'], open: 0, turn: 0.1 });
  const right = sample('right', 0.8, 'chord', { fingers: ['ring', 'middle', 'pinky'], open: 0 });
  const state = route([right, left], 1.5, 0);
  assert.deepEqual(state.left, left.fingers);
  assert.deepEqual(state.right, right.fingers);
  assert.equal(state.pair[0].notes, state.left);
  assert.equal(state.pair[1].notes, state.right);
  assert.equal(state.pair[0].pose, 'chord');
  assert.deepEqual([state.level, state.open, state.turn, state.speed], [1, 1, 0.5, 0]);
  assert.deepEqual(route([left], 1.5, 40).right, right.fingers);
  assert.deepEqual(route([left], 1.5, 120).right, []);
  assert.deepEqual(route([sample('left', 0.4, 'fist')], 1.5, 150).left, ['fist']);
  assert.deepEqual(route([], 1.5, 180).left, []);
});

// Exercise the public control surface without a camera, DOM package or audio graph.
function setup(t) {
  const handlers = {}, pads = {}, nodes = {};
  let state, writes = 0, now = 0;
  function element() {
    const children = {};
    return {
      append() {},
      setPointerCapture() {},
      classList: { toggle() { writes++; } },
      style: { setProperty() { writes++; } },
      setAttribute(key, value) {
        writes++;
        if (key === 'aria-keyshortcuts') pads[value] = this;
        if (key === 'aria-pressed') this.pressed = value;
      },
      querySelector(key) { return children[key] ??= element(); },
    };
  }
  globalThis.document = {
    createElement: element,
    querySelector(key) { return nodes[key] ??= element(); },
  };
  globalThis.window = { addEventListener(name, callback) { handlers[name] = callback; } };
  t.mock.method(performance, 'now', () => now);
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const controller = controls(element(), () => true, (next) => { state = next; });
  const key = (code, type = 'keydown') =>
    handlers[type]({ code: 'Key' + code, target: {}, preventDefault() {} });
  const pointer = (code, type, pointerId = 1) =>
    pads[code]['on' + type]({ button: 0, pointerId, type, pointerType: 'touch', preventDefault() {} });
  return {
    controller, key, pointer, pads, nodes, blur: handlers.blur,
    tick(ms) { now += ms; },
    get state() { return state; },
    get writes() { return writes; },
  };
}

test('Held keys layer up to three notes per hand, with temporary exclusive fist and fusion', (t) => {
  const h = setup(t);
  for (const k of 'QWEYUF') h.key(k);
  assert.deepEqual(h.state.left, ['thumb', 'index', 'middle']);
  assert.deepEqual(h.state.right, ['thumb', 'index']);
  assert.equal(h.state.fusion, 1);
  assert.equal(h.state.pair[0].pose, 'chord');
  for (const k of 'QWEYUF') assert.equal(h.pads[k].pressed, 'true');
  h.key('R');
  assert.deepEqual(h.state.left, ['index', 'middle', 'ring']);
  h.key('R', 'keyup');
  h.key('A');
  assert.deepEqual(h.state.left, ['fist']);
  assert.equal(h.pads.W.pressed, 'false');
  h.key('A', 'keyup');
  assert.deepEqual(h.state.left, ['thumb', 'index', 'middle']);
  h.key('W', 'keyup');
  assert.deepEqual(h.state.left, ['thumb', 'middle']);
  h.blur();
  assert.deepEqual(h.state.left, []);
  assert.deepEqual(h.state.right, []);
  assert.equal(h.state.fusion, 0);
});

test('Independent taps, simultaneous pointers, lost capture and cancel respect latched notes', (t) => {
  const h = setup(t);
  function tap(k) {
    h.pointer(k, 'pointerdown');
    h.pointer(k, 'pointerup');
    h.pointer(k, 'lostpointercapture');
    h.pads[k].onclick({ detail: 1 });
  }
  for (const k of 'QWE') tap(k);
  assert.deepEqual(h.state.left, ['thumb', 'index', 'middle']);
  tap('W');
  assert.deepEqual(h.state.left, ['thumb', 'middle']);
  h.pointer('U', 'pointerdown', 1);
  h.pointer('O', 'pointerdown', 2);
  assert.deepEqual(h.state.right, ['index', 'ring']);
  h.pointer('O', 'lostpointercapture', 2);
  h.pointer('U', 'pointercancel', 1);
  assert.deepEqual(h.state.right, []);
  h.pointer('A', 'pointerdown');
  h.tick(450);
  h.pointer('A', 'pointerup');
  assert.deepEqual(h.state.left, ['thumb', 'middle']);
  tap('A');
  assert.deepEqual(h.state.left, ['fist']);
  tap('R');
  assert.deepEqual(h.state.left, ['ring']);
  h.controller.clear();
  assert.deepEqual(h.state.left, []);
});

test('Camera and pads share the same highlight, summary, depth and idle state', (t) => {
  const h = setup(t);
  const left = sample('left', 0.2, 'chord', { fingers: ['index', 'middle'], depth: 0.9 });
  h.controller.sense([left, null], 0.65);
  const writes = h.writes;
  h.controller.sense([left, null], 0.65);
  assert.equal(h.writes, writes, 'unchanged camera state must not rewrite attributes or styles');
  assert.equal(h.state.depthL, 0.9);
  assert.equal(h.pads.W.pressed, 'true');
  assert.equal(h.pads.E.pressed, 'true');
  assert.equal(h.pads.F.pressed, 'true');
  h.key('R');
  assert.deepEqual(h.state.left, ['index', 'middle', 'ring']);
  assert.equal(h.state.left, h.state.pair[0].notes);
  assert.match(h.nodes['#nowFX'].textContent, /Dub.*Flanger.*Reverb.*Fusion/);
  h.controller.sense([null, null], 0);
  assert.deepEqual(h.state.left, ['ring']);
  h.key('R', 'keyup');
  assert.equal(h.state.pair[0].active, false);
  assert.equal(h.nodes['#nowFX'].textContent, '');
});

test('Custom pads layer with held keys, release independently and clear on reset', (t) => {
  const h = setup(t);
  const fx = [{bank: 0, pose: 'ring'}, {bank: 1, pose: 'index'}];
  h.key('W');
  h.controller.sense([null, null], 0, fx);
  assert.deepEqual(h.state.left,['ring','index']);
  assert.deepEqual(h.state.right,['index']);
  assert.equal(h.pads.R.pressed,'true');
  h.controller.sense([null, null], 0);
  assert.deepEqual(h.state.left,['index']);
  assert.deepEqual(h.state.right,[]);
  h.controller.sense([null, null], 0, fx);
  h.controller.clear();
  assert.equal(h.nodes['#nowFX'].textContent,'');
});
