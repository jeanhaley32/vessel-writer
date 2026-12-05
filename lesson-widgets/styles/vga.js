/* vga: the painted 90s-adventure kit (tiles, people), ported from the asset sheet static/design2/assets/b-adventure-vga.html.
   Art is drawn at 32 px per tile and 24 x 40 px per person and scaled by whole numbers with smoothing off.
   lw.py puts this file into the explorer widget at the STYLE_VGA marker. */
var VGA = (function () {
"use strict";
const T = 32;

/* 40 colours in ten ramps, darkest first. Shadow steps lean cool and
   light steps lean warm. "night" is the same campus after dark. */
const RAMPS = ['ink','stone','slate','grass','wood','brick','gold','skin','teal','blue'];
const PAL = {
  day: { name:'day', night:false,
    ink:  ['#1d2230','#2f3546','#464d63'],
    stone:['#5f6370','#868680','#aca69a','#cdc4b2','#ece4d2'],
    slate:['#2c4a63','#3f6a86','#5f90a8','#93bccb','#cfe6ea'],
    grass:['#24433a','#3f6633','#58843f','#7aa44e','#a6c46a'],
    wood: ['#3a2620','#5e3f28','#7f5834','#a57844','#c99c62'],
    brick:['#5a2224','#8a3430','#b5513f','#d9785a'],
    gold: ['#8a5a1c','#c48a2a','#e8bd4f','#f8e49a'],
    skin: ['#5e3a2a','#8d5a3e','#c08560','#e6b48c'],
    teal: ['#1f4f4f','#2f7570','#4fa194'],
    blue: ['#2e4478','#5674b4'] },
  night: { name:'night', night:true,
    ink:  ['#0c101c','#171d2e','#262e44'],
    stone:['#2a2f3e','#3d4354','#555b6c','#707688','#9499a8'],
    slate:['#0e2033','#17344d','#245070','#3a7294','#79a9c2'],
    grass:['#0f2220','#173328','#22472f','#335d3a','#4c7746'],
    wood: ['#1a1316','#2a1e1f','#3f2d29','#584032','#775a42'],
    brick:['#2b1220','#4a1f2a','#6c3236','#924c45'],
    gold: ['#8a561e','#c9892e','#f0c052','#fff0b4'],
    skin: ['#3b2528','#5b3a36','#87594a','#ad7d66'],
    teal: ['#0f2e30','#1a4a49','#2d6d66'],
    blue: ['#1b2850','#354f86'] }
};
let P = PAL.day;
function setPalette(name){ P = PAL[name] || PAL.day; }

/* World map character -> tile kind. */
const KIND_OF = {'#':'wall','.':'floor',',':'grass','p':'path','~':'water','D':'door','S':'stairs','c':'column',
  'b':'bike','B':'bench','T':'tree','n':'notice','w':'board','t':'terminal','o':'table',']':'shelf'};
const WALLISH = '#wnD';
function isWall(ch){ return !!ch && ch !== ' ' && WALLISH.indexOf(ch) >= 0; }

/* ---------- pixel primitives ---------- */
const BAYER = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
/** Ordered-dither threshold in (0,1) for a pixel. */
function bay(x,y){ return (BAYER[((y & 3) << 2) | (x & 3)] + 0.5) / 16; }
/** Stable hash noise in [0,1). */
function h2(x,y,s){
  let n = Math.imul(x|0,374761393) ^ Math.imul(y|0,668265263) ^ Math.imul(s|0,1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177); n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}
function px(c,x,y,col){ c.fillStyle = col; c.fillRect(x,y,1,1); }
function rect(c,x,y,w,h,col){ c.fillStyle = col; c.fillRect(x,y,w,h); }
/** Pick a ramp colour for a fractional step v, dithering between the two nearest steps. */
function pick(r,v,x,y){
  v = Math.max(0, Math.min(r.length - 1, v));
  let i = Math.floor(v); if (v - i > bay(x,y)) i++;
  return r[Math.min(i, r.length - 1)];
}
/** Resolve "ramp+index" names into a colour list, e.g. rp('ink1 blue0 blue1'). */
function rp(spec){ return spec.split(' ').map(t => { const m = t.match(/^([a-z]+)(\d)$/); return P[m[1]][+m[2]]; }); }
/** Dithered ramp across a rectangle, from step a to step b (vertical, or 'h'). */
function grad(c,x0,y0,w,h,r,a,b,dir){
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = dir === 'h' ? (w > 1 ? x/(w-1) : 0) : (h > 1 ? y/(h-1) : 0);
    px(c,x0+x,y0+y,pick(r,a+(b-a)*t,x0+x,y0+y));
  }
}
/* Light comes from the upper left and slightly toward the viewer. */
const LX = -0.5, LY = -0.6, LZ = 0.62;
/** Model a form by value: 'e' ellipsoid, 'c' upright cylinder, 'r' soft box.
    Steps lo..hi of ramp r are spread over the lit value; mask(u,v) trims the shape. */
function lit(c,x0,y0,w,h,r,lo,hi,shape,mask){
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x+0.5)/w*2-1, v = (y+0.5)/h*2-1;
    if (mask && !mask(u,v)) continue;
    let nx = 0, ny = 0, nz = 1;
    if (shape === 'e') { const d = u*u+v*v; if (d > 1) continue; nx = u; ny = v; nz = Math.sqrt(1-d); }
    else if (shape === 'c') { nx = u; ny = v*0.3; nz = Math.sqrt(Math.max(0.05, 1-u*u)); }
    else { const k = 0.7; nx = Math.abs(u) > k ? (u-Math.sign(u)*k)/(1-k) : 0; ny = Math.abs(v) > k ? (v-Math.sign(v)*k)/(1-k) : 0; }
    const d = Math.max(0, (nx*LX+ny*LY+nz*LZ) / Math.hypot(nx,ny,nz));
    px(c,x0+x,y0+y,pick(r,lo+(hi-lo)*Math.min(1,d*1.25),x0+x,y0+y));
  }
}
/** Dithered cast shadow (an ellipse of one dark, cool colour). */
function shadow(c,cx,cy,rx,ry,dens,col){
  for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
    const d = (x*x)/(rx*rx)+(y*y)/(ry*ry); if (d > 1) continue;
    if (bay(cx+x,cy+y) < dens*(1-0.6*d)) px(c,cx+x,cy+y,col);
  }
}
/** Soft light suggested by sparse ordered dither that thins toward the rim. */
function glow(c,cx,cy,rx,ry,dens,col){
  for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
    const d = Math.sqrt((x*x)/(rx*rx)+(y*y)/(ry*ry)); if (d > 1) continue;
    if (bay(cx+x,cy+y) < dens*(1-d)*(1-d)) px(c,cx+x,cy+y,col);
  }
}
/** Atmospheric haze: sparse dither that fades downward. */
function haze(c,x0,y0,w,h,col,dens){
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bay(x0+x,y0+y) < dens*(1-y/h)) px(c,x0+x,y0+y,col);
}
function line(c,x0,y0,x1,y1,col){
  let dx = Math.abs(x1-x0), dy = -Math.abs(y1-y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, e = dx+dy;
  for (;;) { px(c,x0,y0,col); if (x0 === x1 && y0 === y1) break; const e2 = 2*e; if (e2 >= dy) { e += dy; x0 += sx; } if (e2 <= dx) { e += dx; y0 += sy; } }
}
/** Shaded elliptical ring (wheels, cable coils). */
function ring(c,cx,cy,rx,ry,th,r,lo,hi){
  const inner = 1 - th/Math.min(rx,ry);
  for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
    const d = Math.sqrt((x*x)/(rx*rx)+(y*y)/(ry*ry)); if (d > 1 || d < inner) continue;
    const lv = Math.max(0, Math.min(1, 0.5 - 0.35*(x/rx) - 0.45*(y/ry)));
    px(c,cx+x,cy+y,pick(r,lo+(hi-lo)*lv,cx+x,cy+y));
  }
}

/* ---------- grounds ---------- */
function gGrass(c,look,seed){
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const n = h2(x>>1,y>>1,seed)*0.6 + h2(x,y,seed+7)*0.4;
    px(c,x,y,pick(P.grass,1.6+n*1.2+(look ? 0.2*Math.sin((x+y)*Math.PI/16) : 0),x,y));
  }
  for (let i = 0; i < 9; i++) { // tufts: cool dark root, lit blade tips
    const x = 2+Math.floor(h2(i,seed,3)*28), y = 3+Math.floor(h2(seed,i,5)*27);
    px(c,x,y,P.grass[0]); px(c,x-1,y-1,P.grass[3]); px(c,x+1,y-1,P.grass[3]); px(c,x,y-2,P.grass[4]);
  }
  if (look) for (let i = 0; i < 5; i++) { // clover and daisies
    const x = 2+Math.floor(h2(i,seed,11)*28), y = 2+Math.floor(h2(seed,i,13)*28);
    px(c,x,y,i % 2 ? P.gold[3] : P.stone[4]); px(c,x,y+1,P.grass[1]);
  }
}
function gFloor(c,dark){
  const base = dark ? 2.55 : 3.0;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const edge = (y === 0 || x === 0) ? 0.9 : (y === 31 || x === 31) ? -1.0 : 0;
    px(c,x,y,pick(P.stone,base+(h2(x,y,21)-0.5)*0.5+(x+y < 20 ? 0.15 : 0)+edge,x,y));
  }
  for (let i = 0; i < 14; i++) { // terrazzo chips
    const x = 1+Math.floor(h2(i,dark,31)*30), y = 1+Math.floor(h2(dark,i,37)*30);
    px(c,x,y,i % 5 === 0 ? P.gold[1] : i % 2 ? P.stone[4] : P.stone[1]);
  }
}
/** Contact shadow where a floor or lawn meets a wall to the north or west. */
function ao(c,nb,col){
  if (!nb) return;
  if (isWall(nb.n)) for (let y = 0; y < 6; y++) for (let x = 0; x < T; x++) if (bay(x,y) < (1-y/6)*0.75) px(c,x,y,col);
  if (isWall(nb.w)) for (let y = 0; y < T; y++) for (let x = 0; x < 3; x++) if (bay(x,y) < (1-x/3)*0.5) px(c,x,y,col);
}

/* ---------- walls ---------- */
function wallFace(c,nb){
  grad(c,0,0,T,5,P.stone,3.8,2.9);                                 // cap lip, lit from above
  for (let x = 0; x < T; x++) px(c,x,5,pick(P.stone,1.2,x,5));      // shadow under the lip
  for (let row = 0; row < 3; row++) {                               // ashlar courses
    const y0 = 6+row*8, off = (row & 1)*8;
    for (let y = 0; y < 8; y++) for (let x = 0; x < T; x++) {
      const bx = (x+off) & 15, blk = ((x+off) >> 4) + row*5;
      const val = (y === 7 || bx === 15) ? 1.1
        : 2.95 - y*0.1 - bx*0.025 + (y === 0 ? 0.45 : 0) + (bx === 0 ? 0.3 : 0) + (h2(blk,row,9)-0.5)*0.5 + (h2(x,y0+y,8)-0.5)*0.3;
      px(c,x,y0+y,pick(P.stone,val,x,y0+y));
    }
  }
  grad(c,0,30,T,2,[P.ink[1],P.stone[0],P.stone[1]],1.6,0.3);       // plinth meets the ground
  if (nb && !isWall(nb.w)) for (let y = 0; y < T; y++) px(c,0,y,P.stone[4]);
  if (nb && !isWall(nb.e)) for (let y = 0; y < T; y++) { px(c,31,y,P.ink[1]); px(c,30,y,P.stone[0]); }
}
function wallTop(c,nb){
  const R = [P.ink[2],P.stone[0],P.stone[1],P.stone[2]];
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const sx = x + ((y >> 3) & 1)*8, bx = sx & 15, by = y & 7, joint = bx === 15 || by === 7;
    px(c,x,y,pick(R, joint ? 0.9 : 2.2+(by === 0 ? 0.4 : 0)+(h2(sx >> 4,y >> 3,4)-0.5)*0.6+(h2(x,y,3)-0.5)*0.3, x,y));
  }
  if (!(nb && isWall(nb.n))) for (let x = 0; x < T; x++) px(c,x,0,P.stone[3]);
  if (!(nb && isWall(nb.w))) for (let y = 0; y < T; y++) px(c,0,y,P.stone[3]);
  if (!(nb && isWall(nb.e))) for (let y = 0; y < T; y++) { px(c,31,y,P.ink[1]); px(c,30,y,P.ink[2]); }
}
function tWindow(c){
  wallFace(c);
  lit(c,7,7,18,20,P.stone,1,3.6,'r');                               // stone surround
  const G = P.night ? P.gold : P.slate;                             // lit from inside at night
  for (let y = 0; y < 16; y++) for (let x = 0; x < 14; x++) {
    const X = 9+x, Y = 9+y, streak = (x-y >= -2 && x-y <= 0) ? 1.2 : 0;
    px(c,X,Y,pick(G, P.night ? 2.6-y*0.08 : 3.2-y*0.15+streak, X,Y));
  }
  rect(c,15,9,2,16,P.wood[1]); rect(c,9,16,14,1,P.wood[1]); px(c,15,9,P.wood[3]);
  grad(c,6,25,20,3,P.stone,4,2);                                    // sill
}
function tDoor(c,open){
  wallFace(c);
  for (let y = 3; y < 32; y++) for (let x = 5; x < 27; x++) {     // arched stone surround
    if (y < 8 && ((x-16)*(x-16)/121 + (y-8)*(y-8)/25) > 1) continue;
    const joint = y < 9 && (x === 10 || x === 16 || x === 22);
    px(c,x,y,pick(P.stone, joint ? 1.5 : 3.4-(x > 20 ? 0.9 : 0)-(y > 28 ? 0.5 : 0), x,y));
  }
  for (let y = 6; y < 31; y++) for (let x = 8; x < 24; x++) {
    if (y < 10 && ((x-15.5)*(x-15.5)/64 + (y-10)*(y-10)/16) > 1) continue;
    if (open) {
      if (P.night) px(c,x,y,pick(P.gold, Math.max(0,1.6-(31-y)*0.04+(y > 24 ? 0.8 : 0)), x,y)); // warm hall light
      else px(c,x,y,pick(P.ink, Math.min(2,0.4+(y-6)*0.03), x,y));                           // dim hall
    } else {
      const panel = ((x >= 10 && x <= 14) || (x >= 17 && x <= 21)) && ((y >= 12 && y <= 19) || (y >= 22 && y <= 28));
      const edge = panel && (x === 10 || x === 17 || y === 12 || y === 22);
      px(c,x,y,pick(P.wood, 2.6-(x-8)*0.06-(panel ? 0.6 : 0)+(edge ? 1.1 : 0), x,y));
    }
  }
  if (open) {
    grad(c,8,10,3,21,P.wood,3.5,2);                                  // leaf swung inward, seen edge on
    grad(c,11,28,12,3,P.night ? P.gold : P.stone, P.night ? 2.6 : 2, P.night ? 1.4 : 0.8);
  } else {
    rect(c,15,10,2,21,P.wood[1]);
    for (const hx of [13,18]) { px(c,hx,20,P.gold[3]); px(c,hx,21,P.gold[1]); }
  }
  grad(c,6,30,20,2,P.stone,4,2);                                    // threshold
}
function tStairs(c,nb){
  for (let s = 0; s < 4; s++) {                                     // s = 0 is the top step, by the door
    const y0 = s*8;
    grad(c,0,y0,T,3,P.stone,3.9-s*0.2,3.3-s*0.2);                   // tread, lit
    grad(c,0,y0+3,T,5,P.stone,2.2-s*0.15,1.1-s*0.1);                // riser, cool shadow
    for (let x = 0; x < T; x++) if (h2(x,s,41) < 0.12) px(c,x,y0+1,P.stone[2]);
  }
  if (!nb || nb.w !== 'S') grad(c,0,0,2,T,P.stone,3.6,3,'h');
  if (!nb || nb.e !== 'S') grad(c,30,0,2,T,P.stone,1.4,0.6,'h');
}

/* ---------- floors and outdoor ground ---------- */
function tCarpet(c){
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const d = Math.abs(((x+8) & 15)-8) + Math.abs(((y+8) & 15)-8);
    if (d <= 1) { px(c,x,y,P.gold[d === 0 ? 2 : 1]); continue; }
    px(c,x,y,pick(P.brick, 1.2+(h2(x,y,121)-0.5)*0.5+(d === 5 ? 1.1 : 0)-(d === 4 ? 0.6 : 0), x,y));
  }
}
function tWood(c){
  for (let p = 0; p < 4; p++) {
    const y0 = p*8, joint = (p*11+5) & 31;
    for (let y = 0; y < 8; y++) for (let x = 0; x < T; x++) {
      const seam = y === 7 || x === joint;
      const grain = Math.sin(x*Math.PI*3/16 + h2(p,0,131)*6 + y*1.7)*0.25;
      px(c,x,y0+y,pick(P.wood, seam ? 1.0 : 2.6+grain+(y === 0 ? 0.7 : 0)+(h2(p,x > joint ? 1 : 0,132)-0.5)*0.6, x,y0+y));
    }
  }
}
function fringe(c,x0,dir){
  for (let y = 0; y < T; y++) { const len = 1+Math.floor(h2(y >> 1,x0,55)*3);
    for (let k = 0; k < len; k++) px(c,x0+dir*k,y,pick(P.grass,2.6-k*0.5,x0+dir*k,y)); }
}
function tPath(c,nb){
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++)
    px(c,x,y,pick(P.stone,2.1+(h2(x>>1,y>>1,51)-0.5)*0.8+(h2(x,y,52)-0.5)*0.4,x,y));
  for (let i = 0; i < 22; i++) { // pebbles: lit top-left, cool shadow bottom-right
    const x = Math.floor(h2(i,1,53)*30), y = Math.floor(h2(1,i,54)*30);
    px(c,x,y,P.stone[4]); px(c,x+1,y,P.stone[3]); px(c,x+1,y+1,P.stone[0]);
  }
  const lawn = ch => ch === ',' || ch === 'T';
  if (nb) { if (lawn(nb.w)) fringe(c,0,1); if (lawn(nb.e)) fringe(c,31,-1); }
}
function tFlowers(c,s){
  gGrass(c,0,100+s); shadow(c,17,27,13,2,0.6,P.grass[0]);
  lit(c,2,7,28,20,[P.wood[0],P.wood[1],P.wood[2]],0,2,'e');         // soil mound
  for (let i = 0; i < 16; i++) {
    const fx = 5+Math.floor(h2(i,s,61)*21), fy = 9+Math.floor(h2(s,i,62)*12);
    px(c,fx,fy+2,P.grass[1]); px(c,fx-1,fy+1,P.grass[2]); px(c,fx+2,fy+2,P.grass[3]);
    const r = i % 3 === 0 ? P.gold : P.brick, t = r.length-1;
    px(c,fx,fy,r[t]); px(c,fx+1,fy,r[t-1]); px(c,fx,fy+1,r[t-1]); px(c,fx+1,fy+1,r[t-2]);
  }
}
/** Water: seamless 32 px period, frame f in 0..3 shifts the shimmer. */
function tWater(c,f,nb){
  const ph = f*Math.PI/2, k = Math.PI/16;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++)
    px(c,x,y,pick(P.slate,1.55+Math.sin(x*k*2+y*k*5+ph)*0.45+Math.sin(-x*k*3+y*k*2-ph)*0.25,x,y));
  const hi = P.night ? P.gold[2] : P.slate[4];                      // at night the glints are lamp light
  for (let i = 0; i < 7; i++) {
    const y = 3+i*4, x = Math.floor(h2(i,2,71)*28), len = 3+Math.floor(h2(i,9,72)*4), on = ((i+f) & 1) === 0;
    for (let j = 0; j < len; j++) px(c,(x+j+(f >> 1)) % T,y,(j === 0 || j === len-1) ? P.slate[3] : (on ? hi : P.slate[3]));
  }
  const land = ch => !!ch && ch !== '~' && ch !== ' ';
  if (nb && land(nb.n)) { grad(c,0,0,T,3,P.stone,3.2,1.6); for (let x = 0; x < T; x++) { px(c,x,3,P.slate[0]); if (bay(x,4) < 0.5) px(c,x,4,P.slate[0]); } }
  if (nb && land(nb.w)) grad(c,0,0,2,T,P.stone,2.8,1.2,'h');
  if (nb && land(nb.e)) grad(c,30,0,2,T,P.stone,1.2,2.8,'h');
}

/* ---------- outdoor props (each paints its own lawn) ---------- */
function tTree(c,s){
  gGrass(c,0,100+s); shadow(c,19,27,12,4,0.7,P.grass[0]);
  lit(c,13,20,6,10,P.wood,0.5,3,'c');                               // trunk
  lit(c,1,1,30,24,P.grass,0,2.2,'e');                               // canopy mass in cool shadow
  [[4,3,14,12],[12,1,14,11],[16,6,13,12],[5,10,13,11],[10,7,12,10]].forEach((b,i) =>
    lit(c,b[0],b[1],b[2],b[3],P.grass,0.6,4,'e',(u,v) => h2(Math.round(u*9),Math.round(v*9),s+i) > 0.12));
  for (let i = 0; i < 10; i++) px(c,4+Math.floor(h2(i,s,81)*20),2+Math.floor(h2(s,i,82)*14),P.grass[4]);
}
function tHedge(c,s){
  gGrass(c,0,100+s); shadow(c,16,29,15,3,0.7,P.grass[0]);
  for (let y = 4; y < 29; y++) for (let x = 1; x < 31; x++) {
    if ((x < 3 || x > 28) && (y < 6 || y > 26)) continue;           // soft corners
    const top = y < 14, n = (h2(x>>1,y>>1,s+(top ? 3 : 4))-0.5)*1.2;
    px(c,x,y,pick(P.grass, top ? 3.2-(y-4)*0.06+n : 2.0-(y-14)*0.09+n-(x > 27 ? 0.5 : 0), x,y));
  }
}
function tColumn(c,s){
  gGrass(c,0,100+s); shadow(c,20,28,11,3,0.75,P.grass[0]);
  lit(c,4,26,24,5,P.stone,1,4,'r');                                 // plinth
  lit(c,7,23,18,4,P.stone,1,4,'e');                                 // base moulding
  lit(c,9,6,14,18,P.stone,0.6,4,'c');                               // shaft
  for (let y = 7; y < 23; y++) for (const fx of [11,14,17,20]) px(c,fx,y,pick(P.stone,fx < 16 ? 2.4 : 1.2,fx,y)); // flutes
  lit(c,6,2,20,5,P.stone,1.2,4,'r');                                // capital
  grad(c,8,7,16,1,P.stone,1.2,1.2);
}
function tBench(c,s){
  gGrass(c,1,100+s); shadow(c,17,27,14,3,0.75,P.grass[0]);
  for (const bx of [4,26]) rect(c,bx,6,2,10,P.ink[1]);               // back supports
  grad(c,2,7,28,3,P.wood,3.6,2.4); grad(c,2,11,28,2,P.wood,3.0,1.8); // backrest slats
  grad(c,2,15,28,5,P.wood,4,2.9);                                    // seat, lit from above
  for (let x = 2; x < 30; x++) { px(c,x,17,pick(P.wood,2.2,x,17)); if (h2(x,s,5) < 0.2) px(c,x,15,P.wood[2]); }
  grad(c,2,20,28,2,P.wood,1.8,0.8);                                  // seat front edge
  for (const bx of [4,26]) { rect(c,bx,22,2,6,P.ink[1]); px(c,bx,22,P.ink[2]); }
}
function tLamp(c,s){
  gGrass(c,0,100+s);
  glow(c,16,27,13,4,P.night ? 0.8 : 0.35,P.gold[3]);                // light pool on the ground
  lit(c,12,25,8,4,P.ink,0,2,'r');                                   // cast-iron foot
  rect(c,15,8,2,18,P.ink[1]); for (let y = 8; y < 26; y++) px(c,15,y,P.ink[2]);
  glow(c,16,6,15,10,P.night ? 0.6 : 0.25,P.gold[3]);                // halo
  rect(c,11,1,10,2,P.ink[1]); px(c,11,1,P.ink[2]);
  lit(c,12,3,8,7,P.gold,1.4,3,'r'); rect(c,15,3,2,7,P.ink[1]); px(c,13,4,P.gold[3]);
}
function signBoard(c,x0,y0,w,h,dir){
  const half = (h-1)/2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const tip = dir > 0 ? w-1-x : x;
    if (tip < half && Math.abs(y-half) > tip) continue;
    px(c,x0+x,y0+y,pick(P.wood,3.6-y*(1.6/h)-(tip < half ? 0.3 : 0),x0+x,y0+y));
  }
  for (let x = 3; x < w-4; x += 2) if (h2(x,y0,7) > 0.3) px(c,x0+x,y0+(h >> 1),P.wood[1]); // carved letters
}
function tSign(c,s){
  gGrass(c,0,100+s); shadow(c,19,29,7,2,0.7,P.grass[0]);
  lit(c,14,6,4,23,P.wood,0.4,3,'c');
  signBoard(c,5,6,21,7,1); signBoard(c,7,15,19,6,-1);
}
function tBike(c,s){
  gGrass(c,1,100+s); shadow(c,16,27,14,2,0.8,P.grass[0]);
  const W = rp('ink0 ink1 ink2 stone1');
  for (const wx of [8,24]) { ring(c,wx,21,6,6,1.5,W,0,3); line(c,wx,16,wx,26,P.stone[1]); line(c,wx-5,21,wx+5,21,P.stone[1]); px(c,wx,21,P.stone[3]); }
  const F = P.brick[2];
  line(c,15,21,13,13,F); line(c,13,13,22,13,P.brick[3]); line(c,15,21,22,13,F);
  line(c,8,21,15,21,P.brick[1]); line(c,8,21,13,13,P.brick[1]); line(c,22,13,24,21,F);
  ring(c,15,21,2,2,1,[P.stone[1],P.stone[3]],0,1);                  // chainring
  rect(c,11,11,5,2,P.ink[1]); px(c,11,11,P.ink[2]); px(c,13,12,P.ink[1]); // saddle
  line(c,22,13,21,10,P.stone[2]); rect(c,19,9,5,1,P.stone[3]); px(c,23,9,P.ink[1]); // bars
}

/* ---------- indoor props (each paints its own floor) ---------- */
function tCounter(c,bare){
  if (!bare) { gFloor(c,0); shadow(c,18,30,15,2,0.8,P.stone[1]); }
  grad(c,1,6,30,6,P.wood,4,3.2);                                    // top surface
  for (let x = 1; x < 31; x++) px(c,x,12,P.wood[4]);                // lit nosing
  for (let y = 13; y < 29; y++) for (let x = 1; x < 31; x++) {
    const m = (x-1) % 10, panel = m >= 2 && m <= 7 && y >= 15 && y <= 26, edge = panel && (m === 2 || y === 15);
    px(c,x,y,pick(P.wood, 2.1-(y-13)*0.04-(panel ? 0.5 : 0)+(edge ? 0.9 : 0)-(x > 27 ? 0.4 : 0), x,y));
  }
  rect(c,6,7,7,4,P.stone[4]); rect(c,6,10,7,1,P.stone[2]); for (let x = 7; x < 12; x += 2) px(c,x,8,P.stone[1]); // form
  lit(c,21,6,5,4,P.gold,0.5,3,'e'); px(c,23,5,P.gold[2]);           // desk bell
}
function tShelf(c){
  lit(c,1,0,30,31,P.wood,0.5,2.5,'r');                              // carcass
  const books = ['brick0 brick1 brick2 brick3','teal0 teal1 teal2','ink2 blue0 blue1','gold0 gold1 gold2','wood1 wood2 wood3','stone1 stone2 stone3'];
  for (let sh = 0; sh < 3; sh++) {
    const y0 = 2+sh*9; rect(c,3,y0,26,7,P.ink[0]);
    let x = 3, i = 0;
    while (x < 28) {
      const w = 2+Math.floor(h2(i,sh,91)*2), hgt = 5+Math.floor(h2(sh,i,92)*2), r = rp(books[Math.floor(h2(i,sh,93)*6)]);
      if (x+w > 29) break;
      lit(c,x,y0+7-hgt,w,hgt,r,0,r.length-1,'c');
      x += w + (h2(i,sh,94) < 0.15 ? 1 : 0); i++;
    }
    grad(c,2,y0+7,28,2,P.wood,3.5,2.5);                              // shelf plank
  }
}
function tTable(c){
  gFloor(c,1); shadow(c,18,26,13,4,0.8,P.stone[1]);
  for (const lx of [7,23]) grad(c,lx,15,2,12,P.wood,1.6,0.4);
  lit(c,3,9,26,13,P.wood,0.2,1.6,'e');                              // edge thickness
  lit(c,3,6,26,13,P.wood,1,4,'e');                                  // top
  rect(c,8,9,8,5,P.blue[0]); rect(c,8,9,8,1,P.blue[1]); rect(c,9,10,7,3,P.stone[4]); rect(c,9,12,7,1,P.stone[2]); // notebook
  lit(c,19,9,4,4,P.stone,1.5,4,'c'); px(c,23,10,P.stone[2]);        // mug
}
function tBoard(c){
  wallFace(c);
  lit(c,2,4,28,21,P.stone,1.2,4,'r');                               // aluminium frame
  for (let y = 6; y < 23; y++) for (let x = 4; x < 28; x++)
    px(c,x,y,pick(P.stone,4-(y > 18 ? 0.35 : 0)-(h2(x>>2,y>>1,101) < 0.15 ? 0.45 : 0),x,y)); // ghost smears
  const B = P.blue[0];
  [[6,8,9],[16,8,6],[6,11,5],[12,11,7],[6,14,11]].forEach(([x,y,w],i) => {
    for (let k = 0; k < w; k++) { if (k % 4 === 3) continue; px(c,x+k,y,B); if (h2(x+k,y,i) < 0.3) px(c,x+k,y-1,B); }
  });
  line(c,6,16,17,16,P.brick[2]);                                    // red underline
  line(c,20,13,26,13,P.teal[1]); line(c,20,19,26,19,P.teal[1]); line(c,20,13,20,19,P.teal[1]); line(c,26,13,26,19,P.teal[1]);
  line(c,17,15,19,15,P.teal[1]);
  grad(c,5,24,22,2,P.stone,3.2,1.4); rect(c,8,23,4,1,P.brick[2]); rect(c,14,23,4,1,P.blue[1]); // tray and markers
}
function tBucket(c){
  gFloor(c,0); shadow(c,17,29,11,2,0.8,P.stone[1]);
  line(c,11,24,23,1,P.wood[2]); line(c,12,24,24,1,P.wood[4]);        // mop handle leaning out
  lit(c,6,15,18,13,P.gold,0.2,3,'c');                               // yellow bucket
  lit(c,6,13,18,5,P.slate,0.4,2.6,'e');                             // grey water
  ring(c,15,15,9,2,1,P.gold,1,3);                                   // rim
  for (let k = 0; k < 5; k++) line(c,10+k,13,9+k,18+(k & 1),P.stone[3]); // mop strands
  lit(c,19,10,7,8,P.stone,1,3.6,'r');                               // wringer
  px(c,8,28,P.ink[1]); px(c,22,28,P.ink[1]);
}
function tTerminal(c,f){
  gFloor(c,1); shadow(c,17,30,14,2,0.8,P.stone[1]);
  for (const lx of [4,26]) grad(c,lx,24,2,6,P.wood,1.5,0.5);
  grad(c,2,19,28,3,P.wood,4,3); grad(c,2,22,28,2,P.wood,2,1.2);      // small desk
  glow(c,16,9,13,8,P.night ? 0.35 : 0.12,P.teal[2]);                // screen light
  rect(c,14,16,4,3,P.stone[1]);
  lit(c,6,2,20,15,P.stone,1,4,'r');                                 // beige casing
  for (let y = 4; y < 14; y++) for (let x = 8; x < 24; x++)
    px(c,x,y,pick([P.ink[0],P.teal[0],P.teal[1]],0.5+(13-y)*0.05+(x < 10 || y < 5 ? 0.5 : 0),x,y));
  [[5,10],[7,7],[9,12]].forEach(([yy,len]) => { for (let x = 9; x < 9+len; x++) if (h2(x,yy,141) > 0.25) px(c,x,yy,P.teal[2]); });
  px(c,9,11,P.grass[4]); if (!(f & 1)) rect(c,11,11,2,1,P.grass[4]); // prompt and blinking cursor
  lit(c,8,19,16,3,P.stone,1.4,3.6,'r'); for (let x = 9; x < 23; x += 2) px(c,x,20,P.stone[1]);
}
function tNotice(c){
  wallFace(c);
  lit(c,3,4,26,22,P.wood,0.4,2.8,'r');                              // frame
  const K = [P.wood[2],P.wood[3],P.gold[1]];
  for (let y = 6; y < 24; y++) for (let x = 5; x < 27; x++) px(c,x,y,pick(K,1+(h2(x,y,111)-0.5)*1.6-(y > 20 ? 0.4 : 0),x,y)); // cork
  [[7,8,7,8,'stone4'],[15,7,6,6,'gold3'],[22,9,4,9,'stone4'],[10,17,8,5,'slate4']].forEach(([x,y,w,h,col],i) => {
    rect(c,x+1,y+1,w,h,P.wood[1]); rect(c,x,y,w,h,rp(col)[0]);
    for (let ly = y+2; ly < y+h-1; ly += 2) for (let lx = x+1; lx < x+w-1; lx++) if (h2(lx,ly,i) > 0.3) px(c,lx,ly,P.stone[1]);
    px(c,x+(w >> 1),y,[P.brick[2],P.blue[1],P.teal[2],P.gold[2]][i]);
  });
}

/**
 * Draw one tile. Art is authored at 32 px; Tsize is accepted for the widget's
 * signature but must be 32 (scale the cached canvas instead).
 * variant: 0/1 floor checker and grass look (0..3 for grass seeds), 'top'/'face' to force a wall,
 *          1 = open door, 1 = counter without floor, otherwise a seed for props.
 * time:    animation frame (water 0..3, terminal 0..1).
 * nb:      {n,s,e,w} neighbouring map characters, or null.
 */
function drawTile(ctx,kind,px0,py0,Tsize,variant,time,nb){
  const c = ctx, v = variant || 0, s = typeof v === 'number' ? v : 0, f = time || 0;
  c.save(); c.translate(px0,py0);
  switch (kind) {
    case 'floor':   gFloor(c,v & 1); ao(c,nb,P.stone[1]); break;
    case 'carpet':  tCarpet(c); break;
    case 'wood':    tWood(c); ao(c,nb,P.wood[0]); break;
    case 'wall':    if (v === 'top' || (v !== 'face' && nb && isWall(nb.s))) wallTop(c,nb); else wallFace(c,nb); break;
    case 'window':  tWindow(c); break;
    case 'door':    tDoor(c,v === 1); break;
    case 'stairs':  tStairs(c,nb); break;
    case 'grass':   gGrass(c,v & 1,100+s); ao(c,nb,P.grass[0]); break;
    case 'path':    tPath(c,nb); ao(c,nb,P.stone[0]); break;
    case 'flowers': tFlowers(c,s); break;
    case 'water':   tWater(c,f,nb); break;
    case 'tree':    tTree(c,s); break;
    case 'hedge':   tHedge(c,s); break;
    case 'column':  tColumn(c,s); break;
    case 'bench':   tBench(c,s); break;
    case 'counter': tCounter(c,v === 1); break;
    case 'shelf':   tShelf(c); break;
    case 'table':   tTable(c); break;
    case 'board':   tBoard(c); break;
    case 'lamp':    tLamp(c,s); break;
    case 'sign':    tSign(c,s); break;
    case 'bike':    tBike(c,s); break;
    case 'bucket':  tBucket(c); break;
    case 'terminal':tTerminal(c,f); break;
    case 'notice':  tNotice(c); break;
  }
  c.restore();
}
const ANIM = { water:4, terminal:2 };

/** A low dome on a drum, seen rising behind Building 10's back wall. base = y of the wall's top edge. */
function drawDome(c,cx,base){
  const S = P.stone;
  lit(c,cx-44,base-16,88,16,S,0.6,3.6,'c');                         // drum
  for (let x = cx-38; x < cx+38; x += 8) { rect(c,x,base-12,3,8,P.night ? P.gold[1] : P.ink[1]); px(c,x,base-12,P.night ? P.gold[3] : P.slate[1]); }
  lit(c,cx-42,base-44,84,52,S,0.4,4,'e',(u,v) => v < 0);            // dome
  lit(c,cx-48,base-18,96,3,S,1,4,'r');                              // cornice
  lit(c,cx-5,base-52,10,9,S,0.8,4,'c');                             // lantern
  rect(c,cx-1,base-55,2,3,S[1]);
}

/* ---------- people (24 x 40 box, feet on row 39) ---------- */
function skin(c,x,y,w,h,D,shape,mask){ lit(c,x,y,w,h,P.skin,D.sk[0],D.sk[1],shape || 'r',mask); }
function legs(c,g){
  const D = g.D, R = rp(D.bottom), S = rp(D.shoe), n = R.length-1, L = 37-g.hip;
  if (!g.s) {
    for (const side of [0,1]) {
      const lift = g.step === side && !D.still ? 2 : 0, lx = side ? 12 : 8, len = L-lift;
      lit(c,lx,g.hip,4,len,R,side ? 0 : 0.6,side ? n-0.8 : n,'c');
      lit(c,side ? 12 : 7,g.hip+len,5,3,S,0,S.length-1,'r');
    }
  } else {
    const spread = g.step === 0 ? 3 : 0;
    for (const near of [0,1]) {
      const dir = near ? 1 : -1, lift = g.step === 1 && near ? 1 : 0;
      for (let r = 0; r < L-lift; r++) lit(c,10+Math.round(dir*spread*r/L),g.hip+r,4,1,R,near ? 0.5 : 0,near ? n : n-1,'c');
      lit(c,10+dir*spread,g.hip+L-lift,6,3,S,0,S.length-1,'r');
    }
  }
}
function lower(c,g){
  const D = g.D; if (!D.lower) return;
  if (D.lower === 'skirt') { const R = rp(D.lowR);
    for (let r = 0; r < 10; r++) { const w = g.tw+1+(r >> 1); lit(c,12-(w >> 1)-(g.s ? 1 : 0),g.hip-1+r,w,1,R,0,R.length-1,'c'); }
  } else { const R = rp(D.top);
    for (let r = 0; r < 9; r++) { const w = g.tw+(r > 5 ? 1 : 0); lit(c,12-(w >> 1),g.ty+12+r,w,1,R,0,R.length-1,'c'); if (!g.s) px(c,12,g.ty+12+r,R[0]); }
  }
}
function torso(c,g){ const R = rp(g.D.top); lit(c,g.tx,g.ty,g.tw,13,R,0,R.length-1,'c',(u,v) => !(v < -0.8 && Math.abs(u) > 0.6)); }
function arms(c,g){
  const D = g.D, R = rp(D.sleeve || D.top), n = R.length-1, ay = g.ty+1;
  if (!g.s) {
    for (const side of [0,1]) {
      const ax = side ? g.tx+g.tw : g.tx-2;
      if (side === 1 && D.gesture) {                                 // forearm raised while explaining
        lit(c,ax,ay,2,6,R,0,n-1,'c'); lit(c,ax+1,ay+3,2,4,R,0.3,n,'c'); skin(c,ax+1,ay+1,2,3,D); continue;
      }
      const len = 11 + (D.still ? 0 : (g.step === side ? -1 : 1));
      lit(c,ax,ay,2,len,R,side ? 0 : 0.8,side ? n-0.8 : n,'c'); skin(c,ax,ay+len,2,2,D);
    }
  } else {
    const fw = D.still ? 0 : (g.step === 0 ? 2 : -1);
    for (let k = 0; k < 11; k++) lit(c,11+Math.round(fw*k/10),ay+k,3,1,R,0,n-0.6,'c');
    skin(c,11+fw,ay+11,3,2,D);
  }
}
function glasses(c,g){
  const x = g.hx, y = g.hy+5, F = P.ink[2];
  if (!g.s) { for (const gx of [1,3,4,6]) px(c,x+gx,y,F); px(c,x+2,y-1,P.stone[4]); px(c,x+5,y-1,P.stone[4]); }
  else { px(c,x+5,y,F); px(c,x+7,y,F); px(c,x+6,y-1,P.stone[4]); line(c,x+2,y,x+4,y,F); }
}
function hair(c,g){
  const D = g.D, r = rp(D.hair), n = r.length-1, x = g.hx, y = g.hy, s = g.s;
  switch (D.style) {
    case 'messy': {
      lit(c,x-1,y-1,10,7,r,0,n,'e',(u,v) => v < 0.25 || (s && u < 0));
      px(c,x+1,y-2,r[n]); px(c,x+4,y-2,r[n-1]); px(c,x+6,y-1,r[n]);
      if (!s) { rect(c,x,y+3,1,3,r[1]); rect(c,x+7,y+3,1,3,r[0]); } else rect(c,x,y+4,2,3,r[0]);
      break; }
    case 'pony': {
      lit(c,x-1,y-1,10,7,r,0,n,'e',(u,v) => v < 0.15 || (s && u < 0.05));
      if (!s) { lit(c,x-2,y+2,2,9,r,0,n-1,'c'); px(c,x-2,y+2,P.gold[2]); }
      else { lit(c,x-4,y+1,4,9,r,0,n,'c'); px(c,x-1,y+1,P.gold[2]); }
      break; }
    case 'beard': {
      lit(c,x-1,y-1,10,6,r,0.6,n,'e',(u,v) => v < 0.1 || (s && u < -0.2));
      if (!s) lit(c,x,y+5,8,5,r,0.6,n,'e',(u,v) => v > -0.2 && !(Math.abs(u) < 0.3 && v < 0.3));
      else lit(c,x+3,y+5,5,5,r,0.6,n,'e',(u,v) => v > -0.2);
      break; }
    case 'bun': {
      lit(c,x-1,y-1,10,8,r,0,n,'e',(u,v) => v < 0 || (s ? u < 0.1 : (Math.abs(u) > 0.7 && v < 0.7)));
      if (!s) lit(c,x+2,y-4,5,4,r,0.4,n,'e'); else lit(c,x-2,y-3,5,5,r,0.4,n,'e');
      break; }
    case 'visor': {
      lit(c,x-1,y-1,10,6,r,0,n,'e',(u,v) => v < 0.3 || (s && u < -0.1));
      const V = rp('teal0 teal1 teal2');
      if (!s) { lit(c,x-2,y+1,12,3,V,0,2,'e'); px(c,x-2,y+5,P.gold[2]); px(c,x-2,y+6,P.gold[3]); } // pencil behind the ear
      else { lit(c,x+2,y+1,9,3,V,0,2,'e'); px(c,x+1,y+4,P.gold[2]); px(c,x+2,y+4,P.gold[3]); }
      break; }
    case 'cap': {
      const C = rp('ink1 blue0 blue1');
      if (!s) { rect(c,x,y+3,1,3,r[0]); rect(c,x+7,y+3,1,3,r[0]); } else rect(c,x,y+3,2,3,r[0]);
      lit(c,x-1,y-2,10,7,C,0,2,'e',(u,v) => v < 0.25);
      if (!s) grad(c,x-1,y+2,10,2,C,1.6,0.2); else { rect(c,x+6,y+2,4,1,C[0]); px(c,x+6,y+1,C[1]); }
      break; }
    case 'flat': {
      if (!s) { rect(c,x,y+3,1,3,r[n]); rect(c,x+7,y+3,1,3,r[n-1]); } else rect(c,x,y+3,2,3,r[n]);
      const F = rp('wood1 wood2 wood3 wood4');
      lit(c,x-1,y-1,10,5,F,0,3,'e',(u,v) => v < 0.6);
      if (!s) rect(c,x,y+3,8,1,F[0]); else { rect(c,x+5,y+2,4,1,F[1]); px(c,x+8,y+2,F[0]); }
      break; }
  }
}
function head(c,g){
  const D = g.D, x = g.hx, y = g.hy, lo = Math.floor(D.sk[0]);
  lit(c,11,y+8,2,2,P.skin,D.sk[0],D.sk[0]+0.8,'r');                 // neck, in shadow
  skin(c,x,y,8,9,D,'e');
  if (!g.s) { px(c,x+2,y+5,P.ink[1]); px(c,x+5,y+5,P.ink[1]); px(c,x+3,y+7,P.skin[lo]); px(c,x+4,y+7,P.skin[lo]); }
  else { px(c,x+6,y+5,P.ink[1]); lit(c,x+8,y+5,1,2,P.skin,D.sk[0],D.sk[1],'r'); px(c,x+6,y+7,P.skin[lo]); }
  if (D.glasses) glasses(c,g);
  hair(c,g);
}

/* accessories, drawn after the body (front) or before it (back) */
function teeFront(c,g){
  if (!g.s) { lit(c,11,g.ty+1,2,9,rp('stone2 stone3 stone4'),0,2,'c'); px(c,10,g.ty,P.brick[3]); px(c,13,g.ty,P.brick[1]); }
  else { px(c,g.tx+g.tw-1,g.ty+1,P.stone[3]); px(c,g.tx+g.tw-1,g.ty+2,P.stone[2]); }
}
function backpack(c,g){
  if (g.s) lit(c,4,g.ty+1,5,11,rp('ink1 blue0 blue1'),0,2,'r');
  else lit(c,g.tx-1,g.ty-1,g.tw+2,3,rp('teal0 teal1 teal2'),0,2,'e'); // hood down behind the neck
}
function lanyard(c,g){
  const Y = g.ty, L = P.gold[2];
  if (!g.s) {
    rect(c,g.tx,Y+1,1,8,P.blue[0]); rect(c,g.tx+g.tw-1,Y+1,1,8,P.blue[0]); // backpack straps
    line(c,10,Y,11,Y+5,L); line(c,13,Y,12,Y+5,L);
    rect(c,10,Y+6,4,5,P.stone[4]); rect(c,10,Y+6,4,1,P.blue[1]); px(c,11,Y+8,P.skin[2]); px(c,12,Y+9,P.stone[1]);
  } else {
    rect(c,10,Y+1,1,8,P.blue[0]); line(c,13,Y,14,Y+5,L); rect(c,13,Y+6,3,4,P.stone[4]); rect(c,13,Y+6,3,1,P.blue[1]);
  }
}
function cable(c,g){
  const Y = g.ty, R = rp('ink1 slate0 slate1 slate2 slate3');
  if (!g.s) {
    px(c,11,Y,P.stone[4]); px(c,12,Y,P.stone[3]); px(c,11,Y+1,P.stone[3]); // open collar
    line(c,g.tx+1,Y,5,Y+3,P.slate[1]); ring(c,5,Y+8,3,5,1.4,R,0,4);
    line(c,4,Y+12,3,Y+14,P.slate[1]); px(c,3,Y+15,P.gold[2]); px(c,3,Y+16,P.stone[3]); // connector
  } else { line(c,12,Y,12,Y+2,P.slate[1]); ring(c,12,Y+7,3,5,1.4,R,0,4); }
}
function holdBooks(c,g){
  const Y = g.ty, sl = rp(g.D.top), n = sl.length-1;
  const books = [['ink2 blue0 blue1',11],['gold1 gold2 gold3',12],['teal0 teal1 teal2',10],['stone2 stone3 stone4',11]];
  if (!g.s) {
    lit(c,g.tx-2,Y+1,2,6,sl,0.8,n,'c'); lit(c,g.tx+g.tw,Y+1,2,6,sl,0,n-1,'c');
    books.forEach((b,i) => { const w = b[1], x = 12-(w >> 1)+(i === 2 ? 1 : 0), y = Y+10-i*2, r = rp(b[0]);
      lit(c,x,y,w,2,r,0,r.length-1,'r'); px(c,x+w-1,y,P.stone[4]); });
    skin(c,g.tx-2,Y+7,2,2,g.D); skin(c,g.tx+g.tw,Y+7,2,2,g.D);
  } else {
    books.forEach((b,i) => { const r = rp(b[0]); lit(c,13+(i % 2),Y+10-i*2,7,2,r,0,r.length-1,'r'); });
    lit(c,11,Y+1,3,7,sl,0.3,n,'c'); skin(c,14,Y+8,3,2,g.D);
  }
}
function clerkFront(c,g){
  const Y = g.ty;
  if (!g.s) {
    rect(c,11,Y,2,5,P.stone[4]); px(c,10,Y,P.stone[3]); px(c,13,Y,P.stone[3]);
    rect(c,11,Y+1,1,6,P.brick[2]); px(c,12,Y+1,P.brick[1]);         // tie
    rect(c,14,Y+3,2,2,P.stone[4]);                                   // name badge
    px(c,g.tx-2,Y+5,P.gold[2]); px(c,g.tx+g.tw+1,Y+5,P.gold[1]);     // sleeve garters
  } else { rect(c,g.tx+g.tw-2,Y,2,3,P.stone[4]); rect(c,g.tx+g.tw-1,Y+1,1,5,P.brick[2]); px(c,13,Y+5,P.gold[2]); }
}
function mop(c,g){
  const Y = g.ty, W = rp('wood2 wood3 wood4'), M = rp('stone1 stone2 stone3 stone4');
  const head = (x0,x1) => { for (let y = 33; y < 40; y++) for (let x = x0; x < x1; x++) {
    if (y > 36 && h2(x,y,3) < 0.25) continue; px(c,x,y,pick(M,3-(y-33)*0.3+(h2(x,0,5)-0.5),x,y)); } };
  if (!g.s) {
    const hx = g.tx+g.tw+2;
    for (let y = Math.max(0,g.hy-4); y < 33; y++) { px(c,hx,y,W[2]); px(c,hx+1,y,W[0]); }
    head(hx-3,Math.min(24,hx+4)); skin(c,hx-1,Y+9,3,2,g.D);
    px(c,g.tx+2,Y+12,P.gold[3]); px(c,g.tx+3,Y+13,P.gold[1]);       // keys at the belt
  } else {
    const y0 = Math.max(0,g.hy-3);
    for (let y = y0; y < 33; y++) { const x = 17+Math.floor((y-y0)/12); px(c,x,y,W[2]); px(c,x+1,y,W[0]); }
    head(16,24); skin(c,16,Y+9,3,2,g.D);
  }
}
function elderFront(c,g){
  const Y = g.ty, S = rp('stone1 stone2 stone3 stone4'), B = rp('brick1 brick2 brick3');
  lit(c,9,Y-1,7,3,B,0,2,'e');                                        // scarf
  if (!g.s) {
    lit(c,10,Y+1,2,5,B,0,2,'c');
    const tx = g.tx+g.tw; lit(c,tx,Y+10,3,7,S,0,3,'c'); rect(c,tx,Y+9,3,2,P.brick[1]); px(c,tx,Y+9,P.brick[2]); // thermos
    for (let y = Y+11; y < 39; y++) px(c,g.tx-2,y,P.wood[2]); px(c,g.tx-1,Y+11,P.wood[3]);                       // cane
  } else {
    lit(c,15,Y+10,3,7,S,0,3,'c'); rect(c,15,Y+9,3,2,P.brick[1]);
    for (let y = Y+12; y < 39; y++) px(c,19,y,P.wood[2]); px(c,18,Y+12,P.wood[3]);
  }
}

/* Each person differs in build (tw), height (h), hair and the thing they carry. */
const PEOPLE = {
  player:    { name:'You', tw:10, h:0, sk:[1,3], top:'brick0 brick1 brick2 brick3', bottom:'ink1 blue0 blue1', shoe:'stone1 stone3 stone4', hair:'wood0 wood1 wood2 wood3', style:'messy', front:teeFront },
  student:   { name:'Priya', tw:9, h:-1, sk:[0,2.2], top:'teal0 teal1 teal2', bottom:'ink0 ink1 ink2', shoe:'brick1 brick2 stone4', hair:'ink0 ink1 ink2 blue0', style:'pony', back:backpack, front:lanyard },
  instructor:{ name:'Dr. Okafor', tw:11, h:2, sk:[0.3,2.4], top:'wood1 wood2 wood3 wood4', bottom:'ink1 ink2 stone0', shoe:'wood0 wood1 wood2', hair:'stone1 stone2 stone3 stone4', style:'beard', gesture:true, front:cable },
  librarian: { name:'Ms. Lund', tw:9, h:0, sk:[1.4,3], top:'brick0 brick1 brick2', lower:'skirt', lowR:'slate0 slate1 slate2', bottom:'ink1 ink2 stone0', shoe:'ink0 ink1 ink2', hair:'wood1 wood2 wood3 wood4', style:'bun', glasses:true, arms:holdBooks },
  clerk:     { name:'Sam', tw:10, h:0, sk:[0.8,2.8], top:'ink1 blue0 blue1', sleeve:'stone2 stone3 stone4', bottom:'stone0 stone1 stone2', shoe:'ink0 ink1 ink2', hair:'wood0 wood1 wood2', style:'visor', front:clerkFront },
  janitor:   { name:'Mr. Reyes', tw:12, h:0, sk:[0.5,2.6], top:'slate0 slate1 slate2 slate3', bottom:'slate0 slate1 slate2', shoe:'ink0 ink1 ink2', hair:'ink1 blue0 blue1', style:'cap', still:true, front:mop },
  elder:     { name:'someone', unknown:true, tw:10, h:-2, sk:[0.8,3], top:'grass0 grass1 grass2 grass3', lower:'coat', bottom:'ink1 ink2 stone0', shoe:'wood0 wood1 wood2', hair:'stone2 stone3 stone4', style:'flat', stoop:true, front:elderFront }
};

/**
 * Draw a person into a 24 x 40 box at (x, y). facing: 'down' | 'side' (faces right) | 'left' (mirrored).
 * step: walk frame 0 or 1. bob: 0 or 1 (idle breathing, the upper body drops 1 px).
 */
function drawPerson(ctx,id,x,y,facing,step,bob){
  const D = PEOPLE[id], c = ctx; c.save(); c.translate(x,y);
  if (facing === 'left') { c.translate(24,0); c.scale(-1,1); }
  const s = facing !== 'down', h = D.h || 0, b = bob || 0;
  const tw = s ? D.tw-2 : D.tw, g = { D, s, step:step || 0, hy:4-h+b, ty:13-h+b, tw, tx:12-(tw >> 1), hip:25-h, hx:8 };
  if (s && D.stoop) { g.hx = 9; g.hy += 1; }                         // head forward and down
  shadow(c,12,38,s ? 7 : 8,2,0.55,P.ink[0]);
  if (D.back) D.back(c,g);
  legs(c,g); lower(c,g); torso(c,g);
  (D.arms || arms)(c,g);
  head(c,g);
  if (D.front) D.front(c,g);
  c.restore();
}

/** Name tag: notched plate with a pointer, drawn at display resolution (text stays crisp). */
function drawTag(c,text,cx,y,known,col){
  c.save(); c.font = 'bold 14px Verdana, "DejaVu Sans", Tahoma, sans-serif';
  const w = Math.ceil(c.measureText(text).width)+14, h = 22; cx = Math.round(cx); y = Math.round(y);
  const x = Math.round(cx-w/2);
  c.fillStyle = known ? col.ink : col.muted;
  c.fillRect(x+2,y,w-4,h); c.fillRect(x,y+2,w,h-4); c.fillRect(cx-3,y+h,6,2); c.fillRect(cx-1,y+h+2,2,2);
  c.fillStyle = col.surface; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text,cx,y+h/2+1);
  c.restore();
}

/* ---------- caches: draw once per palette, blit after ---------- */
const KIT_CACHE = new Map();
function mk(w,h){ const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; }
function tileImg(kind,variant,time,nb){
  const key = P.name+'|t|'+kind+'|'+variant+'|'+(time || 0)+'|'+(nb ? nb.n+nb.s+nb.e+nb.w : '');
  let cv = KIT_CACHE.get(key);
  if (!cv) { cv = mk(T,T); drawTile(cv.getContext('2d'),kind,0,0,T,variant,time,nb); KIT_CACHE.set(key,cv); }
  return cv;
}
function spriteImg(id,facing,step,bob){
  const key = P.name+'|p|'+id+'|'+facing+'|'+step+'|'+bob;
  let cv = KIT_CACHE.get(key);
  if (!cv) { cv = mk(24,40); drawPerson(cv.getContext('2d'),id,0,0,facing,step,bob); KIT_CACHE.set(key,cv); }
  return cv;
}

return { T: T, PAL: PAL, setPalette: setPalette, tileImg: tileImg, spriteImg: spriteImg, PEOPLE: PEOPLE, KIND_OF: KIND_OF, h2: h2, getPalette: function () { return P; } };
})();
