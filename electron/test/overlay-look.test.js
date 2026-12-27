const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const look = require('../lib/overlay-look');
const { SIZES, STYLES, RADIO_CASES, DEFAULT_COLOR, ACCENTS, ACCENT_NAMES, sizeOf, isColor, radioCase, palette, accentOf, onLight, styleName, accentName } = look;

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf-8');
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
// Relative luminance (WCAG): how bright a color is on black
const light = (hex) => rgb(hex).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

test('sizes: unknown ones count as normal', () => {
  assert.deepStrictEqual(Object.keys(SIZES).map(sizeOf), [0.85, 1, 1.2]);
  for (const bad of ['huge', '', null, undefined, 'constructor', 2]) assert.strictEqual(sizeOf(bad), 1);
});

test('only #rrggbb is a color', () => {
  for (const good of ['#ff5c8a', '#FFFFFF', DEFAULT_COLOR]) assert.ok(isColor(good), good);
  for (const bad of ['ff5c8a', '#fff', 'red', '#ff5c8a;', 'url(x)', '', null, 7]) assert.ok(!isColor(bad), String(bad));
});

test('radio case: automatic follows the design, a choice stays', () => {
  assert.strictEqual(radioCase('auto', 'dark'), 'black');
  assert.strictEqual(radioCase('auto', 'frosted'), 'white');
  assert.strictEqual(radioCase('walnut', 'frosted'), 'walnut');
  assert.strictEqual(radioCase('white', 'dark'), 'white');
  assert.strictEqual(radioCase('petrol', 'dark'), 'black');   // retired: like automatic
  assert.strictEqual(radioCase('../x', 'dark'), 'black');
  assert.deepStrictEqual(RADIO_CASES, ['auto', 'walnut', 'white']);
  // Each has its look in the overlay; black is what the radio wears without one.
  const page = read('overlay.html');
  for (const c of ['white', 'walnut']) assert.ok(page.includes(`[data-radio="${c}"]`), c);
});

test('palette: a color that glows stays as it is, a dark one is lifted', () => {
  assert.strictEqual(palette('#FF5C8A').bar[0], '#ff5c8a');
  assert.strictEqual(palette('#ff5c8a').glow, '255,92,138');
  assert.strictEqual(palette('nonsense').bar[0], DEFAULT_COLOR);
  for (const dark of ['#000000', '#00003a', '#101010', '#3a0000', '#003300']) {
    const { bar } = palette(dark);
    assert.ok(light(bar[0]) > 0.15, `${dark} -> ${bar[0]}`);
  }
});

test('palette: every color gives a full set of valid colors', () => {
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) {
    const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    const p = palette(hex);
    assert.strictEqual(p.bar.length, 3);
    assert.strictEqual(p.ring.length, 4);
    for (const c of [...p.bar, ...p.ring, p.hi]) assert.ok(isColor(c), `${hex} -> ${c}`);
    assert.match(p.glow, /^\d+,\d+,\d+$/);
  }
});

// The ring of Halo runs through all four: a pale one looks like a hole in it.
test('palette: yellow keeps its color all the way round', () => {
  for (const hex of ['#ffd000', '#ffee00', '#ffb340']) for (const c of palette(hex).ring) {
    const [r, , b] = rgb(c);
    assert.ok(r - b > 90, `${hex} -> ${c}`);
  }
});

// The accents keep their hue on Frosted Light; only what is too pale to read
// on white gets darker.
test('accents: on a light surface the color stays and reads', () => {
  const hue = (hex) => {
    const [r, g, b] = rgb(hex), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    return (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  };
  assert.deepStrictEqual(Object.keys(ACCENTS).concat('custom').sort(), Object.keys(ACCENT_NAMES).sort());
  for (const id of Object.keys(ACCENTS)) {
    const dark = accentOf(id), pale = onLight(dark);
    assert.strictEqual(pale.bar.length, dark.bar.length);
    for (const [i, c] of pale.bar.entries()) {
      assert.ok(isColor(c), `${id} ${c}`);
      assert.ok(1.05 / (light(c) + 0.05) >= 3, `${id}: ${c} on white`);
      if (id === 'mono') continue;   // greys have no hue
      const off = Math.abs(hue(c) - hue(dark.bar[i]));
      assert.ok(Math.min(off, 360 - off) < 16, `${id}: ${dark.bar[i]} -> ${c}`);
    }
  }
  assert.strictEqual(accentOf('custom', '#ff5c8a').bar[0], '#ff5c8a');
  assert.strictEqual(accentOf('petrol'), ACCENTS.mint);
});

test('every style and accent has a name in both languages', () => {
  for (const lang of ['de', 'en']) {
    for (const id of Object.keys(STYLES)) assert.notStrictEqual(styleName(id, lang), id, id);
    for (const id of Object.keys(ACCENT_NAMES)) assert.notStrictEqual(accentName(id, lang), id, id);
  }
  assert.strictEqual(styleName('dragon', 'de'), 'Drache');
  assert.strictEqual(styleName('constructor', 'de'), 'constructor');
});

// The styles live in four places: here with their window sizes, the shapes and
// renderers of the overlay, the cards of the settings.
test('every style is known to the overlay and the settings', () => {
  const block = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
  const ids = Object.keys(STYLES).sort();
  const settings = read('settings.html'), page = read('overlay.html');
  assert.strictEqual(ids.length, 17);
  const cards = [...block(settings, 'const OVL_GROUPS = {', '\n  };').matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepStrictEqual(cards, ids);
  const shapes = [...page.matchAll(/body\[data-style="(\w+)"\]\s+\.s-\1\b/g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(shapes)].sort(), ids);
  for (const id of ids) assert.match(page, new RegExp(`class="[^"]*\\bs-${id}\\b`), id);
  // Drawn on a canvas, or bars and text only.
  const drawn = [...block(page, 'const RENDER = {', '\n};').matchAll(/(\w+): render/g)].map((m) => m[1]);
  assert.deepStrictEqual(ids.filter((id) => !drawn.includes(id)), ['chip', 'cursor', 'pill']);
});

// ── Settings of older versions ──

// normalizeOverlayConfig() of main.js, run on a stored config
function migrated(stored) {
  const main = read('main.js').replace(/\r\n/g, '\n');
  const from = main.indexOf('const OVERLAY_STYLES = '), start = main.indexOf('function normalizeOverlayConfig()');
  const code = main.slice(from, main.indexOf('\n}\n', start) + 2);
  const box = vm.createContext({ overlayLook: look, config: { ...stored } });
  const changed = vm.runInContext(`${code}; normalizeOverlayConfig()`, box);
  return { changed, config: { ...box.config } };
}
const NOW = {
  overlay_style: 'polly', overlay_theme: 'light', overlay_position: 'top', overlay_accent: 'mint',
  overlay_color: '#ff5c8a', overlay_size: 'large', overlay_radio_case: 'white',
};

test('migration: what is current stays untouched', () => {
  assert.deepStrictEqual(migrated(NOW), { changed: false, config: NOW });
  for (const theme of ['dark', 'light', 'system']) assert.strictEqual(migrated({ ...NOW, overlay_theme: theme }).changed, false);
  for (const id of Object.keys(STYLES)) assert.strictEqual(migrated({ ...NOW, overlay_style: id }).changed, false, id);
});

test('migration: Petrol becomes Frosted Light, everything else is kept', () => {
  const old = { ...NOW, overlay_theme: 'petrol', overlay_radio_case: 'petrol', overlay_accent: 'violet' };
  assert.deepStrictEqual(migrated(old), {
    changed: true, config: { ...old, overlay_theme: 'light', overlay_radio_case: 'auto' },
  });
  assert.strictEqual(migrated({ ...NOW, overlay_theme: 'sage' }).config.overlay_theme, 'light');
});

test('migration: retired styles get their successor, nonsense the default', () => {
  assert.strictEqual(migrated({ ...NOW, overlay_style: 'sage' }).config.overlay_style, 'line');
  assert.strictEqual(migrated({ ...NOW, overlay_style: 'pulse' }).config.overlay_style, 'halo');
  const top = migrated({ ...NOW, overlay_style: 'amoled_top', overlay_position: undefined }).config;
  assert.deepStrictEqual([top.overlay_style, top.overlay_position], ['amoled', 'top']);
  const odd = migrated({ overlay_style: 'x', overlay_position: 'y', overlay_accent: 'petrol', overlay_color: 'red', overlay_size: 9 });
  assert.deepStrictEqual(odd.config, {
    overlay_style: 'pill', overlay_position: 'bottom', overlay_accent: 'mint', overlay_color: DEFAULT_COLOR,
    overlay_size: 'normal', overlay_radio_case: 'auto',
  });
});
