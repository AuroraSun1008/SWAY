// Baby scratch + a second, independent fader. PoseTracker already mirrors the
// camera and debounces poses. Use the palm centre, never the moving fingertips.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const usable = (h) => Number.isFinite(h.palmX) && Number.isFinite(h.palmY) && h.size > 0;

function continuous(track, hand, aspect, now) {
  if (!track || track.id !== hand.id || track.aspect !== aspect) return false;
  const dt = now - track.time;
  // Reacquire after a tracking glitch instead of scratching across an occlusion.
  const travel = Math.hypot((hand.palmX - track.x) * aspect, hand.palmY - track.y);
  return dt > 0 && dt <= 145 && travel < track.size * (0.48 + 0.016 * dt);
}

function acquire(hand, aspect, now) {
  return {
    id: hand.id,
    aspect,
    size: clamp(hand.size, 0.075, 0.26),
    since: now,
    time: now,
    x: hand.palmX,
    y: hand.palmY,
  };
}

function slide(track, hand, now) {
  track.x = hand.palmX;
  track.y = hand.palmY;
  track.time = now;
}

function platterSpeed(track, hand, now) {
  if (now - track.since < 120) return null;
  const history = track.history;
  history.push({ t: now, y: hand.palmY });
  if (history.length === 1) return 0;
  // A short time window, not a fixed frame count, keeps the pitch consistent
  // across camera rates. Do not integrate the speed or wait for another stroke.
  while (now - history[1].t >= 42) history.shift();
  const dy = history[0].y - hand.palmY;
  const distance = Math.max(0, Math.abs(dy) / track.size - 0.035);
  const speed = (distance * 1000) / ((now - history[0].t) * 3.2);
  return speed < 0.05 ? 0 : Math.sign(dy) * Math.min(speed, 3);
}

function faderLevel(track, hand) {
  // Opening a pinch always resets the gain. While pinched either end stop
  // can travel with the hand so an overshoot never delays reversing a cut.
  const travel = clamp((track.size * 0.85) / track.aspect, 0.07, 0.18);
  track.position = clamp(track.position + (hand.palmX - track.x) / travel, 0, 1);
  const u = clamp((track.position - 0.1) / 0.8, 0, 1);
  return u * u * (3 - 2 * u);
}

export function makeScratchDeck() {
  let platter, fader;

  function read(hands, aspect, now) {
    // Assign by the visible half at pickup. Hysteresis lets the performer work
    // near the centre without dropping the platter or losing a cut.
    const left = hands.find(
      (h) => usable(h) && h.pose === 'palm' && h.palmX < (h.id === platter?.id ? 0.56 : 0.5)
    );
    const right = hands.find(
      (h) => usable(h) && h.pose === 'pinch' && h.palmX >= (h.id === fader?.id ? 0.32 : 0.5)
    );

    let speed = null;
    if (left) {
      if (!continuous(platter, left, aspect, now)) {
        platter = { ...acquire(left, aspect, now), history: [] };
      }
      speed = platterSpeed(platter, left, now);
      slide(platter, left, now);
    } else platter = null;

    let level = 1;
    if (right) {
      if (!continuous(fader, right, aspect, now)) {
        fader = { ...acquire(right, aspect, now), position: 1 };
      }
      level = faderLevel(fader, right);
      slide(fader, right, now);
    } else fader = null;

    const label = [];
    if (left) label.push(speed == null ? 'Ready' : speed === 0 ? 'Hold' : speed > 0 ? 'Forward' : 'Back');
    if (right) label.push(level === 0 ? 'Cut' : 'Fader ' + Math.round(level * 100) + '%');
    return { speed, level, label: label.join(' · ') || 'Open palm on left' };
  }

  read.reset = () => {
    platter = fader = null;
  };
  return read;
}
