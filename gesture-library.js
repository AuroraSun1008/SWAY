import { validGesture, similarGesture } from './custom-gestures.js';
import { banks, fingers } from './performance.js';

// Stable identifiers for stored gestures. A gesture can play either bank,
// independently of which physical hand the user chose to record.
export const effects = [
  { id: 'kick', name: 'Kick', drum: 0 },
  { id: 'snare', name: 'Snare', drum: 1 },
  ...banks.flatMap((b, bank) =>
    b.names.map((name, i) => ({
      id: b.id + '-' + fingers[i],
      name,
      bank,
      pose: fingers[i],
    }))
  ),
  ...Array.from({ length: 4 }, (_, cue) => ({ id: 'cue' + cue, name: 'Hot cue ' + (cue + 1), cue })),
];
const fx = new Map(effects.map((e) => [e.id, e]));
const key = 'sway.gestures.v1';
const valid = (b) =>
  b &&
  Number.isSafeInteger(b.id) &&
  b.id > 0 &&
  ['either', 'left', 'right'].includes(b.side) &&
  (b.name == null || (typeof b.name === 'string' && b.name.length <= 28)) &&
  fx.has(b.effect) &&
  validGesture(b.template);
export function gestureLibrary(storage = () => globalThis.localStorage) {
  let rows = [],
    saved = true;
  try {
    const data = JSON.parse(storage().getItem(key) || '[]');
    if (Array.isArray(data)) {
      for (const item of data) {
        if (valid(item) && !rows.some((b) => b.id === item.id)) rows.push(item);
        if (rows.length >= 12) break;
      }
    }
  } catch {
    saved = false;
  }
  function commit(list) {
    rows = list;
    try {
      if (list.length) storage().setItem(key, JSON.stringify(rows));
      else storage().removeItem(key);
      saved = true;
    } catch {
      saved = false;
    }
  }
  return {
    get rows() {
      return rows;
    },
    get saved() {
      return saved;
    },
    add(template, side, effect, name = '') {
      const entry = {
        id: Math.max(0, ...rows.map((b) => b.id)) + 1,
        template,
        side,
        effect,
        name: name.trim().slice(0, 28),
      };
      if (!valid(entry)) return 'Try recording the gesture again.';
      const found = rows.find(
        (b) =>
          (side === 'either' || b.side === 'either' || b.side === side) &&
          similarGesture(b.template, template)
      );
      if (found)
        return (
          'Too similar to gesture ' +
          found.id +
          ' (' +
          fx.get(found.effect).name +
          '). Change the hand or try a different move.'
        );
      if (rows.length >= 12) return 'All 12 slots are in use. Remove a gesture to make room.';
      commit([...rows, entry]);
      return '';
    },
    remove(id) {
      commit(rows.filter((b) => b.id !== id));
    },
    remap(id, effect) {
      if (fx.has(effect)) commit(rows.map((b) => (b.id === id ? { ...b, effect } : b)));
    },
  };
}

export function actions(matches, rows) {
  const pads = [],
    drums = new Set(),
    cues = new Set(),
    labels = [];
  for (const { id, trigger, hand } of matches) {
    const binding = rows.find((b) => b.id === id);
    const effect = fx.get(binding?.effect);
    if (!effect) continue;
    labels.push((hand.side === 'left' ? 'L ' : 'R ') + effect.name);
    if (effect.pose) pads.push(effect);
    else if (trigger && effect.drum != null) drums.add(effect.drum);
    else if (trigger && effect.cue != null) cues.add(effect.cue);
  }
  return { pads, drums, cue: cues.values().next().value, label: labels.join(' · ') };
}
