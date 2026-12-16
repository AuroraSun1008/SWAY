import { playlists, readLists, trackKey } from './playlists.js';

const $ = (s) => document.querySelector(s);
const storageKey = 'sway.playlists.v1';

export function playlistBar(collection, { choose, image, notify, order, playingTrack }) {
  const tabs = $('#playlistTabs'),
    editor = $('#listEditor');
  const name = $('#listName'),
    search = $('#findTrack'),
    tracks = $('#listTracks');
  const remove = $('#deleteList'),
    save = $('#saveList');
  let saved = [],
    sets,
    current,
    editing,
    picked,
    confirming;
  try {
    saved = readLists(localStorage.getItem(storageKey));
  } catch {
    /* Private session. */
  }

  function mark() {
    let selected;
    for (const button of tabs.children) {
      const active = button.dataset.id === current.id;
      button.setAttribute('aria-pressed', String(active));
      if (active) selected = button;
    }
    $('#editList').hidden = !current.keys;
    if (selected && tabs.clientWidth) {
      const tab = selected.getBoundingClientRect(),
        strip = tabs.getBoundingClientRect();
      if (tab.left < strip.left + 22 || tab.right > strip.right - 22)
        tabs.scrollLeft += tab.left + tab.width / 2 - strip.left - strip.width / 2;
      edges();
    }
  }
  function change(set) {
    if (!set.tracks.length) {
      edit(set);
      return;
    }
    current = set;
    mark();
    choose(set);
  }
  function update(id = current?.id) {
    sets = playlists(collection, saved);
    order.reconcile(sets, playingTrack());
    current = sets.find((item) => item.id === id && item.tracks.length) || sets[0];
    tabs.replaceChildren(
      ...sets.map((set) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.id = set.id;
        button.textContent = set.name;
        button.title = set.name + ' · ' + set.tracks.length + ' tracks';
        button.onclick = () => change(set);
        return button;
      })
    );
    mark();
    return current;
  }
  function edges() {
    tabs.classList.toggle('moreLeft', tabs.scrollLeft > 2);
    tabs.classList.toggle('moreRight', tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 2);
  }
  tabs.onscroll = edges;
  new ResizeObserver(() => {
    if (tabs.clientWidth) mark();
  }).observe(tabs);
  // Mouse wheel, trackpad and native touch all work on a long shelf.
  tabs.onwheel = (e) => {
    if (e.ctrlKey || tabs.scrollWidth <= tabs.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY))
      return;
    e.preventDefault();
    tabs.scrollLeft += e.deltaY;
  };
  tabs.onkeydown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const next =
      e.key === 'ArrowRight'
        ? e.target.nextElementSibling || tabs.firstElementChild
        : e.target.previousElementSibling || tabs.lastElementChild;
    next.focus();
    next.click();
  };

  function commit(id) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved));
    } catch {
      notify('Storage unavailable. Playlist changes last until you close this page.');
    }
    editor.close();
    const set = update(id);
    choose(set);
    tabs.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  }
  function notice(msg) {
    $('#listNotice').textContent = msg;
    $('#listNotice').hidden = !msg;
  }
  function status() {
    const local = [...picked].filter((key) => key.startsWith('['));
    const unavailable = [...picked].filter((key) => !collection.some((t) => trackKey(t) === key)).length;
    $('#pickedCount').textContent = picked.size + ' selected';
    save.disabled = picked.size === unavailable || !name.value.trim();
    confirming = false;
    remove.textContent = 'Delete playlist';
    notice(
      unavailable
        ? 'Import the missing audio again to play it, or uncheck it here.'
        : local.length
          ? 'Imported audio needs to be added again after a reload.'
          : ''
    );
  }
  function missingLabel(key) {
    try {
      const [file] = JSON.parse(key);
      if (typeof file === 'string') return file;
    } catch {
      /* A removed built-in may have a URL instead of a file key. */
    }
    return 'Missing audio';
  }
  function row(key, track) {
    const label = document.createElement('label');
    label.innerHTML =
      '<input type="checkbox"><img alt="" width="40" height="40"><span><strong></strong><small></small></span><b></b>';
    const title = track?.title || missingLabel(key);
    const by = track?.artist || 'Import again to play';
    label.querySelector('strong').textContent = title;
    label.querySelector('small').textContent = by;
    label.querySelector('b').textContent = track?.bpm ? track.bpm + ' BPM' : '';
    label.dataset.query = (title + ' ' + by + ' ' + (track?.genre || '')).toLowerCase();
    if (track) label.querySelector('img').src = image(track);
    else label.querySelector('img').hidden = true;
    const box = label.firstChild;
    box.checked = picked.has(key);
    box.onchange = () => {
      if (box.checked) picked.add(key);
      else picked.delete(key);
      status();
    };
    return label;
  }
  function edit(set) {
    editing = set;
    picked = new Set(set?.keys);
    $('#editorTitle').textContent = set ? 'Edit playlist' : 'New playlist';
    name.value = set?.name || '';
    name.setCustomValidity('');
    remove.hidden = !set;
    save.textContent = set ? 'Save changes' : 'Create playlist';
    search.value = '';
    const options = new Map([...picked].map((key) => [key, null]));
    for (const track of collection) options.set(trackKey(track), track);
    tracks.replaceChildren(...Array.from(options, ([key, track]) => row(key, track)));
    tracks.classList.remove('empty');
    status();
    editor.showModal();
    tracks.scrollTop = 0;
    name.focus();
  }
  search.oninput = () => {
    const term = search.value.trim().toLowerCase();
    for (const row of tracks.children) row.hidden = !row.dataset.query.includes(term);
    tracks.classList.toggle('empty', !tracks.querySelector('label:not([hidden])'));
    tracks.scrollTop = 0;
  };
  name.oninput = () => {
    name.setCustomValidity('');
    status();
  };
  $('#newList').onclick = () => edit(null);
  $('#editList').onclick = () => edit(current);
  $('#cancelList').onclick = () => editor.close();
  remove.onclick = () => {
    if (!confirming) {
      confirming = true;
      remove.textContent = 'Confirm delete';
      notice('This removes the playlist. All tracks stay in your library.');
      return;
    }
    saved = saved.filter((s) => s.id !== editing.id);
    commit('all');
  };
  $('#playlistForm').onsubmit = (e) => {
    e.preventDefault();
    if (save.disabled) return;
    const title = name.value.trim();
    if (
      sets.some((s) => s.id !== editing?.id && s.name.toLowerCase() === title.toLowerCase()) ||
      title.toLowerCase() === 'imports'
    ) {
      name.setCustomValidity('Choose a different playlist name.');
      name.reportValidity();
      return;
    }
    const item = { id: editing?.id || 'list-' + crypto.randomUUID(), name: title, keys: [...picked] };
    if (editing) saved = saved.map((s) => (s.id === item.id ? item : s));
    else saved.push(item);
    commit(item.id);
  };
  return { update, mark };
}
