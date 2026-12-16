import assert from 'node:assert/strict';
import test from 'node:test';
import { Deck } from '../audio.js';

// Record the audio graph rather than simulating the sound of the effects.
function graph() {
  const nodes = [];
  const param = () => ({
    value: 0,
    cancelScheduledValues() {},
    setTargetAtTime(v) {
      this.value = v;
    },
    setValueAtTime(v) {
      this.value = v;
    },
    linearRampToValueAtTime(v) {
      this.value = v;
    },
  });
  const node = () => {
    const n = {
      outputs: [],
      start() {},
      stop() {},
      connect(dest) {
        this.outputs.push(dest);
        return dest;
      },
      disconnect() {
        this.outputs.length = 0;
      },
      gain: param(),
      frequency: param(),
      Q: param(),
      playbackRate: param(),
    };
    nodes.push(n);
    return n;
  };
  return {
    currentTime: 0,
    sampleRate: 48000,
    destination: node(),
    inputs: (dest) => nodes.filter((n) => n.outputs.includes(dest)),
    createGain: node,
    createBufferSource: node,
    createBiquadFilter: node,
    createChannelSplitter: node,
    createChannelMerger: node,
    createWaveShaper: node,
    createDynamicsCompressor: () => ({
      ...node(),
      threshold: {},
      attack: {},
      release: {},
      ratio: {},
      knee: {},
    }),
    createAnalyser: () => ({ ...node(), frequencyBinCount: 1024 }),
    createBuffer(numberOfChannels, length, sampleRate) {
      const data = new Float32Array(length);
      return {
        numberOfChannels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: () => data,
      };
    },
  };
}

test('only the dry transport feeds musicLevels, including when a roll ducks the track or volume is zero', () => {
  const ctx = graph(),
    deck = new Deck();
  const quiet = { low: 0, mid: 0, high: 0 };
  assert.deepEqual(deck.musicLevels(), quiet);
  const original = globalThis.AudioContext;
  try {
    globalThis.AudioContext = function () {
      return ctx;
    };
    deck._init();
  } finally {
    if (original) globalThis.AudioContext = original;
    else delete globalThis.AudioContext;
  }
  deck._buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  deck.duration = 1;
  deck._tempo = 120;
  deck.play();
  const meter = deck._musicMeter;
  meter.getFloatFrequencyData = (bins) => {
    bins.fill(-Infinity);
    bins[3] = -22;
  };
  deck._meter.getFloatFrequencyData = (bins) => {
    bins.fill(-Infinity);
    bins[190] = -27;
  };
  const song = deck.musicLevels();
  assert.ok(song.low > 0 && song.high === 0);
  assert.equal(song.binHz, ctx.sampleRate / 2048);
  deck.perform({ left: ['thumb'], right: ['index'], depthL: 0, depthR: 1 });
  assert.equal(deck._rack.live.gain.value, 0);
  assert.ok(deck.strike('left', 1) && deck.strike('right', 1));
  assert.deepEqual(ctx.inputs(meter), [deck._voice.gain]);
  assert.deepEqual(meter.outputs, [], 'meter cannot double playback');
  const mix = deck.levels();
  assert.notEqual(mix.bins, song.bins);
  assert.ok(mix.high > 0 && mix.low === 0 && song.bins[3] === -22);
  for (const volume of [1, 0.15, 0]) {
    deck.setFX({ volume });
    assert.deepEqual(deck.musicLevels(), song);
  }
  assert.deepEqual(deck.levels(), quiet);
  deck.pause();
  assert.deepEqual(deck.musicLevels(), quiet);
  deck.play();
  assert.notEqual(deck._musicMeter, meter, 'old spectra cannot leak into a new transport');
  deck.scratch(0);
  assert.deepEqual(deck.musicLevels(), quiet);
  deck.pause();
});
