import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { playlists, playOrder, readLists, trackKey } from '../playlists.js';
import { papers } from '../music/prints/papers.js';
import { night } from '../music/night/tracks.js';
import { day } from '../music/day/tracks.js';
import { crate } from '../crate.js';

const library = [
  { url: 'prism.m4a' },
  { url: 'undertow.m4a' },
  { url: 'after.m4a' },
  ...crate,
  ...night,
  ...day,
];
const custom = { id: 'list-1', name: '夜间', keys: [day[3].url, 'undertow.m4a', night[0].url] };

test('a track is browsable in All and in its own set, without duplicating the audio', () => {
  const [all, first, ...genres] = playlists(library);
  assert.equal(all.tracks.length, 39);
  assert.equal(first.tracks.length, 9);
  assert.deepEqual(
    genres.map((p) => p.name),
    ['House', 'Breaks', 'Synthwave', 'Lo-fi', 'Jazz', 'Ambient']
  );
  const tracks = genres.flatMap((p) => p.tracks);
  assert.equal(new Set(tracks.map(trackKey)).size, 30);
  assert.equal(new Set(tracks.map((t) => t.title)).size, 30);
  const audio = new Set();
  for (const set of genres) {
    assert.equal(set.tracks.length, 5);
    for (const track of set.tracks) {
      assert.equal(track.genre, set.name);
      assert.ok(track.duration > 60 && track.bpm > 0);
      const file = readFileSync(new URL('../music/' + track.url, import.meta.url));
      assert.equal(file.subarray(4, 8).toString(), 'ftyp');
      audio.add(createHash('sha256').update(file).digest('hex'));
    }
  }
  assert.equal(audio.size, 30);
});

test('browse changes leave the queue alone and skip wraps in both directions', () => {
  const sets = playlists(library, [custom]);
  const order = playOrder(library);
  assert.equal(order.step(0, -1), library.length - 1);
  order.use(sets.at(-1));
  const current = library.indexOf(day[3]),
    last = library.indexOf(night[0]);
  assert.equal(order.step(current, 1), 1);
  assert.equal(order.step(current, -1), last);
  assert.equal(order.step(last, 1), current);
  const newSets = playlists(library, [{ ...custom, keys: [day[3].url] }]);
  order.reconcile(newSets);
  assert.equal(order.step(current, 1), current);
  order.reconcile(playlists(library));
  assert.equal(order.step(current, 1), current + 1);
});

test('persisted picks resolve by identity in chosen order after reload and after reimport', () => {
  const file = { name: 'my mix.wav', size: 4096, lastModified: 3900 };
  const entry = { ...custom, keys: [...custom.keys, trackKey({ file })] };
  const saved = readLists(JSON.stringify([entry, entry]));
  assert.deepEqual(saved, [entry]);
  const builtins = playlists(library, saved).at(-1);
  assert.deepEqual(builtins.tracks.map(trackKey), custom.keys);
  const imported = { file: { ...file }, title: 'Updated title' };
  const set = playlists([imported, ...library], saved).at(-1);
  assert.deepEqual(set.tracks.map(trackKey), entry.keys);
  assert.equal(set.tracks.at(-1), imported);
  assert.deepEqual(readLists(null), []);
  assert.deepEqual(readLists('invalid'), []);
});

test('removing the playing track from a list releases the queue even when another member comes up', () => {
  const order = playOrder(library);
  const track = day[3];
  order.use(playlists(library, [custom]).at(-1));
  order.reconcile(playlists(library, [{ ...custom, keys: ['undertow.m4a'] }]), track);
  assert.equal(order.current(track), library);
  assert.equal(order.step(1, 1), 2);
});

test('each new record has its own local square print and a matching SWAY paper', () => {
  const prints = new Set();
  for (const { url } of [...day, ...night]) {
    const slug = url.split('/').pop().replace('.m4a', '.webp');
    const file = readFileSync(new URL('../music/prints/' + slug, import.meta.url));
    assert.equal(file.toString('ascii', 8, 12), 'WEBP');
    assert.match(papers[url], /^#[0-9a-f]{6}$/);
    prints.add(createHash('sha256').update(file).digest('hex'));
  }
  assert.equal(prints.size, 30);
});
