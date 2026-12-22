// The text of settings.json as config.py's decode_settings() reads it. No
// electron import: unit-tested with `node --test`.
//
// NoType writes UTF-8, but a file edited by hand can come back with a BOM
// (Notepad), as UTF-16 (PowerShell's `>` and Out-File) or in the ANSI code
// page (Set-Content in Windows PowerShell), read as windows-1252, the Western
// European one. Read as plain UTF-8, UTF-16 is no JSON at all and ANSI turns
// every umlaut into U+FFFD, which the next save makes permanent. Throws for
// UTF-16 of odd length, which config.py can't decode either: broken.
const fs = require('fs');

function decodeSettings(buf) {
  const utf16 = buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff));
  if (utf16 && buf.length % 2) throw new TypeError('UTF-16 of odd length');
  if (utf16 && buf[0] === 0xff) return buf.subarray(2).toString('utf16le');
  if (utf16) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  if (isUtf8(buf)) {
    const text = buf.toString('utf-8');
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }
  return buf.toString('latin1').replace(/[\x80-\x9f]/g, (c) => CP1252_80_9F[c.charCodeAt(0) - 0x80]);
}

// windows-1252 is Latin-1 except for 0x80–0x9F, mapped here by hand: the
// TextDecoder('windows-1252') of Electron 33's Node 20 (and Node 22) decodes
// those as Latin-1 control characters, so „Zitat“ came back as \x84Zitat\x93.
// The five bytes cp1252 leaves undefined become U+FFFD, like config.py's
// errors="replace".
const CP1252_80_9F =
  '€�‚ƒ„…†‡ˆ‰Š‹Œ�Ž�' +
  '�‘’“”•–—˜™š›œ�žŸ';

function isUtf8(buf) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch (_) {
    return false;
  }
}

// settings.json parsed. Throws like JSON.parse(fs.readFileSync(…)) did.
function readSettings(file) {
  return JSON.parse(decodeSettings(fs.readFileSync(file)));
}

module.exports = { decodeSettings, readSettings };
