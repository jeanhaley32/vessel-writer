S("fixture-pillar", 1, 1, function(){
  R(3, 1, 10, 2, "stoneL"); R(3, 3, 10, 1, "stoneM"); R(12, 1, 1, 3, "stoneM");
  R(4, 4, 8, 9, "stoneL"); R(4, 4, 1, 9, "paper"); R(9, 4, 3, 9, "stoneM"); R(11, 4, 1, 9, "stoneD");
  DI(8, 4, 1, 9, "stoneM", 0); R(6, 7, 2, 1, "stoneM"); R(6, 7, 1, 4, "stoneM");
  R(3, 13, 10, 2, "stoneM"); R(3, 13, 10, 1, "stoneL"); R(12, 13, 1, 2, "stoneD");
  P(5, 12, "grassM"); P(4, 14, "grassM"); P(6, 14, "grassD");
});

S("fixture-window", 1, 1, function(){
  R(2, 1, 12, 10, "woodM"); R(2, 1, 12, 1, "woodL"); R(2, 10, 12, 1, "woodD");
  R(3, 2, 10, 8, "waterL"); DI(3, 7, 10, 3, "waterM", 0);
  R(7, 2, 2, 8, "woodM"); R(8, 2, 1, 8, "woodD"); R(3, 5, 10, 1, "woodM");
  P(4, 3, "paper"); P(5, 3, "paper"); P(4, 4, "paper"); P(10, 3, "paper"); P(11, 3, "paper");
  R(1, 11, 14, 1, "stoneL"); R(1, 12, 14, 1, "stoneM");
});

S("fixture-bin", 1, 1, function(){
  R(6, 2, 4, 1, "stoneD"); R(3, 3, 10, 2, "stoneL"); R(3, 5, 10, 1, "stoneD"); R(12, 3, 1, 2, "stoneM");
  R(4, 6, 8, 8, "stoneM"); R(4, 6, 1, 8, "stoneL"); R(5, 6, 1, 8, "stoneL"); R(11, 6, 1, 8, "stoneD");
  R(4, 9, 8, 1, "stoneD"); R(6, 10, 4, 3, "teal"); P(7, 11, "paper"); P(8, 12, "paper"); P(9, 11, "tealD");
  R(5, 14, 6, 1, "stoneD");
});

S("fixture-clock-wall", 1, 1, function(){
  for (var y = 0; y < 16; y++) for (var x = 0; x < 16; x++){
    var d = Math.hypot(x + 0.5 - 8, y + 0.5 - 7);
    if (d < 4.5) P(x, y, x + y > 17 ? "stoneL" : "paper"); else if (d <= 5.6) P(x, y, "navyD");
  }
  P(8, 3, "navyD"); P(8, 10, "navyD"); P(4, 7, "navyD"); P(11, 7, "navyD");
  line(8, 7, 8, 5, "navyD"); line(8, 7, 10, 8, "navyD"); P(8, 7, "red");
});

S("fixture-noticeboard", 2, 1, function(){
  R(2, 2, 28, 11, "woodD"); R(2, 2, 28, 1, "woodL"); R(3, 3, 26, 9, "woodL"); DI(3, 3, 26, 9, "woodM", 1);
  R(5, 4, 6, 7, "paper"); R(6, 6, 4, 1, "stoneL"); R(6, 8, 3, 1, "stoneL"); P(8, 4, "red");
  R(13, 5, 5, 4, "gold"); R(14, 7, 3, 1, "goldD"); P(15, 5, "red");
  R(20, 4, 5, 6, "paper"); R(21, 6, 3, 1, "teal"); R(21, 8, 3, 1, "stoneM"); P(22, 4, "navy");
  R(26, 5, 2, 3, "teal"); P(26, 5, "paper"); R(13, 10, 6, 2, "paper"); R(14, 11, 4, 1, "stoneL");
});

S("fixture-radiator", 1, 1, function(){
  R(1, 2, 14, 2, "paper"); R(1, 4, 14, 1, "stoneL"); R(12, 1, 2, 1, "red");
  for (var x = 2; x < 14; x += 3){ R(x, 5, 2, 6, "paper"); R(x + 1, 5, 1, 6, "stoneL"); R(x + 2, 5, 1, 6, "stoneM"); }
  R(1, 11, 14, 1, "stoneM"); R(3, 12, 2, 2, "stoneD"); R(11, 12, 2, 2, "stoneD");
});

S("fixture-lamp-caged", 1, 1, function(){
  R(3, 3, 10, 8, "O"); X(3, 3); X(12, 3); X(3, 10); X(12, 10);
  R(4, 4, 8, 6, "stoneM"); R(4, 4, 8, 1, "stoneL");
  R(5, 5, 6, 4, "gold"); R(10, 5, 1, 4, "goldD"); P(5, 5, "paper");
  R(7, 5, 1, 4, "stoneD"); R(9, 5, 1, 4, "stoneD"); R(5, 7, 6, 1, "stoneD");
  DI(2, 11, 12, 1, "gold", 0); DI(3, 12, 10, 1, "gold", 1); DI(5, 13, 6, 1, "gold", 0);
}, {outline:false});

S("fixture-pipe-run", 3, 1, function(){
  R(0, 2, 48, 4, "stoneM"); R(0, 2, 48, 1, "stoneL"); R(0, 5, 48, 1, "stoneD");
  R(0, 7, 48, 3, "teal"); R(0, 7, 48, 1, "waterL"); R(0, 9, 48, 1, "tealD");
  R(0, 11, 48, 2, "navy"); R(0, 12, 48, 1, "navyD");
  R(36, 7, 2, 3, "gold"); R(30, 1, 2, 6, "stoneM"); R(30, 1, 1, 6, "stoneL");
  R(14, 10, 5, 4, "stoneM"); R(14, 10, 5, 1, "stoneL"); P(16, 12, "gold");
  for (var i = 0; i < 3; i++){ var bx = 7 + i * 16; R(bx, 1, 3, 12, "stoneD"); R(bx, 1, 1, 12, "stoneM"); }
});

S("fixture-mat", 2, 1, function(){
  R(1, 3, 30, 10, "woodD"); R(1, 3, 30, 1, "woodM"); X(1, 3); X(30, 3); X(1, 12); X(30, 12);
  R(3, 5, 26, 6, "navy"); DI(3, 5, 26, 6, "navyD", 0);
  for (var x = 8; x < 24; x += 3) R(x, 7, 2, 2, "paper");
}, {outline:false});

S("fixture-water-fountain", 1, 1, function(){
  R(5, 1, 6, 4, "stoneM"); R(5, 1, 6, 1, "stoneL"); R(10, 1, 1, 4, "stoneD"); P(6, 3, "red");
  R(8, 3, 2, 1, "stoneD"); P(9, 4, "waterL");
  R(3, 5, 10, 3, "stoneL"); R(3, 7, 10, 1, "stoneM"); R(12, 5, 1, 3, "stoneD");
  R(4, 5, 8, 2, "stoneM"); R(4, 5, 8, 1, "stoneD"); P(5, 6, "O"); R(8, 6, 3, 1, "waterL"); P(9, 5, "waterL");
  R(6, 8, 4, 5, "stoneM"); R(6, 8, 1, 5, "stoneL"); R(9, 8, 1, 5, "stoneD");
  R(4, 13, 8, 2, "stoneM"); R(4, 13, 8, 1, "stoneL"); R(11, 13, 1, 2, "stoneD");
});

S("fixture-lamp-desk", 1, 1, function(){
  R(2, 12, 7, 2, "navyD"); R(2, 12, 7, 1, "navy");
  R(4, 9, 2, 3, "stoneM"); line(5, 9, 9, 5, "stoneM"); P(5, 9, "stoneL");
  R(9, 2, 4, 1, "teal"); R(8, 3, 6, 1, "teal"); R(7, 4, 8, 1, "tealD"); P(9, 2, "waterL");
  R(8, 5, 6, 1, "gold"); R(9, 6, 4, 1, "goldD");
});

S("fixture-umbrella-stand", 1, 1, function(){
  R(4, 3, 3, 4, "red"); R(6, 3, 1, 4, "redD"); P(5, 2, "red"); P(5, 1, "stoneD");
  line(8, 6, 9, 1, "navy"); line(9, 6, 10, 1, "navyD");
  R(12, 4, 1, 3, "woodM"); R(12, 3, 2, 1, "woodL"); P(13, 4, "woodL");
  R(3, 7, 10, 1, "stoneL"); R(3, 8, 10, 1, "stoneM");
  R(4, 9, 8, 5, "stoneM"); R(4, 9, 1, 5, "stoneL"); R(10, 9, 2, 5, "stoneD"); R(4, 11, 8, 1, "goldD");
  R(4, 14, 8, 1, "stoneD");
});
