/* pixel16: the 16-bit pixel kit (tiles, objects, people, name tags), ported from the asset sheet static/design2/assets/a-pixel-16bit.html.
   Art is drawn at native size (16 px tiles, 16 x 24 px people) and scaled by whole numbers with smoothing off. Light from the upper left.
   lw.py puts this file into the explorer widget at the STYLE_PIXEL16 marker. */
var PIX = (function () {
"use strict";
const T = 16;

/* 23 colours per theme. Night is a designed palette swap, not an inversion:
   cooler stone, deeper water, and the same warm gold so lamps and windows glow. */
const PALETTE = {
  light: { O:"#2b1d22", paper:"#f2ead6", skin:"#f0b98d", skinS:"#c98563",
    grassL:"#7db552", grassM:"#4f8a3c", grassD:"#2f5e36",
    stoneL:"#cbc4b2", stoneM:"#958e80", stoneD:"#615b52",
    woodL:"#d08f50", woodM:"#975c33", woodD:"#5a341e",
    waterL:"#86cbe0", waterM:"#3c86b0", navy:"#34466f", navyD:"#1f2944",
    red:"#c2463a", redD:"#7e2a2a", gold:"#ecbd4c", goldD:"#a87428",
    teal:"#2f8f8a", tealD:"#1d5c5e", night:false },
  dark: { O:"#120c14", paper:"#dcd3c0", skin:"#d29a7a", skinS:"#9a6556",
    grassL:"#4f7f52", grassM:"#2f5443", grassD:"#1b3430",
    stoneL:"#9a95a2", stoneM:"#666274", stoneD:"#3e3b4e",
    woodL:"#a3714c", woodM:"#6e4434", woodD:"#422622",
    waterL:"#5a8db4", waterM:"#2b4c78", navy:"#2c3c66", navyD:"#171e38",
    red:"#b0463f", redD:"#6c2531", gold:"#f4c65c", goldD:"#b37b30",
    teal:"#36908f", tealD:"#1c4e57", night:true }
};

let C = PALETTE.light;          // active palette
let G = null, OX = 0, OY = 0;   // active 2D context and tile origin, in native pixels
const CACHE = new Map();        // outlined object layers and people sprites

/* Switch theme. Clears cached sprites because they bake colours in. */
function usePalette(name){ C = PALETTE[name] || PALETTE.light; CACHE.clear(); }

/* ---------- pixel primitives (tile-local coordinates, palette keys) ---------- */
function mk(w, h){ const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
function R(x, y, w, h, k){ if (w <= 0 || h <= 0) return; G.fillStyle = C[k]; G.fillRect(OX + x, OY + y, w, h); }
function P(x, y, k){ G.fillStyle = C[k]; G.fillRect(OX + x, OY + y, 1, 1); }
function X(x, y){ G.clearRect(OX + x, OY + y, 1, 1); }
function rgb(hex){ const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

/* Deterministic hash in [0,1): the same world pixel always gets the same pebble. */
function hash(x, y, s){
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul((s | 0) + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/* 4x4 ordered (Bayer) threshold, the classic hand-dither pattern. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function bayer(x, y){ return (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16; }
/* Smooth value noise on 8 px cells, seamless across tiles because it uses world pixels. */
function noise(wx, wy, s){
  const cx = Math.floor(wx / 8), cy = Math.floor(wy / 8), fx = wx / 8 - cx, fy = wy / 8 - cy;
  const a = hash(cx, cy, s), b = hash(cx + 1, cy, s), c = hash(cx, cy + 1, s), d = hash(cx + 1, cy + 1, s);
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
/* Checkerboard dither of one colour over a rectangle. */
function DI(x, y, w, h, k, ph){
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (((x + i + y + j + (ph | 0)) & 1) === 0) P(x + i, y + j, k);
}
/* Bresenham line, one pixel wide. */
function line(x0, y0, x1, y1, k){
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let e = dx + dy;
  for (;;){
    P(x0, y0, k);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * e;
    if (e2 >= dy){ e += dy; x0 += sx; }
    if (e2 <= dx){ e += dx; y0 += sy; }
  }
}
/* Give every opaque shape a one-pixel dark outline (4-neighbour). */
function outline(cv){
  const w = cv.width, h = cv.height, c = cv.getContext("2d"), im = c.getImageData(0, 0, w, h), d = im.data;
  const src = new Uint8ClampedArray(d), [r, g, b] = rgb(C.O);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++){
    const i = (y * w + x) * 4;
    if (src[i + 3]) continue;
    const near = (x > 0 && src[i - 1]) || (x < w - 1 && src[i + 7]) || (y > 0 && src[i - w * 4 + 3]) || (y < h - 1 && src[i + w * 4 + 3]);
    if (near){ d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; }
  }
  c.putImageData(im, 0, 0);
}

/* ---------- ground tiles: fill the whole 16 x 16 cell ----------
   options: variant (0|1), edges (bitmask N=1 E=2 S=4 W=8 of open sides), kerb, time */
function fringe(e){            // grass creeping over the edge of a path
  for (let i = 0; i < 16; i++){
    const d = 1 + (hash(OX + i, OY, 40) > 0.5 ? 1 : 0) + (hash(OX, OY + i, 41) > 0.85 ? 1 : 0);
    if (e & 1){ R(i, 0, 1, d, "grassM"); P(i, d, "stoneM"); }
    if (e & 4){ R(i, 16 - d, 1, d, "grassM"); }
    if (e & 8){ R(0, i, d, 1, "grassM"); P(d, i, "stoneM"); }
    if (e & 2){ R(16 - d, i, d, 1, "grassM"); P(15 - d, i, "stoneM"); }
  }
}
const GROUND = {
  none(){},
  floor(o){                    // polished corridor stone; variant 1 is terrazzo speckle
    R(0, 0, 16, 16, "paper");
    if (o.variant & 1) for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++){
      const h = hash(OX + x, OY + y, 3);
      if (h < 0.12) P(x, y, "stoneL"); else if (h < 0.14) P(x, y, "stoneM");
    }
    R(0, 15, 16, 1, "stoneL"); R(15, 0, 1, 16, "stoneL"); P(15, 15, "stoneM");
    if (hash(OX, OY, 9) < 0.55){   // scuff from foot traffic
      const sx = 2 + (hash(OX, OY, 4) * 9 | 0), sy = 3 + (hash(OX, OY, 5) * 9 | 0);
      R(sx, sy, 3, 1, "stoneL"); P(sx + 3, sy + 1, "stoneL");
    }
  },
  carpet(){                    // red pile with a gold diamond repeat and worn patches
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const d = Math.abs(x - 7.5) + Math.abs(y - 7.5);
      let k = "red";
      if ((d >= 5 && d < 6) || d < 1.5) k = "gold"; else if (d > 13 || hash(OX + x, OY + y, 13) < 0.06) k = "redD";
      P(x, y, k);
    }
  },
  wood(){                      // four planks with staggered butt joints and grain
    for (let p = 0; p < 4; p++){
      const y = p * 4, j = (p * 5 + 3 + (hash(OX, OY + p, 2) * 4 | 0)) & 15;
      R(0, y, 16, 3, "woodL"); R(0, y + 3, 16, 1, "woodD");
      for (let x = 0; x < 16; x++) if (hash(OX + x, OY + y, 7) < 0.2) P(x, y + 1, "woodM");
      R(j, y, 1, 3, "woodD");
    }
  },
  wallTop(o){                  // the flat top of a wall; dark rim on open sides so rooms read
    const e = o.edges | 0;
    R(0, 0, 16, 16, "stoneL");
    R(0, 7, 16, 1, "stoneM"); R(0, 15, 16, 1, "stoneM"); R(7, 0, 1, 7, "stoneM"); R(3, 8, 1, 7, "stoneM"); R(11, 8, 1, 7, "stoneM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      if (hash(OX + x, OY + y, 11) < 0.06) P(x, y, "stoneM");
      else if (noise(OX + x, OY + y, 5) > 0.7 && bayer(x, y) < 0.45) P(x, y, "grassM");   // moss on the cap
    }
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O");
    if (e & 4) R(0, 15, 16, 1, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  wallFace(o){                 // the south face of a wall: coping, coursed blocks, moss at the foot
    const e = o.edges | 0;
    R(0, 0, 16, 16, "stoneM"); R(0, 0, 16, 2, "stoneL"); R(0, 2, 16, 1, "stoneD");
    for (let c = 0; c < 3; c++){
      const y = 3 + c * 4, off = (c & 1) ? 4 : 0;
      R(0, y + 3, 16, 1, "stoneD");
      if (off) R(0, y, 3, 1, "stoneL");
      for (let x = off; x < 16; x += 8){ R(x, y, 1, 3, "stoneD"); R(x + 1, y, 4, 1, "stoneL"); }
    }
    for (let y = 11; y < 15; y++) for (let x = 0; x < 16; x++){
      const m = noise(OX + x, OY + y, 8);
      if (m > 0.5 && bayer(x, y) < (m - 0.5) * 2.6) P(x, y, y > 12 ? "grassD" : "grassM");
    }
    R(0, 15, 16, 1, "stoneD");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  stairs(o){                   // four steps, treads polished in the middle, moss in the joints
    const e = o.edges ?? 10;
    for (let s = 0; s < 4; s++){
      const y = s * 4;
      R(0, y, 16, 2, "stoneL"); R(0, y + 2, 16, 1, "stoneM"); R(0, y + 3, 16, 1, "stoneD");
      R(5, y, 6, 1, "paper");
      if (hash(OX, OY + s, 3) < 0.6) P(1 + (hash(OX + s, OY, 1) * 13 | 0), y + 2, "grassM");
    }
    if (e & 8){ R(0, 0, 2, 16, "stoneM"); R(0, 0, 1, 16, "O"); }
    if (e & 2){ R(14, 0, 2, 16, "stoneD"); R(15, 0, 1, 16, "O"); }
  },
  grass(o){                    // ordered-dither lawn; variant 1 is the lighter mown stripe
    const v = o.variant & 1;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const wx = OX + x, wy = OY + y, n = noise(wx, wy, 1) * 0.6 + (v ? 0.2 : 0), b = bayer(wx, wy);
      P(x, y, n > b + 0.2 ? "grassL" : (n < b - 0.6 ? "grassD" : "grassM"));
    }
    for (let k = 0; k < 2; k++){   // tufts: dark root, light blades
      const tx = 1 + (hash(OX, OY, k + 50) * 12 | 0), ty = 3 + (hash(OY, OX, k + 60) * 11 | 0);
      R(tx, ty, 3, 1, "grassD"); P(tx, ty - 1, "grassL"); P(tx + 2, ty - 1, "grassL"); P(tx + 1, ty - 2, "grassL");
    }
    if (v && hash(OX, OY, 70) < 0.5){
      const fx = 2 + (hash(OX, OY, 71) * 11 | 0), fy = 2 + (hash(OX, OY, 72) * 11 | 0);
      P(fx, fy, "paper"); P(fx + 1, fy + 1, "gold");
    }
  },
  path(o){                     // gravel; grass fringe on open sides, stone kerb where it meets water
    const k = o.kerb | 0;
    R(0, 0, 16, 16, "stoneL");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 21);
      if (h < 0.15) P(x, y, "stoneM"); else if (h < 0.19) P(x, y, "stoneD"); else if (h > 0.96) P(x, y, "paper");
    }
    fringe(o.edges | 0);
    if (k & 8){ R(0, 0, 2, 16, "stoneD"); R(0, 0, 1, 16, "stoneM"); }
    if (k & 2){ R(14, 0, 2, 16, "stoneD"); }
    if (k & 4){ R(0, 14, 16, 2, "stoneD"); }
  },
  flowers(){                   // soil bed with a stone kerb and three kinds of bloom
    R(0, 0, 16, 16, "woodD");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (hash(OX + x, OY + y, 12) < 0.2) P(x, y, "woodM");
    R(0, 0, 16, 1, "stoneL"); R(0, 15, 16, 1, "stoneD");
    const F = [[3, 3, "red"], [8, 2, "gold"], [13, 4, "paper"], [5, 8, "paper"], [10, 8, "red"], [3, 12, "gold"], [12, 12, "red"]];
    for (const [x, y, k] of F){
      P(x, y + 2, "grassD"); P(x - 1, y + 2, "grassM"); P(x + 1, y + 2, "grassM");
      P(x, y - 1, k); P(x - 1, y, k); P(x + 1, y, k); P(x, y + 1, k); P(x, y, k === "gold" ? "redD" : "gold");
    }
  },
  water(o){                    // two-frame shimmer; bank lip when the tile above is dry land
    const f = (o.time | 0) & 1, e = o.edges | 0;
    R(0, 0, 16, 16, "waterM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++)
      if (noise(OX + x, (OY + y) * 2, 6) < 0.32 && bayer(x, y) < 0.5) P(x, y, "navy");
    for (let k = 0; k < 4; k++){
      const x = ((hash(OX, OY, k) * 14 | 0) + f * 2) & 15, y = 3 + (hash(OY, OX, k) * 12 | 0);
      R(x, y, Math.min(3, 16 - x), 1, "waterL");
    }
    if (hash(OX, OY, f + 30) < 0.4) P(hash(OX + f, OY, 31) * 15 | 0, 4 + (hash(OY, OX + f, 32) * 11 | 0), "paper");
    if (e & 1){ R(0, 0, 16, 1, "grassD"); R(0, 1, 16, 1, "stoneD"); DI(0, 2, 16, 2, "navy", 0); }
  }
};

/* ---------- objects: ground + dithered shadow + cached, outlined sprite ---------- */
const ANIM = new Set(["water", "lamp", "terminal"]);
const SHADOW_KEY = { grass:"grassD", floor:"stoneM", path:"stoneM", wood:"woodD", carpet:"redD" };
let SHK = null;
function SH(x, y, w, h){ if (SHK) DI(x, y, w, h, SHK, 0); }

const OBJ = {
  tree: { ground:"grass", shadow(){ SH(3, 13, 12, 3); }, draw(){
    R(7, 11, 2, 4, "woodM"); R(8, 11, 1, 4, "woodD"); R(6, 14, 4, 1, "woodM");
    for (let y = 0; y < 13; y++) for (let x = 0; x < 16; x++){
      const dx = x - 7.5, dy = y - 6, r = 5.2 + 0.6 * Math.sin(Math.atan2(dy, dx) * 5 + 1);
      if (dx * dx + dy * dy > r * r) continue;
      const lit = -(dx + dy) / (r * 1.3), b = bayer(x, y);
      P(x, y, lit > 0.2 + b * 0.7 ? "grassL" : (lit < -0.35 - b * 0.5 ? "grassD" : "grassM"));
    }
  } },
  hedge: { ground:"grass", shadow(){ SH(2, 14, 14, 2); }, draw(){
    R(1, 3, 14, 11, "grassM");
    for (let y = 3; y < 14; y++) for (let x = 1; x < 15; x++){
      const b = bayer(x, y);
      if (y < 7 && b < 0.6) P(x, y, "grassL");
      else if (y > 7 && (b > 0.7 || (x > 11 && b > 0.35))) P(x, y, "grassD");
    }
    R(1, 7, 14, 1, "grassD"); P(4, 9, "grassL"); P(8, 10, "grassL"); P(6, 12, "grassL");
  } },
  column: { ground:"grass", shadow(){ SH(11, 12, 4, 3); }, draw(){
    R(4, 1, 8, 2, "stoneL"); R(4, 3, 8, 1, "stoneM"); R(11, 1, 1, 3, "stoneM");     // capital
    R(5, 4, 6, 9, "stoneL"); R(7, 4, 1, 9, "stoneM"); R(9, 4, 1, 9, "stoneM"); R(10, 4, 1, 9, "stoneD");   // fluted shaft
    R(3, 13, 10, 2, "stoneM"); R(3, 13, 10, 1, "stoneL"); R(12, 13, 1, 2, "stoneD"); // plinth
    P(5, 12, "grassM"); P(6, 12, "grassD"); P(4, 14, "grassM");                        // moss at the foot
  } },
  bench: { ground:"grass", shadow(){ SH(3, 13, 12, 2); }, draw(){
    R(2, 4, 12, 1, "woodL"); R(2, 5, 12, 1, "woodM");                                 // backrest
    R(3, 6, 1, 2, "navyD"); R(12, 6, 1, 2, "navyD");
    R(2, 8, 12, 1, "woodL"); R(2, 9, 12, 1, "woodM"); R(2, 10, 12, 1, "woodL"); R(2, 11, 12, 1, "woodD");   // seat slats
    R(3, 12, 1, 2, "navyD"); R(12, 12, 1, 2, "navyD"); P(6, 8, "paper");               // iron legs, a worn shine
  } },
  desk: { ground:"floor", shadow(){ SH(2, 14, 13, 2); }, draw(){
    R(1, 4, 14, 4, "woodL"); R(1, 7, 14, 1, "woodM");                                 // worktop, lit
    R(1, 8, 14, 6, "woodM"); R(13, 8, 1, 6, "woodD"); R(1, 13, 14, 1, "woodD");       // front panel in shade
    R(3, 9, 4, 3, "woodD"); R(4, 10, 2, 1, "woodM"); R(8, 9, 4, 3, "woodD"); R(9, 10, 2, 1, "woodM");
    R(3, 5, 3, 2, "paper"); P(5, 6, "stoneL"); P(11, 5, "gold"); P(11, 6, "goldD");     // forms and a bell
  } },
  shelf: { ground:"floor", shadow(){ SH(2, 15, 13, 1); }, draw(){
    R(1, 1, 14, 14, "woodD"); R(1, 1, 14, 1, "woodM"); R(2, 2, 12, 12, "O");
    const cols = ["red", "navy", "teal", "gold", "paper", "grassM", "redD", "woodL"];
    for (let s = 0; s < 3; s++){
      const y = 2 + s * 4;
      R(2, y + 3, 12, 1, "woodM");
      let x = 2;
      while (x < 14){
        const h = hash(x, s, 5), w = Math.min(h < 0.3 ? 2 : 1, 14 - x), ht = h < 0.55 ? 3 : 2;
        R(x, y + 3 - ht, w, ht, cols[(hash(x, s, 9) * cols.length) | 0]);
        x += w + (hash(x, s, 2) < 0.15 ? 1 : 0);
      }
    }
  } },
  table: { ground:"floor", shadow(){ SH(3, 12, 11, 3); }, draw(){
    R(4, 10, 1, 4, "woodD"); R(11, 10, 1, 4, "woodD");
    for (let y = 3; y < 11; y++) for (let x = 1; x < 15; x++){
      const u = (x + 0.5 - 8) / 6.5, v = (y + 0.5 - 6.5) / 3.6;
      if (u * u + v * v <= 1) P(x, y, y >= 9 ? "woodM" : "woodL");
    }
    R(4, 5, 3, 2, "paper"); R(9, 5, 2, 2, "red"); P(10, 6, "redD");                    // a printout and a mug
  } },
  terminal: { ground:"floor", anim:true, shadow(){ SH(2, 14, 13, 2); }, draw(o){
    R(1, 9, 14, 5, "woodM"); R(1, 9, 14, 1, "woodL"); R(13, 10, 1, 4, "woodD");       // small desk
    R(3, 1, 10, 8, "stoneL"); R(11, 1, 2, 8, "stoneM"); R(3, 8, 10, 1, "stoneM");     // beige CRT case
    R(4, 2, 7, 5, "navyD"); R(5, 3, 2, 1, "teal"); R(8, 3, 2, 1, "teal"); R(5, 5, 3, 1, "teal");
    if (!(o.frame & 1)) P(9, 5, "gold");                                               // blinking cursor
    R(4, 10, 8, 2, "stoneM"); for (let x = 4; x < 12; x += 2) P(x, 10, "stoneL");      // keyboard
    P(12, 7, "grassL");
  } },
  mopbucket: { ground:"floor", shadow(){ SH(3, 14, 11, 2); DI(12, 12, 3, 2, "waterL", 1); }, draw(){
    line(13, 1, 10, 6, "woodL");                                                       // mop handle leaning in
    R(3, 8, 9, 6, "gold"); R(10, 8, 2, 6, "goldD"); R(3, 7, 9, 1, "goldD"); R(4, 7, 7, 1, "waterL");
    R(8, 6, 3, 2, "stoneL"); R(4, 5, 4, 2, "stoneM"); R(4, 5, 4, 1, "stoneL");          // strands and wringer
    P(4, 14, "navyD"); P(10, 14, "navyD");                                             // casters
  } },
  lamp: { ground:"grass", anim:true, shadow(o){
    SH(8, 14, 5, 2);
    const f = (o.time | 0) & 1, r = (C.night ? 7 : 5) + f, a = C.night ? 0.85 : 0.4;   // dithered glow halo
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const d = Math.hypot(x - 7.5, y - 3.5);
      if (d > 2.5 && d < r && bayer(x, y) < (1 - d / r) * a) P(x, y, "gold");
    }
  }, draw(){
    R(7, 6, 2, 8, "navyD"); P(7, 7, "navy"); P(7, 9, "navy"); P(7, 11, "navy");
    R(6, 13, 4, 2, "navyD"); R(6, 13, 2, 1, "navy");
    R(5, 1, 6, 1, "navyD"); R(5, 2, 1, 3, "navyD"); R(10, 2, 1, 3, "navyD"); R(5, 5, 6, 1, "navyD");
    R(6, 2, 4, 3, "gold"); P(6, 2, "paper"); R(9, 2, 1, 3, "goldD");
  } },
  signpost: { ground:"grass", shadow(){ SH(8, 13, 6, 2); }, draw(){
    R(7, 4, 2, 11, "woodM"); R(8, 4, 1, 11, "woodD");
    R(3, 2, 9, 3, "woodL"); R(3, 4, 9, 1, "woodM"); R(12, 2, 1, 3, "woodL"); P(13, 3, "woodL"); R(4, 3, 6, 1, "woodD");
    R(4, 6, 9, 3, "woodL"); R(4, 8, 9, 1, "woodM"); R(3, 6, 1, 3, "woodL"); P(2, 7, "woodL"); R(6, 7, 6, 1, "woodD");
  } },
  bicycle: { ground:"grass", outline:false, shadow(){ SH(2, 14, 13, 2); }, draw(){
    const wheel = (cx, cy) => { for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++){
      const d = Math.hypot(x, y);
      if (d > 2.6 && d < 3.8) P(cx + x, cy + y, "O"); else if (d < 0.8) P(cx + x, cy + y, "stoneL");
    } };
    wheel(4, 11); wheel(12, 11);
    line(4, 11, 7, 11, "red"); line(7, 11, 6, 7, "red"); line(6, 7, 10, 7, "red");
    line(7, 11, 10, 7, "red"); line(10, 7, 12, 11, "red"); line(4, 11, 6, 7, "redD");
    R(5, 6, 3, 1, "O"); P(10, 6, "O"); R(10, 5, 3, 1, "O"); P(7, 12, "stoneM");
  } },
  noticeboard: { ground:"wallFace", outline:false, draw(){
    R(2, 3, 12, 10, "woodD"); R(3, 4, 10, 8, "woodL"); DI(3, 4, 10, 8, "woodM", 1);   // cork
    R(4, 5, 3, 4, "paper"); R(4, 8, 3, 1, "stoneL"); P(5, 5, "red");
    R(8, 5, 4, 2, "gold"); P(9, 5, "navy");
    R(8, 8, 3, 3, "paper"); R(8, 9, 3, 1, "stoneM"); P(9, 8, "teal"); R(12, 8, 1, 2, "teal");
    R(2, 13, 12, 1, "stoneD");
  } },
  whiteboard: { ground:"wallFace", outline:false, draw(){
    R(1, 3, 14, 9, "stoneD"); R(2, 4, 12, 7, "paper"); R(13, 4, 1, 7, "stoneL"); R(2, 10, 12, 1, "stoneL");
    R(3, 5, 4, 1, "teal"); P(8, 5, "red"); R(4, 7, 6, 1, "navy"); R(3, 9, 2, 1, "teal"); R(6, 9, 3, 1, "stoneM");
    R(3, 12, 10, 1, "stoneM"); P(5, 12, "red"); P(7, 12, "teal"); P(8, 12, "navyD");   // marker tray
  } },
  window: { ground:"wallFace", outline:false, draw(){
    const g = C.night ? "gold" : "waterL", gs = C.night ? "goldD" : "waterM";        // lit from inside at night
    R(3, 3, 10, 10, "woodD"); R(4, 4, 8, 8, g); R(4, 7, 8, 1, "woodD"); R(7, 4, 2, 8, "woodD");
    P(6, 6, gs); P(11, 6, gs); R(5, 11, 2, 1, gs); R(10, 11, 2, 1, gs);
    if (!C.night){ P(4, 4, "paper"); P(5, 4, "paper"); P(9, 4, "paper"); }
    R(2, 13, 12, 1, "stoneL"); R(2, 14, 12, 1, "stoneD");
  } },
  door: { ground:"wallFace", outline:false, draw(){
    R(4, 3, 8, 1, "woodD"); R(3, 4, 10, 12, "woodD");
    R(4, 5, 8, 11, "woodM"); R(5, 4, 6, 1, "woodM"); R(4, 5, 1, 11, "woodL");
    R(7, 5, 1, 11, "woodD"); P(10, 10, "gold"); R(2, 15, 12, 1, "stoneL");
  } },
  doorOpen: { ground:"wallFace", outline:false, draw(){
    const inside = C.night ? "goldD" : "O";
    R(4, 3, 8, 1, "woodD"); R(3, 4, 10, 12, "woodD");
    R(4, 5, 8, 11, inside); R(5, 4, 6, 1, inside);
    R(6, 12, 6, 3, "stoneM"); DI(6, 12, 6, 2, inside, 0);                            // floor beyond
    R(4, 5, 2, 11, "woodM"); R(4, 5, 1, 11, "woodL");                                // leaf swung inward
    R(2, 15, 12, 1, "stoneL");
  } }
};


/* ---------- the modern theme: concrete, glass, steel and pale laminate, for a campus that is not a castle ---------- */
let THEME = "";
const GROUND_MODERN = {
  floor(o){                    // polished concrete in 8 px panels, a faint speckle and a worn lane
    R(0, 0, 16, 16, (o.variant & 1) ? "stoneL" : "paper");
    R(0, 7, 16, 1, "stoneM"); R(7, 0, 1, 7, "stoneM"); R(0, 15, 16, 1, "stoneM"); R(15, 8, 1, 8, "stoneM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 3);
      if (h < 0.05) P(x, y, "stoneL"); else if (h < 0.07) P(x, y, "stoneM");
    }
    if (hash(OX, OY, 9) < 0.35) R(2 + (hash(OX, OY, 4) * 9 | 0), 3 + (hash(OX, OY, 5) * 9 | 0), 3, 1, "stoneL");
  },
  carpet(){                    // low-pile grey carpet tiles with a faint weave
    R(0, 0, 16, 16, "stoneM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 13);
      if (h < 0.07) P(x, y, "stoneD"); else if (h > 0.97) P(x, y, "stoneL");
    }
    R(0, 15, 16, 1, "stoneD"); R(15, 0, 1, 16, "stoneD");
  },
  wallTop(o){                  // the flat top of a wall: dark roof membrane with a pale metal edge
    const e = o.edges | 0;
    R(0, 0, 16, 16, "stoneD");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (hash(OX + x, OY + y, 11) < 0.07) P(x, y, "stoneM");
    R(0, 7, 16, 1, "stoneM"); R(7, 0, 1, 16, "stoneM");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O");
    if (e & 4) R(0, 15, 16, 1, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  wallFace(o){                 // a glass curtain wall under a concrete band: panes, steel mullions, a sky reflection
    const e = o.edges | 0;
    R(0, 0, 16, 16, "stoneM"); R(0, 0, 16, 3, "stoneL"); R(0, 3, 16, 1, "stoneD");
    R(1, 5, 6, 9, "navy"); R(9, 5, 6, 9, "navy");
    for (let y = 5; y < 14; y++) for (let x = 1; x < 15; x++){
      if (x === 7 || x === 8) continue;
      const d = (x + y) % 8;
      if (d === 0 && y < 12) P(x, y, "waterM");
      else if (d === 1 && y < 11) P(x, y, "waterL");
    }
    R(7, 4, 2, 11, "stoneD"); R(0, 14, 16, 1, "stoneD"); R(0, 15, 16, 1, "stoneM");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  stairs(o){                   // concrete steps with a pale nosing and a yellow-white safety line
    const e = o.edges ?? 10;
    for (let s = 0; s < 4; s++){
      const y = s * 4;
      R(0, y, 16, 2, "stoneL"); R(0, y + 2, 16, 1, "stoneM"); R(0, y + 3, 16, 1, "stoneD"); R(0, y, 16, 1, "paper");
    }
    if (e & 8){ R(0, 0, 2, 16, "stoneD"); R(0, 0, 1, 16, "O"); }
    if (e & 2){ R(14, 0, 2, 16, "stoneD"); R(15, 0, 1, 16, "O"); }
  },
  path(o){                     // concrete pavers laid in a running bond; grass fringe where it meets lawn
    const k = o.kerb | 0;
    R(0, 0, 16, 16, "stoneL");
    R(0, 7, 16, 1, "stoneM"); R(0, 15, 16, 1, "stoneM");
    R(3, 0, 1, 7, "stoneM"); R(11, 8, 1, 7, "stoneM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 21);
      if (h < 0.06) P(x, y, "stoneM"); else if (h > 0.97) P(x, y, "paper");
    }
    fringe(o.edges | 0);
    if (k & 8){ R(0, 0, 2, 16, "stoneD"); R(0, 0, 1, 16, "stoneM"); }
    if (k & 2) R(14, 0, 2, 16, "stoneD");
    if (k & 4) R(0, 14, 16, 2, "stoneD");
  },
  road(o){                     // asphalt: fine grain, darker where tyres run
    R(0, 0, 16, 16, "stoneD");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 31);
      if (h < 0.12) P(x, y, "stoneM"); else if (h > 0.95) P(x, y, "O");
    }
    if (o.edges & 1) R(0, 0, 16, 1, "stoneM");
    if (o.edges & 4) R(0, 15, 16, 1, "stoneM");
  },
  roadline(o){                 // asphalt with a dashed white centre line (horizontal) or a solid yellow pair (vertical)
    GROUND_MODERN.road(o);
    if (o.vertical) { R(7, 0, 1, 16, "gold"); R(9, 0, 1, 16, "gold"); }
    else if (((OX >> 4) & 1) === 0) R(2, o.low ? 14 : 7, 12, 2, "paper");
  },
  sidewalk(o){                 // light concrete slabs with expansion joints and a kerb on the road side
    R(0, 0, 16, 16, "stoneL"); R(0, 7, 16, 1, "stoneM"); R(7, 0, 1, 16, "stoneM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (hash(OX + x, OY + y, 41) < 0.05) P(x, y, "stoneM");
    const k = o.kerb | 0;
    if (k & 4) { R(0, 14, 16, 2, "paper"); R(0, 15, 16, 1, "stoneM"); }
    if (k & 1) { R(0, 0, 16, 2, "paper"); R(0, 0, 16, 1, "stoneM"); }
    if (k & 2) { R(14, 0, 2, 16, "paper"); R(15, 0, 1, 16, "stoneM"); }
    if (k & 8) { R(0, 0, 2, 16, "paper"); R(0, 0, 1, 16, "stoneM"); }
  },
  crosswalk(o){                // zebra stripes across asphalt
    GROUND_MODERN.road(o);
    if (o.vertical) { for (let x = 1; x < 16; x += 4) R(x, 1, 2, 14, "paper"); }          // a road running up and down: bars side by side across it
    else { for (let y = 1; y < 16; y += 4) R(1, y, 14, 2, "paper"); }
  },
  brick(o){                    // red-brown brick façade for the old Boston houses
    const e = o.edges | 0;
    R(0, 0, 16, 16, "redD");
    for (let r = 0; r < 4; r++){
      const y = r * 4, off = (r & 1) ? 4 : 0;
      R(0, y + 3, 16, 1, "woodD");
      for (let x = off; x < 16 + 8; x += 8) R(x, y, 1, 3, "woodD");
      for (let x = 0; x < 16; x++) if (hash(OX + x, OY + y, 61) < 0.25) P(x, y + 1, "red");
    }
    R(0, 0, 16, 2, "stoneL"); R(0, 2, 16, 1, "stoneM");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  }
};
const OBJ_MODERN = {
  shelf: { ground:"floor", shadow(){ SH(2, 15, 13, 1); }, draw(){          // steel shelving: grey uprights, white boards, coloured spines
    R(1, 1, 14, 14, "stoneD"); R(1, 1, 14, 1, "stoneL"); R(2, 2, 12, 12, "O");
    const cols = ["red", "navy", "teal", "gold", "paper", "stoneL", "redD", "waterM"];
    for (let s = 0; s < 3; s++){
      const y = 2 + s * 4;
      R(2, y + 3, 12, 1, "stoneL");
      let x = 2;
      while (x < 14){
        const h = hash(x, s, 5), w = Math.min(h < 0.3 ? 2 : 1, 14 - x), ht = h < 0.55 ? 3 : 2;
        R(x, y + 3 - ht, w, ht, cols[(hash(x, s, 9) * cols.length) | 0]);
        x += w + (hash(x, s, 2) < 0.15 ? 1 : 0);
      }
    }
  } },
  table: { ground:"floor", shadow(){ SH(2, 12, 12, 3); }, draw(){          // a pale rectangular table with a laptop and a mug
    R(2, 5, 12, 6, "paper"); R(2, 5, 12, 1, "stoneL"); R(2, 10, 12, 1, "stoneM"); R(13, 5, 1, 6, "stoneM");
    R(3, 11, 1, 3, "stoneD"); R(12, 11, 1, 3, "stoneD");
    R(4, 6, 5, 3, "stoneM"); R(4, 6, 5, 1, "stoneD"); R(5, 7, 3, 1, "teal"); R(4, 9, 5, 1, "stoneL");
    R(11, 7, 2, 2, "red"); P(11, 7, "redD");
  } },
  desk: { ground:"floor", shadow(){ SH(2, 14, 13, 2); }, draw(){           // white laminate desk with a laptop
    R(1, 4, 14, 4, "paper"); R(1, 4, 14, 1, "stoneL"); R(1, 7, 14, 1, "stoneM");
    R(1, 8, 14, 5, "stoneL"); R(13, 8, 1, 5, "stoneM"); R(1, 12, 14, 1, "stoneM");
    R(3, 9, 4, 3, "stoneM"); R(8, 9, 4, 3, "stoneM"); R(4, 10, 2, 1, "stoneL"); R(9, 10, 2, 1, "stoneL");
    R(3, 5, 5, 2, "stoneD"); R(4, 5, 3, 1, "teal"); P(11, 5, "red"); P(11, 6, "redD");
  } },
  doorOpen: { ground:"wallFace", outline:false, draw(){                   // a glass door standing open in a steel frame
    R(3, 3, 10, 13, "stoneD"); R(4, 4, 8, 12, "O");
    R(6, 12, 6, 3, "stoneM"); DI(6, 12, 6, 2, "O", 0);
    R(4, 4, 3, 12, "waterL"); R(4, 4, 1, 12, "paper"); R(6, 4, 1, 12, "stoneM"); P(5, 7, "waterM"); P(5, 9, "waterM");
    R(2, 15, 12, 1, "stoneL");
  } },
  lamp: { ground:"grass", anim:true, shadow(o){
    SH(8, 14, 5, 2);
    const f = (o.time | 0) & 1, r = (C.night ? 7 : 4) + f, a = C.night ? 0.85 : 0.3;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const d = Math.hypot(x - 8.5, y - 3.5);
      if (d > 2 && d < r && bayer(x, y) < (1 - d / r) * a) P(x, y, "paper");
    }
  }, draw(){
    R(7, 4, 2, 10, "stoneM"); R(7, 4, 1, 10, "stoneL"); R(8, 4, 1, 10, "stoneD");
    R(6, 13, 4, 2, "stoneD"); R(6, 13, 2, 1, "stoneM");
    R(7, 2, 7, 2, "stoneD"); R(7, 2, 7, 1, "stoneL"); R(10, 4, 4, 1, "paper"); R(11, 4, 2, 1, "gold");
  } },
  terminal: { ground:"floor", anim:true, shadow(){ SH(2, 14, 13, 2); }, draw(o){
    R(1, 9, 14, 5, "paper"); R(1, 9, 14, 1, "stoneL"); R(13, 10, 1, 4, "stoneM");
    R(3, 1, 10, 7, "stoneD"); R(4, 2, 8, 5, "navyD"); R(5, 3, 2, 1, "teal"); R(8, 3, 3, 1, "teal"); R(5, 5, 4, 1, "teal");
    R(7, 8, 2, 1, "stoneM");
    if (!(o.frame & 1)) P(10, 5, "gold");
    R(4, 10, 8, 2, "stoneM"); for (let x = 4; x < 12; x += 2) P(x, 10, "stoneL");
  } },
  bench: { ground:"grass", shadow(){ SH(3, 13, 12, 2); }, draw(){
    R(2, 4, 12, 1, "stoneL"); R(2, 5, 12, 1, "stoneM");
    R(3, 6, 1, 2, "stoneD"); R(12, 6, 1, 2, "stoneD");
    R(2, 8, 12, 1, "woodL"); R(2, 9, 12, 1, "woodM"); R(2, 10, 12, 1, "woodL"); R(2, 11, 12, 1, "woodD");
    R(3, 12, 1, 2, "stoneD"); R(12, 12, 1, 2, "stoneD");
  } }
};

/* ---------- the nyc theme: Midtown in 1998, asphalt and concrete, limestone and brick fronts, an aluminium tower ---------- */
const GROUND_NYC = {
  floor: GROUND_MODERN.floor,
  stairs: GROUND_MODERN.stairs,
  wallTop(o){                  // a tar roof with gravel, a pale parapet on the open sides
    const e = o.edges | 0;
    R(0, 0, 16, 16, "stoneD");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 11);
      if (h < 0.08) P(x, y, "stoneM"); else if (h > 0.985) P(x, y, "O");
    }
    if (e & 1) R(0, 0, 16, 2, "stoneM"); if (e & 2) R(14, 0, 2, 16, "stoneM");
    if (e & 4) R(0, 14, 16, 2, "stoneM"); if (e & 8) R(0, 0, 2, 16, "stoneM");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O");
    if (e & 4) R(0, 15, 16, 1, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  wallFace(o){                 // limestone: coursed blocks, two tall windows, a granite base
    const e = o.edges | 0, lit = C.night;
    R(0, 0, 16, 16, "stoneL");
    R(0, 2, 16, 1, "stoneM"); R(0, 9, 16, 1, "stoneM"); R(0, 12, 16, 1, "stoneM");
    P(7, 0, "stoneM"); P(7, 1, "stoneM"); P(3, 10, "stoneM"); P(11, 10, "stoneM"); P(3, 11, "stoneM"); P(11, 11, "stoneM");
    for (const x of [2, 10]){
      R(x, 3, 4, 6, lit ? "goldD" : "navyD"); R(x + 1, 4, 1, 2, lit ? "gold" : "waterL"); P(x + 2, 6, lit ? "gold" : "waterM");
      R(x, 9, 4, 1, "paper"); R(x - 1, 3, 1, 6, "stoneM"); R(x + 4, 3, 1, 6, "stoneM");
    }
    R(0, 13, 16, 3, "stoneM"); R(0, 15, 16, 1, "stoneD");
    for (let x = 0; x < 16; x++) if (hash(OX + x, OY, 63) < 0.3) P(x, 14, "stoneD");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  brick(o){                    // red brick with stone lintels and sills, a grimy base
    const e = o.edges | 0, lit = C.night;
    R(0, 0, 16, 16, "redD");
    for (let r = 0; r < 4; r++){
      const y = r * 4, off = (r & 1) ? 4 : 0;
      R(0, y + 3, 16, 1, "woodD");
      for (let x = off; x < 16 + 8; x += 8) R(x, y, 1, 3, "woodD");
      for (let x = 0; x < 16; x++) if (hash(OX + x, OY + y, 61) < 0.22) P(x, y + 1, "red");
    }
    for (const x of [2, 9]){
      R(x, 4, 5, 6, lit ? "goldD" : "navyD"); R(x + 1, 5, 1, 2, lit ? "gold" : "waterL"); P(x + 3, 7, lit ? "gold" : "waterM");
      R(x - 1, 3, 7, 1, "stoneL"); R(x, 10, 5, 1, "stoneL"); P(x + 2, 4, "woodD"); P(x + 2, 8, "woodD");
    }
    R(0, 14, 16, 2, "stoneD"); DI(0, 13, 16, 1, "stoneD", 0);
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  glass(o){                    // an aluminium and glass curtain wall: two ribbons of glass under pale bands
    const e = o.edges | 0, lit = C.night;
    R(0, 0, 16, 16, "stoneL");
    R(0, 2, 16, 5, lit ? "goldD" : "waterM"); R(0, 10, 16, 5, lit ? "goldD" : "waterM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      if (y < 2 || y === 7 || y === 8 || y === 9 || y === 15) continue;
      const d = (OX + x + OY + y) % 7;
      if (d === 0) P(x, y, lit ? "gold" : "waterL"); else if (d === 1 && !lit) P(x, y, "paper");
    }
    R(5, 2, 1, 5, "stoneM"); R(10, 2, 1, 5, "stoneM"); R(5, 10, 1, 5, "stoneM"); R(10, 10, 1, 5, "stoneM");
    R(0, 7, 16, 1, "stoneM"); R(0, 9, 16, 1, "paper"); R(0, 1, 16, 1, "paper"); R(0, 15, 16, 1, "stoneM");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  glassTop(o){                 // the tower's pale aluminium roof, panelled
    const e = o.edges | 0;
    R(0, 0, 16, 16, "stoneL");
    R(0, 7, 16, 1, "stoneM"); R(7, 0, 1, 16, "stoneM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (hash(OX + x, OY + y, 15) < 0.05) P(x, y, "paper");
    if (e & 1) R(0, 0, 16, 1, "O"); if (e & 2) R(15, 0, 1, 16, "O");
    if (e & 4) R(0, 15, 16, 1, "O"); if (e & 8) R(0, 0, 1, 16, "O");
  },
  road(o){                     // asphalt: grain, the odd tar patch and crack, a gutter line along the kerb
    R(0, 0, 16, 16, "stoneD");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 31);
      if (h < 0.10) P(x, y, "stoneM"); else if (h > 0.965) P(x, y, "O");
    }
    if (hash(OX >> 4, OY >> 4, 33) < 0.10){ const px = 2 + (hash(OX, OY, 34) * 6 | 0), py = 2 + (hash(OY, OX, 35) * 6 | 0); DI(px, py, 8, 7, "O", 0); }
    if (hash(OX >> 4, OY >> 4, 36) < 0.08) line(1, 3 + (hash(OX, OY, 37) * 10 | 0), 14, 3 + (hash(OY, OX, 38) * 10 | 0), "O");
    if (o.edges & 1) R(0, 0, 16, 1, "stoneM");
    if (o.edges & 4) R(0, 15, 16, 1, "stoneM");
  },
  roadline(o){                 // asphalt with a worn dashed white lane line, along or across
    GROUND_NYC.road(o);
    if (o.vertical){ if (((OY >> 4) & 1) === 0){ R(7, 2, 2, 12, "paper"); for (let y = 2; y < 14; y++) if (hash(OX, OY + y, 39) < 0.25) P(7 + (y & 1), y, "stoneL"); } }
    else if (((OX >> 4) & 1) === 0){ const y = o.low ? 14 : 7; R(2, y, 12, 2, "paper"); for (let x = 2; x < 14; x++) if (hash(OX + x, OY, 39) < 0.25) P(x, y + (x & 1), "stoneL"); }
  },
  crosswalk(o){                // white bars across the asphalt, scuffed by tyres
    GROUND_NYC.road(o);
    if (o.vertical){ for (let x = 1; x < 16; x += 4) R(x, 1, 2, 14, "paper"); }
    else { for (let y = 1; y < 16; y += 4) R(1, y, 14, 2, "paper"); }
    for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) if (hash(OX + x, OY + y, 45) < 0.12) P(x, y, "stoneL");
  },
  sidewalk(o){                 // concrete flags with a joint on two sides, grime and gum, a granite kerb on the road side
    R(0, 0, 16, 16, "stoneL"); R(0, 15, 16, 1, "stoneM"); R(15, 0, 1, 16, "stoneM");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 41);
      if (h < 0.05) P(x, y, "stoneM"); else if (h < 0.062) P(x, y, "stoneD"); else if (h > 0.985) P(x, y, "paper");
    }
    if (hash(OX >> 4, OY >> 4, 42) < 0.07) line(0, 4 + (hash(OX, OY, 43) * 8 | 0), 15, 4 + (hash(OY, OX, 44) * 8 | 0), "stoneM");
    const k = o.kerb | 0;
    if (k & 4){ R(0, 13, 16, 3, "stoneM"); R(0, 15, 16, 1, "stoneD"); }
    if (k & 1){ R(0, 0, 16, 3, "stoneM"); R(0, 0, 16, 1, "stoneD"); }
    if (k & 2){ R(13, 0, 3, 16, "stoneM"); R(15, 0, 1, 16, "stoneD"); }
    if (k & 8){ R(0, 0, 3, 16, "stoneM"); R(0, 0, 1, 16, "stoneD"); }
  },
  tar(o){                      // a tar roof you can walk on: gravel, patches of silver paint, the odd puddle
    R(0, 0, 16, 16, "stoneD");
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
      const h = hash(OX + x, OY + y, 17);
      if (h < 0.10) P(x, y, "stoneM"); else if (h > 0.985) P(x, y, "stoneL");
    }
    if (hash(OX >> 4, OY >> 4, 18) < 0.12) DI(2 + (hash(OX, OY, 19) * 6 | 0), 2 + (hash(OY, OX, 20) * 6 | 0), 8, 6, "stoneM", 0);
    if (hash(OX >> 4, OY >> 4, 21) < 0.06){ R(4, 6, 8, 4, "navy"); R(5, 7, 3, 1, "waterL"); }
  },
  grate(o){                    // a subway ventilation grate set into the sidewalk
    GROUND_NYC.sidewalk(o);
    R(1, 1, 14, 14, "stoneM"); R(2, 2, 12, 12, "O");
    for (let y = 3; y < 14; y += 2) R(2, y, 12, 1, "stoneD");
    R(7, 2, 1, 12, "stoneM");
  },
  path(o){                     // granite plaza pavers, four to a tile
    const k = o.kerb | 0;
    R(0, 0, 16, 16, "stoneM");
    for (const [x, y] of [[0, 0], [8, 0], [0, 8], [8, 8]]){
      R(x + 1, y + 1, 6, 6, "stoneL");
      if (hash(OX + x, OY + y, 51) < 0.4) P(x + 2 + (hash(OX + x, OY + y, 52) * 4 | 0), y + 2 + (hash(OY + y, OX + x, 53) * 4 | 0), "stoneM");
    }
    fringe(o.edges | 0);
    if (k & 8){ R(0, 0, 2, 16, "stoneD"); } if (k & 2){ R(14, 0, 2, 16, "stoneD"); } if (k & 4){ R(0, 14, 16, 2, "stoneD"); }
  }
};
const OBJ_NYC = {};
const THEMES = { modern: [GROUND_MODERN, OBJ_MODERN], nyc: [GROUND_NYC, OBJ_NYC] };
function useTheme(name){
  THEME = THEMES[name] ? name : "";
  CACHE.clear();
}
function GR(name){ const t = THEMES[THEME]; return (t && t[0][name]) || GROUND[name]; }
function OB(name){ const t = THEMES[THEME]; return (t && t[1][name]) || OBJ[name]; }

/* Object pixels drawn once into a 16 x 16 layer, outlined, then cached per frame. */
function layer(kind, def, o){
  const f = def.anim ? ((o.time | 0) & 1) : 0, key = THEME + "|" + kind + "|" + f;
  let cv = CACHE.get(key);
  if (cv) return cv;
  cv = mk(T, T);
  const saved = [G, OX, OY];
  G = cv.getContext("2d"); OX = 0; OY = 0;
  def.draw({ frame:f });
  if (def.outline !== false) outline(cv);
  [G, OX, OY] = saved;
  CACHE.set(key, cv);
  return cv;
}

/* THE tile entry point. ctx is a native-resolution canvas; px, py are pixel coordinates.
   o = { variant, edges, kerb, time } for ground kinds,
       { ground, gopts, time } for objects (ground overrides the default under-tile). */
function drawTile(ctx, kind, px, py, o = {}){
  G = ctx; OX = px; OY = py;
  const def = OB(kind);
  if (!def){ (GR(kind) || GROUND.floor)(o); return; }
  const g = o.ground || def.ground;
  (GR(g) || GROUND.none)(o.gopts || {});
  if (def.shadow){ SHK = SHADOW_KEY[g] || null; def.shadow(o); }
  ctx.drawImage(layer(kind, def, o), px, py);
}

/* ---------- people: 16 x 24, built from parts, auto-outlined ---------- */
const PEOPLE = [
  { id:"player", name:"You", role:"Player", note:"Messy dark hair, teal hoodie with drawstrings, white sneakers, a red notebook.",
    hair:["woodD","O"], hs:"messy", top:["teal","tealD"], ts:"hoodie", legs:["navy","navyD"], shoes:"paper", prop:"notebook" },
  { id:"student", name:"Maya", role:"Student", note:"Ponytail, red sweater, backpack, and a lanyard with her ID card.",
    hair:["woodM","woodD"], hs:"ponytail", top:["red","redD"], ts:"sweater", legs:["woodM","woodD"], shoes:"woodD", prop:"lanyard" },
  { id:"instructor", name:"Tomás", role:"Instructor", note:"Curly hair and a beard, navy blazer, a coil of network cable over one shoulder.",
    hair:["woodD","O"], hs:"curly", beard:true, top:["navy","navyD"], ts:"blazer", legs:["stoneD","O"], shoes:"woodD", prop:"cable" },
  { id:"librarian", name:"Ruth", role:"Librarian", note:"Auburn bun, glasses, green cardigan, long skirt, a stack of three books.",
    hair:["red","redD"], hs:"bun", glasses:true, top:["grassL","grassM"], ts:"cardigan", legs:["navy","navyD"], ls:"skirt", shoes:"woodD", prop:"books" },
  { id:"clerk", name:"Dev", role:"Clerk", note:"Neat parting, white shirt, gold vest and red tie, clipboard. Usually seen behind the counter.",
    hair:["navyD","O"], hs:"neat", top:["gold","goldD"], arms:["paper","stoneL"], ts:"vest", legs:["woodD","O"], shoes:"navyD", prop:"clipboard" },
  { id:"janitor", name:"Sal", role:"Janitor", note:"Gold cap, teal coveralls, a mop taller than his head.",
    hair:["woodM","woodD"], hs:"cap", cap:["gold","goldD"], top:["tealD","navyD"], ts:"coverall", legs:["tealD","navyD"], shoes:"woodD", prop:"mop" },
  { id:"older", name:"Walt", role:"Retired professor", note:"Shorter and stooped, grey hair and moustache, flat cap, long grey coat, red thermos.",
    hair:["stoneL","stoneM"], hs:"flatcap", cap:["woodM","woodD"], tache:true, short:1, top:["stoneM","stoneD"], ts:"coat", legs:["woodD","O"], shoes:"navyD", prop:"thermos" }
];

/* People from a compact spec, "gender,hair style,hair colour,top,top colour,skin tone[,glasses gl,beard bd,moustache ta,stooped sh,legs l:navy|brn|blk|grey|khaki,skirt]".
   The gender names the look the writer meant; the picture comes from the hair, the clothes and the face. dress = a skirt in the top's colours. */
const TONES = [["#f0b98d", "#c98563"], ["#f6d3b5", "#d6a889"], ["#d9a066", "#b07a4a"], ["#b98053", "#8f5a38"], ["#8d5a3a", "#6a3f28"], ["#5e3a26", "#442818"]];
const HAIRC = {blk:["navyD", "O"], dbr:["woodD", "O"], brn:["woodM", "woodD"], aub:["red", "redD"], gry:["stoneL", "stoneM"], wht:["paper", "stoneL"], bld:["gold", "goldD"]};
const TOPC = {teal:["teal", "tealD"], red:["red", "redD"], navy:["navy", "navyD"], green:["grassL", "grassM"], gold:["gold", "goldD"], grey:["stoneM", "stoneD"], brown:["woodM", "woodD"],
  blue:["waterM", "navy"], white:["paper", "stoneL"], black:["navyD", "O"], sky:["waterL", "waterM"], rust:["woodL", "woodM"]};
const LEGC = {navy:["navy", "navyD"], brn:["woodM", "woodD"], blk:["stoneD", "O"], grey:["stoneM", "stoneD"], khaki:["woodL", "woodM"]};
const SPECS = new Map();
function dim(hex, f){ return "#" + rgb(hex).map(v => Math.round(v * f).toString(16).padStart(2, "0")).join(""); }
function personFrom(spec){
  let p = SPECS.get(spec);
  if (p) return p;
  const a = String(spec).split(","), fl = a.slice(6), top = TOPC[a[4]] || TOPC.navy, lg = fl.find(f => f.startsWith("l:"));
  p = {id:"S|" + spec, hs:a[1] || "crop", hair:HAIRC[a[2]] || HAIRC.brn, ts:a[3] || "shirt", top:top, legs:LEGC[lg ? lg.slice(2) : "navy"] || LEGC.navy, shoes:"woodD", sk:+a[5] || 0,
    glasses:fl.includes("gl"), beard:fl.includes("bd"), tache:fl.includes("ta"), short:fl.includes("sh") ? 1 : 0, cap:top};
  if (p.hs === "scarf") p.cap = TOPC[a[2]] || TOPC.teal;
  if (p.ts === "dress"){ p.ts = "shirt"; p.ls = "skirt"; p.legs = top; } else if (fl.includes("skirt")) p.ls = "skirt";
  SPECS.set(spec, p);
  return p;
}

function legsFront(p, lt, step){
  const n = 22 - lt, a = step === 0 ? 1 : 0, b = step === 1 ? 1 : 0, [L1, L2] = p.legs;
  if (p.ls === "skirt"){
    R(4, lt, 8, 2, L1); R(3, lt + 2, 10, n - 2, L1); R(10, lt, 2, 2, L2); R(11, lt + 2, 2, n - 2, L2); R(3, 21, 10, 1, L2);
    R(5, 22, 2, 2 - a, p.shoes); R(9, 22, 2, 2 - b, p.shoes); return;
  }
  R(5, lt, 2, n - a, L1); R(9, lt, 2, n - b, L2); R(7, lt, 2, 1, L1);   // lifted foot rises a pixel
  R(5, 22 - a, 2, 2, p.shoes); R(9, 22 - b, 2, 2, p.shoes);
}
function legsSide(p, lt, step){
  const n = 22 - lt, [L1, L2] = p.legs;
  if (p.ls === "skirt"){
    R(5, lt, 6, n, L1); R(4, lt + 1, 8, n - 1, L1); R(10, lt, 2, n, L2);
    if (step === 0){ R(4, 22, 3, 2, p.shoes); R(9, 22, 3, 2, p.shoes); } else R(7, 22, 4, 2, p.shoes);
    return;
  }
  if (step === 0){ R(5, lt, 2, n, L2); R(4, 22, 3, 2, p.shoes); R(9, lt, 2, n, L1); R(9, 22, 3, 2, p.shoes); R(6, lt, 4, 1, L1); }
  else { R(7, lt, 3, n, L1); R(9, lt, 1, n, L2); R(7, 22, 4, 2, p.shoes); }
}
function topDetail(p, back, ty){
  const T2 = p.top[1];
  switch (p.ts){
    case "hoodie": if (back){ R(5, ty, 6, 3, T2); R(6, ty + 1, 4, 1, p.top[0]); }
                   else { R(5, ty, 6, 1, T2); P(6, ty + 1, "paper"); P(9, ty + 1, "paper"); R(5, ty + 5, 6, 1, T2); } break;
    case "sweater": if (back){ R(5, ty + 1, 6, 6, "navy"); R(9, ty + 1, 2, 6, "navyD"); R(5, ty + 1, 6, 1, "navyD"); }
                    else { P(7, ty, "skin"); P(8, ty, "skinS"); R(4, ty, 1, 5, "navy"); R(11, ty, 1, 5, "navyD"); } break;
    case "blazer": if (!back){ R(7, ty, 2, 7, "paper"); R(6, ty, 1, 4, T2); R(9, ty, 1, 4, T2); P(6, ty + 5, "gold"); } break;
    case "cardigan": if (!back){ R(6, ty, 4, 6, "paper"); P(7, ty + 1, "gold"); } break;
    case "vest": if (back) R(4, ty, 8, 1, "paper");
                 else { R(7, ty, 2, 7, "paper"); R(7, ty + 1, 2, 4, "red"); P(8, ty + 4, "redD"); R(4, ty, 3, 1, "paper"); R(9, ty, 3, 1, "paper"); } break;
    case "coverall": if (!back){ R(5, ty + 2, 6, 3, T2); R(5, ty, 1, 2, T2); R(10, ty, 1, 2, T2); P(6, ty + 3, "paper"); } break;
    case "coat": R(7, ty + 1, 1, 8, T2); if (!back){ R(5, ty, 6, 1, T2); P(6, ty + 3, "navyD"); P(6, ty + 6, "navyD"); } break;
  }
}
function hairFront(p, hx, hy){
  const [H1, H2] = p.hair, cap = p.cap || ["woodM", "woodD"];
  switch (p.hs){
    case "messy":
      R(hx - 1, hy - 1, 10, 4, H1); R(hx + 6, hy - 1, 3, 4, H2); X(hx - 1, hy - 1); X(hx + 8, hy - 1);
      P(hx + 1, hy - 2, H1); P(hx + 4, hy - 2, H1); P(hx + 1, hy + 3, H1); P(hx + 3, hy + 3, H1);
      R(hx - 1, hy + 3, 1, 2, H1); R(hx + 8, hy + 3, 1, 2, H2); break;
    case "ponytail":
      R(hx - 1, hy - 1, 10, 4, H1); R(hx + 6, hy - 1, 3, 4, H2); X(hx - 1, hy - 1); X(hx + 8, hy - 1);
      R(hx - 1, hy + 3, 1, 3, H1); R(hx + 8, hy + 3, 1, 3, H2); R(hx + 9, hy + 2, 1, 4, H2); P(hx + 8, hy + 2, "teal"); P(hx + 2, hy + 3, H1); break;
    case "bun":
      R(hx - 1, hy, 10, 3, H1); R(hx + 6, hy, 3, 3, H2); X(hx - 1, hy); X(hx + 8, hy);
      R(hx + 2, hy - 2, 4, 2, H1); R(hx + 4, hy - 2, 2, 2, H2); P(hx + 3, hy, H2);
      R(hx - 1, hy + 3, 1, 4, H1); R(hx + 8, hy + 3, 1, 4, H2); break;
    case "curly":
      R(hx - 1, hy - 1, 10, 4, H1); R(hx - 2, hy, 1, 4, H1); R(hx + 9, hy, 1, 4, H2); R(hx + 6, hy - 1, 3, 4, H2);
      P(hx + 1, hy - 2, H1); P(hx + 4, hy - 2, H1); P(hx + 7, hy - 2, H2); P(hx + 2, hy, H2); P(hx + 4, hy + 1, H2); break;
    case "neat":
      R(hx - 1, hy, 10, 2, H1); R(hx, hy - 1, 8, 1, H1); R(hx + 6, hy - 1, 2, 3, H2); P(hx + 2, hy - 1, H2); P(hx + 2, hy, H2);
      R(hx - 1, hy + 2, 1, 3, H1); R(hx + 8, hy + 2, 1, 3, H2); break;
    case "cap":
      R(hx - 1, hy - 1, 10, 3, cap[0]); R(hx + 6, hy - 1, 3, 3, cap[1]); X(hx - 1, hy - 1); X(hx + 8, hy - 1);
      R(hx - 1, hy + 2, 10, 1, cap[1]); P(hx + 3, hy, "paper"); R(hx - 1, hy + 3, 1, 2, H1); R(hx + 8, hy + 3, 1, 2, H2); break;
    case "flatcap":
      R(hx, hy - 1, 8, 1, cap[0]); R(hx - 1, hy, 10, 2, cap[0]); R(hx + 6, hy - 1, 3, 3, cap[1]); R(hx - 1, hy + 2, 10, 1, cap[1]);
      R(hx - 1, hy + 3, 1, 3, H1); R(hx + 8, hy + 3, 1, 3, H2); break;
    case "crop":
      R(hx - 1, hy, 10, 2, H1); R(hx, hy - 1, 8, 1, H1); R(hx + 6, hy - 1, 2, 3, H2); R(hx - 1, hy + 2, 1, 2, H1); R(hx + 8, hy + 2, 1, 2, H2); break;
    case "long":
      R(hx - 1, hy - 1, 10, 4, H1); R(hx + 6, hy - 1, 3, 4, H2); X(hx - 1, hy - 1); X(hx + 8, hy - 1);
      R(hx - 1, hy + 3, 1, 8, H1); R(hx + 8, hy + 3, 1, 8, H2); P(hx + 2, hy + 3, H1); break;
    case "bob":
      R(hx - 1, hy - 1, 10, 4, H1); R(hx + 6, hy - 1, 3, 4, H2); X(hx - 1, hy - 1); X(hx + 8, hy - 1);
      R(hx - 1, hy + 3, 1, 5, H1); R(hx + 8, hy + 3, 1, 5, H2); R(hx, hy + 3, 3, 1, H1); break;
    case "afro":
      R(hx, hy - 3, 8, 1, H1); R(hx - 2, hy - 2, 12, 5, H1); R(hx + 7, hy - 2, 3, 5, H2); X(hx - 2, hy - 2); X(hx + 9, hy - 2);
      R(hx - 2, hy + 3, 2, 3, H1); R(hx + 8, hy + 3, 2, 3, H2); P(hx + 1, hy - 3, H2); break;
    case "bald": P(hx + 2, hy + 1, "paper"); break;
    case "scarf":
      R(hx - 1, hy - 1, 10, 4, cap[0]); R(hx + 6, hy - 1, 3, 4, cap[1]); X(hx - 1, hy - 1); X(hx + 8, hy - 1);
      R(hx - 1, hy + 3, 2, 5, cap[0]); R(hx + 7, hy + 3, 2, 5, cap[1]); R(hx + 1, hy + 7, 6, 1, cap[0]); break;
  }
}
function headFront(p, hx, hy){
  R(hx, hy, 8, 8, "skin"); R(hx + 7, hy + 1, 1, 7, "skinS"); R(hx + 1, hy + 7, 6, 1, "skinS");
  R(hx + 2, hy + 4, 1, 2, "O"); R(hx + 5, hy + 4, 1, 2, "O");
  if (p.glasses) R(hx + 1, hy + 4, 6, 1, "navyD");
  if (p.beard){ R(hx, hy + 6, 8, 2, p.hair[0]); R(hx + 3, hy + 6, 2, 1, "skinS"); }
  if (p.tache) R(hx + 2, hy + 6, 4, 1, p.hair[0]);
  hairFront(p, hx, hy);
}
function headBack(p, hx, hy){
  const [H1, H2] = p.hair, cap = p.cap || ["woodM", "woodD"];
  R(hx, hy, 8, 8, "skin"); R(hx + 1, hy + 7, 6, 1, "skinS");
  const [B1, B2] = p.hs === "scarf" ? cap : [H1, H2];
  if (p.hs !== "bald"){ R(hx - 1, hy - 1, 10, 8, B1); R(hx + 6, hy - 1, 3, 8, B2); X(hx - 1, hy - 1); X(hx + 8, hy - 1); }
  switch (p.hs){
    case "long": R(hx - 1, hy + 7, 10, 4, H1); R(hx + 6, hy + 7, 3, 4, H2); break;
    case "bob": R(hx - 1, hy + 7, 10, 1, H1); break;
    case "afro": R(hx - 2, hy - 2, 12, 9, H1); R(hx + 7, hy - 2, 3, 9, H2); R(hx, hy - 3, 8, 1, H1); break;
    case "scarf": R(hx - 1, hy + 7, 10, 2, cap[0]); break;
    case "messy": P(hx + 1, hy - 2, H1); P(hx + 4, hy - 2, H1); P(hx + 6, hy - 2, H2); break;
    case "ponytail": R(hx + 3, hy + 5, 2, 6, H1); P(hx + 3, hy + 5, "teal"); P(hx + 4, hy + 5, "teal"); break;
    case "bun": R(hx + 2, hy - 2, 4, 3, H1); R(hx + 4, hy - 2, 2, 3, H2); break;
    case "curly": R(hx - 2, hy, 1, 5, H1); R(hx + 9, hy, 1, 5, H2); P(hx + 1, hy - 2, H1); P(hx + 5, hy - 2, H1); break;
    case "cap": R(hx - 1, hy - 1, 10, 3, cap[0]); R(hx + 6, hy - 1, 3, 3, cap[1]); X(hx - 1, hy - 1); X(hx + 8, hy - 1); R(hx + 2, hy + 2, 4, 1, cap[1]); break;
    case "flatcap": R(hx - 1, hy - 1, 10, 3, cap[0]); R(hx + 6, hy - 1, 3, 3, cap[1]); R(hx - 1, hy + 2, 10, 1, cap[1]); break;
  }
}
function headSide(p, hx, hy){
  const [H1, H2] = p.hair, cap = p.cap || ["woodM", "woodD"];
  R(hx, hy, 8, 8, "skin"); P(hx + 8, hy + 5, "skin"); R(hx + 1, hy + 7, 6, 1, "skinS"); P(hx + 3, hy + 5, "skinS");
  R(hx + 6, hy + 4, 1, 2, "O");
  if (p.glasses) R(hx + 5, hy + 4, 3, 1, "navyD");
  if (p.beard){ R(hx + 3, hy + 6, 5, 2, H1); P(hx + 8, hy + 6, H1); }
  if (p.tache) R(hx + 6, hy + 6, 3, 1, H1);
  if (p.hs === "cap"){
    R(hx - 1, hy + 2, 4, 3, H1); R(hx - 1, hy - 1, 9, 3, cap[0]); R(hx + 5, hy - 1, 3, 3, cap[1]); R(hx + 5, hy + 2, 5, 1, cap[1]); X(hx - 1, hy - 1); return;
  }
  if (p.hs === "flatcap"){
    R(hx - 1, hy + 2, 3, 4, H1); R(hx, hy - 1, 7, 1, cap[0]); R(hx - 1, hy, 9, 2, cap[0]); R(hx + 5, hy, 3, 2, cap[1]); R(hx + 6, hy + 2, 3, 1, cap[1]); return;
  }
  if (p.hs === "bald") return;
  if (p.hs === "scarf"){ R(hx - 1, hy - 1, 9, 9, cap[0]); R(hx + 4, hy - 1, 4, 3, cap[1]); P(hx + 7, hy + 2, cap[0]); X(hx - 1, hy - 1); return; }
  R(hx - 1, hy - 1, 9, 3, H1); R(hx - 1, hy + 2, 4, 4, H1); R(hx + 4, hy - 1, 4, 2, H2); P(hx + 7, hy + 2, H1); X(hx - 1, hy - 1);
  switch (p.hs){
    case "long": R(hx - 2, hy + 2, 3, 9, H1); R(hx - 2, hy + 6, 1, 5, H2); break;
    case "bob": R(hx - 2, hy + 2, 3, 5, H1); break;
    case "afro": R(hx - 3, hy - 2, 10, 7, H1); R(hx + 3, hy - 2, 4, 3, H2); R(hx, hy - 3, 6, 1, H1); break;
    case "messy": P(hx + 1, hy - 2, H1); P(hx + 4, hy - 2, H1); P(hx + 6, hy - 2, H2); break;
    case "ponytail": R(hx - 2, hy + 2, 1, 5, H2); P(hx - 1, hy + 2, "teal"); break;
    case "bun": R(hx - 3, hy - 1, 3, 3, H1); R(hx - 1, hy + 2, 3, 5, H1); break;
    case "curly": R(hx - 2, hy - 1, 10, 4, H1); R(hx - 2, hy + 3, 5, 3, H1); P(hx + 1, hy - 2, H1); P(hx + 5, hy - 2, H1); break;
  }
}
function propFront(p, ty, hy){
  switch (p.prop){
    case "notebook": R(12, ty + 5, 3, 4, "red"); R(14, ty + 5, 1, 4, "redD"); R(12, ty + 5, 1, 4, "paper"); break;
    case "lanyard": P(6, ty, "teal"); P(9, ty, "teal"); P(6, ty + 1, "teal"); P(9, ty + 1, "teal"); R(7, ty + 2, 2, 3, "paper"); R(7, ty + 3, 2, 1, "teal"); break;
    case "cable": R(3, ty, 2, 1, "gold"); R(2, ty + 1, 1, 4, "gold"); R(5, ty + 1, 1, 4, "goldD"); R(3, ty + 5, 2, 1, "goldD"); P(2, ty + 6, "paper"); break;
    case "books":
      R(3, ty + 2, 10, 2, "red"); R(3, ty + 3, 10, 1, "redD"); R(4, ty + 4, 8, 2, "navy"); R(4, ty + 5, 8, 1, "navyD");
      R(3, ty + 6, 9, 2, "teal"); R(3, ty + 7, 9, 1, "tealD"); P(12, ty + 2, "paper"); P(11, ty + 4, "paper"); P(11, ty + 6, "paper");
      P(2, ty + 5, "skin"); P(13, ty + 5, "skin"); break;
    case "clipboard": R(11, ty + 3, 4, 5, "woodM"); R(12, ty + 4, 2, 3, "paper"); R(12, ty + 3, 2, 1, "stoneL"); break;
    case "mop": R(14, hy + 2, 1, 18 - hy, "woodL"); R(13, 20, 2, 3, "stoneL"); P(12, 22, "stoneL"); P(14, 22, "stoneM"); P(13, ty + 4, "skin"); break;
    case "thermos": R(12, ty + 4, 2, 4, "red"); R(13, ty + 4, 1, 4, "redD"); R(12, ty + 3, 2, 1, "stoneL"); break;
  }
}
function propSide(p, ty, hy){
  switch (p.prop){
    case "notebook": R(9, ty + 5, 3, 3, "red"); R(11, ty + 5, 1, 3, "redD"); P(9, ty + 5, "paper"); break;
    case "lanyard": P(9, ty, "teal"); P(10, ty + 1, "teal"); R(10, ty + 2, 1, 2, "paper"); break;
    case "cable": R(6, ty, 3, 1, "gold"); R(5, ty + 1, 1, 3, "gold"); R(9, ty + 1, 1, 3, "goldD"); R(6, ty + 4, 3, 1, "goldD"); break;
    case "books": R(9, ty + 2, 4, 2, "red"); R(9, ty + 4, 3, 2, "navy"); R(9, ty + 6, 4, 1, "teal"); P(12, ty + 3, "paper"); P(8, ty + 5, "skin"); break;
    case "clipboard": R(10, ty + 3, 3, 5, "woodM"); R(11, ty + 4, 1, 3, "paper"); P(10, ty + 3, "stoneL"); break;
    case "mop": R(13, hy + 2, 1, 18 - hy, "woodL"); R(12, 20, 3, 3, "stoneL"); P(13, 22, "stoneM"); P(12, ty + 4, "skin"); break;
    case "thermos": R(10, ty + 4, 2, 4, "red"); R(10, ty + 3, 2, 1, "stoneL"); P(11, ty + 5, "redD"); break;
  }
}
/* Assemble one pose. f: "down" | "up" | "side" (faces right). step: -1 stand, 0 or 1 walk frame. bob: 0 or 1. */
function body(p, f, step, bob){
  const sh = p.short | 0, hy = 3 + sh + bob, ty = hy + 8, lt = 19 + sh;   // head top, torso top, leg top (legs do not bob)
  const [T1, T2] = p.top, [A1, A2] = p.arms || p.top, th = p.ts === "coat" ? Math.min(10, 22 - ty) : 8;
  if (f === "side"){
    legsSide(p, lt, step);
    if (p.ts === "sweater"){ R(3, ty + 1, 2, 6, "navy"); R(3, ty + 6, 2, 1, "navyD"); }   // backpack
    R(5, ty, 6, th, T1); R(9, ty, 2, th, T2); R(5, ty + th - 1, 6, 1, T2);
    if (p.ts === "hoodie") R(4, ty, 2, 3, T2);
    if (p.ts === "blazer" || p.ts === "vest" || p.ts === "cardigan") R(10, ty, 1, 2, "paper");
    if (p.ts === "vest") P(10, ty + 2, "red");
    if (p.ts === "coverall") P(8, ty + 3, "paper");
    const ax = step === 0 ? 8 : 7;                                            // arm swings forward on the stride
    R(7, ty + 1, 2, 3, A2); R(ax, ty + 4, 2, 2, A2); R(ax, ty + 6, 2, 1, "skin");
    headSide(p, 4 + sh, hy);                                                  // the older man leans forward a pixel
    propSide(p, ty, hy);
    return;
  }
  legsFront(p, lt, step);
  R(4, ty, 8, th, T1); R(10, ty, 2, th, T2); R(4, ty + th - 1, 8, 1, T2);
  const hl = ty + 7 - (step === 1 ? 1 : 0), hr = ty + 7 - (step === 0 ? 1 : 0);
  R(3, ty + 1, 1, hl - ty - 1, A1); P(3, hl, "skin"); R(12, ty + 1, 1, hr - ty - 1, A2); P(12, hr, "skinS");
  topDetail(p, f === "up", ty);
  if (f === "up"){ headBack(p, 4, hy); if (p.prop === "cable" || p.prop === "mop") propFront(p, ty, hy); }
  else { headFront(p, 4, hy); propFront(p, ty, hy); }
}
/* Cached 16 x 24 sprite. facing: "down" | "up" | "right" | "left" (left mirrors right). */
function personSprite(p, facing, step, bob){
  const key = "P|" + p.id + "|" + facing + "|" + step + "|" + bob;
  let cv = CACHE.get(key);
  if (cv) return cv;
  cv = mk(16, 24);
  const saved = [G, OX, OY];
  G = cv.getContext("2d"); OX = 0; OY = 0;
  const skin = [C.skin, C.skinS], tone = p.sk ? TONES[p.sk] : null;
  if (tone){ C.skin = C.night ? dim(tone[0], .86) : tone[0]; C.skinS = C.night ? dim(tone[1], .86) : tone[1]; }
  body(p, facing === "left" || facing === "right" ? "side" : facing, step, bob);
  [C.skin, C.skinS] = skin;
  outline(cv);
  [G, OX, OY] = saved;
  if (facing === "left"){
    const m = mk(16, 24), mc = m.getContext("2d");
    mc.translate(16, 0); mc.scale(-1, 1); mc.drawImage(cv, 0, 0); cv = m;
  }
  CACHE.set(key, cv);
  return cv;
}
/* Draw a person standing on tile (px, py): the sprite rises 8 px above the tile. */
function drawPerson(ctx, p, px, py, facing, step, bob){ ctx.drawImage(personSprite(p, facing, step, bob), px, py - 8); }

/* Name tag on the SCALED canvas so the text stays sharp and 14 px. bottom = tip of the pointer. */
function drawNameTag(ctx, text, cx, bottom, accent){
  ctx.font = 'bold 14px Verdana, "DejaVu Sans", sans-serif';
  const w = Math.ceil(ctx.measureText(text).width) + 22, h = 22, x = Math.round(cx - w / 2), y = Math.round(bottom - h - 4);
  cx = Math.round(cx);
  ctx.fillStyle = C.O;
  ctx.fillRect(x + 2, y, w - 4, h); ctx.fillRect(x, y + 2, w, h - 4);     // notched plate
  ctx.fillRect(cx - 4, y + h, 8, 2); ctx.fillRect(cx - 2, y + h + 2, 4, 2); // stepped pointer
  ctx.fillStyle = C.stoneD; ctx.fillRect(x + 2, y + 2, w - 4, 2);          // lit top bevel
  ctx.fillStyle = C[accent] || C.gold; ctx.fillRect(x + 4, y + 7, 6, 8);   // clothing colour chip
  ctx.fillStyle = C.paper; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(text, x + 14, y + h / 2 + 1);
}

/* ---------- stamps: furniture and fixtures of one or more tiles, drawn once into a w*16 x h*16 layer, outlined, cached ----------
   S(id, w, h, draw [, {anim, outline:false}]): draw() uses the primitives above in stamp-local pixels (0..w*16, 0..h*16) and palette keys.
   The art files in styles/stamps/pixel16/ are put in at the marker below by lw.py. */
const STAMP = {};
function S(id, w, h, draw, o){ STAMP[id] = Object.assign({ w:w, h:h, draw:draw }, o || {}); }
function stampImg(id, frame){
  const def = STAMP[id];
  if (!def) return null;
  const f = def.anim ? ((frame | 0) & 1) : 0, key = "stamp|" + id + "|" + f;
  let cv = CACHE.get(key);
  if (cv) return cv;
  cv = mk(def.w * T, def.h * T);
  const saved = [G, OX, OY];
  G = cv.getContext("2d"); OX = 0; OY = 0;
  try { def.draw({ frame:f, w:def.w * T, h:def.h * T }); if (def.outline !== false) outline(cv); }
  catch (e){ cv = null; }
  [G, OX, OY] = saved;
  CACHE.set(key, cv);
  return cv;
}
/*STAMP_ART_PIXEL16*/

return { T: T, PALETTE: PALETTE, usePalette: usePalette, useTheme: useTheme, drawTile: drawTile, stampImg: stampImg, STAMP: STAMP, personSprite: personSprite, personFrom: personFrom, drawNameTag: drawNameTag, PEOPLE: PEOPLE, OBJ: OBJ, GROUND: GROUND, ANIM: ANIM, mk: mk, getPalette: function () { return C; } };
})();
