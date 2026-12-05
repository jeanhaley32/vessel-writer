/* art-nyc-10.js: the 6 train in 1998 (R62A stainless cars), its track, the platform edge, the long escalators to the E and F,
   and two signs for the cleaned-up Lexington Av-53 St / 51 St floor. pixel16 kit, 16 px tiles, light from the upper left.
   New ids and their stamps.json entries ([w, h, solid]):
     nyc-train-car-v [2,5,1]   nyc-train-cab-s [2,5,1]   nyc-train-cab-n [2,5,1]
     nyc-track-v [2,1,1] (third rail on the east)   nyc-track-v-w [2,1,1] (third rail on the west)
     nyc-platform-edge [1,1,0] (track to the east)   nyc-platform-edge-w [1,1,0] (track to the west)
     nyc-escalator-long-down [2,4,0] (the head of a run)   nyc-escalator-long-deep [2,4,0] (the run below it, falling into the dark)
     nyc-sign-6-both [3,1,0] (overhead)   nyc-sign-51st [2,1,0] (wall-mounted: belongs in WALLMOUNT)
   All art files share one scope, so the file-level helpers here are named NYC10_* to stay clear of art-nyc-8.js. */

/* 3 x 5 capitals and digits; space advances 2 px, a glyph 4 px. */
function NYC10_TEXT(s, x, y, k){
  var F = {
    A: [".#.", "#.#", "###", "#.#", "#.#"], D: ["##.", "#.#", "#.#", "#.#", "##."], E: ["###", "#..", "##.", "#..", "###"],
    F: ["###", "#..", "##.", "#..", "#.."], N: ["##.", "#.#", "#.#", "#.#", "#.#"], O: [".#.", "#.#", "#.#", "#.#", ".#."],
    P: ["##.", "#.#", "##.", "#..", "#.."], S: [".##", "#..", ".#.", "..#", "##."], T: ["###", ".#.", ".#.", ".#.", ".#."],
    U: ["#.#", "#.#", "#.#", "#.#", "###"], W: ["#.#", "#.#", "###", "###", "#.#"],
    "1": [".#.", "##.", ".#.", ".#.", "###"], "5": ["###", "#..", "##.", "..#", "##."], "6": [".##", "#..", "##.", "#.#", ".#."],
    "&": [".#.", "#.#", ".#.", "#.#", ".##"]
  };
  var cx = x;
  for (var i = 0; i < s.length; i++){
    var g = F[s.charAt(i)];
    if (!g){ cx += 2; continue; }
    for (var j = 0; j < 5; j++) for (var c = 0; c < 3; c++) if (g[j].charAt(c) === "#") P(cx + c, y + j, k);
    cx += 4;
  }
}

/* A route bullet: a 7 px disc in the line's colour with its digit in white, centred on (cx, cy). */
function NYC10_BULLET(cx, cy, k, ch){
  for (var y = -3; y <= 3; y++) for (var x = -3; x <= 3; x++) if (x * x + y * y <= 11) P(cx + x, cy + y, k);
  NYC10_TEXT(ch, cx - 1, cy - 2, "paper");
}

/* One R62A car seen from above, 32 x 80 px, running north-south. cab "" is a middle car with a gangway at each end;
   "s" puts the driving cab at the south end, "n" at the north end (the drawing is mirrored top to bottom, the 6 stays upright).
   Stainless roof with long flutes, two roof A/C units with their fans, a row of mushroom vents, four door pairs a side
   (dark, the lit car glowing through), side windows between them, dark rubber gangways where the cars couple. */
function NYC10_CAR(cab){
  var flip = cab === "n", front = cab === "s" || cab === "n";
  function F(x, y, w, h, k){ R(x, flip ? 80 - y - h : y, w, h, k); }
  function Q(x, y, k){ P(x, flip ? 79 - y : y, k); }
  var last = front ? 69 : 73;                                  // the last row of roof before the end
  // the gangway at the coupled end: a dark diaphragm, its bellows folds
  F(8, 0, 16, 3, "O"); F(10, 0, 12, 2, "navyD");
  for (var i = 11; i < 22; i += 3) Q(i, 1, "stoneD");
  // the body: outline, the stainless roof, the end cap at the coupled end
  F(0, 3, 32, front ? 77 : 74, "O");
  F(1, 4, 30, front ? 75 : 72, "stoneL");
  F(1, 4, 30, 1, "paper"); F(1, 5, 30, 1, "stoneM");
  if (!front){
    F(1, 74, 30, 1, "stoneM"); F(1, 75, 30, 1, "stoneD");
    F(8, 77, 16, 3, "O"); F(10, 78, 12, 2, "navyD");
    for (var j = 11; j < 22; j += 3) Q(j, 78, "stoneD");
  }
  // long flutes in the stainless, lit on their west faces
  for (var x = 4; x < 28; x += 4){ F(x, 7, 1, last - 7, "paper"); F(x + 1, 7, 1, last - 7, "stoneM"); }
  // the rounded edges of the roof: lit on the west, in shade on the east
  F(1, 6, 1, last - 5, "stoneM"); F(2, 6, 1, last - 5, "paper"); F(29, 6, 1, last - 5, "stoneM"); F(30, 6, 1, last - 5, "stoneD");
  // side windows between the doors, a mullion in each
  [16, 34, 52].forEach(function(y){ F(1, y, 1, 11, "navy"); F(30, y, 1, 11, "navy"); Q(1, y + 5, "stoneM"); Q(30, y + 5, "stoneD"); });
  // four door pairs a side, the lit car showing through
  [10, 28, 46, 64].forEach(function(y){ F(1, y, 2, 5, "navyD"); Q(1, y + 2, "gold"); F(29, y, 2, 5, "navyD"); Q(30, y + 2, "gold"); });
  // two roof A/C units: a grilled box with its condenser fan
  [12, 54].forEach(function(y){
    F(7, y, 18, 14, "O"); F(8, y + 1, 16, 12, "stoneM"); F(8, y + 1, 16, 1, "paper"); F(23, y + 1, 1, 12, "stoneD");
    for (var g = y + 3; g < y + 12; g += 2) F(10, g, 12, 1, "stoneD");
    F(14, y + 5, 4, 4, "navyD"); F(15, y + 6, 2, 2, "stoneD");
  });
  // the mushroom vents down the middle
  [33, 39, 45].forEach(function(y){ F(13, y, 6, 3, "stoneD"); F(14, y, 4, 1, "stoneM"); F(13, y + 2, 6, 1, "O"); });
  if (front){
    // the cab end: stainless face, cab window with the route sign, storm door, destination window, headlights low on the corners
    F(1, 70, 30, 1, "paper"); F(1, 71, 30, 7, "stoneM"); F(1, 78, 30, 1, "stoneD");
    F(3, 71, 8, 6, "navyD"); F(13, 71, 6, 7, "navyD"); F(21, 71, 8, 6, "navyD");
    F(14, 72, 4, 2, "navy");
    F(22, 72, 6, 2, "paper"); Q(23, 73, "stoneM"); Q(25, 73, "stoneM");
    F(3, 77, 3, 2, "paper"); Q(4, 78, "gold"); F(26, 77, 3, 2, "paper"); Q(27, 78, "gold");
    NYC10_BULLET(7, flip ? 5 : 74, "grassM", "6");
  }
}
S("nyc-train-car-v", 2, 5, function(){ NYC10_CAR(""); }, {outline:false});
S("nyc-train-cab-s", 2, 5, function(){ NYC10_CAR("s"); }, {outline:false});
S("nyc-train-cab-n", 2, 5, function(){ NYC10_CAR("n"); }, {outline:false});

/* One tile-row of track, 32 x 16 px: dark ballast, creosoted ties, two running rails, and the third rail under its wooden
   protection board on the side away from the platform (east for nyc-track-v, west for nyc-track-v-w). Solid: nobody walks on it. */
function NYC10_TRACK(west){
  function F(x, y, w, h, k){ R(west ? 32 - x - w : x, y, w, h, k); }
  F(0, 0, 32, 16, "stoneD");
  for (var y = 0; y < 16; y++) for (var x = 0; x < 32; x++){
    var v = hash(x, y, 77);
    if (v < 0.14) F(x, y, 1, 1, "stoneM"); else if (v > 0.92) F(x, y, 1, 1, "O");
  }
  for (var t = 1; t < 16; t += 5){ F(1, t, 28, 3, "woodD"); F(1, t, 28, 1, "woodM"); }
  [6, 19].forEach(function(rx){ F(rx, 0, 3, 16, "stoneD"); F(rx, 0, 2, 16, "stoneM"); F(rx, 0, 1, 16, "paper"); });
  F(24, 0, 6, 16, "O"); F(25, 0, 4, 16, "woodM"); F(25, 0, 1, 16, "woodL"); F(28, 0, 1, 16, "woodD");
}
S("nyc-track-v", 2, 1, function(){ NYC10_TRACK(false); }, {outline:false});
S("nyc-track-v-w", 2, 1, function(){ NYC10_TRACK(true); }, {outline:false});

/* The platform edge, one tile: concrete, the painted yellow safety strip, the granite edge stone and its dark lip over the
   track (track to the east for nyc-platform-edge, to the west for nyc-platform-edge-w). Walk-over. */
function NYC10_EDGE(west){
  function F(x, y, w, h, k){ R(west ? 16 - x - w : x, y, w, h, k); }
  F(0, 0, 16, 16, "stoneL");
  for (var y = 0; y < 16; y++) for (var x = 0; x < 7; x++) if (hash(x, y, 81) < 0.08) F(x, y, 1, 1, "stoneM");
  F(0, 15, 7, 1, "stoneM");
  F(7, 0, 5, 16, "gold"); F(7, 0, 1, 16, "goldD");
  for (var s = 1; s < 16; s += 4) F(8 + ((s >> 2) & 1), s, 2, 1, "goldD");
  F(12, 0, 3, 16, "stoneM"); F(12, 0, 1, 16, "paper"); F(14, 0, 1, 16, "stoneD"); F(15, 0, 1, 16, "O");
}
S("nyc-platform-edge", 1, 1, function(){ NYC10_EDGE(false); }, {outline:false});
S("nyc-platform-edge-w", 1, 1, function(){ NYC10_EDGE(true); }, {outline:false});

/* The long escalators under 53rd Street, seen from above, descending to the south. Each run is 2 tiles wide: a stainless deck
   with anti-slide studs on each side, the black rubber handrails over the balustrades, the steps between. Three runs side by
   side share their decks. nyc-escalator-long-down is the head (landing plate, yellow comb, the first steps); stack
   nyc-escalator-long-deep under it for the rest of the run, which falls away into the dark. */
function NYC10_ESC_SIDES(){
  R(0, 0, 4, 64, "stoneL"); R(0, 0, 1, 64, "paper"); R(3, 0, 1, 64, "stoneM");
  R(28, 0, 4, 64, "stoneL"); R(28, 0, 1, 64, "stoneM"); R(31, 0, 1, 64, "stoneD");
  for (var y = 4; y < 64; y += 8){ P(1, y, "stoneD"); P(2, y + 4, "stoneD"); P(29, y, "stoneD"); P(30, y + 4, "stoneD"); }
  R(4, 0, 2, 64, "O"); R(4, 0, 1, 64, "navyD"); R(26, 0, 2, 64, "O"); R(26, 0, 1, 64, "navyD");
}
S("nyc-escalator-long-down", 2, 4, function(){
  NYC10_ESC_SIDES();
  // the landing: a ribbed floor plate, then the yellow comb where the steps come out from under it
  R(6, 0, 20, 10, "stoneL"); for (var x = 7; x < 25; x += 2) R(x, 1, 1, 8, "stoneM");
  R(6, 10, 20, 2, "goldD"); for (var c = 6; c < 26; c += 2) P(c, 11, "gold");
  // the newels, where the handrails turn over
  R(3, 0, 3, 3, "O"); R(26, 0, 3, 3, "O"); P(4, 1, "navyD"); P(27, 1, "navyD");
  // the steps, each a little darker than the last and the pitch closing up as they fall away
  var tread = ["stoneL", "stoneL", "stoneL", "stoneM", "stoneM", "stoneM", "stoneM", "stoneD", "stoneD", "stoneD", "stoneD"];
  var lip = ["paper", "paper", "paper", "stoneL", "stoneL", "stoneL", "stoneL", "stoneM", "stoneM", "stoneM", "stoneM"];
  var t = 12, s = 0;
  while (t < 64){
    var p = s < 4 ? 5 : 4, n = Math.min(s, 10);
    R(6, t, 20, p, tread[n]); R(6, t, 20, 1, lip[n]); R(6, t + p - 1, 20, 1, s < 4 ? "stoneM" : "stoneD");
    for (var gx = 8; gx < 24; gx += 2) P(gx, t + 2, s < 4 ? "stoneM" : "stoneD");
    P(6, t + 1, "gold"); P(25, t + 1, "gold");
    t += p; s++;
  }
});
S("nyc-escalator-long-deep", 2, 4, function(){
  NYC10_ESC_SIDES();
  var t = 0;
  while (t < 64){
    var p = t < 24 ? 4 : 3;
    var tr = t < 16 ? "stoneD" : (t < 36 ? "navy" : (t < 50 ? "navyD" : "O"));
    var lp = t < 16 ? "stoneM" : (t < 36 ? "stoneD" : (t < 50 ? "navy" : "navyD"));
    R(6, t, 20, p, tr); R(6, t, 20, 1, lp);
    if (t < 40){ P(6, t + 1, t < 20 ? "gold" : "goldD"); P(25, t + 1, t < 20 ? "gold" : "goldD"); }
    t += p;
  }
  // the decks darken toward the bottom and the run drops out of the light
  R(0, 40, 4, 24, "stoneM"); R(28, 40, 4, 24, "stoneD"); DI(0, 48, 4, 16, "stoneD", 0); DI(28, 48, 4, 16, "navyD", 0);
  DI(0, 54, 32, 10, "O", 0); R(0, 60, 32, 4, "O");
});

/* Overhead sign over the booth turnstiles: one sign for both directions of the 6, where the free side chooses its fare control. */
S("nyc-sign-6-both", 3, 1, function(){
  R(8, 0, 1, 2, "stoneD"); R(39, 0, 1, 2, "stoneD");
  R(1, 2, 46, 14, "O"); R(1, 2, 46, 1, "stoneM");
  NYC10_BULLET(6, 9, "grassM", "6");
  NYC10_TEXT("UPTOWN &", 12, 4, "paper");
  NYC10_TEXT("DOWNTOWN", 12, 10, "paper");
});

/* The station name in the old IRT mosaic, set into the platform wall: a terracotta frame, a band of teal tesserae,
   51 ST in dark blue on cream. Wall-mounted: place it on the first row under a north wall. */
S("nyc-sign-51st", 2, 1, function(){
  R(1, 1, 30, 14, "woodM");
  R(2, 2, 28, 12, "teal");
  for (var x = 2; x < 30; x += 2){ P(x, 2, "tealD"); P(x + 1, 13, "tealD"); }
  for (var y = 3; y < 13; y += 2){ P(2, y, "tealD"); P(29, y + 1, "tealD"); }
  R(4, 4, 24, 8, "paper"); R(4, 11, 24, 1, "stoneL");
  NYC10_TEXT("51 ST", 8, 5, "navyD");
});
