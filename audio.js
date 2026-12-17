// A single local deck. All timing, including the signed scratch playhead,
// uses the audio clock rather than requestAnimationFrame.
import { controls, depthDB, drumSample, SoundRack, stereoFaders } from './sound.js';
import { Accents } from './accents.js';
import { Accompaniment, scoreTrack } from './accompany.js';

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const fade = 0.008;
const glide = 0.014;
const chordFade = 0.044;
const mixRamps = new WeakMap();
const neutral = { open: 1, turn: 0.5, volume: 0.8 };
const rolls = new Map([
  ['fist', 0.5],
  ['index', 0.25],
  ['middle', 0.125],
]);

function meter(ctx) {
  const node = ctx.createAnalyser();
  node.fftSize = 2048;
  node.smoothingTimeConstant = 0.35;
  return node;
}

// Keep the duration of the cycle exact. Feather the seam with the few
// milliseconds preceding its head, without shortening the beat fraction.
function rollBuffer(ctx, song, seconds, length) {
  const sr = song.sampleRate;
  const frames = Math.min(Math.round(sr * length), song.length);
  const width = Math.min(Math.round(sr * 0.004), Math.floor(frames / 8), song.length - frames);
  const start = clamp(Math.round(seconds * sr), width, song.length - frames);
  const loop = ctx.createBuffer(song.numberOfChannels, frames, sr);
  for (let channel = 0; channel < song.numberOfChannels; channel++) {
    const source = song.getChannelData(channel),
      out = loop.getChannelData(channel);
    out.set(source.subarray(start, start + frames));
    for (let i = 0; i < width; i++) {
      const blend = 0.5 - 0.5 * Math.cos((Math.PI * (i + 1)) / width);
      const tail = frames - width + i;
      out[tail] += (source[start - width + i] - out[tail]) * blend;
    }
  }
  return loop;
}

function fadeVoice(voice, now) {
  const level = voice.gain.gain,
    current = level.value;
  level.cancelScheduledValues(now);
  level.setValueAtTime(current, now);
  level.linearRampToValueAtTime(0, now + fade);
  voice.node.stop(now + fade);
}

// All slip gains move over the same interval. On rapid chord changes,
// continue from the exact in-flight level rather than the previous target.
function mixVoice(param, to, now) {
  const last = mixRamps.get(param);
  if (last ? last.to === to && now - last.start >= chordFade : param.value === to) return;
  const from = last
    ? last.from + (last.to - last.from) * clamp((now - last.start) / chordFade)
    : param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(from, now);
  param.linearRampToValueAtTime(to, now + chordFade);
  mixRamps.set(param, { start: now, from, to });
}

// Autocorrelation of positive spectral changes, sampled every 10 ms.
// No tempo is reported unless the signal actually repeats.
function tempo(onsets) {
  if (onsets.length < 350) return 0;
  const mean = onsets.reduce((a, b) => a + b, 0) / onsets.length;
  const flux = onsets.map((x) => Math.max(0, x - mean));
  const scores = new Float32Array(742);
  for (let lag = 29; lag < Math.min(scores.length, flux.length * 0.7); lag++) {
    let sum = 0,
      left = 0,
      right = 0;
    for (let i = lag; i < flux.length; i++) {
      const a = flux[i],
        b = flux[i - lag];
      sum += a * b;
      left += a * a;
      right += b * b;
    }
    scores[lag] = sum / Math.max(1e-10, Math.sqrt(left * right));
  }
  const at = (lag) => {
    const i = Math.floor(lag);
    return scores[i] + (scores[i + 1] - scores[i]) * (lag - i);
  };
  let best = 0.16,
    bpm = 0;
  for (let b = 65; b <= 185; b += 0.25) {
    const lag = 6000 / b;
    const bias = 0.93 + 0.07 * Math.exp(-(((b - 118) / 35) ** 2));
    // A true faster pulse often correlates almost as strongly at half-time.
    const subdivision = lag >= 64 ? at(lag / 2) : 0;
    // Syncopated rhythms sometimes repeat more clearly over a full bar
    // or two than they do on adjacent beats.
    const score =
      (0.4 * at(lag) + 0.18 * at(2 * lag) + 0.19 * at(4 * lag) + 0.23 * at(8 * lag) - 0.13 * subdivision) *
      bias;
    if (score > best) {
      best = score;
      bpm = Math.round(b);
    }
  }
  return bpm;
}

// Palette numbers are visual suggestions, not genre classifications.
export function analyze(buffer, knownBpm) {
  const sr = buffer.sampleRate,
    size = buffer.length;
  const l = buffer.getChannelData(0);
  const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
  const waveform = new Array(120).fill(0);
  for (let i = 0; i < waveform.length; i++) {
    const start = Math.floor((size * i) / 120),
      stop = Math.floor((size * (i + 1)) / 120);
    let peak = 0,
      energy = 0;
    for (let j = start; j < stop; j++) {
      peak = Math.max(peak, Math.abs(l[j]), Math.abs(r[j]));
      energy += l[j] * l[j] + r[j] * r[j];
    }
    // Also weigh sustained energy. A mastered song can otherwise show
    // identical full-amplitude peaks in all 120 bars.
    const rms = Math.sqrt(energy / Math.max(1, 2 * (stop - start)));
    waveform[i] = Math.sqrt(peak * rms) * rms;
  }
  const top = Math.max(...waveform);
  if (!(top > 1e-10)) throw new Error('This audio is silent.');
  for (let i = 0; i < waveform.length; i++) waveform[i] /= top;

  // Limit the heavier onset analysis to a representative 90-second span.
  const step = Math.max(1, Math.round(sr / 100));
  const length = Math.min(size, step * 9000),
    start = Math.floor((size - length) * 0.35);
  const flux = new Float32Array(Math.ceil(length / step));
  const mix1 = 1 - Math.exp((-2 * Math.PI * 170) / sr);
  const mix2 = 1 - Math.exp((-2 * Math.PI * 2400) / sr);
  let low = 0,
    body = 0,
    bass = 0,
    mid = 0,
    air = 0;
  let lastA = 0,
    lastB = 0,
    lastC = 0;
  for (let k = 0; k < flux.length; k++) {
    let a = 0,
      b = 0,
      c = 0;
    const end = start + Math.min(length, (k + 1) * step);
    for (let i = start + k * step; i < end; i++) {
      const x = 0.6 * l[i] + 0.4 * r[i];
      low += mix1 * (x - low);
      body += mix2 * (x - body);
      a += low * low;
      b += (body - low) ** 2;
      c += (x - body) ** 2;
    }
    bass += a;
    mid += b;
    air += c;
    a = Math.sqrt(a);
    b = Math.sqrt(b);
    c = Math.sqrt(c);
    flux[k] = Math.max(0, a - lastA) + Math.max(0, b - lastB) + 1.8 * Math.max(0, c - lastC);
    lastA = a;
    lastB = b;
    lastC = c;
  }
  const bpm = tempo(flux);
  const total = bass + mid + air || 1;
  bass /= total;
  air /= total;
  const floor = Math.sqrt(flux.reduce((s, x) => s + x * x, 0) / flux.length);
  let hits = 0;
  for (let i = 1; i < flux.length; i++) {
    if (flux[i] > 1.2 * floor) {
      hits++;
      i += 8;
    }
  }
  const density = (100 * hits) / flux.length;
  let palette;
  if (density < 1.2 && !bpm)
    palette = 2; // Ambient
  else if (bpm >= 122 && density >= 5 && air > 0.014)
    palette = 4; // Hyperpop
  else if (bpm >= 114 && bass > 0.53)
    palette = 3; // Techno
  else if (bpm && bpm < 106 && bass > 0.38 && density > 3)
    palette = 1; // R&B
  else if (bass > 0.55 && density < 3.4)
    palette = 5; // Soul
  else if (density > 5 && bass > 0.32)
    palette = 6; // Funk
  else if (air > 0.045)
    palette = 7; // Indie pop
  else palette = 0; // Dream pop
  const score = scoreTrack(buffer, knownBpm > 0 ? knownBpm : bpm, flux, start, step);
  // Features for a lightweight, local sound match. Use the same analysis
  // for imported files and the examples, independent of title or filename.
  const mean = waveform.reduce((sum, x) => sum + x, 0) / waveform.length;
  const contrast = Math.sqrt(waveform.reduce((sum,x) => sum+(x-mean)**2,0) / waveform.length);
  score.features = [60/score.beat, density, bass, Math.log10(.0001+air), score.pulse, contrast, score.tonal];
  return { duration: buffer.duration, waveform, palette, bpm, score };
}

export class Deck {
  constructor() {
    this.playing = false;
    this.duration = 0;
    this.onended = null;
    this._generation = 0;
    this._offset = 0;
    this._scratching = false;
    this._fx = { ...neutral };
    this._performance = controls();
    this._slips = new Map();
    this._hits = new Map();
    this._resources = {};
    this._samples = new Float32Array(128);
  }

  _init() {
    if (this._ctx) return;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) throw new Error('Web Audio is not available in this browser.');
    const ctx = (this._ctx = new Audio({ latencyHint: 'interactive' }));
    this._sum = ctx.createGain();
    this._limiter = ctx.createDynamicsCompressor();
    this._limiter.threshold.value = -9;
    this._limiter.knee.value = 8;
    this._limiter.ratio.value = 12;
    this._limiter.attack.value = 0.002;
    this._limiter.release.value = 0.14;
    this._master = ctx.createGain();
    this._master.gain.value = 0;
    this._meter = meter(ctx);
    this._bins = new Float32Array(this._meter.frequencyBinCount);
    this._musicBins = new Float32Array(this._meter.frequencyBinCount);
    this._pcm = new Float32Array(this._meter.fftSize);
    // A gentle shelf lets the same hand height colour the song consistently.
    // Leave the dry analyser and both independent stereo faders untouched.
    this._shade = ctx.createBiquadFilter();
    this._shade.type = 'highshelf';
    this._shade.frequency.value = 2350;
    this._shade.gain.value = 0;
    this._shadeTarget = 0;
    this._sweep = ctx.createBiquadFilter();
    this._sweep.type = 'peaking';
    this._sweep.frequency.value = 1000;
    this._sweep.Q.value = 0.95;
    this._sweep.gain.value = 0;
    this._sweeping = false;
    this._sum.connect(this._shade).connect(this._sweep).connect(this._limiter);
    this._faders = stereoFaders(ctx, this._limiter, this._master);
    this._drums = { left: drumSample(ctx, 'left'), right: drumSample(ctx, 'right') };
    this._master.connect(this._meter).connect(ctx.destination);
    this._setDepth();
    this.setFX();
  }

  async unlock() {
    this._init();
    if (this._ctx.state !== 'running') await this._ctx.resume();
  }

  async load(bytes, knownBpm) {
    const token = ++this._generation;
    this._init();
    const check = () => {
      if (token !== this._generation) throw new DOMException('Track changed', 'AbortError');
    };
    let buffer;
    try {
      buffer = await this._ctx.decodeAudioData(bytes);
    } finally {
      check();
    }
    const { score, ...meta } = analyze(buffer, knownBpm);
    this.pause();
    this._offset = 0;
    this._reverse = null;
    this._buffer = buffer;
    this.duration = meta.duration;
    this._tempo = knownBpm > 0 ? knownBpm : meta.bpm || 120;
    this._accents = new Accents(this._ctx, this._faders, score);
    this._accompaniment = new Accompaniment(this._ctx, this._faders, score, this._resources);
    return meta;
  }

  _closeRack() {
    this._accents?.stop();
    this.handTone(null);
    this.sweep(null);
    this.shade(0);
    this._accompaniment?.stop();
    for (const hit of this._hits.values()) fadeVoice(hit, this._ctx.currentTime);
    this._hits.clear();
    for (const voice of this._slips.values()) {
      if (voice.node) fadeVoice(voice, this._ctx.currentTime);
    }
    this._slips.clear();
    this._rack?.close();
    this._rack = null;
    this._musicMeter = null;
  }

  setFX(values = {}) {
    for (const key of Object.keys(neutral))
      if (Number.isFinite(values[key])) this._fx[key] = clamp(values[key]);
    if (!this._ctx) return;
    const volume = this._fx.volume * 0.87;
    if (volume !== this._volumeTarget) {
      if (!volume) {
        this._accents?.stop();
        this.handTone(null);
        this._accompaniment?.stop();
        this.wave(null);
        this.shade(0);
        this.sweep(null);
      }
      const gain = this._master.gain;
      // Smooth the rise when a hand leaves camera range. Preserve a quick mute.
      const rise = this._volumeTarget !== undefined && volume > gain.value;
      gain.setTargetAtTime(volume, this._ctx.currentTime, rise ? 0.095 : volume ? 0.019 : 0.005);
      this._volumeTarget = volume;
    }
    this._rack?.update(this._fx, this._performance);
  }

  // This is a complete snapshot, so losing a hand never latches its FX.
  // Calling perform({}) cancels all gestures but retains ordinary mixer FX.
  perform(value = {}) {
    const previous = this._performance;
    this._performance = controls(value);
    this._setDepth(previous);
    this._rack?.update(this._fx, this._performance);
    this._syncSlip();
  }

  _setDepth(previous) {
    if (!this._faders) return;
    const now = this._ctx.currentTime;
    const { depthL, depthR } = this._performance;
    if (depthL !== previous?.depthL)
      this._faders.left.gain.setTargetAtTime(10 ** (depthDB(depthL) / 20), now, 0.02);
    if (depthR !== previous?.depthR)
      this._faders.right.gain.setTargetAtTime(10 ** (depthDB(depthR) / 20), now, 0.02);
  }

  strike(side, strength = 1) {
    if (!this.playing || !this._fx.volume || !Number.isFinite(strength) || strength <= 0) return false;
    if (side !== 'left' && side !== 'right') return false;
    const hit = this._hits.get(side);
    const now = this._ctx.currentTime;
    if (hit) fadeVoice(hit, now);
    const node = this._ctx.createBufferSource();
    const gain = this._ctx.createGain();
    node.buffer = this._drums[side];
    gain.gain.value = (side === 'left' ? 0.73 : 0.86) * (0.18 + 0.82 * clamp(strength));
    node.connect(gain).connect(this._faders[side]);
    const voice = { node, gain };
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      if (this._hits.get(side) === voice) this._hits.delete(side);
    };
    this._hits.set(side, voice);
    node.start(now);
    return true;
  }

  // This never seeks or launches a sample. Schedule the return to dry on
  // the audio clock too, so a throttled camera or tab cannot hold a boost.
  sweep(motion) {
    if (!this._sweep) return;
    const active = this.playing && !this._scratching && this._fx.volume &&
      Number.isFinite(motion?.amount) && Number.isFinite(motion?.color) && motion.amount > 0;
    if (!active && !this._sweeping) return;
    const { gain, frequency } = this._sweep;
    const now = this._ctx.currentTime;
    gain.cancelScheduledValues(now);
    if (active) {
      frequency.setTargetAtTime(360 * 9 ** clamp(motion.color), now, 0.029);
      gain.setTargetAtTime(4.4 * clamp(motion.amount), now, 0.019);
      gain.setTargetAtTime(0, now + 0.18, 0.04);
    } else gain.setTargetAtTime(0, now, 0.022);
    this._sweeping = !!active;
  }

  accent(motion) {
    if (!this._accents) return;
    if (!motion || !this.playing || this._scratching || !this._fx.volume) return this._accents.stop();
    return this._accents.play(motion, this.time());
  }

  handTone(tones) {
    const active = this.playing && !this._scratching && this._fx.volume;
    for (const side of ['left', 'right']) {
      this._faders?.tones?.[side]?.update(active ? tones?.[side] ?? null : null);
    }
  }

  shade(db) {
    if (!this._shade) return;
    const target = this.playing && this._fx.volume && Number.isFinite(db) ? clamp(db, -6, 3) : 0;
    if (this._shadeTarget === target) return;
    this._shadeTarget = target;
    this._shade.gain.setTargetAtTime(target, this._ctx.currentTime, 0.043);
  }

  get glideLane() {
    return this._accompaniment?.mode === 'glide' ? this._accompaniment.note : -1;
  }

  conduct(input) {
    if (!this._accompaniment) return false;
    if (!input || !this.playing || this._scratching || !this._fx.volume) return this._accompaniment.stop();
    return this._accompaniment.conduct(input, this.time());
  }

  wave(state) {
    const active = this.playing && this._voice && !this._scratching && this._fx.volume;
    return this._rack?.wave(active ? state : null) ?? false;
  }

  _syncSlip() {
    if (!this._rack) return;
    const wanted = this.playing && !this._scratching ? this._performance.right : [];
    const outgoing = [];
    for (const [mode, voice] of this._slips) {
      if (wanted.includes(mode)) continue;
      this._slips.delete(mode);
      if (voice.node) outgoing.push(voice);
    }
    // Capture new layers at the same live position. Never re-capture a held
    // note, even if the tracker reports its fingers in a different order.
    const position = this.time();
    let added = false;
    for (const mode of wanted) {
      if (this._slips.has(mode) || (!rolls.has(mode) && mode !== 'pinky')) continue;
      this._playSlip(mode, position);
      added = true;
    }
    if (added || outgoing.length) this._balanceSlips(outgoing);
  }

  _balanceSlips(outgoing = []) {
    const active = [...this._slips.values()].filter((voice) => voice.node);
    const now = this._ctx.currentTime;
    for (const { node, gain } of outgoing) {
      mixVoice(gain.gain, 0, now);
      node.stop(now + chordFade);
    }
    // Two rolls can be perfectly correlated. Use a constant-sum mix so
    // stacking a second or third note cannot double the transient peak.
    mixVoice(this._rack.live.gain, active.length ? 0 : 1, now);
    for (const voice of active) {
      mixVoice(voice.gain.gain, 1 / active.length, now);
      if (!voice.started) {
        voice.node.start(now, voice.offset);
        voice.started = true;
      }
    }
  }

  // The main source is ducked, never stopped. Its audio clock keeps moving
  // throughout the roll/reverse so release rejoins the exact live position.
  _playSlip(mode, position) {
    const ctx = this._ctx,
      rack = this._rack;
    const reverse = mode === 'pinky';
    if (reverse && position <= 1 / this._buffer.sampleRate) {
      // No history. Re-arm on the next press without stealing level from
      // a still-playing roll or restarting reverse on every camera frame.
      this._slips.set(mode, { mode });
      return;
    }
    const part = reverse
      ? this._backward(position)
      : {
          buffer: rollBuffer(ctx, this._buffer, position, rack.beat * rolls.get(mode)),
          offset: 0,
        };
    const node = ctx.createBufferSource(),
      gain = ctx.createGain();
    node.buffer = part.buffer;
    node.loop = !reverse;
    gain.gain.value = 0;
    node.connect(gain).connect(rack.input);
    const slip = { mode, node, gain, offset: part.offset, started: false };
    this._slips.set(mode, slip);
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      if (this._slips.get(mode) !== slip) return;
      if (reverse) this._playSlip(mode, part.stop);
      else this._slips.delete(mode);
      this._balanceSlips();
    };
  }

  // Native AudioBufferSourceNode is forward-only. Cache a short reversed
  // window around the playhead instead of duplicating an entire long song.
  _backward(position) {
    const src = this._buffer,
      sr = src.sampleRate;
    const point = Math.round(position * sr);
    let rev = this._reverse;
    if (!rev || point > rev.end || point <= rev.begin || (rev.begin && point - rev.begin < sr)) {
      const end = Math.min(src.length, point + Math.round(2 * sr));
      const begin = Math.max(0, point - Math.round(10 * sr));
      const buf = this._ctx.createBuffer(src.numberOfChannels, end - begin, sr);
      for (let ch = 0; ch < src.numberOfChannels; ch++) {
        const data = buf.getChannelData(ch);
        data.set(src.getChannelData(ch).subarray(begin, end));
        data.reverse();
        // An imported song can start above zero. Feather the terminal edge
        // before this window runs out, including when held all the way back.
        const tail = Math.min(data.length, Math.round(sr * 0.004));
        for (let i = 0; i < tail; i++) data[data.length - 1 - i] *= i / tail;
      }
      rev = this._reverse = { buf, begin, end };
    }
    return { buffer: rev.buf, offset: Math.max(0, rev.end / sr - position), stop: rev.begin / sr };
  }

  time() {
    const v = this._voice;
    if (!v) return this._offset;
    const dt = Math.max(0, this._ctx.currentTime - v.start);
    const ramp = Math.min(dt, glide);
    const travel = dt * v.speed + (v.from - v.speed) * ramp * (1 - (0.5 * ramp) / glide);
    return clamp(v.position + travel, 0, this.duration);
  }

  _retire() {
    const v = this._voice;
    if (!v) return;
    this._offset = this.time();
    this._voice = null;
    fadeVoice(v, this._ctx.currentTime);
  }

  _move(speed) {
    const ctx = this._ctx,
      old = this._voice;
    const now = ctx.currentTime;
    if (old && speed && Math.sign(speed) === Math.sign(old.speed)) {
      old.position = this.time();
      old.from += (old.speed - old.from) * clamp((now - old.start) / glide);
      old.start = now;
      old.speed = speed;
      const rate = old.node.playbackRate;
      rate.cancelScheduledValues(now);
      rate.setValueAtTime(Math.abs(old.from), now);
      rate.linearRampToValueAtTime(Math.abs(speed), now + glide);
      this._syncSlip();
      return;
    }
    this._retire();
    const position = this._offset;
    if (!speed || (speed < 0 && position <= 0) || (speed > 0 && position >= this.duration)) return;
    if (!this._rack) {
      this._rack = new SoundRack(ctx, this._sum, this._tempo, this._resources);
      this._rack.update(this._fx, this._performance);
      this._musicMeter = meter(ctx);
    }
    const segment =
      speed < 0 ? this._backward(position) : { buffer: this._buffer, offset: position, stop: this.duration };
    const node = ctx.createBufferSource(),
      gain = ctx.createGain();
    node.buffer = segment.buffer;
    node.playbackRate.value = Math.abs(speed);
    node.connect(gain).connect(this._rack.live);
    // The unconnected analyser only listens. Tap before slip ducking, hand
    // effects and volume so none of them can retrigger the song visuals.
    gain.connect(this._musicMeter);
    const start = ctx.currentTime;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(1, start + fade);
    const voice = (this._voice = { node, gain, position, speed, from: speed, start });
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      if (voice !== this._voice) return;
      this._voice = null;
      this._offset = segment.stop;
      if (voice.speed < 0 && segment.stop > 0) this._move(voice.speed);
      else if (!this._scratching) this._finish();
    };
    node.start(start, segment.offset);
    this._syncSlip();
  }

  _finish() {
    this.playing = false;
    this._closeRack();
    this.onended?.();
  }

  play() {
    if (!this._buffer) return;
    if (this._ctx.state === 'suspended') this._ctx.resume().catch(() => {});
    if (this.playing && !this._scratching) return;
    this._scratching = false;
    this.playing = true;
    if (this.time() >= this.duration) {
      this._retire();
      this._offset = 0;
    }
    this._move(1);
  }

  pause() {
    this._retire();
    this._scratching = false;
    this.playing = false;
    this._closeRack();
  }

  seek(seconds) {
    if (!this._buffer || !Number.isFinite(seconds)) return;
    this._retire();
    this._closeRack();
    this._scratching = false;
    this._offset = clamp(seconds, 0, this.duration);
    if (!this.playing) return;
    if (this._offset >= this.duration) this._finish();
    else this._move(1);
  }

  scratch(velocity) {
    if (!this._buffer || !Number.isFinite(velocity)) return;
    this._accompaniment?.stop();
    this.wave(null);
    this.sweep(null);
    this.handTone(null);
    this._accents?.stop();
    this._scratching = true;
    this._syncSlip();
    this._move(Math.abs(velocity) < 0.035 ? 0 : clamp(velocity, -3, 3));
  }

  release() {
    if (!this._scratching) return;
    this._scratching = false;
    if (!this.playing) this.pause();
    else if (this.time() >= this.duration) {
      this._retire();
      this._finish();
    } else this._move(1);
  }

  waveform() {
    if (!this._meter || !this._voice || !this._fx.volume) return this._samples.fill(0);
    this._meter.getFloatTimeDomainData(this._pcm);
    // Average eight signed samples at a time to retain low-end motion.
    const base = this._pcm.length - this._samples.length * 8;
    for (let i = 0; i < this._samples.length; i++) {
      let sum = 0;
      for (let k = 0; k < 8; k++) sum += this._pcm[base + i * 8 + k];
      this._samples[i] = clamp(sum / 8, -1, 1);
    }
    return this._samples;
  }

  levels() {
    if (!this._meter || !this._fx.volume || (!this._voice && !this.playing))
      return { low: 0, mid: 0, high: 0 };
    return this._readLevels(this._meter, this._bins);
  }

  musicLevels() {
    if (!this.playing || !this._voice || !this._musicMeter) return { low: 0, mid: 0, high: 0 };
    return this._readLevels(this._musicMeter, this._musicBins);
  }

  _readLevels(analyser, bins) {
    analyser.getFloatFrequencyData(bins);
    const hz = this._ctx.sampleRate / analyser.fftSize;
    const band = (start, end, ref) => {
      const last = Math.min(bins.length, Math.ceil(end / hz));
      let energy = 0;
      for (let i = Math.ceil(start / hz); i < last; i++) energy += 10 ** (bins[i] / 10);
      return clamp((Math.sqrt(energy) / ref) ** 0.7);
    };
    return {
      low: band(24, 185, 0.18),
      mid: band(185, 2300, 0.115),
      high: band(2300, 12500, 0.047),
      bins,
      binHz: hz,
    };
  }
}
