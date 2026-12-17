// One-shot, local matching. No images, absolute rest positions, or camera IDs
// survive capture. Coordinates are the mirrored points returned by PoseTracker.
const count = 13,
  width = 22,
  // A single missing frame at 10 Hz costs 200 ms. Leave a little room for
  // jitter, but expire the trace before PoseTracker restarts its smoothing.
  gap = 235,
  maxMs = 3000;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const finite = Number.isFinite;
const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];

function features(hand, aspect) {
  const p = hand?.points;
  if (!finite(aspect) || !(aspect > 0.2 && aspect < 6) || !Array.isArray(p) || p.length !== 21) return;
  for (const q of p) if (!finite(q?.x) || !finite(q.y) || q.x < 0 || q.x > 1 || q.y < 0 || q.y > 1) return;
  const x = (i) => p[i].x * aspect,
    y = (i) => p[i].y;
  const dist = (i, j) => Math.hypot(x(i) - x(j), y(i) - y(j));
  const size = Math.max(dist(0, 9), dist(5, 17));
  if (size < 0.035) return;
  const palm = [0, 5, 9, 13, 17];
  const cx = palm.reduce((n, i) => n + x(i), 0) / 5,
    cy = palm.reduce((n, i) => n + y(i), 0) / 5;
  const dx = x(9) - x(0),
    dy = y(0) - y(9);
  const mirror = Math.sign((x(17) - x(5)) * dy + (y(17) - y(5)) * dx) || 1;
  const [u, v, z, , , roll] = Array.isArray(hand.orientation)
    ? hand.orientation
    : [dx / size, dy / size, 0, 0, 0, 0];
  // Weighted features in roughly equal perceptual units. Finger shape is
  // reflection-invariant. A leftward stroke still has to travel screen left.
  const row = [cx, cy, 0.32 * Math.log(size), 0.18 * u * mirror, 0.18 * v, 0.2 * z, 0.18 * roll];
  for (let i = 4; i <= 20; i += 4) {
    const reach = i === 4 ? dist(4, 5) / size : (hand.reaches?.[i / 4 - 2] ?? dist(i, i - 3) / size);
    row.push(
      (0.12 * Math.hypot(x(i) - cx, y(i) - cy)) / size,
      (0.08 * dist(i, i === 4 ? 8 : i - 4)) / size,
      0.11 * reach
    );
  }
  if (row.every(finite) && row.slice(3).every((n) => Math.abs(n) <= 1)) return row;
}

function distance(a, b, start = 0) {
  let d = 0;
  for (let i = start; i < width; i++) d += (a[i] - b[i]) ** 2;
  return Math.sqrt(d);
}

function sample(frames, from, to) {
  let j = 1;
  return Array.from({ length: count }, (_, i) => {
    const t = from + ((to - from) * i) / (count - 1);
    while (j + 1 < frames.length && frames[j].t < t) j++;
    const a = frames[j - 1],
      b = frames[j];
    const w = clamp((t - a.t) / (b.t - a.t), 0, 1);
    return a.row.map((n, k) => n + (b.row[k] - n) * w);
  });
}

const extent = (rows) => Math.max(...rows.map((r) => distance(r, rows[0])));
const middle = (rows) => rows[0].map((_, i) => median(rows.map((r) => r[i])));

export function validGesture(t) {
  if (t?.v !== 1 || !['motion', 'pose'].includes(t.kind) || !Array.isArray(t.rows)) return false;
  if (!Number.isInteger(t.ms) || t.ms > maxMs || t.ms < (t.kind === 'pose' ? 200 : 120)) return false;
  if (t.rows.length !== (t.kind === 'motion' ? count : 1)) return false;
  for (const r of t.rows) {
    if (!Array.isArray(r) || r.length !== width) return false;
    for (let k = 0; k < width; k++) if (!finite(r[k]) || Math.abs(r[k]) > (k < 3 ? 6 : 1)) return false;
    if (!r.slice(7).some((n) => n > 0.02)) return false;
  }
  return t.rows[0].slice(0, 3).every((n) => n === 0) && (t.kind === 'pose' || extent(t.rows) >= 0.085);
}

export function captureGesture(frames, mode = 'auto') {
  if (!Array.isArray(frames) || !['auto', 'pose', 'motion'].includes(mode)) return null;
  // Use one continuous track only. Never stitch together two hands or a
  // camera gap to manufacture a swipe.
  let best = [],
    run = [];
  for (const frame of frames.slice(-480)) {
    const { hand, aspect, now } = frame ?? {};
    const row = features(hand, aspect);
    if (!row || !finite(now)) continue;
    const last = run.at(-1),
      id = hand.id ?? hand.side;
    if (last && (last.id !== id || now <= last.t || now - last.t > gap)) run = [];
    run.push({ t: now, row, id });
    if (run.length > best.length) best = run;
  }
  if (best.length < 6 || best.at(-1).t - best[0].t < 200) return null;
  const clean = best.map((f, i) => {
    const start = clamp(i - 1, 0, best.length - 3);
    return { t: f.t, row: middle(best.slice(start, start + 3).map((s) => s.row)) };
  });
  let a = 0,
    b = clean.length - 1;
  const values = clean.map((s) => s.row);
  const moving = mode === 'motion' || (mode === 'auto' && extent(values) >= 0.105);
  let rows;
  if (moving) {
    while (a + 1 < b && distance(values[a + 1], values[0]) < 0.025) a++;
    while (b - 1 > a && distance(values[b - 1], values.at(-1)) < 0.025) b--;
    if (b - a < 2) return null;
    // Keep a little context for a brief finger curl or opening gesture.
    while (clean[b].t - clean[a].t < 145 && (a > 0 || b + 1 < clean.length)) {
      if (a > 0) a--;
      if (b + 1 < clean.length) b++;
    }
    rows = sample(clean, clean[a].t, clean[b].t);
  } else {
    const pose = middle(values);
    if (values.filter((r) => distance(r, pose, 3) < 0.085).length < values.length * 0.72) return null;
    rows = [pose];
  }
  const ms = Math.round(clean[b].t - clean[a].t);
  const packed = rows.map((r) => r.map((n, k) => Math.round(1000 * (k < 3 ? n - rows[0][k] : n)) / 1000));
  const template = { v: 1, kind: moving ? 'motion' : 'pose', ms, rows: packed };
  return validGesture(template) ? template : null;
}

// Compare mean-centered trajectories to tolerate different starting points,
// distances from camera and modest differences in the initial wrist angle.
// Also require a compatible hand shape, travel and endpoint.
function mismatch(a, b) {
  let error = 0,
    power = 0,
    shape = 0,
    finish = 0;
  for (let k = 0; k < width; k++) {
    let x = 0,
      y = 0;
    for (let i = 0; i < count; i++) {
      x += a[i][k];
      y += b[i][k];
    }
    x /= count;
    y /= count;
    if (k >= 3) shape += (x - y) ** 2;
    for (let i = 0; i < count; i++) {
      const u = a[i][k] - x,
        v = b[i][k] - y;
      error += (u - v) ** 2;
      power += u * u + v * v;
    }
    finish += (a.at(-1)[k] - a[0][k] - b.at(-1)[k] + b[0][k]) ** 2;
  }
  const amplitude = extent(a);
  return Math.max(
    Math.sqrt(error / Math.max(1e-8, power)) / 0.44,
    Math.sqrt(shape) / 0.135,
    Math.sqrt(finish) / (0.035 + amplitude * 0.37)
  );
}

export function similarGesture(a, b) {
  if (!validGesture(a) || !validGesture(b) || a.kind !== b.kind) return false;
  return a.kind === 'pose'
    ? distance(a.rows[0], b.rows[0], 3) < 0.078
    : Math.min(mismatch(a.rows, b.rows), mismatch(b.rows, a.rows)) < 0.79;
}

// A semicircle and a straight swipe can have the same endpoints. Measure
// perpendicular travel relative to the actual path to separate the two.
function straightSwipe(rows) {
  const a = rows[0],
    b = rows.at(-1);
  const x = b[0] - a[0],
    y = b[1] - a[1];
  const lengthSq = x * x + y * y;
  return (
    lengthSq > 0.004 && rows.every((r) => Math.abs((r[0] - a[0]) * y - (r[1] - a[1]) * x) < 0.22 * lengthSq)
  );
}

function motionCost(template, history, now) {
  if (history.length < 5) return Infinity;
  const available = now - history[0].t;
  const minimum = 0.67 * extent(template.rows);
  const straight = straightSwipe(template.rows);
  let best = Infinity;
  // Short arcs can crest between two phone frames. Try intermediate
  // durations instead of widening the acceptance threshold.
  for (const scale of [0.58, 0.65, 0.72, 0.79, 0.86, 0.93, 1, 1.17, 1.38, 1.65]) {
    const duration = template.ms * scale;
    if (duration < 110 || duration > available + 30) continue;
    const rows = sample(history, now - duration, now);
    if (extent(rows) < minimum) continue;
    if (straight) {
      if (!straightSwipe(rows)) continue;
      // Interpolating a single landmark jump would manufacture a swipe.
      // A real stroke needs travel across at least two camera intervals.
      const a = rows[0],
        b = rows.at(-1);
      const maxStep = 0.85 * Math.hypot(a[0] - b[0], a[1] - b[1]);
      let discontinuity = false;
      for (let i = history.length - 1; i > 0 && history[i].t > now - duration; i--) {
        const u = history[i].row,
          v = history[i - 1].row;
        if (Math.hypot(u[0] - v[0], u[1] - v[1]) > maxStep) {
          discontinuity = true;
          break;
        }
      }
      if (discontinuity) continue;
    }
    best = Math.min(best, mismatch(template.rows, rows));
  }
  return best;
}

// A long swipe may cover the recorded distance several times in one stroke.
// The same binding must wait for a return or a pause. For loops, the return
// is part of the template, so each full traversal already acts as a release.
function released(lock, history, row, now) {
  const { rows } = lock.template;
  const length = distance(rows[0], rows.at(-1));
  if (length < extent(rows) * 0.35) return true;
  const travel = row.reduce((d, n, k) => d + (n - lock.row[k]) * (rows.at(-1)[k] - rows[0][k]), 0);
  if (travel < -0.18 * length * length) return true;
  const recent = history.filter((f) => now - f.t <= 220);
  return now - recent[0].t >= 160 && recent.every((f) => distance(f.row, row) < 0.025);
}

// When "up" or "down" overlaps "up then back", a half gesture alone
// cannot identify the intended sample. Only a conflicting one-way stroke
// waits for the palm to settle briefly at its destination.
function overlapsArc(template, other) {
  if (template === other || other.kind !== 'motion') return false;
  const first = template.rows[0],
    last = template.rows.at(-1),
    origin = other.rows[0];
  const length = distance(first, last);
  if (length < 0.8 * extent(template.rows) || distance(first, origin, 3) > 0.135) return false;
  const range = extent(other.rows);
  if (range < length * 0.55 || range > length * 1.9 || distance(origin, other.rows.at(-1)) > range * 0.38)
    return false;
  const middle = other.rows[count >> 1];
  const dot = middle.reduce((sum, n, k) => sum + (n - origin[k]) * (last[k] - first[k]), 0);
  return Math.abs(dot) > 0.84 * length * range;
}

function settledPath(template, trace, row, now) {
  let end = trace.length - 1;
  while (end >= 0 && now - trace[end].t < 175) end--;
  // Two intervals distinguish a stop from two samples either side of a turn.
  if (end < 0 || trace.length - end < 3) return [];
  const first = template.rows[0],
    last = template.rows.at(-1);
  const distanceSq = distance(first, last) ** 2;
  for (let i = end; i < trace.length - 1; i++) {
    const past = trace[i].row;
    if (distance(row, past) > 0.032) return [];
    const projection = row.reduce((sum, n, k) => sum + (n - past[k]) * (last[k] - first[k]), 0) / distanceSq;
    if (projection < -0.03 || projection > 0.055) return [];
  }
  return trace.slice(0, end + 1);
}

// Keep the moving palm out of the pose matcher. Changing just the fingers
// can be intentional and was already debounced by the landmark tracker.
function readyForPose(history, hand, row, now) {
  const last = history.at(-2);
  if (!last || hand.poseSettled === false || distance(last.row, row, 3) > 0.065) return false;
  const depth = history.at(-1).depth;
  for (let i = history.length - 2; i >= 0; i--) {
    const { t, row: from } = history[i];
    const dt = now - t;
    if (Math.hypot(row[0] - from[0], row[1] - from[1]) > 0.0025 + 0.000063 * dt) return false;
    const size = row[2] - from[2];
    if (
      Math.abs(size) > 0.0065 + 0.000033 * dt &&
      Math.sign(size) * (depth - history[i].depth) > 0.011 + 0.00005 * dt
    )
      return false;
    for (let k = 3; k <= 6; k++) if (Math.abs(row[k] - from[k]) > 0.019) return false;
    if (dt >= 190 && i <= history.length - 3) break;
  }
  return true;
}

function choose(allowed, history, now, row, steady, lock) {
  const ranked = allowed
    .map((b) => {
      const motion = b.template.kind === 'motion';
      let trace = b.id === lock?.id ? history.filter((f) => f.t >= lock.rearmed) : history;
      if (motion && trace.length >= 5 && allowed.some((a) => overlapsArc(b.template, a.template)))
        trace = settledPath(b.template, trace, row, now);
      const cost = motion
        ? motionCost(b.template, trace, trace.at(-1)?.t)
        : steady
          ? distance(b.template.rows[0], row, 3) / 0.094
          : Infinity;
      return { id: b.id, motion, cost };
    })
    .filter((r) => r.cost < 1)
    .sort((a, b) => Number(b.motion) - Number(a.motion) || a.cost - b.cost);
  const [winner, runner] = ranked;
  // Two near ties should yield silence rather than the first binding in a list.
  if (runner && runner.motion === winner.motion && runner.cost < winner.cost + 0.09) return;
  return winner;
}

// The returned reader consumes milliseconds and bindings {id,template,side?}.
// Level effects can follow the match; one-shots should fire only on trigger.
export function makeGestureMatcher() {
  const tracks = new Map();
  function read(hands, aspect, now, bindings) {
    const out = [],
      seen = new Set();
    const candidates = Array.isArray(bindings)
      ? bindings.filter((b) => b?.id != null && validGesture(b.template))
      : [];
    if (!finite(now) || !candidates.length || !Array.isArray(hands)) {
      tracks.clear();
      return out;
    }
    for (const hand of hands) {
      const row = features(hand, aspect),
        id = hand?.id ?? hand?.side;
      if (!row || id == null || seen.has(id)) continue;
      seen.add(id);
      let state = tracks.get(id);
      if (!state || now < state.t || now - state.t > gap || state.side !== hand.side) {
        state = { history: [], side: hand.side };
        tracks.set(id, state);
      }
      const history = state.history;
      if (history.at(-1)?.t !== now) {
        // Average both axes to reject single-knuckle jitter, leaving the saved
        // template scale and dynamic-gesture matching unchanged.
        const axes = hand.palmAxes;
        const depth = axes ? Math.log(axes[0] + axes[1]) : row[2] / 0.32;
        history.push({ t: now, row, depth });
      }
      state.t = now;
      while (history.length > 360 || now - history[0].t > maxMs * 1.7) history.shift();
      const allowed = candidates.filter((b) => !b.side || b.side === 'either' || b.side === hand.side);
      const current = allowed.find((b) => b.id === state.active);
      if (current?.template.kind === 'motion' && now - state.began < 280) {
        out.push({ hand, id: state.active, trigger: false, score: state.score });
        continue;
      }
      // A stray landmark must not turn a sustained pad into a second tap.
      // A deliberate motion with that very same pose can still take over.
      const samePose =
        current?.template.kind === 'pose' && distance(current.template.rows[0], row, 3) < 0.125;
      if (samePose) state.lastPose = now;
      const held = current?.template.kind === 'pose' && now - state.lastPose <= 120;
      if (!held) state.active = undefined;
      if (state.lock?.rearmed === Infinity && released(state.lock, history, row, now))
        state.lock.rearmed = now;
      // Keep a brief release grace for noise, but a different confirmed pose
      // can take over immediately without waiting for the previous one to end.
      const steady = !samePose && readyForPose(history, hand, row, now);
      const winner = choose(allowed, history, now, row, steady, state.lock);
      if (state.pending !== winner?.id) {
        state.pending = winner?.id;
        state.since = now;
      }
      if (!winner || (winner.motion && winner.cost > 0.82 && now === state.since)) {
        if (held) out.push({ hand, id: state.active, trigger: false, score: state.score });
        continue;
      }
      state.pending = undefined;
      state.active = winner.id;
      state.began = state.lastPose = now;
      state.score = 1 - 0.4 * winner.cost;
      if (winner.motion)
        state.lock = {
          id: winner.id,
          template: allowed.find((b) => b.id === winner.id).template,
          row,
          rearmed: Infinity,
        };
      history.length = 0;
      out.push({ hand, id: winner.id, trigger: true, score: state.score });
    }
    for (const [id, state] of tracks) if (!seen.has(id) && now - state.t > gap) tracks.delete(id);
    return out;
  }
  read.reset = () => tracks.clear();
  return read;
}
