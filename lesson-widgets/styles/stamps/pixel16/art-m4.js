S("street-crosswalk", 2, 1, function(){
  R(0, 0, 32, 16, "stoneD");
  for (let y = 0; y < 16; y++) for (let x = 0; x < 32; x++) if (hash(x, y, 7) < 0.08) P(x, y, "stoneM");
  [2, 10, 18, 26].forEach(function(x){
    R(x, 1, 4, 14, "paper"); R(x + 3, 1, 1, 14, "stoneL");
    for (let y = 1; y < 15; y++) if (hash(x, y, 3) < 0.12) P(x + 1, y, "stoneL");
  });
}, {outline:false});

S("street-bike-share", 1, 1, function(){
  R(1, 14, 14, 1, "stoneD");
  [4, 12].forEach(function(cx){
    R(cx - 1, 7, 3, 1, "stoneD"); R(cx - 1, 13, 3, 1, "stoneD"); R(cx - 3, 9, 1, 3, "stoneD"); R(cx + 3, 9, 1, 3, "stoneD");
    P(cx - 2, 8, "stoneD"); P(cx + 2, 8, "stoneD"); P(cx - 2, 12, "stoneD"); P(cx + 2, 12, "stoneD");
    P(cx, 10, "stoneL");
  });
  line(4, 10, 8, 10, "waterM"); line(8, 10, 7, 5, "waterM"); line(7, 6, 11, 6, "waterM"); line(8, 10, 11, 6, "waterM"); line(11, 6, 12, 10, "waterM");
  R(5, 4, 4, 1, "navyD"); R(10, 4, 4, 1, "navyD"); P(11, 5, "stoneD");
  R(2, 14, 2, 1, "red"); P(2, 13, "red");
});

S("fixture-mat-1", 1, 1, function(){
  R(1, 3, 14, 10, "woodD"); R(1, 3, 14, 1, "woodM"); X(1, 3); X(14, 3); X(1, 12); X(14, 12);
  R(3, 5, 10, 6, "navy"); DI(3, 5, 10, 6, "navyD", 0);
  for (var x = 5; x < 8; x += 3) R(x, 7, 2, 2, "paper");
}, {outline:false});

S("fixture-mat-3", 3, 1, function(){
  R(1, 3, 46, 10, "woodD"); R(1, 3, 46, 1, "woodM"); X(1, 3); X(46, 3); X(1, 12); X(46, 12);
  R(3, 5, 42, 6, "navy"); DI(3, 5, 42, 6, "navyD", 0);
  for (var x = 8; x < 40; x += 3) R(x, 7, 2, 2, "paper");
}, {outline:false});

S("fixture-mat-v", 1, 2, function(){
  R(3, 1, 10, 30, "woodD"); R(3, 1, 1, 30, "woodM"); X(3, 1); X(12, 1); X(3, 30); X(12, 30);
  R(5, 3, 6, 26, "navy"); DI(5, 3, 6, 26, "navyD", 0);
  for (var y = 8; y < 24; y += 3) R(7, y, 2, 2, "paper");
}, {outline:false});

S("fixture-mat-v3", 1, 3, function(){
  R(3, 1, 10, 46, "woodD"); R(3, 1, 1, 46, "woodM"); X(3, 1); X(12, 1); X(3, 46); X(12, 46);
  R(5, 3, 6, 42, "navy"); DI(5, 3, 6, 42, "navyD", 0);
  for (var y = 8; y < 40; y += 3) R(7, y, 2, 2, "paper");
}, {outline:false});

S("street-scooter", 1, 1, function(){
  [2, 11].forEach(function(x){ R(x + 1, 11, 2, 4, "navyD"); R(x, 12, 4, 2, "navyD"); R(x + 1, 12, 2, 2, "stoneM"); P(x + 1, 12, "stoneL"); });
  R(2, 10, 3, 1, "stoneD"); P(2, 10, "red");
  R(4, 10, 8, 1, "stoneD"); R(4, 11, 8, 1, "teal"); P(11, 11, "tealD");
  line(12, 11, 10, 3, "stoneD"); P(10, 4, "stoneM"); P(11, 5, "paper");
  R(8, 2, 5, 1, "stoneD"); P(8, 2, "navyD"); P(12, 2, "navyD");
  P(8, 12, "stoneD"); P(7, 13, "stoneD"); P(7, 14, "stoneD");
});

S("street-lamp-led", 1, 1, function(){
  R(4, 2, 5, 1, "stoneM"); P(4, 2, "stoneL");
  R(8, 1, 6, 2, "stoneM"); R(8, 1, 6, 1, "stoneL"); R(13, 1, 1, 2, "stoneD"); R(9, 3, 4, 1, "paper"); P(12, 3, "gold");
  R(4, 3, 2, 10, "stoneM"); R(4, 3, 1, 10, "stoneL");
  P(6, 5, "stoneD"); P(6, 10, "stoneD"); R(7, 5, 3, 6, "red"); R(9, 5, 1, 6, "redD"); P(8, 7, "paper"); P(8, 8, "paper");
  R(3, 13, 4, 2, "stoneD"); R(3, 13, 4, 1, "stoneM");
});

S("nature-tree-planted", 1, 1, function(){
  R(2, 11, 12, 4, "stoneM"); R(2, 11, 12, 1, "stoneL"); R(3, 12, 10, 2, "stoneD");
  for (let x = 4; x < 13; x += 2) R(x, 12, 1, 2, "stoneM");
  R(6, 12, 4, 2, "woodD"); R(7, 7, 2, 6, "woodM"); R(8, 7, 1, 6, "woodD");
  R(10, 8, 1, 5, "woodL"); P(9, 10, "woodD");
  for (let y = 1; y < 9; y++) for (let x = 3; x < 13; x++){
    const dx = x - 7.5, dy = y - 4.5;
    if (dx * dx + dy * dy > 18) continue;
    const lit = -(dx + dy) / 5, b = bayer(x, y);
    P(x, y, lit > 0.25 + b * 0.6 ? "grassL" : (lit < -0.3 - b * 0.5 ? "grassD" : "grassM"));
  }
});

S("nature-grass-strip", 2, 1, function(){
  R(0, 3, 32, 1, "stoneL"); R(0, 12, 32, 1, "stoneM");
  for (let y = 4; y < 12; y++) for (let x = 0; x < 32; x++)
    P(x, y, hash(x, y, 5) < 0.1 ? "grassD" : ((y >> 2) & 1 ? "grassL" : "grassM"));
  [[5, 6], [17, 9], [26, 7]].forEach(function(c, i){
    const x = c[0], y = c[1], k = y < 8 ? "grassD" : "grassL";
    P(x - 1, y, k); P(x + 1, y, k); P(x, y - 1, k); P(x, y + 1, k);
    if (i !== 1) P(x, y - 2, "paper");
  });
}, {outline:false});

S("sculpture-alchemist", 1, 2, function(){
  const M = ["....####....", "...######...", "...######...", "...######...", "....####....",
    "..########..", ".##########.", "##.######.##", "##.######.##", "############", "############",
    ".#.######.#.", "...######...", "...##..##...", "...##..##...", ".####..####.",
    "############", "############", "############"];
  M.forEach(function(r, j){
    for (let i = 0; i < 12; i++){
      if (r[i] !== "#") continue;
      const x = 2 + i, y = 2 + j, up = j === 0 || M[j - 1][i] !== "#";
      if (up || r[i - 1] !== "#") P(x, y, "paper");
      else if (r[i + 1] !== "#") P(x, y, "stoneM");
      else if (hash(x, y, 3) > 0.22) P(x, y, (x * 2 + y) % 5 ? "stoneL" : "stoneM");
    }
  });
  R(2, 21, 12, 8, "stoneM"); R(2, 21, 12, 1, "stoneL"); R(2, 22, 1, 7, "stoneL"); R(13, 22, 1, 7, "stoneD");
  R(2, 29, 12, 1, "stoneD"); R(6, 25, 4, 1, "navyD");
});

S("sculpture-grande-voile", 3, 3, function(){
  R(2, 32, 44, 14, "stoneL"); R(2, 32, 44, 1, "stoneM"); R(2, 45, 44, 1, "stoneD");
  for (let r = 0; r < 3; r++){ R(2, 36 + r * 4, 44, 1, "stoneM"); for (let x = 5 + (r & 1) * 4; x < 46; x += 8) R(x, 33 + r * 4, 1, 3, "stoneM"); }
  DI(12, 43, 33, 2, "stoneM", 1);
  for (let y = 2; y < 43; y++) for (let x = 2; x < 46; x++){
    let k = null;
    if (y >= 6){ const l = 41 - 15 * Math.sqrt((y - 6) / 36), r = 41 + 3 * (y - 6) / 36;
      if (x >= l && x <= r && ((x - 35) / 4.5) ** 2 + ((y - 42) / 9) ** 2 >= 1) k = x - l < 1.5 ? "stoneM" : (bayer(x, y) < 0.45 - (x - l) / 16 ? "stoneD" : "navyD"); }
    const h = (y - 12) * 5 / 22;
    if (y >= 12 && y <= 34 && Math.abs(x - 26) <= h) k = x - (26 - h) < 1 ? "stoneD" : "O";
    const l = 14 - (y - 2) / 5, r = 14 + 16 * Math.sqrt((y - 2) / 40);
    if (x >= l && x <= r && ((x - 19) / 6) ** 2 + ((y - 42) / 11) ** 2 >= 1)
      k = x - l < 1.5 ? "stoneM" : (r - x < 1 ? "O" : (bayer(x, y) < 0.5 - (x - l) / 14 ? "stoneD" : "navyD"));
    if (k) P(x, y, k);
  }
});

S("water-swan-boat", 2, 1, function(a){
  const d = a.frame;
  R(12, 8 + d, 18, 1, "grassL"); R(12, 9 + d, 18, 2, "grassM"); R(12, 11 + d, 17, 1, "grassD"); R(29, 9 + d, 1, 2, "grassD");
  R(14, 10 + d, 14, 1, "goldD");
  R(15, 6 + d, 5, 2, "woodL"); R(15, 7 + d, 5, 1, "woodM"); R(22, 6 + d, 5, 2, "woodL"); R(22, 7 + d, 5, 1, "woodM");
  R(23, 3 + d, 3, 2, "gold"); R(23, 4 + d, 3, 1, "red"); R(22, 5 + d, 5, 1, "goldD");
  R(3, 7 + d, 10, 4, "paper"); R(2, 8 + d, 1, 2, "paper"); R(3, 11 + d, 10, 1, "stoneL"); R(12, 8 + d, 1, 3, "stoneL");
  R(8, 5 + d, 5, 2, "paper"); R(10, 4 + d, 4, 1, "paper"); R(12, 3 + d, 2, 1, "paper");
  P(9, 6 + d, "stoneL"); P(11, 5 + d, "stoneL"); P(13, 4 + d, "stoneL");
  R(5, 3 + d, 2, 4, "paper"); R(4, 1 + d, 3, 2, "paper"); P(6, 3 + d, "stoneL"); R(2, 2 + d, 2, 1, "gold"); P(5, 1 + d, "navyD");
  R(2, 12, 28, 1, "navy"); R(1, 13, 30, 2, "waterM");
  [4, 13, 22].forEach(function(x){ R(x + d * 2, 13, 3, 1, "waterL"); P(x + 5 - d, 14, "waterL"); });
}, {anim:true});

S("boat-rowing", 2, 1, function(a){
  const d = a.frame;
  for (let x = 3; x < 29; x++){
    const t = x < 5 ? 5 : x < 7 ? 6 : x < 24 ? 7 : x < 26 ? 6 : x < 28 ? 5 : 4;
    const b = x < 4 ? 9 : x < 5 ? 10 : x < 23 ? 11 : x < 25 ? 10 : x < 26 ? 9 : x < 27 ? 8 : x < 28 ? 7 : 5;
    R(x, t + d, 1, b - t + 1, "woodM"); P(x, t + d, "woodL"); P(x, b + d, "woodD");
    if (t < 9 && b > 9) P(x, 9 + d, "woodD");
  }
  R(9, 5 + d, 12, 1, "woodD"); R(6, 6 + d, 15, 1, "woodL"); R(20, 5 + d, 5, 2, "woodL"); R(20, 6 + d, 5, 1, "woodM");
  P(12, 6 + d, "stoneM"); R(21, 8 + d, 2, 1, "paper");
  R(2, 12, 28, 1, "navy"); R(1, 13, 30, 2, "waterM"); DI(6, 13, 18, 1, "woodD", d);
  R(3 + d, 14, 3, 1, "waterL"); R(25 - d, 13, 4, 1, "waterL"); P(14 + d * 2, 14, "waterL");
}, {anim:true});
