// A forward stroke grows both palm axes in the image. Work with log ratios so
// the same fractional change counts for a small distant hand and a close one.
function sample(hand, aspect, now) {
  const [length, width] = hand.palmAxes ?? [hand.size, hand.size];
  if (!(length > 0.022 && width > 0.016)) return null;
  return {
    t: now,
    scale: Math.log(length * width) / 2,
    shape: Math.log(length / width),
    x: hand.palmX * aspect,
    y: hand.palmY,
    turn: hand.turn,
    axis: hand.orientation,
  };
}

// Around a brief loss of tracking, let a visible rise continue, but never
// count a change that occurred entirely while the hand was off camera.
function observedGrowth(frames, start, growth) {
  for (let j = start + 1; j < frames.length; j++) {
    if (frames[j].gap) growth -= Math.max(0, frames[j].scale - frames[j - 1].scale);
  }
  return growth;
}

// Since scale = log(sqrt(length * width)) and shape = log(length / width),
// the smaller of the two log growths is their mean minus half their spread.
function bothAxes(from, to) {
  return to.scale - from.scale - 0.5 * Math.abs(to.shape - from.shape);
}

function strike(track, point, aspect) {
  const frames = track.frames;
  const prev = frames.at(-1);
  frames.push(point);
  if (!prev) return 0;
  point.gap = track.missing || point.t - prev.t > 145;
  track.missing = false;
  if (point.t <= prev.t || point.t - prev.t > 225) {
    track.frames = [point];
    return 0;
  }
  // Keep a baseline, an approach and two high samples. At 10 Hz a 180 ms
  // window alone discards the very baseline required to confirm a hit.
  while (frames.length > 5 && point.t - frames[1].t > 180) frames.shift();

  if (track.locked) {
    // A lone enlarged frame cannot raise the peak enough to rearm a held hit.
    track.peak = Math.max(track.peak, Math.min(prev.scale, point.scale));
    // Release on the first confirmed pull, even when the arm never gets
    // all the way back to its original distance.
    if (track.peak - point.scale >= 0.08 && track.peak - prev.scale >= 0.04) {
      track.locked = false;
      track.frames = [prev, point];
    }
    return 0;
  }
  if (point.t - track.lastHit < 150) return 0;

  // Require support at both ends. Two samples above the rest position reject
  // a single high outlier; a preceding low sample rejects a one-frame dip.
  let velocity = 0;
  // The fastest part of the rise can be one sample before the crest.
  const support = Math.min(prev.scale, point.scale);
  for (const peak of [prev, point]) {
    for (let i = 1; i < frames.length - 2; i++) {
      const start = frames[i];
      const seconds = (peak.t - start.t) / 1000;
      const growth = peak.scale - start.scale;
      if (seconds < 0.04 || seconds > 0.25 || growth < 0.1 || growth / seconds < 0.72) continue;
      // Fire on the rising edge when two successive measurements confirm
      // both dimensions. Otherwise require the full displacement.
      if (
        growth < 0.12 &&
        (peak !== point ||
          growth / seconds < 0.85 ||
          bothAxes(start, prev) < 0.018 ||
          bothAxes(prev, point) < 0.018)
      )
        continue;
      if (peak.scale - frames[i - 1].scale < Math.max(0.05, growth * 0.38)) continue;
      const shoulder = support - start.scale;
      if (shoulder < Math.max(0.043, growth * 0.2)) {
        // At a low camera rate a short hit might only graze the neighboring frame.
        // Require that both length and width grew on that frame too.
        const other = peak === prev ? point : prev;
        if (
          point.t - prev.t <= 45 ||
          shoulder < 0.024 ||
          other.scale - frames[i - 1].scale < 0.025 ||
          bothAxes(start, other) < 0.02
        )
          continue;
      }

      // Foreshortening changes the aspect of the palm. In-plane wrist turns and
      // broad lateral sweeps already have separate controls.
      const skew = Math.abs(peak.shape - start.shape);
      if (skew > 0.155 || bothAxes(start, peak) < 0.063 || Math.abs(peak.turn - start.turn) > 0.19) continue;
      // An ordinary push can turn the wrist slightly. For stronger turns
      // demand a correspondingly larger change in the apparent palm size.
      if (
        peak.axis &&
        start.axis &&
        Math.hypot(peak.axis[0] - start.axis[0], peak.axis[1] - start.axis[1]) > Math.max(0.22, growth * 2.3)
      )
        continue;
      if (observedGrowth(frames, i, growth) < 0.035) continue;
      const dx = Math.abs(peak.x - start.x),
        dy = Math.abs(peak.y - start.y);
      if (dx > 0.95 * aspect * seconds && dx > dy * 1.25) continue;
      if (Math.hypot(dx, dy) > 1.5 * seconds) continue;
      velocity = Math.max(velocity, growth / seconds);
    }
  }
  if (!velocity) return 0;
  track.lastHit = point.t;
  track.locked = true;
  track.peak = Math.max(point.scale, prev.scale);
  return Math.min(1, 0.46 + (velocity - 0.72) * 0.23);
}

// Pass only the current camera detections, including empty frames. Keep the
// hit latch through short interruptions until a pullback is visible.
export function makeStrokes() {
  const tracks = [null, null];
  return (hands, aspect, now) => {
    const hits = [0, 0];
    for (let i = 0; i < 2; i++) {
      const hand = hands.find((h) => h.side === (i ? 'right' : 'left'));
      const point = hand && sample(hand, aspect, now);
      if (!point) {
        if (tracks[i]) tracks[i].missing = true;
        continue;
      }
      if (tracks[i]?.id !== hand.id) tracks[i] = { id: hand.id, frames: [], lastHit: -Infinity };
      hits[i] = strike(tracks[i], point, aspect);
    }
    return hits;
  };
}
