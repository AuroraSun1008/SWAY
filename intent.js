import { palmSample, readWave } from './wave.js';

// Reject travelling poses without making a stationary hand wait a second
// time after PoseTracker's debounce. Finger reach can change during a chord.
function moving(history, point) {
  for (let i = history.length - 2; i >= 0; i--) {
    const from = history[i];
    const dt = point.t - from.t;
    if (Math.hypot(point.x - from.x, point.values[0] - from.values[0]) > 0.0025 + 0.000063 * dt) return true;
    if (Math.abs(point.depth - from.depth) > 0.075) return true;
    // A forward push changes both palm axes before the filtered depth reacts.
    if (point.axes && from.axes) {
      const a = Math.log(point.axes[0] / from.axes[0]);
      const b = Math.log(point.axes[1] / from.axes[1]);
      if (a * b > 0 && Math.abs(a + b) > 0.042 + 0.00021 * dt) return true;
    }
    for (let k = 1; k < Math.min(7, point.values.length); k++)
      if (Math.abs(point.values[k] - from.values[k]) > 0.06 + 0.0003 * dt) return true;
    if (dt >= 190 && i <= history.length - 3) break;
  }
  return false;
}
function quiet(hand, pose = 'neutral') {
  return { ...hand, x: hand.palmX, y: hand.palmY, pose, open: 1, turn: 0.5, fingers: [] };
}

function decide(track, hand, point, wave, fingerPads) {
  const raw = hand.pose === 'fist' ? ['fist'] : (hand.fingers ?? []);
  const key = raw.length ? raw.join('+') : hand.pose;
  if (wave) {
    track.blocked = key;
    track.notes = [];
    return { ...quiet(hand, wave.kind), depth: 0.5 };
  }
  if (!fingerPads && raw.length) {
    track.notes = [];
    return quiet(hand);
  }
  if (track.blocked === key && (raw.length || key === 'pinch')) return quiet(hand);
  track.blocked = null;
  // Keep a latched note when a second finger starts to extend. Dropping
  // fingers, opening a palm and letting go of a pinch are always immediate.
  track.notes = track.notes.filter((note) => raw.includes(note));
  const settled = hand.poseSettled ?? (track.key === key && track.history.length >= 3);
  track.key = key;
  if (!raw.length && key !== 'pinch') return hand;
  if (raw.length && raw.length === track.notes.length) return hand;
  if (settled && (key === 'pinch' || !moving(track.history, point))) {
    track.notes = raw;
    return hand;
  }
  const notes = track.notes;
  const pose = notes.length > 1 ? 'chord' : notes[0] || 'neutral';
  return { ...quiet(hand, pose), fingers: notes };
}

// The two hands have independent histories. Keep a lead hand while it is
// performing so out-of-phase rolls never cancel out or flip the bend.
export function makeIntent() {
  const tracks = new Map();
  let lead;
  function reset() {
    tracks.clear();
    lead = undefined;
  }
  function read(hands, aspect, now, following = true, fingerPads = true) {
    if (!following || !hands.length || !(aspect > 0 && aspect < 10) || !Number.isFinite(now)) {
      reset();
      return { hands: following ? [] : hands, wave: null };
    }
    const seen = new Set(),
      filtered = [];
    let wave = null,
      winner;
    for (const hand of hands) {
      const id = hand.id ?? hand.side;
      const point = palmSample(hand, aspect, now);
      if (!point || seen.has(id)) continue;
      seen.add(id);
      let track = tracks.get(id);
      const last = track?.history.at(-1);
      if (
        !last ||
        now <= last.t ||
        now - last.t > 225 ||
        last.values.length !== point.values.length ||
        track.side !== hand.side
      ) {
        track = { history: [], notes: [], side: hand.side };
        tracks.set(id, track);
      }
      const signal = readWave(track, hand, point, last ? now - last.t : 0);
      filtered.push(decide(track, hand, point, signal, fingerPads));
      if (signal && (!wave || id === lead || (winner !== lead && signal.amount > wave.amount))) {
        wave = signal;
        winner = id;
      }
    }
    for (const id of tracks.keys()) if (!seen.has(id)) tracks.delete(id);
    lead = winner;
    return { hands: filtered, wave };
  }
  read.reset = reset;
  return read;
}
