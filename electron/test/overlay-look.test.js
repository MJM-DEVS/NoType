const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { SIZES, RADIO_CASES, DEFAULT_COLOR, sizeOf, isColor, radioCase, palette } = require('../lib/overlay-look');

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
  assert.strictEqual(radioCase('auto', 'dark'), 'walnut');
  assert.strictEqual(radioCase('auto', 'petrol'), 'white');
  assert.strictEqual(radioCase('petrol', 'dark'), 'petrol');
  assert.strictEqual(radioCase('../x', 'dark'), 'walnut');
  for (const c of RADIO_CASES.slice(1)) assert.ok(fs.existsSync(path.join(__dirname, `../assets/overlay/radio-${c}.webp`)), c);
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

// The styles live in four places: window sizes, the renderers, the cards.
test('every style is known to the main process, the overlay and the settings', () => {
  const block = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
  const main = [...block(read('main.js'), 'const OVERLAY_STYLES = {', '\n};').matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]).sort();
  const cards = [...block(read('settings.html'), 'const OVL_STYLES = [', ']').matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  const page = [...block(read('overlay.html'), 'const STYLES = [', ']').matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  assert.strictEqual(main.length, 12);
  assert.deepStrictEqual(cards, main);
  assert.deepStrictEqual(page, main);
});
