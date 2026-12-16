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
  };
}

function strike(track, point, aspect) {
  const frames = track.frames;
  const prev = frames.at(-1);
  frames.push(point);
  if (!prev) return 0;
  // Do not infer a stroke across a missing or stalled camera frame.
  if (point.t <= prev.t || point.t - prev.t > 115) {
    track.frames = [point];
    return 0;
  }
  while (frames.length > 2 && point.t - frames[1].t > 180) frames.shift();

  if (track.locked) {
    // A lone enlarged frame cannot raise the peak enough to rearm a held hit.
    track.peak = Math.max(track.peak, Math.min(prev.scale, point.scale));
    if (track.peak - point.scale >= 0.105 && track.peak - prev.scale >= 0.05) {
      track.locked = false;
      track.frames = [prev, point];
    }
    return 0;
  }
  if (point.t - track.lastHit < 150) return 0;

  // Require support at both ends. Two samples above the rest position reject
  // a single high outlier; a preceding low sample rejects a one-frame dip.
  let velocity = 0;
  // A 15 Hz camera can catch the second high sample just past the apex.
  const peak = prev.scale > point.scale ? prev : point;
  const support = Math.min(prev.scale, point.scale);
  for (let i = 1; i < frames.length - 2; i++) {
    const start = frames[i];
    const seconds = (peak.t - start.t) / 1000;
    const growth = peak.scale - start.scale;
    if (seconds < 0.042 || growth < 0.14 || growth / seconds < 1.05) continue;
    if (peak.scale - frames[i - 1].scale < Math.max(0.06, growth * 0.4)) continue;
    if (support - start.scale < Math.max(0.06, growth * 0.32)) continue;

    // Foreshortening changes the aspect of the palm. In-plane wrist turns and
    // broad lateral sweeps already have separate controls.
    if (Math.abs(peak.shape - start.shape) > 0.13 || Math.abs(peak.turn - start.turn) > 0.19) continue;
    const dx = Math.abs(peak.x - start.x),
      dy = Math.abs(peak.y - start.y);
    if (dx > 0.95 * aspect * seconds && dx > dy * 1.25) continue;
    if (Math.hypot(dx, dy) > 1.5 * seconds) continue;
    velocity = Math.max(velocity, growth / seconds);
  }
  if (!velocity) return 0;
  track.lastHit = point.t;
  track.locked = true;
  track.peak = peak.scale;
  return Math.min(1, 0.36 + (velocity - 1.05) * 0.23);
}

// Pass only the current camera detections, including empty frames. Missing
// hands keep their latch but cannot accumulate travel across the gap.
export function makeStrokes() {
  const tracks = [null, null];
  return (hands, aspect, now) => {
    const hits = [0, 0];
    for (let i = 0; i < 2; i++) {
      const hand = hands.find((h) => h.side === (i ? 'right' : 'left'));
      const point = hand && sample(hand, aspect, now);
      if (!point) {
        if (tracks[i]) tracks[i].frames = [];
        continue;
      }
      if (tracks[i]?.id !== hand.id) tracks[i] = { id: hand.id, frames: [], lastHit: -Infinity };
      hits[i] = strike(tracks[i], point, aspect);
    }
    return hits;
  };
}
