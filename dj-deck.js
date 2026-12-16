// Baby scratch + a second, independent fader. PoseTracker already mirrors the
// camera and debounces poses. Use the palm centre, never the moving fingertips.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const usable = (h) => Number.isFinite(h.palmX) && Number.isFinite(h.palmY) && h.size > 0;

function continuous(track, hand, aspect, now) {
  if (!track || track.id !== hand.id || track.aspect !== aspect) return false;
  const dt = now - track.time;
  // An 8 Hz phone can take 160 ms between frames. Allow uneven intervals
  // without letting longer gaps turn an implausible jump into a stroke.
  const travel = Math.hypot((hand.palmX - track.x) * aspect, hand.palmY - track.y);
  return dt > 0 && dt <= 205 && travel < Math.min(0.29, track.size * Math.min(2.1, 0.48 + 0.016 * dt));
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
  const history = track.history;
  history.push({ t: now, y: hand.palmY });
  if (history.length === 1) return null;
  // A short time window, not a fixed frame count, keeps the pitch consistent
  // across camera rates. Do not integrate the speed or wait for another stroke.
  while (now - history[1].t >= 42) history.shift();
  const dy = history[0].y - hand.palmY;
  // Keep the first displacement during pickup. A definite vertical push can
  // take the platter early, but drifting or still palms wait the full 120 ms.
  if (!track.engaged) {
    const age = now - track.since;
    const excursion = Math.abs(dy);
    const sideways = Math.abs(track.x - hand.palmX) * track.aspect;
    if (age < 120 && (age < 60 || excursion < 0.18 * track.size || excursion < sideways)) return null;
    track.engaged = true;
  }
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
  let platter, fader, firstPalm, firstPinch;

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
        platter = continuous(firstPalm, left, aspect, now)
          ? { ...firstPalm, history: [{ t: firstPalm.time, y: firstPalm.y }] }
          : { ...acquire(left, aspect, now), history: [] };
      }
      speed = platterSpeed(platter, left, now);
      slide(platter, left, now);
    } else platter = null;

    let level = 1;
    if (right) {
      if (!continuous(fader, right, aspect, now)) {
        const pickup = continuous(firstPinch, right, aspect, now) ? firstPinch : acquire(right, aspect, now);
        fader = { ...pickup, position: 1 };
      }
      level = faderLevel(fader, right);
      slide(fader, right, now);
    } else fader = null;

    // PoseTracker returns neutral until it confirms a new hand shape. Keep
    // one plausible starting point, never sound it without confirmation.
    firstPalm = firstPinch = null;
    for (const hand of hands) {
      if (hand.pose !== 'neutral' || !usable(hand)) continue;
      if (hand.palmX < 0.5 && hand.reaches?.filter((r) => r > 0.45).length >= 3) {
        firstPalm = acquire(hand, aspect, now);
      } else if (hand.palmX >= 0.5 && hand.points?.length === 21) {
        const a = hand.points[4],
          b = hand.points[8];
        if (Math.hypot((a.x - b.x) * aspect, a.y - b.y) < 0.32 * hand.size)
          firstPinch = acquire(hand, aspect, now);
      }
    }
    const label = [];
    if (left) label.push(speed == null ? 'Ready' : speed === 0 ? 'Hold' : speed > 0 ? 'Forward' : 'Back');
    if (right) label.push(level === 0 ? 'Cut' : 'Fader ' + Math.round(level * 100) + '%');
    return { speed, level, label: label.join(' · ') || 'Open palm on left' };
  }

  read.reset = () => {
    platter = fader = firstPalm = firstPinch = null;
  };
  return read;
}
