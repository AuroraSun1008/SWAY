// Run from the repo root with Node and macOS afconvert. No network access.
// Only the labelled SWAY originals are exemplars. Temporary PCM stays local.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyze } from '../audio.js';
import { day } from '../music/day/tracks.js';
import { night } from '../music/night/tracks.js';

const dir = mkdtempSync(join(tmpdir(), 'sway-tones-'));
const path = join(dir, 'track.wav');
const rows = [];
try {
  for (const { url, genre, bpm } of [...day, ...night]) {
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@44100', '-c', '2', 'music/' + url, path]);
    const bytes = readFileSync(path);
    rmSync(path);
    let p = 12;
    while (p + 8 < bytes.length && bytes.toString('ascii', p, p + 4) !== 'data') {
      const size = bytes.readUInt32LE(p + 4);
      p += 8 + size + (size % 2);
    }
    const length = bytes.readUInt32LE(p + 4) / 4;
    const channels = [0, 1].map((k) =>
      Float32Array.from({ length }, (_, i) => bytes.readInt16LE(p + 8 + i * 4 + k * 2) / 32768)
    );
    const { score } = analyze(
      {
        sampleRate: 44100,
        length,
        numberOfChannels: 2,
        duration: length / 44100,
        getChannelData: (i) => channels[i],
      },
      bpm
    );
    rows.push('  ' + JSON.stringify([genre, ...score.features.map((x) => +x.toFixed(4))]) + ',');
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
writeFileSync(
  'music/style-bank.js',
  '// Generated from SWAY originals by tests/train-styles.mjs. Each row is\n// style, bpm, onset density, bass share, log air, beat strength, contrast, tonality.\nexport const bank = [\n' +
    rows.join('\n') +
    '\n];\n'
);
