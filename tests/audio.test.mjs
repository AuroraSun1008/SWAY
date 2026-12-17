import assert from 'node:assert/strict';
import test from 'node:test';
import { Deck } from '../audio.js';
import { depthDB } from '../sound.js';

// Check timing, buffers and automation with a controlled audio clock. These
// tests do not need a speaker, a camera or browser playback permissions.
class Param {
  value = 0;
  events = [];
  ramps = [];
  setTargetAtTime(value, time, tau) {
    assert.ok(Number.isFinite(value) && time >= 0 && tau > 0);
    this.events.push({ value, time, tau });
    this.value = value;
  }
  setValueAtTime(value) {
    this.value = value;
  }
  linearRampToValueAtTime(value, time) {
    this.ramps.push({ from: this.value, to: value, time });
    this.value = value;
  }
  cancelScheduledValues(time) {
    this.events = this.events.filter((e) => e.time < time);
  }
}

class Unit {
  constructor() {
    for (const key of [
      'gain',
      'Q',
      'frequency',
      'ratio',
      'attack',
      'release',
      'threshold',
      'knee',
      'delayTime',
      'playbackRate',
    ])
      this[key] = new Param();
  }
  connections = [];
  connect(dest, output = 0, input = 0) {
    assert.ok(dest instanceof Unit || dest instanceof Param);
    this.connections.push({ dest, output, input });
    return dest;
  }
  disconnect() {
    this.connections.length = 0;
  }
  start(time = 0, offset = 0) {
    assert.equal(this.startTime, undefined);
    assert.ok(time >= 0 && offset >= 0 && (!this.buffer || offset <= this.buffer.duration));
    this.startTime = time;
    this.offset = offset;
  }
  stop(time) {
    this.stopTime = time;
  }
  frequencyBinCount = 1024;
  getFloatTimeDomainData(arr) {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.sin(i / 64);
  }
  getFloatFrequencyData(arr) {
    arr.fill(-68);
  }
}

function buffer(channels, length, sampleRate) {
  const data = Array.from({ length: channels }, () => new Float32Array(length));
  return {
    numberOfChannels: channels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData(i) {
      return data[i];
    },
  };
}

globalThis.AudioContext = class {
  currentTime = 0;
  sampleRate = 24000;
  destination = new Unit();
  state = 'suspended';
  createBuffer = buffer;
  createBufferSource = () => new Unit();
  createGain = () => new Unit();
  createChannelSplitter = (n) => Object.assign(new Unit(), { outputs: n });
  createChannelMerger = (n) => Object.assign(new Unit(), { inputs: n });
  createOscillator = () => new Unit();
  createDelay = () => new Unit();
  createWaveShaper = () => new Unit();
  createConvolver = () => new Unit();
  createAnalyser = () => new Unit();
  createDynamicsCompressor = () => new Unit();
  createBiquadFilter = () => new Unit();
  async resume() {
    this.state = 'running';
  }
  async decodeAudioData(data) {
    return data;
  }
};

const sr = 24000;
function track(bpm = 120) {
  const clip = buffer(2, 18 * sr, sr);
  for (let channel = 0; channel < 2; channel++) {
    const samples = clip.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      const t = i / sr;
      samples[i] = 0.75 * Math.sin(2 * Math.PI * (67 + channel) * t) * Math.exp(-16 * (t % (60 / bpm)));
    }
  }
  return clip;
}
const original = track();
async function start() {
  const deck = new Deck();
  await deck.unlock();
  const meta = await deck.load(original);
  assert.equal(meta.bpm, 120);
  assert.equal(meta.waveform.length, 120);
  deck.play();
  deck._ctx.currentTime = 2;
  return deck;
}

test('the three rolls repeat exact beat fractions and never stop the underlying source', async () => {
  const d = await start(),
    live = d._voice;
  for (const [right, beats] of [
    ['fist', 0.5],
    ['index', 0.25],
    ['middle', 0.125],
  ]) {
    d.perform({ left: 'index', right });
    const node = d._slips.get(right).node;
    assert.ok(node.loop);
    assert.equal(node.buffer.length, sr * 0.5 * beats);
    assert.equal(d._rack.live.gain.value, 0);
    d._ctx.currentTime += 0.3;
    d.perform({ left: 'middle', right, depthL: 0.7 });
    assert.equal(d._slips.get(right).node, node, 'updating other controls should never restart a roll');
    assert.ok(d._rack.flanger.wet.gain.value > 0);
  }
  d.perform({});
  assert.equal(d._rack.live.gain.value, 1);
  assert.equal(d._slips.size, 0);
  assert.equal(d._voice, live);
  assert.equal(d.time(), d._ctx.currentTime);
  d.pause();
});

test('slip reverse plays real reversed stereo samples and returns to the live clock', async () => {
  const d = await start();
  d.perform({ right: 'pinky' });
  const node = d._slips.get('pinky').node;
  assert.equal(node.loop, false);
  for (const ch of [0, 1]) {
    const pcm = node.buffer.getChannelData(ch);
    const start = node.offset * sr;
    for (const i of [0, 1, 20, 75]) assert.equal(pcm[start + i], original.getChannelData(ch)[2 * sr - i - 1]);
  }
  d._ctx.currentTime += 0.6;
  d.perform({});
  node.onended();
  assert.equal(d.time(), 2.6);
  assert.equal(d._slips.size, 0);
  d.seek(0);
  d.perform({ right: 'pinky' });
  assert.equal(d._rack.live.gain.value, 1, 'no reverse history at start');
  d.pause();
});

test('scratch takes priority and a held roll resumes on release', async () => {
  const d = await start();
  d.perform({ right: 'index' });
  d.scratch(-2);
  assert.equal(d._slips.size, 0);
  d._ctx.currentTime += 0.4;
  assert.ok(Math.abs(d.time() - 1.2) < 0.0001);
  d.release();
  assert.ok(d._slips.has('index'));
  d._ctx.currentTime += 0.5;
  d.perform({});
  assert.ok(Math.abs(d.time() - 1.7) < 0.0001);
  d.pause();
});

test('left effects, right gate and body, fusion and user filters have reversible, bounded targets', async () => {
  const d = await start(),
    r = d._rack;
  d.perform({ left: 'thumb', right: 'ring' });
  assert.ok(r.bass.gain.value < -12);
  assert.ok(r.gate.gain.value > r.chopper.gain.value);
  assert.equal(r.oscillators.at(-1).frequency.value, 4);
  d.perform({ left: 'index', right: 'thumb' });
  assert.ok(r.bass.gain.value > 0);
  assert.equal(r.delay.line.delayTime.value, 0.25);
  const feedback = r.delay.feedback.gain.value;
  d.perform({ left: 'fist' });
  assert.ok(r.delay.feedback.gain.value > feedback && r.delay.feedback.gain.value < 1);
  assert.equal(r.delay.send.gain.events.at(-1).time, 2.25);
  d.perform({ left: 'middle' });
  assert.ok(r.flanger.wet.gain.value > 0);
  d.perform({ left: 'ring' });
  assert.ok(r.room.wet.gain.value > 0);
  d.perform({ left: 'pinky' });
  assert.ok(r.drive.gain.value > 0);
  d.perform({ depthL: 1, depthR: 0 });
  assert.equal(r.room.wet.gain.value, 0);
  assert.equal(r.bass.gain.value, 0);
  d.perform({ fusion: 1 });
  assert.ok(r.low.frequency.value < 700 && r.room.wet.gain.value > 0.5);
  d.perform({});
  for (const node of [r.flanger.wet, r.drive, r.room.wet, r.chopper, r.delay.wet, r.bass])
    assert.equal(node.gain.value, 0);
  assert.equal(r.gate.gain.value, 1);
  assert.equal(r.dry.gain.value, 1);
  d.setFX({ open: 0, volume: 0 });
  assert.equal(r.low.frequency.value, 170);
  assert.equal(d._master.gain.value, 0);
  d.setFX({ open: 1, turn: 1, volume: 1 });
  assert.ok(r.high.frequency.value > 600);
  assert.ok(d._master.gain.events.at(-1).tau > 0.06);
  d.pause();
});

test('seeking, replacing a track, pausing and natural end cannot revive stale overlay voices', async () => {
  const d = await start();
  let ended = 0;
  d.onended = () => ended++;
  d.perform({ left: 'ring', right: 'middle' });
  const old = d._slips.get('middle');
  d.seek(11);
  old.node.onended();
  assert.notEqual(d._slips.get('middle'), old);
  assert.equal(d.time(), 11);
  const p1 = d.load(original),
    p2 = d.load(track(100));
  await assert.rejects(p1, { name: 'AbortError' });
  assert.equal((await p2).bpm, 100);
  assert.equal(d.time(), 0);
  assert.equal(d.playing, false);
  assert.equal(d._slips.size, 0);
  d.play();
  await assert.rejects(d.load(buffer(1, sr, sr)), /silent/);
  assert.equal(d.playing, true);
  assert.equal(d._slips.get('middle').node.buffer.length, sr * 0.6 * 0.125);
  d._voice.node.onended();
  assert.equal(d._slips.size, 0);
  assert.equal(d.playing, false);
  assert.equal(ended, 1);
});

test('metering reports a finite signed 128-sample buffer and clears on pause', async () => {
  const d = await start();
  const trace = d.waveform();
  assert.equal(trace.length, 128);
  assert.ok(Math.min(...trace) < 0 && Math.max(...trace) > 0);
  assert.ok(trace.every((v) => Math.abs(v) <= 1));
  const { low, mid, high, bins, binHz } = d.levels();
  assert.ok([low, mid, high].every((v) => v >= 0 && v <= 1));
  assert.equal(bins.length, 1024);
  assert.equal(bins, d.levels().bins);
  assert.ok(bins.every((v) => v === -68));
  assert.equal(binHz, sr / 2048);
  assert.equal(d._meter.smoothingTimeConstant, 0.35);
  d.pause();
  assert.deepEqual(d.levels(), { low: 0, mid: 0, high: 0 });
  assert.ok(d.waveform().every((v) => v === 0));
});

test('stereo faders preserve mono upmix, channel indices and independent peak protection', async () => {
  assert.deepEqual([-2, 0, 0.25, 0.5, 0.75, 1, 8, NaN].map(depthDB), [-12, -12, -6, 0, 2.5, 5, 5, 0]);
  const d = new Deck();
  d.perform({ depthL: 0, depthR: 1 });
  await d.unlock();
  const upmix = d._limiter.connections[0].dest;
  assert.equal(upmix.channelCountMode, 'explicit');
  assert.equal(upmix.channelCount, 2);
  assert.equal(upmix.channelInterpretation, 'speakers');
  const split = upmix.connections[0].dest;
  const { left, right } = d._faders;
  const merge = left.connections[0].dest;
  assert.equal(split.outputs, 2);
  assert.equal(merge.inputs, 2);
  for (const [index, fader] of [left, right].entries()) {
    const dry = split.connections[index].dest;
    assert.equal(dry.gain.value, 1);
    assert.equal(dry.connections[0].dest, fader);
    assert.equal(split.connections[index].output, index);
    assert.equal(fader.connections[0].dest, merge);
    assert.equal(fader.connections[0].input, index);
  }
  assert.equal(left.gain.value, 10 ** (-12 / 20));
  assert.equal(right.gain.value, 10 ** (5 / 20));
  const pad = merge.connections[0].dest, guard = pad.connections[0].dest;
  assert.equal(guard.connections[0].dest, d._master);
  assert.equal(pad.gain.value, 0.5);
  assert.equal(guard.curve[2048 + 512], 0.5);
  assert.ok(guard.curve.every((v) => Math.abs(v) < 0.98));
});

test('one depth fader never moves the other fader or shared finger effects', async () => {
  const d = await start(), r = d._rack;
  const chord = { left: ['index', 'middle', 'ring'], right: ['thumb', 'index'] };
  d.perform(chord);
  const params = [r.bass.gain, r.room.wet.gain, r.flanger.depth.gain, r.delay.feedback.gain,
    r.delay.lo.frequency, r.output.gain, r.wet.gain, r.low.frequency, d._master.gain];
  const counts = params.map((p) => p.events.length);
  const { left, right } = d._faders;
  const unchanged = right.gain.events.length;
  d.perform({ ...chord, depthL: 1 });
  assert.equal(right.gain.events.length, unchanged);
  assert.equal(left.gain.events.at(-1).tau, 0.02);
  const held = left.gain.events.length;
  d.perform({ ...chord, depthL: 1, depthR: 0 });
  assert.equal(left.gain.events.length, held);
  assert.deepEqual(params.map((p) => p.events.length), counts);
  d.perform({});
  assert.equal(left.gain.value, 1);
  assert.equal(right.gain.value, 1);
  d.pause();
});

test('drums are synthesized, distinct, dynamic and hard-panned, with independent retriggering', async () => {
  assert.equal(new Deck().strike('left', 1), false);
  const d = await start();
  for (const args of [['bad', 1], ['left', 0], ['right', NaN]]) assert.equal(d.strike(...args), false);
  assert.equal(d.strike('left', 0.2), true);
  assert.equal(d.strike('right', 1), true);
  const kick = d._hits.get('left'), snare = d._hits.get('right');
  const crossings = [];
  for (const [side, hit] of d._hits) {
    assert.equal(hit.gain.connections[0].dest, d._faders[side]);
    assert.equal(hit.gain.connections.length, 1);
    assert.equal(hit.node.startTime, d._ctx.currentTime);
    assert.equal(hit.node.buffer.numberOfChannels, 1);
    const pcm = hit.node.buffer.getChannelData(0);
    assert.ok(pcm.every((v) => Math.abs(v) <= 1));
    assert.ok(pcm.some((v) => Math.abs(v) > 0.65));
    assert.ok(pcm[0] === 0 && pcm.at(-1) === 0);
    crossings.push(pcm.reduce((sum, v, i) => sum + Number(i && v * pcm[i - 1] < 0), 0));
  }
  assert.ok(crossings[1] > crossings[0] * 8);
  d._ctx.currentTime += 0.11;
  assert.equal(d.strike('left', 1), true);
  const replacement = d._hits.get('left');
  assert.ok(replacement.gain.gain.value > kick.gain.gain.ramps[0].from);
  assert.equal(replacement.node.buffer, kick.node.buffer);
  assert.ok(kick.node.stopTime > d._ctx.currentTime);
  assert.equal(snare.node.stopTime, undefined);
  kick.node.onended();
  assert.equal(d._hits.get('left'), replacement);
  replacement.node.onended();
  assert.equal(d._hits.has('left'), false);
  assert.equal(d._hits.get('right'), snare);
  d.pause();
});

test('master mute blocks hits and transport changes clear drum tails', async () => {
  const d = await start();
  d.setFX({ volume: 0 });
  assert.equal(d.strike('right', 1), false);
  assert.deepEqual(d.levels(), { low: 0, mid: 0, high: 0 });
  assert.ok(d.waveform().every((v) => v === 0));
  d.setFX({ volume: 1 });
  for (const stop of [() => d.seek(3), () => d.pause(), () => d.load(original), () => d._voice.node.onended()]) {
    d.play();
    d.strike('left', 1);
    d.strike('right', 1);
    const voices = [...d._hits.values()];
    assert.equal(voices.length, 2);
    await stop();
    assert.equal(d._hits.size, 0);
    for (const { node, gain } of voices) {
      assert.ok(node.stopTime - d._ctx.currentTime < 0.011);
      assert.equal(gain.gain.ramps.at(-1).to, 0);
    }
    if (!d.playing) assert.equal(d.strike('right', 1), false);
  }
});

test('all pose pairs may change while playing, before unlock, and while paused', async () => {
  const d = new Deck();
  d.perform({ left: 'fist', right: 'index' });
  assert.ok(d.waveform().every((v) => v === 0));
  await d.unlock();
  await d.load(original);
  d.play();
  assert.ok(d._rack.frozen && d._slips.has('index'));
  const names = ['none', 'thumb', 'index', 'middle', 'ring', 'pinky', 'fist'];
  for (const left of names)
    for (const right of names) {
      d._ctx.currentTime += 0.15;
      d.perform({ left, right, depthL: 1, depthR: 1, fusion: 1 });
      assert.equal(d._rack.frozen, left === 'fist');
      assert.deepEqual([...d._slips.keys()], ['fist', 'index', 'middle', 'pinky'].includes(right) ? [right] : []);
      assert.ok(d._rack.bass.gain.value <= 9);
      assert.ok(d._rack.output.gain.value <= 1);
    }
  d.pause();
  d.perform({});
  d.play();
  assert.equal(d._slips.size, 0);
  assert.equal(d._rack.delay, undefined);
  d.pause();
});

test('left thumb + index keeps the low cut and adds dub without resetting a held delay', async () => {
  const d = await start(), r = d._rack;
  d.perform({ left:'thumb' });
  const low = r.bass.gain.value;
  assert.ok(low < -12);
  d.perform({ left:['thumb','index'] });
  assert.equal(r.bass.gain.value,low);
  assert.equal(r.high.frequency.value,140);
  const echo = r.delay;
  assert.equal(echo.line.delayTime.value,.25);
  assert.ok(echo.send.gain.value > 0 && echo.wet.gain.value > 0);
  const sendCount = echo.send.gain.events.length;
  d._ctx.currentTime += .5;
  d.perform({ left:['middle','index','ring'], right:['thumb','ring','index'] });
  assert.equal(r.bass.gain.value,7);
  assert.equal(r.delay,echo);
  assert.equal(echo.send.gain.events.length,sendCount);
  assert.ok(r.flanger.wet.gain.value > 0 && r.room.wet.gain.value > 0);
  assert.ok(r.chopper.gain.value > 0 && d._slips.has('index'));
  assert.ok(r.wet.gain.value > 0 && r.wet.gain.value < .65);
  const lfo = r.flanger.depth;
  d.perform({ left:['pinky','middle','index'] });
  assert.ok(r.drive.gain.value > 0 && r.flanger.wet.gain.value > 0);
  assert.equal(r.flanger.depth,lfo);
  assert.equal(r.delay,echo);
  assert.equal(r.room.wet.gain.value,0);
  d.perform({left:['index']});
  assert.equal(r.wet.gain.value,1);
  assert.equal(r.delay,echo);
  assert.equal(r.drive.gain.value,0);
  assert.equal(r.dry.gain.value,.79);
  d.perform({left:[],right:[]});
  assert.equal(r.dry.gain.value,1);
  assert.equal(r.delay.wet.gain.value,0);
  d.pause();
});

test('three real slip layers mix at unity total and only removed fingers stop', async () => {
  const d = await start(), live = d._voice;
  d.perform({right:['index','middle','pinky']});
  const ix = d._slips.get('index'), mid = d._slips.get('middle'), rev = d._slips.get('pinky');
  assert.equal(d._slips.size,3);
  assert.equal(ix.node.buffer.duration,.125);
  assert.equal(mid.node.buffer.duration,.0625);
  assert.ok(ix.node.loop && mid.node.loop && !rev.node.loop);
  for (const voice of [ix,mid,rev]) {
    assert.equal(voice.node.startTime,2);
    assert.equal(voice.gain.gain.value,1/3);
    const t = voice.gain.gain.ramps.at(-1).time;
    assert.ok(t >= 2.03 && t <= 2.055);
  }
  d._ctx.currentTime = 2.3;
  d.perform({left:['ring','pinky'],right:['pinky','middle','index'],fusion:.3});
  assert.equal(ix.gain.gain.ramps.length,1, 'order and color changes must not retrigger audio');
  d.perform({right:['middle','index']});
  assert.equal(d._slips.get('index'),ix);
  assert.equal(d._slips.get('middle'),mid);
  assert.equal(ix.gain.gain.value,.5);
  assert.equal(mid.gain.gain.value,.5);
  assert.equal(rev.gain.gain.value,0);
  assert.equal(rev.node.stopTime,ix.gain.gain.ramps.at(-1).time);
  assert.equal(ix.node.stopTime,undefined);
  rev.node.onended();
  assert.equal(d._slips.size,2);
  d.perform({right:'index'});
  assert.equal(d._slips.get('index'),ix);
  assert.equal(ix.gain.gain.value,1);
  d._ctx.currentTime = 3.5;
  d.perform({});
  assert.equal(d._voice,live);
  assert.equal(d.time(),3.5);
  assert.equal(d._rack.live.gain.value,1);
  assert.equal(ix.node.stopTime,d._rack.live.gain.ramps.at(-1).time);
  d.pause();
});

test('changing notes inside the 44ms crossfade continues at the current level', async () => {
  const d = await start();
  d.perform({right:['middle']});
  const mid = d._slips.get('middle');
  d._ctx.currentTime += .011;
  d.perform({right:['middle','index']});
  const amp = mid.gain.gain.ramps.at(-1);
  assert.ok(Math.abs(amp.from-.25)<1e-6);
  assert.equal(amp.to,.5);
  assert.equal(d._slips.get('middle'),mid);
  assert.ok(Math.abs(d._rack.live.gain.ramps.at(-1).from-.75)<1e-6);
  d._ctx.currentTime += .022;
  d.perform({right:['index']});
  assert.ok(Math.abs(mid.gain.gain.ramps.at(-1).from-.375)<1e-6);
  assert.equal(mid.gain.gain.ramps.at(-1).to,0);
  d.pause();
});

test('slip reverse arriving at track start restores the other held voices, then scratch and seek re-arm them', async () => {
  const d = await start();
  d.perform({right:['pinky','index']});
  const ix = d._slips.get('index'), rev = d._slips.get('pinky');
  d._ctx.currentTime += 2;
  rev.node.onended();
  assert.equal(d._slips.get('index'),ix);
  assert.equal(ix.gain.gain.value,1);
  assert.equal(d._rack.live.gain.value,0);
  assert.equal(d._slips.get('pinky').node,undefined);
  d.scratch(-1);
  assert.equal(d._slips.size,0);
  d._ctx.currentTime += .5;
  d.release();
  assert.equal(d._slips.size,2);
  assert.equal(d.time(),3.5);
  const old = d._slips.get('pinky');
  d.seek(5);
  old.node.onended();
  assert.notEqual(d._slips.get('pinky'),old);
  assert.equal(d._slips.get('index').gain.gain.value,.5);
  assert.equal(d.time(),5);
  await d.load(original,150);
  d.play();
  assert.equal(d._slips.get('index').node.buffer.length,sr*.1);
  assert.equal(d._slips.get('index').gain.gain.value,1);
  d.pause();
});

test('duplicate, malformed and excessive notes are ignored and fists always play alone', async () => {
  const d = await start();
  const left = ['thumb','invalid','index','index','middle','pinky'];
  d.perform({left, right:['index','thumb','index','ring','middle']});
  left.length = 0;
  assert.deepEqual(d._performance.left,['thumb','index','middle']);
  assert.deepEqual(d._performance.right,['index','thumb','ring']);
  assert.equal(d._slips.size,1);
  d.perform({left:['index','fist','thumb'],right:['index','pinky','fist']});
  assert.deepEqual(d._performance.left,['fist']);
  assert.equal(d._rack.frozen,true);
  assert.deepEqual([...d._slips.keys()],['fist']);
  d.pause();
});

test('camera tone shapes both channels before the limiter with bounded smoothing and neutral release',async()=>{
  const d=await start();
  const filter=d._shade;
  assert.equal(filter.type,'highshelf');
  assert.equal(filter.frequency.value,2350);
  assert.equal(d._sum.connections[0].dest,filter);
  assert.equal(filter.connections[0].dest,d._sweep);
  assert.equal(d._sweep.connections[0].dest,d._limiter);
  assert.equal(filter.gain.value,0);
  d.shade(100);
  assert.equal(filter.gain.value,3);
  assert.ok(filter.gain.events.at(-1).tau>=.04);
  d.shade(-20);
  assert.equal(filter.gain.value,-6);
  d.setFX({volume:0});
  assert.equal(filter.gain.value,0);
  d.setFX({volume:.8});
  d.shade(1.4);
  assert.equal(filter.gain.value,1.4);
  d.pause();
  assert.equal(filter.gain.value,0);
  d.shade(-1);
  assert.equal(filter.gain.value,0);
});

test('free motion is bounded and releases on the audio clock, pad takeover, mute, scratch or pause', async()=>{
  const d = await start();
  const {gain, frequency} = d._sweep;
  const move = () => d.sweep({amount: 10, color: 2});
  move();
  assert.equal(gain.events.at(-2).value,4.4);
  assert.equal(frequency.value,3240);
  assert.equal(gain.events.at(-1).value,0);
  assert.equal(gain.events.at(-1).time,d._ctx.currentTime+.18);
  for (const stop of [()=>d.sweep(null),()=>d.setFX({volume:0}),()=>d.scratch(1),()=>d.pause()]){
    move();
    assert.ok(d._sweeping);
    stop();
    assert.ok(!d._sweeping);
    assert.equal(gain.events.at(-1).value,0);
    assert.equal(gain.events.at(-1).time,d._ctx.currentTime);
    d.setFX({volume:1});
    d.release();
  }
  move();
  assert.ok(!d._sweeping);
});
