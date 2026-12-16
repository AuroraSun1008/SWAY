import { strict as assert } from 'node:assert';
import test from 'node:test';
import { bindScratchKeys } from '../scratch-keys.js';

class Button extends EventTarget {
  attrs = {};
  captures = new Set();
  setAttribute(name, value) {
    this.attrs[name] = value;
  }
  setPointerCapture(id) {
    this.captures.add(id);
  }
  hasPointerCapture(id) {
    return this.captures.has(id);
  }
  releasePointerCapture(id) {
    this.captures.delete(id);
    send(this, 'lostpointercapture', { pointerId: id });
  }
}

function send(target, type, data = {}) {
  return target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), data));
}

function setup() {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { defaultView: win });
  const buttons = { back: new Button(), forward: new Button(), cut: new Button() };
  const root = {
    ownerDocument: doc,
    querySelector: (selector) => buttons[selector.split('"')[1]],
  };
  const changes = [];
  const reset = bindScratchKeys(
    root,
    () => !doc.inactive,
    (value) => changes.push(value)
  );
  const down = (code, data) => send(win, 'keydown', { code, ...data });
  const up = (code) => send(win, 'keyup', { code });
  const touch = (button, id) => send(button, 'pointerdown', { button: 0, pointerId: id });
  return { win, doc, changes, down, up, touch, reset, ...buttons };
}

test('Scratch keys restore the previous direction and keep cut independent', () => {
  const { down, up, changes, back, forward, cut } = setup();
  assert.equal(down('KeyZ'), false);
  down('KeyZ', { repeat: true });
  down('KeyC');
  down('KeyX');
  down('KeyZ');
  assert.equal(back.attrs['aria-pressed'], 'false');
  assert.equal(forward.attrs['aria-pressed'], 'true');
  assert.equal(cut.attrs['aria-pressed'], 'true');
  up('KeyX');
  up('KeyZ');
  up('KeyC');
  assert.deepEqual(changes, [
    { speed: -1.5, cut: false },
    { speed: -1.5, cut: true },
    { speed: 1.5, cut: true },
    { speed: -1.5, cut: true },
    { speed: null, cut: true },
    { speed: null, cut: false },
  ]);
});

test('Independent touches and keys release once, including cancellation and lost capture', () => {
  const { down, up, changes, touch, back, cut } = setup();
  touch(back, 0);
  touch(cut, 8);
  assert.ok(back.hasPointerCapture(0));
  assert.ok(cut.hasPointerCapture(8));
  down('KeyC');
  send(cut, 'pointercancel', { pointerId: 8 });
  send(cut, 'lostpointercapture', { pointerId: 8 });
  assert.equal(changes.length, 2);
  up('KeyC');
  send(back, 'lostpointercapture', { pointerId: 0 });
  send(back, 'pointerup', { pointerId: 0 });
  assert.deepEqual(changes.slice(2), [
    { speed: -1.5, cut: false },
    { speed: null, cut: false },
  ]);
});

test('Reset is silent, blur and hiding release all holds, shortcuts and editing stay untouched', () => {
  const { win, doc, changes, down, up, touch, reset, forward, cut } = setup();
  touch(forward, 1);
  down('KeyC');
  reset();
  up('KeyC');
  assert.ok(!forward.hasPointerCapture(1));
  assert.equal(cut.attrs['aria-pressed'], 'false');
  assert.equal(changes.length, 2);
  down('KeyC');
  send(win, 'blur');
  assert.deepEqual(changes.at(-1), { speed: null, cut: false });
  down('KeyX');
  doc.hidden = true;
  send(doc, 'visibilitychange');
  assert.deepEqual(changes.at(-1), { speed: null, cut: false });
  for (const prop of ['isComposing', 'metaKey', 'ctrlKey', 'altKey', 'shiftKey', 'repeat'])
    down('KeyZ', { [prop]: true });
  win.closest = () => true;
  assert.ok(down('KeyC'));
  win.closest = () => false;
  doc.inactive = true;
  assert.ok(down('KeyZ'));
  assert.ok(touch(forward, 2));
  assert.equal(changes.length, 6);
});
