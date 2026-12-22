'use strict';
// What the user can shape about the overlay beyond its style: a color of
// their own, the size and the finish of the radio. main.js, overlay.html and
// settings.html all read it from here (require in Node, a script tag in a page).
// Polly's frames are painted here too, for the overlay and for its thumbnail.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.NoTypeLook = make();
})(typeof self !== 'undefined' ? self : this, () => {
  const SIZES = { small: 0.85, normal: 1, large: 1.2 };
  // auto: walnut in Dark, white in Petrol
  const RADIO_CASES = ['auto', 'walnut', 'white', 'petrol'];
  const DEFAULT_COLOR = '#ff5c8a';

  const sizeOf = (id) => (Object.prototype.hasOwnProperty.call(SIZES, id) ? SIZES[id] : 1);
  const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const radioCase = (id, world) => (id !== 'auto' && RADIO_CASES.includes(id) ? id : world === 'petrol' ? 'white' : 'walnut');

  // OKLCH, so "a bit lighter" and "a bit further around the wheel" look the
  // same for every color.
  const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  function toLch(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, C: Math.hypot(A, B), h: Math.atan2(B, A) };
  }
  function toRgb(L, C, h) {
    const A = C * Math.cos(h), B = C * Math.sin(h);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  }
  // Out of what a screen can show: less chroma until it fits, same hue.
  function toHex(L, C, h) {
    let rgb = toRgb(L, C, h);
    for (let i = 0; i < 40 && rgb.some((v) => v < -0.0005 || v > 1.0005); i++) { C *= 0.94; rgb = toRgb(L, C, h); }
    return '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, toGamma(Math.max(0, v)))) * 255).toString(16).padStart(2, '0')).join('');
  }

  // One color → the set every overlay style paints with, in the shape of the
  // built-in accents. Too dark a color is lifted: it has to glow on black.
  function palette(color) {
    const hex = isColor(color) ? color.toLowerCase() : DEFAULT_COLOR;
    const { L: l0, C, h } = toLch(hex);
    const L = Math.max(0.64, l0), deg = Math.PI / 180;
    const main = l0 >= 0.64 ? hex : toHex(L, C, h);
    // Very light colors get their second and third tone below them, yellow
    // moves toward amber instead of green.
    const up = (d) => (L > 0.84 ? L - d * 0.7 : L + d);
    const turn = (h > 75 * deg && h < 125 * deg ? -1 : 1) * deg;
    const grey = C < 0.03;
    const bar = [main, toHex(up(0.05), C * 0.94, h + 8 * turn), toHex(up(0.09), C * 0.9, h + 32 * turn)];
    const rgb = [1, 3, 5].map((i) => parseInt(main.slice(i, i + 2), 16)).join(',');
    return {
      bar,
      ring: grey ? [main, toHex(L * 0.62, C, h), main, toHex(L * 0.45, C, h)]
        : [main, toHex(Math.min(0.8, up(0.04)), C, h + 42 * turn), toHex(Math.min(0.76, L), C, h - (turn < 0 ? 14 : 38) * turn), bar[1]],
      glow: rgb,
      hi: toHex(Math.max(0.94, L), Math.min(C, 0.16) * 0.4, h),
    };
  }

  // Frame i of Polly's sheet with the crest and wing tips in the accent.
  // base and tint are the loaded sheets, bar the colors of the accent.
  const POLLY = { w: 192, h: 220, cols: 8 };
  function pollyFrame(base, tint, i, { accent, world, bar }) {
    const { w, h, cols } = POLLY, at = [i % cols * w, Math.floor(i / cols) * h, w, h, 0, 0, w, h];
    const canvas = (paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d')); return c; };
    const color = canvas((x) => {
      x.drawImage(tint, ...at);
      x.globalCompositeOperation = 'source-in';
      const g = x.createLinearGradient(w * 0.12, h * 0.45, w * 0.72, h * 0.05);
      // Aurora runs through all of its colors, any other accent keeps to one with a sheen
      const stops = world === 'petrol' ? ['#1b9a93'] : accent === 'mono' ? ['#6d737d'] : accent === 'aurora' ? bar : bar.slice(0, 2);
      stops.forEach((c, k) => g.addColorStop(k / Math.max(1, stops.length - 1), c));
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    });
    return canvas((x) => {
      x.drawImage(base, ...at);
      x.globalCompositeOperation = 'multiply'; x.drawImage(color, 0, 0);
      x.globalCompositeOperation = 'destination-in'; x.drawImage(base, ...at);
    });
  }

  return { SIZES, RADIO_CASES, DEFAULT_COLOR, sizeOf, isColor, radioCase, palette, POLLY, pollyFrame };
});
