// Local accompaniment. Pitch comes from the song, rhythm from the transport;
// the camera can change the arrangement without retiming the player's track.
const tau = Math.PI * 2;
const clamp = (v, low = 0, high = 1) => Math.max(low, Math.min(high, v));
const unit = (v, fallback = 0) => (Number.isFinite(v) ? clamp(v) : fallback);
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Five equally sized height bands from bottom to top. Hysteresis is tied
// to the sounding note so a one-frame excursion cannot move a boundary.
export function glideLane(pitch, previous = -1) {
  const height = unit(pitch, .5);
  if (previous >= 0 && previous < 5 &&
      height >= previous / 5 - .02 && height <= (previous + 1) / 5 + .02) return previous;
  return Math.min(4, Math.floor(height * 5));
}

// Stay on the tonic triad across one octave and a third.
const majorSteps = [0, 4, 7, 12, 16];
const minorSteps = [0, 3, 7, 12, 15];

// Downsample a bounded set of scattered 360 ms windows. The Goertzel filters
// measure semitones C2–B5. Nonuniform spacing avoids repeatedly analysing
// the same beat in a loop. Use both channels, with a slight left bias to
// keep equal and opposite stereo signals from cancelling completely.
function tonality(buffer) {
  const sr = buffer.sampleRate;
  const stride = Math.max(1, Math.round(sr / 4400));
  const rate = sr / stride;
  const size = Math.min(Math.floor(buffer.length / stride), Math.round(0.36 * rate));
  const l = buffer.getChannelData(0);
  const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
  const frequencies = Array.from({ length: 48 }, (_, i) => 2 * Math.cos(tau * hz(i + 36) / rate));
  const window = Float32Array.from({ length: size }, (_, i) => .5 - .5 * Math.cos(tau * i / size));
  const samples = new Float32Array(size);
  const chroma = new Float64Array(12);
  const count = Math.min(22, Math.ceil(buffer.length / (sr * 0.36)));
  let energy = 0;
  for (let j = 0; j < count; j++) {
    let p = Math.floor(((.14 + j * .61803399) % 1) * (buffer.length - size * stride));
    for (let i = 0; i < size; i++) {
      let x = 0;
      for (let k = 0; k < stride; k++, p++) x += .57 * l[p] + .43 * r[p];
      x /= stride;
      samples[i] = x * window[i];
      energy += x * x;
    }
    for (let key = 0; key < frequencies.length; key++) {
      const coeff = frequencies[key];
      let b = 0, c = 0;
      for (let i = 0; i < size; i++) {
        const a = samples[i] + coeff * b - c;
        c = b;
        b = a;
      }
      const power = Math.max(0, b*b + c*c - coeff*b*c);
      chroma[key % 12] += Math.sqrt(power) * (key < 12 ? .58 : 1);
    }
  }

  // Rank all 24 tonal centres, favouring tonic, fifth and third. Relative
  // major/minor share the same pentatonic notes so ambiguity is tolerable.
  const profiles = [
    [1, -.65, .2, -.45, .56, .23, -.59, .75, -.55, .27, -.42, .1],
    [1, -.65, .1, .56, -.48, .23, -.59, .75, .19, -.55, .28, -.36],
  ];
  const total = chroma.reduce((v, x) => v + x, 0);
  let best = -Infinity, root = 0, minor = false;
  for (let pc = 0; pc < 12; pc++) {
    for (const profile of profiles) {
      const score = profile.reduce((sum, value, i) => sum + value * chroma[(pc + i) % 12], 0);
      if (score > best) {
        best = score;
        root = pc;
        minor = profile === profiles[1];
      }
    }
  }
  // An isolated bass peak can have high contrast on its own. Also require
  // evidence for a key and for all three pitch classes we will actually play.
  const contrast = total > 0 ? (Math.max(...chroma) / total) * 12 : 0;
  const triad = minor ? minorSteps : majorSteps;
  const support = Math.min(...triad.slice(0, 3).map(n => chroma[(root + n) % 12]));
  const tonal = !total || size < rate * .1 ? 0 : clamp(Math.min(
    (contrast - 1.18) / .42, (best / total - .09) / .09, (12 * support / total - .48) / .41
  ));
  const level = clamp(9 * Math.sqrt(energy / Math.max(1, count * size)), .03, 1);
  return { root, minor, tonal, level };
}

// Recover the beat phase from the same positive transients used by the deck
// for its tempo estimate. A weak or diffuse pulse defaults to file start.
export function scoreTrack(buffer, bpm, flux, start, step) {
  const beat = 60 / clamp(bpm || 120, 55, 210);
  let x = 0, y = 0, sum = 0;
  for (let i = 0; i < flux.length; i++) {
    const phase = tau * (start + i * step) / (buffer.sampleRate * beat);
    const weight = flux[i] * flux[i];
    x += Math.cos(phase) * weight;
    y += Math.sin(phase) * weight;
    sum += weight;
  }
  const origin = Math.hypot(x, y) > sum * .085 ? Math.atan2(y, x) * beat / tau : 0;
  const pulse = sum ? Math.hypot(x, y) / sum : 0;
  return { ...tonality(buffer), beat, origin: Math.abs(origin) < .016 ? 0 : origin, pulse };
}

// Finite local samples with baked envelopes. If camera frames stop arriving,
// all voices die out naturally; there is no recurring timer or looping node.
function instrument(ctx, kind) {
  const pad = kind === 'pad', hat = kind === 'hat';
  // Even the highest playback rate has room for the next crossfade.
  const length = Math.ceil(ctx.sampleRate * (pad ? 4.3 : hat ? .12 : .20));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const out = buffer.getChannelData(0);
  const attack = pad ? .106 : hat ? .004 : .006;
  const low = 1 - Math.exp(-tau * (hat ? 5000 : 1100) / ctx.sampleRate);
  const high = 1 - Math.exp(-tau * (hat ? 1700 : 170) / ctx.sampleRate);
  let seed = 75, body = 0, bass = 0;
  for (let i = 0; i < length; i++) {
    const t = i / ctx.sampleRate;
    let sample;
    if (pad) {
      const phase = tau * hz(64) * t;
      const tone = Math.sin(phase) + .22 * Math.sin(phase * 1.0014) + .12 * Math.sin(phase * 2);
      sample = .72 * tone * Math.exp(-.85 * t);
    } else {
      // Soft, unpitched taps leave the original chord progression alone.
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 2147483648 - 1;
      body += low * (noise - body);
      bass += high * (body - bass);
      sample = (body - bass) * Math.exp(-(hat ? 36 : 21) * t);
    }
    const envelope = Math.min(1, t / attack, (length - 1 - i) / (ctx.sampleRate * (pad ? .18 : .016)));
    out[i] = sample * envelope * envelope * (3 - 2 * envelope);
  }
  return buffer;
}

export class Accompaniment {
  constructor(ctx, faders, score, cache) {
    this.ctx = ctx;
    this.faders = faders;
    this.score = score;
    this.samples = cache.instruments ??= {};
    this.voices = new Set();
    this.stop();
  }

  release(voice, fade) {
    const now = this.ctx.currentTime;
    const p = voice.gain.gain;
    const current = p.value;
    p.cancelScheduledValues(now);
    p.setValueAtTime(current, now);
    p.linearRampToValueAtTime(0, now + fade);
    voice.source.stop(now + fade);
    this.voices.delete(voice);
    if (fade > .03) this.tail = { voice, end: now + fade };
  }

  stop() {
    // A prior pad can still be fading under a replacement note.
    if (this.tail && this.tail.end > this.ctx.currentTime + .023) this.release(this.tail.voice, .023);
    this.tail = null;
    for (const voice of this.voices) this.release(voice, .023);
    this.mode = 'still';
    this.last = -Infinity;
    this.note = -1;
    this.candidate = -1;
    this.divisions = 0;
    return false;
  }

  hit(kind, when, rate, amplitude) {
    if (amplitude < .0001) return;
    if (this.voices.size >= 6) this.release(this.voices.values().next().value, .018);
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = this.samples[kind] ??= instrument(this.ctx, kind);
    source.playbackRate.value = rate;
    gain.gain.value = amplitude;
    source.connect(gain);
    gain.connect(this.faders.left);
    gain.connect(this.faders.right);
    const voice = { source, gain, kind, amplitude };
    this.voices.add(voice);
    source.onended = () => {
      this.voices.delete(voice);
      source.disconnect();
      gain.disconnect();
    };
    source.start(when);
  }

  conduct(input, position) {
    const mode = input?.mood, energy = unit(input?.energy);
    if (energy <= .02 || !['glide', 'pulse', 'rush'].includes(mode)) return this.stop();
    const { root, minor, level, tonal, beat, origin } = this.score;
    const now = this.ctx.currentTime;
    if (this.mode !== mode) {
      if (this.mode === 'glide' || mode === 'glide') this.stop();
      this.mode = mode;
      this.divisions = 0;
    }
    const pitch = unit(input.pitch, .5);
    const strength = level * (.2 + .8 * energy);

    if (mode === 'glide') {
      // Confidence here is about the recording. A smooth hand glide does
      // not need a measurable tempo to be intentional.
      if (!(tonal >= .45)) return this.stop();
      const index = glideLane(pitch, this.note);
      if (index !== this.candidate) {
        this.candidate = index;
        this.since = now;
      }
      // A note change must settle. A sustained note breathes on a multiple
      // of a half beat, at the same rate for every lane.
      const period = Math.ceil(2 / beat) * beat / 2;
      const change = index !== this.note && now - this.since >= .070 && now - this.last >= .17;
      const amplitude = .058 * strength * tonal;
      if (this.note < 0 || change || (index === this.note && now - this.last >= period)) {
        const midi = (root < 5 ? 60 : 48) + root + (minor ? minorSteps : majorSteps)[index];
        const rate = 2 ** ((midi - 64) / 12);
        for (const voice of this.voices) this.release(voice, .12);
        this.hit('pad', now, rate, amplitude);
        this.last = now;
        this.note = index;
      } else {
        // Within one lane, pressure changes continuously without restarting.
        for (const voice of this.voices) {
          if (Math.abs(voice.amplitude - amplitude) < .001) continue;
          voice.gain.gain.setTargetAtTime(amplitude, now, .056);
          voice.amplitude = amplitude;
        }
      }
      return true;
    }

    // Snap reliable slow/fast gestures to subdivisions of the song, not
    // to a second drifting metronome. Schedule only the nearest coming hit.
    const relative = unit(input.confidence) >= .45 && input.tempo > 0 ? input.tempo * beat / 60 : 1;
    const rush = mode === 'rush';
    // Motion strength only controls dynamics. Keep the grid steady when
    // the measured cadence jitters around a subdivision boundary.
    const slow = rush ? 2 : 1;
    const threshold = (rush ? .82 : .73) + (this.divisions === slow ? .06 : 0);
    const fast = this.divisions === 4 ? 1.34 : 1.4;
    const divisions = relative < threshold ? slow : rush || relative > fast ? 4 : 2;
    this.divisions = divisions;
    const step = beat / divisions;
    const slot = Math.ceil((position - origin - .016) / step);
    const delay = origin + slot * step - position;
    const when = now + Math.max(0, delay);
    if (delay > .064 || when - this.last < step * .55) return true;
    this.last = when;
    const down = slot % divisions === 0;
    const upbeat = slot % divisions === divisions / 2;
    const accent = down ? 1 : upbeat ? .72 : slot % 4 === 1 ? .38 : .5;
    this.hit(down ? 'tap' : 'hat', when, .86 + .28 * pitch, .085 * accent * strength);
    return true;
  }
}
