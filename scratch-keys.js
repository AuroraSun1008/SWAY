// A keyboard key and a touch are independent holds. If both directions
// are pressed, the newest wins until it is released. Cut is independent.
export function bindScratchKeys(root, active, changed) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const keys = new Map([
    ['KeyZ', 'back'],
    ['KeyX', 'forward'],
    ['KeyC', 'cut'],
  ]);
  const held = new Map();
  const buttons = new Map();
  let speed = null,
    cut = false;

  function render(silent = false) {
    let platter = null,
      muted = false;
    for (const action of held.values()) {
      if (action === 'cut') muted = true;
      else platter = action;
    }
    const velocity = platter === null ? null : platter === 'back' ? -1.5 : 1.5;
    if (speed === velocity && cut === muted) return;
    speed = velocity;
    cut = muted;
    for (const [button, action] of buttons)
      button.setAttribute('aria-pressed', String(action === 'cut' ? cut : action === platter));
    if (!silent) changed({ speed, cut });
  }

  function release(id) {
    if (held.delete(id)) render();
  }

  function clear(silent = false) {
    const ids = [...held.keys()];
    held.clear();
    for (const id of ids) {
      if (typeof id !== 'number') continue;
      for (const button of buttons.keys()) {
        if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
      }
    }
    render(silent);
  }

  for (const [code, action] of keys) {
    const button = root.querySelector('[data-scratch="' + action + '"]');
    buttons.set(button, action);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-keyshortcuts', code.slice(-1));
    button.addEventListener('pointerdown', (e) => {
      if (!active() || e.button !== 0) return;
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      held.set(e.pointerId, action);
      render();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, (e) => {
        if (held.get(e.pointerId) === action) release(e.pointerId);
      });
    }
    button.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  win.addEventListener('keydown', (e) => {
    if (
      !active() ||
      e.defaultPrevented ||
      e.isComposing ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.target.isContentEditable ||
      e.target.closest?.('input:not([type=range]),textarea,select,[role=textbox]')
    )
      return;
    const focused = e.code === 'Space' || e.code === 'Enter';
    const action = focused ? buttons.get(e.target) : keys.get(e.code);
    if (!action) return;
    e.preventDefault();
    if (e.repeat || held.has(e.code)) return;
    held.set(e.code, action);
    render();
  });
  win.addEventListener('keyup', (e) => release(e.code));
  win.addEventListener('blur', () => clear());
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) clear();
  });
  return () => clear(true);
}
