S("street-awning", 3, 1, function(){
  R(1, 1, 46, 1, "stoneD");
  for (var i = 0; i < 11; i++){
    var x = 2 + i * 4, a = (i & 1) ? "paper" : "red", b = (i & 1) ? "stoneL" : "redD";
    R(x, 2, 4, 3, a); R(x, 5, 4, 3, b); R(x, 8, 4, 1, a); R(x + 1, 9, 2, 1, a);
  }
  R(2, 2, 1, 6, "gold"); R(45, 2, 1, 6, "goldD");
});

S("street-car", 2, 1, function(){
  R(10, 3, 12, 1, "teal"); R(9, 4, 14, 1, "teal"); R(8, 5, 16, 3, "teal");
  R(10, 4, 5, 3, "waterL"); R(16, 4, 6, 3, "waterL"); R(10, 6, 5, 1, "waterM"); R(16, 6, 6, 1, "waterM");
  P(10, 4, "paper"); P(16, 4, "paper");
  R(2, 8, 28, 4, "teal"); R(2, 11, 28, 1, "tealD"); R(2, 12, 28, 1, "navyD");
  R(15, 8, 1, 3, "tealD"); R(12, 9, 2, 1, "tealD"); R(18, 9, 2, 1, "tealD");
  R(28, 8, 2, 2, "gold"); R(2, 8, 2, 2, "red"); R(1, 10, 1, 3, "stoneM"); R(30, 10, 1, 3, "stoneL");
  [8, 24].forEach(function(cx){
    for (var y = -3; y <= 3; y++) for (var x = -3; x <= 3; x++) if (x * x + y * y <= 10) P(cx + x, 11 + y, "navyD");
    P(cx, 11, "stoneL"); P(cx - 1, 10, "stoneM");
  });
});

S("nature-tree", 1, 1, function(){
  R(7, 9, 2, 6, "woodM"); R(8, 9, 1, 6, "woodD"); R(6, 14, 4, 1, "woodM"); P(10, 14, "woodD"); P(6, 12, "woodD");
  var B = [[5.5, 7, 4.3], [10.5, 7, 4.3], [7.5, 5, 4.2]];
  for (var y = 0; y < 13; y++) for (var x = 0; x < 16; x++){
    var m = 9, l = 0;
    for (var i = 0; i < 3; i++){
      var b = B[i], dx = (x + .5 - b[0]) / b[2], dy = (y + .5 - b[1]) / b[2], d = dx * dx + dy * dy;
      if (d < m){ m = d; l = -(dx + dy) / 1.3; }
    }
    if (m >= 1) continue;
    var q = bayer(x, y), h = hash(x, y, 5);
    P(x, y, l > .2 + q * .7 || h < .08 ? "grassL" : (l < -.3 - q * .5 || h > .93 ? "grassD" : "grassM"));
  }
});

S("nature-grass-tuft", 1, 1, function(){
  function bl(x0, y0, x1, y1){
    line(x0, y0, x1, y1, "grassD");
    line(Math.round(x0 + (x1 - x0) * .6), Math.round(y0 + (y1 - y0) * .6), x1, y1, "grassM"); P(x1, y1, "grassL");
  }
  R(4, 13, 9, 1, "grassD"); DI(3, 14, 11, 1, "grassD", 0);
  bl(8, 13, 8, 4); bl(7, 13, 5, 6); bl(9, 13, 11, 5); bl(6, 13, 2, 9); bl(10, 13, 14, 9); bl(5, 13, 4, 10);
}, {outline:false});

S("nature-reeds", 2, 1, function(){
  var D = [[3, -1, 4], [7, 0, 8], [10, 1, 3], [13, 0, 7], [16, -1, 2], [19, 1, 6], [22, 0, 4], [25, -1, 8], [28, 1, 5]];
  R(2, 14, 28, 1, "grassD"); DI(2, 13, 28, 1, "grassD", 0);
  D.forEach(function(s, i){
    var x = s[0], xt = x + s[1] * 2, t = s[2];
    if (i % 3 == 1) line(x + 1, 14, x + s[1], 9, "grassD");
    line(x, 14, xt, t, "grassM");
    if (i % 2 == 0){ R(xt, t, 2, 3, "woodM"); P(xt, t, "woodL"); P(xt + 1, t + 2, "woodD"); }
    else { P(xt, t, "grassL"); P(xt + 1, t + 1, "grassL"); }
  });
}, {outline:false});

S("nature-leaf-pile", 1, 1, function(){
  for (var y = 5; y < 15; y++) for (var x = 1; x < 16; x++){
    var dx = (x + .5 - 8) / 6.3, dy = (y + .5 - 10.5) / 4.2;
    if (dx * dx + dy * dy > 1) continue;
    var l = -(dx + dy) * .5 - (y > 12 ? .3 : 0), h = hash(x, y, 3);
    P(x, y, l > .15 ? (h < .5 ? "gold" : "woodL") : (l > -.25 ? (h < .4 ? "red" : (h < .7 ? "woodL" : "gold")) : (h < .5 ? "woodM" : "redD")));
  }
  P(5, 9, "goldD"); P(9, 8, "goldD"); P(7, 11, "goldD"); P(11, 11, "goldD"); P(6, 8, "paper");
});

S("nature-bush", 1, 1, function(){
  var B = [[5.5, 9.5, 4.6], [10.5, 9, 4.7], [8, 7, 4.2]];
  for (var y = 2; y < 14; y++) for (var x = 0; x < 16; x++){
    var m = 9, l = 0;
    for (var i = 0; i < 3; i++){
      var b = B[i], dx = (x + .5 - b[0]) / b[2], dy = (y + .5 - b[1]) / b[2], d = dx * dx + dy * dy;
      if (d < m){ m = d; l = -(dx + dy) / 1.3; }
    }
    if (m >= 1) continue;
    var q = bayer(x, y);
    P(x, y, l > .25 + q * .6 ? "grassL" : (l < -.2 - q * .5 || y > 12 ? "grassD" : "grassM"));
  }
  P(5, 9, "red"); P(10, 8, "red"); P(8, 11, "red"); P(12, 11, "redD"); P(6, 6, "redD");
});

S("nature-hedge", 3, 1, function(){
  for (var x = 1; x < 47; x++){
    var t = 2 + Math.round(Math.abs(x % 16 - 7.5) / 3.5), c = x % 16;
    for (var y = t; y < 12; y++){
      var q = bayer(x, y), k = "grassM";
      if (y < t + 2 && q < .7) k = "grassL";
      else if (c == 15 || (y > t + 1 && ((c > 10 && q > .35) || q > .7))) k = "grassD";
      if (hash(x, y, 4) < .08 && k != "grassD") k = "grassL";
      P(x, y, k);
    }
  }
  R(1, 12, 46, 1, "stoneL"); R(1, 13, 46, 2, "stoneM"); R(1, 14, 46, 1, "stoneD");
  R(16, 13, 1, 2, "stoneD"); R(32, 13, 1, 2, "stoneD"); R(46, 13, 1, 2, "stoneD");
  P(8, 6, "paper"); P(22, 7, "gold"); P(27, 5, "paper"); P(40, 6, "paper"); P(14, 8, "gold");
});

S("nature-rock", 1, 1, function(){
  for (var y = 5; y < 14; y++) for (var x = 1; x < 16; x++){
    var dx = (x + .5 - 8) / 6.4, dy = (y + .5 - 9.6) / 4.4, r = 1 + .08 * Math.sin(Math.atan2(dy, dx) * 3 + .5);
    if (dx * dx + dy * dy > r * r) continue;
    var l = -(dx + dy), q = bayer(x, y);
    P(x, y, l > .2 + q * .5 ? "stoneL" : (l < -.25 - q * .4 ? "stoneD" : "stoneM"));
  }
  line(8, 8, 9, 11, "stoneD"); P(6, 8, "paper"); P(7, 7, "paper"); P(5, 10, "grassM"); P(4, 11, "grassD"); P(11, 9, "stoneL");
});

S("nature-willow", 2, 2, function(){
  R(14, 16, 4, 13, "woodM"); R(16, 16, 2, 13, "woodD"); R(14, 16, 1, 13, "woodL");
  R(11, 28, 10, 2, "woodM"); R(18, 29, 3, 1, "woodD"); P(12, 27, "woodM");
  for (var y = 1; y < 18; y++) for (var x = 2; x < 30; x++){
    var dx = (x + .5 - 16) / 13.5, dy = (y + .5 - 9) / 8.2;
    if (dx * dx + dy * dy > 1) continue;
    var l = -(dx + dy) / 1.6, q = bayer(x, y);
    P(x, y, l > .15 + q * .6 ? "grassL" : (l < -.3 - q * .5 ? "grassD" : "grassM"));
  }
  var E = [22, 25, 27, 24, 19, 25, 27, 24, 21];
  E.forEach(function(e, i){
    var x = 3 + i * 3;
    for (var y = 11; y <= e; y++){
      P(x, y, (y + i * 2) % 5 == 0 ? "grassL" : "grassM");
      P(x + 1, y, (y + i) % 4 == 0 ? "grassM" : "grassD");
    }
    P(x, e, "grassL");
  });
});

S("nature-flowerbed", 2, 1, function(){
  R(1, 9, 30, 6, "stoneM"); R(1, 9, 30, 1, "stoneL"); R(1, 14, 30, 1, "stoneD"); R(30, 9, 1, 6, "stoneD");
  R(10, 10, 1, 2, "stoneD"); R(20, 12, 1, 2, "stoneD"); R(26, 10, 1, 2, "stoneD"); R(5, 12, 1, 2, "stoneD");
  R(2, 6, 28, 3, "grassM"); R(2, 8, 28, 1, "grassD"); DI(2, 7, 28, 1, "grassD", 0);
  for (var x = 2; x < 30; x++) if (hash(x, 5, 6) < .4) P(x, 5, "grassM");
  [[4, 4, "red"], [9, 2, "gold"], [14, 4, "paper"], [19, 3, "red"], [24, 2, "paper"], [28, 4, "gold"]].forEach(function(f){
    var x = f[0], y = f[1], k = f[2];
    R(x, y + 2, 1, 4 - y, "grassD");
    P(x, y - 1, k); P(x - 1, y, k); P(x + 1, y, k); P(x, y + 1, k); P(x, y, k == "gold" ? "redD" : "gold");
  });
});

S("nature-tree-big", 2, 2, function(){
  R(13, 22, 6, 8, "woodM"); R(13, 22, 2, 8, "woodL"); R(17, 22, 2, 8, "woodD"); R(13, 24, 6, 1, "woodD");
  R(10, 28, 3, 2, "woodM"); R(19, 28, 3, 2, "woodD"); R(11, 29, 10, 1, "woodM"); P(21, 29, "woodD");
  var B = [[9, 15, 8], [23, 15, 8], [16, 9, 8.5], [16, 16, 8]];
  for (var y = 0; y < 28; y++) for (var x = 0; x < 32; x++){
    var m = 9, l = 0;
    for (var i = 0; i < 4; i++){
      var b = B[i], dx = (x + .5 - b[0]) / b[2], dy = (y + .5 - b[1]) / b[2], d = dx * dx + dy * dy;
      if (d < m){ m = d; l = -(dx + dy) / 1.3 - (y > 19 ? .35 : 0); }
    }
    if (m >= 1) continue;
    var q = bayer(x, y), h = hash(x, y, 5);
    P(x, y, l > .2 + q * .7 || h < .06 ? "grassL" : (l < -.3 - q * .5 || h > .95 ? "grassD" : "grassM"));
  }
});
