import { deckTheme } from './paper.js';
import { crate } from './crate.js';
import { playOrder, trackKey } from './playlists.js';
import { papers } from './music/prints/papers.js';
import { night } from './music/night/tracks.js';
import { day } from './music/day/tracks.js';
import { printURL } from './covers.js';
import { readArtwork } from './artwork.js';
import { catalog } from './catalog.js';
import { makeExpression } from './expression.js';
import { banks, controls, fingers, icon, tips } from './performance.js';
import { Deck } from './audio.js';
import { sleeve } from './sleeve.js';
import { trackScore } from './score.js';
import { makeStage } from './visual.js';
import { updateWavePush } from './concert.js';
import { makeLayers, advanceLayers } from './layers.js';
import { columns, makeResonance } from './resonance.js';
import { Hands } from './hands.js';
import { colorDesk } from './colors.js';
const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)];
const limit = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const clock = (n) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
const num = (i) => String(i).padStart(2, '0');
const library = [
  {
    title: 'Prism Rush',
    url: 'prism.m4a',
    bpm: 128,
    ink: '#d7fc42',
    paper: '#003bff',
  },
  {
    title: 'Undertow',
    url: 'undertow.m4a',
    bpm: 88,
    ink: '#ff9163',
    paper: '#e4ff00',
  },
  {
    title: 'After Hours',
    url: 'after.m4a',
    bpm: 140,
    ink: '#f9b4ff',
    paper: '#ff5a00',
  },
  ...crate,
  ...[...night, ...day].map(track => ({
    ...track,
    cover: './music/prints/' + track.url.split('/').pop().replace('.m4a', '.webp'),
    ink: deckTheme(papers[track.url]).flare,
    paper: papers[track.url],
  })),
];
const order = playOrder(library);
let libraryPaper = library[0].paper, libraryInk = deckTheme(libraryPaper).ink;
const runningTimes = [38, 44, 34, 159, 274, 156, 148, 96, 150];
library.forEach((track, i) => {
  track.cover ||= printURL(track);
  track.artist ||= 'SWAY';
  track.duration ??= runningTimes[i];
  track.visual = trackScore(track);
});
let theme = deckTheme(library[0].paper);
const expression = makeExpression();
let browsing = false,
  browserView,
  following = true,
  fingerPads = true,
  accompany = true,
  flowText = '';
const deck = new Deck(),
  drawer = $('#drawer'),
  alertBox = $('#toast');
let active = 0,
  wanted = 0,
  ticket = 0,
  pending = null,
  live = false,
  toastTimer,
  tipTimer,
  stage,
  art,
  colorSet,
  volume = 0.72;
let incoming = false,
  playingWanted = false;
let transitionTimer;
function discTransition() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !art) return;
  clearTimeout(transitionTimer);
  const cover = $('#cover');
  cover.classList.add('changing');
  cover.hidden = false;
  cover.getAnimations().forEach((a) => a.cancel());
  cover.animate(
    [
      { opacity: 0, transform: 'scale(.8)' },
      { opacity: 1, offset: 0.24 },
      { opacity: 1, offset: 0.7 },
      { opacity: 0, transform: 'scale(1.25)' },
    ],
    { duration: 1160, easing: 'ease-in-out' }
  );
  transitionTimer = setTimeout(() => {
    cover.classList.remove('changing');
    cover.hidden = live;
  }, 1150);
}
const fx = { open: 1, turn: 0.5, volume, scratch: 0, drums: [null, null] };
let anchors = [],
  scratchTimer,
  hover = null,
  handLevel = 1,
  cameraState = 'off';
function notify(msg) {
  alertBox.textContent = msg;
  alertBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (alertBox.hidden = true), 3900);
}
function tip(msg) {
  $('#tip').textContent = msg;
  $('#tip').classList.remove('hide');
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => $('#tip').classList.add('hide'), 5100);
}
function setIcon(button, name, label) {
  button.querySelector('use').setAttribute('href', '#' + name);
  button.setAttribute('aria-label', label);
  button.title = label;
}
function sync() {
  setIcon($('#playToggle'), deck.playing ? 'pause' : 'play', deck.playing ? 'Pause' : 'Play');
  $('#playToggle').classList.toggle('working', incoming);
  if (!deck.playing) releaseCameraFX();
  browserView?.sync();
}
let handTones = [];
let nextColor = colorDesk((set) => {
  handTones = set.slice(2, 4).map((hex, i) => {
    const rgb = hex
      .slice(1)
      .match(/../g)
      .map((x) => Math.round(120 + parseInt(x, 16) * 0.53));
    const color = 'rgb(' + rgb.join(',') + ')';
    document.documentElement.style.setProperty(i ? '--right-hand' : '--left-hand', color);
    return color;
  });
  colorSet = set;
  stage?.colors(set);
});
try {
  art = sleeve($('#sleeve'), library[0], applyPaper);
} catch {
  $('#backup').hidden = false;
  $('#sleeve').hidden = true;
}
function updateBrowserColor() {
  $('meta[name=theme-color]').content = browsing ? libraryPaper : live ? '#040307' : library[active].paper;
}
function applyPaper(track) {
  if (library[active] !== track) return;
  theme = deckTheme(track.paper);
  const style = document.documentElement.style;
  style.setProperty('--paper', track.paper);
  style.setProperty('--ink', theme.ink);
  style.setProperty('--action', theme.action);
  style.setProperty('--label', theme.label);
  style.setProperty('--acid', track.ink);
  updateBrowserColor();
}
function refreshCover(track) {
  if (track === library[active]) {
    art?.refresh(track);
    $('#backup i').style.background = track.cover ? 'center/cover url("' + track.cover + '")' : track.ink;
  }
}
function updatePosition() {
  const track = library[active], queue = order.current(track);
  $('#meta').textContent =
    (track.bpm ? track.bpm + ' BPM  ·  ' : '') + num(queue.indexOf(track) + 1) + ' / ' + num(queue.length);
}
function repaint() {
  const track = library[active];
  $('#trackname').textContent = track.title;
  $('#info').title = track.title;
  updatePosition();
  $('#duration').textContent = clock(Math.round(deck.duration));
  $('#num').textContent = library.length;
  applyPaper(track);
  refreshCover(track);
  $('#elapsed').textContent = '0:00';
  $('#seek').value = 0;
  nextColor(track.visual.color);
  sync();
}
async function unlock() {
  try {
    await deck.unlock();
    return true;
  } catch {
    notify('Audio is blocked. Allow playback in your browser.');
    return false;
  }
}
async function loadSong(index, play, direction = 1) {
  const myTicket = ++ticket;
  const track = library[index];
  wanted = index;
  incoming = true;
  playingWanted = play;
  sync();
  const ready = play ? unlock() : null;
  try {
    let data;
    if (track.file) data = await track.file.arrayBuffer();
    else {
      const res = await fetch('./music/' + track.url);
      if (!res.ok) throw new Error('Track unavailable');
      data = await res.arrayBuffer();
    }
    if (myTicket !== ticket) return;
    const meta = await deck.load(data, track.file ? null : track.bpm);
    if (myTicket !== ticket) return;
    releaseCameraFX();
    Object.assign(track, meta, { bpm: track.bpm || meta.bpm });
    track.visual = trackScore(track);
    if (index !== active) {
      art?.change(track, direction);
      if (live && !browsing) discTransition();
    }
    active = index;
    fx.drums.fill(null);
    clearTimeout(scratchTimer);
    fx.scratch = 0;
    const mayPlay = !ready || (await ready);
    if (myTicket !== ticket) return;
    if (playingWanted && mayPlay) deck.play();
    incoming = false;
    repaint();
    return true;
  } catch (error) {
    if (myTicket !== ticket) return;
    incoming = false;
    wanted = active;
    playingWanted = deck.playing;
    sync();
    notify(
      error.message === 'This audio is silent.'
        ? error.message
        : 'Could not read this track. Try another MP3, WAV or M4A.'
    );
    if (track.file && !track.duration) {
      library.splice(index, 1);
      if (index < active) {
        active--;
        wanted = active;
      }
      $('#num').textContent = library.length;
    }
    browserView?.refresh();
    if (deck.duration) repaint();
    return false;
  }
}
function pickSong(index, play = true, direction = 1) {
  pending = loadSong(index, play, direction);
  return pending;
}
function skip(d) {
  const next = order.step(wanted, d);
  browserView?.select(next);
  pickSong(next, playingWanted || deck.playing, d);
}
async function toggle() {
  if (deck.playing && !incoming) {
    deck.pause();
    playingWanted = false;
    sync();
    return;
  }
  const allowed = unlock();
  if (incoming) {
    playingWanted = !playingWanted;
    await pending;
  } else if (!deck.duration) {
    return pickSong(active, true);
  } else playingWanted = true;
  if ((await allowed) && playingWanted && !incoming) deck.play();
  sync();
}
all('.next').forEach((b) => (b.onclick = () => skip(1)));
all('.prev').forEach((b) => (b.onclick = () => skip(-1)));
$('#playToggle').onclick = toggle;
deck.onended = () => {
  if (incoming) return;
  const next = order.step(active, 1);
  browserView?.select(next, active);
  pickSong(next, true);
};
function fill(slider) {
  slider.style.setProperty('--pct', (100 * (slider.value - slider.min)) / (slider.max - slider.min) + '%');
}
function setVolume(v) {
  fx.volume = v;
  if (v > 0) volume = v;
  deck.setFX({ volume: v * handLevel });
  $('#volume').value = Math.round(v * 100);
  fill($('#volume'));
  setIcon($('#muteToggle'), v === 0 ? 'mute' : 'vol', v === 0 ? 'Unmute' : 'Mute');
}
setVolume(volume);
$('#volume').oninput = (e) => setVolume(+e.target.value / 100);
$('#muteToggle').onclick = () => setVolume(fx.volume ? 0 : volume);
$('#seek').oninput = (e) => {
  if (!incoming) deck.seek((+e.target.value * deck.duration) / 1000);
};
const wave = $('#signal'),
  pen = wave.getContext('2d');
function timeline() {
  if (!deck.duration) return;
  const track = library[active],
    pos = deck.time(),
    progress = pos / deck.duration;
  const w = wave.clientWidth,
    h = wave.clientHeight,
    r = Math.min(2, devicePixelRatio || 1);
  if (!w || !h) return;
  if (wave.width !== Math.round(w * r) || wave.height !== Math.round(h * r)) {
    wave.width = Math.round(w * r);
    wave.height = Math.round(h * r);
    pen.setTransform(r, 0, 0, r, 0, 0);
  }
  pen.clearRect(0, 0, w, h);
  const peak = track.waveform || [];
  const count = Math.min(120, Math.floor(w / 3));
  const dx = w / count;
  const ink = browsing ? libraryInk : live ? '#fff' : theme.ink;
  pen.fillStyle = ink;
  for (let j = 0; j < count; j++) {
    const mag = Math.max(...peak.slice(Math.floor((j * 120) / count), Math.floor(((j + 1) * 120) / count)));
    const bh = Math.max(2, Math.round(h * 0.87 * mag));
    pen.globalAlpha = j / count <= progress ? 1 : live && !browsing ? 0.45 : 0.54;
    pen.fillRect(Math.round(dx * j), 0.5 * (h - bh), Math.max(1, Math.round(dx * 0.55)), bh);
  }
  pen.globalAlpha = 1;
  pen.fillStyle = browsing ? ink : live ? colorSet[2] : theme.action;
  pen.fillRect(progress * (w - 3), 0, 3, h);
  $('#elapsed').textContent = clock(pos);
  $('#seek').value = Math.round(progress * 1000);
  $('#seek').setAttribute('aria-valuetext', clock(pos) + ' of ' + clock(Math.round(deck.duration)));
}
function modal(id, title) {
  if (live && sensed) releaseCameraFX();
  for (const section of all('#drawer section')) section.hidden = section.id !== id;
  drawer.classList.toggle('colorPicker', id === 'swatches');
  $('#title').textContent = title;
  drawer.showModal();
  drawer.scrollTop = 0;
}
$('#colors').onclick = () => modal('swatches', 'Colors');
$('#closeDialog').onclick = $('#gotIt').onclick = () => drawer.close();
drawer.addEventListener('click', (e) => {
  if (e.target === drawer && e.clientX < drawer.getBoundingClientRect().left) drawer.close();
});
const movements = [
  [
    'M3 24h5m5-9v18m7-25v32m7-27v22m7-16v10m7-7v4',
    'Flow',
    'With Auto accompaniment on, slide an open palm steadily sideways for half a second. Its height selects one of five notes if the song has a clear key. Bounce straight up and down in time for soft percussion. Turn it off to play just the track and your effects.',
    'Flow follows movement on camera. Without a camera, drag across the stage, tap pads or use the keys below.',
  ],

  [
    'M5 24H43M14 15L5 24L14 33M34 15L43 24L34 33M24 6V42',
    'Stereo & drums',
    'Begin with both palms at a comfortable distance. Move closer to raise just that channel. Punch forward for a left kick or a right snare. Pull back to play the next hit.',
    'Slide the left or right channel to adjust its level. Double-click to center. Tap Kick or Snare, or play S and K while the track runs.',
  ],
  [
    'M5 24A12 12 0 1 0 29 24A12 12 0 1 0 5 24 M19 24A12 12 0 1 0 43 24A12 12 0 1 0 19 24',
    'Fusion',
    'Bring both palms close or meet your index fingertips to merge the particles. Pull apart to release.',
    'Hold F or tap Fuse to merge the two sides. Tap again to release.',
  ],
  [
    'M4 24H11L15 10L21 37L26 14L32 33L36 24H44',
    'Grab & release',
    'Make a fist on the right to repeat half a beat. Open to jump back into the live track. A left fist sustains the echo. Keep both hands in view to combine effects.',
    'Hold L to loop half a beat. Add A to sustain the echo. Let go to return to the running track. Use B to hide or show the pads.',
  ],
  [
    'M6 29 C9 16 19 11 27 8 M8 30 C17 39 30 42 41 31 M25 7l4 5m-5 30 5-5 M17 21L37 15M17 25L37 31 M35 18l4-4-6-1M36 28l4 4-6 1',
    'Filter',
    'Touch your thumb to your index finger away from your palm to keep the bass and flood the screen with color. Open to bring the highs back. With two hands, use the one on screen right.',
    'Drag vertically on the stage. Pull down for bass and a full color wash. Lift up to bring back the highs.',
  ],
  [
    'M11 22a15 15 0 0 1 28-6M32 15l8 3 1-9M37 27a15 15 0 0 1-28 5M17 33l-9-3-1 9M18 24h12M24 18v12',
    'Echo',
    'Tilt an open palm and hold briefly for echo. With two hands, use your left hand for echo and pinch it to lower the volume.',
    'Slide Echo in either direction. Left darkens the sound, right cuts the bass. Return to the center to clear it.',
  ],
  [
    'M4 24H44M11 17l-7 7 7 7M37 17l7 7-7 7M20 11v26M25 7v34M30 15v18',
    'Waves & scratch',
    'Move a palm left or right to stretch the waves on that side. Center it to balance them. Sweep an open palm quickly to scratch. With both hands, use the right one to scratch.',
    'Drag to the left or right to stretch that half of the wave. Flick sideways to scratch. Release to reset.',
  ],
];
$('#accompany').onclick = () => {
  accompany = !accompany;
  $('#accompany').setAttribute('aria-pressed', String(accompany));
};
$('#fingerPads').onclick = () => {
  fingerPads = !fingerPads;
  $('#fingerPads').setAttribute('aria-pressed', String(fingerPads));
};
function flowTip() {
  return fingerPads
    ? 'Lift to brighten · Lower for warmth · Center to reset'
    : 'Lift to brighten · Lower for warmth · Finger FX off';
}
function showGuide(useHands) {
  $('#handMotion').hidden = !useHands;
  $('#handHelp').classList.toggle('active', useHands);
  $('#mouseHelp').classList.toggle('active', !useHands);
  $('#instructions').innerHTML = movements
    .map(
      ([d, name, hand, mouse]) =>
        '<div class="how"><svg viewBox="0 0 48 48"><path d="' +
        d +
        '"/></svg><div><h3>' +
        name +
        '</h3><p>' +
        (useHands ? hand : mouse) +
        '</p></div></div>'
    )
    .join('');
  const chart = fingers
    .map(
      (f, i) =>
        '<div class="lesson"><b>' +
        icon(i) +
        ' ' +
        f[0].toUpperCase() +
        f.slice(1) +
        '</b>' +
        banks.map((b) => '<span><kbd>' + b.keys[i] + '</kbd>' + b.names[i] + '</span>').join('') +
        '</div>'
    )
    .join('');
  $('#instructions').insertAdjacentHTML(
    'afterbegin',
    '<h3>' +
      (useHands ? 'Layer your fingers' : 'Stack effects') +
      '</h3><p>' +
      (useHands
        ? 'With finger FX on, hold up to three fingers still for half a second. When the ring fills, the effect kicks in. Open your palm to clear it. Switch to Manual for instant pads.'
        : 'Hold Q and W to bend the echo rings with the wave. Tap up to three pads on each side. Tap a lit pad again to remove it. Fists play alone on their side.') +
      '</p><div class="lesson"><b>Gesture</b><span>Left · Tone</span><span>Right · Beat</span></div>' +
      chart
  );
  $('#privacy').textContent = useHands
    ? 'Select Start mixing, then Enable camera. Hand tracking runs on your device. No video is saved.'
    : 'Use Space to play or pause, ← and → to change tracks, and Esc to go back to the decks.';
}
$('#guide').onclick = () => {
  showGuide(true);
  modal('help', 'How to play');
};
$('#handHelp').onclick = () => showGuide(true);
$('#mouseHelp').onclick = () => showGuide(false);
function addFiles(files) {
  const added = [...files].filter(
    (f) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|mp4|aac|ogg|flac|webm)$/i.test(f.name)
  );
  if (!added.length) {
    notify('Choose a music file such as MP3, WAV or M4A.');
    return;
  }
  const known = new Map(library.map((track, i) => [trackKey(track), i]));
  for (const file of added) {
    const key = trackKey({ file });
    if (known.has(key)) continue;
    known.set(key, library.length);
    const { ink, paper } = library[library.length % 3];
    const track = {
      file,
      title: file.name.replace(/\.[^.]+$/, '') || file.name,
      artist: 'Local file',
      ink,
      paper,
    };
    library.push(track);
    readArtwork(file)
      .then(({ title, artist, cover }) => {
        if (!library.includes(track)) return;
        if (title) track.title = title;
        if (artist) track.artist = artist;
        if (cover && !track.cover) track.cover = URL.createObjectURL(cover);
        if (library[active] === track) {
          $('#trackname').textContent = $('#info').title = track.title;
          refreshCover(track);
        }
        browserView.refresh();
      })
      .catch(() => {}); // A malformed tag never blocks playback.
  }
  $('#num').textContent = library.length;
  const start = known.get(trackKey({ file: added[0] }));
  browserView.refresh(start);
  pickSong(start, true);
}
all('.import').forEach(
  (btn) =>
    (btn.onclick = () => {
      drawer.close();
      $('#pick').click();
    })
);
$('#pick').onchange = (e) => {
  if (e.target.files.length) addFiles(e.target.files);
  e.target.value = '';
};
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (e.dataTransfer.types.includes('Files')) {
    dragDepth++;
    $('#drop').hidden = false;
  }
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $('#drop').hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop').hidden = true;
  drawer.close();
  addFiles(e.dataTransfer.files);
});
const record = $('#record');
let dragFrom;
record.onpointerdown = (e) => {
  dragFrom = e.clientX;
  record.setPointerCapture(e.pointerId);
};
record.onpointermove = (e) => {
  if (dragFrom !== undefined) art?.drag(limit((e.clientX - dragFrom) / record.clientWidth, -0.7, 0.7));
  else art?.move(e.clientX / innerWidth - 0.72, e.clientY / innerHeight - 0.42);
};
record.onpointerleave = () => art?.move(0, 0);
record.onpointerup = (e) => {
  const dist = e.clientX - dragFrom;
  dragFrom = undefined;
  art?.drag(0);
  if (Math.abs(dist) > Math.min(45, record.clientWidth * 0.12)) skip(dist < 0 ? 1 : -1);
  else if (Math.abs(dist) < 6) toggle();
};
record.onpointercancel = () => {
  dragFrom = undefined;
  art?.drag(0);
};

function applyFX(open, turn) {
  fx.open = limit(open);
  fx.turn = limit(turn);
  deck.setFX({ ...fx, volume: fx.volume * handLevel });
  const a = $('#open'),
    b = $('#turn');
  a.value = Math.round(fx.open * 100);
  b.value = Math.round(fx.turn * 200 - 100);
  fill(a);
  fill(b);
  $('output[for=open]').value = a.value;
  $('output[for=turn]').value = Math.abs(+b.value);
}
function stopScratch() {
  clearTimeout(scratchTimer);
  fx.scratch = 0;
  deck.release();
}
function scratch(speed) {
  if (incoming || !deck.playing) return;
  fx.scratch = limit(speed, -3, 3);
  deck.scratch(fx.scratch);
  clearTimeout(scratchTimer);
  scratchTimer = setTimeout(stopScratch, 120);
}
let sensorTimer,
  lastWaveAt = -Infinity,
  sensed = false;
const controller = controls(
  $('#performance'),
  () => live && !drawer.open && !browsing,
  (state) => {
    fx.live = state;
    deck.perform(state);
  },
  (side, strength) => {
    if (incoming) return false;
    if (!deck.strike(side, strength)) {
      if (!deck.playing) notify('Press Play to add drums.');
      return false;
    }
    fx.drums[side === 'left' ? 0 : 1] = { at: performance.now(), strength };
    return true;
  }
);
function updateFlow(note) {
  const label = !following
    ? 'Manual'
    : !note
      ? 'Flow'
      : note.mood[0].toUpperCase() +
        note.mood.slice(1) +
        (note.mood === 'glide' && deck.glideLane >= 0
          ? ' · ' + (deck.glideLane + 1) + '/5'
          : note.tempo && note.confidence >= 0.55 ? ' · ' + Math.round(note.tempo) : '');
  if (label === flowText) return;
  flowText = label;
  $('#follow span').textContent = label;
  $('#follow').title = !following
    ? 'Enable Flow accompaniment'
    : note
      ? note.mood === 'wave' || note.mood === 'roll'
        ? 'Flow · bending the track with your hand. Switch to manual'
        : note.mood === 'glide' ? 'Flow · note from low to high. Switch to manual'
        : 'Flow · estimated movement tempo. Switch to manual'
      : 'Flow · draw a wave or roll your wrist. Switch to manual';
}
function resetFlow() {
  expression.reset();
  $('#toneReadout').hidden = true;
  deck.shade(0);
  fx.wave = null;
  lastWaveAt = -Infinity;
  deck.wave(null);
  deck.conduct(null);
  updateFlow(null);
}
$('#follow').onclick = () => {
  following = !following;
  $('#follow').setAttribute('aria-pressed', String(following));
  releaseCameraFX();
  tip(
    following
      ? cameraState === 'on'
        ? flowTip()
        : 'Enable camera to play along with Flow'
      : 'Manual · Your finger effects and drum hits only'
  );
};
function resetFX() {
  resetFlow();
  clearTimeout(sensorTimer);
  sensed = false;
  fx.drums.fill(null);
  controller.clear();
  handLevel = 1;
  stopScratch();
  applyFX(1, 0.5);
  anchors = [];
}
$('#open').oninput = (e) => applyFX(+e.target.value / 100, fx.turn);
$('#turn').oninput = (e) => applyFX(fx.open, (100 + +e.target.value) / 200);
$('#reset').onclick = resetFX;
resetFX();
window.addEventListener('blur', () => {
  if (live) resetFX();
});

const pad = $('#stage');
function coords(e) {
  return {
    x: limit(e.clientX / pad.clientWidth),
    y: limit(e.clientY / pad.clientHeight),
    t: performance.now(),
  };
}
pad.onpointerdown = (e) => {
  pad.setPointerCapture(e.pointerId);
  releaseCameraFX();
  hover = { ...coords(e), mode: null };
  hover.start = { ...hover };
  $('#tip').classList.add('hide');
};
pad.onpointermove = (e) => {
  if (!hover) return;
  const p = coords(e),
    origin = hover.start,
    dx = p.x - origin.x,
    dy = p.y - origin.y;
  const step = Math.max(6, p.t - hover.t);
  let mode = hover.mode;
  if (!mode && Math.abs(dx) + Math.abs(dy) > 0.013) mode = Math.abs(dx) > Math.abs(dy) ? 'scratch' : 'filter';
  if (mode === 'scratch') {
    anchors = [{ palmX: p.x }];
    scratch(((p.x - hover.x) * 1650) / step);
  }
  if (mode === 'filter') {
    applyFX(1 - (p.y - 0.17) / 0.65, fx.turn);
    anchors = [{ filterY: p.y }];
  }
  hover = { ...p, start: origin, mode };
};
pad.onpointerup =
  pad.onpointercancel =
  pad.onlostpointercapture =
    () => {
      hover = null;
      stopScratch();
      anchors = [];
    };
const cameraBox = $('#cameraPreview'),
  feed = $('#feed'),
  bones = $('#bones'),
  trace = bones.getContext('2d');
// A fixed five-tick scale and a neutral line stay in camera coordinates,
// so a player can repeat a sound even if they cross to the other side.
function drawTone(w, h, hand, db) {
  const readout = $('#toneReadout');
  readout.hidden = !hand;
  if (!hand) return;
  const label = Math.abs(db) < 0.1 ? 'Neutral' : (db > 0 ? 'Bright +' : 'Warm ') + db.toFixed(1) + ' dB';
  if (readout.textContent !== label) readout.textContent = label;
  trace.save();
  trace.lineCap = 'round';
  trace.strokeStyle = '#ffffff85';
  trace.lineWidth = w * 0.003;
  trace.setLineDash([w * 0.011, w * 0.013]);
  trace.beginPath();
  trace.moveTo(0,h/2);
  trace.lineTo(w * 0.90,h/2);
  trace.stroke();
  trace.setLineDash([]);
  trace.shadowColor = '#08070b';
  trace.shadowBlur = w * 0.008;
  trace.strokeStyle = '#fff';
  trace.lineWidth = w * 0.005;
  trace.beginPath();
  for (let i = -2; i <= 2; i++) {
    const y = h * (0.5 + i * 0.152);
    trace.moveTo(w * (i ? 0.935 : 0.91),y);
    trace.lineTo(w * 0.98,y);
  }
  trace.stroke();
  trace.beginPath();
  trace.fillStyle = handTones[hand.side === 'left' ? 0 : 1];
  trace.arc(w * 0.945, h * limit(hand.palmY, 0.04, 0.96), w * 0.022, 0, Math.PI * 2);
  trace.fill();
  trace.restore();
}
function preview(hands, state) {
  const w = feed.videoWidth,
    h = feed.videoHeight;
  if (!w || !h) return;
  if (bones.width !== w || bones.height !== h) {
    bones.width = w;
    bones.height = h;
  }
  trace.clearRect(0, 0, w, h);
  drawTone(w, h, hands.find((hand) => hand.side === state?.lead), state?.shade);
  for (const hand of hands) {
    const points = hand.points;
    trace.strokeStyle = trace.fillStyle = handTones[hand.side === 'left' ? 0 : 1];
    trace.lineCap = 'round';
    trace.lineWidth = w * 0.0038;
    trace.beginPath();
    for (const chain of [
      [0, 1, 2, 3, 4],
      [0, 5, 6, 7, 8],
      [5, 9, 10, 11, 12],
      [9, 13, 14, 15, 16],
      [13, 17, 18, 19, 20],
      [17, 0],
    ]) {
      for (const [i, k] of chain.entries()) {
        const p = points[k];
        if (i === 0) trace.moveTo(w * p.x, h * p.y);
        else trace.lineTo(w * p.x, h * p.y);
      }
    }
    trace.stroke();
    for (const [j, num] of tips.entries()) {
      const p = points[num];
      const active =
        hand.fingers?.includes(fingers[j]) || hand.pose === fingers[j] || (hand.pose === 'pinch' && j < 2);
      trace.beginPath();
      trace.arc(w * p.x, h * p.y, w * (active ? 0.02 : 0.008), 0, Math.PI * 2);
      trace.fill();
    }
    if (hand.pending && hand.pending !== 'pinch') {
      trace.beginPath();
      trace.lineWidth = w * 0.007;
      trace.arc(w * hand.palmX, h * hand.palmY, w * 0.044, -Math.PI / 2, Math.PI * (2 * hand.progress - 0.5));
      trace.stroke();
    }
  }
  const label = hands.length
    ? hands
        .map((h) => {
          const pose = h.pose === 'chord' ? h.fingers.length + ' notes' : h.pose;
          return h.side[0].toUpperCase() + ' ' + (h.pending ? 'hold ' + h.pending : pose);
        })
        .join(' · ')
    : 'Show your hands';
  const caption = $('#cameraPreview span');
  if (caption.textContent !== label) caption.textContent = label;
}
function releaseCameraFX() {
  clearTimeout(sensorTimer);
  resetFlow();
  if (!sensed) return;
  sensed = false;
  controller.sense([null, null], 0);
  handLevel = 1;
  if (!hover) {
    stopScratch();
    applyFX(1, 0.5);
    anchors = [];
  }
}
function onHands(hands) {
  if (!live || cameraState !== 'on') return;
  const now = performance.now();
  const listening = !hover && !drawer.open && !browsing && !incoming && deck.playing;
  // Edge-on turns sometimes lose one frame. Bridge at most 110 ms of a
  // solo wave, never a held pad. The audio rack also has its own timeout.
  if (!hands.length && listening && now - lastWaveAt < 110) return;
  if (!hands.length || !listening) {
    if (sensed) releaseCameraFX();
    preview(hands);
    return;
  }
  const aspect = feed.videoWidth / feed.videoHeight;
  const state = expression(hands, aspect, now, { following, fingerPads, accompany });
  const { playing, wave, note, hits, snapshot } = state;
  preview(playing, state);
  if (following) {
    fx.wave = wave;
    lastWaveAt = wave && playing.length === 1 ? now : -Infinity;
    deck.shade(state.shade);
    deck.wave(wave);
    const sounding = deck.conduct(note);
    updateFlow(wave ? { mood: wave.kind } : sounding ? note : null);
  }
  clearTimeout(sensorTimer);
  sensorTimer = setTimeout(releaseCameraFX, 340);
  sensed = true;
  anchors = snapshot.pair;
  handLevel = snapshot.level;
  applyFX(snapshot.open, snapshot.turn);
  controller.sense(anchors, snapshot.fusion);
  hits.forEach((strength, i) => {
    if (strength) controller.strike(i, strength);
  });
  if (snapshot.speed) scratch(snapshot.speed);
}
function updateCamera(status) {
  cameraState = status;
  $('#cam').setAttribute('aria-pressed', String(status !== 'off'));
  const msg = status === 'on' ? 'Camera on' : status === 'wait' ? 'Cancel' : 'Enable camera';
  $('#cam span').textContent = msg;
  $('#cam').setAttribute('aria-label', status === 'on' ? 'Turn off camera' : msg);
  cameraBox.hidden = status === 'off';
}
function stopCamera() {
  tracker.stop();
  updateCamera('off');

  resetFX();
}
const tracker = new Hands(feed, onHands, (error) => {
  stopCamera();
  notify(error.message || 'Camera stopped. Use mouse controls.');
});
$('#cam').onclick = async () => {
  if (cameraState !== 'off') {
    stopCamera();
    return;
  }
  updateCamera('wait');
  $('#cameraPreview span').textContent = 'Starting…';
  try {
    await tracker.start();
    if (!live || cameraState !== 'wait') return;
    updateCamera('on');
    tip(
      following
        ? flowTip()
        : 'Closer = louder · Push quickly for kick (L) or snare (R)'
    );
  } catch (e) {
    if (e.name !== 'AbortError' && cameraState !== 'off') {
      stopCamera();
      notify(e.message);
    }
  }
};
function setMode(on) {
  live = on;
  clearTimeout(transitionTimer);
  $('#cover')
    .getAnimations()
    .forEach((a) => a.cancel());
  $('#cover').classList.remove('changing');
  document.body.classList.toggle('live', on);
  $('#cover').hidden = on;
  $('.brand').hidden = on;
  for (const s of ['#performance', '#back', '#follow', '#cam', '#colors', '#pads']) $(s).hidden = !on;
  updateBrowserColor();
  if (on) {
    if (!stage) {
      try {
        stage = makeStage(pad);
      } catch {
        stage = fallback(pad);
        notify('Using lightweight graphics on this device.');
      }
    }
    stage.colors(colorSet);
    tip(
      matchMedia('(pointer:coarse), (max-width:759px)').matches
        ? 'Tap Kick or Snare to play along'
        : 'Play drums with S + K · Press B to hide pads'
    );
  } else {
    stopCamera();
    hover = null;
    art?.drag(0);
  }
}
$('#start').onclick = async () => {
  const ready = unlock();
  setMode(true);
  playingWanted = true;
  if (incoming) await pending;
  if (!deck.duration) return pickSong(wanted, true);
  if ((await ready) && playingWanted) {
    deck.play();
    sync();
  }
};
$('#back').onclick = () => setMode(false);
window.addEventListener('pagehide', () => {
  stopCamera();
  deck.pause();
  playingWanted = false;
  sync();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && cameraState !== 'off') stopCamera();
});
$('#full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
    else document.documentElement.webkitRequestFullscreen();
  } catch {
    notify('Fullscreen is unavailable in this browser.');
  }
};
if (!document.documentElement.requestFullscreen && !document.documentElement.webkitRequestFullscreen)
  $('#full').hidden = true;
window.addEventListener('keydown', (e) => {
  if (browsing || drawer.open || e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.key === 'Escape' && live) {
    setMode(false);
    return;
  }
  if (e.target.closest('input,textarea')) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    skip(e.key === 'ArrowLeft' ? -1 : 1);
  }
  if (
    e.code === 'Space' &&
    !e.repeat &&
    !(e.target.tagName === 'BUTTON' && e.target.matches(':focus-visible'))
  ) {
    e.preventDefault();
    toggle();
  }
});
function fallback(el) {
  const push = { x: 0, y: 0 };
  const stacks = [makeLayers(), makeLayers()];
  const spring = makeResonance();
  const signal = new Float32Array(128);
  const trace = new Float32Array(columns);
  let bend = 0,
    split = 0,
    blend = 0;
  let last = 0;
  let c = el.getContext('2d'),
    tones;
  return {
    colors(s) {
      tones = s;
    },
    draw(t, f, l, anchors, wave) {
      if (!c) return;
      const dt = Math.min(0.05, (t - last) / 1000);
      updateWavePush(push, anchors, dt);
      last = t;
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = '#040308';
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = 'lighter';
      const { pair } = f.live;
      blend += (f.live.fusion - blend) * (1 - Math.exp(-dt * 13));
      const fusion = blend;
      const levels = stacks.map((stack, i) => advanceLayers(stack, pair[i], dt));
      const intensity = Math.max(...levels);
      const target = f.wave ? f.wave.bend * f.wave.amount : 0;
      bend += (target - bend) * (1 - Math.exp(-dt * 18));
      for (let i = 0; i < 130; i++) {
        if (i >= 10 && intensity > 0.998) break;
        c.globalAlpha = i < 10 ? 1 : 1 - intensity;
        const v = i * 0.04;
        c.strokeStyle = tones[2 + (i % 3)] + '5C';
        c.lineWidth = 0.65;
        c.beginPath();
        for (let j = 0; j <= 200; j++) {
          const u = j / 200,
            r = Math.sin(Math.PI * u);
          const y =
            0.5 +
            r *
              (-0.25 * bend * Math.cos((u - 0.5) * 8) + 0.24 * Math.sin(8 * u + t * 0.001 + v * 0.3) +
                (0.06 + l.low * 0.09) * Math.cos(u * 13 + v + t * 0.0015 + f.turn * 4));
          c.lineTo(w * (0.06 + 0.88 * u), h * y);
        }
        c.stroke();
      }
      // Keep all gestures and the actual waveform legible without a GPU.
      split += (0.17 * Math.min(...levels) * (1 - fusion) - split) * (1 - Math.exp(-dt * 13));
      // Pairwise envelopes carry the motion through finger changes and releases.
      const waveLink = Math.max(...stacks[0][1].links) * (1 - fusion);
      const duet = stacks[0][1].links[1] * (1 - fusion);
      const response = 1 - Math.exp(-dt * 35);
      for (let j = 0; j < signal.length; j++) signal[j] += (wave[j] - signal[j]) * response;
      // The center line, flattened thumb and ring edges sample the same moving trace.
      spring.advance(dt, t * 0.001, push, signal, l.low, l.mid);
      for (let j = 0; j < trace.length; j++) {
        const u = (2 * j) / (columns - 1) - 1,
          d = Math.abs(u),
          amount = u < 0 ? push.x : push.y;
        const phase = u / (1 + 1.68 * amount);
        const index = (0.5 + 0.5 * phase) * (signal.length - 1);
        const a = Math.floor(index),
          b = Math.min(a + 1, signal.length - 1);
        const sample = signal[a] + (signal[b] - signal[a]) * (index - a);
        const crest = Math.sin(20.5 * Math.abs(phase) - 0.0037 * t);
        const envelope = Math.min(1, d * 7, (1 - d) * 2.4);
        const solo =
          envelope * (0.15 * sample * (1 + 1.15 * amount) + amount * (0.085 + 0.085 * l.low) * crest);
        trace[j] = -h * (solo * (1 - waveLink) + waveLink * 0.5 * spring.height[j]);
      }
      const traceAt = (px) => {
        const u = (columns - 1) * limit(0.5 + (px / w - 0.5) / 0.93);
        const a = Math.floor(u);
        return trace[a] + (trace[Math.min(columns - 1, a + 1)] - trace[a]) * (u - a);
      };
      pair.forEach(({ depth }, i) => {
        for (const { mode, gain, name, links } of stacks[i]) {
          if (gain < 0.006) continue;
          c.globalAlpha = gain;
          const x = w * (0.5 + (i ? split : -split));
          const y = h * 0.5;
          const coupling = Math.max(...links) * (1 - fusion);
          const flatten = i === 0 && name === 'thumb' ? waveLink : 0;
          const orbit = i === 0 && name === 'index' ? duet : 0;
          const size = Math.min(w, h) * (0.13 + 0.16 * depth + 0.1 * fusion) * (name === 'fist' ? 0.47 : 1);
          c.strokeStyle = tones[i + 2] + '87';
          for (let j = 1; j <= 19; j++) {
            c.beginPath();
            for (let k = 0; k <= 180; k++) {
              const a = (k * Math.PI) / 90;
              const dx = Math.cos(a),
                dy = Math.sin(a);
              const ripple = signal[Math.floor(127 * Math.abs(k / 90 - 1))];
              const ring =
                0.69 + (0.32 - 0.26 * orbit) * Math.sin((mode + 2) * a + 0.24 * j + t * (i ? -0.002 : 0.002));
              const radius =
                size * (ring * (1 - fusion) + fusion) * (0.5 + 0.04 * j + 0.14 * l.low + 0.33 * ripple);
              const widen = 1 + 0.32 * (dx < 0 ? push.x : push.y) * dx ** 2;
              const px = x + dx * (radius * widen * (1 - flatten) + flatten * w * (0.455 - split));
              const lift = (0.4 * coupling + 0.6 * orbit) * dx ** 2;
              const band = 0.012 * (j - 10) * size * dy * Math.min(1, 5 * Math.abs(dx));
              const offset = lift || flatten ? traceAt(px) : 0;
              const py = (radius * dy + lift * offset) * (1 - flatten) + (band + offset) * flatten;
              c.lineTo(px, y + py);
            }
            c.stroke();
          }
        }
      });
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = tones[2];
      c.fillRect(w * f.open, 0, w, h);
      c.beginPath();
      c.strokeStyle = '#ffffffac';
      c.lineWidth = 1.3;
      for (let i = 0; i < columns; i++) {
        c.lineTo(w * (0.035 + (0.93 * i) / (columns - 1)), h * 0.5 + trace[i]);
      }
      c.stroke();
    },
  };
}
let prev = 0,
  prevBar = -100;
function frame(t) {
  requestAnimationFrame(frame);
  if (document.hidden || (!browsing && !live && t - prev < (deck.playing ? 14 : 29))) return;
  prev = t;
  const levels = browsing ? null : deck.levels();
  if (browsing) browserView.draw(t);
  else if (live)
    stage.draw(
      t, fx, levels, anchors, deck.waveform(),
      (deck.time() * (library[active].bpm || 120)) / 60,
      library[active].visual, deck.musicLevels()
    );
  if (!browsing && (!live || !$('#cover').hidden)) art?.draw(t, deck.playing, levels, live);
  if (t - prevBar > 41) {
    timeline();
    prevBar = t;
  }
}
browserView = catalog({
  library, order, levels: () => deck.levels(), updatePosition,
  onTheme(paper, look) {
    libraryPaper = paper;
    libraryInk = look.ink;
    updateBrowserColor();
  },
  getState: () => ({ active, playing: deck.playing, incoming, wanted }),
  play: (index) =>
    index === active && !incoming ? toggle() : pickSong(index, true, index < active ? -1 : 1),
  mix: async (index) => {
    if (index !== active || incoming || !deck.duration) {
      if (!(await pickSong(index, true, index < active ? -1 : 1))) return;
    } else if (!deck.playing) await toggle();
    if (!browsing || active !== index) return;
    browserView.unveil();
    browserView.close();
    if (!live) setMode(true);
  },
  onPage(open) {
    browsing = open;
    updateBrowserColor();
    if (open && live) stopCamera();
    for (const el of all('#deck > header, #cover, #performance')) el.inert = open;
    document.body.classList.toggle('browsing', open);
    document.title = open ? 'Library — SWAY' : 'SWAY — Gesture DJ';
    $('#tracks').setAttribute('aria-expanded', String(open));
  },
  refreshCover,
  notify,
});
$('#num').textContent = library.length;
$('#tracks').onclick = $('#info').onclick = () => (browsing ? browserView.close() : browserView.open());
pickSong(0, false);
requestAnimationFrame(frame);
