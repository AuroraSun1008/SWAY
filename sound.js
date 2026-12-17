import { createHandAudio } from './hand-audio.js';

// A short-lived insert rack for one stretch of uninterrupted playback.
// No timers drive any rhythmic effect. Oscillators, delay and gain envelopes
// all run on the same clock as the track and its slip voices.
const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
const fingers = new Set(['thumb', 'index', 'middle', 'ring', 'pinky']);

// Copy each snapshot so a caller updating a held-finger array in place
// cannot change the audio graph behind the deck's back.
function chord(value) {
  const notes = Array.isArray(value) ? value : [value];
  if (notes.includes('fist')) return ['fist'];
  return [...new Set(notes.filter((name) => fingers.has(name)))].slice(0, 3);
}

export function controls(value = {}) {
  const unit = (v, fallback) => (Number.isFinite(v) ? clamp(v) : fallback);
  return {
    left: chord(value.left),
    right: chord(value.right),
    depthL: unit(value.depthL, 0.5),
    depthR: unit(value.depthR, 0.5),
    fusion: unit(value.fusion, 0),
  };
}

// The centre of each hand's travel is unity, with more room to cut than boost.
export function depthDB(depth) {
  const offset = Number.isFinite(depth) ? clamp(depth) - 0.5 : 0;
  return offset * (offset < 0 ? 24 : 10);
}

// Split AFTER the common music compressor. Neither fader nor the percussion
// can trigger gain reduction on the opposite side. Explicit speaker upmix
// gives each hand a channel to control even when the source is mono.
export function stereoFaders(ctx, input, output) {
  const stereo = ctx.createGain();
  stereo.channelCount = 2;
  stereo.channelCountMode = 'explicit';
  stereo.channelInterpretation = 'speakers';
  stereo.gain.value = 0.78;
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  input.connect(stereo).connect(split);
  const faders = { tones: {} };
  for (const [index, side] of ['left', 'right'].entries()) {
    const fader = ctx.createGain();
    fader.gain.value = 1;
    faders.tones[side] = createHandAudio(ctx, split, index, fader);
    fader.connect(merge, 0, index);
    faders[side] = fader;
  }

  // Independent, memoryless peak guard. Pad the input to cover peaks up to
  // ±2, restore unity through ±0.72, then gently round off each channel.
  const pad = ctx.createGain();
  pad.gain.value = 0.5;
  const guard = ctx.createWaveShaper();
  guard.curve = Float32Array.from({ length: 4097 }, (_, i) => {
    const x = i / 1024 - 2;
    if (Math.abs(x) <= 0.72) return x;
    return Math.sign(x) * (0.72 + 0.25 * Math.tanh((Math.abs(x) - 0.72) / 0.25));
  });
  merge.connect(pad).connect(guard).connect(output);
  return faders;
}

// Render one-shot drums once per context so a strike only schedules playback.
// The kick falls rapidly to a sub tone. Three noise bursts above a resonant
// shell give the snare its hand-clap attack.
export function drumSample(ctx, side) {
  const kick = side === 'left';
  const sr = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.round((kick ? 0.48 : 0.34) * sr), sr);
  const pcm = buffer.getChannelData(0);
  const low = 1 - Math.exp((-2 * Math.PI * 1100) / sr);
  const high = 1 - Math.exp((-2 * Math.PI * 8400) / sr);
  let seed = 32771, fast = 0, slow = 0, phase = 0;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / sr;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    fast += high * (seed / 2147483648 - 1 - fast);
    slow += low * (fast - slow);
    const noise = fast - slow;
    const hz = kick ? 49 + 125 * Math.exp(-57 * t) + 400 * Math.exp(-550 * t)
                    : 183 + 75 * Math.exp(-110 * t);
    phase += (2 * Math.PI * hz) / sr;
    const body = Math.sin(phase);
    let sample;
    if (kick) {
      // Bring the attack up into the range of small phone speakers.
      sample = 1.5 * body * Math.exp(-10.4 * t) + 0.72 * noise * Math.exp(-290 * t) +
        0.46 * Math.sin(phase * 3) * Math.exp(-16 * t) + 0.34 * Math.sin(phase * 5) * Math.exp(-23 * t);
    } else {
      let snap = 0.86 * Math.exp(-14 * t);
      for (const onset of [0, 0.012, 0.026]) {
        if (t >= onset) snap += 1.25 * Math.exp(-129 * (t - onset));
      }
      sample = noise * snap + (0.67 * body + 0.26 * Math.sin(phase * 1.85)) * Math.exp(-23 * t);
    }
    pcm[i] = Math.tanh(sample) * Math.min(1, t / 0.0006, (pcm.length - 1 - i) / (sr * 0.016));
  }
  return buffer;
}

// Make a decorrelated stereo impulse with discrete early reflections and
// a soft diffuse tail. Unit impulse energy keeps wet gain predictable at
// different device sample rates, including 96 kHz.
function room(ctx) {
  const sr = ctx.sampleRate;
  const ir = ctx.createBuffer(2, Math.round(1.65 * sr), sr);
  let seed = 70117;
  for (let channel = 0; channel < 2; channel++) {
    const samples = ir.getChannelData(channel);
    let energy = 0;
    for (let n = Math.round(0.023 * sr); n < samples.length; n++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      samples[n] = (seed / 2147483648 - 1) * Math.exp((-3.55 * n) / sr);
      energy += samples[n] ** 2;
    }
    const scale = 0.87 / Math.sqrt(energy);
    for (let n = 0; n < samples.length; n++) samples[n] *= scale;
    samples[Math.round((0.014 + 0.003 * channel) * sr)] = 0.35;
    samples[Math.round((0.021 - 0.002 * channel) * sr)] = -0.19;
  }
  return ir;
}

function curve(drive, gain) {
  return Float32Array.from({ length: 2049 }, (_, i) => gain * Math.tanh(drive * (i / 1024 - 1)));
}

export class SoundRack {
  constructor(ctx, destination, bpm, cache) {
    this.ctx = ctx;
    this.beat = 60 / bpm;
    this.cache = cache;
    this.oscillators = [];
    this.targets = new WeakMap();
    this.output = this.gain(1);
    this.live = this.gain(1);
    this.input = this.gain(1);
    this.direct = this.gain(1);
    this.low = this.filter('lowpass', ctx.sampleRate * 0.499);
    this.high = this.filter('highpass', 12);
    this.bass = this.filter('lowshelf', 196);
    this.dry = this.gain(1);
    this.wet = this.gain(1);
    this.sum = this.gain(1);
    this.gate = this.gain(1);
    this.live.connect(this.input);
    this.input
      .connect(this.direct)
      .connect(this.low)
      .connect(this.high)
      .connect(this.bass)
      .connect(this.dry)
      .connect(this.sum);
    this.wet.connect(this.sum);
    this.sum.connect(this.gate).connect(this.output).connect(destination);
    this.wave(null); // Fill the neutral delay as soon as playback starts.
  }

  gain(amount) {
    const node = this.ctx.createGain();
    node.gain.value = amount;
    return node;
  }

  filter(type, frequency) {
    const node = this.ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = -3;
    return node;
  }

  // A 15 ms time constant reaches 95% of the new mix in about 45 ms.
  target(param, value, tau = 0.015) {
    const last = this.targets.get(param);
    if (last !== undefined && Math.abs(last - value) < 1e-5) return;
    this.targets.set(param, value);
    param.setTargetAtTime(value, this.ctx.currentTime, tau);
  }

  oscillator(rate) {
    const node = this.ctx.createOscillator();
    node.frequency.value = rate;
    this.oscillators.push(node);
    return node;
  }

  // One stereo insert upstream of the other effects. No mixing a delayed
  // copy back with the original, or changing transport speed or the dry FFT.
  wave(state) {
    if (!this.swell) {
      if (!this.ctx.createDelay) return false;
      const line = this.ctx.createDelay(0.01);
      const color = this.filter('highshelf', 2400);
      // Keep a few samples in reserve for an upward stroke from rest.
      // An integer sample offset avoids interpolating the unbent track.
      const sr = this.ctx.sampleRate, neutral = Math.round(sr * 0.0025) / sr;
      line.delayTime.value = neutral;
      this.direct.disconnect();
      this.direct.connect(line).connect(color).connect(this.low);
      this.swell = { line, color, neutral, history: [], end: 0 };
    }
    const amount = Number.isFinite(state?.amount) && Number.isFinite(state.bend) ? clamp(state.amount) : 0;
    const active = amount > 0.01;
    if (!active && !this.swell.active) return false;
    const now = this.ctx.currentTime;
    const { line, color, neutral, history, end } = this.swell;
    this.swell.active = active;
    const bend = active ? clamp(state.bend, -1, 1) : 0;
    const release = active ? now + 0.16 : now;
    const tone = color.gain;
    tone.cancelScheduledValues(now);
    if (active) tone.setTargetAtTime(1.45 * amount * bend, now, 0.023);
    tone.setTargetAtTime(0, release, 0.018);
    tone.setValueAtTime(0, release + 0.24);

    // A single lift gets a fast 35 ms attack. Keep the same smoothing until
    // rest, so recognizing a repeating wave mid-stroke never retimes it.
    // Both windows limit a full 5 ms reversal to under 5% read-speed change.
    if (now >= end) {
      this.swell.fast = !!state?.single;
      history.length = 0;
    }
    const fast = this.swell.fast, span = fast ? 0.15 : 0.21, delay = line.delayTime;
    const weightAt = (t) => {
      const x = clamp(t / span);
      if (!fast) return x - Math.sin(2 * Math.PI * x) / (2 * Math.PI);
      // Integral of a trapezoid with equal attack and release slopes.
      const u = span * Math.min(x, 1 - x), edge = 0.035;
      const w = (u < edge ? u * u / (2 * edge) : u - edge / 2) / (span - edge);
      return x > 0.5 ? 1 - w : w;
    };
    // Replace the fail-safe and coalesce duplicates if the audio clock stalls.
    while (history.at(-1)?.at >= now) history.pop();
    while (history.length > 1 && history[1].at <= now - span) history.shift();
    // Shortening the line pitches up, lengthening it pitches down.
    const value = -neutral * amount * bend;
    if (active && history.at(-1)?.value !== value) history.push({ at: now, value });
    history.push({ at: release, value: 0 });
    // Leave the in-flight ramp intact. Replan subsequent points, including
    // a smooth return to neutral if no more camera samples arrive.
    const hz = fast ? 200 : 100;
    const first = Math.ceil(now * hz) + 1;
    const last = Math.ceil((release + span) * hz);
    if (now >= end) delay.setValueAtTime(neutral, now);
    delay.cancelScheduledValues(first / hz);
    for (let tick = first; tick <= last; tick++) {
      let d = neutral, prev = 0;
      for (let i = history.length - 1; i >= 0 && prev < 1; i--) {
        const weight = weightAt(tick / hz - history[i].at);
        d += history[i].value * (weight - prev);
        prev = weight;
      }
      delay.linearRampToValueAtTime(tick === last ? neutral : Math.max(0, d), tick / hz);
    }
    this.swell.end = last / hz;
    return active;
  }

  // Capture the next half beat once on a fist, then greatly reduce the
  // input. Feedback stays below unity and passes through a band-limiter.
  echo(freeze, dub, twist) {
    const strength = freeze || dub ? 1 : twist;
    if (!strength && !this.delay) return;
    if (!this.delay) {
      const line = this.ctx.createDelay(1);
      line.delayTime.value = this.beat / 2;
      const send = this.gain(0),
        feedback = this.gain(0.35),
        wet = this.gain(0);
      const hi = this.filter('highpass', 130),
        lo = this.filter('lowpass', 5000);
      this.bass.connect(send).connect(line).connect(hi).connect(lo);
      lo.connect(feedback).connect(line);
      lo.connect(wet).connect(this.wet);
      this.delay = { line, send, feedback, wet, lo };
    }
    const { send, feedback, wet, lo } = this.delay;
    if (freeze !== this.frozen) {
      const now = this.ctx.currentTime;
      send.gain.cancelScheduledValues(now);
      this.targets.delete(send.gain);
      if (freeze) {
        send.gain.setTargetAtTime(0.85, now, 0.006);
        send.gain.setTargetAtTime(0.045, now + this.beat / 2, 0.01);
      }
      this.frozen = freeze;
    }
    if (!freeze) this.target(send.gain, Math.sqrt(strength), 0.014);
    this.target(feedback.gain, freeze ? 0.9 : dub ? 0.54 : 0.35);
    this.target(lo.frequency, freeze ? 6500 : dub ? 3500 : 4800);
    this.target(wet.gain, freeze ? 0.72 : dub ? 0.62 : 0.6 * Math.sqrt(twist));
  }

  flange(active) {
    if (!active && !this.flanger) return;
    if (!this.flanger) {
      const line = this.ctx.createDelay(0.025);
      line.delayTime.value = 0.0034;
      const lfo = this.oscillator(1 / (4 * this.beat));
      const depth = this.gain(0.0024),
        wet = this.gain(0);
      lfo.connect(depth).connect(line.delayTime);
      this.bass.connect(line).connect(wet).connect(this.wet);
      lfo.start();
      this.flanger = { depth, wet };
    }
    this.target(this.flanger.wet.gain, active ? 0.56 : 0);
  }

  reverb(amount) {
    if (amount < 0.003) amount = 0;
    if (!amount && !this.room) return;
    if (!this.room) {
      const reverb = this.ctx.createConvolver();
      reverb.normalize = false;
      reverb.buffer = this.cache.room ??= room(this.ctx);
      const wet = this.gain(0),
        send = this.gain(0);
      this.bass
        .connect(send)
        .connect(this.filter('highpass', 190))
        .connect(reverb)
        .connect(this.filter('lowpass', 8100))
        .connect(wet)
        .connect(this.wet);
      this.room = { send, wet };
    }
    this.target(this.room.send.gain, amount ? 1 : 0, 0.015);
    this.target(this.room.wet.gain, 0.94 * amount, 0.017);
  }

  distortion(active) {
    if (!active && !this.drive) return;
    if (!this.drive) {
      const drive = this.ctx.createWaveShaper();
      drive.curve = curve(11, 0.57);
      drive.oversample = '2x';
      this.drive = this.gain(0);
      this.bass
        .connect(this.filter('highpass', 105))
        .connect(drive)
        .connect(this.filter('lowpass', 7300))
        .connect(this.drive)
        .connect(this.wet);
    }
    this.target(this.drive.gain, active ? 0.67 : 0);
  }

  // Soft-edged chopper, two pulses per beat. Envelope never reverses sign.
  chop(active) {
    if (!active && !this.chopper) return;
    if (!this.chopper) {
      const lfo = this.oscillator(2 / this.beat);
      const shape = this.ctx.createWaveShaper();
      shape.curve = curve(5, 1);
      this.chopper = this.gain(0);
      lfo.connect(shape).connect(this.chopper).connect(this.gate.gain);
      lfo.start();
    }
    this.target(this.gate.gain, active ? 0.54 : 1);
    this.target(this.chopper.gain, active ? 0.46 : 0);
  }

  update({ open, turn }, { left, right, fusion }) {
    const twist = clamp((Math.abs(2 * turn - 1) - 0.035) / 0.965);
    const dark = turn < 0.5 ? twist : 0,
      thin = turn > 0.5 ? twist : 0;
    const ceiling = this.ctx.sampleRate * 0.499;
    const clarity = open * (1 - 0.8 * dark) * (1 - 0.75 * fusion);
    const restore = clarity > (this.clarity ?? 1);
    this.clarity = clarity;
    this.target(this.low.frequency, 170 * (ceiling / 170) ** clarity, restore ? 0.057 : 0.018);
    const cut = left.includes('thumb'),
      boost = right.includes('thumb');
    this.target(this.high.frequency, Math.max(cut ? 140 : 12, 12 * 60 ** (thin * clarity)));
    const shelfDB = (boost ? 7 : 0) - (cut ? 18 : 0);
    this.target(this.bass.gain, shelfDB, 0.018);
    const roomLevel = clamp((left.includes('ring') ? 0.74 : 0) + 0.75 * fusion);
    const freeze = left.includes('fist'),
      dub = left.includes('index');
    const flange = left.includes('middle'),
      dirt = left.includes('pinky');
    this.echo(freeze, dub, twist);
    this.flange(flange);
    this.reverb(roomLevel);
    this.distortion(dirt);
    this.chop(right.includes('ring'));

    // Preserve each send's own envelope and memory. Trim the shared return,
    // not the echo feedback or the held flanger oscillator, as notes join.
    const sends = (freeze || dub ? 1 : twist) + Number(flange) + Number(dirt) + roomLevel;
    this.target(this.wet.gain, 1 / Math.sqrt(Math.max(1, sends)));
    const trim = Math.min(freeze ? 0.56 : 1, dub ? 0.79 : 1, flange ? 0.62 : 1, dirt ? 0.51 : 1);
    this.target(this.dry.gain, trim * (1 - 0.42 * roomLevel));
    this.target(this.output.gain, 10 ** ((-Math.max(0, shelfDB) * 0.38) / 20), 0.03);
  }

  close() {
    this.wave(null);
    // Fade the whole rack, including echoes, before breaking feedback paths.
    // A new song gets a separate rack so no old tail can bleed through.
    const now = this.ctx.currentTime;
    const p = this.output.gain,
      current = p.value;
    p.cancelScheduledValues(now);
    p.setValueAtTime(current, now);
    p.linearRampToValueAtTime(0, now + 0.009);
    for (const lfo of this.oscillators) lfo.stop(now + 0.012);
    setTimeout(() => {
      this.delay?.feedback.disconnect();
      this.delay?.line.disconnect();
      this.output.disconnect();
    }, 55);
  }
}
