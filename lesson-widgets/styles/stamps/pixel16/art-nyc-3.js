S("art-display-case", 1, 2, function(){
  R(2, 3, 12, 1, "stoneL"); R(2, 4, 12, 15, "stoneM"); R(2, 4, 1, 15, "stoneL"); R(13, 4, 1, 15, "stoneD");
  R(3, 5, 10, 12, "navy"); R(3, 10, 10, 1, "stoneL"); R(3, 16, 10, 1, "stoneD");
  P(5, 8, "gold"); R(7, 7, 3, 2, "gold"); P(7, 7, "paper"); P(11, 8, "red"); R(4, 13, 3, 2, "red"); P(4, 13, "paper"); R(9, 13, 3, 2, "gold"); P(10, 12, "goldD");
  P(4, 6, "paper"); P(4, 7, "paper"); P(5, 5, "paper"); P(11, 12, "paper");
  R(2, 18, 12, 1, "stoneD"); R(2, 19, 12, 11, "woodM"); R(2, 19, 1, 11, "woodL"); R(13, 19, 1, 11, "woodD");
  R(4, 21, 8, 7, "woodD"); R(5, 22, 6, 5, "woodM"); P(10, 24, "gold"); R(2, 29, 12, 1, "woodD");
});

S("art-painting", 2, 1, function(){
  R(2, 1, 28, 11, "goldD"); R(2, 1, 28, 1, "gold"); R(2, 1, 1, 11, "gold"); R(29, 2, 1, 10, "woodD");
  R(4, 3, 24, 7, "waterL"); R(8, 4, 5, 1, "paper"); R(19, 5, 6, 1, "paper");
  line(10, 7, 14, 4, "stoneM"); line(14, 4, 18, 7, "stoneD"); R(23, 4, 2, 2, "gold");
  R(4, 7, 24, 3, "grassM"); R(4, 9, 24, 1, "grassD"); R(9, 6, 2, 2, "grassD"); P(10, 5, "grassD"); DI(14, 8, 9, 1, "grassL", 0);
  R(4, 12, 24, 1, "stoneD");
});

S("art-wall-graffiti", 2, 1, function(){
  [["redD", 1], ["red", 0]].forEach(function(c){
    const k = c[0], o = c[1];
    R(3 + o, 2 + o, 2, 8, k); R(5 + o, 5 + o, 2, 2, k); R(7 + o, 3 + o, 2, 2, k); R(7 + o, 7 + o, 2, 3, k);
    R(11 + o, 2 + o, 6, 2, k); R(11 + o, 4 + o, 2, 4, k); R(15 + o, 4 + o, 2, 4, k); R(11 + o, 8 + o, 6, 2, k);
    R(19 + o, 2 + o, 6, 2, k); R(22 + o, 4 + o, 2, 2, k); R(20 + o, 6 + o, 2, 2, k); R(19 + o, 8 + o, 6, 2, k);
  });
  R(3, 11, 22, 1, "tealD"); R(13, 10, 1, 3, "red"); R(5, 10, 1, 2, "red"); R(24, 10, 1, 2, "redD");
  R(27, 2, 1, 3, "teal"); R(26, 3, 3, 1, "teal"); P(27, 3, "paper"); R(26, 7, 4, 3, "paper"); P(27, 8, "navy"); P(28, 8, "navy");
});

S("books-barrow", 3, 1, function(){
  const c = ["red", "navy", "teal", "gold", "paper", "redD", "tealD"];
  for (let i = 0; i < 13; i++){
    const x = 4 + i * 3, h = 3 + ((i * 7) % 3);
    R(x, 6 - h, 3, h, c[i % 7]); R(x + 2, 6 - h, 1, h, "woodD");
  }
  R(3, 6, 42, 1, "woodL"); R(3, 7, 42, 5, "woodM"); R(3, 12, 42, 1, "woodD"); R(44, 6, 1, 7, "woodD");
  R(4, 9, 38, 1, "woodD"); R(18, 8, 12, 3, "paper"); R(20, 9, 8, 1, "red");
  R(1, 8, 2, 2, "woodL"); R(7, 13, 5, 2, "stoneD"); R(8, 13, 3, 1, "stoneL"); R(36, 13, 5, 2, "stoneD"); R(37, 13, 3, 1, "stoneL");
});

S("books-return-bin", 1, 1, function(){
  R(2, 2, 12, 2, "navyD"); R(2, 2, 12, 1, "teal"); R(3, 4, 10, 10, "navy"); R(11, 4, 2, 10, "navyD"); R(3, 4, 1, 10, "teal");
  R(5, 5, 6, 1, "O"); R(7, 4, 3, 1, "paper"); R(5, 8, 6, 3, "paper"); R(6, 9, 4, 1, "red");
  R(3, 14, 10, 1, "stoneD");
});

S("clutter-blanket", 2, 1, function(){
  R(2, 3, 28, 11, "redD"); R(3, 4, 26, 9, "red"); R(3, 6, 26, 1, "gold"); R(3, 10, 26, 1, "gold"); DI(3, 8, 26, 1, "navy", 0);
  for (let x = 2; x < 30; x += 2){ P(x, 2, "paper"); P(x, 14, "paper"); }
  R(6, 7, 4, 3, "navy"); P(6, 7, "teal"); R(14, 7, 3, 3, "teal"); P(15, 8, "paper"); R(21, 7, 5, 2, "paper"); R(22, 7, 3, 2, "gold");
  DI(8, 11, 5, 2, "redD", 0);
}, {outline:false});

S("clutter-cat", 1, 1, function(){
  R(4, 8, 8, 6, "woodM"); R(5, 8, 3, 1, "woodL"); R(4, 10, 3, 4, "woodD"); P(8, 10, "woodD"); P(9, 9, "woodD"); P(5, 9, "woodD"); P(7, 11, "woodD");
  R(8, 3, 6, 5, "woodM"); R(8, 3, 6, 1, "woodL"); R(8, 2, 2, 1, "woodD"); R(12, 2, 2, 1, "woodD");
  P(9, 5, "gold"); P(12, 5, "gold"); P(10, 6, "skinS"); P(11, 6, "skinS"); P(10, 4, "woodD"); P(11, 4, "woodD");
  R(9, 12, 3, 3, "woodL"); P(9, 14, "paper"); P(11, 14, "paper");
  R(2, 11, 2, 3, "woodM"); R(3, 14, 3, 1, "woodD"); P(2, 11, "woodD");
});

S("clutter-shoes", 1, 1, function(){
  [[3, 2, "red"], [9, 3, "teal"]].forEach(function(s){
    const x = s[0], y = s[1];
    R(x, y, 5, 12, "stoneL"); R(x + 1, y + 1, 3, 6, "paper"); R(x + 1, y, 3, 1, "stoneM");
    R(x + 1, y + 7, 3, 4, "navyD"); R(x + 2, y + 4, 1, 2, s[2]); P(x + 1, y + 3, "stoneM"); P(x + 3, y + 3, "stoneM");
    R(x + 1, y + 11, 3, 1, "stoneD");
  });
});

S("fixture-curtain", 1, 1, function(){
  R(1, 1, 14, 1, "woodD"); P(1, 1, "gold"); P(14, 1, "gold");
  for (let i = 0; i < 4; i++){
    const x = 2 + i * 3;
    R(x, 2, 2, 13, "teal"); R(x + 2, 2, 1, 13, "tealD"); P(x + 1, 2, "goldD"); P(x, 5, "paper");
  }
  R(2, 14, 12, 1, "tealD"); R(2, 9, 12, 1, "tealD");
});

S("fixture-door-steel", 1, 1, function(){
  R(2, 1, 12, 15, "stoneD"); R(3, 2, 10, 13, "stoneM"); R(3, 2, 10, 1, "stoneL"); R(3, 2, 1, 13, "stoneL"); R(12, 3, 1, 12, "stoneD");
  R(5, 4, 6, 4, "O"); R(6, 5, 4, 2, "waterM"); P(6, 5, "waterL");
  R(4, 9, 4, 2, "red"); R(4, 10, 4, 1, "redD"); P(5, 9, "paper");
  R(10, 9, 1, 4, "stoneL"); P(10, 8, "goldD"); P(4, 13, "stoneD"); P(11, 13, "stoneD");
  R(3, 5, 1, 2, "stoneD"); R(3, 11, 1, 2, "stoneD"); R(2, 15, 12, 1, "stoneL");
});

S("fixture-extinguisher", 1, 1, function(){
  R(8, 1, 4, 1, "stoneM"); R(6, 2, 4, 2, "stoneD"); P(7, 2, "stoneL");
  R(5, 4, 6, 8, "red"); R(9, 4, 2, 8, "redD"); R(5, 4, 1, 8, "redD"); R(6, 4, 1, 8, "red");
  R(11, 3, 2, 1, "O"); R(12, 4, 1, 6, "O"); R(12, 10, 2, 1, "stoneD");
  R(6, 6, 3, 3, "paper"); R(7, 7, 1, 1, "O"); R(4, 5, 8, 1, "stoneD"); R(4, 10, 8, 1, "stoneD"); P(7, 3, "gold");
});

S("fixture-fireplace", 2, 1, function(){
  R(1, 2, 30, 2, "woodL"); R(1, 4, 30, 1, "woodD"); P(5, 1, "gold"); P(26, 1, "gold");
  R(2, 5, 28, 10, "stoneM"); R(2, 5, 28, 1, "stoneL"); R(2, 5, 1, 10, "stoneL"); R(29, 5, 1, 10, "stoneD");
  R(3, 8, 4, 1, "stoneD"); R(3, 11, 4, 1, "stoneD"); R(25, 8, 4, 1, "stoneD"); R(25, 11, 4, 1, "stoneD"); P(5, 9, "stoneD"); P(5, 12, "stoneD"); P(27, 9, "stoneD"); P(27, 12, "stoneD");
  R(8, 6, 16, 8, "O"); R(12, 11, 8, 3, "red"); R(14, 9, 4, 2, "red"); R(15, 7, 2, 2, "gold"); R(14, 12, 4, 2, "gold"); P(16, 10, "gold");
  R(11, 13, 10, 1, "woodD"); R(2, 14, 28, 1, "stoneL"); R(2, 14, 1, 1, "stoneM");
});

S("fixture-floor-medallion", 2, 2, function(){
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++){
    const dx = x - 15.5, dy = y - 15.5, d = Math.hypot(dx, dy);
    if (d > 14.5) continue;
    if (d > 13.5) P(x, y, "goldD");
    else if (d > 12.5) P(x, y, "gold");
    else if (d > 8.5) P(x, y, ((x >> 1) + (y >> 1)) % 2 ? "paper" : "stoneL");
    else if (d > 7.5) P(x, y, "navy");
    else if (d < 2) P(x, y, "gold");
    else if (Math.sqrt(Math.abs(dx)) + Math.sqrt(Math.abs(dy)) < 2.5) P(x, y, "red");
    else P(x, y, "stoneL");
  }
}, {outline:false});

S("fixture-glass-partition", 3, 1, function(){
  R(1, 2, 46, 1, "stoneL"); R(1, 3, 46, 1, "stoneM"); R(1, 13, 46, 2, "stoneD"); R(1, 13, 46, 1, "stoneM");
  [[3, 12], [17, 14], [33, 12]].forEach(function(p){
    const x = p[0], w = p[1];
    R(x, 4, w, 9, "waterL"); DI(x, 10, w, 3, "waterM", 0);
    line(x + 2, 11, x + 5, 6, "paper"); line(x + 4, 11, x + 6, 8, "paper");
  });
  [1, 15, 31, 45].forEach(function(x){ R(x, 2, 2, 13, "stoneM"); R(x, 2, 1, 13, "stoneL"); R(x + 1, 4, 1, 9, "stoneD"); });
});

S("fixture-rug", 3, 2, function(){
  R(3, 1, 42, 30, "redD"); R(5, 3, 38, 26, "gold"); R(6, 4, 36, 24, "navy"); R(8, 6, 32, 20, "red"); DI(8, 6, 32, 20, "redD", 0);
  for (let dy = -5; dy <= 5; dy++){
    const hw = 8 - Math.round(Math.abs(dy) * 1.4);
    R(24 - hw, 16 + dy, hw * 2, 1, "navy");
    if (hw > 3) R(24 - hw + 3, 16 + dy, (hw - 3) * 2, 1, "gold");
  }
  R(23, 15, 2, 2, "red");
  [[9, 7], [37, 7], [9, 22], [37, 22]].forEach(function(p){ R(p[0], p[1], 3, 3, "gold"); P(p[0] + 1, p[1] + 1, "redD"); });
  for (let y = 2; y < 30; y += 2){ P(1, y, "paper"); P(2, y, "paper"); P(45, y, "paper"); P(46, y, "paper"); }
}, {outline:false});

S("fixture-stairs-down", 2, 2, function(){
  const t = ["stoneL", "stoneL", "stoneM", "stoneM", "stoneD", "stoneD", "stoneD"];
  R(1, 1, 2, 29, "stoneL"); R(2, 1, 1, 29, "stoneM"); R(29, 1, 2, 29, "stoneM"); R(30, 1, 1, 29, "stoneD");
  for (let s = 0; s < 7; s++){
    const y = 2 + s * 4;
    R(3, y, 26, 2, t[s]); R(3, y + 2, 26, 2, s < 3 ? "stoneM" : "stoneD");
    if (s < 4) R(3, y, 26, 1, "gold");
    if (s > 3) DI(3, y, 26, 4, "O", 1);
  }
  R(3, 30, 26, 1, "O");
});

S("fixture-vending-machine", 1, 2, function(){
  R(2, 1, 12, 28, "red"); R(12, 1, 2, 28, "redD"); R(2, 1, 1, 28, "paper");
  R(3, 2, 9, 4, "paper"); R(5, 3, 5, 2, "red"); P(5, 3, "gold");
  R(3, 7, 7, 12, "O");
  [[8, "teal"], [11, "gold"], [14, "navy"], [17, "paper"]].forEach(function(r){
    R(4, r[0], 5, 2, r[1]); P(5, r[0], "paper"); R(4, r[0] + 2, 5, 1, "stoneM");
  });
  R(10, 7, 2, 1, "paper"); P(11, 9, "stoneL"); P(11, 11, "stoneL"); P(11, 13, "stoneL"); R(10, 15, 2, 2, "O"); P(11, 15, "gold"); R(10, 18, 2, 2, "stoneM");
  R(3, 22, 10, 5, "O"); R(4, 23, 8, 3, "stoneD"); R(4, 23, 8, 1, "stoneM");
  R(3, 29, 10, 1, "stoneD");
});
