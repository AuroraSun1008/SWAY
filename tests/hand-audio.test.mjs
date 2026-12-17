import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandAudio } from '../hand-audio.js';

// Capture actual modulation buffers and graph wiring. Full browser checks
// exercise the same implementation with a real OfflineAudioContext.
function rig(sampleRate = 48000) {
  const log = { voices: [], filters: [], delays: [], splits: [] };
  const param = () => ({
    value: 0,
    cancelScheduledValues() {},
    setValueAtTime(v, at) {
      this.value = v;
      this.at = at;
    },
    setTargetAtTime(v, at, tau) {
      assert.ok(Number.isFinite(v) && at >= 0 && tau > 0);
      this.value = v;
    },
  });
  const node = () => ({
    links: [],
    connect(target, channel = 0) {
      this.links.push({ target, channel });
      return target;
    },
    disconnect(target) {
      this.links = this.links.filter((l) => target && l.target !== target);
    },
  });
  const ctx = {
    sampleRate,
    currentTime: 1,
    createBuffer(channels, length, sr) {
      const rows = Array.from({ length: channels }, () => new Float32Array(length));
      return { duration: length / sr, getChannelData: (i) => rows[i] };
    },
    createGain: () => ({ ...node(), gain: param() }),
    createChannelSplitter(channels) {
      const splitter = { ...node(), channels };
      log.splits.push(splitter);
      return splitter;
    },
    createBufferSource() {
      const source = {
        ...node(),
        playbackRate: param(),
        start() {
          this.started = true;
        },
        stop(t) {
          this.stopAt = t;
        },
      };
      log.voices.push(source);
      return source;
    },
    createDelay(max) {
      const delay = { ...node(), delayTime: param(), max };
      log.delays.push(delay);
      return delay;
    },
    createBiquadFilter() {
      const filter = { ...node(), gain: param(), frequency: param(), Q: param() };
      log.filters.push(filter);
      return filter;
    },
  };
  const input = node(),
    outputs = [node(), node()];
  const [left, right] = outputs.map((o, i) => createHandAudio(ctx, input, i, o));
  return { ctx, input, outputs, left, right, ...log };
}

test('neutral stereo uses one dry wire per side, without filters, delays or a running source', () => {
  const { left, right, input, outputs, voices, delays, filters } = rig();
  left.update(null);
  right.update({ semitones: NaN, bass: Infinity });
  assert.equal(input.links.length, 2);
  for (const [i, link] of input.links.entries()) {
    assert.equal(link.channel, i);
    assert.equal(link.target.gain.value, 1);
    assert.equal(link.target.links[0].target, outputs[i]);
  }
  assert.deepEqual([voices.length, delays.length, filters.length], [0, 0, 0]);
});

test('one continuous spread reuses the same stereo-isolated delay heads and caps the shift at five semitones', () => {
  const { left, input, voices, delays, splits, outputs, ctx } = rig();
  for (let i = 1; i <= 100; i++) {
    ctx.currentTime += 0.02;
    left.update({ semitones: i / 10 });
  }
  assert.equal(voices.length, 1);
  assert.equal(delays.length, 2);
  const source = voices[0];
  assert.ok(source.started && source.loop);
  assert.equal(input.links[0].target.gain.value, 0);
  assert.equal(input.links[1].target.gain.value, 1);
  assert.ok(input.links.slice(2).every((l) => l.channel === 0));
  assert.equal(source.links[0].target, splits[0]);
  assert.equal(splits[0].channels, 4);
  for (const [i, line] of delays.entries()) {
    const envelope = line.links[0].target;
    assert.equal(splits[0].links[2 * i].target, line.delayTime);
    assert.equal(splits[0].links[2 * i + 1].target, envelope.gain);
    assert.equal(envelope.gain.value, 0);
    assert.equal(line.delayTime.value, 0);
    assert.equal(envelope.links[0].target.links[0].target.links[0].target.links[0].target, outputs[0]);
  }
  assert.ok(Math.abs(1 + (0.05 * source.playbackRate.value) / source.buffer.duration - 2 ** (5 / 12)) < 1e-6);
});

test('the looped ramps retune both heads at the requested ratio; resets always occur inside a silent window', () => {
  for (const sr of [24000, 44100, 48000, 96000]) {
    const { left, right, voices, delays } = rig(sr);
    left.update({ semitones: 4.3 });
    right.update({ semitones: -6, bass: 1 });
    for (const [side, pitch] of [4.3, -4].entries()) {
      const { buffer, playbackRate } = voices[side];
      const channels = Array.from({ length: 4 }, (_, i) => buffer.getChannelData(i));
      const n = channels[0].length;
      const dt = buffer.duration / (playbackRate.value * n);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        assert.ok(Math.abs(channels[1][i] ** 2 + channels[3][i] ** 2 - 1) < 1e-6);
        for (const k of [0, 2]) {
          const delay = channels[k],
            gain = channels[k + 1];
          assert.ok(delay[i] >= 0 && delay[i] < delays[side * 2 + k / 2].max);
          const ratio = 1 - (delay[j] - delay[i]) / dt;
          if (Math.abs(ratio - 2 ** (pitch / 12)) > 0.0002) {
            assert.equal(gain[i], 0);
            assert.equal(gain[j], 0);
          }
          if (gain[i] > 0.99) assert.ok(Math.abs(ratio - 2 ** (pitch / 12)) < 0.0002);
        }
      }
    }
  }
});

test('a fist darkens one channel; fast reversals and release retire only the old voices', () => {
  const { left, right, ctx, filters, voices, input, delays } = rig();
  left.update({ semitones: -4, bass: 2 });
  assert.equal(filters[0].type, 'lowshelf');
  assert.equal(filters[0].gain.value, 6);
  assert.equal(filters[1].type, 'lowpass');
  assert.ok(Math.abs(filters[1].frequency.value - 1000) < 1);
  right.update({ semitones: 3 });
  ctx.currentTime += 0.05;
  left.update({ semitones: 4 });
  assert.equal(filters[0].gain.value, 0);
  assert.equal(voices.length, 3);
  assert.ok(voices[0].stopAt > ctx.currentTime + 0.1);
  assert.ok(!voices[1].stopAt && !voices[2].stopAt);
  ctx.currentTime += 0.14;
  voices[0].onended();
  assert.ok(!input.links.some((l) => delays.slice(0, 2).includes(l.target)));
  assert.ok(input.links.some((l) => l.target === delays[4]));
  left.update(null);
  assert.equal(input.links[0].target.gain.value, 1);
  assert.equal(input.links[1].target.gain.value, 0);
  assert.ok(voices[2].stopAt > input.links[0].target.gain.at);
  assert.ok(!voices[1].stopAt);
  right.update(null);
  assert.equal(input.links[1].target.gain.value, 1);
});
