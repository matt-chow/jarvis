// Generates the PNG app icons (iOS needs PNG apple-touch-icons) without any
// image dependency. Mirrors apps/web/public/icons/icon.svg. Run:
//   node scripts/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const OUT = new URL("../apps/web/public/icons/", import.meta.url);
const PINK = [0xff, 0x6f, 0xa3];
const INK = [0x11, 0x11, 0x11];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Inside the rounded rect [x0,x1]x[y0,y1] with corner radius r, in 64-unit icon space. */
function inRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

/** Ink parts of the logo tile (Wordmark in ui.tsx): ring, dot, and the outer border when `rounded`. */
function isInk(x, y, rounded) {
  const ring = inRect(x, y, 17.75, 17.75, 46.25, 46.25, 6.25) && !inRect(x, y, 22.25, 22.25, 41.75, 41.75, 1.75);
  const dot = inRect(x, y, 27, 27, 37, 37, 2);
  const border = rounded && !inRect(x, y, 5, 5, 59, 59, 8.5);
  return ring || dot || border;
}

/** `rounded`: transparent corners (favicon style); otherwise full bleed (iOS/maskable). */
function render(size, rounded) {
  const SS = 4; // supersampling for anti-aliasing
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let fg = 0, inside = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 64;
          const y = ((py + (sy + 0.5) / SS) / size) * 64;
          const r = 13.5, cx = Math.min(Math.max(x, r), 64 - r), cy = Math.min(Math.max(y, r), 64 - r);
          if (rounded && Math.hypot(x - cx, y - cy) > r) continue;
          inside++;
          if (isInk(x, y, rounded)) fg++;
        }
      }
      const n = SS * SS;
      const t = inside ? fg / inside : 0;
      const o = py * (size * 4 + 1) + 1 + px * 4;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(PINK[i] + (INK[i] - PINK[i]) * t);
      raw[o + 3] = Math.round((inside / n) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
for (const [name, size, rounded] of [
  ["icon-192.png", 192, true],
  ["icon-512.png", 512, false],
  ["apple-touch-icon.png", 180, false],
]) {
  writeFileSync(new URL(name, OUT), render(size, rounded));
  console.log(`wrote ${name} (${size}px)`);
}
