import { strict as assert } from 'node:assert';
import test from 'node:test';
import { actions, gestureLibrary, effects } from '../gesture-library.js';

function storage(value = null) {
  return { getItem: () => value, setItem: (_, v) => (value = v), removeItem: () => (value = null) };
}
const pose = { v: 1, kind: 'pose', ms: 1000, rows: [[0, 0, 0, ...Array(19).fill(0.2)]] };

test('A saved gesture survives refresh, can switch effect banks, and deletes cleanly', () => {
  const disk = storage(),
    profile = gestureLibrary(() => disk);
  assert.equal(profile.add(pose, 'either', 'kick', 'My sign'), '');
  const live = gestureLibrary(() => disk);
  assert.equal(live.rows[0].name, 'My sign');
  const { id } = live.rows[0];
  const left = { id, trigger: true, hand: { side: 'left' } };
  assert.deepEqual([...actions([left, left], live.rows).drums], [0]);
  assert.equal(actions([{ ...left, trigger: false }], live.rows).drums.size, 0);
  live.remap(id, 'right-index');
  const output = actions([{ ...left, trigger: false }], gestureLibrary(() => disk).rows);
  assert.equal(output.pads[0].bank, 1);
  assert.equal(output.label, 'L ¼ Roll');
  live.remap(id, 'cue0');
  assert.equal(actions([left], live.rows).cue, 0);
  assert.equal(actions([{ ...left, trigger: false }], live.rows).cue, undefined);
  live.remove(id);
  assert.deepEqual(gestureLibrary(() => disk).rows, []);
  assert.equal(disk.getItem(), null);
  assert.equal(new Set(effects.map((e) => e.id)).size, 18);
});

test('Hand-specific bindings can share a shape. Conflicting or invalid bindings cannot replace them', () => {
  const disk = storage(),
    p = gestureLibrary(() => disk);
  assert.equal(p.add(pose, 'left', 'kick'), '');
  assert.equal(p.add(pose, 'right', 'snare'), '');
  assert.match(p.add(pose, 'either', 'cue2'), /similar/);
  assert.match(p.add(pose, 'left', 'cue2'), /similar/);
  assert.ok(p.add(pose, 'other', 'kick'));
  assert.ok(p.add(pose, 'left', 'bad'));
  assert.ok(p.add(null, 'left', 'kick'));
  assert.equal(p.rows.length, 2);
  const both = actions(
    p.rows.map(({ id, side }) => ({ id, hand: { side }, trigger: true })),
    p.rows
  );
  assert.deepEqual([...both.drums], [0, 1]);
});

test('Denied and damaged browser storage do not disable playing or mapping', () => {
  const x = gestureLibrary(() => {
    throw Error('blocked');
  });
  assert.equal(x.add(pose, 'left', 'kick'), '');
  assert.equal(x.rows.length, 1);
  assert.equal(x.saved, false);
  assert.deepEqual(gestureLibrary(() => storage('not json')).rows, []);
  const disk = storage(JSON.stringify([null, { ...x.rows[0], effect: 'typo' }, ...x.rows, ...x.rows]));
  assert.deepEqual(gestureLibrary(() => disk).rows, x.rows);
});
