// A continuous, non-triggering layer for the space between deliberate actions.
// Measure each track separately so swapping dominance never creates a swipe.
const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
function sample(h, t) {
  return {
    t,
    v: [
      h.palmX,
      h.palmY,
      0.16 * Math.log(h.size || 0.14),
      0.09 * (h.orientation?.[0] ?? (h.turn ?? 0.5) * 1.8),
      0.085 * (h.orientation?.[5] ?? 0),
    ],
  };
}
function moving(history) {
  const to = history.at(-1);
  if (history.length < 3) return null;
  const from = history[0],
    elapsed = to.t - from.t;
  if (elapsed < 56) return null;
  const middle = history[Math.floor(history.length / 2)];
  // Both halves must move in the same direction on an axis. An isolated
  // bad landmark, including its return on the next frame, earns no gain.
  const delta = to.v.map((v, k) => {
    const a = middle.v[k] - from.v[k],
      b = v - middle.v[k];
    if (a * b <= 0) return 0;
    return Math.sign(a) * Math.min(Math.abs(a + b), 3.4 * Math.min(Math.abs(a), Math.abs(b)));
  });
  const [dx, dy, dz, turn, roll] = delta;
  const distance = Math.hypot(...delta);
  const noise = 0.0095;
  if (distance <= noise) return null;
  const speed = ((distance - noise) * 1000) / elapsed;
  // Bring a slow deliberate drift into audible range without amplifying
  // sub-threshold landmark jitter. A fast stroke still tops out at 4.4 dB.
  const amount = clamp((speed / 0.45) ** 0.36);
  const direction = (dx - dy + dz + turn + roll) / distance;
  // Crossing to the right or lifting opens the sound. Speed determines depth.
  const color = clamp(0.5 + 0.4 * (to.v[0] - to.v[1]) + 0.29 * clamp(direction, -1, 1));
  return { amount, color };
}

export function makeSweep() {
  const tracks = new Map();
  let last = 0,
    level = 0,
    color = 0.5,
    previousAspect;
  function reset() {
    last = level = 0;
    color = 0.5;
    tracks.clear();
  }
  function read(hands, aspect, now, occupied = false) {
    if (!hands.length || occupied || !Number.isFinite(now) || !(aspect > 0)) {
      reset();
      return null;
    }
    if (previousAspect !== aspect || now <= last || now - last > 225) reset();
    previousAspect = aspect;
    const dt = now - last;
    last = now;
    const seen = new Set();
    let max = 0,
      weight = 0,
      sum = 0;
    for (const hand of hands) {
      const id = hand.id ?? hand.side;
      const point = sample(hand, now);
      if (seen.has(id) || !point.v.every(Number.isFinite)) continue;
      seen.add(id);
      let history = tracks.get(id) ?? [];
      const prev = history.at(-1);
      if (prev && (now - prev.t > 225 || Math.hypot(point.v[0] - prev.v[0], point.v[1] - prev.v[1]) > 0.32)) {
        history = [];
      }
      history.push(point);
      while (history.length > 3 && now - history[0].t > 196) history.shift();
      tracks.set(id, history);
      const m = moving(history);
      if (!m) continue;
      max = Math.max(max, m.amount);
      weight += m.amount;
      sum += m.color * m.amount;
    }
    for (const id of tracks.keys()) if (!seen.has(id)) tracks.delete(id);
    level += (max - level) * (1 - Math.exp(-dt / (max > level ? 22 : 48)));
    if (weight) color += (sum / weight - color) * (1 - Math.exp(-dt / 24));
    if (level < 0.035) {
      level = 0;
      return null;
    }
    return { amount: level, color };
  }
  read.reset = reset;
  return read;
}

// Discrete actions and pitch bends own the sound. A sustained finger pad
// can still be colored by moving the hand, without triggering another pad.
export function sweepOccupied({ wave, note, hits, snapshot: s }) {
  return !!(
    wave ||
    note ||
    hits.some(Boolean) ||
    s.speed ||
    s.fusion > 0.05 ||
    s.turn !== 0.5 ||
    s.open < 0.99 ||
    s.level < 0.99
  );
}
