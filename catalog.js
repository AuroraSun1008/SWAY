import { catalogLight } from './catalog-light.js';
import { playlistBar } from './playlist-bar.js';
import { poster } from './sleeve.js';
const $ = (s) => document.querySelector(s);
const wrap = (v, n) => ((v % n) + n) % n;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const two = (n) => String(n).padStart(2, '0');
// A consistent colour on the shelf, then the cover's own complementary paper on the deck.
const shelfPaper = new Map([
  ['First Press', '#d60040'],
  ['House', '#ff2492'],
  ['Breaks', '#00edff'],
  ['Synthwave', '#e4ff00'],
  ['Lo-fi', '#ff4627'],
  ['Jazz', '#ff5a00'],
  ['Ambient', '#003bff'],
]);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const layouts = ['Ring', 'Grid', 'Roll', 'Field', 'Stack'];
const sketches =
  '<svg class="ink" viewBox="0 0 200 200" aria-hidden="true"><path pathLength="1" d="M171 28C144 -4 82 -9 42 20C-4 52 -18 136 33 176S153 208 185 148C222 81 176 -8 98 1S-6 63 3 118C14 184 92 218 151 186C208 155 219 73 165 24"/></svg>';
// Only the local file's own art, or a SWAY fallback made in this browser.
const fallback = new WeakMap();
function image(track) {
  if (track.cover) return track.cover;
  const prev = fallback.get(track);
  if (prev && prev.title === track.title) return prev.url;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 650;
  const ctx = canvas.getContext('2d');
  ctx.scale(650 / 1024, 650 / 1024);
  poster(ctx, track);
  const url = canvas.toDataURL('image/jpeg', 0.87);
  fallback.set(track, { url, title: track.title });
  return url;
}
function setArt(el, track) {
  const src = image(track);
  if (el.src !== src) el.src = src;
}

// Keep the carousel's position unbounded. Wrapping only the artwork avoids a
// visible reset between the last record and the first, even during a fast drag.
export function catalog({
  library: collection,
  order,
  updatePosition,
  getState,
  levels,
  play,
  mix,
  onPage,
  onTheme,
  refreshCover,
  notify,
}) {
  const root = $('#catalog'),
    rack = $('#rack'),
    contents = $('#contents'),
    names = $('#names'),
    query = $('#query');
  const light = catalogLight(root, onTheme);
  const shelf = playlistBar(collection, {
    choose,
    image,
    notify,
    order,
    playingTrack: () => collection[getState().wanted],
  });
  let set = shelf.update(),
    library = set.tracks;
  const playerIndex = () => collection.indexOf(library[focused()]);
  function audition(action) {
    if (index && contents.classList.contains('empty')) return;
    order.use(set);
    updatePosition();
    return action(playerIndex());
  }
  let active = false,
    index = false,
    detail = false,
    selection = 0,
    viewed,
    lastFocus;
  let direct = false;
  let position = 0,
    goal = 0,
    velocity = 0,
    coast = false,
    drag,
    prev = 0,
    wheelAt = -1e4;
  let curtain = 1,
    zoom = 0,
    layout = 1,
    phase = 0,
    tilt = 0,
    aim = 0;
  const discs = [],
    posters = [],
    titles = [];
  const count = () => library.length;
  const focused = () => wrap(Math.round(selection), count());
  function sync() {
    if (!active) return;
    const { playing, active: global, incoming, wanted } = getState();
    const i = library.indexOf(collection[global]),
      j = focused();
    const busy = incoming && wanted === playerIndex();
    const sounded = playing && i === j && !incoming;
    $('#sample').setAttribute('aria-label', (sounded ? 'Pause ' : 'Play ') + library[j].title);
    $('#sample use').setAttribute('href', sounded ? '#pause' : '#play');
    $('#sample span').textContent = busy ? 'Loading…' : sounded ? 'Pause' : 'Play';
    $('#sample').disabled = $('#take').disabled = busy;
    $('#length').textContent = length(library[j]);
    $('#speed').textContent = tempo(library[j]);
    if (titles[i]) titles[i].classList.toggle('sounding', playing);
    titles.forEach((btn, k) => {
      if (k !== i) btn.classList.remove('sounding');
    });
    root.classList.toggle('playing', sounded);
  }
  const length = (track) =>
    track.duration
      ? Math.floor(Math.round(track.duration) / 60) + ':' + two(Math.round(track.duration) % 60)
      : 'Local';
  const tempo = (track) => (track.bpm ? track.bpm + ' BPM' : 'Free tempo');
  function caption(force = false) {
    const j = focused(),
      track = library[j];
    if (viewed === track && !force) return;
    const before = viewed;
    viewed = track;
    $('#setName').textContent = set.id === 'all' ? 'SWAY' : set.name;
    $('#ordinal').textContent = '/ ' + two(j + 1) + ' — ' + two(count());
    $('#browse').hidden = detail || count() < 2;
    const credit = $('#credit');
    credit.hidden = !track.source;
    if (track.source) credit.href = track.source;
    else credit.removeAttribute('href');
    const title = $('#songTitle');
    title.textContent = track.title;
    title.classList.toggle('long', track.title.length > 15);
    $('#byline').textContent = track.artist;
    $('#chooseCover').hidden = !(detail && track.file);
    light.set(index ? (shelfPaper.get(set.id) ?? library[0].paper) : track.paper, index);
    if (before !== track && !reduced.matches) {
      for (const [n, el] of [title, $('#byline'), $('.spec')].entries()) {
        el.getAnimations().forEach((anim) => anim.cancel());
        el.animate(
          [
            { opacity: 0.1, transform: 'translateY(12px)', clipPath: 'inset(0 0 100%)' },
            { opacity: 1, transform: 'none', clipPath: 'inset(0 0 0%)' },
          ],
          { duration: 360, delay: n * 32, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }
        );
      }
    }
    titles.forEach((b, i) => b.setAttribute('aria-pressed', String(i === j)));
    $('#focusedArt').setAttribute('aria-label', 'View ' + track.title);
    sync();
  }
  function halt() {
    drag = null;
    direct = false;
    rack.classList.remove('grabbing');
    coast = false;
    velocity = 0;
    wheelAt = -1e4;
  }
  function select(i, instant = false) {
    if (!active) return;
    halt();
    const n = count();
    selection =
      Math.round(position) + wrap(i - Math.round(position) + Math.floor(n / 2), n) - Math.floor(n / 2);
    goal = selection;
    direct = true;
    if (instant || reduced.matches) position = goal;
    caption();
    if (index && !titles[focused()].hidden) titles[focused()].scrollIntoView({ block: 'nearest' });
  }
  function expand(on) {
    detail = on;
    halt();
    goal = selection;
    root.classList.toggle('detail', on);
    $('#chooseCover').hidden = !(on && library[focused()].file);
    $('#less').hidden = !on;
    $('#browse').hidden = on || count() < 2;
    if (on) $('#less').focus({ preventScroll: true });
  }
  function pickDisc(i) {
    if (i !== focused()) {
      select(i);
      return;
    }
    expand(!detail);
  }
  function follow(global, previous) {
    if (!active || (previous !== undefined && collection[previous] !== viewed)) return;
    const local = library.indexOf(collection[global]);
    if (local !== -1 && !(index && titles[local]?.hidden)) select(local);
  }
  function step(d) {
    if (index) {
      const ids = titles.map((btn, i) => (btn.hidden ? -1 : i)).filter((i) => i >= 0);
      if (ids.length) select(ids[wrap(ids.indexOf(focused()) + d, ids.length)]);
    } else select(focused() + d);
  }
  function list() {
    names.replaceChildren();
    titles.length = 0;
    library.forEach((track, i) => {
      const b = document.createElement('button');
      b.className = 'name';
      b.style.animationDelay = Math.min(8, i) * 22 + 'ms';
      b.innerHTML = '<i>→</i><span></span>';
      b.lastElementChild.textContent = track.title;
      b.title = track.title + ' · ' + track.artist;
      b.onpointerenter = (e) => {
        if (e.pointerType === 'mouse' && !scrolling) {
          selection = i;
          caption();
        }
      };
      b.onfocus = () => {
        if (b.matches(':focus-visible')) {
          selection = i;
          caption();
        }
      };
      b.onclick = () => {
        select(i, true);
        view(false);
      };
      titles.push(b);
      names.appendChild(b);
    });
    filter();
  }
  function filter() {
    const term = query.value.toLowerCase().trim();
    const matches = titles.filter((b, i) => {
      b.hidden = !(library[i].title + ' ' + library[i].artist).toLowerCase().includes(term);
      return !b.hidden;
    });
    const first = matches[0];
    $('#matches').textContent = two(matches.length) + (matches.length === 1 ? ' track' : ' tracks');
    contents.classList.toggle('empty', !first);
    if (first && titles[focused()].hidden) select(titles.indexOf(first), true);
  }
  let scrolling;
  names.onscroll = () => {
    clearTimeout(scrolling);
    scrolling = setTimeout(() => (scrolling = 0), 130);
  };
  query.oninput = filter;
  query.onkeydown = (e) => {
    if (e.key === 'Enter' && !contents.classList.contains('empty')) view(false);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      step(e.key === 'ArrowDown' ? 1 : -1);
    }
  };
  function build() {
    if (!discs.length) {
      for (let k = 0; k < 7; k++) {
        const b = document.createElement('button');
        b.className = 'cd';
        b.innerHTML =
          '<div class="press"><img decoding="async" draggable="false" alt=""><i></i></div>' + sketches;
        b.onclick = (e) => {
          if (e.detail === 0) pickDisc(b.record);
        };
        discs.push(b);
        rack.appendChild(b);
      }
      for (let k = 0; k < 23; k++) {
        const img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        img.decoding = 'async';
        img.onclick = () => {
          select(img.record, true);
          view(false);
        };
        posters.push(img);
        $('#prints').appendChild(img);
      }
      const menu = $('#arrangements');
      layouts.forEach((name) => menu.add(new Option(name, name)));
      menu.selectedIndex = layout;
      menu.onchange = () => {
        layout = menu.selectedIndex;
        $('#layout span').textContent = layouts[layout];
      };
    }
    list();
    lastDrawing = null;
    for (const disc of discs) disc.record = null;
    posters.forEach((img) => (img.record = undefined));
  }
  function choose(next) {
    updatePosition();
    const song = viewed;
    query.value = '';
    names.scrollTop = 0;
    set = next;
    library = set.tracks;
    selection = position = goal = Math.max(0, library.indexOf(song));
    build();
    select(selection, true);
    caption(true);
  }
  function refresh(i) {
    const target = i === undefined ? viewed : collection[i];
    set = shelf.update(i === undefined ? set.id : 'Imports');
    if (i !== undefined) order.use(set);
    library = set.tracks;
    if (!active) return;
    if (i !== undefined) query.value = '';
    selection = position = goal = Math.max(0, library.indexOf(target));
    build();
    select(selection, true);
    caption(true);
  }
  function view(next) {
    const changed = index !== next;
    index = next;
    const route = index ? '#library/index' : '#library';
    if (active && location.hash !== route) history.replaceState(null, '', route);
    halt();
    goal = position = selection;
    expand(false);
    lastDrawing = null;
    root.classList.toggle('index', index);
    $('#discs').setAttribute('aria-pressed', String(!index));
    $('#indexView').setAttribute('aria-pressed', String(index));
    $('#carousel').hidden = index;
    contents.hidden = !index;
    if (!index) {
      curtain = reduced.matches ? 1 : 0;
      zoom = 0;
    }
    if (index) {
      query.value = '';
      shelf.mark();
      filter();
      titles[focused()]?.scrollIntoView({ block: 'nearest' });
      phase = 0;
      aim = 0;
      if (changed)
        posters.forEach((img) => {
          img.pose = null;
        });
    }
    if (changed) caption(true);
  }
  $('#indexView').onclick = () => view(true);
  $('#discs').onclick = () => view(false);
  $('#focusedArt').onclick = () => view(false);
  $('#less').onclick = () => expand(false);
  $('#take').onclick = () => audition(mix);
  $('#sample').onclick = () => audition(play);
  $('#browseNext').onclick = () => step(1);
  $('#browseBack').onclick = () => step(-1);
  $('#chooseCover').onclick = () => $('#coverFile').click();
  $('#coverFile').onchange = async (e) => {
    const track = library[focused()],
      file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !track.file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 16 * 1024 * 1024)
      return notify('Choose a JPG, PNG or WebP up to 16 MB.');
    const url = URL.createObjectURL(file),
      check = new Image();
    check.src = url;
    try {
      await check.decode();
    } catch {
      URL.revokeObjectURL(url);
      return notify('This image could not be loaded.');
    }
    if (track.cover?.startsWith('blob:')) URL.revokeObjectURL(track.cover);
    track.cover = url;
    refreshCover(track);
    refresh();
  };
  function page() {
    const asIndex = location.hash === '#library/index';
    const show = asIndex || location.hash === '#library';
    if (active === show) {
      if (show && index !== asIndex) view(asIndex);
      return;
    }
    active = show;
    root.hidden = !show;
    onPage(show);
    if (show) {
      lastFocus = document.activeElement;
      set = shelf.update(set.id);
      library = set.tracks;
      selection = position = goal = Math.max(0, library.indexOf(collection[getState().active]));
      query.value = '';
      viewed = undefined;
      build();
      view(asIndex);
      caption(true);
      if (lastFocus?.tagName === 'BUTTON')
        $(asIndex ? '#indexView' : '#discs').focus({ preventScroll: true });
    } else {
      $('#listEditor').close();
      halt();
      (lastFocus?.closest('button') || $('#tracks')).focus({ preventScroll: true });
    }
  }
  // A cover fills five horizontal strips, then folds back into the stage.
  // Reuse the selected print. The player's audio clock never stops.
  function unveil() {
    if (reduced.matches) return;
    const release = library[focused()];
    const cut = document.createElement('div');
    cut.className = 'shutter';
    cut.setAttribute('aria-hidden', 'true');
    const src = image(release);
    cut.style.backgroundColor = release.paper;
    for (let i = 0; i < 5; i++) {
      const strip = document.createElement('div');
      strip.style.setProperty('--line', i);
      const art = document.createElement('img');
      art.src = src;
      art.alt = '';
      strip.appendChild(art);
      cut.appendChild(strip);
    }
    const title = document.createElement('strong');
    title.textContent = release.title;
    cut.appendChild(title);
    $('#deck').appendChild(cut);
    setTimeout(() => cut.remove(), 990);
  }
  function close() {
    if (!active) return;
    history.replaceState(null, '', location.pathname + location.search);
    page();
  }
  function open() {
    if (!active) history.pushState(null, '', '#library');
    page();
  }
  $('#libBrand').onclick = $('#leave').onclick = close;
  window.addEventListener('hashchange', page);
  window.addEventListener('popstate', page);
  window.addEventListener('keydown', (e) => {
    if (
      !active ||
      $('#listEditor').open ||
      e.target.matches('select') ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey
    )
      return;
    if (e.key === 'Escape') {
      if (query.value && index) {
        query.value = '';
        filter();
      } else if (index) view(false);
      else if (detail) expand(false);
      else close();
      e.preventDefault();
      return;
    }
    if (e.target.closest('input')) return;
    if (
      e.key === 'ArrowRight' ||
      e.key === 'ArrowLeft' ||
      (index && ['ArrowUp', 'ArrowDown'].includes(e.key))
    ) {
      e.preventDefault();
      step(e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1);
    }
    if (e.code === 'Space' && !e.repeat && !e.target.matches('button:focus-visible')) {
      e.preventDefault();
      audition(play);
    }
  });
  const span = () => Math.max(150, Math.min(rack.clientWidth * 0.32, rack.clientHeight * 0.62));
  rack.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    if (e.pointerType === 'mouse') e.preventDefault();
    halt();
    rack.setPointerCapture(e.pointerId);
    drag = {
      x: e.clientX,
      y: e.clientY,
      at: e.timeStamp,
      start: position,
      last: position,
      dist: 0,
      record: e.target.closest('.cd')?.record,
    };
    rack.classList.add('grabbing');
  };
  rack.onpointermove = (e) => {
    if (!drag) return;
    const dx = drag.x - e.clientX,
      dy = e.clientY - drag.y;
    drag.dist = Math.max(drag.dist, Math.hypot(dx, dy));
    if (drag.dist < 5 || detail || count() < 2) return;
    position = drag.start + (dx + dy * 0.33) / span();
    const step = clamp(e.timeStamp - drag.at, 5, 65);
    velocity = 0.4 * velocity + 0.6 * clamp(((position - drag.last) * 1000) / step, -6, 6);
    drag.last = position;
    drag.at = e.timeStamp;
  };
  rack.onpointerup = (e) => {
    if (!drag) return;
    const { dist, record, at } = drag;
    rack.classList.remove('grabbing');
    drag = null;
    if (dist < 6 && record != null) pickDisc(record);
    else {
      if (e.timeStamp - at > 85) velocity = 0;
      coast = !reduced.matches;
      goal = Math.round(position + velocity * 0.16);
      if (!coast) position = goal;
    }
  };
  rack.onpointercancel = rack.onlostpointercapture = () => {
    if (!drag) return;
    halt();
    goal = Math.round(position);
    rack.classList.remove('grabbing');
  };
  $('#carousel').addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || detail || drag || count() < 2) return;
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;
      const now = performance.now(),
        coarse = e.deltaMode !== 0 || (Math.abs(delta) >= 95 && now - wheelAt > 120);
      coast = false;
      direct = false;
      if (coarse) goal = Math.round(goal) + Math.sign(delta);
      else goal += clamp(delta / 230, -0.7, 0.7);
      wheelAt = now;
    },
    { passive: false }
  );
  $('#gallery').onpointermove = (e) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    aim = clamp((e.clientX - bounds.left) / bounds.width - 0.5, -0.5, 0.5);
  };
  $('#gallery').onpointerleave = () => (aim = 0);
  // The same cover planes change position, size and rotation across each
  // arrangement. Interpolate in 3D so they never jump through a flat dissolve.
  function gallery(dt) {
    if (reduced.matches) dt = 0;
    phase += dt;
    tilt += (aim - tilt) * (1 - Math.exp(-dt * 6));
    const w = $('#prints').clientWidth,
      h = $('#prints').clientHeight;
    const s =
      layout === 1 ? Math.min(w * 0.78, h * (w > h * 1.45 ? 1.28 : 0.96)) : Math.min(w * 0.86, h * 0.91);
    const filtered = query.value.trim() ? titles.flatMap((b, k) => (b.hidden ? [] : [k])) : null;
    const total = filtered ? filtered.length : count();
    if (!total) return;
    const size = s * 0.46,
      num = Math.min(18, total);
    const centre = filtered ? filtered.indexOf(focused()) : focused();
    const drift = Math.sin(phase * 0.72) * 0.16 + tilt * 0.78;
    // Carry individual sleeves along a circular path as the selection
    // changes. Reuse the two farthest slots outside the visible stack.
    const cycle = Math.min(total, posters.length);
    for (const [slot, plane] of posters.entries()) {
      if (slot >= cycle) {
        plane.style.visibility = 'hidden';
        plane.pose = null;
        continue;
      }
      const offset = wrap(slot - centre + Math.floor(cycle / 2), cycle) - Math.floor(cycle / 2);
      const i = Math.abs(offset) * 2 - (offset > 0 ? 1 : 0);
      const record = filtered
        ? filtered[wrap(centre + offset, filtered.length)]
        : wrap(centre + offset, count());
      if (record !== plane.record) {
        plane.record = record;
        setArt(plane, library[record]);
        if (!reduced.matches && plane.pose) {
          plane.pose[1] += s * 0.055;
          plane.pose[3] += 13;
        }
      }
      let x = 0,
        y = 0,
        z = 0,
        rx = 0,
        ry = 0,
        rz = 0,
        k = 1,
        alpha = 1;
      const a = (2 * Math.PI * offset) / num + drift * 0.82;
      if (total === 1) {
        alpha = i === 0 ? 1 : 0;
        k = 1.32;
        ry = drift * 22;
        rz = -5;
      } else if (layout === 0) {
        x = 0.47 * Math.sin(a);
        z = i === 0 ? 0.45 : 0.32 * Math.cos(a);
        y = 0.19 * Math.cos(a) + 0.064 * Math.sin(a) + 0.048;
        rx = -13 + 41 * Math.max(0, -Math.cos(a));
        ry = i === 0 ? -8 + 12 * drift : 72 * Math.sin(a) - 31;
        rz = -4 * Math.cos(a);
        k = 0.52 + 0.1 * Math.cos(a) + (i === 0 ? 0.06 : 0);
        if (i >= num) {
          // A few open jackets lift above the spinning rack.
          const n = i - num;
          x = (n - 2) * 0.175;
          y = -0.344 + 0.067 * Math.cos(n + phase * 1.5);
          z = -0.19;
          rx = 57 + 11 * Math.sin(n + phase);
          ry = 12;
          rz = 12 * Math.sin(n + phase);
          k = 0.37;
        }
      } else if (layout === 1) {
        const cols = total <= 4 ? 2 : total <= 9 ? 3 : 5;
        const visible = Math.min(total, cols * 3);
        const slot = offset + Math.floor(visible / 2);
        const row = Math.floor(slot / cols);
        const n = Math.min(cols, visible - row * cols);
        const col = slot - row * cols - (n - 1) / 2;
        const dy = row - (Math.ceil(visible / cols) - 1) / 2;
        const gap = cols === 5 ? 0.244 : cols === 3 ? 0.342 : 0.43;
        x = gap * (col + dy * 0.38) + drift * 0.18;
        y = gap * (0.88 * dy - 0.29 * col) + Math.cos(phase) * 0.012;
        z = y * 0.25 + (i === 0 ? 0.044 : 0);
        rx = 29;
        ry = 12;
        rz = -17;
        k = gap * (i === 0 ? 2.15 : 1.94);
        alpha = slot >= 0 && slot < visible ? 1 : 0;
      } else if (layout === 2) {
        y = 0.457 * clamp(offset, -2, 2);
        rx = -clamp(offset, -1, 1) * 47 + drift * 18;
        z = -0.16 * Math.abs(offset);
        ry = drift * 13;
        k = 1.12;
        alpha = i < 3 ? 1 : 0;
      } else if (layout === 3) {
        const b = i * 2.39996 + drift * 1.3;
        x = Math.sin(b) * 0.107 * Math.sqrt(i);
        y = Math.cos(b) * 0.108 * Math.sqrt(i);
        z = i === 0 ? 0.16 : -(i % 6) * 0.06;
        k = i === 0 ? 0.87 : 0.45 - i * 0.015;
        rz = 12 * Math.sin(i);
        ry = i === 0 ? tilt * 18 : -12 * Math.sin(i);
      } else {
        const n = i % 2 ? 1 : -1;
        x = n * i * 0.026 + drift * 0.23;
        y = -i * 0.019 + 0.022 * Math.sin(i + phase);
        z = 0.12 - i * 0.05;
        rz = n * i * 4 + drift * 20;
        ry = tilt * 21;
        rx = -6;
        k = 1.14;
        alpha = i < 7 ? 1 : 0;
      }
      const target = [x * s, y * s, z * s, rx, ry, rz, k, alpha];
      plane.pose ??= [x * s * 0.16, y * s * 0.1 + 60, -100, 6, 82, offset * 1.4, 0.47, 0];
      const p = plane.pose;
      const step = reduced.matches ? 1 : 1 - Math.exp(-dt * (9 - i * 0.16));
      for (let j = 0; j < p.length; j++) p[j] += (target[j] - p[j]) * step;
      if (p[7] < 0.002 && alpha === 0) {
        plane.style.visibility = 'hidden';
        continue;
      }
      plane.style.visibility = 'visible';
      plane.style.pointerEvents = alpha ? 'auto' : 'none';
      plane.style.width = size + 'px';
      plane.style.opacity = p[7];
      plane.style.transform =
        'translate3d(' +
        p[0] +
        'px,' +
        p[1] +
        'px,' +
        p[2] +
        'px) translate(-50%,-50%) rotateX(' +
        p[3] +
        'deg) rotateY(' +
        p[4] +
        'deg) rotateZ(' +
        p[5] +
        'deg) scale(' +
        p[6] +
        ')';
    }
  }
  let lastDrawing;
  function draw(t) {
    if (!active) return;
    const dt = clamp((t - prev) / 1000, 0.001, 0.06);
    prev = t;
    light.draw(t, {
      levels,
      playing: getState().playing,
      reduced: reduced.matches,
      zoom,
      drag: index ? 0 : clamp((position - goal) * 0.3, -1, 1),
    });
    if (index) {
      lastDrawing = null;
      gallery(dt);
      return;
    }
    const reducedMotion = reduced.matches;
    if (!drag) {
      if (coast) {
        const loss = Math.exp(-dt * 6.25);
        position += (velocity * (1 - loss)) / 6.25;
        velocity *= loss;
        coast = Math.abs(velocity) > 0.48;
      } else {
        if (t - wheelAt > 100) goal = Math.round(goal);
        position += (goal - position) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 12.6));
        if (Math.abs(position - goal) < 0.00025) position = goal;
      }
    }
    if (!direct && Math.round(position) !== selection) {
      selection = Math.round(position);
      caption();
    }
    zoom += ((detail ? 1 : 0) - zoom) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 9.8));
    curtain = Math.min(1, curtain + dt / 0.74);
    const w = rack.clientWidth,
      h = rack.clientHeight,
      compact = w < 710 && h > w * 0.73;
    // Use the vertical space left below the title for the artwork on
    // narrow screens. Leave room for two title lines and a change-cover link.
    const small = h < 610;
    const size = compact
      ? Math.min(w * 0.74, h * (small ? 0.47 : 0.53))
      : Math.min(w * 0.343, h * 0.646);
    const home = compact ? (small ? 0.585 : 0.546) : 0.5;
    const anchor = Math.round(position);
    // A parked set of discs can stay on the compositor. No need to keep
    // rewriting DOM transforms or accessible labels while the deck plays.
    if (Math.abs(zoom - (detail ? 1 : 0)) < 0.0001) zoom = detail ? 1 : 0;
    const z = zoom;
    const drawing = [w, h, position, goal, z, curtain, velocity, detail];
    if (lastDrawing && drawing.every((v, k) => v === lastDrawing[k])) return;
    lastDrawing = drawing;
    for (const [slot, b] of discs.entries()) {
      // Pool the elements by record number so CSS, hover, and button focus
      // stay attached to the same object as it crosses the selection line.
      const offset = wrap(slot - anchor + 3, discs.length) - 3;
      const d = offset + anchor - position;
      const i = wrap(anchor + offset, count());
      const distance = Math.abs(d);
      const central = offset === 0;
      const enter = 1 - (1 - clamp((curtain - 0.063 * Math.abs(offset)) / 0.73, 0, 1)) ** 3;
      // Each short playlist gets one visible disc per song. The half-open
      // interval breaks ties for even lengths as the carousel wraps.
      const unique = d > -count() / 2 && d <= count() / 2;
      const opacity = (unique ? enter : 0) * (central ? 1 : 1 - z) * clamp((3.3 - distance) * 2, 0, 1);
      if (opacity < 0.001) {
        b.style.visibility = 'hidden';
        b.tabIndex = -1;
        b.classList.remove('central');
        continue;
      }
      if (b.record !== i) {
        b.record = i;
        setArt(b.querySelector('img'), library[i]);
        b.title = library[i].title;
      }
      const x =
        w * 0.5 + size * (0.934 * d + 0.064 * d * d) * (1 + z * 0.84) + (compact ? 0 : z * 0.205 * w);
      const y =
        h * home -
        size * (0.303 * d + 0.038 * d * d) +
        (compact ? 0 : clamp(-d, 0, 1) * size * (h < 520 ? 0.192 : 0.116)) +
        size * 0.27 * (1 - enter) +
        (compact ? z * h * (small ? 0.027 : 0.036) : 0);
      const scale = clamp(1 + 0.148 * d, 0.5, 1.44) + 0.12 * z;
      const turn =
        Math.max(0, 1 - distance * 1.7) ** 2 *
        Math.min(1, Math.abs(velocity) * 0.17 + Math.abs(position - goal) * 0.32);
      const pitch = -12 + z * 11,
        yaw = 16 - d * 4 + turn * 64 + (1 - enter) * 76 + Math.sin(z * Math.PI) * 59;
      const roll = (1 - enter) * 30 - 3 - 4 * d + clamp((position - goal) * 22, -25, 25);
      b.style.visibility = 'visible';
      b.classList.toggle('central', central);
      b.tabIndex = central ? 0 : -1;
      b.setAttribute(
        'aria-label',
        (central ? (detail ? 'Return from ' : 'Details for ') : 'Browse ') + library[i].title
      );
      b.style.opacity = opacity;
      b.style.zIndex = central ? 10 : String(5 + offset);
      b.style.width = size + 'px';
      b.style.transform =
        'translate3d(' +
        x +
        'px,' +
        y +
        'px,0) translate(-50%,-50%) perspective(' +
        size * 4 +
        'px) scale(' +
        scale +
        ') skewY(' +
        (-7 + z * 7) +
        'deg) rotateX(' +
        pitch +
        'deg) rotateY(' +
        yaw +
        'deg) rotateZ(' +
        roll +
        'deg)';
    }
  }
  page();
  return { sync, refresh, select: follow, draw, open, close, unveil };
}
