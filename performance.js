import { depthDB } from './sound.js';

// The two mirrored roles stay attached to the performer as the hands cross.
export const fingers = ['thumb', 'index', 'middle', 'ring', 'pinky', 'fist'];
export const tips = [4, 8, 12, 16, 20];
export const banks = [
  {
    id: 'left',
    label: 'Tone',
    keys: 'QWERTA',
    names: ['Low cut', 'Dub', 'Flanger', 'Reverb', 'Drive', 'Freeze'],
  },
  {
    id: 'right',
    label: 'Beat',
    keys: 'YUIOPL',
    names: ['Bass', '¼ Roll', '⅛ Roll', 'Gate', 'Reverse', '½ Roll'],
  },
];
const clamp = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x));
// New input takes priority. A fourth digit displaces the oldest one, while a
// fist temporarily replaces the whole chord. Never mutate a previous snapshot.
function layer(notes, pose) {
  if (pose === 'fist') return ['fist'];
  if (!fingers.includes(pose) || notes.includes(pose)) return notes;
  return notes[0] === 'fist' ? [pose] : [...notes.slice(-2), pose];
}
function played(hand) {
  if (!hand) return [];
  if (hand.pose === 'chord') return (hand.fingers ?? hand.notes ?? []).reduce(layer, []);
  return layer([], hand.pose);
}
const shape = (notes, rest) => (notes.length > 1 ? 'chord' : notes[0] || rest);

export function proximity(a, b, aspect) {
  const span = Math.max(0.045, (a.size + b.size) * 0.5);
  const distance = Math.hypot((a.palmX - b.palmX) * aspect, a.palmY - b.palmY) / span;
  const palms = smoothstep((2.85 - distance) / 1.6);
  // Outstretched index tips can meet well before the palm centers do.
  // Limit to two deliberate pointers or a pair of spread hands.
  const touching = ['index', 'palm'].includes(a.pose) && ['index', 'palm'].includes(b.pose);
  if (!touching || !a.points || !b.points || distance > 4.2) return palms;
  const gap = (i, j) =>
    Math.hypot((a.points[i].x - b.points[j].x) * aspect, a.points[i].y - b.points[j].y) / span;
  const reach =
    a.pose === 'palm' && b.pose === 'palm' ? Math.min(gap(4, 4), gap(8, 8), gap(12, 12)) : gap(8, 8);
  return Math.max(palms, smoothstep((0.82 - reach) / 0.6));
}
export function interpret() {
  let last = null,
    fusion = 0,
    seenBoth = -Infinity,
    lastFrame = 0,
    previous = [];
  return function (hands, aspect, now) {
    const pair = banks.map(({ id }, i) => {
      const real = hands.find((h) => h.side === id);
      if (real) {
        const notes = played(real);
        return (previous[i] = { ...real, notes, pose: shape(notes, real.pose), seen: now });
      }
      // Allow a brief occlusion while the palms meet, then release even if tracking is lost.
      if (hands.length && previous[i] && now - previous[i].seen < (fusion > 0.28 ? 245 : 95))
        return previous[i];
      return (previous[i] = null);
    });
    const [l, r] = pair;
    const dt = Math.min(340, now - lastFrame);
    lastFrame = now;
    let target = 0;
    if (hands.length === 2 && l && r) {
      seenBoth = now;
      target = proximity(l, r, aspect);
    } else if (hands.length && now - seenBoth < 210 && fusion > 0.28) target = fusion;
    fusion += (target - fusion) * (1 - Math.exp(-dt / 60));
    if (!hands.length || fusion < 0.006) fusion = 0;
    const primary = r || l,
      secondary = l || r;
    const pinch = (h) => (h && (h.pose === 'pinch' || h.pose === 'palm') ? clamp(h.open * 1.2) : 1);
    const palm = (h) => h?.pose === 'palm';
    const snap = {
      pair,
      left: l?.notes ?? [],
      right: r?.notes ?? [],
      fusion,
      level: l && r ? 0.14 + 0.86 * pinch(l) : 1,
      open: pinch(primary),
      turn: palm(secondary) ? secondary.turn : 0.5,
      speed: 0,
    };
    // A finger changing shape should never count as a sideways platter move.
    if (
      palm(primary) &&
      primary.seen === now &&
      last?.id === primary.id &&
      now - last.seen < 160 &&
      fusion < 0.03 &&
      target < 0.1
    ) {
      const dx = primary.palmX - last.palmX,
        dy = primary.palmY - last.palmY;
      const speed = (dx * 1000) / Math.max(15, now - last.seen);
      if (Math.abs(speed) > 1.05 && Math.abs(dx) > 1.4 * Math.abs(dy)) snap.speed = speed * 1.15;
    }
    last = palm(primary) ? primary : null;
    return snap;
  };
}

// Draw little hand silhouettes with just the performing digit lifted.
export function icon(index, right = false) {
  const up = (i, h) => (index === i ? h : 12 + Math.abs(i - 2));
  let d = 'M9 26 Q6 24 5 21 ';
  d += index === 0 ? 'L1 13 Q1 10 3.4 11 L7 15 ' : 'L4 17 Q4 15 7 15 ';
  for (let i = 1; i < 5; i++) {
    const y = up(i, [0, 4, 1, 5, 8][i]);
    d += 'V' + (y + 1.9) + ' a1.95 1.95 0 0 1 3.9 0 V16 ';
  }
  d += 'V20 Q22.6 26 17.5 28 H12 Q10 28 9 26 Z';
  return (
    '<svg aria-hidden="true" viewBox="0 0 25 30"><path transform="' +
    (right ? 'translate(25 0) scale(-1 1)' : '') +
    '" d="' +
    d +
    '"/></svg>'
  );
}

const percussion = [
  { name: 'Kick', key: 'S', path: 'M2 15H6Q9 1 12 15T18 15T23 15H26 M5 24H23' },
  { name: 'Snare', key: 'K', path: 'M2 15H5L7 9L9 22L12 4L15 24L17 8L19 20L22 12L24 15H26' },
];

export function controls(root, active, onChange, onStrike) {
  let sensing = [null, null],
    mapped = [],
    join = 0;
  // One ordered collection for keys and pointers, including simultaneous touches.
  const held = new Map(),
    binds = new Map();
  const sliders = [],
    readouts = [],
    drums = [],
    buttons = [],
    headers = [];
  const manual = [null, null];
  const latch = [[], [], []];
  const fuse = document.querySelector('#fuse');
  const panel = document.querySelector('#banks');
  const toggle = document.querySelector('#pads');
  const summary = document.querySelector('#nowFX');
  const previous = [{}, {}];
  let lastAmount, lastFused;
  function render() {
    const notes = banks.map((_, i) => latch[i].reduce(layer, played(sensing[i])));
    for (const { bank, pose } of mapped) notes[bank] = layer(notes[bank], pose);
    let fusion = latch[2].length ? 1 : join;
    for (const input of held.values()) {
      if (input.bank === 2) fusion = 1;
      else notes[input.bank] = layer(notes[input.bank], input.pose);
    }
    const fused = fusion > 0.34;
    let labelsChanged = lastFused !== fused;
    const pair = banks.map((bank, i) => {
      const h = sensing[i],
        chord = notes[i],
        pose = shape(chord, h?.pose || 'none');
      const depth = h?.depth ?? manual[i] ?? 0.5;
      const cache = previous[i];
      const value = Math.round(100 * depth);
      if (cache.depth !== value) {
        sliders[i].value = value;
        sliders[i].style.setProperty('--pct', value + '%');
        const db = depthDB(value / 100);
        const level = (db > 0 ? '+' : '') + (db ? db.toFixed(1) : '0') + ' dB';
        readouts[i].textContent = level;
        sliders[i].setAttribute('aria-valuetext', level);
        cache.depth = value;
      }
      if (cache.camera !== !!h) {
        sliders[i].disabled = !!h;
        cache.camera = !!h;
      }
      const signature = chord.join(',');
      if (cache.signature !== signature) {
        buttons[i].forEach((button, k) => {
          const on = chord.includes(fingers[k]);
          if (cache.notes?.includes(fingers[k]) !== on) button.setAttribute('aria-pressed', String(on));
        });
        cache.signature = signature;
        cache.notes = chord;
        labelsChanged = true;
      }
      const label = chord.length > 1 ? chord.length + ' notes' : pose === 'none' ? bank.label : pose;
      if (cache.label !== label) {
        headers[i].textContent = label;
        headers[i].classList.toggle('detected', !!h || chord.length > 0);
        cache.label = label;
      }
      return {
        active: !!h || chord.length > 0 || manual[i] != null || fusion > 0.01,
        depth,
        pose,
        notes: chord,
        selected: chord.at(-1) || 'none',
      };
    });
    if (lastFused !== fused) {
      fuse.setAttribute('aria-pressed', String(fused));
      lastFused = fused;
    }
    const amount = Math.round(fusion * 1000) / 1000;
    if (lastAmount !== amount) {
      fuse.style.setProperty('--amount', amount);
      lastAmount = amount;
    }
    if (labelsChanged) {
      const readout = notes.flatMap((chord, i) => chord.map((note) => banks[i].names[fingers.indexOf(note)]));
      if (fused) readout.push('Fusion');
      summary.textContent = readout.join('  +  ');
    }
    onChange({
      pair,
      left: pair[0].notes,
      right: pair[1].notes,
      depthL: pair[0].depth,
      depthR: pair[1].depth,
      fusion,
    });
  }
  function toggleNote(bank, pose) {
    const notes = latch[bank];
    if (notes.includes(pose)) latch[bank] = notes.filter((note) => note !== pose);
    else latch[bank] = bank === 2 ? [pose] : layer(notes, pose);
  }
  // Drums are edge-triggered, separate from held notes and their three slots.
  function strike(i, strength = 0.85) {
    if (!onStrike?.(banks[i].id, strength)) return;
    const pad = drums[i];
    pad.getAnimations().forEach((animation) => animation.cancel());
    pad.animate(
      [{ backgroundColor: 'var(--glow)', color: '#0a0811', boxShadow: '0 0 24px var(--glow)' }, {}],
      { duration: 245, easing: 'ease-out' }
    );
  }
  function bind(el, bank, pose, key) {
    const data = { bank, pose };
    binds.set('Key' + key, data);
    el.setAttribute('aria-keyshortcuts', key);
    el.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      held.set(e.pointerId, { ...data, start: performance.now() });
      render();
    };
    el.onpointerup =
      el.onlostpointercapture =
      el.onpointercancel =
        (e) => {
          const p = held.get(e.pointerId);
          if (!p || p.bank !== bank || p.pose !== pose) return;
          held.delete(e.pointerId);
          if (e.type === 'pointerup' && performance.now() - p.start < 250) toggleNote(bank, pose);
          render();
        };
    el.oncontextmenu = (e) => e.preventDefault();
    el.onclick = (e) => {
      if (e.detail !== 0 || e.pointerType) return;
      toggleNote(bank, pose);
      render();
    };
  }
  for (const [i, bank] of banks.entries()) {
    const section = document.createElement('section');
    section.className = 'bank ' + bank.id;
    section.setAttribute('aria-label', bank.id + ' hand ' + bank.label);
    section.innerHTML =
      '<div class="bankTitle"><b>' +
      bank.id[0].toUpperCase() +
      '</b><span></span></div><div class="notes"></div><label class="reach"><span>Depth</span><input aria-label="' +
      bank.id +
      ' depth" type="range" min="0" max="100" value="50"><span class="gainValue"></span></label>';
    readouts[i] = section.querySelector('.gainValue');
    sliders[i] = section.querySelector('input');
    sliders[i].title = 'Move closer to raise the ' + bank.id + ' channel · Double-click to center';
    sliders[i].oninput = (e) => {
      manual[i] = +e.target.value / 100;
      render();
    };
    sliders[i].ondblclick = () => {
      manual[i] = null;
      render();
    };
    headers[i] = section.querySelector('span');
    buttons[i] = fingers.map((pose, j) => {
      const el = document.createElement('button');
      el.title = bank.id + ' ' + pose + ' · ' + bank.names[j] + ' (' + bank.keys[j] + ')';
      el.setAttribute('aria-label', el.title);
      el.innerHTML = icon(j, i === 1) + '<span>' + bank.names[j] + '</span><kbd>' + bank.keys[j] + '</kbd>';
      bind(el, i, pose, bank.keys[j]);
      section.querySelector('.notes').append(el);
      return el;
    });
    const { name, key, path } = percussion[i];
    const drum = (drums[i] = document.createElement('button'));
    drum.className = 'drum';
    drum.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 28 28"><path d="' + path + '"/></svg><span>' +
      name + '</span><kbd>' + key + '</kbd>';
    drum.title = bank.id + ' push · ' + name + ' (' + key + ')';
    drum.setAttribute('aria-label', drum.title);
    drum.setAttribute('aria-keyshortcuts', key);
    drum.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      strike(i);
    };
    drum.onclick = (e) => {
      if (e.detail === 0 && !e.pointerType) strike(i);
    };
    section.querySelector('.notes').append(drum);
    panel.append(section);
  }
  bind(fuse, 2, 'fusion', 'F');
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-pressed', String(!panel.hidden));
    root.classList.toggle('clean', panel.hidden);
  };
  const clear = () => {
    held.clear();
    latch.fill([]);
    manual.fill(null);
    join = 0;
    mapped = [];
    sensing = [null, null];
    render();
  };
  window.addEventListener('keydown', (e) => {
    if (
      !active() ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.target.closest?.('input:not([type=range]),textarea,[contenteditable=true]')
    )
      return;
    if (e.code === 'KeyB' && !e.repeat) return toggle.click();
    const drum = percussion.findIndex(({ key }) => e.code === 'Key' + key);
    if (drum >= 0) {
      e.preventDefault();
      if (!e.repeat) strike(drum);
      return;
    }
    if (!binds.has(e.code)) return;
    e.preventDefault();
    if (!e.repeat) {
      held.set(e.code, binds.get(e.code));
      render();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (held.delete(e.code)) render();
  });
  window.addEventListener('blur', () => {
    if (held.size) {
      held.clear();
      render();
    }
  });
  render();
  return {
    clear,
    strike,
    sense(pair, amount, assignments = []) {
      mapped = assignments;
      sensing = pair;
      join = amount;
      render();
    },
  };
}
