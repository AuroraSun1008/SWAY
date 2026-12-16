import { palmSample, readWave } from './wave.js';

// A pad is armed only after a settled pose. A pose passing through the frame
// while the player is drawing a curve must never start a new pad.
const holdMs = 480;
function moved(from, point) {
  if (Math.hypot(point.x - from.x, point.values[0] - from.values[0]) > 0.029) return true;
  return point.values.slice(1).some((x, i) => Math.abs(x - from.values[i + 1]) > 0.19);
}
function quiet(hand, pose = 'neutral') {
  return { ...hand, x: hand.palmX, y: hand.palmY, pose, open: 1, turn: 0.5, fingers: [] };
}

function decide(track, hand, point, wave, fingerPads) {
  const raw = hand.pose === 'fist' ? ['fist'] : (hand.fingers ?? []);
  const key = raw.length ? raw.join('+') : hand.pose;
  if (wave) {
    track.blocked = key;
    track.anchor = null;
    track.notes = [];
    return { ...quiet(hand, wave.kind), depth: 0.5 };
  }
  if (!fingerPads && raw.length) {
    track.notes = [];
    track.anchor = null;
    return quiet(hand);
  }
  if (track.blocked === key && (raw.length || key === 'pinch')) return quiet(hand);
  track.blocked = null;
  // Keep a latched note when a second finger starts to extend. Dropping
  // fingers, opening a palm and letting go of a pinch are always immediate.
  track.notes = track.notes.filter((note) => raw.includes(note));
  if (!raw.length && key !== 'pinch') {
    track.anchor = null;
    return hand;
  }
  const moving = key !== 'pinch' && track.history.some((p) => point.t - p.t <= 210 && moved(p, point));
  if (track.key !== key || !track.anchor || moving || (key !== 'pinch' && moved(track.anchor, point))) {
    track.anchor = point;
    track.key = key;
  }
  const progress = (point.t - track.anchor.t) / (key === 'pinch' ? 105 : holdMs);
  if (progress >= 1) {
    track.notes = raw;
    return hand;
  }
  if (raw.length && raw.length === track.notes.length) return hand;
  const notes = track.notes;
  const pose = notes.length > 1 ? 'chord' : notes[0] || 'neutral';
  return { ...quiet(hand, pose), fingers: notes, pending: hand.pose, progress };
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
        now - last.t > 180 ||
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
