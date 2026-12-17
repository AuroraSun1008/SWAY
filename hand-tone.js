// A hand sets only its own channel. The gap is in palm lengths, independent
// of video aspect, apparent hand size and where the hand entered the frame.
const unit = (x) => Math.max(0, Math.min(1, x));
const silent = () => ({ left: null, right: null });

function opening(path, noise) {
  const last = path.at(-1),
    prev = path.at(-2);
  if (!prev) return;
  for (let i = 0; i < path.length - 2; i++) {
    const start = path[i],
      next = path[i + 1];
    if (start.gap > 0.82 || last.t - start.t < 30) continue;
    const threshold = (start.gap < 0.4 ? 0.12 : 0.17) * noise;
    if (last.gap - start.gap < threshold) continue;
    // Two rising steps, or a fast change with a second sample at each
    // end. Never turn a single bad landmark into a sustained high note.
    const rise = prev.gap - start.gap > 0.033 && last.gap - prev.gap > 0.03;
    const step = Math.min(prev.gap, last.gap) - Math.max(start.gap, next.gap) > threshold * 0.72;
    const fast = start.entry && start.gap < 0.38 && Math.min(prev.gap, last.gap) - start.gap > threshold;
    if (rise || step || fast) return start.gap;
  }
}

function follow(track, hand, now) {
  const dt = now - track.t;
  track.t = now;
  const gap = hand.tipGap;
  // During a slow close the hand is still classified as a palm. Listen for
  // a coordinated shortening of all four fingers plus an inward thumb.
  // This early, shallow response never commits a drum hit or a pad.
  // The wave renderer smooths reaches. Do not pay that latency again.
  const reaches = hand.fingerReach ?? hand.reaches;
  if (
    reaches?.length === 4 &&
    hand.fistCurl === 0 &&
    Math.min(...reaches) > 0.56 &&
    (!track.open || gap >= track.open.gap || now - track.open.time > 390)
  ) {
    track.open = { gap, reaches, time: now };
  }
  const base = track.open;
  const shrinking =
    base &&
    now - base.time <= 390 &&
    reaches?.length === 4 &&
    base.gap - gap > 0.105 &&
    track.origin == null &&
    now - track.lastFist > 240;
  const drop = shrinking ? Math.min(...reaches.map((r, i) => base.reaches[i] - r)) : 0;
  const minimumDrop = Math.min(0.18, Math.max(0.115, 0.013 / (hand.size || 0.14)));
  const onset = drop > minimumDrop ? Math.min(0.5, 0.24 + 0.85 * drop) : 0;
  const curl = Math.max(hand.fistCurl, onset);
  const touching = hand.pinchReady && gap < 0.4;
  const closing = curl >= 0.28 || (track.curl >= 0.28 && curl >= 0.15);
  let bass = 0,
    pitch = 0;

  if (closing) {
    // Give the first closing frame a short, bounded response. The next
    // measurement unlocks the full range without a fixed pose hold.
    bass = Math.min(track.curl >= 0.22 ? 1 : 0.5, unit((curl - 0.13) / 0.87));
    track.origin = null;
    track.path.length = 0;
    if (hand.fistCurl >= 0.28) {
      track.lastFist = now;
      track.open = null;
    }
  } else if (hand.pinchReady && (touching || now - track.lastFist > 240)) {
    // Uncurling a fist naturally spreads the fingers. Only a fresh pinch
    // can begin a new pitch gesture during release.
    if (touching) track.lastFist = -Infinity;
    if (track.origin != null && track.peak > 0.42 && gap < 0.24) {
      track.path.length = 0;
      track.origin = null;
    }
    if (!track.path.length) track.peak = gap;
    track.peak = Math.max(track.peak, gap);
    track.path.push({ t: now, gap, entry: !track.path.length });
    while (track.path[0].t < now - 650) track.path.shift();
    const prev = track.path.at(-2),
      before = track.path.at(-3);
    // A pixel of landmark jitter covers a larger fraction of a distant hand.
    const noise = Math.max(1, Math.min(1.55, 0.115 / (hand.size || 0.14)));
    track.origin ??= opening(track.path, noise);
    const preview =
      prev && prev.gap < 0.72 && gap - prev.gap > 0.09 * noise && (!before || before.gap - prev.gap < 0.12);
    if (track.origin != null || preview) {
      const start = track.origin ?? prev.gap;
      // The first credible change already bends the record. Limit its
      // depth until the movement is supported by subsequent samples.
      const floor = Math.min(0.65, start + 0.035);
      pitch = Math.min(track.origin == null ? 1.6 : 5, 5 * unit((gap - floor) / (1.1 - floor)));
      if (gap < 0.2 && gap <= start + 0.04) pitch = 0;
    }
  } else {
    track.path.length = 0;
    track.origin = null;
  }

  track.curl = curl;
  const target = bass ? -4 * bass : pitch;
  const delta = target - track.value;
  if (!target || Math.abs(delta) > 0.055) {
    track.value += delta * (1 - Math.exp(-dt / (target === 0 ? 13 : 28)));
    if (Math.abs(target - track.value) < 0.065) track.value = target;
  }
  if (!bass && !pitch && track.origin == null && !touching && hand.pose !== 'pinch' && hand.pose !== 'fist') {
    track.value = 0;
    return null;
  }
  return { semitones: track.value, bass };
}

export function makeHandTone() {
  const tracks = new Map();
  let lastAspect;
  function read(hands, aspect, now) {
    const output = silent();
    if (!Number.isFinite(now) || !(aspect > 0 && aspect < 10) || !Array.isArray(hands)) {
      tracks.clear();
      return output;
    }
    if (aspect !== lastAspect) tracks.clear();
    lastAspect = aspect;
    for (const [side, track] of tracks) {
      if (now <= track.t || now - track.t > 235) tracks.delete(side);
    }
    for (const hand of hands) {
      if (!hand || !Number.isFinite(hand.tipGap) || !Number.isFinite(hand.fistCurl)) continue;
      const { side, id } = hand;
      if (side !== 'left' && side !== 'right') continue;
      let track = tracks.get(side);
      if (!track || track.id !== id) {
        track = { id, t: now - 40, path: [], curl: 0, value: 0, lastFist: -Infinity };
        tracks.set(side, track);
      }
      output[side] = follow(track, hand, now);
    }
    return output;
  }
  read.reset = () => tracks.clear();
  return read;
}
