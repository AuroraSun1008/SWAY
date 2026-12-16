// Raw card order followed by the order of roles in the visual material.
const recipes = [
  ['Cyber Grape', '634081 3B4778 A690B4 ECD2CF B76342', [1, 0, 2, 4, 3]],
  ['Metallic Pink', 'EDABBE DE5C8F 872D72 411E57 7C4EBB', [3, 2, 1, 4, 0]],
  ['Sapphire', '030812 020764 043780 025EC4 0ECCED', [0, 1, 3, 2, 4]],
  ['Desire', 'EA404D 311131 12447E 0663AA 0E92D2', [1, 2, 0, 3, 4]],
  ['Fuchsia Nebula', '290E7A 6F1CB2 E31AE0 099EA9 A7F9AC', [0, 1, 2, 3, 4]],
  ['Copper', 'DAD4CC 6E3A2A C46837 563622 D28C5A', [3, 1, 2, 4, 0]],
  ['Ochre', '923726 CC8520 D1B8A8 D37094 5A6E4B', [4, 0, 1, 3, 2]],
  ['Pearl Aqua', 'E59288 961F24 4B7289 51BBC3 7ACACC', [2, 1, 3, 0, 4]],
  ['Ion', '020525 0039D0 046BFF BFFF18 CBFDFF', [0,1,2,3,4]],
  ['Infrared', '070310 9D021C FF1531 FF9A14 FFF5C8', [0,1,2,3,4]],
  ['Heatwave', '0C0E17 0025BD FF6400 064BFF FFD13B', [0,1,2,3,4]],
  ['Disco', '0B0019 D30252 FF178C 19CFFF FFF06A', [0,1,2,3,4]],
];
const roles = ['Base', 'Shade', 'Light', 'Trail', 'Sparks'];
const fresh = () => recipes.map(([, colors, indices]) => indices.map((i) => '#' + colors.split(' ')[i]));
const $ = (s) => document.querySelector(s);
export function colorDesk(onUpdate) {
  const original = fresh(),
    swatches = fresh();
  let auto = true,
    index = 4,
    suggested = 4;
  try {
    const s = JSON.parse(localStorage.getItem('sway-palette-v1'));
    if (
      s &&
      Number.isInteger(s.id) &&
      original[s.id] &&
      Array.isArray(s.swatches) &&
      (s.swatches.length === 8 || s.swatches.length === recipes.length) &&
      s.swatches.every(
        (row) => Array.isArray(row) && row.length === 5 && row.every((v) => /^#[0-9a-f]{6}$/i.test(v))
      )
    ) {
      s.swatches.forEach((r, k) => (swatches[k] = r));
      auto = !!s.auto;
      if (!auto) index = s.id;
    }
  } catch {}
  const options = recipes.map(([name, hex], i) => {
    const btn = document.createElement('button');
    const band = document.createElement('div');
    for (const h of hex.split(' ')) {
      const patch = document.createElement('i');
      patch.style.background = '#' + h;
      band.append(patch);
    }
    btn.append(band, name);
    btn.onclick = () => {
      index = i;
      auto = false;
      update();
    };
    $('#paletteOptions').append(btn);
    return btn;
  });
  const chips = roles.map((name, i) => {
    const label = document.createElement('label'),
      chip = document.createElement('i'),
      input = document.createElement('input');
    input.type = 'color';
    input.oninput = () => {
      if (auto) swatches[index] = [...original[index]];
      auto = false;
      swatches[index][i] = input.value;
      update();
    };
    label.append(chip, name, input);
    $('#single').append(label);
    return { input, chip };
  });
  function update() {
    const set = auto ? original[index] : swatches[index];
    onUpdate(set);
    $('#colors i').style.background = 'conic-gradient(' + [...set.slice(2), set[0], set[2]].join(',') + ')';
    $('#auto').setAttribute('aria-pressed', String(auto));
    options.forEach((item, i) => item.setAttribute('aria-pressed', String(i === index)));
    chips.forEach(({ input, chip }, i) => {
      if (input.value !== set[i].toLowerCase()) input.value = set[i];
      chip.style.background = set[i];
      input.title = set[i].toUpperCase();
    });
    try {
      localStorage.setItem('sway-palette-v1', JSON.stringify({ id: index, auto, swatches }));
    } catch {}
  }
  $('#auto').onclick = () => {
    auto = !auto;
    if (auto) index = suggested;
    update();
  };
  $('#resetColor').onclick = () => {
    swatches[index] = [...original[index]];
    update();
  };
  update();
  return (id) => {
    suggested = id;
    if (auto) index = id;
    update();
  };
}
