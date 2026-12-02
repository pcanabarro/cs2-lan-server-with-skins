// Generates build/icon.png (512) and build/icon.ico (16-256) with no image dependencies.
// Run: node scripts/make-icon.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BG = [18, 20, 18];
const FG = [123, 148, 110];
const ACCENT = [224, 168, 74];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function png(size, pixels) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Coverage (0..1) of each shape at a point in a 1x1 unit square centered at 0.5. */
function sample(x, y) {
  const dx = x - 0.5, dy = y - 0.5;
  const r = Math.hypot(dx, dy);
  // rounded square background
  const q = Math.max(Math.abs(dx), Math.abs(dy));
  const corner = 0.11, half = 0.48;
  const ax = Math.max(Math.abs(dx) - (half - corner), 0), ay = Math.max(Math.abs(dy) - (half - corner), 0);
  const inBg = q <= half && Math.hypot(ax, ay) <= corner;
  if (!inBg) return null;
  // ring with 4 gaps
  const gap = Math.abs(dx) < 0.045 || Math.abs(dy) < 0.045;
  if (r > 0.27 && r < 0.34 && !gap) return FG;
  // cross lines (outside the center)
  const line = (Math.abs(dx) < 0.028 && Math.abs(dy) > 0.1 && Math.abs(dy) < 0.42) || (Math.abs(dy) < 0.028 && Math.abs(dx) > 0.1 && Math.abs(dx) < 0.42);
  if (line) return FG;
  if (r < 0.055) return ACCENT;
  return BG;
}

function render(size) {
  const ss = 4; // supersampling for anti-aliasing
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let rr = 0, gg = 0, bb = 0, aa = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size);
        if (c) { rr += c[0]; gg += c[1]; bb += c[2]; aa++; }
      }
      const i = (py * size + px) * 4;
      if (aa) { out[i] = rr / aa; out[i + 1] = gg / aa; out[i + 2] = bb / aa; }
      out[i + 3] = Math.round((aa / (ss * ss)) * 255);
    }
  }
  return png(size, out);
}

function ico(images) {
  const header = Buffer.alloc(6); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach(({ size, data }, i) => {
    dir[i * 16] = size >= 256 ? 0 : size; dir[i * 16 + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, i * 16 + 4); dir.writeUInt16LE(32, i * 16 + 6);
    dir.writeUInt32LE(data.length, i * 16 + 8); dir.writeUInt32LE(offset, i * 16 + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...images.map((im) => im.data)]);
}

const outDir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'build');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.png'), render(512));
const icoData = ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: render(size) })));
fs.writeFileSync(path.join(outDir, 'icon.ico'), icoData); // installer / exe
// Runtime copy for the window and tray icon (build/ is not packaged into the app).
const assetsDir = path.join(outDir, '..', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'icon.ico'), icoData);
console.log('icons written to', outDir);
