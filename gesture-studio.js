import { captureGesture, makeGestureMatcher } from './custom-gestures.js';
import { effects, gestureLibrary, actions } from './gesture-library.js';

const hints = {
  flow: 'Touch thumb to index and spread for higher pitch. Close a fist for bass. Push forward for a kick on the left or a snare on the right.',
  scratch:
    'Left side · Open a palm, then move up to push or down to pull. Close to release. Right side · Pinch and slide left to cut, right to reopen.',
  custom:
    'Small movements sweep the tone. Your saved gestures take priority. Hold a pose or trace a move once.',
};
const fillEffects = (select, selected) => {
  for (const effect of effects) select.add(new Option(effect.name, effect.id));
  select.value = selected;
};
const upper = (s) => s[0].toUpperCase() + s.slice(1);
export function gestureStudio({ feed, bones, camera, modeChanged, clear, play }) {
  const $ = (s) => document.getElementById(s);
  const dialog = $('studio'),
    launch = $('gestures'),
    cam = $('studioCamera'),
    rec = $('studioRec'),
    save = $('studioSave'),
    message = $('studioTip'),
    signal = $('studioSignal'),
    count = $('studioCount'),
    name = $('gestureName'),
    kind = $('captureType'),
    side = $('targetSide'),
    effect = $('targetFX'),
    canvas = $('studioCam'),
    ctx = canvas.getContext('2d'),
    art = $('studioArt'),
    modes = Array.from(dialog.querySelectorAll('[data-mode]'));
  const library = gestureLibrary(),
    matcher = makeGestureMatcher();
  let status = 'off',
    mode = 'flow',
    timer,
    frames = [],
    candidate = null,
    start = 0,
    end = 0,
    lastSeen = -Infinity,
    tracked = false,
    stamp = '',
    testing = false,
    matchedAt = -Infinity;
  const setMessage = (text) => {
    if (message.textContent !== text) message.textContent = text;
  };
  // A woven path continues the shape of the SWAY mark on the empty viewfinder.
  for (let i = 0; i < 35; i++) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const v = i / 34;
    line.setAttribute(
      'd',
      'M-5 ' +
        (27 + v * 89) +
        ' C90 ' +
        (222 - 245 * v) +
        ' 111 ' +
        (-130 + 300 * v) +
        ' 236 80 S371 ' +
        (249 - 310 * v) +
        ' 485 ' +
        (100 - 25 * v)
    );
    line.setAttribute('stroke', 'hsl(' + (195 + 47 * v) + ' 100% ' + (73 - v * 18) + '%)');
    art.append(line);
  }
  fillEffects(effect, 'kick');
  function showMode() {
    for (const button of modes) button.setAttribute('aria-pressed', String(mode === button.dataset.mode));
    $('modeHint').textContent = hints[mode];
    launch.dataset.mode = mode;
    launch.querySelector('span').hidden = !library.rows.length;
    launch.querySelector('span').textContent = library.rows.length;
  }
  showMode();
  function choose(next) {
    mode = next;
    try {
      if (mode === 'custom' && library.rows.length) localStorage.setItem('sway.custom.active', 'yes');
      else localStorage.removeItem('sway.custom.active');
    } catch {
      /* The current session still works without storage. */
    }
    showMode();
    modeChanged(mode);
  }
  function showList() {
    const list = $('mappings');
    list.replaceChildren();
    $('mappedTitle').hidden = !library.rows.length;
    $('studioPrivacy').textContent = library.saved
      ? 'Names and gesture mappings stay in this browser. No photos or video are saved.'
      : 'Browser storage unavailable. Changes only apply to this tab until reload.';
    for (const b of library.rows) {
      const row = document.createElement('div'),
        label = document.createElement('span'),
        select = document.createElement('select'),
        remove = document.createElement('button');
      label.textContent = '#' + b.id + '  ' + upper(b.template.kind) + ' · ' + upper(b.side);
      if (b.name) {
        const title = document.createElement('b');
        title.textContent = b.name;
        label.prepend(title);
      }
      select.setAttribute('aria-label', 'Effect for gesture ' + b.id);
      fillEffects(select, b.effect);
      select.onchange = () => {
        library.remap(b.id, select.value);
        showList();
      };
      remove.setAttribute('aria-label', 'Remove gesture ' + b.id);
      remove.textContent = 'Remove';
      remove.onclick = () => {
        if (remove.dataset.confirm !== 'yes') {
          remove.textContent = 'Sure?';
          remove.dataset.confirm = 'yes';
          setTimeout(() => {
            remove.textContent = 'Remove';
            delete remove.dataset.confirm;
          }, 2800);
          return;
        }
        library.remove(b.id);
        showList();
        showMode();
        setMessage('Gesture removed.');
      };
      row.append(label, select, remove);
      list.append(row);
    }
  }
  function idle() {
    if (status === 'wait') return 'Allow camera access. Loading the hand tracker…';
    const instruction =
      kind.value === 'motion'
        ? 'Trace a single clear movement.'
        : kind.value === 'pose'
          ? 'Hold one shape still.'
          : 'Hold a shape or make one clear move.';
    return instruction + ' Keep one full hand in view through the two-second countdown.';
  }
  function refresh() {
    const on = status === 'on',
      busy = timer != null;
    cam.hidden = on;
    cam.querySelector('span').textContent = status === 'wait' ? 'Cancel' : 'Enable camera';
    art.toggleAttribute('hidden', on);
    canvas.hidden = signal.hidden = !on;
    rec.disabled = !on;
    rec.textContent = busy ? 'Cancel recording' : candidate ? 'Record again' : 'Record gesture';
    kind.disabled = busy;
    name.hidden = !candidate;
    effect.disabled = side.disabled = busy;
    save.hidden = !candidate;
    for (const btn of modes) btn.disabled = busy;
    if (!on) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      signal.textContent = '';
    }
  }
  function cancel() {
    clearInterval(timer);
    timer = null;
    count.hidden = true;
    $('studioMeter').style.transform = 'scaleX(0)';
    dialog.classList.remove('recording');
    start = end = 0;
    frames = [];
    stamp = '';
    candidate = null;
    matcher.reset();
    stopTest();
    matchedAt = -Infinity;
    refresh();
  }
  function stopTest() {
    if (testing) clear();
    testing = false;
  }
  function finish() {
    const template = captureGesture(frames, kind.value);
    cancel();
    if (!template) {
      setMessage(
        'Couldn’t read a clear ' +
          (kind.value === 'auto' ? 'gesture' : kind.value) +
          '. Keep your wrist and fingertips visible and try again.'
      );
      return;
    }
    candidate = template;
    refresh();
    setMessage(upper(template.kind) + ' captured. Try it now to test the match, or save to play in Custom.');
  }
  const tick = () => {
    const now = performance.now();
    if (now >= end) return finish();
    const go = now >= start;
    count.hidden = false;
    count.textContent = go ? 'REC' : Math.ceil((start - now) / 1000);
    dialog.classList.toggle('recording', go);
    $('studioMeter').style.transform = 'scaleX(' + Math.max(0, (now - start) / (end - start)) + ')';
    if (go)
      setMessage(
        now - lastSeen < 240 && tracked
          ? 'Recording · ' + (kind.value === 'pose' ? 'Hold still.' : 'Make your gesture once.')
          : 'Show one full hand in the frame.'
      );
  };
  rec.onclick = () => {
    if (timer != null) {
      cancel();
      setMessage(idle());
      return;
    }
    cancel();
    setMessage('Get ready. Start when you see REC.');
    start = performance.now() + 2000;
    end = start + 1800;
    dialog.scrollTop = 0;
    timer = setInterval(tick, 40);
    tick();
    refresh();
  };
  kind.onchange = () => {
    if (candidate) cancel();
    setMessage(idle());
  };
  effect.onchange = side.onchange = () => {
    if (candidate) {
      matcher.reset();
      stopTest();
      matchedAt = -Infinity;
      setMessage('Try your gesture again to test this mapping.');
    }
  };
  save.onclick = () => {
    if (!candidate) return;
    const error = library.add(candidate, side.value, effect.value, name.value);
    if (error) {
      setMessage(error);
      return;
    }
    cancel();
    name.value = '';
    showList();
    choose('custom');
    setMessage(
      (library.saved ? 'Saved · ' : 'This tab only · ') +
        effect.selectedOptions[0].textContent +
        '. Tap Done to play in Custom.'
    );
  };
  for (const button of modes) button.onclick = () => choose(button.dataset.mode);
  cam.onclick = camera;
  $('studioDone').onclick = () => dialog.close();
  launch.onclick = () => {
    clear();
    cancel();
    showList();
    showMode();
    setMessage(idle());
    dialog.showModal();
    dialog.scrollTop = 0;
  };
  dialog.addEventListener('close', () => {
    cancel();
    name.value = '';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (mode === 'custom' && !library.rows.length) choose('flow');
    if (status === 'wait') camera();
    clear();
  });
  function frame(hands, aspect, now) {
    if (!dialog.open || status !== 'on') return;
    const scale = Math.min(1, 540 / Math.max(feed.videoWidth, feed.videoHeight));
    const w = Math.round(feed.videoWidth * scale),
      h = Math.round(feed.videoHeight * scale);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(-1, 0, 0, 1, w, 0);
    try {
      ctx.drawImage(feed, 0, 0, w, h);
    } catch {
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bones, 0, 0, w, h);
    const hand = hands[0];
    lastSeen = now;
    tracked = hands.length === 1 && hand.points.every((p) => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1);
    let text = !hand
      ? 'Show your hand'
      : hands.length > 1
        ? 'One hand only'
        : !tracked
          ? 'Step back a little'
          : upper(hand.side) + ' · Tracking';
    if (timer != null && now >= start && now < end && tracked) {
      const key = hand.id + '-' + aspect;
      if (stamp !== key) {
        frames = [];
        stamp = key;
      }
      frames.push({ hand, aspect, now });
    }
    if (candidate) {
      const row = { id: 1, template: candidate, side: side.value, effect: effect.value };
      const hits = matcher(tracked ? hands : [], aspect, now, [row]);
      if (hits.length) {
        matchedAt = now;
        testing = true;
        // Cue jumps change the playhead, so preview them visually only.
        const output = actions(hits, [row]);
        if (output.cue == null) play(output);
      } else stopTest();
      if (now - matchedAt < 600) text = 'Matched · ' + effect.selectedOptions[0].textContent;
      else if (tracked && side.value !== 'either' && hand.side !== side.value)
        text = 'Start on the ' + side.value;
    }
    signal.classList.toggle('match', now - matchedAt < 600);
    if (signal.textContent !== text) signal.textContent = text;
  }
  return {
    get mode() {
      return mode;
    },
    get open() {
      return dialog.open;
    },
    get rows() {
      return library.rows;
    },
    frame,
    restore() {
      try {
        if (library.rows.length && localStorage.getItem('sway.custom.active') === 'yes') choose('custom');
      } catch {
        /* Default to Flow. */
      }
    },
    choose,
    cameraStatus(value, error) {
      status = value;
      if (status === 'off') cancel();
      else refresh();
      signal.textContent = 'Looking for a hand';
      setMessage(error || idle());
    },
  };
}
