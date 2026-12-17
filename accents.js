import { bank } from './music/style-bank.js';

// The training rows come from the decoded tracks, with no lookup by title.
// Scales are in bpm, onsets/sec, bass fraction, log air, pulse, contrast, tonality.
const scales = [22, 2, 0.18, 0.48, 0.23, 0.1, 0.7];
export function matchStyle(features, examples = bank) {
  if (features?.length !== scales.length || !features.every(Number.isFinite)) return 'Ambient';
  const nearest = examples
    .map(([name, ...x]) => {
      const distance = x.reduce((d, v, i) => d + ((v - features[i]) / scales[i]) ** 2, 0);
      return { name, distance };
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3);
  const votes = new Map();
  for (const { name, distance } of nearest) votes.set(name, (votes.get(name) || 0) + 1 / (0.04 + distance));
  return [...votes.keys()].sort((a, b) => votes.get(b) - votes.get(a))[0] || 'Ambient';
}

// Envelope time, FM brightness and noise band centre for a quiet answer
// to the player's stroke. No samples leave the device.
const timbres = {
  House: ['Pluck', 0.165, 1.5, 4900],
  Breaks: ['Mallet', 0.115, 2.4, 6400],
  Jazz: ['Keys', 0.29, 0.76, 3700],
  'Lo-fi': ['Keys', 0.23, 0.38, 2400],
  Ambient: ['Chime', 0.43, 0.55, 3050],
  Synthwave: ['Synth', 0.28, 1.88, 5500],
};
function voice(ctx, profile, pitched) {
  const [, decay, fm, cutoff] = profile;
  const duration = pitched ? decay : 0.074 + decay * 0.32;
  const sr = ctx.sampleRate;
  const audio = ctx.createBuffer(1, Math.ceil(sr * duration), sr);
  const pcm = audio.getChannelData(0);
  let fast = 0,
    slow = 0,
    seed = 747;
  const alpha = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / sr,
      phase = t / duration;
    const env = (1 - Math.exp(-t * (pitched ? 490 : 1000))) * Math.exp(-phase * 4.2) * (1 - phase ** 4);
    if (pitched) {
      const angle = 2 * Math.PI * 440 * t;
      pcm[i] =
        env *
        (0.81 * Math.sin(angle + fm * Math.exp(-phase * 10) * Math.sin(2 * angle)) +
          0.19 * Math.sin(2 * angle));
    } else {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      fast += alpha * (seed / 2147483648 - 1 - fast);
      slow += alpha * 0.38 * (fast - slow);
      pcm[i] = env * 1.8 * (fast - slow);
    }
  }
  return audio;
}

export class Accents {
  constructor(ctx, faders, score) {
    this.ctx = ctx;
    this.faders = faders;
    this.score = score;
    this.style = matchStyle(score.features);
    this.profile = timbres[this.style];
    this.buffers = {};
    this.voices = new Set();
    this.last = -Infinity;
  }

  play(motion, time) {
    if (!motion?.side || !this.faders[motion.side] || motion.amount < 0.13) return;
    const { beat, origin, root, level, tonal } = this.score;
    const now = this.ctx.currentTime;
    const pitched = tonal >= 0.45 && motion.mood === 'glide';
    const step = beat * (motion.mood === 'rush' || this.style === 'Breaks' ? 0.5 : 1);
    // The first attack follows the hand. Only sustained travel has a grid.
    const gap = now - this.last;
    if (gap < Math.max(0.17, step * 0.76)) return;
    const phase = (((time - origin) % step) + step) % step;
    if (gap < step * 1.25 && phase > 0.048 && step - phase > 0.043) return;
    const when = now + (gap < step * 1.25 && phase > step - 0.043 ? step - phase : 0);
    const source = this.ctx.createBufferSource(),
      gain = this.ctx.createGain();
    source.buffer = this.buffers[pitched] ??= voice(this.ctx, this.profile, pitched);
    // Only the tonic, fifth and octave. If the key is uncertain use a brush.
    const midi = 60 + root + [0, 7, 12][motion.height > 0.66 ? 2 : motion.height > 0.33 ? 1 : 0];
    source.playbackRate.value = pitched ? 2 ** ((midi - 69) / 12) : 0.8 + 0.52 * motion.color;
    gain.gain.value = level * (pitched ? 0.15 : 0.24) * (0.4 + 0.6 * motion.amount);
    source.connect(gain).connect(this.faders[motion.side]);
    const note = { source, gain };
    this.voices.add(note);
    source.onended = () => {
      this.voices.delete(note);
      source.disconnect();
      gain.disconnect();
    };
    source.start(when);
    this.last = when;
    return { side: motion.side, name: pitched ? this.profile[0] : 'Brush' };
  }

  stop() {
    const now = this.ctx.currentTime;
    for (const { source, gain } of this.voices) {
      gain.gain.setTargetAtTime(0, now, 0.004);
      source.stop(now + 0.021);
    }
    this.voices.clear();
    this.last = -Infinity;
  }
}
