// A transcript as paragraphs, as a text file and as subtitles.
// segments: [[start, end, text], …] in seconds, as the backend sends them.
(function (root) {
  const PAUSE = 1.6;            // a break this long starts a new paragraph
  const LONG = 420;             // and from this length on the next full stop does
  const LINE = 42, LINES = 2;   // what fits under a picture and can be read in time
  const two = (n) => String(n).padStart(2, '0');

  function paragraphs(segments) {
    const out = [];
    let end = 0;
    for (const [from, to, said] of segments) {
      const text = String(said).trim();
      if (!text) continue;
      const last = out[out.length - 1];
      const full = last && last.text.length >= LONG && /[.!?…]["”“»)]?$/.test(last.text);
      if (last && !full && from - end < PAUSE) last.text += ` ${text}`;
      else out.push({ start: from, text });
      end = to;
    }
    return out;
  }

  function clock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
  }

  const toText = (segments) => paragraphs(segments).map((p) => p.text).join('\n\n');

  // The words in lines of LINE characters. A word longer than that keeps its own.
  function wrap(text) {
    const lines = [];
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const last = lines.length - 1;
      if (last >= 0 && lines[last].length + 1 + word.length <= LINE) lines[last] += ` ${word}`;
      else lines.push(word);
    }
    return lines;
  }

  function stamp(seconds) {
    const ms = Math.max(0, Math.round(seconds * 1000));
    return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`;
  }

  // Each segment becomes as many subtitles as its text needs. They share its
  // time by the length of their text.
  function toSrt(segments) {
    const cues = [];
    for (const [from, to, said] of segments) {
      const lines = wrap(String(said));
      const total = lines.reduce((n, line) => n + line.length, 0);
      let start = from;
      for (let i = 0; i < lines.length; i += LINES) {
        const part = lines.slice(i, i + LINES);
        const size = part.reduce((n, line) => n + line.length, 0);
        const end = start + (to - from) * size / total;
        cues.push(`${cues.length + 1}\n${stamp(start)} --> ${stamp(end)}\n${part.join('\n')}\n`);
        start = end;
      }
    }
    return cues.join('\n');
  }

  const api = { paragraphs, clock, toText, toSrt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoTypeAudioFormat = api;
})(typeof window !== 'undefined' ? window : globalThis);
