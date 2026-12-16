// Local, pose-independent gesture classification. Use palm trajectories in
// video-height units. A 25 Hz time base decouples speed and tempo from the
// detector's frame rate. Keep less than three seconds, never camera pixels.
const tick = 40;
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const lerp = (a, b, f) => a + (b - a) * f;
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (v) => Math.sqrt(dot(v, v));
const modes = ['glide', 'pulse', 'rush'];

function velocity(a, b) {
  const v = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  // Ignore small landmark jitter and saturate exceptionally fast movement.
  const distance = norm(v);
  const gain = distance > .007 ? Math.min(1000 / (2 * tick), 3.6 / distance) : 0;
  return { x: v.x * gain, y: v.y * gain, z: v.z * gain, speed: distance * gain };
}

// Signed velocity correlation distinguishes one full up/down cycle from
// two isolated peaks. Normalisation discounts the motion's spatial scale.
function correlation(v, lag) {
  let cross = 0, power = 0;
  for (let i = lag; i < v.length; i++) {
    const a = v[i], b = v[i - lag];
    cross += dot(a, b);
    power += dot(a, a) + dot(b, b);
  }
  return power ? 2 * cross / power : 0;
}

function features(v) {
  let x = 0, y = 0, z = 0, total = 0, peak = 0;
  for (const p of v) {
    x += p.x;
    y += p.y;
    z += p.z;
    total += p.speed;
    peak = Math.max(peak, p.speed);
  }
  // Mean and peak speed, straightness, and how quickly direction changes.
  return [total / v.length, .35 * peak, Math.hypot(x,y,z) / (total || 1),
    correlation(v, 1), correlation(v, 3), .78 * correlation(v, 6)];
}

// k-nearest neighbours is a lazy learner: its training data are feature
// vectors, not fitted weights. Generate labelled synthetic motions locally
// once, varying starting phase, speed, amplitude and path curvature. These
// are design examples, not training footage or measured accuracy on people.
function train() {
  const examples = [];
  function add(label, trace) {
    const p = Array.from({length: 20}, (_, i) => {
      const [x, y] = trace(i * tick / 1000);
      return { x, y, z: 0 };
    });
    examples.push({ label, vector: features(p.slice(2).map((b, i) => velocity(p[i], b))) });
  }
  for (const speed of [.15, .35, .65, 1, 1.4, 2.25, 3.3]) {
    add(speed < 2 ? 0 : 2, t => [t * speed, 0]);
    add(speed < 2 ? 0 : 2, t => [t * speed, .04 * Math.sin(7 * t)]);
  }
  for (let phase = 0; phase < Math.PI; phase += Math.PI / 4) {
    function cycle(label, freq, size, ellipse) {
      add(label, t => {
        const a = 2 * Math.PI * t * freq + phase;
        return [size * Math.sin(a), ellipse * size * Math.cos(a)];
      });
    }
    for (const freq of [.25, .55, .82]) for (const size of [.08, .21]) {
      cycle(0, freq, size, 1);
      cycle(0, freq, size, .15);
    }
    for (const freq of [1, 1.2, 1.5, 2, 2.4, 2.85]) for (const size of [.042, .089, .14]) {
      cycle(1, freq, size, 0);
      cycle(1, freq, size, .53);
    }
    for (const freq of [3.25, 3.8, 4.5, 5.25]) for (const size of [.045, .12]) {
      cycle(2, freq, size, 0);
      cycle(2, freq, size, .7);
    }
    for (const freq of [1.9, 2.45, 2.95]) {
      cycle(2, freq, .255, .45);
      add(2, t => [.16 * Math.sin(6.28 * freq * t + phase), .12 * Math.sin(23 * t - phase)]);
    }
  }
  return examples;
}

let corpus;
function classify(v) {
  const query = features(v);
  const neighbours = [];
  for (const example of corpus) {
    let d = 0;
    for (let i = 0; i < query.length; i++) d += (query[i] - example.vector[i]) ** 2;
    if (neighbours.length === 5 && d >= neighbours[4].d) continue;
    let i = neighbours.length;
    while (i > 0 && d < neighbours[i - 1].d) i--;
    neighbours.splice(i, 0, { d, label: example.label });
    if (neighbours.length > 5) neighbours.pop();
  }
  const vote = [0, 0, 0];
  for (const { d, label } of neighbours) vote[label] += 1 / (.016 + d);
  return modes[vote.indexOf(Math.max(...vote))];
}

// Find a repeating period over about 2.5 s. Demand a reversal at half a
// cycle and prefer the shortest strong peak to avoid octave errors. Report
// movement cadence, not song BPM. Suppress tempo for ambiguous motion.
function cadence(v) {
  if (v.length < 18) return { tempo: 0, confidence: 0 };
  const max = Math.min(27, Math.floor(v.length / 1.85));
  const corr = Array.from({length: max + 2}, (_, lag) => correlation(v, lag));
  let best = .46, period = 0;
  for (let lag = 6; lag <= max; lag++) {
    const peak = corr[lag], before = corr[lag - 1], after = corr[lag + 1];
    if (peak < before || peak < after || corr[Math.round(lag / 2)] > -.16) continue;
    const score = peak - .004 * lag;
    if (score <= best) continue;
    const delta = .5 * (after - before) / (2 * peak - before - after || 1);
    period = lag + clamp(delta, -.5, .5);
    best = score;
  }
  if (!period) return { tempo: 0, confidence: 0 };
  const confidence = clamp((best - .38) / .46) * clamp(v.length / (2.5 * period));
  return { tempo: Math.round(60000 / (tick * period)), confidence };
}

function measure(hand, aspect, now) {
  const x = hand.palmX ?? hand.x, y = hand.palmY ?? hand.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const depth = Number.isFinite(hand.depth) ? clamp(hand.depth) : .5;
  return { t: now, x: x * aspect, y, z: .28 * (depth - .5) };
}

function advance(track, point) {
  const { raw, samples, v } = track;
  raw.push(point);
  if (raw.length < 3) return null;
  // A single bad landmark cannot supply two frames of travel.
  const [a,b,c] = raw;
  raw.shift();
  const middle = { t: b.t };
  for (const key of ['x','y','z'])
    middle[key] = clamp(b[key], Math.min(a[key], c[key]), Math.max(a[key], c[key]));
  const prev = track.last;
  track.last = middle;
  if (!prev) {
    samples.push(middle);
    return null;
  }
  while (samples.at(-1).t + tick <= middle.t) {
    const t = samples.at(-1).t + tick, f = (t - prev.t) / (middle.t - prev.t);
    const p = { t, x: lerp(prev.x, middle.x, f), y: lerp(prev.y, middle.y, f), z: lerp(prev.z, middle.z, f) };
    if (samples.length > 1) v.push(velocity(samples.shift(), p));
    samples.push(p);
    if (v.length > 64) v.shift();
  }
  if (v.length < 3) return null;
  const dt = c.t - b.t;
  const speed = v.slice(-4).reduce((sum, p) => sum + p.speed, 0) / Math.min(v.length, 4);
  if (speed > (track.mode ? .104 : .16)) track.moving = point.t;
  if (point.t - track.moving > 125) {
    track.mode = null;
    track.energy = 0;
    v.splice(0, v.length - 3);
    return null;
  }
  const target = clamp((speed - .065) / 1.95) ** .62;
  track.energy = lerp(track.energy, target, 1 - Math.exp(-dt / (target > track.energy ? 75 : 168)));
  const mode = v.length >= 8 ? classify(v.slice(-18)) : speed > 1.9 ? 'rush' : 'glide';
  if (mode !== track.pending) {
    track.pending = mode;
    track.since = point.t;
  }
  if (!track.mode || point.t - track.since > 105) track.mode = mode;
  return { mood: track.mode, energy: clamp(track.energy, .03, 1),
    pitch: clamp((.88 - middle.y) / .76), ...cadence(v) };
}

// Call once per camera detection with the same mirrored palm records used by
// strokes.js and a monotonic timestamp in ms. No pose labels are inspected.
// Keep hands separate so two opposite gestures do not average to stillness.
export function makeConductor() {
  corpus ??= train();
  const tracks = new Map();
  let last, lead, pitch;
  function reset() {
    tracks.clear();
    last = lead = pitch = undefined;
    return null;
  }
  function conduct(hands, aspect, now) {
    if (!hands?.length || !Number.isFinite(now) || !(aspect > 0 && aspect < 10)) return reset();
    if (last !== undefined && (now <= last || now - last > 165)) reset();
    const dt = now - (last ?? now);
    last = now;
    let best = null, selected;
    const seen = new Set();
    for (const hand of hands.slice(0, 2)) {
      const id = hand.id ?? hand.side;
      const point = measure(hand, aspect, now);
      if (!point || seen.has(id)) continue;
      seen.add(id);
      if (!tracks.has(id)) tracks.set(id, { raw: [], samples: [], v: [], moving: -Infinity, energy: 0 });
      const state = advance(tracks.get(id), point);
      if (state && (!best || state.energy + (id === lead ? .12 : 0) > best.energy + (selected === lead ? .12 : 0))) {
        selected = id;
        best = state;
      }
    }
    for (const id of tracks.keys()) if (!seen.has(id)) tracks.delete(id);
    if (!best) {
      pitch = lead = undefined;
      return null;
    }
    lead = selected;
    pitch = lerp(pitch ?? best.pitch, best.pitch, 1 - Math.exp(-dt / 100));
    return { ...best, pitch };
  }
  conduct.reset = reset;
  return conduct;
}
