// cat-keyboard-20261218 — make.fun entry
// "Deny Everything: The Cat on the Keyboard"
//
// One square 1024x1024 PNG drawn entirely from code. The gag, readable
// at thumbnail size: a huge orange cat sprawled in front of a glowing
// monitor, one paw planted flat on the keyboard, the other raised in
// a "wasn't me" gesture, wide innocent eyes locked on the viewer
// while the screen behind it fills with keyboard-mash gibberish.
// A tilted halo sells the denial. No caption, no panels, no downloads,
// no image model, no dependencies: a signed-distance rasterizer at
// 2x supersampling plus a hand-written PNG encoder on node:zlib.
// Fully deterministic: same bytes on every run.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const SS = 2;
const SW = W * SS;
const SH = H * SS;

type RGB = [number, number, number];
type Fill = RGB | ((x: number, y: number) => RGB);
type SDF = (x: number, y: number) => number;

const buf = new Uint8ClampedArray(SW * SH * 4);

const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ---- palette -------------------------------------------------------
const INK = hex("#2b1a12"); // warm near-black outline
const ROOM_T = hex("#14213d");
const ROOM_B = hex("#24365e");
const DESK = hex("#4a2f22");
const DESK_D = hex("#38231a");
const SCREEN_T = hex("#bfefff");
const SCREEN_B = hex("#6fc7e8");
const SCREEN_EDGE = hex("#1d2b3a");
const GLYPH = hex("#14506e");
const GLYPH_HOT = hex("#e8483f");
const CAT = hex("#f59a3c");
const CAT_D = hex("#d96f1e");
const CAT_DD = hex("#b95512");
const CAT_L = hex("#ffc06b");
const CREAM = hex("#ffe9c4");
const PINK = hex("#ff9db0");
const PINK_D = hex("#e56b84");
const WHITE = hex("#ffffff");
const EYE = hex("#241611");
const IRIS = hex("#2e8b6e");
const KEY = hex("#f2ead8");
const KEY_D = hex("#cfc2a6");
const KEY_HOT = hex("#ffd23f");
const BOARD = hex("#334155");
const BOARD_D = hex("#1e293b");
const GOLD = hex("#ffd23f");
const GOLD_D = hex("#e0a81c");
const TEAL = hex("#2ea8a0");

// ---- raster core ---------------------------------------------------
// Paint an SDF shape with 1px anti-aliased edge, source-over blend.
// bbox is in output (1024) coordinates; rendering happens at SS scale.
function paint(
  sdf: SDF,
  bbox: [number, number, number, number],
  fill: Fill,
  alpha = 1,
) {
  const x0 = Math.max(0, Math.floor(bbox[0] * SS));
  const y0 = Math.max(0, Math.floor(bbox[1] * SS));
  const x1 = Math.min(SW - 1, Math.ceil(bbox[2] * SS));
  const y1 = Math.min(SH - 1, Math.ceil(bbox[3] * SS));
  for (let py = y0; py <= y1; py++) {
    const y = (py + 0.5) / SS;
    for (let px = x0; px <= x1; px++) {
      const x = (px + 0.5) / SS;
      const d = sdf(x, y);
      const a = clamp01(0.5 - d) * alpha;
      if (a <= 0) continue;
      const c = typeof fill === "function" ? fill(x, y) : fill;
      const i = (py * SW + px) * 4;
      buf[i] = c[0] * a + buf[i] * (1 - a);
      buf[i + 1] = c[1] * a + buf[i + 1] * (1 - a);
      buf[i + 2] = c[2] * a + buf[i + 2] * (1 - a);
      buf[i + 3] = 255;
    }
  }
}

// ---- SDF shapes ----------------------------------------------------
const ell =
  (cx: number, cy: number, rx: number, ry: number): SDF =>
  (x, y) => {
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    return (Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(rx, ry);
  };
const circ = (cx: number, cy: number, r: number): SDF => ell(cx, cy, r, r);
// rotated ellipse (for ears' inner, paws, tail segments, halo)
const rell =
  (cx: number, cy: number, rx: number, ry: number, ang: number): SDF =>
  (x, y) => {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const dx = x - cx;
    const dy = y - cy;
    const u = (dx * ca + dy * sa) / rx;
    const v = (-dx * sa + dy * ca) / ry;
    return (Math.sqrt(u * u + v * v) - 1) * Math.min(rx, ry);
  };
const cap =
  (ax: number, ay: number, bx: number, by: number, r: number): SDF =>
  (x, y) => {
    const vx = bx - ax;
    const vy = by - ay;
    const t = clamp01(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy));
    const dx = x - (ax + vx * t);
    const dy = y - (ay + vy * t);
    return Math.sqrt(dx * dx + dy * dy) - r;
  };
const rbox =
  (cx: number, cy: number, hw: number, hh: number, r: number): SDF =>
  (x, y) => {
    const dx = Math.abs(x - cx) - (hw - r);
    const dy = Math.abs(y - cy) - (hh - r);
    const ax = Math.max(dx, 0);
    const ay = Math.max(dy, 0);
    return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(dx, dy), 0) - r;
  };
// convex polygon SDF (ears, keyboard trapezoid, flying keys)
const poly =
  (pts: [number, number][]): SDF =>
  (x, y) => {
    let d = Infinity;
    let inside = true;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % pts.length];
      const vx = bx - ax;
      const vy = by - ay;
      const t = clamp01(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy));
      const dx = x - (ax + vx * t);
      const dy = y - (ay + vy * t);
      d = Math.min(d, Math.sqrt(dx * dx + dy * dy));
      if (vx * (y - ay) - vy * (x - ax) < 0) inside = false;
    }
    return inside ? -d : d;
  };
const ring =
  (cx: number, cy: number, rx: number, ry: number, w: number): SDF =>
  (x, y) => Math.abs(ell(cx, cy, rx, ry)(x, y)) - w / 2;
// arc: ring clipped to angles [a0,a1] (radians, screen coords)
const arc =
  (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    w: number,
    a0: number,
    a1: number,
  ): SDF =>
  (x, y) => {
    let a = Math.atan2((y - cy) / ry, (x - cx) / rx);
    if (a < a0) a += Math.PI * 2;
    if (a > a1) return 1e4;
    return Math.abs(ell(cx, cy, rx, ry)(x, y)) - w / 2;
  };

// shape with a thick ink outline: paint grown shape in ink, then fill
function outlined(
  sdf: SDF,
  bbox: [number, number, number, number],
  fill: Fill,
  ow = 9,
) {
  paint((x, y) => sdf(x, y) - ow, bbox, INK);
  paint(sdf, bbox, fill);
}
const bb = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): [number, number, number, number] => [cx - rx - 16, cy - ry - 16, cx + rx + 16, cy + ry + 16];

// ---- tiny 3x5 pixel font for the keyboard-mash gibberish -----------
// Only the letters a paw actually types: home row and neighbours.
const FONT: Record<string, string[]> = {
  a: ["010", "101", "111", "101", "101"],
  s: ["011", "100", "010", "001", "110"],
  d: ["110", "101", "101", "101", "110"],
  f: ["111", "100", "110", "100", "100"],
  g: ["011", "100", "101", "101", "011"],
  h: ["101", "101", "111", "101", "101"],
  j: ["001", "001", "001", "101", "010"],
  k: ["101", "110", "100", "110", "101"],
  l: ["100", "100", "100", "100", "111"],
  q: ["010", "101", "101", "010", "001"],
  w: ["101", "101", "101", "111", "101"],
  e: ["111", "100", "110", "100", "111"],
  r: ["110", "101", "110", "101", "101"],
  t: ["111", "010", "010", "010", "010"],
  y: ["101", "101", "010", "010", "010"],
  u: ["101", "101", "101", "101", "111"],
  i: ["111", "010", "010", "010", "111"],
  o: ["010", "101", "101", "101", "010"],
  p: ["110", "101", "110", "100", "100"],
  z: ["111", "001", "010", "100", "111"],
  x: ["101", "101", "010", "101", "101"],
  c: ["011", "100", "100", "100", "011"],
  v: ["101", "101", "101", "101", "010"],
  b: ["110", "101", "110", "101", "110"],
  n: ["101", "111", "111", "101", "101"],
  m: ["101", "111", "111", "101", "101"],
  ";": ["000", "010", "000", "010", "100"],
  ",": ["000", "000", "000", "010", "100"],
  ".": ["000", "000", "000", "000", "010"],
  " ": ["000", "000", "000", "000", "000"],
};
function mash(text: string, x: number, y: number, cell: number, col: RGB) {
  let cx = x;
  for (const ch of text) {
    const glyph = FONT[ch] ?? FONT[" "];
    for (let row = 0; row < 5; row++)
      for (let colI = 0; colI < 3; colI++)
        if (glyph[row][colI] === "1")
          paint(
            rbox(cx + colI * cell, y + row * cell, cell * 0.42, cell * 0.42, 2),
            bb(cx + colI * cell, y + row * cell, cell, cell),
            col,
          );
    cx += cell * 4;
  }
}

// ---- scene ---------------------------------------------------------
function draw() {
  // room + desk
  paint(rbox(512, 512, 540, 540, 0), [0, 0, 1024, 1024], (_x, y) =>
    mix(ROOM_T, ROOM_B, clamp01(y / 1024)),
  );
  paint(rbox(512, 920, 540, 130, 0), [0, 780, 1024, 1024], (_x, y) =>
    mix(DESK, DESK_D, clamp01((y - 790) / 234)),
  );
  // soft screen glow spilling onto the room
  paint(ell(512, 320, 500, 330), bb(512, 320, 500, 330), hex("#7fd4f2"), 0.16);

  // ---- monitor (behind the cat) ----
  outlined(rbox(512, 296, 462, 274, 40), bb(512, 296, 462, 274), SCREEN_EDGE, 10);
  paint(rbox(512, 288, 428, 242, 28), bb(512, 288, 428, 242), (_x, y) =>
    mix(SCREEN_T, SCREEN_B, clamp01((y - 46) / 484)),
  );
  // screen sheen
  paint(
    poly([[120, 60], [430, 60], [250, 530], [90, 530]]),
    [80, 50, 440, 540],
    WHITE,
    0.14,
  );
  // keyboard-mash gibberish the paw has "typed": dense at the top of
  // the screen, spilling down both sides of the cat's head
  mash("asdfghjkl;asdfghjkl;asdf", 118, 84, 7.5, GLYPH);
  mash("qwertyuiopzxcvbnm,qwerty", 118, 136, 7.5, GLYPH);
  mash("asdasdasd;;;;ffffjjjjkkkk", 118, 188, 7.5, GLYPH_HOT);
  mash("asdf", 104, 268, 7.5, GLYPH);
  mash("hjkl;", 104, 326, 7.5, GLYPH);
  mash("zxcv", 104, 384, 7.5, GLYPH_HOT);
  mash("qwer", 800, 268, 7.5, GLYPH);
  mash("tyui", 800, 326, 7.5, GLYPH);
  mash("bnm,", 800, 384, 7.5, GLYPH_HOT);
  mash("asdfghjkl;", 330, 492, 7.5, GLYPH);
  // blinking cursor block after the last mash
  paint(rbox(648, 506, 13, 22, 3), bb(648, 506, 20, 30), GLYPH_HOT);
  // monitor stand (mostly hidden behind the cat)
  paint(rbox(512, 592, 60, 34, 8), bb(512, 592, 70, 44), SCREEN_EDGE);
  paint(rbox(512, 632, 150, 16, 8), bb(512, 632, 160, 26), SCREEN_EDGE);

  // ---- tail curling up on the left, striped ----
  const tail: [number, number][] = [
    [215, 800], [140, 740], [118, 640], [142, 548], [188, 508],
  ];
  for (let i = 0; i < tail.length - 1; i++)
    paint(cap(tail[i][0], tail[i][1], tail[i + 1][0], tail[i + 1][1], 52),
      [40, 430, 290, 870], INK);
  for (let i = 0; i < tail.length - 1; i++)
    paint(cap(tail[i][0], tail[i][1], tail[i + 1][0], tail[i + 1][1], 43),
      [40, 430, 290, 870], CAT);
  for (const [tx, ty, a] of [[128, 690, 0.4], [132, 600, 0.15], [175, 525, -0.5]] as const)
    paint(rell(tx, ty, 46, 17, a), bb(tx, ty, 56, 56), CAT_DD, 0.85);

  // ---- body sprawled across the desk ----
  outlined(ell(500, 772, 372, 238), bb(500, 772, 372, 238), (_x, y) =>
    mix(CAT_L, CAT, clamp01((y - 540) / 470)), 10);
  // belly patch
  paint(ell(500, 820, 225, 165), bb(500, 820, 235, 175), CREAM, 0.95);
  // body stripes peeking at the sides
  for (const [sx, sy, a] of [[205, 700, 0.7], [180, 785, 0.9], [800, 700, -0.7], [825, 785, -0.9]] as const)
    paint(rell(sx, sy, 58, 18, a), bb(sx, sy, 70, 70), CAT_DD, 0.8);

  // ---- ears ----
  const earL: [number, number][] = [[298, 118], [462, 252], [248, 338]];
  const earR: [number, number][] = [[706, 118], [756, 338], [542, 252]];
  outlined(poly(earL), [230, 100, 480, 355], CAT, 10);
  outlined(poly(earR), [525, 100, 775, 355], CAT, 10);
  paint(poly([[316, 178], [416, 256], [292, 306]]), [280, 165, 430, 320], PINK);
  paint(poly([[688, 178], [712, 306], [588, 256]]), [575, 165, 725, 320], PINK);
  paint(poly([[330, 205], [392, 256], [312, 288]]), [300, 195, 405, 300], PINK_D, 0.7);
  paint(poly([[674, 205], [692, 288], [612, 256]]), [600, 195, 705, 300], PINK_D, 0.7);

  // ---- head: the denial face, huge ----
  outlined(ell(502, 472, 308, 258), bb(502, 472, 308, 258), (_x, y) =>
    mix(CAT_L, CAT, clamp01((y - 220) / 500)), 11);
  // muzzle / chin cream
  paint(ell(502, 592, 168, 108), bb(502, 592, 178, 118), CREAM);
  // forehead tabby stripes
  for (const [sx, a] of [[428, -0.18], [502, 0], [576, 0.18]] as const)
    paint(rell(sx, 292, 17, 52, a), bb(sx, 292, 70, 70), CAT_DD, 0.9);
  // cheek stripes
  for (const [sx, sy, a] of [[252, 500, 0.25], [262, 562, 0.45], [752, 500, -0.25], [742, 562, -0.45]] as const)
    paint(rell(sx, sy, 52, 15, a), bb(sx, sy, 64, 64), CAT_DD, 0.75);
  // blush
  paint(ell(318, 578, 52, 30), bb(318, 578, 62, 40), PINK, 0.55);
  paint(ell(686, 578, 52, 30), bb(686, 578, 62, 40), PINK, 0.55);

  // raised innocent brows
  paint(arc(392, 408, 74, 62, 15, Math.PI * 1.12, Math.PI * 1.88), bb(392, 390, 95, 80), INK);
  paint(arc(614, 408, 74, 62, 15, Math.PI * 1.12, Math.PI * 1.88), bb(614, 390, 95, 80), INK);
  // huge wide eyes staring straight at the viewer
  for (const ex of [392, 614]) {
    outlined(ell(ex, 468, 66, 84), bb(ex, 468, 66, 84), WHITE, 8);
    paint(circ(ex, 462, 40), bb(ex, 462, 50, 50), IRIS);
    paint(circ(ex, 462, 40), bb(ex, 462, 50, 50), IRIS);
    paint(ell(ex, 462, 21, 34), bb(ex, 462, 31, 44), EYE);
    paint(circ(ex - 13, 438, 13), bb(ex - 13, 438, 23, 23), WHITE);
    paint(circ(ex + 15, 486, 7), bb(ex + 15, 486, 17, 17), WHITE, 0.9);
  }
  // nose + tiny caught-in-the-act "o" mouth
  outlined(ell(502, 552, 34, 23), bb(502, 552, 44, 33), PINK_D, 6);
  paint(cap(502, 572, 502, 590, 5), bb(502, 580, 16, 24), INK);
  outlined(ell(502, 616, 27, 32), bb(502, 616, 37, 42), hex("#5b2a1e"), 6);
  paint(ell(502, 634, 17, 13), bb(502, 634, 27, 23), PINK);
  // whiskers, stiff with guilt
  for (const [ax, ay, bx, by] of [
    [352, 560, 196, 528], [350, 592, 200, 600], [356, 622, 222, 664],
    [652, 560, 808, 528], [654, 592, 804, 600], [648, 622, 782, 664],
  ] as const)
    paint(cap(ax, ay, bx, by, 5), [180, 510, 825, 680], WHITE, 0.92);

  // tilted halo: butter wouldn't melt
  const halo: SDF = (x, y) => Math.abs(rell(502, 132, 86, 24, -0.13)(x, y)) - 8;
  paint((x, y) => halo(x, y) - 6, bb(502, 132, 118, 52), INK);
  paint(halo, bb(502, 132, 118, 52), (_x, y) => mix(GOLD, GOLD_D, clamp01((y - 100) / 64)));
  paint(arc(502, 132, 86, 24, 5, Math.PI * 1.15, Math.PI * 1.6), bb(502, 120, 106, 44), WHITE, 0.75);

  // one guilty sweat drop
  paint(poly([[178, 252], [210, 314], [146, 314]]), [135, 242, 220, 330], hex("#7fd4f2"));
  paint(circ(178, 318, 33), bb(178, 318, 43, 43), hex("#7fd4f2"));
  paint(circ(166, 308, 10), bb(166, 308, 20, 20), WHITE, 0.85);

  // ---- keyboard across the foreground ----
  const board: [number, number][] = [[128, 788], [896, 788], [962, 1024], [62, 1024]];
  outlined(poly(board), [45, 772, 980, 1024], (_x, y) =>
    mix(BOARD, BOARD_D, clamp01((y - 788) / 236)), 10);
  // key rows in perspective; the row under the planted paw glows
  const rows: [number, number, number][] = [
    // y centre, key height, key width
    [828, 40, 58], [880, 46, 64], [938, 52, 71], [998, 46, 78],
  ];
  rows.forEach(([ky, kh, kw], ri) => {
    const inset = 150 - ri * 14;
    const n = 11;
    for (let i = 0; i < n; i++) {
      const kx = inset + i * ((1024 - inset * 2) / (n - 1));
      const hot = ri === 1 && i >= 3 && i <= 5; // under the paw
      const pressed = ri === 1 && i === 4;
      const dy = pressed ? 7 : 0;
      paint(rbox(kx, ky + dy + 5, kw / 2, kh / 2, 9), bb(kx, ky + 5, kw / 2 + 8, kh / 2 + 8), KEY_D);
      outlined(rbox(kx, ky + dy, kw / 2, kh / 2, 9), bb(kx, ky, kw / 2 + 8, kh / 2 + 8),
        hot ? KEY_HOT : KEY, 5);
      // tiny legend mark so keys read as keys at thumbnail size
      paint(rbox(kx, ky + dy - 2, 9, 4, 2), bb(kx, ky, 18, 14), hot ? GLYPH_HOT : BOARD, 0.8);
    }
  });
  // spacebar, half under the paw
  outlined(rbox(560, 998, 190, 23, 10), bb(560, 998, 200, 33), KEY, 5);

  // keys popped clean off by the typing
  for (const [kx, ky, a, ch] of [[168, 716, -0.4, "a"], [862, 700, 0.35, "k"], [932, 252, 0.9, ";"]] as const) {
    const sq = (r: number): [number, number][] =>
      [0, 1, 2, 3].map((i) => {
        const t = a + (i * Math.PI) / 2 + Math.PI / 4;
        return [kx + r * Math.cos(t), ky + r * Math.sin(t)] as [number, number];
      });
    paint(poly(sq(52)), bb(kx, ky, 62, 62), INK);
    paint(poly(sq(44)), bb(kx, ky, 54, 54), KEY);
    mash(ch, kx - 9, ky - 14, 6, GLYPH_HOT);
  }
  // motion ticks around the flying keys
  for (const [ax, ay, bx, by] of [[104, 662, 134, 688], [924, 646, 896, 674], [978, 196, 956, 226]] as const)
    paint(cap(ax, ay, bx, by, 6), bb((ax + bx) / 2, (ay + by) / 2, 40, 40), GOLD);

  // hot keys glowing around the planted paw + its contact shadow
  paint(ell(458, 908, 182, 78), bb(458, 908, 192, 88), KEY_HOT, 0.38);
  paint(ell(458, 946, 178, 40), bb(458, 946, 188, 50), INK, 0.35);

  // ---- planted paw: flat on the keys, caught red-handed ----
  paint(cap(372, 700, 438, 846, 78), [285, 615, 530, 935], INK);
  paint(cap(372, 700, 438, 846, 68), [285, 615, 530, 935], CAT);
  paint(rell(392, 758, 64, 16, 1.05), bb(392, 758, 76, 76), CAT_DD, 0.8);
  // paw pressed FLAT on the keys: wide low mound, toes splayed along
  // the front edge gripping keycaps, pads hidden underneath
  outlined(ell(458, 902, 148, 66), bb(458, 902, 148, 66), CAT_L, 10);
  for (const [tx, ty] of [[348, 884], [424, 868], [502, 868], [574, 888]] as const) {
    outlined(ell(tx, ty, 42, 36), bb(tx, ty, 42, 36), CAT_L, 8);
    // claw denting the keycap below each toe
    paint(poly([[tx - 11, ty + 28], [tx + 11, ty + 28], [tx, ty + 58]]),
      bb(tx, ty + 40, 20, 24), WHITE);
    paint(cap(tx - 11, ty + 28, tx, ty + 58, 3), bb(tx, ty + 42, 16, 24), INK, 0.5);
  }
  // toe grooves + knuckle shading so it reads as weight-bearing
  for (const gx of [386, 463, 538])
    paint(cap(gx, 852, gx - 4, 896, 5), bb(gx, 874, 16, 34), CAT_DD, 0.75);
  paint(arc(458, 902, 128, 52, 9, Math.PI * 0.15, Math.PI * 0.85), bb(458, 930, 140, 50), CAT_D, 0.55);

  // ---- raised paw: the universal "wasn't me" ----
  paint(cap(742, 676, 842, 512, 66), [665, 440, 925, 755], INK);
  paint(cap(742, 676, 842, 512, 56), [665, 440, 925, 755], CAT);
  paint(rell(790, 600, 54, 15, -1.0), bb(790, 600, 66, 66), CAT_DD, 0.8);
  outlined(ell(866, 448, 76, 94), bb(866, 448, 76, 94), CAT_L, 10);
  for (const [tx, ty] of [[812, 392], [858, 372], [904, 386]] as const) {
    outlined(ell(tx, ty, 30, 40), bb(tx, ty, 30, 40), CAT_L, 7);
    paint(ell(tx, ty + 8, 13, 17), bb(tx, ty + 8, 23, 27), PINK);
  }
  paint(ell(866, 472, 40, 48), bb(866, 472, 50, 58), PINK);
  paint(ell(866, 462, 40, 38), bb(866, 462, 50, 48), PINK_D, 0.5);
  // denial shake lines beside the raised paw
  for (const [ax, ay, bx, by] of [[958, 380, 986, 356], [966, 448, 998, 448], [958, 516, 986, 540]] as const)
    paint(cap(ax, ay, bx, by, 7), bb((ax + bx) / 2, (ay + by) / 2, 36, 36), TEAL);

}

// ---- PNG encoder (hand-written, deterministic) ---------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++)
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function encodePng(): Uint8Array {
  // box-downsample SSxSS -> 1024x1024, filter byte 0 per row
  const raw = new Uint8Array(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    const row = y * (1 + W * 4);
    raw[row] = 0;
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * SW + x * SS + dx) * 4;
          r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
        }
      const o = row + 1 + x * 4;
      const n = SS * SS;
      raw[o] = Math.round(r / n);
      raw[o + 1] = Math.round(g / n);
      raw[o + 2] = Math.round(b / n);
      raw[o + 3] = 255;
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W);
  dv.setUint32(4, H);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = deflateSync(raw, { level: 9 });
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let off = 0;
  for (const p of parts) { png.set(p, off); off += p.length; }
  return png;
}

function main() {
  draw();
  const png = encodePng();
  // image gate: square 1024x1024 PNG named entry.png, at most 1 MiB
  const head = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (head.getUint32(16) !== 1024 || head.getUint32(20) !== 1024)
    throw new Error("PNG dimensions outside gate 1024x1024");
  if (png.length > 1024 * 1024)
    throw new Error(`PNG ${png.length} bytes exceeds 1 MiB gate`);
  const dir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "entry.png");
  writeFileSync(path, png, { mode: 0o644 });
  console.log(`wrote ${png.length} bytes (1024x1024 PNG) to ${path}`);
}

main();
