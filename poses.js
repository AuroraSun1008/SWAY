// Input: MediaPipe normalized, unmirrored image landmarks. All returned x/y
// coordinates are mirrored. Geometry internally uses the video height as one unit.
const clamp = (n) => Math.max(0, Math.min(1, n));
const mix = (a, b, t) => a + (b - a) * t;
const damp = (a, b, dt, tau) => mix(a, b, 1 - Math.exp(-dt / tau));
const tip = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const palmKeys = [0, 5, 9, 13, 17];
const lostAfter = 380; // Retain identities briefly without emitting stale hand positions.

function center(points) {
  const c = { x: 0, y: 0, z: 0 };
  for (const i of palmKeys) {
    c.x += points[i].x / 5;
    c.y += points[i].y / 5;
    c.z += (points[i].z || 0) / 5;
  }
  return c;
}

// Cosine of the angle between adjacent bones; a straight joint scores 1.
function straight(a, b, c) {
  const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) + (b.z - a.z) * (c.z - b.z);
  return dot / Math.max(1e-9, distance(a, b) * distance(b, c));
}

function measure(hand, aspect) {
  if (hand?.length !== 21 || !hand.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return;
  const points = hand.map((p) => ({ x: clamp(1 - p.x), y: clamp(p.y) }));
  const p = hand.map(({ x, y, z }) => ({
    x: (1 - x) * aspect,
    y,
    z: Number.isFinite(z) ? z * aspect : 0,
  }));
  const [w, i, m, l] = [p[0], p[5], p[9], p[17]];
  const palmAxes = [Math.hypot(m.x - w.x, m.y - w.y), Math.hypot(i.x - l.x, i.y - l.y)];
  // Two independent palm directions survive an edge-on view. Use the
  // estimated relative Z of the knuckles, never the outline of the fingers.
  const axis = (a, b) => {
    const length = Math.max(0.015, distance(a, b));
    return [(b.x - a.x) / length, (a.y - b.y) / length, (b.z - a.z) / length];
  };
  const orientation = [...axis(w, m), ...axis(i, l)];
  const size = Math.max(...palmAxes);
  if (size < 0.025) return;
  const palm = center(p);
  // The image size drives apparent distance. Use the 3D local palm length for
  // finger curl, so turning the palm doesn't make folded fingers look extended.
  const scale = Math.max(distance(m, w), distance(i, l));
  // Project each fingertip onto the palm's own forward axis. Rolling a
  // relaxed hand from knuckles to fingertips works even edge-on this way.
  const reaches = [5, 9, 13, 17].map((index) => {
    const base = p[index],
      end = p[index + 3];
    return (
      ((end.x - base.x) * orientation[0] +
        (base.y - end.y) * orientation[1] +
        (end.z - base.z) * orientation[2]) /
      scale
    );
  });
  const gap = distance(p[4], p[8]) / scale;
  const theta = Math.atan2(m.x - w.x, w.y - m.y);
  const cross = ((i.x - w.x) * (l.y - w.y) - (i.y - w.y) * (l.x - w.x)) / (size * size);
  return {
    points,
    p,
    palm,
    palmAxes,
    orientation,
    reaches,
    size,
    scale,
    gap,
    facing: Math.abs(cross) > 0.2 ? Math.sign(cross) : 0,
    turn: clamp(0.5 + (Math.sign(theta) * Math.max(0, Math.abs(theta) - 0.11)) / 2.2),
    open: clamp((gap - 0.245) / 0.88),
  };
}

function classify({ p, palm, scale, gap }, last) {
  const reach = (n) => distance(p[n], palm) / scale;
  let fistCurl = 1;
  const extended = [],
    curled = [];
  for (const finger of ['index', 'middle', 'ring', 'pinky']) {
    const t = tip[finger];
    const [mcp, pip, dip, end] = p.slice(t - 3, t + 1);
    const bend = Math.min(straight(mcp, pip, dip), straight(pip, dip, end));
    const length = distance(mcp, pip) + distance(pip, dip) + distance(dip, end);
    const span = distance(mcp, end) / Math.max(1e-6, length);
    const out = reach(t) - reach(t - 2);
    // The least folded finger limits the bass. A single extended finger
    // keeps its pad, even with the other fingertips resting in the palm.
    const curl = clamp(Math.max((0.87 - span) / 0.31, (0.80 - reach(t)) / 0.39));
    fistCurl = Math.min(fistCurl, curl);
    // Once a note is sounding, allow a little knuckle flex while the next
    // digit straightens. Use the last committed shape, never a pending one.
    const held = last?.fingers.includes(finger);
    if (
      bend > (held ? 0.2 : 0.37) &&
      span > (held ? 0.76 : 0.82) &&
      out > (held ? 0.075 : 0.12) &&
      reach(t) > (held ? 0.59 : 0.65)
    )
      extended.push(finger);
    else if (reach(t) < 0.65 || (out < 0.09 && (span < 0.78 || bend < 0.2))) curled.push(finger);
  }

  // Pinching and tucking the thumb down on a folded index can have identical
  // tip distances. Look for contact away from the palm, including a relaxed
  // pinch with the three remaining fingers curled.
  const others = extended.filter((f) => f !== 'index').length;
  const opposed =
    distance(p[4], p[0]) > scale * 1.04 &&
    distance(p[8], p[0]) > scale * 1.15 &&
    reach(4) > 0.35 &&
    reach(8) > 0.45;
  const meeting = opposed || (others >= 2 && reach(8) > 0.43 && reach(4) > 0.34);
  if (meeting && gap < (last?.pose === 'pinch' ? 0.4 : 0.295))
    return { pose: 'pinch', fingers: [], analog: true, pinchReady: true };

  // A folded thumb can still be nearly straight at its final joint.
  // Check the hinge, outward reach and clearance from the index knuckle.
  const heldThumb = last?.fingers.includes('thumb');
  const thumbOut =
    straight(p[1], p[2], p[3]) > 0.22 &&
    straight(p[2], p[3], p[4]) > (heldThumb ? 0.37 : 0.49) &&
    reach(4) > (heldThumb ? 0.66 : 0.73) &&
    reach(4) - reach(3) > (heldThumb ? 0.065 : 0.1) &&
    distance(p[4], p[5]) / scale > (heldThumb ? 0.39 : 0.46) &&
    gap > (heldThumb ? 0.34 : 0.41);
  if (thumbOut) extended.unshift('thumb');
  // Unfolding the index after a pinch can briefly resemble a three-finger
  // chord. Keep the continuous control until the thumb and index separate.
  const sweeping =
    meeting && others >= 2 && gap < 0.58 && (last?.pose === 'pinch' || last?.pose === 'palm');
  const pinchReady = meeting || (reach(4) > 0.4 && reach(8) > 0.49);
  if (extended.length >= 4 || sweeping) return { pose: 'palm', fingers: [], analog: meeting, pinchReady };
  if (extended.length)
    return { pose: extended.length === 1 ? extended[0] : 'chord', fingers: extended, pinchReady };
  const fist = curled.length === 4;
  return {
    pose: fist ? 'fist' : 'neutral',
    fingers: [],
    pinchReady: !fist && pinchReady,
    fistCurl: fist ? Math.max(0.42, fistCurl) : pinchReady ? 0 : fistCurl,
  };
}

// Debounce the whole combination atomically. The previous notes continue to
// sound while fingers are moving, including a transition between two chords.
function settle(track, candidate, last, now) {
  const key = candidate.fingers.length ? candidate.fingers.join('+') : candidate.pose;
  if (!last || key !== track.candidate) {
    track.candidate = key;
    track.since = now;
  }
  const adding =
    candidate.fingers.length > 1 && candidate.fingers.some((f) => !last?.fingers.includes(f));
  const delay = candidate.pose === 'neutral' ? 110 : adding ? 72 : 42;
  if (now - track.since < delay) return last || { pose: 'neutral', fingers: [] };
  if (last?.pose === candidate.pose && last.fingers.join('+') === candidate.fingers.join('+'))
    return last;
  return candidate;
}

// Use a short, bounded velocity prediction plus palm orientation to keep roles
// independent of detector output order and of the fingertips crossing.
function matchCost(hand, track, now) {
  const dt = Math.min(95, now - track.time);
  const step = Math.min(dt, 0.23 / Math.max(1e-6, Math.hypot(track.vx, track.vy)));
  const dx = hand.palm.x - track.palm.x - step * track.vx;
  const dy = hand.palm.y - track.palm.y - step * track.vy;
  const drift = Math.hypot(dx, dy);
  if (drift > Math.max(0.32, 2 * hand.size) + 0.002 * dt) return Infinity;
  const flipped = hand.facing * track.facing < 0;
  return drift + (flipped ? 0.22 : 0) + Math.abs(Math.log(hand.size / track.size)) * 0.07;
}

function match(hands, tracks, now) {
  // At most two hands, so evaluate both assignments instead of greedily
  // attributing the nearer track to the first hand reported.
  const costs = hands.map((h) => tracks.map((t) => matchCost(h, t, now)));
  if (hands.length === 2 && tracks.length === 2) {
    const direct = costs[0][0] + costs[1][1],
      crossed = costs[0][1] + costs[1][0];
    if (Math.min(direct, crossed) < Infinity) return direct <= crossed ? tracks : [tracks[1], tracks[0]];
  }
  const matched = [];
  let least = Infinity;
  costs.forEach((row, i) =>
    row.forEach((cost, j) => {
      if (cost < least) {
        least = cost;
        matched.length = 0;
        matched[i] = tracks[j];
      }
    })
  );
  return matched;
}

function update(track, hand, aspect, now) {
  const dt = now - track.time;
  const fresh = !track.output || dt > 260;
  const last = fresh ? null : track.output;
  const velocity = (axis) =>
    fresh ? 0 : (0.75 * (hand.palm[axis] - track.palm[axis])) / Math.max(12, dt);
  track.vx = velocity('x') + 0.25 * (fresh ? 0 : track.vx);
  track.vy = velocity('y') + 0.25 * (fresh ? 0 : track.vy);
  track.palm = hand.palm;
  track.facing = hand.facing || track.facing || 0;
  track.size = hand.size;
  track.time = now;

  const candidate = classify(hand, last);
  const { pose, fingers } = settle(track, candidate, last, now);
  const points = hand.points.map((p, i) => {
    if (!last) return p;
    const q = last.points[i];
    const fast = Math.hypot((p.x - q.x) * aspect, p.y - q.y) > 0.045;
    const a = 1 - Math.exp(-dt / (fast ? 16 : 37));
    return { x: mix(q.x, p.x, a), y: mix(q.y, p.y, a) };
  });
  const palm = center(points);
  const anchor =
    pose === 'pinch'
      ? { x: (points[4].x + points[8].x) / 2, y: (points[4].y + points[8].y) / 2 }
      : points[tip[pose]] || palm;
  const size = last ? damp(last.size, hand.size, dt, 58) : hand.size;
  // Relative to this hand's initial apparent size, not metric camera distance.
  // Reserve a deadband around neutral for small rotations and landmark jitter.
  const change = Math.log(size / track.baseline);
  const depth = clamp(0.5 + Math.sign(change) * Math.max(0, Math.abs(change) - 0.065));
  const smooth = (previous, target) =>
    !last ? target : damp(previous, target, dt, Math.abs(previous - target) > 0.17 ? 23 : 54);
  // A thumb resting on a curled index is common during other notes. Never
  // feed that gap into the filter, even while the pose debounce is pending.
  track.aperture = smooth(track.aperture, candidate.analog ? hand.open : 1);
  track.output = {
    id: track.id,
    side: track.side,
    points,
    pose,
    fingers,
    // The previous pose may be latched during debounce. New pads may only
    // start when the current sample agrees with the committed shape.
    poseSettled: pose === candidate.pose && fingers.join('+') === candidate.fingers.join('+'),
    x: anchor.x,
    y: anchor.y,
    palmX: palm.x,
    palmY: palm.y,
    // Unfiltered length and width, in video-height units, for short depth strokes.
    palmAxes: hand.palmAxes,
    // Continuous measurements survive the discrete pinch → chord → palm switch.
    tipGap: hand.gap,
    fingerReach: hand.reaches,
    pinchReady: candidate.pinchReady,
    fistCurl: candidate.fistCurl ?? 0,
    reaches: hand.reaches.map((value, i) => (last ? damp(last.reaches[i], value, dt, 38) : value)),
    orientation: hand.orientation.map((value, i) =>
      last ? damp(last.orientation[i], value, dt, 38) : value
    ),
    size,
    depth,
    open: candidate.analog && (pose === 'palm' || pose === 'pinch') ? track.aperture : 1,
    turn: smooth(last?.turn, hand.turn),
  };
  return track.output;
}

export class PoseTracker {
  constructor(nextId) {
    this.tracks = [];
    let id = 0;
    this.nextId = nextId || (() => ++id);
  }

  update(landmarks, aspect, now) {
    const hands = landmarks
      .map((h) => measure(h, aspect))
      .filter(Boolean)
      .sort((a, b) => a.palm.x - b.palm.x)
      .slice(0, 2);
    const active = this.tracks.filter((track) => now - track.time < lostAfter);
    const assigned = match(hands, active, now);
    const used = new Set(assigned.filter(Boolean).map((t) => t.side));
    const output = hands.map((hand, i) => {
      if (!assigned[i]) {
        const preferred =
          hands.length === 2
            ? i === 0
              ? 'left'
              : 'right'
            : hand.palm.x < aspect * 0.5
              ? 'left'
              : 'right';
        const side = used.has(preferred) ? (preferred === 'left' ? 'right' : 'left') : preferred;
        assigned[i] = { id: this.nextId(), side, baseline: hand.size };
        used.add(side);
      }
      return update(assigned[i], hand, aspect, now);
    });
    this.tracks = assigned.concat(active.filter((t) => !used.has(t.side)));
    return output.sort((a, b) => (a.side === b.side ? 0 : a.side === 'left' ? -1 : 1));
  }
}
