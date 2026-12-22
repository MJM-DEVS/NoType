// Reads a zip file: just enough for an extension pack, without a dependency.
// Nothing touches the disk here, and a name that could end up outside the
// target folder makes the whole file invalid.
const zlib = require('zlib');

const LIMIT_FILES = 2000;
const LIMIT_BYTES = 256 * 1024 * 1024;

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Relative, forward slashes, no way up, no drive, no alternate data stream.
function safeName(name) {
  return name.length > 0 && name.length < 200
    && !/[\\:*?"<>|\x00-\x1f]/.test(name)
    && name.split('/').every((part) => part !== '' && !/^\.+$/.test(part) && !/[. ]$/.test(part));
}

// Returns [{ name, data() }] for every file in the archive. Throws on
// anything odd.
function unzip(buf, { maxFiles = LIMIT_FILES, maxBytes = LIMIT_BYTES } = {}) {
  const bad = (why) => new Error(`not a usable zip file: ${why}`);
  // The end record is the last thing, behind it only a comment (< 64 KiB).
  let end = buf.length - 22;
  const lowest = Math.max(0, end - 0xffff);
  while (end >= lowest && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < lowest || end < 0) throw bad('no directory');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) throw bad('zip64');
  if (count > maxFiles) throw bad('too many files');

  const files = [];
  const seen = new Set();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw bad('broken directory');
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const packed = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const skip = buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    at += 46 + nameLen + skip;
    if (name.endsWith('/')) continue;   // folders come with their files
    if (!safeName(name)) throw bad('unsafe name');
    if (seen.has(name.toLowerCase())) throw bad('a name twice');
    seen.add(name.toLowerCase());
    if (flags & 1) throw bad('encrypted');
    if (method !== 0 && method !== 8) throw bad('unknown compression');
    total += size;
    if (total > maxBytes) throw bad('too large');
    files.push({
      name,
      data() {
        if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw bad('broken entry');
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        if (start + packed > buf.length) throw bad('cut off');
        const raw = buf.subarray(start, start + packed);
        // The directory's size is a claim: never unpack more than it says.
        const out = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
        if (out.length !== size || crc32(out) !== crc) throw bad('damaged');
        return out;
      },
    });
  }
  return files;
}

module.exports = { unzip, crc32, safeName };
