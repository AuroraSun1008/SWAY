import { makeHandTone } from './hand-tone.js';
import { makeIntent } from './intent.js';
import { makeConductor } from './motion.js';
import { interpret } from './performance.js';
import { makeStrokes } from './strokes.js';

const unit = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => unit(v) ** 2 * (3 - 2 * unit(v));
const travel = (samples, key) => {
  const path = samples.map((p) => p[key]);
  return Math.max(...path) - Math.min(...path);
};

// The middle 8% is dry. Tone is absolute in the mirrored camera frame. Unlike
// depth, it never recalibrates while the player enters or leaves the frame.
export function shadeAt(y) {
  if (!Number.isFinite(y)) return 0;
  const h = 0.5 - y;
  const x = unit((Math.abs(h) - 0.04) / 0.34);
  return x === 0 ? 0 : (h > 0 ? 3 : -6) * x * (0.55 + 0.45 * x);
}

function readTilt(history) {
  const last = history.at(-1);
  const turn = last.turn - 0.5;
  if (Math.abs(turn) < 0.15 || !last.open) return 0.5;
  // A passing wrist angle during a roll must not open another echo send.
  const still = history.slice(-3);
  if (
    still.length < 3 ||
    still.some((p) => !p.open || !p.spread) ||
    travel(still, 'turn') > 0.057 ||
    travel(still, 'x') > 0.048 ||
    travel(still, 'y') > 0.048
  )
    return 0.5;
  return 0.5 + Math.sign(turn) * 0.26 * smooth((Math.abs(turn) - 0.15) / 0.35);
}

function swipe(history, now, aspect) {
  // Confirm an open, fast horizontal stroke with several samples. A single
  // spurious camera coordinate must not change the track's playhead.
  let rows = history.filter((p) => p.t >= now - 138);
  if (rows.length < 3 && history.length >= 3 && now - history.at(-3).t <= 260) rows = history.slice(-3);
  if (rows.length < 3 || rows.some((p) => !p.open)) return 0;
  const end = rows.at(-1),
    start = rows[0],
    dx = (end.x - start.x) / Math.min(1, aspect);
  const speed = (dx * 1000) / (now - start.t);
  if (
    Math.abs(dx) < 0.175 ||
    Math.abs(speed) < 2.35 ||
    travel(rows, 'y') > 0.055 ||
    travel(rows, 'z') > 0.12 ||
    travel(rows, 'turn') > 0.1
  )
    return 0;
  const dir = Math.sign(dx);
  const move = rows.map((p, i) => (i ? (dir * (p.x - rows[i - 1].x)) / Math.min(1, aspect) : 0));
  if (move.some((d) => d < -0.004) || Math.max(...move) > 0.78 * Math.abs(dx)) return 0;
  return dir * Math.min(2, 1.12 + (Math.abs(speed) - 2.35) * 0.38);
}

// An expressive gesture can modulate the record without also playing notes.
// Require horizontal travel for a sustained tone, a repeated vertical stroke
// for percussion. The classifier proposes a phrase, the path must confirm it.
function phrase(history, suggestion, now, aspect) {
  if (!suggestion) return null;
  const recent = history.filter((p) => p.t >= now - 540);
  const h = recent.at(-1);
  if (
    now - recent[0].t < 415 ||
    recent.some((p) => !p.open) ||
    travel(recent, 'z') > 0.11 ||
    travel(recent, 'turn') > 0.13
  )
    return null;
  const dx = Math.abs(h.x - recent[0].x);
  if (suggestion.mood === 'glide') {
    // Speed in frame widths per second, independent of camera aspect and FPS.
    const speed = (1000 * dx) / (aspect * (now - recent[0].t));
    const tail = recent.find((p) => p.t >= now - 160);
    if (
      speed < 0.185 ||
      speed > 0.84 ||
      travel(recent, 'y') > Math.min(0.046, (0.28 * dx) / aspect) ||
      dx < travel(recent, 'x') * 0.88 ||
      Math.abs(h.x - tail.x) < 0.013 * aspect
    )
      return null;
    return { ...suggestion, pitch: unit((0.88 - h.y) / 0.76), tempo: 0, energy: unit(speed / 0.68) };
  }
  if (
    suggestion.confidence < 0.54 ||
    suggestion.tempo < 64 ||
    travel(recent, 'x') > 0.053 ||
    travel(recent, 'y') < 0.082
  )
    return null;
  return { ...suggestion, mood: suggestion.tempo >= 183 ? 'rush' : 'pulse', pitch: 0.5 };
}

export function makeExpression() {
  const intent = makeIntent(),
    tone = makeHandTone(),
    conductor = makeConductor();
  let gestures, strokes, histories, lastTime, joinedAt, leadId, shade, tilt, playingNote, confirmed;
  function reset() {
    intent.reset();
    tone.reset();
    conductor.reset();
    gestures = interpret();
    strokes = makeStrokes();
    histories = new Map();
    lastTime = joinedAt = leadId = playingNote = undefined;
    shade = 0;
    tilt = 0.5;
    confirmed = -Infinity;
  }
  reset();

  function read(hands, aspect, now, { following = true, fingerPads = true, accompany = true } = {}) {
    if (
      !hands.length ||
      !Number.isFinite(now) ||
      !(aspect > 0 && aspect < 10) ||
      now <= lastTime ||
      now - lastTime > 225
    )
      reset();
    const dt = lastTime == null ? 0 : now - lastTime;
    lastTime = now;
    // Measure travel and finger spacing before a pose can consume the hand.
    const hits = strokes(hands, aspect, now);
    const tones = tone(following ? hands : [], aspect, now);
    const reserved = tones.left || tones.right;
    const free = reserved ? hands.filter((h) => !tones[h.side]) : hands;
    const response = intent(free, aspect, now, following, fingerPads);
    const wave = reserved || hits.some(Boolean) ? null : response.wave;
    const playing = reserved
      ? hands
          .map((h) => {
            const value = tones[h.side];
            if (!value) return response.hands.find((a) => a.side === h.side);
            return {
              ...h,
              pose: value.bass ? 'bass' : 'pitch',
              fingers: [],
              turn: 0.5,
              open: 1,
              depth: 0.5,
              x: h.palmX,
              y: h.palmY,
            };
          })
          .filter(Boolean)
      : response.hands;
    const snapshot = gestures(playing, aspect, now);
    const result = { playing, snapshot, hits, tones, wave, note: null, shade: 0, lead: null };
    if (!following || !playing.length) return result;
    const current = new Map();
    for (const hand of playing) {
      const key = hand.id ?? hand.side;
      const history = histories.get(key) ?? [];
      // Keep listening for a beat while the first lift already bends the
      // track. Only an actual open palm can become percussion.
      const raw = hands.find((h) => (h.id ?? h.side) === key);
      const tapping = hand.pose === 'wave' && wave?.single && raw?.pose === 'palm';
      history.push({
        t: now,
        x: hand.palmX * aspect,
        y: hand.palmY,
        z: hand.depth ?? 0.5,
        open: hand.pose === 'palm' || tapping,
        spread: hand.open > 0.43,
        turn: hand.turn ?? 0.5,
      });
      while (history[0].t < now - 680) history.shift();
      current.set(key, history);
    }
    histories = current;
    const right = playing.find((h) => h.side === 'right'),
      left = playing.find((h) => h.side === 'left');
    const primary = right || left,
      secondary = left || right;
    const key = primary.id ?? primary.side;
    const path = histories.get(key);
    if (leadId !== key) {
      leadId = key;
      conductor.reset();
      playingNote = null;
    }
    // A pinch or fist belongs to one channel, never the shared filter,
    // master level, scratch or freeze. Independent drum strikes still work.
    if (reserved) {
      snapshot.open = snapshot.level = 1;
      snapshot.speed = snapshot.fusion = shade = 0;
      snapshot.turn = tilt = 0.5;
      playingNote = conductor.reset();
      joinedAt = undefined;
      return result;
    }
    result.lead = primary.side;
    // Short attack, slight tremor rejection and a stable resting zone.
    const target = shadeAt(primary.palmY);
    shade += (target - shade) * (1 - Math.exp(-(dt || 34) / 32));
    result.shade = Math.round(shade * 20) / 20;

    // Suppress unconfirmed fingertip proximity on relaxed open palms.
    snapshot.open = primary.pose === 'pinch' ? snapshot.open : 1;
    snapshot.level = left?.pose === 'pinch' && right ? snapshot.level : 1;
    const twist = readTilt(histories.get(secondary.id ?? secondary.side));
    tilt += (twist - tilt) * (1 - Math.exp(-dt / (twist === 0.5 ? 40 : 50)));
    snapshot.turn = Math.abs(tilt - 0.5) < 0.012 ? 0.5 : tilt;
    if (snapshot.fusion < 0.1 || wave) joinedAt = undefined;
    else joinedAt ??= now;
    snapshot.fusion = joinedAt == null ? 0 : snapshot.fusion * smooth((now - joinedAt - 70) / 130);
    snapshot.speed = wave || snapshot.fusion > 0.05 || hits.some(Boolean) ? 0 : swipe(path, now, aspect);

    const firstLift = primary.pose === 'wave' && wave?.single && path.at(-1).open;
    const occupied =
      (wave && !firstLift) ||
      snapshot.speed ||
      hits.some(Boolean) ||
      snapshot.fusion > 0.05 ||
      snapshot.turn !== 0.5 ||
      playing.some((h) => h.pose === 'pinch' || h.fingers?.length || h.pose === 'fist');
    if (!accompany || occupied || !path.at(-1).open) {
      playingNote = conductor.reset();
      return result;
    }
    const candidate = phrase(path, conductor([primary], aspect, now), now, aspect);
    // One arc, including a diagonal one, never adds an automatic note.
    if (firstLift && playingNote?.mood === 'glide') playingNote = null;
    if (candidate && !(firstLift && candidate.mood === 'glide')) {
      playingNote = candidate;
      confirmed = now;
    } else if (now - confirmed > 105) playingNote = null;
    if (firstLift && playingNote) result.wave = null;
    result.note = playingNote;
    return result;
  }
  read.reset = reset;
  return read;
}
