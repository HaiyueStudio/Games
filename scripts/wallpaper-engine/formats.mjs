import { deflateSync } from 'node:zlib';

const fail = message => { throw new Error('Wallpaper Engine: ' + message); };
export function decodeText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030', { fatal: true }).decode(bytes); }
}
/** Read-only PKGV index. Archive names are identifiers, never paths to write or execute. */
export function readPkg(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 0;
  const uint = () => { if (p + 4 > b.length) fail('truncated package'); const n = b.readUInt32LE(p); p += 4; return n; };
  const string = () => { const n = uint(); if (n > 4096 || p + n > b.length) fail('invalid package name'); const value = decodeText(b.subarray(p, p + n)); p += n; return value; };
  const version = string(); if (!/^PKGV\d{4}$/.test(version)) fail('unsupported package signature');
  const count = uint(); if (count > 16384) fail('too many entries');
  const entries = Array.from({ length: count }, () => ({ name: string(), offset: uint(), size: uint() }));
  const root = p, files = new Map(); let end = 0;
  for (const entry of [...entries].sort((a, b) => a.offset - b.offset)) {
    if (!entry.name || /(^|[\\/])\.\.([\\/]|$)|^[\\/]|:|\0/.test(entry.name) || files.has(entry.name)) fail('unsafe or duplicate entry name');
    if (entry.offset < end || root + entry.offset + entry.size > b.length) fail('invalid package range');
    end = entry.offset + entry.size;
    files.set(entry.name, b.subarray(root + entry.offset, root + end));
  }
  return { version, files };
}

export function decodeLz4(input, size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > 96 * 1024 * 1024) fail('invalid LZ4 size');
  const out = Buffer.alloc(size); let i = 0, o = 0;
  const length = start => { let n = start; if (start === 15) { let v; do { if (i >= input.length) fail('truncated LZ4 length'); v = input[i++]; n += v; } while (v === 255); } return n; };
  while (i < input.length) {
    const token = input[i++], literals = length(token >>> 4);
    if (i + literals > input.length || o + literals > size) fail('invalid LZ4 literals');
    out.set(input.subarray(i, i + literals), o); i += literals; o += literals;
    if (i === input.length) break;
    if (i + 2 > input.length) fail('truncated LZ4 offset');
    const offset = input[i] | input[i + 1] << 8; i += 2;
    const match = length(token & 15) + 4;
    if (!offset || offset > o || o + match > size) fail('invalid LZ4 back reference');
    for (let n = 0; n < match; n++) { out[o] = out[o - offset]; o++; }
  }
  if (o !== size) fail('LZ4 size mismatch'); return out;
}

/** TEXB0002/3: embedded original images or R8/RG88/RGBA mipmaps, as used by this scene. */
export function readTex(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength); let p = 0;
  const string = () => { if (p + 9 > b.length || b[p + 8] !== 0) fail('invalid TEX header'); const s = b.toString('ascii', p, p + 8); p += 9; return s; };
  const int = () => { if (p + 4 > b.length) fail('truncated TEX'); const n = b.readInt32LE(p); p += 4; return n; };
  if (string() !== 'TEXV0005' || string() !== 'TEXI0001') fail('unsupported TEX version');
  const format = int(); int(); int(); int(); const width = int(), height = int(); int();
  if (width < 1 || height < 1 || width * height > 24 * 1024 * 1024) fail('invalid TEX dimensions');
  const body = string(); if (!['TEXB0002', 'TEXB0003'].includes(body) || int() !== 1) fail('unsupported TEX body');
  if (body === 'TEXB0003') int();
  const count = int(); if (count < 1 || count > 16) fail('invalid TEX mip count');
  let first;
  for (let mip = 0; mip < count; mip++) {
    const w = int(), h = int(), compression = int(), rawSize = int(), storedSize = int();
    if (w < 1 || h < 1 || w * h > 24 * 1024 * 1024 || storedSize < 0 || p + storedSize > b.length || ![0, 1].includes(compression)) fail('invalid TEX payload');
    const payload = b.subarray(p, p + storedSize); p += storedSize;
    if (mip) continue;
    const data = compression ? decodeLz4(payload, rawSize) : payload;
    if (data.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) first = { width, height, mime: 'image/jpeg', bytes: data };
    else if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) first = { width, height, mime: 'image/png', bytes: data };
    else {
      const channels = format === 0 ? 4 : format === 8 ? 2 : format === 9 ? 1 : 0;
      if (!channels || data.length !== w * h * channels || width > w || height > h) fail('unsupported TEX pixel format ' + format);
      const rgba = Buffer.alloc(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const s = (y * w + x) * channels, d = (y * width + x) * 4;
        if (channels === 4) data.copy(rgba, d, s, s + 4);
        else if (channels === 2) rgba.set([data[s], data[s], data[s], data[s + 1]], d);
        else rgba.set([255, 255, 255, data[s]], d);
      }
      first = { width, height, rgba, mime: 'image/png' };
    }
  }
  return { ...first, format, spriteData: p < b.length };
}

export function cropTexture(image, x, y, width, height) {
  if (!image.rgba || x < 0 || y < 0 || x + width > image.width || y + height > image.height) fail('invalid sprite crop');
  const rgba = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) image.rgba.copy(rgba, row * width * 4, ((y + row) * image.width + x) * 4, ((y + row) * image.width + x + width) * 4);
  return { width, height, rgba, mime: 'image/png' };
}

export function encodePng(width, height, rgba) {
  if (rgba.length !== width * height * 4) fail('PNG byte count mismatch');
  const chunk = (name, data) => {
    const type = Buffer.from(name), out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); type.copy(out, 4); data.copy(out, 8);
    let crc = 0xffffffff; for (const byte of Buffer.concat([type, data])) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4); return out;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  const pixels = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  for (let y = 0; y < height; y++) pixels.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** MPEG Layer III frame clock, including VBR; avoids resetting long music at a synthetic scene minute. */
export function readMp3Duration(bytes) {
  let offset = 0, seconds = 0, frames = 0;
  if (bytes.subarray(0, 3).toString() === 'ID3' && bytes.length >= 10) {
    if ([...bytes.subarray(6, 10)].some(n => n & 128)) fail('Invalid ID3 size');
    offset = 10 + ((bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9]) + ((bytes[5] & 16) ? 10 : 0);
  }
  const mpeg1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const mpeg2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  while (offset + 4 <= bytes.length) {
    const header = bytes.readUInt32BE(offset), version = (header >>> 19) & 3, layer = (header >>> 17) & 3;
    const rateIndex = (header >>> 10) & 3, bitRate = (version === 3 ? mpeg1 : mpeg2)[(header >>> 12) & 15];
    if ((header >>> 21) !== 0x7ff || version === 1 || layer !== 1 || rateIndex === 3 || !bitRate) { offset++; continue; }
    const rate = [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const size = Math.floor((version === 3 ? 144000 : 72000) * bitRate / rate) + ((header >>> 9) & 1);
    if (offset + size > bytes.length) break;
    seconds += (version === 3 ? 1152 : 576) / rate; frames++; offset += size;
  }
  if (frames < 2 || !Number.isFinite(seconds) || seconds <= 0) fail('No bounded MPEG Layer III frame clock');
  return seconds;
}
