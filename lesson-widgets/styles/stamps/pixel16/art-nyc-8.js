/* art-subway.js: stamps for the Lexington Av-53 St / 51 St station (NYC 1998), pixel16 kit, 16 px tiles.
   New ids and their stamps.json entries ([w, h, solid]):
     nyc-subway-stair [2,2,0]   nyc-token-booth [3,2,1]   nyc-map-lit [2,1,1]
     nyc-sign-6-downtown [3,1,0]   nyc-sign-6-uptown [3,1,0]   nyc-sign-ef [4,1,0]   nyc-sign-exit-53 [3,1,0]
     nyc-guide-h nyc-guide-v nyc-guide-ne nyc-guide-nw nyc-guide-se nyc-guide-sw nyc-guide-tn nyc-guide-ts [1,1,0]
   The two helpers below are file-level function declarations used by the stamps in this file only. */

/* 3 x 5 capitals and digits, white on the black signs. Space advances 2 px, a glyph 4 px. */
function NYC_SUBWAY_TEXT(s, x, y, k){
  var F = {
    A: [".#.", "#.#", "###", "#.#", "#.#"], B: ["##.", "#.#", "##.", "#.#", "##."], D: ["##.", "#.#", "#.#", "#.#", "##."],
    E: ["###", "#..", "##.", "#..", "###"], F: ["###", "#..", "##.", "#..", "#.."], H: ["#.#", "#.#", "###", "#.#", "#.#"],
    I: ["###", ".#.", ".#.", ".#.", "###"], K: ["#.#", "#.#", "##.", "#.#", "#.#"], L: ["#..", "#..", "#..", "#..", "###"],
    N: ["##.", "#.#", "#.#", "#.#", "#.#"], O: [".#.", "#.#", "#.#", "#.#", ".#."], P: ["##.", "#.#", "##.", "#..", "#.."],
    Q: [".#.", "#.#", "#.#", "##.", ".##"], R: ["##.", "#.#", "##.", "#.#", "#.#"], S: [".##", "#..", ".#.", "..#", "##."],
    T: ["###", ".#.", ".#.", ".#.", ".#."], U: ["#.#", "#.#", "#.#", "#.#", "###"], W: ["#.#", "#.#", "###", "###", "#.#"],
    X: ["#.#", "#.#", ".#.", "#.#", "#.#"], Y: ["#.#", "#.#", ".#.", ".#.", ".#."],
    "3": ["##.", "..#", ".#.", "..#", "##."], "5": ["###", "#..", "##.", "..#", "##."], "6": [".##", "#..", "##.", "#.#", ".#."],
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

/* A route bullet: a 7 px disc in the line's colour with its letter or digit in white, centred on (cx, cy). */
function NYC_SUBWAY_BULLET(cx, cy, k, ch){
  for (var y = -3; y <= 3; y++) for (var x = -3; x <= 3; x++) if (x * x + y * y <= 11) P(cx + x, cy + y, k);
  NYC_SUBWAY_TEXT(ch, cx - 1, cy - 2, "paper");
}

S("nyc-subway-stair", 2, 2, function(){
  // A 1998 street entrance to the subway, seen from the sidewalk at the head of the stair: green-painted iron railing on three
  // sides standing on granite parapets, two green globes on posts at the open (south) corners, treads going down to the north,
  // and a white-on-black SUBWAY plate on the back rail. Placed on the row under a north wall it reads as the way up to the street.
  // granite parapets either side of the well
  R(0, 9, 4, 23, "stoneM"); R(0, 9, 1, 23, "stoneL"); R(3, 9, 1, 23, "stoneD");
  R(28, 9, 4, 23, "stoneM"); R(28, 9, 1, 23, "stoneL"); R(31, 9, 1, 23, "stoneD");
  // the well: dark at the foot of the flight, treads stepping down (and darker) away from the open end, worn pale down the middle
  R(4, 9, 24, 23, "stoneD"); R(27, 9, 1, 23, "stoneL");
  R(5, 9, 22, 2, "navyD");
  var tread = ["stoneL", "stoneL", "stoneM", "stoneM", "stoneD"], lip = ["paper", "paper", "stoneL", "stoneL", "stoneM"];
  for (var s = 0; s < 5; s++){
    var t = 27 - 4 * s;                                        // s = 0 is the top step, at the open south end
    R(5, t, 22, 4, tread[s]); R(5, t, 22, 1, lip[s]); R(5, t + 3, 22, 1, s === 0 ? "stoneM" : "stoneD");
    DI(11, t + 1, 10, 2, s < 2 ? "paper" : "stoneL", s & 1);
  }
  R(4, 31, 24, 1, "stoneM");                                   // the kerb at the head of the stair
  // the back rail: top rail, pickets, bottom rail, granite coping
  R(0, 0, 32, 1, "grassM"); R(0, 1, 32, 1, "grassD"); R(0, 7, 32, 1, "grassD"); R(0, 8, 32, 1, "stoneM");
  for (var x = 0; x < 32; x += 3) R(x, 1, 1, 7, "grassD");
  // the side rails on the parapets, with their posts
  [1, 29].forEach(function(rx){
    R(rx, 0, 2, 31, "grassD"); R(rx, 0, 1, 31, "grassM");
    [9, 24].forEach(function(py){ R(rx - 1, py, 4, 2, "grassD"); P(rx - 1, py, "grassM"); });
  });
  // SUBWAY, white on black, on a plate bolted to the back rail
  R(3, 1, 27, 9, "stoneL"); R(4, 2, 25, 7, "O");
  NYC_SUBWAY_TEXT("SUBWAY", 5, 3, "paper");
  // the two globes on their posts at the front corners
  [2, 29].forEach(function(cx){
    R(cx - 1, 22, 3, 8, "grassD"); P(cx - 1, 23, "grassM"); P(cx - 1, 26, "grassM");
    R(cx - 2, 30, 5, 2, "grassD"); R(cx - 2, 30, 5, 1, "grassM");
    R(cx - 1, 20, 3, 2, "grassD"); P(cx - 1, 20, "grassM");
    R(cx - 1, 13, 3, 1, "grassL"); R(cx - 2, 14, 5, 5, "grassL"); R(cx - 1, 19, 3, 1, "grassM");
    R(cx + 1, 15, 1, 4, "grassM"); P(cx + 2, 16, "grassD"); P(cx + 2, 17, "grassD");
    P(cx - 1, 14, "paper"); P(cx - 2, 15, "paper"); P(cx, 15, "paper");
    P(cx, 12, "grassD");
  });
});

S("nyc-token-booth", 3, 2, function(){
  // The token booth on the fare line, seen from the paid side behind it: a stainless box glazed all round under a lit TOKENS sign,
  // token trays and gold MetroCards on the counter inside, a desk fan and a taped notice, and the back door standing open in the
  // middle of the south face; the clerk stands on the tile just below it. The money window and its brass tray face north, onto
  // the free side, where the customers queue.
  // the sign box on the roof, on two stainless brackets
  R(11, 0, 27, 9, "stoneD"); R(11, 0, 27, 1, "stoneM"); R(12, 1, 25, 7, "O");
  NYC_SUBWAY_TEXT("TOKENS", 13, 2, "paper");
  R(15, 9, 2, 1, "stoneD"); R(32, 9, 2, 1, "stoneD");
  // the flat stainless roof
  R(1, 10, 46, 4, "stoneL"); R(1, 10, 46, 1, "paper"); R(1, 13, 46, 1, "stoneM"); R(46, 10, 1, 4, "stoneM");
  // the glass band, sky in the top of it, stainless mullions
  R(1, 14, 46, 9, "waterM"); DI(2, 14, 44, 3, "waterL", 0);
  [1, 16, 31, 46].forEach(function(x){ R(x, 14, 1, 9, "stoneM"); });
  R(1, 14, 1, 9, "stoneL");
  // inside, left: the counter, token trays and a stack of gold MetroCards
  R(2, 20, 14, 2, "stoneD"); R(2, 20, 14, 1, "stoneM");
  R(3, 18, 6, 2, "goldD"); P(4, 18, "gold"); P(6, 18, "gold"); P(8, 18, "gold");
  R(10, 18, 4, 2, "gold"); R(10, 19, 4, 1, "navy");
  P(3, 15, "paper"); P(4, 16, "paper"); P(5, 15, "waterL");
  // inside, right: the counter, a desk fan, a notice taped to the glass
  R(32, 20, 14, 2, "stoneD"); R(32, 20, 14, 1, "stoneM");
  R(35, 16, 4, 4, "stoneD"); R(36, 17, 2, 2, "stoneL"); R(36, 20, 2, 1, "stoneD");
  R(41, 15, 4, 4, "paper"); R(41, 16, 4, 1, "red"); R(42, 18, 2, 1, "stoneM");
  P(33, 15, "paper"); P(34, 16, "waterL");
  // the stainless lower panels, brushed, a vent grille on the left
  R(1, 23, 46, 8, "stoneM"); R(1, 23, 46, 1, "stoneL"); R(2, 26, 44, 1, "stoneL"); R(2, 29, 44, 1, "stoneD");
  for (var x = 4; x < 13; x += 2) R(x, 24, 1, 4, "stoneD");
  R(1, 31, 46, 1, "stoneD");
  // the open back door: lamplight and the clerk's stool inside, the door leaf folded back on the right
  R(17, 14, 1, 18, "stoneD"); R(30, 14, 1, 18, "stoneD");
  R(18, 14, 12, 18, "navyD");
  R(19, 15, 10, 2, "gold"); DI(19, 17, 10, 2, "goldD", 0);
  R(21, 23, 6, 1, "woodM"); R(21, 23, 6, 1, "woodL"); R(23, 24, 2, 6, "stoneD"); R(21, 29, 6, 1, "stoneD");
  R(31, 15, 2, 16, "stoneL"); R(32, 15, 1, 16, "stoneM"); P(31, 23, "gold");
});

S("nyc-map-lit", 2, 1, function(){
  // The illuminated subway map by the token booth: a stainless case on two legs, the backlit map glowing through its glass,
  // Manhattan between its two rivers, the routes in their colours, a red YOU ARE HERE dot on Lexington at 51st.
  R(5, 12, 2, 3, "stoneD"); R(25, 12, 2, 3, "stoneD"); R(3, 14, 6, 1, "stoneD"); R(23, 14, 6, 1, "stoneD");
  R(2, 0, 28, 12, "stoneM"); R(2, 0, 28, 1, "stoneL"); R(2, 0, 1, 12, "stoneL"); R(29, 0, 1, 12, "stoneD"); R(2, 11, 28, 1, "stoneD");
  R(3, 1, 26, 2, "O"); for (var x = 5; x < 27; x += 2) P(x, 2, "paper");
  R(3, 3, 26, 8, "paper");
  R(3, 3, 4, 8, "waterL"); R(25, 3, 4, 8, "waterL");                     // the Hudson and the East River
  R(7, 3, 18, 8, "paper"); DI(7, 3, 18, 8, "gold", 0); R(9, 4, 14, 6, "paper");
  line(15, 3, 15, 10, "grassM"); line(16, 3, 16, 10, "grassM");          // the Lexington Avenue line
  line(12, 3, 12, 10, "red"); line(19, 3, 18, 10, "goldD");
  line(8, 6, 24, 5, "navy");                                              // the E and F under 53rd
  P(16, 6, "red"); P(15, 6, "red"); P(16, 5, "paper"); P(15, 7, "redD");
  P(2, 4, "gold"); P(29, 4, "gold");
});

/* Overhead hanging signs: black band, white letters, route bullets, on two rods from the ceiling. Walk-over. */
S("nyc-sign-6-downtown", 3, 1, function(){
  R(8, 0, 1, 2, "stoneD"); R(39, 0, 1, 2, "stoneD");
  R(1, 2, 46, 14, "O"); R(1, 2, 46, 1, "stoneM");
  NYC_SUBWAY_BULLET(6, 9, "grassM", "6");
  NYC_SUBWAY_TEXT("DOWNTOWN", 12, 4, "paper");
  NYC_SUBWAY_TEXT("ASTOR PL", 12, 10, "stoneL");
});

S("nyc-sign-6-uptown", 3, 1, function(){
  R(8, 0, 1, 2, "stoneD"); R(39, 0, 1, 2, "stoneD");
  R(1, 2, 46, 14, "O"); R(1, 2, 46, 1, "stoneM");
  NYC_SUBWAY_BULLET(6, 9, "grassM", "6");
  NYC_SUBWAY_TEXT("UPTOWN", 12, 4, "paper");
  NYC_SUBWAY_TEXT("THE BRONX", 12, 10, "stoneL");
});

S("nyc-sign-ef", 4, 1, function(){
  R(10, 0, 1, 2, "stoneD"); R(53, 0, 1, 2, "stoneD");
  R(1, 2, 62, 14, "O"); R(1, 2, 62, 1, "stoneM");
  NYC_SUBWAY_BULLET(6, 9, "navy", "E");
  NYC_SUBWAY_BULLET(15, 9, "woodL", "F");
  NYC_SUBWAY_TEXT("QUEENS", 21, 4, "paper");
  NYC_SUBWAY_TEXT("DOWNTOWN", 21, 10, "stoneL");
});

S("nyc-sign-exit-53", 3, 1, function(){
  R(8, 0, 1, 2, "stoneD"); R(39, 0, 1, 2, "stoneD");
  R(1, 2, 46, 14, "O"); R(1, 2, 46, 1, "stoneM");
  NYC_SUBWAY_TEXT("EXIT", 3, 4, "red");
  NYC_SUBWAY_TEXT("53 ST & LEX", 3, 10, "paper");
  R(44, 6, 1, 7, "paper"); R(43, 7, 3, 1, "paper"); R(42, 8, 5, 1, "paper");   // an arrow pointing up, to the street
});

/* The green guide line painted on the floor, the 6's colour, one tile per piece. The name says which sides it runs to:
   h (west-east), v (north-south), ne nw se sw (corners), tn (west-east with a branch north), ts (west-east with a branch south). */
function NYC_SUBWAY_GUIDE(d){
  if (d.indexOf("n") >= 0){ R(6, 0, 4, 10, "grassM"); R(6, 0, 1, 10, "grassL"); R(9, 0, 1, 10, "grassD"); }
  if (d.indexOf("s") >= 0){ R(6, 6, 4, 10, "grassM"); R(6, 6, 1, 10, "grassL"); R(9, 6, 1, 10, "grassD"); }
  if (d.indexOf("e") >= 0){ R(6, 6, 10, 4, "grassM"); R(6, 6, 10, 1, "grassL"); R(6, 9, 10, 1, "grassD"); }
  if (d.indexOf("w") >= 0){ R(0, 6, 10, 4, "grassM"); R(0, 6, 10, 1, "grassL"); R(0, 9, 10, 1, "grassD"); }
  R(7, 7, 2, 2, "grassM");
  if (d === "ew"){ P(3, 8, "grassL"); P(12, 7, "grassD"); }
  if (d === "ns"){ P(7, 3, "grassL"); P(8, 12, "grassD"); }
}
S("nyc-guide-h", 1, 1, function(){ NYC_SUBWAY_GUIDE("ew"); }, {outline:false});
S("nyc-guide-v", 1, 1, function(){ NYC_SUBWAY_GUIDE("ns"); }, {outline:false});
S("nyc-guide-ne", 1, 1, function(){ NYC_SUBWAY_GUIDE("ne"); }, {outline:false});
S("nyc-guide-nw", 1, 1, function(){ NYC_SUBWAY_GUIDE("nw"); }, {outline:false});
S("nyc-guide-se", 1, 1, function(){ NYC_SUBWAY_GUIDE("se"); }, {outline:false});
S("nyc-guide-sw", 1, 1, function(){ NYC_SUBWAY_GUIDE("sw"); }, {outline:false});
S("nyc-guide-tn", 1, 1, function(){ NYC_SUBWAY_GUIDE("new"); }, {outline:false});
S("nyc-guide-ts", 1, 1, function(){ NYC_SUBWAY_GUIDE("sew"); }, {outline:false});
