// The stage reads the dry track FFT before live effects. Use wider bins at high frequencies
// so that a bass note and a hi-hat get comparable room on screen.
const edges = [30, 65, 100, 155, 230, 335, 490, 710, 1020, 1450, 2000, 2800, 3900, 5400, 7500, 10600, 15500];
const unit = (x) => Math.min(1, Math.max(0, x));
const ease = (x, target, dt, tau) => x + (target - x) * (1 - Math.exp(-dt / tau));
export const looks = ['Pulse', 'Flow', 'Fold', 'Scatter'];

export function musicMotion(travel = 0, spin = 0) {
  const bands = new Float32Array(16);
  const average = new Float32Array(16);
  const result = {
    scene: '',
    impact: 0,
    air: 0,
    tone: 0,
    mix: 0,
    level: 0,
    bands,
    current: 0,
    previous: 0,
    travel,
    spin,
    cut: 1,
    left: 0,
    right: 0,
  };
  let lowMean = 0,
    highMean = 0,
    loudMean = 0;
  let prevBass = 0,
    prevHigh = 0,
    prevFlux = 0;
  let lastHit = -1,
    lastScene = -10,
    lastBeat = -10,
    lastTime = -10,
    lastSpark = -1;
  let fresh = true,
    count = 0,
    quiet = 0;
  const seen = [-1, -1, -1, -1];

  return function step(ms, dt, levels, beat, drums, selected) {
    const { bins, binHz, low, mid, high } = levels;
    const t = ms / 1000;
    let flux = 0,
      top = 0,
      bass = 0,
      treble = 0,
      body = 0;
    let start = Math.max(1, Math.round(edges[0] / binHz));
    for (let i = 0; i < bands.length; i++) {
      let value = i < 3 ? low : i < 10 ? mid : high;
      if (bins && binHz > 0) {
        const end = Math.min(bins.length, Math.max(start + 1, Math.round(edges[i + 1] / binHz)));
        let peak = -120;
        for (let j = start; j < end; j++) peak = Math.max(peak, bins[j]);
        start = end;
        value = unit((peak + 78 + i * 0.47) / 59) ** 1.65;
      }
      const change = value - average[i];
      flux += Math.max(0, change - 0.035);
      average[i] = ease(average[i], value, dt, 0.21);
      const band = unit(0.72 * value + 1.45 * change);
      bands[i] = ease(bands[i], band, dt, band > bands[i] ? 0.016 : 0.11);
      top = Math.max(top, value);
      if (i < 3) bass = Math.max(bass, value);
      else if (i < 10) body += value / 7;
      else treble += value / 6;
    }
    bass = 0.5 * bass + 0.5 * low;
    const loud = 0.4 * bass + 0.32 * body + 0.28 * treble;
    const lift = loud - loudMean;
    const kick = unit((bass - lowMean - 0.033) * 4.8);
    const air = unit((treble - highMean - 0.024) * 5.2);
    lowMean = ease(lowMean, bass, dt, 0.26);
    highMean = ease(highMean, treble, dt, 0.18);
    loudMean = ease(loudMean, loud, dt, 1.3);
    const hit = Math.max(kick, air * 0.76, unit((flux - 0.27) * 0.65));
    const signal = top > 0.048;
    quiet = signal ? 0 : quiet + dt;
    // A sustained sub or synth can exceed its moving mean for multiple
    // refractory windows. Only allow a new attack on another rising edge.
    const rising = bass > prevBass + 0.012 || treble > prevHigh + 0.01 || flux > prevFlux + 0.07;
    const accent = signal && hit > 0.37 && t - lastHit > 0.168 && rising;
    prevBass = bass;
    prevHigh = treble;
    prevFlux = flux;
    if (accent) lastHit = t;
    if (air > 0.25 && t - lastSpark > 0.09) {
      result.air = Math.max(result.air, air);
      lastSpark = t;
    }
    const punch = (i, tau) => {
      const d = drums?.[i];
      return d ? d.strength * Math.exp(-Math.max(0, ms - d.at) / tau) : 0;
    };
    // These two envelopes light the DJ emitters. Do not retrigger the
    // music bed, advance its clock or change the phrase on a manual hit.
    result.left = punch(0, 202);
    result.right = punch(1, 157);
    result.impact = Math.max(accent ? hit : 0, result.impact * Math.exp(-dt * 8.4));
    result.air *= Math.exp(-dt * 13);
    result.tone = ease(result.tone, unit(body * 1.35 + mid * 0.34), dt, 0.07);
    result.level = ease(result.level, unit(1.64 * loud + 0.24 * top), dt, 0.065);
    result.mix = ease(result.mix, signal || (quiet < 0.25 && !fresh) ? 1 : 0, dt, signal ? 0.095 : 0.24);
    result.travel += dt * (0.28 + 1.18 * result.level + 3.4 * result.impact + result.air);
    result.spin += dt * (0.16 + 0.74 * body + result.air * 2.8 + result.impact * 1.3);
    // Fit changes to actual attacks and changes in texture, never advance a
    // slideshow on a silent gap or a sustained, unvarying tone.
    if (quiet > 0.85 || beat < lastBeat - 0.5 || Math.abs(beat - lastBeat) > 3 || t - lastTime > 1)
      fresh = true;
    lastBeat = beat;
    lastTime = t;
    const age = t - lastScene;
    const force = Number.isInteger(selected) && selected >= 0 && selected < looks.length;
    const change =
      (accent && (age > 3.05 || lift > 0.09 || flux > 1.4)) ||
      (age > 3.8 && (Math.abs(lift) > 0.087 || flux > 0.47));
    if (force || (signal && (fresh || (age > 1.82 && change)))) {
      const scores = [
        bass + 0.5 * kick,
        0.72 + body - treble - 0.44 * kick,
        0.46 + body + 0.24 * hit,
        0.27 + treble + air,
      ];
      let best = -1,
        next = 0;
      for (let i = 0; i < 4; i++) {
        if (!fresh && i === result.current) continue;
        const score = scores[i] + Math.min(4, count - seen[i]) * 0.37;
        if (score > best) {
          best = score;
          next = i;
        }
      }
      if (force) next = selected;
      if (next !== result.current || fresh) {
        result.previous = result.current;
        result.current = next;
        result.cut = result.previous === next || result.mix < 0.12 ? 1 : 0;
        lastScene = t;
        seen[next] = ++count;
      }
      fresh = false;
    }
    result.cut = unit(result.cut + dt / 0.48);
    result.scene = looks[result.current];
    return result;
  };
}
