import test from 'node:test';
import assert from 'node:assert/strict';
import { readArtwork } from '../artwork.js';

const cat = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));
const num = (n) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n]);
const sync = (n) => Buffer.from([n >>> 21, (n >>> 14) & 127, (n >>> 7) & 127, n & 127]);
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);
// SOI, application marker, an 8×8 baseline SOF and end marker.
const jpeg = Buffer.from('ffd8ffe000064142ffff' + 'ffc0000b080008000801011100ffd9', 'hex');
const checkCover = async (cover, expected = png) => {
  assert.ok(cover instanceof Blob);
  assert.equal(cover.type, expected === png ? 'image/png' : 'image/jpeg');
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), expected);
};

const id3 = (version, ...frames) => {
  const tag = cat(...frames);
  return new File(['ID3', cat([version, 0, 0]), sync(tag.length), tag], 'track.mp3');
};
const frame = (key, body, format = 0) => cat(key, num(body.length), [0, format], body);
const apic = (data, kind = 3) => frame('APIC', cat([0], 'image/jpeg\0', [kind, 0], data));

test('ID3v2.3 reads UTF-16 titles, text and the front cover ahead of a back cover', async () => {
  const file = id3(
    3,
    frame('TIT2', cat([1, 255, 254], Buffer.from('朝阳\0', 'utf16le'))),
    frame('TPE1', cat([0], ' A. Sun  ')),
    apic(jpeg, 4),
    frame('APIC', cat([1], 'image/png\0', [3, 255, 254, 65, 0, 0, 0], png)),
    apic(jpeg, 4)
  );
  const { cover, title, artist } = await readArtwork(file);
  assert.equal(title, '朝阳');
  assert.equal(artist, 'A. Sun');
  await checkCover(cover);
});

test('ID3v2.2 PIC and v2.4 APIC with sync-safe length, unsynchronization and data length', async () => {
  const pic = cat([0], 'JPG', [3, 0], jpeg);
  const older = id3(2, cat('PIC', num(pic.length).subarray(1), pic));
  await checkCover((await readArtwork(older)).cover, jpeg);
  const body = cat([3], 'image/jpeg\0', [3], 'A'.repeat(130), [0], jpeg);
  const escaped = Buffer.from(body.toString('latin1').replaceAll('\xff', '\xff\0'), 'latin1');
  const newer = id3(4, cat('APIC', sync(escaped.length + 4), [0, 3], sync(body.length), escaped));
  await checkCover((await readArtwork(newer)).cover, jpeg);
});

const box = (key, ...items) => {
  const body = cat(...items);
  return cat(num(body.length + 8), Buffer.from(key, 'latin1'), body);
};
const metadata = (key, type, value) => box(key, box('data', num(type), num(0), value));

test('MP4 skips extended-size mdat without buffering it and reads the Apple metadata tree', async () => {
  const tags = box(
    'ilst',
    metadata('©nam', 1, 'Blå'),
    metadata('aART', 1, 'Compilation'),
    metadata('©ART', 1, 'Artist'),
    metadata('covr', 13, jpeg)
  );
  const mdat = cat(num(1), 'mdat', num(0), num(4096 + 16), Buffer.alloc(4096));
  const file = new Blob([
    box('ftyp', 'M4A '),
    mdat,
    box('moov', box('udta', box('meta', num(0), tags))),
  ]);
  const slice = file.slice.bind(file);
  file.slice = (a, b) => {
    assert.ok(b - a < 1024);
    return slice(a, b);
  };
  const { cover, title, artist } = await readArtwork(file);
  assert.equal(title, 'Blå');
  assert.equal(artist, 'Artist');
  await checkCover(cover, jpeg);
});

test('FLAC reads Vorbis comments and picture block', async () => {
  const block = (id, body) => cat([id], num(body.length).subarray(1), body);
  const le = (n) => num(n).reverse();
  const comment = (value) => cat(le(Buffer.byteLength(value)), value);
  const text = block(4, cat(le(0), le(2), comment('TITLE=潮'), comment('artist=Sun')));
  const art = block(
    0x86,
    cat(num(3), num(9), 'image/png', num(0), num(1), num(1), num(8), num(0), num(png.length), png)
  );
  const { cover, title, artist } = await readArtwork(
    new Blob(['fLaC', block(0, Buffer.alloc(34)), text, art])
  );
  assert.equal(title, '潮');
  assert.equal(artist, 'Sun');
  await checkCover(cover);
});

test('Invalid inputs, malformed tags and fake or oversized image payloads cannot become artwork', async () => {
  await assert.rejects(readArtwork('https://example.test/track.mp3'), TypeError);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(30000, 16);
  for (const file of [
    new Blob([]),
    new Blob(['ID3', cat([3, 0, 0]), sync(99999), 'tiny']),
    new Blob([box('ftyp'), num(1), 'moov', num(0), num(3)]),
    new Blob(['fLaC', cat([0x86, 0, 0, 80]), 'bad']),
    id3(3, apic('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    id3(3, apic(huge)),
    id3(3, apic(cat(png, Buffer.alloc(8 * 1024 * 1024)))),
  ])
    assert.deepEqual(await readArtwork(file), {});
});
