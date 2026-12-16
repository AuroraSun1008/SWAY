import { crate } from './crate.js';

const builtins = [
  { url: 'prism.m4a', title: 'Prism Rush' },
  { url: 'undertow.m4a', title: 'Undertow' },
  { url: 'after.m4a', title: 'After Hours' },
  ...crate.slice(0, 6),
];
// Every record has its own form / colour pairing. Key by asset so queue
// order, search, renaming and cover overrides never change a performance.
const sets = new Map(builtins.map(({ url }, i) => [url, [i, [8, 2, 3, 9, 7, 4, 10, 11, 1][i]]]));
const day = {
  'porch-light': [4, 5],
  'soft-focus': [0, 0],
  'rain-check': [1, 7],
  'late-checkout': [8, 6],
  'graph-paper': [6, 2],
  'blue-hour': [2, 2],
  'lemon-twist': [3, 8],
  'table-for-two': [5, 1],
  'half-step': [7, 6],
  'silk-route': [1, 5],
  'first-snow': [4, 2],
  'tidal-glass': [1, 4],
  daybreak: [5, 7],
  'low-orbit': [8, 2],
  'paper-moon': [7, 0],
};
const night = {
  'glass-jack': [7, 8],
  'guava-club': [4, 11],
  'zero-proof': [3, 4],
  linen: [1, 1],
  overdrive: [0, 9],
  'night-ferry': [1, 10],
  'spare-parts': [6, 3],
  'soft-landing': [5, 8],
  'chop-shop': [6, 9],
  'motor-oil': [0, 10],
  persuasion: [5, 11],
  'keys-to-tokyo': [2, 11],
  redshift: [8, 9],
  'borrowed-light': [4, 4],
  'outrun-day': [3, 10],
};
for (const [folder, entries] of Object.entries({ day, night })) {
  for (const [key, look] of Object.entries(entries)) sets.set(folder + '/' + key + '.m4a', look);
}
const unit = (x) => Math.max(0, Math.min(1, x));

// Score once after Deck.load. Cover art and tags can arrive later, so a
// decoded file's identity comes from its ordered envelope and audio metadata.
export function trackScore(track) {
  const { file, title, url, waveform, bpm, duration, palette } = track ?? {};
  const preset = !file && sets.get(url || builtins.find((t) => t.title === title)?.url);
  const rate = Number.isFinite(bpm) && bpm > 0 ? bpm : 0;
  const wave = Array.isArray(waveform) || ArrayBuffer.isView(waveform) ? waveform : [];
  let hash = 2166136261;
  let level = 0,
    change = 0,
    prev = 0;
  const add = (n) => {
    hash = Math.imul(hash ^ n, 16777619);
  };
  add(preset?.[0] ?? -1);
  add(Math.round(rate * 10));
  add(Number.isFinite(duration) ? Math.round(duration * 100) : 0);
  add(palette ?? -1);
  for (let i = 0; i < wave.length; i++) {
    const value = Number.isFinite(wave[i]) ? Math.round(unit(wave[i]) * 1023) : 0;
    add(value);
    level += value;
    if (i) change += Math.abs(value - prev);
    prev = value;
  }
  if (!wave.length) {
    for (const ch of String(file?.name || url || title || '')) add(ch.codePointAt(0));
  }
  const seed = (hash >>> 0) / 4294967296;
  const shape = preset?.[0] ?? (hash >>> 0) % 9;
  const color = preset?.[1] ?? palette ?? 4;
  const tempo = rate ? unit((rate - 65) / 110) : 0.4;
  const energy = wave.length ? level / (1023 * wave.length) : 0.5;
  const contrast = wave.length > 1 ? unit((4 * change) / (1023 * (wave.length - 1))) : 0.35;
  return { shape, seed, color, drive: unit(0.55 * tempo + 0.25 * energy + 0.2 * contrast) };
}
