// A shared, screen-space displacement along the stage's horizontal axis.
// The middle column stays fixed. A contour crossing the live trace can read
// its exact height here, while the back of the contour samples the wake.
export const columns = 129;

const smooth = (x) => {
  const v = Math.max(0, Math.min(1, x));
  return v * v * (3 - 2 * v);
};

export function makeResonance() {
  const height = new Float32Array(columns);
  const speed = new Float32Array(columns);
  const wake = new Float32Array(columns);
  const signal = new Float32Array(128);

  function advance(dt, tick, push, samples, low, mid) {
    // Keep the waveform's sign but round out narrow spikes before they can
    // turn a moving arc into a row of needles.
    for (let i = 0; i < 128; i++) {
      const a = samples[Math.max(0, i - 2)] + samples[Math.min(127, i + 2)];
      const b = samples[Math.max(0, i - 1)] + samples[Math.min(127, i + 1)];
      signal[i] = (a + 2 * b + 3 * samples[i]) / 9;
    }
    // Exact damped spring under a constant input per frame. A short lag in the
    // second channel lets the far side of a loop follow the first contact.
    const decay = Math.exp(-17 * dt);
    const cos = Math.cos(15 * dt) * decay;
    const sin = (Math.sin(15 * dt) * decay) / 15;
    const lag = 1 - Math.exp(-dt * 9);
    for (let i = 0; i < columns; i++) {
      const x = (2 * i) / (columns - 1) - 1;
      const d = Math.abs(x);
      const stretch = x < 0 ? push.x : push.y;
      const u = x / (1 + 1.68 * stretch);
      const index = (1 + u) * 63.5;
      const j = Math.min(126, Math.floor(index));
      const sample = signal[j] + (signal[j + 1] - signal[j]) * (index - j);
      const envelope = smooth(d / 0.145) * smooth((1 - d) / 0.4);
      const phase = 15.2 * Math.abs(u) - 4.6 * tick;
      const crest = Math.sin(phase) + 0.19 * Math.sin(2 * phase + 0.6);
      const amplitude = 0.128 + 0.105 * low + 0.048 * mid + 0.14 * stretch;
      const target = envelope * 0.52 * Math.tanh((crest * amplitude + sample * 0.64) / 0.52);
      const offset = height[i] - target;
      const velocity = speed[i];
      height[i] = target + offset * cos + (velocity + 17 * offset) * sin;
      speed[i] = velocity * cos - (514 * offset + 17 * velocity) * sin;
      wake[i] += (height[i] - wake[i]) * lag;
    }
  }
  return { advance, height, wake };
}
