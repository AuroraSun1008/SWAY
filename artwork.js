// Read only tag bytes from a local File. Large audio/video payloads (including
// MP4's mdat before moov) should never be copied into memory to find a cover.
const maxTag = 16 * 1024 * 1024;
const maxCover = 8 * 1024 * 1024;
const bytes = async (file, start, length) =>
  new Uint8Array(await file.slice(start, start + length).arrayBuffer());
const code = (b, i, n = 4) => String.fromCharCode(...b.subarray(i, i + n));
const u24 = (b, i) => b[i] * 65536 + b[i + 1] * 256 + b[i + 2];
const u32 = (b, i) => b[i] * 16777216 + u24(b, i + 1);
function syncSize(b, i) {
  if ((b[i] | b[i + 1] | b[i + 2] | b[i + 3]) & 128) return NaN;
  return b[i] * 2097152 + b[i + 1] * 16384 + b[i + 2] * 128 + b[i + 3];
}

function label(out, key, data, enc = 3) {
  if (out[key] || !data.length || data.length > 4096) return;
  const charset = ['iso-8859-1', data[0] === 0xfe ? 'utf-16be' : 'utf-16le', 'utf-16be', 'utf-8'][enc];
  if (!charset) return;
  const value = new TextDecoder(charset)
    .decode(data)
    .split('\0')[0]
    .replace(/[\x01-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim();
  if (value) out[key] = value.slice(0, 256);
}

// Trust only the embedded bytes, never a tag's declared MIME type or URL.
function imageType(b) {
  const safe = (w, h) => w && h && w <= 8192 && h <= 8192 && w * h <= 24_000_000;
  if (code(b, 0, 8) === '\x89PNG\r\n\x1a\n' && code(b, 12) === 'IHDR')
    return safe(u32(b, 16), u32(b, 20)) && 'image/png';
  if (b[0] !== 0xff || b[1] !== 0xd8) return;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; ) {
    const marker = b[i + 1],
      size = b[i + 2] * 256 + b[i + 3];
    if (size < 2 || i + 2 + size > b.length || marker === 0xda) return;
    if (marker >= 0xc0 && marker <= 0xc3)
      return safe(b[i + 7] * 256 + b[i + 8], b[i + 5] * 256 + b[i + 6]) && 'image/jpeg';
    i += size + 2;
  }
}

function picture(out, b, kind) {
  if (b.length < 24 || b.length > maxCover || (out.cover && kind !== 3)) return;
  const type = imageType(b);
  if (type) out.cover = new Blob([b], { type });
}

function id3Picture(out, b, short) {
  if (b[0] > 3) return;
  const end = short ? 3 : b.indexOf(0, 1);
  if (end < 1 || end > 127 || code(b, 1, 3) === '-->') return;
  const wide = b[0] === 1 || b[0] === 2;
  for (let i = end + 2; i < b.length; i += wide ? 2 : 1) {
    if (b[i] === 0 && (!wide || b[i + 1] === 0)) {
      picture(out, b.subarray(i + (wide ? 2 : 1)), b[end + 1]);
      return;
    }
  }
}

// ID3 can insert 00 after FF to avoid false MPEG sync markers.
function unstuff(b) {
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    b[n++] = b[i];
    if (b[i] === 255 && b[i + 1] === 0) i++;
  }
  return b.subarray(0, n);
}

async function id3(file, head, out) {
  const version = head[3],
    flags = head[5],
    length = syncSize(head, 6);
  if (version < 2 || version > 4 || !length || length > maxTag || length + 10 > file.size) return;
  const short = version === 2,
    modern = version === 4;
  let b = await bytes(file, 10, length);
  if (!modern && flags & 128) b = unstuff(b);
  let i = 0;
  if (flags & 64) {
    if (short) return;
    i = modern ? syncSize(b, 0) : 4 + u32(b, 0);
  }
  const header = short ? 6 : 10;
  for (let n = 0; n < 4096 && i + header <= b.length && b[i]; n++) {
    const key = code(b, i, short ? 3 : 4);
    const size = short ? u24(b, i + 3) : modern ? syncSize(b, i + 4) : u32(b, i + 4);
    const format = short ? 0 : b[i + 9];
    i += header;
    if (!size || i + size > b.length) return;
    let data = b.subarray(i, i + size);
    i += size;
    if (format & (modern ? 0x0c : 0xc0)) continue; // Compressed or encrypted.
    if (modern && (flags & 128 || format & 2)) data = unstuff(data);
    if (format & (modern ? 64 : 32)) data = data.subarray(1);
    if (modern && format & 1) data = data.subarray(4);
    if (key === 'APIC' || key === 'PIC') id3Picture(out, data, short);
    if (key === 'TIT2' || key === 'TT2') label(out, 'title', data.subarray(1), data[0]);
    if (key === 'TPE1' || key === 'TP1') label(out, 'artist', data.subarray(1), data[0]);
  }
}

function box(b, offset, remaining) {
  if (remaining < 8) return;
  let size = u32(b, offset) || remaining;
  const header = size === 1 ? 16 : 8;
  if (header === 16) size = u32(b, offset + 8) * 4294967296 + u32(b, offset + 12);
  if (size >= header && size <= remaining) return { size, header, key: code(b, offset + 4) };
}

function* boxes(b) {
  let i = 0;
  for (let n = 0; n < 4096 && i < b.length; n++) {
    const item = box(b, i, b.length - i);
    if (!item) return;
    yield [item.key, b.subarray(i + item.header, i + item.size)];
    i += item.size;
  }
}

function mp4Tags(b, out, parent = 'moov') {
  for (const [key, data] of boxes(b)) {
    if (parent === 'moov' && key === 'udta') mp4Tags(data, out, key);
    if ((parent === 'moov' || parent === 'udta') && key === 'meta') mp4Tags(data.subarray(4), out, key);
    if (parent === 'meta' && key === 'ilst') mp4Tags(data, out, key);
    if (parent !== 'ilst' || !['covr', '©nam', '©ART', 'aART'].includes(key)) continue;
    for (const [tag, payload] of boxes(data)) {
      if (tag !== 'data' || payload.length < 8) continue;
      const value = payload.subarray(8),
        encoding = payload[3] === 2 ? 2 : 3;
      if (key === 'covr') picture(out, value, 0);
      else if (key === 'aART') label(out, 'albumArtist', value, encoding);
      else label(out, key === '©nam' ? 'title' : 'artist', value, encoding);
    }
  }
}

async function mp4(file, head, out) {
  let i = 0;
  for (let n = 0; n < 64 && i + 8 <= file.size; n++) {
    const item = box(i ? await bytes(file, i, 16) : head, 0, file.size - i);
    if (!item) return;
    if (item.key === 'moov') {
      if (item.size <= maxTag) mp4Tags(await bytes(file, i + item.header, item.size - item.header), out);
      if (!out.artist && out.albumArtist) out.artist = out.albumArtist;
      delete out.albumArtist;
      return;
    }
    i += item.size;
  }
}

function comments(b, out) {
  if (b.length < 8) return;
  const view = new DataView(b.buffer, b.byteOffset, b.length);
  let i = 4 + view.getUint32(0, true);
  if (i + 4 > b.length) return;
  const count = Math.min(4096, view.getUint32(i, true));
  i += 4;
  for (let n = 0; n < count && i + 4 <= b.length; n++) {
    const length = view.getUint32(i, true);
    i += 4;
    if (i + length > b.length) return;
    const entry = b.subarray(i, i + length);
    if (code(entry, 0, 6).toUpperCase() === 'TITLE=') label(out, 'title', entry.subarray(6));
    if (code(entry, 0, 7).toUpperCase() === 'ARTIST=') label(out, 'artist', entry.subarray(7));
    i += length;
  }
}

async function flac(file, out) {
  let i = 4;
  for (let n = 0; n < 128 && i + 4 <= file.size; n++) {
    const header = await bytes(file, i, 4),
      type = header[0] & 127,
      size = u24(header, 1);
    i += 4;
    if (i + size > file.size || i + size > maxTag) return;
    if (type === 4) comments(await bytes(file, i, size), out);
    if (type === 6 && size >= 32) {
      const data = await bytes(file, i, size);
      const description = 8 + u32(data, 4);
      const start = description + 24 + u32(data, description);
      const end = start + u32(data, start - 4);
      if (end <= size) picture(out, data.subarray(start, end), u32(data, 0));
    }
    if (header[0] & 128) return;
    i += size;
  }
}

// Absent, malformed and unsupported tags simply leave the sleeve fallback intact.
export async function readArtwork(file) {
  if (!(file instanceof Blob)) throw new TypeError('Expected a local audio File or Blob');
  const out = {};
  if (file.size < 10) return out;
  const head = await bytes(file, 0, 16);
  if (code(head, 0, 3) === 'ID3') await id3(file, head, out);
  else if (code(head, 0) === 'fLaC') await flac(file, out);
  else if (['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip'].includes(code(head, 4)))
    await mp4(file, head, out);
  return out;
}
