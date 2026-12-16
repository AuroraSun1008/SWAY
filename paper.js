// The printed album, deck and stage are separate palettes. Pair each deck
// with a shadow and a spectral highlight for the light cast by its disc.
const lights = {
  '#003bff': ['#000992', '#00dfff', '#ff9600'],
  '#d60040': ['#76002e', '#ff6912', '#edff00'],
  '#ff5a00': ['#ff1726', '#ffdd00'],
  '#ff4627': ['#fc005c', '#ffbf00'],
  '#e4ff00': ['#81dc00', '#fffebc'],
  '#ff2492': ['#eb0054', '#ff964d'],
  '#35ff62': ['#00b884', '#d4ff00'],
  '#00edff': ['#0084ff', '#9effda'],
};

export function deckTheme(paper) {
  const [shadow, flare, accent] = lights[paper] ?? ['#000000', '#ffffff'];
  return {
    shadow,
    flare,
    ink: accent ? '#ffffff' : '#090909',
    action: accent || '#090909',
    label: accent ? '#090909' : '#ffffff',
  };
}

// The metal picks up the colour of the surrounding paper.
export function reflection(paper) {
  return [1, 3, 5].map((i) => (parseInt(paper.slice(i, i + 2), 16) / 255) ** 1.55);
}

// A colour family votes as a whole, so a red-orange gradient can still
// dominate a print with dark outlines and small blue or purple accents.
function opposite(r, g, b, high, range) {
  const sector = high === r ? (g - b) / range : high === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  const hue = (sector * 60 + 360) % 360;
  if (hue < 68 || hue >= 345) return '#003bff'; // red through gold
  if (hue < 165) return '#ff2492'; // green
  if (hue < 194) return '#ff4627'; // cyan
  if (hue < 246) return '#ff5a00'; // blue
  if (hue < 292) return '#e4ff00'; // violet
  return '#35ff62'; // pink
}

export function paperForRim(data, size) {
  const votes = new Map();
  for (let i = 0; i < size * size; i++) {
    const x = (((i % size) + 0.5) * 2) / size - 1;
    const y = ((Math.floor(i / size) + 0.5) * 2) / size - 1;
    const radius = Math.hypot(x, y);
    const k = i * 4;
    if (radius < 0.8 || radius > 0.976 || data[k + 3] < 128) continue;
    const r = data[k],
      g = data[k + 1],
      b = data[k + 2];
    const high = Math.max(r, g, b);
    const range = high - Math.min(r, g, b);
    // Avoid assigning a hue to shadows, film grain or off-white paper.
    const neutral = high < 40 || range < Math.max(18, high * 0.11);
    const paper = neutral ? (high < 128 ? '#00edff' : '#003bff') : opposite(r, g, b, high, range);
    const weight = neutral ? 0.34 : 0.4 + 0.6 * (range / 255);
    votes.set(paper, (votes.get(paper) || 0) + weight);
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '#003bff';
}

export function samplePaper(print, fallback) {
  // Some privacy settings disable canvas readback. Keep the track playable
  // and its existing background intact in that case.
  try {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 40;
    const ctx = probe.getContext('2d');
    ctx.drawImage(print, 0, 0, 40, 40);
    return paperForRim(ctx.getImageData(0, 0, 40, 40).data, 40);
  } catch {
    return fallback;
  }
}
