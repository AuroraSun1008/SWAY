import { deckTheme } from './paper.js';
import { crate } from './crate.js';
import { playOrder, trackKey } from './playlists.js';
import { papers } from './music/prints/papers.js';
import { night } from './music/night/tracks.js';
import { day } from './music/day/tracks.js';
import { printURL } from './covers.js';
import { readArtwork } from './artwork.js';
import { catalog } from './catalog.js';
import { gestureStudio } from './gesture-studio.js';
import { makeGestureMatcher } from './custom-gestures.js';
import { actions } from './gesture-library.js';
import { makeScratchDeck } from './dj-deck.js';
import { bindScratchKeys } from './scratch-keys.js';
import { bindCues } from './hot-cues.js';
import { makeExpression } from './expression.js';
import { makeConductor } from './motion.js';
import { makeSweep, sweepOccupied } from './sweep.js';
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
const sweep = makeSweep();
const gestureMusic = makeConductor();
let recentHit;
const platter = makeScratchDeck(), matchCustom = makeGestureMatcher();
let studio, resetKeys, cues;
const available = () => live && !drawer.open && !studio?.open && !browsing;
const scratchEnabled = () => available() && !incoming && studio.mode === 'scratch';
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
  if (!deck.playing || incoming) {
    resetPlatter();
    releaseCameraFX();
  }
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
    cues.track(track);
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
  if (live) {
    resetPlatter();
    releaseCameraFX();
  }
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
    'M6 25Q8 6 24 7T42 21Q42 35 24 41T6 25 M17 24a7 7 0 1 1 14 0a7 7 0 1 1-14 0',
    'Scratch mode',
    'Choose Gestures → Scratch. Open a palm on the left of the preview. Hold still to stop, push up or pull down to scratch. Close to resume. Pinch on the right and slide left to cut, right to open. Release to restore the level.',
    'Choose Gestures → Scratch. Hold Z to pull, X to push and C to cut. Tap a cue or press 1–4 to mark this moment. Tap again to jump back. Hold a cue or use Shift + its number to clear it. Cues last for this session.',
  ],
  [
    'M5 32C7 8 32 1 32 13S9 35 14 21S35 25 42 9 M36 33H46M41 28V38',
    'Your gestures',
    'Open Gestures, choose an effect and enable the camera. Record one hand for a pose or a single motion. Test, save, then tap Done. Your saved gestures take priority over light tone sweeps. Select Flow for the original controls.',
    'In Gestures you can change a saved effect or remove a mapping. Hand patterns stay in this browser. A camera is required for recording and recognition.',
  ],
  [
    'M3 24h5m5-9v18m7-25v32m7-27v22m7-16v10m7-7v4',
    'Flow',
    'Small movements sweep the tone. Auto accompaniment adds a quiet pluck or brush to match the song. Glide sideways to sustain a note or bounce for percussion. Switch it off to hear just the track and your effects.',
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
    'In Flow, close either hand for deeper bass. Open your palm to release it. In Manual, a left fist freezes the echo and a right fist loops half a beat.',
    'Hold L to loop half a beat. Add A to sustain the echo. Let go to return to the running track. Use B to hide or show the pads.',
  ],
  [
    'M6 29 C9 16 19 11 27 8 M8 30 C17 39 30 42 41 31 M25 7l4 5m-5 30 5-5 M17 21L37 15M17 25L37 31 M35 18l4-4-6-1M36 28l4 4-6 1',
    'Filter',
    'In Manual, pinch to soften the highs and open to bring them back. In Flow, raise your palm for a brighter sound or lower it for a warmer tone.',
    'Drag vertically on the stage. Pull down for bass and a full color wash. Lift up to bring back the highs.',
  ],
  [
    'M11 22a15 15 0 0 1 28-6M32 15l8 3 1-9M37 27a15 15 0 0 1-28 5M17 33l-9-3-1 9M18 24h12M24 18v12',
    'Echo',
    'Tilt an open palm to add echo. Return it upright to release. With two hands, tilt the left palm.',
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
  if (!accompany) deck.accent(null);
  $('#accompany').setAttribute('aria-pressed', String(accompany));
};
$('#fingerPads').onclick = () => {
  fingerPads = !fingerPads;
  $('#fingerPads').setAttribute('aria-pressed', String(fingerPads));
};
function flowTip() {
  return fingerPads
    ? 'Spread to pitch up · Fist for bass · Push to drum'
    : 'Spread to pitch up · Fist for bass · Finger pads off';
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
        ? 'Show one to three fingers to play the pads. Open your palm to release them. Moving through a wave suppresses new pads. The fist row applies in Manual only.'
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
  available,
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
    recentHit = { side, name: side === 'left' ? 'Kick' : 'Snare', until: performance.now() + 240 };
    fx.drums[side === 'left' ? 0 : 1] = { at: performance.now(), strength };
    return true;
  }
);
function updateFlow(note) {
  if (studio && studio.mode !== 'flow') {
    flowText = studio.mode === 'scratch' ? 'Scratch' : 'Custom';
    $('#follow span').textContent = flowText;
    $('#follow').title = 'Return to Flow';
    return;
  }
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
  matchCustom.reset();
  platter.reset();
  expression.reset();
  deck.handTone(null);
  gestureMusic.reset();
  recentHit = null;
  deck.accent(null);
  sweep.reset();
  deck.sweep(null);
  $('#toneReadout').hidden = true;
  deck.shade(0);
  fx.wave = null;
  lastWaveAt = -Infinity;
  deck.wave(null);
  deck.conduct(null);
  updateFlow(null);
}
$('#follow').onclick = () => {
  if (studio.mode !== 'flow') {
    studio.choose('flow');
    tip('Flow · Original hand controls');
    return;
  }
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
  resetPlatter();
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
  resetPlatter();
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
function preview(hands, state, feedback) {
  const w = feed.videoWidth,
    h = feed.videoHeight;
  if (!w || !h) return;
  if (bones.width !== w || bones.height !== h) {
    cameraBox.style.setProperty('--feed-aspect', w / h);
    bones.width = w;
    bones.height = h;
  }
  trace.clearRect(0, 0, w, h);
  drawTone(w, h, hands.find((hand) => hand.side === state?.lead), state?.shade);
  if (state?.tones) {
    const lines = [];
    for (const side of ['left', 'right']) {
      const value = state.tones[side];
      const prefix = side === 'left' ? 'L ' : 'R ';
      if (recentHit?.side === side && recentHit.until > state.time) lines.push(prefix + recentHit.name);
      else if (value) {
        const st = value.semitones;
        const label = Math.abs(st) < 0.05 ? 'Spread ↔' :
          (value.bass ? 'Bass ' : '') + (st > 0 ? '+' : '') + st.toFixed(1) + ' st';
        lines.push(prefix + label);
      }
    }
    if (lines.length) {
      const readout = $('#toneReadout');
      readout.textContent = lines.join('\n');
      readout.hidden = false;
    }
  }
  for (const hand of hands) {
    const points = hand.points;
    if (hand.pose === 'pitch') {
      trace.beginPath();
      trace.strokeStyle = handTones[hand.side === 'left' ? 0 : 1];
      trace.lineWidth = w * 0.012;
      trace.moveTo(w * points[4].x, h * points[4].y);
      trace.lineTo(w * points[8].x, h * points[8].y);
      trace.stroke();
    }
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
        hand.fingers?.includes(fingers[j]) || hand.pose === fingers[j] || (['pinch', 'pitch'].includes(hand.pose) && j < 2);
      trace.beginPath();
      trace.arc(w * p.x, h * p.y, w * (active ? 0.02 : 0.008), 0, Math.PI * 2);
      trace.fill();
    }
  }
  const label = feedback || (hands.length
    ? hands
        .map((h) => {
          const pose = h.pose === 'chord' ? h.fingers.length + ' notes' : h.pose;
          return h.side[0].toUpperCase() + ' ' + pose;
        })
        .join(' · ')
    : 'Show your hands');
  const caption = $('#cameraPreview span');
  if (caption.textContent !== label) caption.textContent = label;
}
// Platter and fader are independent. The camera watchdog must not release a
// held key, nor should a key-up release a palm that is still on the deck.
let keyDeck = { speed: null, cut: false }, airDeck = { speed: null, level: 1 };
function applyPlatter() {
  const speed = keyDeck.speed ?? airDeck.speed;
  handLevel = keyDeck.cut ? 0 : airDeck.level;
  deck.setFX({ volume: fx.volume * handLevel });
  if (speed == null || !deck.playing || incoming) stopScratch();
  else {
    scratch(speed);
    clearTimeout(scratchTimer);
  }
}
function resetPlatter() {
  resetKeys?.();
  keyDeck = { speed: null, cut: false };
  airDeck = { speed: null, level: 1 };
  if (studio?.mode === 'scratch' && !hover) applyPlatter();
}
function playCustom({pads, drums, cue}) {
  if (incoming || !deck.playing) return;
  controller.sense([null,null], 0, pads);
  if (cue != null) cues.fire(cue);
  for (const i of drums) controller.strike(i);
  // Stop momentary effects even if a frame never arrives after a match.
  clearTimeout(sensorTimer);
  sensorTimer = setTimeout(releaseCameraFX, 340);
  sensed = true;
}
function releaseCameraFX() {
  clearTimeout(sensorTimer);
  resetFlow();
  if (!sensed) return;
  sensed = false;
  controller.sense([null, null], 0);
  if (studio.mode === 'scratch' && !hover) {
    airDeck = { speed: null, level: 1 };
    anchors = [];
    applyPlatter();
    return;
  }
  handLevel = 1;
  if (!hover) {
    stopScratch();
    applyFX(1, 0.5);
    anchors = [];
  }
}
function lightTouch(hands, aspect, now, occupied, held, auto = false) {
  const motion = sweep(hands, aspect, now, occupied);
  if (held && motion) motion.amount *= 0.65;
  deck.sweep(motion);
  if (auto && !occupied && !held) {
    const guess = gestureMusic(hands, aspect, now);
    if (motion?.side) {
      const mood = guess?.mood || (motion.speed > 1.2 ? 'rush' : 'glide');
      const accent = deck.accent({ ...motion, mood });
      if (accent) recentHit = { ...accent, until: now + 225 };
    }
  } else {
    gestureMusic.reset();
    if (occupied || held) deck.accent(null);
  }
  fx.wave = motion && { amount: motion.amount * 0.45, bend: (motion.color - 0.5) * 1.4, rate: 1.2 };
  if (motion?.amount > 0.14) return 'Sweep · ' + (motion.color < 0.5 ? 'Warm' : 'Bright');
}
function onHands(hands, now = performance.now()) {
  if (!live || cameraState !== 'on') return;
  const aspect = feed.videoWidth / feed.videoHeight;
  if (studio.open) {
    preview(hands);
    studio.frame(hands, aspect, now);
    return;
  }
  const listening = !hover && available() && !incoming && deck.playing;
  if (listening && studio.mode === 'custom') {
    const matches = matchCustom(hands, aspect, now, studio.rows);
    const output = actions(matches, studio.rows);
    const reserved = matches.some((match) => match.trigger ||
      studio.rows.find((row) => row.id === match.id)?.template.kind === 'motion');
    const touch = lightTouch(hands, aspect, now, reserved, matches.length > 0);
    preview(hands, null, output.label || touch || (hands.length ? 'Tracking · Custom' : 'Show your hand'));
    anchors = hands;
    playCustom(output);
    return;
  }
  if (listening && studio.mode === 'scratch') {
    airDeck = platter(hands, aspect, now);
    preview(hands, null, airDeck.label === 'Hold' ? 'Hold · Move ↕' : airDeck.label);
    anchors = hands;
    applyPlatter();
    clearTimeout(sensorTimer);
    sensorTimer = setTimeout(releaseCameraFX, 290);
    sensed = true;
    return;
  }
  // Edge-on turns sometimes lose one frame. Bridge at most 110 ms of a
  // solo wave, never a held pad. The audio rack also has its own timeout.
  if (!hands.length && listening && now - lastWaveAt < 110) return;
  if (!hands.length || !listening) {
    if (sensed) releaseCameraFX();
    preview(hands, null, !deck.playing && hands.length ? 'Press Play' : undefined);
    return;
  }
  const state = expression(hands, aspect, now, { following, fingerPads, accompany });
  const { playing, wave, note, hits, snapshot } = state;
  deck.handTone(state.tones);
  const held = snapshot.left.length || snapshot.right.length;
  const touch = lightTouch(hands, aspect, now, !following || sweepOccupied(state), held, accompany);
  if (following) state.time = now;
  if (following) {
    if (wave) fx.wave = wave;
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
    if (strength) controller.strike(i, Math.max(0.68, strength));
  });
  if (snapshot.speed) scratch(snapshot.speed);
  preview(playing, state, touch);
}
function updateCamera(status) {
  cameraState = status;
  studio.cameraStatus(status);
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
  studio.cameraStatus('off', error.message);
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
    if (studio.mode !== 'flow') {
      if (studio.mode === 'custom') tip('Custom · Perform your saved gestures');
      return;
    }
    tip(
      following
        ? flowTip()
        : 'Closer = louder · Push quickly for kick (L) or snare (R)'
    );
  } catch (e) {
    if (e.name !== 'AbortError' && cameraState !== 'off') {
      stopCamera();
      studio.cameraStatus('off', e.message);
      notify(e.message);
    }
  }
};
studio = gestureStudio({
  feed, bones,
  camera: () => $('#cam').click(),
  clear: releaseCameraFX,
  play: playCustom,
  modeChanged(mode) {
    resetFX();
    following = true;
    $('#scratchPanel').hidden = mode !== 'scratch';
    $('#follow').setAttribute('aria-pressed', String(mode === 'flow'));
    $('#follow').setAttribute('aria-label', mode === 'flow' ? 'Follow my movement' : 'Return to Flow');
    updateFlow(null);
  },
});
resetKeys = bindScratchKeys($('#scratchKeys'), () => scratchEnabled() && deck.playing, (input) => {
  keyDeck = input;
  applyPlatter();
});
cues = bindCues($('#hotCues'), () => available() && !incoming && studio.mode !== 'flow', deck, notify);
$('#gestures').addEventListener('click', resetPlatter);
resetFX();
studio.restore();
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
  for (const s of ['#performance', '#back', '#gestures', '#follow', '#cam', '#colors', '#pads']) $(s).hidden = !on;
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
      studio.mode === 'custom' ? 'Custom · Enable camera for your saved gestures' :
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
  if (e.defaultPrevented || studio.open || browsing || drawer.open || e.altKey || e.metaKey || e.ctrlKey) return;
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
  else if (live && !studio.open)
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
    if (open && live) {
      resetPlatter();
      releaseCameraFX();
    }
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
