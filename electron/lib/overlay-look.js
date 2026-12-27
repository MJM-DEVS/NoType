'use strict';
// What the user can shape about the overlay beyond its style: the accent or a
// color of their own, the size and the finish of the radio. main.js, overlay.html
// and the settings all read it from here (require in Node, a script tag in a page).
// Polly's frames are painted here too, for the overlay and for its thumbnails.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.NoTypeLook = make();
})(typeof self !== 'undefined' ? self : this, () => {
  const SIZES = { small: 0.85, normal: 1, large: 1.2 };
  // auto: black in AMOLED, white in Frosted Light
  const RADIO_CASES = ['auto', 'walnut', 'white'];
  const DEFAULT_COLOR = '#ff5c8a';

  // Every style with the window it needs, in the order the settings list them.
  // Most sit centered, `bottom` and `top` px from the edge of the screen; one
  // with `right` hangs that far from the right edge. The sizes hold the shape
  // at its widest plus what glows around it.
  const STYLES = {
    pill:   { w: 648, h: 92,  bottom: 10, top: 0 },   // grows with the text, up to 600×46
    chip:   { w: 372, h: 72,  bottom: 4,  top: 4, right: 4 },   // up to 340×40, at the right edge
    pulseline: { w: 624, h: 88, bottom: 10, top: 0 }, // up to 580×50
    cursor: { w: 652, h: 90,  bottom: 10, top: 0 },   // up to 610×52
    vu:     { w: 600, h: 116, bottom: 4,  top: 0 },   // display 560×78
    amoled: { w: 716, h: 96,  bottom: 12, top: 0 },   // pill 680×60
    matrix: { w: 716, h: 112, bottom: 10, top: 0 },   // card 680×76
    island: { w: 648, h: 116, bottom: 6,  top: 0 },   // morphing shape, ≤600×72
    halo:   { w: 616, h: 118, bottom: 0,  top: 0 },   // capsule 560×58 + rim glow
    line:   { w: 700, h: 96,  bottom: 10, top: 0 },   // pill 660×58
    neon:   { w: 700, h: 100, bottom: 8,  top: 0 },   // capsule 660×58 + the light at its edge
    radio:  { w: 712, h: 116, bottom: 6,  top: 0 },   // case 672×78
    polly:  { w: 612, h: 136, bottom: 6,  top: 0 },   // cockatoo 96×110 + bubble 474×58
    buddy:  { w: 584, h: 112, bottom: 8,  top: 0 },   // the four of one family:
    slime:  { w: 584, h: 112, bottom: 8,  top: 0 },   //   tile 76×76 + bubble 446×52
    dragon: { w: 584, h: 112, bottom: 8,  top: 0 },
    mimic:  { w: 584, h: 112, bottom: 8,  top: 0 },
  };

  // What the styles and accents are called, for every window that shows them.
  const NAMES = {
    pill: 'Dynamic Pill', chip: 'Compact Corner Chip', pulseline: 'Pulse Line', cursor: 'Type Cursor', vu: 'Precision VU',
    amoled: 'AMOLED Bar', matrix: 'Dot Matrix', island: 'Island', halo: 'Halo', line: { de: 'Linie', en: 'Line' },
    neon: 'Neon', radio: 'Radio', polly: 'Polly', buddy: 'Buddy', slime: { de: 'Schleim', en: 'Slime' },
    dragon: { de: 'Drache', en: 'Dragon' }, mimic: 'Mimic',
  };
  const ACCENT_NAMES = {
    mint: 'Mint', mono: 'Mono', aurora: 'Aurora', blue: { de: 'Blau', en: 'Blue' }, violet: { de: 'Violett', en: 'Violet' },
    red: { de: 'Rot', en: 'Red' }, amber: { de: 'Bernstein', en: 'Amber' }, custom: { de: 'Eigene Farbe', en: 'Your own color' },
  };
  const nameIn = (names, id, lang) => {
    const name = Object.prototype.hasOwnProperty.call(names, id) ? names[id] : id;
    return typeof name === 'string' ? name : name && (name[lang] || name.en);
  };
  const styleName = (id, lang) => nameIn(NAMES, id, lang);
  const accentName = (id, lang) => nameIn(ACCENT_NAMES, id, lang);

  const sizeOf = (id) => (Object.prototype.hasOwnProperty.call(SIZES, id) ? SIZES[id] : 1);
  const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const radioCase = (id, world) => (id !== 'auto' && RADIO_CASES.includes(id) ? id : world === 'frosted' ? 'white' : 'black');

  // The built-in accents. bar: what bars and lines run through, ring: the colors
  // around the Halo, glow: the first one as r,g,b, hi: its white-hot end.
  const ACCENTS = {
    mint:   { bar: ['#2fdcb6', '#4fe3c4', '#63d8e6'], ring: ['#2fdcb6', '#57c9f2', '#7f9bff', '#4fe3c4'], glow: '47,220,182',  hi: '#c9fff2' },
    mono:   { bar: ['#e8e8ea', '#f4f4f5', '#c9c9ce'], ring: ['#ffffff', '#8a8a90', '#ffffff', '#5a5a60'], glow: '232,232,234', hi: '#ffffff' },
    violet: { bar: ['#c084fc', '#b19cff', '#8f9bff'], ring: ['#c084fc', '#f472b6', '#818cf8', '#c084fc'], glow: '192,132,252', hi: '#f3e8ff' },
    blue:   { bar: ['#60a5fa', '#7cb8ff', '#7ddcfb'], ring: ['#60a5fa', '#818cf8', '#7ddcfb', '#60a5fa'], glow: '96,165,250',  hi: '#dbeafe' },
    aurora: { bar: ['#f472b6', '#fb923c', '#a78bfa', '#5cc8f7'], ring: ['#fb923c', '#f472b6', '#a78bfa', '#5cc8f7'], glow: '244,114,182', hi: '#ffe4f1' },
    red:    { bar: ['#fb7185', '#ff8f8f', '#ffa98f'], ring: ['#fb7185', '#fbaa3c', '#f43f7e', '#fb7185'], glow: '251,113,133', hi: '#ffe4e6' },
    amber:  { bar: ['#fbbf24', '#fcae3a', '#fde047'], ring: ['#fbbf24', '#fb8a3c', '#fde047', '#fbbf24'], glow: '251,191,36',  hi: '#fef3c7' },
  };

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

  // The set for an accent id: a built-in one, or the user's own color.
  const accentOf = (id, color) => (id === 'custom' ? palette(color) : Object.prototype.hasOwnProperty.call(ACCENTS, id) ? ACCENTS[id] : ACCENTS.mint);

  // The same accent for lines and bars on a light surface: hue and chroma stay,
  // only the lightness is capped, so it still reads (3:1 on white).
  const LINE_L = 0.62;
  function darker(hex) {
    const { L, C, h } = toLch(hex);
    return L <= LINE_L ? hex : toHex(LINE_L, C, h);
  }
  function onLight(pal) {
    const bar = pal.bar.map(darker);
    return { ...pal, bar, ring: pal.ring.map(darker), glow: [1, 3, 5].map((i) => parseInt(bar[0].slice(i, i + 2), 16)).join(',') };
  }

  // Frame i of Polly's sheet with the crest and wing tips in the accent.
  // base and tint are the loaded sheets, bar the colors of the accent.
  const POLLY = { w: 192, h: 220, cols: 8 };
  function pollyFrame(base, tint, i, { accent, bar }) {
    const { w, h, cols } = POLLY, at = [i % cols * w, Math.floor(i / cols) * h, w, h, 0, 0, w, h];
    const canvas = (paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d')); return c; };
    const color = canvas((x) => {
      x.drawImage(tint, ...at);
      x.globalCompositeOperation = 'source-in';
      const g = x.createLinearGradient(w * 0.12, h * 0.45, w * 0.72, h * 0.05);
      // Aurora runs through all of its colors, any other accent keeps to one with a sheen
      const stops = accent === 'mono' ? ['#6d737d'] : accent === 'aurora' ? bar : bar.slice(0, 2);
      stops.forEach((c, k) => g.addColorStop(k / Math.max(1, stops.length - 1), c));
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    });
    return canvas((x) => {
      x.drawImage(base, ...at);
      x.globalCompositeOperation = 'multiply'; x.drawImage(color, 0, 0);
      x.globalCompositeOperation = 'destination-in'; x.drawImage(base, ...at);
    });
  }

  return { SIZES, STYLES, NAMES, ACCENT_NAMES, styleName, accentName, RADIO_CASES, DEFAULT_COLOR, ACCENTS, sizeOf, isColor, radioCase, palette, accentOf, onLight, POLLY, pollyFrame };
});
