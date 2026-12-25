import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function inDiamond(x, y, s) {
  return Math.abs(x) + Math.abs(y) < s;
}

function inHeart(x, y) {
  const sx = x * 1.4;
  const sy = (-y + 0.14) * 1.4;
  const a = sx * sx + sy * sy - 0.56;
  return (a * a * a - sx * sx * sy * sy * sy * 1.05) < 0;
}

function inSpade(x, y) {
  const sx = x * 1.4;
  const sy = (y - 0.02) * 1.4;
  const a = sx * sx + sy * sy - 0.54;
  const inv = a * a * a - sx * sx * (-sy) * (-sy) * (-sy) * 1.1;
  const stem = Math.abs(sx) < 0.14 + Math.max(0, sy - 0.1) * 0.45 && sy > 0.08 && sy < 0.7;
  return inv < 0 || stem;
}

function inClub(x, y) {
  const d1 = Math.hypot(x, y + 0.24) < 0.28;
  const d2 = Math.hypot(x + 0.26, y - 0.06) < 0.26;
  const d3 = Math.hypot(x - 0.26, y - 0.06) < 0.26;
  const stem = Math.abs(x) < 0.11 + Math.max(0, y - 0.05) * 0.4 && y > 0.02 && y < 0.58;
  return d1 || d2 || d3 || stem;
}

// Iconic 4-card fanned Omaha icon (4 suits = 4-color double-suited motif!) on pine green oval
function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2a, 0x4f, 0x40];
  const bgDark = [0x1a, 0x31, 0x28];
  const ivory = [0xfb, 0xf9, 0xf4];
  const linen = [0xed, 0xe7, 0xda];
  const border = [0xc9, 0xc0, 0xae];
  const ink = [0x22, 0x20, 0x1d];
  const crimson = [0xc0, 0x39, 0x2b];
  const blue = [0x1e, 0x62, 0xa8];
  const emerald = [0x1f, 0x7a, 0x4c];
  const gold = [0xd9, 0xa8, 0x4e];

  const cards = [
    { cx: 0.28, cy: 0.50, deg: -24, bg: linen, suit: 'club', color: emerald },
    { cx: 0.42, cy: 0.44, deg: -8, bg: ivory, suit: 'diamond', color: blue },
    { cx: 0.57, cy: 0.44, deg: 8, bg: linen, suit: 'heart', color: crimson },
    { cx: 0.71, cy: 0.50, deg: 24, bg: ivory, suit: 'spade', color: ink }
  ];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const t = Math.min(1, Math.hypot(u - 0.5, v - 0.5) / 0.74);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.65,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.65,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.65
          ];
          const od = Math.hypot((u - 0.5) / 0.45, (v - 0.5) / 0.41);
          if (Math.abs(od - 1) < 0.017) col = [col[0] + 18, col[1] + 22, col[2] + 15];

          for (const card of cards) {
            const [lx, ly] = rot(u, v, card.cx, card.cy, card.deg);
            const dSh = roundedRect(lx - 0.01, ly - 0.014, card.cx, card.cy, 0.14, 0.22, 0.03);
            const d = roundedRect(lx, ly, card.cx, card.cy, 0.14, 0.22, 0.03);
            if (dSh < 0 && d >= 0) col = [col[0] * 0.64, col[1] * 0.64, col[2] * 0.64];
            if (d < 0) {
              col = d > -0.01 ? border : card.bg;
              const px = (lx - card.cx) / 0.10;
              const py = (ly - card.cy) / 0.10;
              const hit = card.suit === 'diamond' ? inDiamond(px, py, 0.65)
                : card.suit === 'heart' ? inHeart(px, py)
                : card.suit === 'spade' ? inSpade(px, py)
                : inClub(px, py);
              if (hit) col = card.color;
            }
          }

          // Gold "2+3" badge dot cluster representing 2 hole + 3 board core rule
          const chipD = Math.hypot(u - 0.50, v - 0.80);
          if (chipD < 0.115) {
            if (chipD > 0.100) col = [0x1c, 0x26, 0x21];
            else if (chipD > 0.072) col = gold;
            else col = [0x38, 0x57, 0x4a];
          }
          // 2 ivory dots + 3 gold dots on chip center
          if (Math.hypot(u - 0.472, v - 0.785) < 0.016 || Math.hypot(u - 0.528, v - 0.785) < 0.016) col = ivory;
          if (Math.hypot(u - 0.455, v - 0.822) < 0.014 || Math.hypot(u - 0.500, v - 0.822) < 0.014 || Math.hypot(u - 0.545, v - 0.822) < 0.014) col = gold;

          rAcc += Math.min(255, Math.max(0, col[0]));
          gAcc += Math.min(255, Math.max(0, col[1]));
          bAcc += Math.min(255, Math.max(0, col[2]));
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated omaha icons: 180, 192, 512');
