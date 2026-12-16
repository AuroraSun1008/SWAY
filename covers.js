// Original full-bleed prints, pre-rendered so the disc and the crate can
// use exactly the same artwork without generating textures on page load.
const prints = new Map(
  [
    ['Prism Rush', 'prism'],
    ['Undertow', 'undertow'],
    ['After Hours', 'after'],
    ['Virtual Rush', 'virtual-rush'],
    ['Still', 'still'],
    ['Synesthesia', 'synesthesia'],
    ['The Way It Is', 'the-way-it-is'],
    ["Can't Resist the Groove", 'groove'],
  ].map(([title, slug]) => [title, new URL(`./music/art/${slug}.webp`, import.meta.url).href])
);

export function printURL(track) {
  return track.file ? '' : prints.get(track.title) || '';
}
