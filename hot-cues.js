// Cue locations belong to a track, in seconds. They never leave this session.
export function bindCues(root, active, deck, notify) {
  const tracks = new Map();
  const buttons = [...root.querySelectorAll('[data-cue]')];
  const win = root.ownerDocument.defaultView;
  const ready = () => active() && deck.playing;
  const clock = (sec) => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
  let slots = [],
    press;

  function render() {
    for (const button of buttons) {
      const i = Number(button.dataset.cue);
      const set = slots[i] != null;
      const label = set ? 'Jump to cue ' + (i + 1) + ' at ' + clock(slots[i]) : 'Set cue ' + (i + 1);
      button.querySelector('span').textContent = set ? clock(slots[i]) : '+';
      button.dataset.set = String(set);
      button.title = label + (set ? ' · Hold or Shift+' + (i + 1) + ' to clear' : '');
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-keyshortcuts', i + 1 + ' Shift+' + (i + 1));
    }
  }
  function fire(i, position) {
    if (!ready() || !Number.isInteger(i) || i < 0 || i >= 4) return false;
    if (slots[i] != null) deck.seek(slots[i]);
    else {
      const time = position ?? deck.time();
      if (!Number.isFinite(time) || time < 0 || time >= deck.duration) return false;
      slots[i] = time;
      render();
      notify('Cue ' + (i + 1) + ' set at ' + clock(time));
    }
    return true;
  }
  function clear(i) {
    if (!ready() || slots[i] == null) return;
    delete slots[i];
    render();
    notify('Cue ' + (i + 1) + ' cleared');
  }
  function cancel() {
    if (!press) return;
    clearTimeout(press.timer);
    press = null;
  }
  for (const button of buttons) {
    const i = Number(button.dataset.cue);
    button.oncontextmenu = (e) => e.preventDefault();
    button.onpointerdown = (e) => {
      if (!ready() || e.button !== 0 || press) return;
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      // Mark the actual downbeat even though a tap and a clear are
      // disambiguated on release. A hold must never seek first.
      press = { id: e.pointerId, position: deck.time() };
      press.timer = setTimeout(() => {
        press = null;
        clear(i);
      }, 550);
    };
    button.onpointercancel = button.onlostpointercapture = (e) => {
      if (press?.id === e.pointerId) cancel();
    };
    button.onpointerup = (e) => {
      if (press?.id !== e.pointerId) return;
      const position = press.position;
      cancel();
      fire(i, position);
    };
    button.onclick = (e) => {
      if (!e.detail && !e.pointerType) fire(i);
    };
  }
  win.addEventListener('blur', cancel);
  win.addEventListener('keydown', (e) => {
    if (
      !ready() ||
      e.repeat ||
      e.defaultPrevented ||
      e.isComposing ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.target.isContentEditable ||
      e.target.closest?.('input,textarea,select,dialog[open]') ||
      !/^Digit[1-4]$/.test(e.code)
    )
      return;
    e.preventDefault();
    const index = Number(e.code.at(-1)) - 1;
    if (e.shiftKey) clear(index);
    else fire(index);
  });
  render();
  return {
    track(id) {
      cancel();
      if (!tracks.has(id)) tracks.set(id, []);
      slots = tracks.get(id);
      render();
    },
    fire,
  };
}
