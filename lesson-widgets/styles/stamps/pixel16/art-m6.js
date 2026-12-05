S("fixture-clock-wall@modern", 1, 1, function(){
  for (var y = 0; y < 14; y++) for (var x = 0; x < 16; x++){
    var d = Math.hypot(x + 0.5 - 8, y + 0.5 - 7);
    if (d < 4.9) P(x, y, d > 4 && x + y > 16 ? "stoneL" : "paper"); else if (d < 5.8) P(x, y, x + y < 14 ? "stoneM" : "stoneD");
  }
  R(7, 3, 2, 1, "O"); R(7, 10, 2, 1, "O"); R(3, 6, 1, 2, "O"); R(12, 6, 1, 2, "O");
  line(8, 7, 8, 4, "O"); line(8, 7, 10, 8, "O"); line(8, 7, 5, 9, "red"); P(8, 7, "O");
});

S("fixture-door-double@modern", 2, 1, function(){
  R(2, 1, 28, 15, "stoneM"); R(2, 1, 28, 1, "stoneL"); R(2, 2, 1, 13, "stoneL"); R(29, 2, 1, 13, "stoneD");
  R(14, 1, 4, 2, "red"); R(14, 2, 4, 1, "redD");
  [4, 17].forEach(function(x){
    R(x, 3, 11, 10, "waterL"); DI(x, 9, 11, 4, "waterM", 0);
    line(x + 1, 8, x + 5, 4, "paper"); P(x + 7, 4, "paper"); DI(x, 6, 11, 1, "paper", 0);
    R(x + 2, 9, 8, 2, "stoneL"); R(x + 2, 10, 8, 1, "stoneM"); P(x + 2, 9, "paper");
    R(x, 13, 11, 2, "stoneL"); R(x, 14, 11, 1, "stoneM");
  });
  R(16, 3, 1, 12, "stoneD"); R(2, 15, 28, 1, "stoneD");
});

S("fixture-radiator@modern", 1, 1, function(){
  R(1, 3, 14, 7, "paper"); R(1, 3, 14, 1, "stoneL"); for (var x = 2; x < 14; x += 2) P(x, 3, "stoneM");
  R(14, 4, 1, 6, "stoneL"); R(1, 9, 14, 1, "stoneL"); DI(2, 7, 12, 2, "stoneL", 0);
  R(11, 4, 2, 2, "stoneD"); P(11, 4, "stoneM"); P(13, 5, "red");
  R(3, 10, 1, 3, "stoneM"); R(12, 10, 1, 3, "stoneM"); R(2, 11, 3, 1, "stoneL"); R(11, 11, 3, 1, "red");
});

S("fixture-lamp-caged@modern", 1, 1, function(){
  R(2, 3, 12, 8, "stoneD"); R(2, 3, 12, 1, "stoneM");
  R(3, 4, 10, 6, "stoneL"); R(4, 5, 8, 4, "paper"); P(3, 4, "paper"); P(4, 4, "paper");
  DI(1, 4, 1, 6, "gold", 0); DI(14, 4, 1, 6, "gold", 1);
  DI(2, 11, 12, 1, "gold", 1); DI(1, 12, 14, 1, "gold", 0); DI(3, 13, 10, 1, "gold", 1); DI(5, 14, 6, 1, "gold", 0);
}, {outline:false});

S("books-shelf@modern", 2, 1, function(){
  var cols = ["red", "navy", "teal", "gold", "redD", "waterM", "paper"];
  R(1, 5, 30, 1, "paper"); R(1, 6, 30, 8, "stoneL"); R(1, 6, 1, 8, "paper"); R(30, 6, 1, 8, "stoneM"); R(1, 14, 30, 1, "stoneD");
  [[2, 11, 7], [12, 21, 7], [22, 30, 7], [2, 11, 11], [22, 30, 11]].forEach(function(c){
    R(c[0], c[2], c[1] - c[0], 3, "stoneD");
    var x = c[0];
    while (x < c[1]){
      var h = hash(x, c[2], 41), w = Math.min(h < 0.3 ? 2 : 1, c[1] - x), ht = h < 0.5 ? 3 : 2;
      R(x, c[2] + 3 - ht, w, ht, cols[(hash(x, c[2], 43) * cols.length) | 0]);
      x += w + (hash(x, c[2], 44) < 0.2 ? 1 : 0);
    }
  });
  R(12, 11, 9, 3, "stoneD");
  [[12, "navy"], [15, "stoneL"], [18, "red"]].forEach(function(b){ R(b[0], 11, 2, 3, b[1]); P(b[0], 12, "paper"); });
  R(24, 3, 5, 2, "stoneM"); R(24, 3, 5, 1, "stoneL"); P(28, 4, "stoneD");
  P(23, 2, "grassM"); P(24, 1, "grassL"); P(24, 2, "grassL"); P(25, 2, "grassM"); P(26, 1, "grassL");
  P(26, 2, "grassM"); P(27, 1, "grassM"); P(27, 2, "grassD"); P(28, 2, "grassD"); P(29, 1, "grassD");
});

S("books-shelf-tall@modern", 1, 2, function(){
  var cols = ["red", "navy", "teal", "gold", "paper", "waterM", "redD"];
  R(1, 1, 14, 1, "paper"); R(1, 2, 14, 28, "stoneL"); R(1, 2, 1, 28, "paper"); R(14, 2, 1, 28, "stoneM"); R(1, 30, 14, 1, "stoneD");
  for (var s = 0; s < 7; s++){
    var y = 3 + s * 4;
    R(2, y, 12, 3, "stoneD");
    if (s == 1 || s == 4){
      for (var i = 2; i < 13; i += 3){ R(i, y, 2, 3, ["navy", "red", "stoneM", "teal"][(i + s) % 4]); P(i, y + 1, "paper"); }
    } else if (s == 5){
      R(3, y, 6, 3, "paper"); R(8, y, 1, 3, "stoneL"); R(5, y + 1, 2, 1, "red"); R(10, y + 1, 3, 1, "gold"); R(10, y + 2, 3, 1, "navy");
    } else {
      var x = 2;
      while (x < 14){
        var h = hash(x, s, 51), w = Math.min(h < 0.3 ? 2 : 1, 14 - x), ht = h < 0.5 ? 3 : 2;
        R(x, y + 3 - ht, w, ht, cols[(hash(x, s, 53) * cols.length) | 0]);
        x += w + (hash(x, s, 54) < 0.15 ? 1 : 0);
      }
    }
  }
});

S("books-trolley@modern", 1, 1, function(){
  R(3, 1, 10, 1, "stoneL"); R(2, 2, 1, 11, "stoneL"); R(13, 2, 1, 11, "stoneD");
  R(3, 3, 10, 4, "stoneD"); R(3, 9, 10, 3, "stoneD");
  R(3, 3, 2, 4, "red"); R(5, 4, 1, 3, "paper"); R(6, 3, 2, 4, "navy"); R(8, 4, 1, 3, "teal"); R(9, 5, 2, 2, "gold"); line(11, 6, 12, 4, "waterM");
  R(3, 7, 10, 1, "stoneL"); R(3, 8, 10, 1, "stoneM"); P(7, 8, "red");
  R(3, 9, 5, 1, "redD"); R(4, 10, 4, 1, "paper"); R(3, 11, 5, 1, "teal"); R(9, 9, 1, 3, "navy"); R(10, 9, 2, 3, "red"); P(10, 10, "paper");
  R(3, 12, 10, 1, "stoneL"); R(2, 13, 12, 1, "stoneM"); R(3, 14, 2, 1, "O"); R(11, 14, 2, 1, "O");
});

S("church-pew@modern", 3, 1, function(){
  [4, 18, 32].forEach(function(sx){
    R(sx, 2, 12, 6, "stoneM"); R(sx, 2, 12, 1, "stoneL"); R(sx, 2, 1, 6, "stoneL"); R(sx + 11, 3, 1, 5, "stoneD"); X(sx, 2); X(sx + 11, 2);
    R(sx + 2, 3, 8, 3, "red"); R(sx + 2, 5, 8, 1, "redD");
    R(sx, 8, 12, 1, "stoneD"); R(sx, 9, 12, 3, "red"); R(sx, 11, 12, 1, "redD"); R(sx, 12, 12, 1, "stoneD"); P(sx + 1, 9, "paper");
  });
  R(4, 13, 40, 1, "stoneM");
  [2, 16, 30, 44].forEach(function(ax){ R(ax, 6, 2, 8, "stoneM"); R(ax, 6, 2, 1, "stoneL"); R(ax + 1, 7, 1, 7, "stoneD"); R(ax, 14, 2, 1, "stoneD"); });
});

S("street-car@modern", 2, 1, function(){
  R(3, 3, 26, 11, "stoneL"); R(2, 4, 28, 9, "stoneL");
  R(4, 3, 24, 1, "paper"); R(3, 12, 26, 1, "stoneM"); R(3, 13, 26, 1, "stoneD"); R(29, 5, 1, 7, "stoneM");
  R(6, 5, 3, 7, "navyD"); P(7, 6, "waterL");
  R(10, 6, 8, 5, "navy"); P(11, 6, "waterL"); R(12, 7, 2, 1, "waterL");
  R(19, 5, 4, 7, "navyD"); R(20, 6, 1, 2, "waterL");
  R(24, 5, 4, 1, "paper"); P(26, 8, "teal");
  R(28, 4, 2, 2, "paper"); R(28, 11, 2, 2, "paper"); R(2, 5, 1, 7, "red");
  P(19, 2, "stoneM"); P(19, 14, "stoneM");
  R(5, 2, 4, 1, "O"); R(5, 14, 4, 1, "O"); R(23, 2, 4, 1, "O"); R(23, 14, 4, 1, "O");
});

S("street-bike@modern", 1, 1, function(){
  [4, 12].forEach(function(cx){
    for (var y = -4; y <= 4; y++) for (var x = -4; x <= 4; x++){
      var d = Math.hypot(x, y);
      if (d > 2.6 && d < 3.8) P(cx + x, 11 + y, "O"); else if (d < 0.8) P(cx + x, 11 + y, "stoneM");
    }
  });
  line(4, 11, 7, 11, "stoneD"); line(4, 11, 6, 7, "stoneD"); line(7, 11, 6, 7, "stoneM");
  line(6, 7, 10, 6, "stoneM"); line(7, 11, 10, 6, "stoneM"); line(10, 6, 12, 11, "stoneD");
  R(4, 5, 3, 1, "O"); P(6, 6, "stoneD"); line(10, 6, 10, 4, "stoneD"); R(10, 3, 3, 1, "O"); P(11, 5, "gold");
  R(1, 7, 5, 1, "stoneD"); R(1, 8, 4, 4, "red"); R(1, 9, 4, 1, "redD"); R(4, 10, 1, 2, "redD"); R(1, 11, 4, 1, "redD"); P(2, 10, "paper");
  P(7, 11, "stoneL"); P(8, 12, "O"); line(7, 12, 6, 14, "stoneD");
}, {outline:false});

S("nature-tree@modern", 1, 1, function(){
  R(7, 11, 2, 3, "woodM"); R(8, 11, 1, 3, "woodD");
  for (var y = 0; y < 12; y++) for (var x = 0; x < 16; x++){
    var dx = x + 0.5 - 8, dy = y + 0.5 - 6;
    if (dx * dx + dy * dy >= 30) continue;
    var l = -(dx + dy) / 5.5, k = l > 0.45 ? "grassL" : (l < -0.4 ? "grassD" : "grassM");
    if (k == "grassM" && (x * 3 + y * 2) % 7 == 0) k = "grassL";
    P(x, y, k);
  }
  R(5, 14, 6, 1, "grassD"); P(4, 14, "grassM"); P(11, 14, "grassM"); P(5, 13, "grassL"); P(10, 13, "grassL");
});
