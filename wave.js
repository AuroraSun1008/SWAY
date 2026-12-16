// Drive a bend directly from the first motion. For ongoing sweeps a
// local k-NN classifier can also estimate period and centre from synthetic
// training examples. Only landmarks enter this module.
const n = 13;
const windows = [335, 395, 465, 550, 650, 765, 900, 1060, 1250, 1470, 1730, 2040, 2400, 2820];
const unit = (x) => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
const pi = Math.PI;

function normalized(points) {
  const mean = points.reduce((a, b) => a + b, 0) / n;
  const norm = Math.sqrt(points.reduce((sum, x) => sum + (x - mean) ** 2, 0));
  return points.map((x) => (x - mean) / (norm || 1));
}

// Include counterexamples: one-way sweeps, single flicks, holds, step
// changes and jitter. Test both polarities by using absolute similarity.
const examples = [];
function teach(wave, curve) {
  const samples = Array.from({ length: n }, (_, i) => curve(i / (n - 1)));
  examples.push({ wave, samples: normalized(samples) });
}
for (let i = 0; i < 12; i++) {
  const phase = (i * pi) / 12;
  teach(true, (t) => Math.sin(2 * pi * t + phase));
  teach(true, (t) => Math.sin(2 * pi * t + phase + 0.21 * Math.sin(2 * pi * t)));
  teach(false, (t) => Math.cos(pi * t + phase));
  teach(false, (t) => Math.cos(4.7 * pi * t + phase));
  const centre = (i + 0.5) / 12;
  teach(false, (t) => Math.exp(-((t - centre) ** 2) / 0.016));
  teach(false, (t) => Math.tanh(30 * (t - centre)));
}
teach(false, (t) => t);

function likelihood(samples) {
  const v = normalized(samples);
  // Similarity is the cosine between two centred, resampled trajectories.
  const top = [];
  for (const example of examples) {
    let dot = 0;
    for (let i = 0; i < n; i++) dot += v[i] * example.samples[i];
    const score = Math.abs(dot);
    if (score < 0.8 || (top.length === 5 && top[4].score >= score)) continue;
    let j = top.length;
    while (j > 0 && top[j - 1].score < score) j--;
    top.splice(j, 0, { score, wave: example.wave });
    if (top.length > 5) top.pop();
  }
  if (!top[0]?.wave || top[0].score < 0.905) return 0;
  let votes = 0,
    weight = 0;
  for (const p of top) {
    const w = 1 / (1.015 - p.score);
    if (p.wave) votes += w;
    weight += w;
  }
  return votes / weight > 0.66 ? top[0].score : 0;
}

// Any of the wrist-to-knuckle or cross-palm components can supply a roll.
// The first channel is absolute vertical motion, positive upwards.
export function palmSample(hand, aspect, t) {
  const x = hand.palmX * aspect,
    y = hand.palmY;
  if (!Number.isFinite(x + y + t)) return null;
  const axis = hand.orientation;
  const values = axis?.length === 6 && axis.every(Number.isFinite) ? [-y, ...axis] : [-y];
  const reaches = hand.reaches;
  if (values.length === 7 && reaches?.length === 4 && reaches.every(Number.isFinite)) {
    values.push(reaches.reduce((sum, x) => sum + x, 0) / 4);
  }
  return { x, t, values, reaches, depth: hand.depth ?? 0.5, axes: hand.palmAxes };
}

// Detect the start of one stroke. Use only the recent approach: no need to
// see the top of the arc, its return, a second stroke, or any sideways travel.
function startStroke(history, hand) {
  const end = history.at(-1);
  const rows = history.filter((p, i) => p.t >= end.t - 150 || i >= history.length - 3);
  const start = rows[0],
    elapsed = end.t - start.t;
  if (rows.length < 3 || elapsed < 55 || hand.pose === 'pinch' || hand.pose === 'fist') return null;
  // Let a push towards the lens reach the drum detector.
  if (Math.abs(end.depth - start.depth) > 0.075) return null;
  // Depth is smoothed for volume. Raw length and width respond earlier:
  // if both grow or shrink together, give the drum stroke priority even
  // when a forward reach also has a small vertical component.
  if (
    end.axes &&
    rows.some((p) => {
      if (!p.axes) return false;
      const length = Math.log(end.axes[0] / p.axes[0]);
      const width = Math.log(end.axes[1] / p.axes[1]);
      return Math.abs(length - width) < 0.13 && Math.abs(length + width) > 0.205;
    })
  )
    return null;
  let best = null;
  for (let axis = 0; axis < end.values.length; axis++) {
    const centre = start.values[axis];
    const delta = end.values[axis] - centre;
    const distance = Math.abs(delta);
    const min = axis === 0 ? 0.018 : axis === 7 ? 0.19 : 0.122;
    const score = distance / min;
    if (score < Math.max(1, elapsed / 132) || (best && score <= best.score)) continue;
    // Small strokes need a little more evidence than large ones. Ignore
    // brief tremor, an isolated landmark jump and immediate backtracking.
    if (
      score < 4 &&
      (elapsed < 92 ||
        history.some(
          (p) =>
            p.t >= end.t - 235 && p.t < start.t && (p.values[axis] - centre) * Math.sign(delta) > 0.65 * min
        ))
    )
      continue;
    let path = 0,
      peak = 0;
    for (let i = 1; i < rows.length; i++) {
      const step = Math.abs(rows[i].values[axis] - rows[i - 1].values[axis]);
      path += step;
      peak = Math.max(peak, step);
    }
    if (path > distance * 1.17 || peak > distance * 0.79) continue;
    if (axis === 7) {
      // A ripple moves several fingertips in sequence. A single pad
      // changing shape, or closing all fingers at once, is not a roll.
      const shifts = end.reaches.map((r, i) => (r - start.reaches[i]) * Math.sign(delta));
      if (shifts.filter((d) => d > 0.11).length < 3 || Math.max(...shifts) - Math.min(...shifts) < 0.11)
        continue;
    }
    // The same rotation projects onto Z face-on, and onto X edge-on.
    const sign =
      axis === 4 ? -Math.sign(start.values[6]) || 1 : axis === 6 ? Math.sign(start.values[4]) || 1 : 1;
    const dx = end.x - start.x;
    best = {
      axis,
      centre,
      score,
      sign,
      peak: 0,
      direction: Math.abs(dx) > 0.018 ? Math.sign(dx) : hand.side === 'left' ? -1 : 1,
    };
  }
  if (best) {
    // A gradual takeoff can start just before the detection window.
    // Recover its resting point so returning there restores the dry track.
    const before = history.filter((p) => p.t >= end.t - 345 && p.t < start.t).map((p) => p.values[best.axis]);
    if (before.length) {
      const rest = before.reduce((sum, n) => sum + n, 0) / before.length;
      if (Math.abs(rest - best.centre) < (best.axis ? 0.1 : 0.016)) best.centre = rest;
    }
  }
  return best;
}

// Keep the bend across a rounded crest. Repeated tiny reversals around a
// resting palm should still release it, even when the landmarks never freeze.
function rested(history, { axis, centre }, t) {
  // At a low camera rate three samples can sit on the rounded crest. Keep
  // a fourth sample so a slow return stays part of the same gesture.
  const tail = history
    .filter((p, i) => history[i + 1]?.t >= t - 280 || i >= history.length - 4)
    .map((p) => p.values[axis]);
  if (axis && tail.every((v) => Math.abs(v - centre) < 0.065)) return true;
  const span = Math.max(...tail) - Math.min(...tail);
  const floor = axis ? 0.021 : 0.0045;
  if (span < floor) return true;
  if (span > floor * 4) return false;
  const path = tail.reduce((sum, v, i) => (i ? sum + Math.abs(v - tail[i - 1]) : 0), 0);
  return path > span * 2.45;
}

// Ongoing sweeps can refine the centre and visual rate once a full cycle
// is available. These estimates are optional for the live bend.
function resample(history, span) {
  const end = history.at(-1),
    start = end.t - span;
  if (start < history[0].t) return null;
  const paths = end.values.map(() => []);
  let i = 1;
  const lateral = [];
  for (let k = 0; k < n; k++) {
    const t = start + (span * k) / (n - 1);
    while (i < history.length - 1 && history[i].t < t) i++;
    const a = history[i - 1],
      b = history[i],
      f = (t - a.t) / (b.t - a.t);
    lateral.push(mix(a.x, b.x, f));
    for (let j = 0; j < paths.length; j++) paths[j].push(mix(a.values[j], b.values[j], f));
  }
  return { paths, side: end.x - lateral[0], width: Math.max(...lateral) - Math.min(...lateral) };
}

function detect(track, hand) {
  const { history, active } = track;
  let best = null;
  for (const span of windows) {
    const window = resample(history, span);
    if (!window) break;
    const { paths, side, width } = window;
    const ranges = paths.map((p) => Math.max(...p) - Math.min(...p));
    const wrist = Math.max(0, ...ranges.slice(1, 7));
    for (let axis = 0; axis < paths.length; axis++) {
      const path = paths[axis];
      // Keep a straight, rapid vertical bounce available for Flow percussion.
      if (!axis && wrist < 0.24 && width < (active?.axis === 0 ? 0.025 : 0.044)) continue;
      const threshold = axis ? 0.38 : 0.068;
      const range = ranges[axis];
      if (range < threshold * (active?.axis === axis ? 0.74 : 1)) continue;
      // Require a smooth return, not a lone peak or a tracker jump.
      const gap = Math.abs(path[0] - path[n - 1]) / range;
      if (gap > 0.36) continue;
      // For entry we need both a crest and a trough, with travel on both
      // sides. A single lift and return can otherwise look like a sine.
      if (!active) {
        const lower = Math.min(path[0], path[n - 1]),
          upper = Math.max(path[0], path[n - 1]);
        if (lower - Math.min(...path) < 0.105 * range || Math.max(...path) - upper < 0.105 * range) continue;
      }
      let jumps = 0,
        peakStep = 0;
      for (let i = 1; i < n; i++) {
        const d = Math.abs(path[i] - path[i - 1]) / range;
        if (d > 0.075) jumps++;
        peakStep = Math.max(peakStep, d);
      }
      if (peakStep > 0.46 || jumps < 6) continue;
      const prob = likelihood(path);
      if (!prob) continue;
      if (axis === 7) {
        // One or two changing pad fingers must not trigger a rolling bend.
        const moves = [0, 1, 2, 3].map((j) => {
          const reach = history.filter((p) => p.t >= history.at(-1).t - span).map((p) => p.reaches[j]);
          return Math.max(...reach) - Math.min(...reach);
        });
        if (moves.filter((d) => d > 0.34).length < 3) continue;
      }
      const score =
        prob -
        0.11 * gap +
        0.044 * unit(range / threshold - 1) +
        (active?.axis === axis ? 0.044 : 0) -
        (active?.axis === axis ? 0.07 * Math.abs(Math.log(span / active.span)) : 0);
      if (best && best.score >= score) continue;
      best = {
        score,
        axis,
        span,
        range,
        centre: Math.min(...path) + range * 0.5,
        amount: 0.23 + 0.77 * unit((range / threshold - 0.85) / 2.75),
        direction: Math.abs(side) > 0.026 ? Math.sign(side) : hand.side === 'left' ? -1 : 1,
      };
    }
  }
  return best;
}

export function readWave(track, hand, point, dt) {
  const { history } = track,
    { t, values } = point;
  history.push(point);
  while (history.length > 2 && history[1].t < t - 2850) history.shift();
  if (history.length < 3) return null;
  // Suppress isolated false landmark jumps in the matching history.
  const a = history.at(-3),
    b = history.at(-2);
  for (let j = 0; j < values.length; j++) {
    const low = Math.min(a.values[j], values[j]),
      high = Math.max(a.values[j], values[j]);
    const margin = j ? 0.13 : 0.023;
    b.values[j] = Math.max(low - margin, Math.min(high + margin, b.values[j]));
  }
  if (!track.stroke && !track.active) {
    track.stroke = startStroke(history, hand);
    if (track.stroke) {
      track.bend = track.amount = 0;
      track.checked = t;
    }
  }
  if (history.length >= 6 && (track.checked == null || t - track.checked >= 53)) {
    track.checked = t;
    const next = detect(track, hand);
    // A second projection of the same wrist roll can have opposite phase.
    // Stay on one axis for the phrase, until evidence for it fades.
    if (next && (!track.active || next.axis === track.active.axis || t - track.confirmed > 205)) {
      const same = next.axis === track.active?.axis;
      if (same) {
        for (const key of ['centre', 'range', 'amount', 'span'])
          next[key] = mix(track.active[key], next[key], 0.32);
        next.direction = track.active.direction;
      }
      track.active = next;
      track.confirmed = t;
    }
  }
  const stroke = track.stroke;
  if (stroke && rested(history, stroke, t)) track.stroke = null;
  if (track.active) {
    const { axis, range, span } = track.active;
    // A sustained hold must not retrigger a past cycle.
    const recent = history.filter((p) => p.t >= t - Math.max(195, span * 0.18)).map((p) => p.values[axis]);
    if (
      t - track.confirmed > Math.min(450, Math.max(240, 0.34 * span)) ||
      Math.max(...recent) - Math.min(...recent) < 0.036 * range
    )
      track.active = null;
  }
  const wave = track.active || track.stroke;
  if (!wave) return null;
  const { axis, centre } = wave;
  const direct = !track.active;
  const start = history.find((p) => p.t >= t - 240);
  const drift = point.x - start.x;
  if (Math.abs(drift) > 0.036) wave.direction = Math.sign(drift);
  // Lock polarity and scale from the first motion through its return.
  // Never normalize a tiny ripple into a full-strength sweep.
  const scale = axis === 0 ? 0.106 : 0.59;
  const displacement = (values[axis] - centre) / scale;
  const sign = axis === stroke?.axis ? stroke.sign : 1;
  const target = sign * Math.tanh(displacement);
  let amount = wave.amount;
  if (direct) {
    wave.peak = Math.max(wave.peak, Math.abs(displacement));
    amount = 0.42 + 0.58 * unit(wave.peak / 1.6);
  }
  track.bend = mix(track.bend ?? target, target, 1 - Math.exp(-dt / (direct ? 23 : 31)));
  track.amount = mix(track.amount || 0, amount, 1 - Math.exp(-dt / (direct ? 29 : 83)));
  return {
    bend: track.bend,
    amount: track.amount,
    rate: direct ? 1 : 1000 / wave.span,
    direction: wave.direction,
    kind: axis ? 'roll' : 'wave',
    single: direct,
  };
}
