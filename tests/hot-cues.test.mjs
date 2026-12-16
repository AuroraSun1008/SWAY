import { strict as assert } from 'node:assert';
import test from 'node:test';
import { bindCues } from '../hot-cues.js';

function rig() {
  const win = new EventTarget();
  const buttons = Array.from({ length: 4 }, (_, i) => ({
    dataset: { cue: String(i) },
    span: {},
    querySelector() {
      return this.span;
    },
    setAttribute(k, v) {
      this[k] = v;
    },
    setPointerCapture() {},
  }));
  const root = { ownerDocument: { defaultView: win }, querySelectorAll: () => buttons };
  const seeks = [],
    notes = [];
  const deck = {
    active: true,
    playing: true,
    duration: 140,
    position: 0,
    time() {
      return this.position;
    },
    seek(s) {
      seeks.push(s);
    },
  };
  const cues = bindCues(
    root,
    () => deck.active,
    deck,
    (message) => notes.push(message)
  );
  cues.track('one');
  const key = (n, props = {}) =>
    win.dispatchEvent(
      Object.assign(new Event('keydown', { cancelable: true }), { code: 'Digit' + n }, props)
    );
  return { cues, buttons, win, seeks, notes, deck, key };
}

test('custom gestures and keys share all four precise cue slots per track, including time zero', () => {
  const { cues, buttons, seeks, deck, key } = rig();
  for (const i of [0, 1, 2, 3]) {
    deck.position = i * 31.25;
    assert.ok(cues.fire(i));
    assert.equal(buttons[i].dataset.set, 'true');
    key(i + 1);
  }
  assert.deepEqual(seeks, [0, 31.25, 62.5, 93.75]);
  assert.equal(buttons[3].span.textContent, '1:33');
  cues.track('two');
  assert.ok(buttons.every((b) => b.span.textContent === '+'));
  key(1);
  cues.track('one');
  cues.fire(0);
  assert.equal(seeks.at(-1), 0);
  key(1, { shiftKey: true });
  assert.equal(buttons[0].dataset.set, 'false');
  assert.equal(buttons[1].dataset.set, 'true');
  cues.track('two');
  cues.fire(0);
  assert.equal(seeks.at(-1), 93.75);
});

test('touch captures the downbeat, long press clears without jumping, cancellations never fire', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const {
    cues,
    buttons: [button],
    deck,
    seeks,
    win,
  } = rig();
  const touch = { pointerId: 1, button: 0, preventDefault() {} };
  deck.position = 37.001;
  button.onpointerdown(touch);
  deck.position = 37.129;
  button.onpointerup(touch);
  button.onclick({ detail: 1, pointerType: 'touch' });
  assert.deepEqual(seeks, []);
  button.onclick({ detail: 0 });
  assert.deepEqual(seeks, [37.001]);
  button.onpointerdown(touch);
  t.mock.timers.tick(560);
  button.onpointerup(touch);
  assert.equal(button.dataset.set, 'false');
  assert.deepEqual(seeks, [37.001]);
  for (const cancel of [
    () => button.onlostpointercapture(touch),
    () => win.dispatchEvent(new Event('blur')),
    () => cues.track('next'),
  ]) {
    button.onpointerdown(touch);
    cancel();
    button.onpointerup(touch);
    assert.equal(button.dataset.set, 'false');
  }
});

test('shortcuts respect typing, modifier keys, repeat, inactive mode and playback state', () => {
  const { cues, key, deck, notes, win } = rig();
  for (const flag of ['altKey', 'metaKey', 'ctrlKey', 'repeat', 'isComposing']) {
    assert.ok(key(1, { [flag]: true }));
  }
  assert.ok(key(5));
  win.closest = () => true;
  assert.ok(key(1));
  delete win.closest;
  for (const flag of ['active', 'playing']) {
    deck[flag] = false;
    assert.ok(key(1));
    assert.equal(cues.fire(0), false);
    deck[flag] = true;
  }
  assert.equal(cues.fire(4), false);
  assert.equal(notes.length, 0);
});
