S("food-bread-rack", 2, 1, function(){
  R(2, 1, 28, 14, "stoneD");
  R(2, 1, 28, 1, "stoneL"); R(2, 2, 2, 13, "stoneM"); R(2, 2, 1, 13, "stoneL"); R(28, 2, 2, 13, "stoneM"); R(29, 2, 1, 13, "stoneD");
  R(4, 7, 24, 1, "stoneL"); R(4, 8, 24, 1, "stoneM"); R(4, 13, 24, 1, "stoneL"); R(4, 14, 24, 1, "stoneM");
  R(5, 4, 6, 3, "gold"); R(5, 6, 6, 1, "goldD"); P(6, 4, "paper"); P(8, 5, "goldD");
  R(13, 3, 13, 2, "gold"); R(13, 4, 13, 1, "goldD"); R(13, 5, 13, 2, "gold"); R(13, 6, 13, 1, "goldD");
  [15, 18, 21, 24].forEach(function(x){ P(x, 3, "woodL"); P(x, 5, "woodL"); });
  R(5, 9, 8, 4, "paper"); R(5, 9, 8, 1, "stoneL"); R(5, 12, 8, 1, "stoneL"); R(7, 10, 4, 1, "stoneM"); P(12, 9, "red");
  [15, 19, 23].forEach(function(x){ R(x, 10, 4, 3, "gold"); R(x, 12, 4, 1, "goldD"); P(x + 1, 10, "woodL"); });
});

S("food-counter", 3, 1, function(){
  R(1, 3, 46, 4, "stoneL"); R(1, 3, 46, 1, "paper"); R(1, 7, 46, 1, "stoneD");
  R(2, 8, 44, 6, "tealD"); R(2, 14, 44, 1, "stoneD");
  [4, 18, 32].forEach(function(x){ R(x, 9, 12, 4, "teal"); R(x + 11, 9, 1, 4, "tealD"); R(x, 12, 12, 1, "tealD"); P(x, 9, "paper"); });
  R(8, 3, 8, 3, "stoneM"); R(8, 5, 8, 1, "stoneD"); R(9, 1, 6, 2, "stoneD"); R(10, 1, 4, 1, "grassL"); DI(9, 4, 6, 1, "paper", 0);
  R(22, 2, 3, 4, "stoneM"); R(22, 2, 3, 1, "stoneL"); R(23, 3, 1, 2, "paper");
  R(34, 1, 7, 1, "paper"); R(33, 2, 9, 3, "stoneL"); R(35, 3, 5, 2, "woodM"); R(35, 3, 5, 1, "red"); P(34, 2, "paper"); R(33, 5, 9, 1, "stoneM");
});

S("food-microwave-stand", 2, 1, function(){
  R(3, 1, 26, 8, "stoneL"); R(3, 1, 26, 1, "paper"); R(3, 8, 26, 1, "stoneD"); R(28, 1, 1, 8, "stoneD");
  R(4, 2, 16, 6, "stoneD"); R(5, 3, 14, 4, "navyD"); line(6, 5, 8, 3, "navy"); R(10, 6, 6, 1, "stoneL");
  R(20, 2, 1, 6, "stoneD"); R(21, 2, 7, 6, "stoneM"); R(22, 3, 5, 2, "grassD"); P(23, 3, "grassL"); P(25, 3, "grassL");
  P(22, 6, "stoneD"); P(24, 6, "stoneD"); P(26, 6, "red");
  R(2, 9, 28, 1, "stoneL"); R(2, 10, 28, 1, "stoneD");
  R(4, 11, 2, 4, "stoneM"); R(26, 11, 2, 4, "stoneD"); R(5, 13, 22, 1, "stoneM");
  R(8, 11, 6, 2, "paper"); R(8, 12, 6, 1, "stoneL");
  R(18, 11, 3, 2, "red"); R(18, 11, 3, 1, "paper"); R(22, 11, 3, 2, "navy"); R(22, 11, 3, 1, "paper");
});

S("food-oven", 2, 2, function(){
  R(2, 1, 28, 6, "stoneL"); R(2, 1, 28, 1, "paper"); R(2, 6, 28, 1, "stoneD");
  [5, 10, 15, 20, 25].forEach(function(x){ R(x, 3, 3, 3, "stoneD"); P(x, 3, "stoneL"); P(x + 1, 4, "paper"); });
  P(6, 4, "red");
  R(2, 7, 28, 5, "stoneD"); R(4, 8, 10, 3, "O"); R(5, 9, 8, 1, "stoneM"); R(18, 8, 10, 3, "O"); R(19, 9, 8, 1, "stoneM");
  R(2, 12, 28, 1, "stoneL"); R(2, 13, 28, 1, "stoneD");
  R(3, 14, 26, 15, "stoneM"); R(3, 14, 26, 1, "stoneL"); R(3, 14, 1, 15, "stoneL"); R(28, 14, 1, 15, "stoneD");
  R(6, 16, 20, 1, "paper"); R(6, 17, 20, 1, "stoneD");
  R(7, 20, 18, 7, "O"); R(8, 21, 16, 5, "woodD"); R(8, 24, 16, 1, "stoneM"); P(9, 22, "stoneM"); P(10, 21, "stoneM");
  R(3, 29, 26, 2, "stoneD"); R(3, 29, 26, 1, "stoneM");
});

S("food-popcorn-stand", 2, 1, function(){
  R(4, 1, 24, 2, "red"); [4, 8, 12, 16, 20, 24].forEach(function(x){ R(x, 1, 2, 2, "paper"); });
  R(4, 3, 24, 1, "stoneL"); R(4, 4, 1, 5, "stoneL"); R(27, 4, 1, 5, "stoneD");
  R(5, 4, 22, 5, "paper"); DI(5, 5, 22, 3, "gold", 0); DI(5, 4, 22, 1, "gold", 1);
  R(3, 9, 26, 1, "paper"); R(3, 10, 26, 4, "red"); R(3, 13, 26, 1, "redD"); R(28, 10, 1, 3, "redD");
  R(11, 10, 10, 3, "gold"); R(11, 12, 10, 1, "goldD"); R(13, 11, 6, 1, "red");
  R(5, 14, 4, 1, "stoneD"); R(23, 14, 4, 1, "stoneD");
});

S("food-scales-brass", 1, 1, function(){
  R(5, 1, 3, 2, "red"); P(5, 1, "redD"); R(8, 1, 3, 2, "grassL"); P(10, 2, "grassM");
  R(3, 3, 10, 1, "gold"); R(4, 4, 8, 1, "goldD");
  R(7, 5, 2, 3, "goldD"); P(7, 5, "gold");
  R(4, 8, 8, 4, "gold"); R(11, 8, 1, 4, "goldD"); R(4, 11, 8, 1, "goldD");
  R(6, 9, 4, 2, "paper"); P(8, 9, "red"); P(8, 10, "O");
  R(3, 12, 10, 2, "goldD"); R(3, 12, 10, 1, "gold");
});

S("lab-display-case", 2, 1, function(){
  R(2, 1, 28, 12, "stoneM"); R(2, 1, 28, 1, "stoneL"); R(2, 1, 1, 12, "stoneL"); R(29, 1, 1, 12, "stoneD");
  R(3, 2, 26, 9, "stoneD"); R(3, 6, 26, 1, "stoneL"); R(3, 11, 26, 1, "stoneL");
  [[5, "red"], [13, "gold"], [21, "paper"]].forEach(function(p){ R(p[0], 4, 7, 1, "woodL"); R(p[0], 5, 7, 1, "woodM"); R(p[0] + 1, 3, 5, 1, p[1]); });
  R(5, 8, 8, 3, "woodD"); R(5, 8, 8, 1, "paper"); P(8, 7, "red");
  R(15, 8, 6, 3, "paper"); R(15, 9, 6, 1, "red");
  R(23, 8, 4, 2, "woodM"); R(23, 10, 4, 1, "gold");
  P(4, 2, "paper"); P(4, 3, "stoneL");
  R(2, 12, 28, 2, "stoneM"); R(2, 12, 28, 1, "stoneL"); R(2, 13, 28, 1, "stoneD");
});

S("lab-parts-drawers", 1, 1, function(){
  R(2, 1, 12, 13, "stoneM"); R(2, 1, 12, 1, "stoneL"); R(2, 1, 1, 13, "stoneL"); R(13, 1, 1, 13, "stoneD"); R(2, 13, 12, 1, "stoneD");
  [0, 1, 2, 3].forEach(function(r){
    [0, 1].forEach(function(c){
      const x = 3 + c * 6, y = 2 + r * 3;
      R(x, y, 4, 2, (r + c) % 2 ? "tealD" : "navy"); R(x + 1, y, 2, 1, "paper"); R(x + 1, y + 1, 2, 1, "stoneL");
    });
  });
  R(3, 14, 2, 1, "stoneD"); R(11, 14, 2, 1, "stoneD");
});

S("nature-plant-pot", 1, 1, function(){
  R(7, 3, 2, 5, "grassM"); R(4, 4, 3, 2, "grassL"); R(9, 2, 3, 2, "grassL"); R(4, 6, 3, 1, "grassM"); R(9, 5, 4, 2, "grassL"); R(9, 7, 2, 1, "grassM");
  P(5, 5, "red"); P(11, 6, "red");
  R(4, 8, 8, 1, "woodD");
  R(3, 9, 10, 1, "woodL"); R(3, 10, 10, 1, "red");
  R(4, 11, 8, 4, "red"); R(10, 11, 2, 4, "redD"); R(4, 14, 8, 1, "redD");
});

S("nature-pot-plant", 1, 1, function(){
  R(5, 1, 6, 1, "grassM"); R(3, 2, 10, 2, "grassM"); R(2, 4, 12, 3, "grassM"); R(3, 7, 10, 1, "grassD"); R(5, 8, 6, 1, "grassD");
  R(5, 1, 3, 1, "grassL"); R(3, 2, 5, 2, "grassL"); R(2, 4, 5, 2, "grassL");
  R(10, 3, 3, 1, "grassD"); R(9, 5, 5, 2, "grassD"); DI(7, 4, 3, 3, "grassD", 0);
  R(7, 9, 2, 1, "woodD");
  R(3, 10, 10, 1, "waterM"); R(3, 11, 10, 1, "navy"); R(4, 12, 8, 3, "navy"); R(10, 11, 3, 4, "navyD"); R(4, 14, 8, 1, "navyD");
  P(5, 12, "waterL"); P(5, 13, "waterM");
});

S("office-form-tray", 1, 1, function(){
  [[1, "paper"], [5, "gold"], [9, "teal"]].forEach(function(t){
    const y = t[0];
    R(2, y, 1, 4, "stoneM"); R(13, y, 1, 4, "stoneD"); R(2, y + 3, 12, 1, "stoneD");
    R(3, y + 1, 10, 2, t[1]); R(3, y + 2, 10, 1, t[1] === "paper" ? "stoneL" : t[1] + "D");
    R(5 + y % 3, y, 4, 1, t[1]);
  });
  P(4, 3, "red");
  R(3, 13, 10, 1, "stoneL"); R(3, 14, 10, 1, "stoneD");
});

S("office-paper-ream-stack", 1, 1, function(){
  R(2, 8, 12, 7, "woodM"); R(2, 8, 12, 1, "woodL"); R(2, 8, 1, 7, "woodL"); R(13, 8, 1, 7, "woodD"); R(2, 14, 12, 1, "woodD");
  R(7, 8, 2, 2, "woodL"); R(4, 11, 5, 3, "paper"); R(5, 12, 3, 1, "stoneM"); R(10, 12, 3, 2, "red");
  R(3, 4, 10, 4, "paper"); R(3, 7, 10, 1, "stoneL"); R(12, 4, 1, 4, "stoneL"); R(5, 5, 6, 2, "navy"); P(6, 5, "paper");
  R(4, 1, 8, 3, "paper"); R(4, 3, 8, 1, "stoneL"); R(6, 2, 4, 1, "red");
});

S("office-pigeonholes", 2, 1, function(){
  R(1, 1, 30, 14, "woodM"); R(1, 1, 30, 1, "woodL"); R(1, 1, 1, 14, "woodL"); R(30, 1, 1, 14, "woodD"); R(1, 14, 30, 1, "woodD");
  R(1, 7, 30, 1, "woodL"); R(1, 8, 30, 1, "woodD");
  [0, 1].forEach(function(r){
    [0, 1, 2, 3, 4].forEach(function(c){
      const x = 2 + c * 6, y = 2 + r * 7, h = hash(c, r, 5);
      R(x, y, 4, 5, "woodD");
      if (h > 0.3){ R(x, y + 2, 3, 3, "paper"); R(x + 3, y + 1, 1, 4, "stoneL"); }
      if (h > 0.6) R(x, y + 1, 2, 1, "red");
      if (h > 0.85) R(x, y + 3, 3, 2, "gold");
    });
  });
});

S("sign-building-directory", 2, 1, function(){
  R(1, 1, 30, 11, "stoneM"); R(1, 1, 30, 1, "stoneL"); R(1, 1, 1, 11, "stoneL"); R(30, 1, 1, 11, "stoneD"); R(1, 11, 30, 1, "stoneD");
  R(2, 2, 28, 9, "navyD");
  R(4, 3, 12, 1, "gold"); R(4, 4, 24, 1, "navy");
  [5, 7, 9].forEach(function(y, i){ R(4, y, 6 + i * 2, 1, "paper"); R(24, y, 3, 1, "gold"); });
});

S("sign-lobby-directory", 2, 1, function(){
  R(1, 1, 30, 11, "stoneD"); R(1, 1, 30, 1, "stoneM"); R(1, 1, 1, 11, "stoneM");
  R(2, 2, 28, 9, "paper"); R(2, 10, 28, 1, "stoneL");
  R(4, 3, 5, 3, "teal"); R(10, 3, 5, 3, "gold"); R(4, 7, 11, 3, "stoneM");
  R(8, 6, 3, 1, "red"); P(9, 5, "red"); P(9, 7, "red");
  [3, 5, 7, 9].forEach(function(y){ R(18, y, 8, 1, "navy"); R(27, y, 2, 1, "stoneM"); });
  R(18, 3, 8, 1, "red");
});

S("sign-plaque", 1, 1, function(){
  R(2, 1, 12, 10, "gold"); R(13, 1, 1, 10, "goldD"); R(2, 10, 12, 1, "goldD");
  R(3, 2, 10, 8, "goldD"); P(2, 1, "paper");
  R(4, 3, 8, 1, "gold"); R(4, 5, 8, 1, "gold"); R(5, 7, 6, 1, "gold");
});

S("sign-tunnel-map", 3, 1, function(){
  R(1, 1, 46, 11, "stoneD"); R(1, 1, 46, 1, "stoneM"); R(1, 1, 1, 11, "stoneM");
  R(2, 2, 44, 9, "paper"); R(2, 2, 44, 3, "navy"); R(4, 3, 10, 1, "paper"); R(41, 3, 3, 1, "gold");
  line(4, 9, 16, 9, "red"); line(16, 9, 22, 6, "red"); line(22, 6, 42, 6, "red");
  line(4, 6, 14, 6, "teal"); line(14, 6, 26, 9, "teal"); line(26, 9, 42, 9, "teal");
  R(32, 5, 1, 6, "gold");
  P(7, 9, "navyD"); P(11, 9, "navyD"); P(7, 6, "navyD"); P(11, 6, "navyD"); P(28, 9, "navyD"); P(26, 6, "navyD");
  R(18, 6, 4, 3, "O"); R(19, 7, 2, 1, "paper");
  R(31, 8, 3, 3, "O"); R(32, 9, 1, 1, "paper"); R(31, 5, 3, 3, "O"); R(32, 6, 1, 1, "paper");
  R(36, 5, 3, 3, "O"); R(37, 6, 1, 1, "gold");
});

S("transport-escalator", 2, 3, function(){
  R(1, 1, 2, 46, "O"); R(3, 1, 2, 46, "stoneM"); R(3, 1, 1, 46, "stoneL");
  R(29, 1, 2, 46, "O"); R(27, 1, 2, 46, "stoneM"); R(28, 1, 1, 46, "stoneD");
  R(5, 1, 1, 45, "gold"); R(26, 1, 1, 45, "goldD");
  R(6, 1, 20, 4, "stoneM"); R(6, 1, 20, 1, "stoneL"); R(6, 4, 20, 1, "gold");
  for (let s = 0; s < 12; s++){
    const y = 5 + s * 3;
    R(6, y, 20, 1, "stoneL"); R(6, y + 1, 20, 1, "stoneM"); R(6, y + 2, 20, 1, "stoneD"); DI(6, y + 1, 20, 1, "stoneD", s % 2);
  }
  R(6, 41, 20, 1, "gold"); R(6, 42, 20, 4, "stoneM"); R(6, 45, 20, 1, "stoneD");
  R(10, 43, 2, 1, "stoneD"); R(20, 43, 2, 1, "stoneD");
});
