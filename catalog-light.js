import * as T from './vendor/three/three.module.min.js';
import { backdrop } from './backdrop.js';
import { deckTheme } from './paper.js';

// The player keeps its own paper under the library. Only the visible record
// affects Discs. Hold a single colour per playlist in Index so scanning many
// titles with the pointer never causes a full-screen flash on each row.
export function catalogLight(root, onTheme) {
  const canvas = document.createElement('canvas');
  canvas.id = 'libraryLight';
  canvas.setAttribute('aria-hidden', 'true');
  root.prepend(canvas);
  let scene,
    renderer,
    camera,
    light,
    last = 0,
    width,
    height,
    paper,
    index;
  function setup() {
    try {
      renderer = new T.WebGLRenderer({
        canvas,
        alpha: true,
        powerPreference: 'low-power',
        depth: false,
      });
      scene = new T.Scene();
      camera = new T.Camera();
      light = backdrop(scene);
      root.addEventListener('pointermove', (event) => {
        if (!width || !height) return;
        aimX = event.clientX / width - 0.5;
        aimY = event.clientY / height - 0.5;
      });
      root.addEventListener('pointerleave', () => {
        aimX = aimY = 0;
      });
    } catch {
      // Keep the CSS reflection when WebGL is unavailable.
      canvas.hidden = true;
    }
  }
  let px = 0,
    py = 0,
    aimX = 0,
    aimY = 0;
  function set(next, asIndex) {
    if (paper === next && index === asIndex) return;
    if (!renderer && !canvas.hidden) setup();
    paper = next;
    index = asIndex;
    const theme = deckTheme(paper);
    for (const [key, value] of Object.entries({ paper, ...theme }))
      document.body.style.setProperty('--lib-' + key, value);
    onTheme(paper, theme);
    light?.setPaper(paper);
    last = 0;
  }
  function draw(t, motion) {
    if (!light) return;
    const w = root.clientWidth,
      h = root.clientHeight;
    if (!w || !h) return;
    const resized = width !== w || height !== h;
    if (!resized && last && (motion.reduced || t - last < 30)) return;
    if (resized) {
      width = w;
      height = h;
      const scale = Math.min(1, 1550 / w, 1024 / h);
      renderer.setSize(Math.round(w * scale), Math.round(h * scale), false);
    }
    const small = w < 710 && h > w;
    const x = small ? 0 : w * (index ? 0.24 : 0.06 + motion.zoom * 0.15);
    const y = small ? h * (index ? -0.135 : -0.055) : 0;
    const radius = small ? Math.min(w * 0.42, h * 0.25) : Math.min(w * 0.23, h * 0.385);
    light.resize(w, h, x, y, radius, small);
    const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
    last = t;
    px += (aimX - px) * (1 - Math.exp(-dt * 6));
    py += (aimY - py) * (1 - Math.exp(-dt * 6));
    light.draw(dt, motion.playing ? motion.levels() : null, {
      playing: motion.playing,
      px,
      py,
      drag: motion.drag,
      sweep: 0,
      transition: 1,
      reduced: motion.reduced,
      live: false,
    });
    renderer.render(scene, camera);
  }
  return { set, draw };
}
