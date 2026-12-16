import { fingers } from './performance.js';

// Each finger owns a continuous envelope. Interrupting a transition reuses
// the current level and velocity rather than restarting a preset animation.
const names = ['palm', ...fingers];
export function makeLayers() {
  return names.map((name, mode) => ({
    name,
    mode,
    level: 0,
    velocity: 0,
    gain: 0,
    // Influence from the five other possible digit positions. No self feedback.
    links: new Float32Array(5),
  }));
}

export function advanceLayers(layers, hand, dt) {
  const notes = hand.notes;
  const playing = notes?.length > 0;
  const single = fingers.includes(hand.pose) ? hand.pose : 'palm';
  let total = 0;
  // Analytic critically damped step, independent of refresh rate.
  const speed = 21;
  const decay = Math.exp(-speed * dt);
  for (const voice of layers) {
    const active = hand.active && (playing ? notes.includes(voice.name) : voice.name === single);
    const goal = active ? 1 : 0;
    const delta = voice.level - goal;
    const offset = (voice.velocity + speed * delta) * dt;
    voice.level = goal + (delta + offset) * decay;
    voice.velocity = (voice.velocity - speed * offset) * decay;
    if (Math.abs(goal - voice.level) < 0.00015 && Math.abs(voice.velocity) < 0.006) {
      voice.level = goal;
      voice.velocity = 0;
    }
    total += voice.level;
  }
  // Normalize overlapping notes, keeping single notes at their natural level.
  for (const voice of layers) voice.gain = voice.level / Math.max(1, total);
  // A solo change can leave two bright layers visible. Only actually holding
  // two notes together should start a link. Both directions share its fade.
  const attack = 1 - Math.exp(-dt * 16);
  for (let i = 1; i <= 5; i++) {
    const a = layers[i];
    for (let j = i + 1; j <= 5; j++) {
      const b = layers[j];
      const held = hand.active && playing && notes.includes(a.name) && notes.includes(b.name);
      const prev = a.links[j - 1];
      const link = Math.min(a.level, b.level, held ? prev + (1 - prev) * attack : prev);
      a.links[j - 1] = b.links[i - 1] = link > 0.9999 ? 1 : link;
    }
  }
  return Math.min(1, total);
}
