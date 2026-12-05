/* art-nyc-9.js: NYC 1998, replacements for the stand-in stamps found in the 2026-11-17 level review. pixel16 kit, 16 px tiles.
   Light from the upper left, front (three-quarter) view like the rest of the nyc set. stamps.json entries are in stamps-add.json.
   The file-level helpers below are prefixed NYC9_ and used by the stamps in this file only. */

/* 3 x 5 capitals, 4 px advance, space 2 px. */
function NYC9_TEXT(s, x, y, k){
  var F = {
    A: [".#.", "#.#", "###", "#.#", "#.#"], B: ["##.", "#.#", "##.", "#.#", "##."], C: [".##", "#..", "#..", "#..", ".##"],
    D: ["##.", "#.#", "#.#", "#.#", "##."], E: ["###", "#..", "##.", "#..", "###"], F: ["###", "#..", "##.", "#..", "#.."],
    G: [".##", "#..", "#.#", "#.#", ".##"], H: ["#.#", "#.#", "###", "#.#", "#.#"], I: ["###", ".#.", ".#.", ".#.", "###"],
    K: ["#.#", "#.#", "##.", "#.#", "#.#"], L: ["#..", "#..", "#..", "#..", "###"], M: ["#.#", "###", "###", "#.#", "#.#"],
    N: ["##.", "#.#", "#.#", "#.#", "#.#"], O: [".#.", "#.#", "#.#", "#.#", ".#."], P: ["##.", "#.#", "##.", "#..", "#.."],
    R: ["##.", "#.#", "##.", "#.#", "#.#"], S: [".##", "#..", ".#.", "..#", "##."], T: ["###", ".#.", ".#.", ".#.", ".#."],
    U: ["#.#", "#.#", "#.#", "#.#", "###"], W: ["#.#", "#.#", "###", "###", "#.#"], Y: ["#.#", "#.#", ".#.", ".#.", ".#."]
  };
  var cx = x;
  for (var i = 0; i < s.length; i++){
    var g = F[s.charAt(i)];
    if (!g){ cx += 2; continue; }
    for (var j = 0; j < 5; j++) for (var c = 0; c < 3; c++) if (g[j].charAt(c) === "#") P(cx + c, y + j, k);
    cx += 4;
  }
}

/* A filled disc of radius r (in px) centred on (cx, cy). */
function NYC9_DISC(cx, cy, r, k){
  for (var y = -r; y <= r; y++) for (var x = -r; x <= r; x++) if (x * x + y * y <= r * r + r) P(cx + x, cy + y, k);
}

/* The 1998 Bell Atlantic payphone, wall-mounted under its three-sided stainless hood. oos: taped OUT OF ORDER, handset gone. */
function NYC9_PAYPHONE(oos){
  // the sign on the hood: Bell Atlantic's wordmark, white on blue
  R(2, 0, 12, 3, "navy"); R(2, 0, 12, 1, "waterM"); R(4, 1, 5, 1, "paper"); R(10, 1, 2, 1, "paper");
  // the hood: brushed steel, lit side on the left
  R(2, 3, 12, 10, "stoneM"); R(2, 3, 2, 10, "stoneL"); R(12, 3, 2, 10, "stoneD"); R(4, 3, 8, 1, "stoneD");
  // the phone body: card slot and coin slot along the top, a keypad, the coin return at the foot
  R(5, 4, 6, 7, "stoneD"); R(5, 4, 6, 1, "stoneL"); R(5, 4, 1, 7, "stoneL");
  R(6, 5, 3, 1, "O"); P(9, 5, "gold");
  P(7, 7, "paper"); P(9, 7, "paper"); P(7, 9, "paper"); P(9, 9, "paper"); P(8, 8, "stoneL");
  R(8, 10, 2, 1, "O");
  if (!oos){
    R(4, 4, 1, 6, "O"); P(4, 4, "stoneD"); P(4, 9, "stoneD");                    // the handset on its hook
    line(4, 10, 6, 12, "stoneL");                                                 // the armoured cord
  } else {
    line(4, 7, 4, 11, "stoneL"); P(4, 11, "stoneD"); P(3, 11, "stoneM");          // cord hanging, cut, no handset
    R(3, 6, 10, 2, "paper"); P(12, 5, "paper"); P(3, 8, "paper");                 // masking tape across the slots
    P(4, 7, "O"); P(5, 6, "O"); P(7, 7, "O"); P(8, 6, "O"); P(10, 7, "O"); P(11, 6, "O");   // OUT OF ORDER in marker
  }
  // the steel shelf, and the directory binder hanging under it
  R(2, 12, 12, 2, "stoneL"); R(2, 13, 12, 1, "stoneD");
  R(5, 14, 6, 1, "navyD"); P(5, 14, "navy");
}

S("nyc-payphone", 1, 1, function(){ NYC9_PAYPHONE(false); });

S("nyc-payphone-oos", 1, 1, function(){ NYC9_PAYPHONE(true); });

S("nyc-payphone-street", 1, 1, function(){
  // A sidewalk payphone with no booth: the hood on a steel post, the blue Bell Atlantic sign on its roof.
  R(3, 0, 10, 2, "navy"); R(3, 0, 10, 1, "waterM"); R(5, 1, 4, 1, "paper"); P(10, 1, "paper");
  R(3, 2, 10, 8, "stoneM"); R(3, 2, 2, 8, "stoneL"); R(11, 2, 2, 8, "stoneD");
  R(6, 3, 4, 5, "stoneD"); R(6, 3, 4, 1, "stoneL"); R(7, 4, 2, 1, "O"); P(7, 6, "paper"); P(9, 6, "paper"); P(8, 7, "O");
  R(5, 3, 1, 5, "O"); P(5, 3, "stoneD");
  R(3, 9, 10, 1, "stoneL");
  R(7, 10, 2, 4, "stoneM"); R(7, 10, 1, 4, "stoneL");
  R(5, 14, 6, 1, "stoneD"); R(6, 13, 4, 1, "stoneM");
});

S("nyc-honor-box", 1, 1, function(){
  // A coin-op newspaper honor box, Post red: masthead band, the front page behind the window, coin mech, short legs.
  R(3, 1, 10, 1, "stoneM"); R(2, 2, 12, 1, "stoneL");
  R(2, 3, 12, 9, "red"); R(12, 3, 2, 9, "redD"); R(2, 11, 12, 1, "redD"); R(2, 3, 1, 8, "paper");
  R(3, 3, 9, 2, "paper"); R(4, 4, 7, 1, "red"); P(5, 3, "redD"); P(8, 3, "redD");
  R(3, 6, 7, 4, "stoneD"); R(4, 6, 5, 4, "paper"); R(4, 6, 5, 1, "O"); R(4, 8, 2, 2, "stoneM"); R(7, 8, 2, 1, "stoneM");
  R(11, 6, 2, 3, "stoneL"); P(11, 7, "O"); P(12, 8, "gold");
  R(3, 12, 2, 3, "stoneD"); R(11, 12, 2, 3, "stoneD"); P(3, 12, "stoneM");
});

S("nyc-newsstand", 3, 1, function(){
  // A sidewalk newsstand: green-painted box under a roof lip, NEWS on the fascia, magazines clipped up either side,
  // the evening papers stacked on the ledge (the Daily News, the Post, the Times, Newsday), the dark hatch where the man stands.
  R(0, 0, 48, 2, "grassD"); R(0, 0, 48, 1, "grassM");
  R(1, 2, 46, 6, "grassM"); R(1, 2, 46, 1, "grassL");
  R(15, 2, 18, 6, "paper"); NYC9_TEXT("NEWS", 17, 3, "red");
  [[2, "red"], [8, "gold"], [35, "teal"], [41, "navy"]].forEach(function(m, i){
    R(m[0], 3, 5, 5, m[1]); R(m[0], 3, 5, 1, i === 1 ? "O" : "paper"); P(m[0] + 2, 5, "skin"); P(m[0] + 2, 2, "stoneD");
  });
  R(1, 8, 46, 2, "navyD"); R(20, 8, 8, 2, "O");
  R(1, 10, 46, 2, "paper");
  [[3, "red"], [13, "red"], [23, "O"], [33, "navy"]].forEach(function(p){ R(p[0], 10, 8, 1, p[1]); R(p[0] + 1, 11, 6, 1, "stoneM"); });
  R(42, 10, 4, 2, "gold"); P(43, 10, "red");
  R(1, 12, 46, 4, "grassD"); R(1, 12, 46, 1, "grassM");
  [12, 24, 36].forEach(function(x){ R(x, 13, 1, 3, "grassM"); });
  R(1, 15, 46, 1, "O");
});

S("nyc-hotdog-cart", 2, 1, function(){
  // A Sabrett cart: the blue-and-yellow umbrella, steam off the water bath, mustard and onions, a stainless box on two wheels.
  var rows = [[1, 11, 10], [2, 7, 18], [3, 4, 24], [4, 3, 26], [5, 3, 26]];
  rows.forEach(function(r){ for (var x = r[1]; x < r[1] + r[2]; x++) P(x, r[0], ((x >> 2) & 1) ? "waterM" : "gold"); });
  for (var x = 4; x < 29; x += 4) R(x, 6, 2, 1, ((x >> 2) & 1) ? "waterM" : "goldD");
  P(16, 0, "stoneD"); R(4, 3, 2, 1, "paper");
  R(15, 7, 2, 1, "stoneM");
  P(8, 7, "paper"); P(10, 6, "paper"); P(6, 7, "paper");
  P(21, 7, "gold"); P(23, 7, "red"); P(25, 7, "teal");
  R(3, 8, 24, 1, "paper"); R(3, 9, 24, 4, "stoneL"); R(3, 9, 1, 4, "paper"); R(26, 9, 1, 4, "stoneM"); R(3, 12, 24, 1, "stoneM");
  R(7, 9, 12, 3, "waterM"); R(8, 10, 10, 1, "gold"); P(7, 9, "waterL");
  R(27, 9, 3, 1, "stoneD"); P(29, 10, "stoneD");
  [8, 22].forEach(function(cx){ NYC9_DISC(cx, 13, 2, "navyD"); P(cx, 13, "stoneM"); });
});

S("nyc-coffee-cart", 2, 1, function(){
  // A morning coffee cart: stainless urns, a stack of blue Anthora cups with the white Greek key, buttered rolls and danish
  // behind the glass, a hand-lettered price card.
  R(1, 0, 30, 2, "stoneL"); R(1, 0, 30, 1, "paper");
  for (var x = 1; x < 31; x += 4){ R(x, 2, 2, 1, "red"); R(x + 2, 2, 2, 1, "paper"); }
  R(2, 3, 28, 7, "stoneD");
  R(3, 3, 4, 6, "stoneL"); R(3, 3, 1, 6, "paper"); R(6, 3, 1, 6, "stoneM"); P(5, 8, "O"); P(5, 9, "stoneM");
  R(8, 4, 4, 5, "stoneL"); R(8, 4, 1, 5, "paper"); R(11, 4, 1, 5, "stoneM"); P(10, 8, "O");
  R(13, 3, 3, 7, "waterM");
  for (var y = 4; y < 10; y += 2){ P(13, y, "paper"); P(15, y, "paper"); P(14, y - 1, "paper"); }
  P(14, 6, "gold"); P(14, 9, "gold");
  R(17, 3, 12, 6, "paper"); DI(17, 3, 12, 6, "waterL", 0);
  R(18, 6, 3, 2, "woodL"); P(19, 6, "woodM"); R(22, 6, 3, 2, "gold"); P(23, 6, "red"); R(26, 6, 2, 2, "woodM"); P(26, 6, "woodL");
  R(17, 9, 12, 1, "stoneM");
  R(1, 10, 30, 1, "paper");
  R(2, 11, 28, 3, "stoneM"); R(2, 11, 28, 1, "stoneL"); R(29, 11, 1, 3, "stoneD");
  R(4, 11, 6, 2, "paper"); P(5, 11, "red"); P(7, 12, "navy"); P(8, 11, "navy");
  R(5, 14, 3, 2, "navyD"); R(24, 14, 3, 2, "navyD"); P(6, 14, "stoneM"); P(25, 14, "stoneM");
});

S("nyc-steam-table", 3, 1, function(){
  // A Chinese takeout steam table under a sneeze guard: lo mein, General Tso's, broccoli, fried rice, white rice, sesame chicken.
  R(2, 0, 1, 4, "stoneM"); R(45, 0, 1, 4, "stoneM"); R(2, 0, 44, 1, "stoneL"); DI(3, 1, 42, 3, "waterL", 0);
  R(2, 4, 44, 5, "stoneM"); R(2, 4, 44, 1, "stoneL");
  var food = [["woodL", "woodM"], ["red", "redD"], ["grassM", "grassL"], ["gold", "goldD"], ["paper", "stoneL"], ["woodM", "goldD"]];
  for (var i = 0; i < 6; i++){
    var x = 3 + i * 7;
    R(x, 5, 6, 3, food[i][0]); DI(x, 5, 6, 3, food[i][1], i & 1); R(x, 7, 6, 1, "stoneD");
    if (!(i & 1)){ P(x + 2, 2, "paper"); P(x + 4, 1, "paper"); } else P(x + 3, 3, "paper");
  }
  R(1, 9, 46, 1, "paper");
  R(1, 10, 46, 4, "stoneL"); R(1, 10, 1, 4, "paper"); R(46, 10, 1, 4, "stoneM");
  [16, 32].forEach(function(x){ R(x, 10, 1, 3, "stoneM"); });
  for (var j = 0; j < 6; j++){ R(4 + j * 7, 11, 4, 1, "paper"); P(5 + j * 7, 11, "red"); }
  R(1, 13, 46, 1, "red"); R(1, 14, 46, 1, "stoneD");
});

/* A whole pie seen through the case glass, from a little above: crust ring, cheese, pepperoni. cut: one slice gone. */
function NYC9_PIE(cx, cy, cut){
  for (var y = -3; y <= 3; y++) for (var x = -6; x <= 6; x++){
    var e = (x * x) / 36 + (y * y) / 9;
    if (e > 1 || (cut && x > 0 && y < 0)) continue;
    P(cx + x, cy + y, e > 0.62 ? "woodL" : "gold");
  }
  P(cx - 3, cy, "redD"); P(cx + 2, cy + 1, "redD"); P(cx - 1, cy - 2, "redD"); P(cx - 4, cy + 1, "red");
  if (!cut) P(cx + 3, cy - 1, "redD");
}

S("nyc-pizza-counter", 3, 1, function(){
  // A slice counter: pies under a glass case on white Formica with a red tile stripe. One pie is down a slice.
  R(2, 0, 44, 9, "stoneM"); R(2, 0, 44, 1, "stoneL");
  R(3, 1, 42, 7, "paper"); DI(3, 1, 42, 7, "waterL", 0); R(3, 1, 42, 1, "paper");
  R(3, 7, 42, 1, "stoneL");
  NYC9_PIE(10, 4, false); NYC9_PIE(24, 4, true); NYC9_PIE(38, 4, false);
  R(1, 9, 46, 1, "paper");
  R(1, 10, 46, 5, "paper"); R(1, 11, 46, 1, "red"); R(1, 12, 46, 1, "redD"); R(46, 10, 1, 5, "stoneL");
  for (var x = 4; x < 46; x += 6) R(x, 13, 1, 1, "stoneL");
  R(1, 14, 46, 1, "stoneM");
});

S("nyc-cctv-bank", 2, 1, function(a){
  // The guard's camera monitors: six small black-and-white CRTs on a steel rack, each on its own camera, one scrolling.
  var f = (a && a.frame) || 0;
  R(1, 0, 30, 15, "stoneD"); R(1, 0, 30, 1, "stoneM"); R(1, 7, 30, 1, "stoneM"); R(1, 14, 30, 1, "stoneM");
  for (var i = 0; i < 6; i++){
    var x = 2 + (i % 3) * 10, y = 1 + Math.floor(i / 3) * 7;
    R(x, y, 9, 6, "stoneM"); R(x, y, 9, 1, "stoneL"); R(x, y, 1, 6, "stoneL");
    R(x + 1, y + 1, 7, 4, "stoneD"); DI(x + 1, y + 1, 7, 4, "navyD", i & 1);
    if (i === 0){ line(x + 2, y + 4, x + 5, y + 1, "stoneL"); line(x + 4, y + 4, x + 7, y + 1, "stoneM"); }       // the escalators
    if (i === 1){ R(x + 2, y + 2, 2, 1, "stoneL"); R(x + 5, y + 3, 2, 1, "stoneL"); P(x + 6, y + 1, "stoneL"); }  // the tables
    if (i === 2){ R(x + 2, y + 1, 1, 3, "stoneL"); R(x + 4, y + 1, 1, 3, "stoneL"); R(x + 6, y + 1, 1, 3, "stoneL"); } // the payphones
    if (i === 3){ R(x + 3, y + 1, 3, 4, "stoneM"); P(x + 5, y + 3, "stoneL"); }                                   // a door
    if (i === 4){ line(x + 1, y + 4, x + 3, y + 2, "stoneM"); line(x + 7, y + 4, x + 5, y + 2, "stoneM"); R(x + 3, y + 2, 3, 1, "stoneL"); }
    if (i === 5){ R(x + 1, y + 1 + (f % 4), 7, 1, "stoneL"); }                                                     // rolling
    P(x + 7, y + 4, "paper"); P(x + 7, y + 5, "grassL");
  }
}, {anim:true});

S("nyc-subway-map", 3, 1, function(){
  // The 1998 MTA subway map in its steel wall frame: Manhattan up the middle with Central Park, Jersey grey to the west,
  // Queens and Brooklyn to the east, the lines in their colours, a red dot for You Are Here at Lexington and 53rd.
  R(1, 0, 46, 14, "stoneM"); R(1, 0, 46, 1, "stoneL"); R(1, 0, 1, 14, "stoneL"); R(46, 0, 1, 14, "stoneD"); R(1, 13, 46, 1, "stoneD");
  R(2, 1, 44, 12, "waterL");
  R(2, 1, 44, 2, "O"); for (var t = 4; t < 22; t += 2) P(t, 1, "paper"); P(36, 2, "paper"); P(38, 2, "paper"); P(40, 2, "paper");
  R(2, 3, 5, 10, "stoneL");                                                         // New Jersey
  R(30, 3, 16, 4, "paper"); R(33, 7, 13, 2, "paper"); R(28, 9, 18, 4, "paper");     // Queens and Brooklyn
  for (var y = 3; y <= 12; y++){
    var c = Math.round(13 + (12 - y) * 1.2);
    R(c - 3, y, 7, 1, "paper");                                                     // Manhattan
    if (y === 5 || y === 6) R(c - 2, y, 3, 1, "grassL");                            // Central Park
    P(c - 1, y, "red"); P(c + 2, y, "grassM");                                      // the 1/2/3 and the Lexington Avenue line
  }
  line(23, 6, 44, 5, "navy"); line(23, 7, 44, 7, "woodL");                          // the E and the F out to Queens
  line(16, 11, 42, 11, "gold");                                                     // the N and R to Brooklyn
  P(22, 6, "red"); P(22, 5, "redD");                                                // you are here
  R(39, 9, 6, 3, "paper"); R(40, 10, 4, 1, "stoneM");                               // the legend
});

S("nyc-magazine-rack", 2, 1, function(){
  // A stepped wooden magazine rack, covers face out on three tiers; a 2600 (black band, white cover) on the middle tier.
  R(1, 0, 2, 16, "woodD"); R(1, 0, 1, 16, "woodM"); R(29, 0, 2, 16, "woodD");
  var cols = ["red", "navy", "gold", "teal", "paper", "redD", "grassM", "woodL", "waterM", "stoneL"];
  [1, 6, 11].forEach(function(y, t){
    for (var i = 0; i < 5; i++){
      var x = 4 + i * 5, c = cols[(i + t * 3) % 10];
      if (t === 1 && i === 2){ R(x, y, 4, 4, "paper"); R(x, y, 4, 1, "O"); P(x + 1, y + 2, "red"); P(x + 2, y + 3, "O"); continue; }
      R(x, y, 4, 4, c); R(x, y, 4, 1, c === "paper" || c === "stoneL" || c === "gold" ? "red" : "paper"); P(x + 1, y + 2, "skin"); P(x + 2, y + 3, "O");
    }
    R(3, y + 4, 26, 1, "woodM"); R(3, y + 4, 26, 1, t === 2 ? "woodD" : "woodM");
  });
});

S("nyc-washer", 1, 1, function(a){
  // A coin-op front-loading washer: white enamel, a quarter slide on the control panel, the porthole with laundry turning.
  var f = (a && a.frame) || 0;
  R(2, 1, 12, 14, "paper"); R(12, 1, 2, 14, "stoneL"); R(2, 14, 12, 1, "stoneM");
  R(2, 1, 12, 3, "stoneL"); R(2, 1, 12, 1, "paper");
  R(3, 2, 4, 1, "stoneD"); P(4, 2, "gold"); P(5, 2, "gold");
  R(9, 2, 2, 1, "tealD"); P(11, 2, "red");
  for (var y = -4; y <= 4; y++) for (var x = -4; x <= 4; x++){
    var d = x * x + y * y;
    if (d > 20) continue;
    P(8 + x, 9 + y, d >= 13 ? "stoneM" : "waterM");
  }
  P(6, 7, "waterL"); P(7, 6, "waterL");
  ["red", "navy", "gold"].forEach(function(k, i){
    var ang = f * 0.9 + i * 2.1;
    P(8 + Math.round(Math.cos(ang) * 2), 9 + Math.round(Math.sin(ang) * 2), k);
  });
  P(12, 9, "stoneD");
}, {anim:true});

S("nyc-astor-kiosk", 2, 2, function(){
  // The cast-iron and glass subway kiosk at Astor Place (the 1985 copy of the 1904 IRT original): a curved green roof with
  // cresting, SUBWAY on the frieze, glazed sides on iron mullions, the doorway open onto the stairs, a granite curb.
  R(12, 2, 8, 1, "grassD"); P(12, 1, "grassD"); P(16, 0, "grassD"); P(16, 1, "grassD"); P(19, 1, "grassD");
  for (var y = 3; y <= 11; y++){
    var hw = Math.min(15, Math.round(4 + (y - 3) * 1.4));
    R(16 - hw, y, hw * 2, 1, "grassD"); R(16 - hw, y, Math.ceil(hw * 0.8), 1, "grassM");
    if (y > 4) for (var x = 16 - hw + 3; x < 16 + hw - 1; x += 5) P(x, y, "grassL");
  }
  R(1, 12, 30, 6, "grassD"); R(1, 12, 30, 1, "grassM");
  NYC9_TEXT("SUBWAY", 5, 13, "paper");
  P(1, 13, "gold"); P(30, 13, "gold");
  R(2, 18, 28, 11, "waterM"); DI(3, 19, 26, 4, "waterL", 0);
  R(2, 18, 28, 1, "grassD");
  [2, 7, 12, 19, 24, 29].forEach(function(x){ R(x, 18, 1, 11, "grassD"); });
  R(13, 19, 6, 10, "navyD"); R(14, 25, 4, 1, "stoneM"); R(14, 27, 4, 1, "stoneD"); P(13, 19, "gold");
  R(1, 29, 30, 3, "stoneM"); R(1, 29, 30, 1, "stoneL"); R(1, 31, 30, 1, "stoneD");
});

S("nyc-water-tank", 2, 3, function(){
  // A rooftop water tank: cedar staves bound with steel hoops under a conical roof, on a steel platform and four braced legs,
  // a ladder up the side.
  P(16, 1, "stoneD"); R(15, 2, 2, 1, "stoneD");
  for (var y = 3; y <= 12; y++){
    var hw = Math.min(15, Math.round(1 + (y - 3) * 1.5));
    R(16 - hw, y, hw * 2, 1, "woodD"); R(16 - hw, y, Math.max(1, hw - 2), 1, "woodM"); P(16 - hw, y, "woodL");
  }
  R(4, 13, 24, 18, "woodM");
  for (var x = 6; x < 25; x += 3) R(x, 13, 1, 18, "woodD");
  R(4, 13, 2, 18, "woodL"); R(25, 13, 3, 18, "woodD");
  [15, 20, 25, 29].forEach(function(hy){ R(3, hy, 26, 1, "stoneD"); P(3, hy, "stoneM"); });
  R(2, 31, 28, 2, "stoneD"); R(2, 31, 28, 1, "stoneM");
  R(12, 33, 1, 12, "stoneM"); R(19, 33, 1, 12, "stoneM");
  line(7, 34, 24, 44, "stoneM"); line(7, 44, 24, 34, "stoneM"); R(7, 39, 18, 1, "stoneD");
  R(5, 33, 2, 13, "stoneD"); R(5, 33, 1, 13, "stoneM"); R(25, 33, 2, 13, "stoneD");
  R(4, 46, 4, 1, "stoneD"); R(24, 46, 4, 1, "stoneD");
  R(28, 13, 1, 33, "stoneD"); R(30, 13, 1, 33, "stoneD");
  for (var r = 15; r < 46; r += 3) P(29, r, "stoneM");
});

S("nyc-crt-monitor", 1, 1, function(){
  // A beige 15-inch CRT on its swivel foot, a BBS menu up in ANSI colours.
  R(2, 1, 12, 10, "paper"); R(13, 1, 1, 10, "stoneL"); R(2, 10, 12, 1, "stoneL");
  R(3, 2, 10, 7, "stoneM");
  R(4, 3, 8, 5, "navyD");
  R(5, 4, 4, 1, "gold"); R(5, 5, 6, 1, "teal"); R(5, 6, 3, 1, "paper"); P(9, 6, "red");
  P(4, 3, "waterM");
  P(12, 9, "grassL");
  R(5, 11, 6, 1, "stoneL"); R(4, 12, 8, 2, "paper"); R(4, 13, 8, 1, "stoneL");
});

S("nyc-modem-rack", 1, 2, function(a){
  // The Closet's modem stack: a chrome wire shelf with eight external 28.8 modems, two to a shelf, their red lights blinking.
  var f = (a && a.frame) || 0;
  R(1, 1, 1, 31, "stoneM"); R(14, 1, 1, 31, "stoneD");
  [1, 9, 17, 25].forEach(function(y, s){
    for (var m = 0; m < 2; m++){
      var my = y + m * 3;
      R(3, my, 10, 3, "stoneD"); R(3, my, 10, 1, "stoneM");
      for (var led = 0; led < 5; led++) P(4 + led * 2, my + 1, ((led * 3 + m + s + f) % 4 === 0) ? "O" : "red");
      P(13, my + 1, "paper");
    }
    R(1, y + 6, 14, 1, "stoneL");
  });
}, {anim:true});

S("nyc-bunk-bed", 1, 2, function(){
  // A bunk seen from above, nose to the wall like furniture-bed: the top bunk with its pillow, a black T-shirt on the rumpled
  // blanket, posts at the corners, the ladder at the foot, the bottom bunk's red blanket showing down the right side.
  R(13, 4, 3, 26, "woodD"); R(14, 9, 1, 18, "red");
  R(1, 1, 13, 28, "woodM"); R(1, 1, 13, 1, "woodL"); R(1, 1, 1, 28, "woodL"); R(13, 1, 1, 28, "woodD");
  R(2, 2, 11, 26, "stoneL");
  R(3, 3, 9, 4, "paper"); R(3, 6, 9, 1, "stoneM");
  R(2, 8, 11, 19, "navy"); R(12, 8, 1, 19, "navyD"); DI(3, 10, 9, 3, "navyD", 0); R(2, 26, 11, 1, "navyD");
  R(5, 15, 4, 3, "O"); P(4, 15, "O"); P(9, 15, "O");
  R(1, 1, 2, 2, "woodD"); R(12, 1, 2, 2, "woodD"); R(1, 27, 2, 2, "woodD"); R(12, 27, 2, 2, "woodD");
  R(4, 29, 1, 3, "woodD"); R(9, 29, 1, 3, "woodD"); R(4, 30, 6, 1, "woodM");
});

S("nyc-clawfoot-tub", 2, 1, function(){
  // A white clawfoot tub against the wall, the shower curtain bunched at the head, a chrome spout at the foot.
  R(5, 4, 25, 1, "paper");
  R(4, 5, 27, 6, "paper"); X(4, 5); X(30, 5); X(4, 10); X(30, 10);
  R(6, 5, 23, 2, "stoneL");
  R(4, 9, 27, 1, "stoneL"); R(5, 11, 25, 1, "stoneL"); R(7, 12, 21, 1, "stoneM");
  R(28, 2, 2, 3, "stoneM"); P(27, 2, "stoneM"); P(28, 2, "stoneL");
  R(7, 13, 2, 2, "goldD"); P(6, 14, "goldD"); R(25, 13, 2, 2, "goldD"); P(27, 14, "goldD");
  R(1, 0, 6, 1, "stoneM");
  R(1, 1, 5, 11, "paper"); for (var x = 1; x < 6; x += 2) R(x, 1, 1, 11, "waterL");
  P(2, 12, "waterL"); P(4, 12, "paper");
});

S("nyc-pedestal-sink", 1, 1, function(){
  // A cracked pedestal sink under a mirrored medicine cabinet.
  R(4, 0, 8, 4, "stoneL"); R(5, 1, 6, 2, "waterL"); P(5, 1, "paper"); P(11, 2, "stoneD");
  P(5, 4, "stoneM"); P(10, 4, "stoneM");
  R(2, 5, 12, 3, "paper"); R(5, 5, 6, 1, "stoneL"); R(3, 8, 10, 1, "stoneL"); R(13, 5, 1, 3, "stoneL");
  line(9, 6, 11, 8, "stoneM");
  R(6, 9, 4, 5, "paper"); R(9, 9, 1, 5, "stoneL"); R(5, 14, 6, 1, "stoneL");
});
