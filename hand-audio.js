// Each side reads the track through two moving delay heads. The audio clock
// runs the heads continuously between camera frames. Nothing seeks the song.
const span = 0.05;
const tables = new WeakMap();

function modulation(ctx, up) {
  if (!tables.has(ctx)) tables.set(ctx, new Map());
  const cache = tables.get(ctx);
  if (cache.has(up)) return cache.get(up);
  // One four-channel oscillator keeps the two delay times and two amplitude
  // windows sample-locked, even while the hand changes the playback ratio.
  const length = 4096;
  const buffer = ctx.createBuffer(4, length, ctx.sampleRate);
  for (let head = 0; head < 2; head++) {
    const ramp = buffer.getChannelData(2 * head);
    const window = buffer.getChannelData(2 * head + 1);
    for (let i = 0; i < length; i++) {
      const phase = (i / length + 0.5 * head) % 1;
      ramp[i] = span * (up ? 1 - phase : phase);
      // Equal-power crossfade for 12% of a cycle. The discontinuity at
      // each wrap is fully muted, leaving most of each grain unblended.
      const fade = Math.max(0, Math.min(1, (0.31 - Math.abs(phase - 0.5)) / 0.12));
      window[i] = Math.sin(0.5 * Math.PI * fade);
    }
  }
  cache.set(up, buffer);
  return buffer;
}

function gain(ctx, value) {
  const node = ctx.createGain();
  node.gain.value = value;
  return node;
}

function fade(param, value, now, start = now) {
  param.cancelScheduledValues(now);
  param.setTargetAtTime(value, start, 0.009);
  param.setValueAtTime(value, start + 0.12);
}

function shifter(ctx, input, index, destination, up, speed) {
  const output = gain(ctx, 0);
  output.connect(destination);
  const drive = ctx.createBufferSource();
  drive.buffer = modulation(ctx, up);
  drive.loop = true;
  const split = ctx.createChannelSplitter(4);
  drive.connect(split);
  const lines = [];
  for (let i = 0; i < 2; i++) {
    const delay = ctx.createDelay(span + 0.002);
    const envelope = gain(ctx, 0);
    delay.delayTime.value = 0;
    split.connect(delay.delayTime, i * 2);
    split.connect(envelope.gain, i * 2 + 1);
    input.connect(delay, index);
    delay.connect(envelope).connect(output);
    lines.push(delay);
  }
  const rate = drive.buffer.duration / span;
  drive.playbackRate.value = speed * rate;
  drive.start();
  return {
    output,
    tune(speed, now) {
      drive.playbackRate.setTargetAtTime(speed * rate, now, 0.018);
    },
    retire(now) {
      // Let this voice fade on the audio clock before detaching only its
      // own connections. A quick reversal can start while this one rings out.
      drive.onended = () => {
        for (const line of lines) input.disconnect(line);
        drive.disconnect();
        output.disconnect();
      };
      drive.stop(now + 0.13);
    },
  };
}

// input is the stereo splitter, output the independent mono fader. Allocate
// the pitch graph only on attack, and reuse it throughout a continuous move.
export function createHandAudio(ctx, input, index, output) {
  const dry = gain(ctx, 1);
  input.connect(dry, index);
  dry.connect(output);
  let tone, low, unpitched, voice;
  let previousPitch = 0,
    previousBass = 0;

  function update(value) {
    const pitch = Number.isFinite(value?.semitones) ? Math.max(-4, Math.min(5, value.semitones)) : 0;
    const bass = Number.isFinite(value?.bass) ? Math.max(0, Math.min(1, value.bass)) : 0;
    if (pitch === previousPitch && bass === previousBass) return;
    const now = ctx.currentTime;
    if (!tone) {
      tone = ctx.createBiquadFilter();
      tone.type = 'lowshelf';
      tone.frequency.value = 255;
      tone.gain.value = 0;
      low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.Q.value = -3;
      low.frequency.value = ctx.sampleRate * 0.48;
      tone.connect(low).connect(output);
      unpitched = gain(ctx, 0);
      input.connect(unpitched, index);
      unpitched.connect(tone);
    }
    if (bass !== previousBass) {
      tone.gain.setTargetAtTime(6 * bass, now, 0.022);
      const open = ctx.sampleRate * 0.48;
      low.frequency.setTargetAtTime(open * (1000 / open) ** bass, now, 0.018);
    }
    // d(t) = t - delay(t), so the desired slope of the read position
    // is the frequency ratio, not the number of semitones itself.
    const speed = Math.abs(2 ** (pitch / 12) - 1);
    const direction = Math.abs(pitch) < 0.08 ? 0 : Math.sign(pitch);
    const before = Math.abs(previousPitch) < 0.08 ? 0 : Math.sign(previousPitch);
    // The first head reads half a window behind the input. Leave the
    // previous signal in place until that history exists, including the
    // slowest allowed read rate (-4 semitones). No added latency on release.
    const start = direction ? now + 0.033 : now;
    if (direction !== before) {
      if (voice) {
        fade(voice.output.gain, 0, now, start);
        voice.retire(start);
        voice = null;
      }
      if (direction) {
        voice = shifter(ctx, input, index, tone, direction > 0, speed);
        fade(voice.output.gain, 1, now, start);
      }
    } else if (voice && pitch !== previousPitch) voice.tune(speed, now);
    if (direction !== before || (!direction && !!bass !== !!previousBass)) {
      fade(dry.gain, direction || bass ? 0 : 1, now, start);
      fade(unpitched.gain, !direction && bass ? 1 : 0, now, start);
    }
    previousPitch = pitch;
    previousBass = bass;
  }

  return { update };
}
