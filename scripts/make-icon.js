'use strict';

/* Erzeugt assets/icon.png (512x512) ohne externe Abhängigkeiten.
 * Wird automatisch vor "npm start" und "npm run build" ausgeführt.
 * Existiert die Datei bereits, passiert nichts – ein eigenes Icon kann also
 * einfach als assets/icon.png (mind. 256x256) abgelegt werden. */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 512;
const outFile = path.join(__dirname, '..', 'assets', 'icon.png');

if (fs.existsSync(outFile)) {
  process.exit(0);
}

function sdRoundBox(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function distSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  let t = ((px - ax) * abx + (py - ay) * aby) / (abx * abx + aby * aby);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

const cover = (d) => Math.max(0, Math.min(1, 0.5 - d));

function over(dst, src) {
  const a = src[3] + dst[3] * (1 - src[3]);
  if (a === 0) return [0, 0, 0, 0];
  return [
    (src[0] * src[3] + dst[0] * dst[3] * (1 - src[3])) / a,
    (src[1] * src[3] + dst[1] * dst[3] * (1 - src[3])) / a,
    (src[2] * src[3] + dst[2] * dst[3] * (1 - src[3])) / a,
    a
  ];
}

const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
for (let y = 0; y < SIZE; y++) {
  raw[y * (1 + SIZE * 4)] = 0; // Filter: None
  for (let x = 0; x < SIZE; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    const t = py / SIZE;

    let pix = [0, 0, 0, 0];
    pix = over(pix, [66 - 26 * t, 85 + 40 * t, 255, cover(sdRoundBox(px, py, 256, 256, 256, 256, 112))]);
    pix = over(pix, [255, 255, 255, cover(sdRoundBox(px, py, 256, 262, 150, 118, 30))]);
    const dV = Math.min(
      distSegment(px, py, 182, 215, 256, 330),
      distSegment(px, py, 256, 330, 330, 215)
    ) - 15;
    pix = over(pix, [66, 85, 255, cover(dV)]);

    const o = y * (1 + SIZE * 4) + 1 + x * 4;
    raw[o] = Math.round(pix[0]);
    raw[o + 1] = Math.round(pix[1]);
    raw[o + 2] = Math.round(pix[2]);
    raw[o + 3] = Math.round(pix[3] * 255);
  }
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // Bit-Tiefe
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, png);
console.log('Icon erzeugt:', outFile);