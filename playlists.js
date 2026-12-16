// Positions in the carousel are local to a playlist. The player and its
// audio requests always use the full, stable collection.
export function trackKey(track) {
  const f = track.file;
  return f ? JSON.stringify([f.name, f.size, f.lastModified]) : track.url;
}

export function readLists(raw) {
  try {
    const seen = new Set();
    return JSON.parse(raw).filter(({ id, name, keys }) => {
      if (
        typeof id !== 'string' ||
        !id.startsWith('list-') ||
        seen.has(id) ||
        typeof name !== 'string' ||
        !name.trim() ||
        !Array.isArray(keys) ||
        !keys.every((k) => typeof k === 'string')
      )
        return false;
      seen.add(id);
      return true;
    });
  } catch {
    return [];
  }
}

export function playlists(collection, saved = []) {
  const sets = [{ id: 'all', name: 'All', tracks: collection }];
  const groups = new Map();
  const byKey = new Map();
  for (const track of collection) {
    const name = track.file ? 'Imports' : track.genre || 'First Press';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(track);
    byKey.set(trackKey(track), track);
  }
  for (const [name, tracks] of groups) sets.push({ id: name, name, tracks });
  for (const { id, name, keys } of saved) {
    const tracks = [...new Set(keys)].map((key) => byKey.get(key)).filter(Boolean);
    sets.push({ id, name, tracks, keys });
  }
  return sets;
}

export function playOrder(collection) {
  let selected;
  function use(playlist) {
    selected = playlist;
  }
  function current(track) {
    return selected?.tracks.includes(track) ? selected.tracks : collection;
  }
  function step(index, direction) {
    const track = collection[index];
    const queue = current(track);
    const i = (queue.indexOf(track) + direction + queue.length) % queue.length;
    return collection.indexOf(queue[i]);
  }
  function reconcile(sets, track) {
    if (!selected) return;
    const revised = sets.find((s) => s.id === selected.id);
    selected = track && !revised?.tracks.includes(track) ? undefined : revised;
  }
  return { use, current, step, reconcile };
}
