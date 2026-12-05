S("tech-cable-tray", 3, 1, function(){
  R(1, 4, 46, 1, "stoneL"); R(1, 5, 46, 1, "stoneM"); R(1, 6, 46, 5, "stoneD");
  for (var x = 5; x < 46; x += 8) R(x, 6, 1, 5, "stoneM");
  R(2, 7, 44, 1, "red"); R(2, 8, 44, 1, "navy"); R(2, 9, 44, 1, "teal");
  DI(2, 7, 44, 1, "redD", 0); P(9, 8, "gold"); P(33, 8, "gold");
  R(1, 11, 46, 1, "stoneM"); R(1, 12, 46, 1, "stoneD");
});

S("tech-monitor", 1, 1, function(){
  R(1, 2, 14, 9, "stoneL"); R(14, 2, 1, 9, "stoneM"); R(1, 10, 14, 1, "stoneM");
  R(3, 4, 10, 5, "navyD"); R(4, 5, 4, 1, "teal"); R(4, 7, 6, 1, "tealD"); R(9, 5, 2, 1, "gold");
  P(3, 4, "navy"); P(4, 4, "navy"); P(12, 10, "grassL");
  R(6, 11, 4, 2, "stoneM"); R(6, 11, 1, 2, "stoneL"); R(4, 13, 8, 1, "stoneM"); R(4, 13, 3, 1, "stoneL");
});

S("tech-laptop", 1, 1, function(){
  R(3, 1, 10, 7, "stoneD"); R(3, 1, 10, 1, "stoneM"); R(4, 2, 8, 5, "navyD");
  R(5, 3, 4, 1, "teal"); R(5, 5, 6, 1, "tealD"); P(10, 3, "gold");
  R(2, 8, 12, 5, "stoneL"); R(13, 8, 1, 5, "stoneM"); R(2, 12, 12, 1, "stoneM");
  DI(3, 9, 9, 2, "stoneM", 0); R(6, 11, 4, 1, "stoneM");
});

S("lab-bench", 3, 1, function(){
  R(1, 4, 46, 4, "stoneM"); R(1, 4, 46, 1, "stoneL"); R(1, 8, 46, 1, "stoneD");
  R(1, 9, 46, 5, "woodM"); R(1, 13, 46, 1, "woodD");
  for (var x = 3; x < 46; x += 15){ R(x, 10, 13, 3, "woodD"); R(x + 1, 11, 11, 1, "woodM"); P(x + 11, 10, "stoneL"); }
  R(6, 2, 3, 5, "paper"); R(6, 4, 3, 3, "waterL");
  R(12, 5, 4, 2, "paper"); P(13, 5, "red");
  R(21, 2, 2, 2, "paper"); R(20, 4, 4, 1, "red"); R(19, 5, 6, 2, "red"); P(20, 5, "paper");
  R(28, 5, 2, 2, "stoneD"); R(28, 4, 2, 1, "waterL"); R(28, 3, 2, 1, "gold");
  R(35, 5, 7, 2, "woodL"); R(36, 3, 1, 2, "waterL"); R(38, 3, 1, 2, "gold"); R(40, 3, 1, 2, "red");
});

S("lab-trolley", 1, 1, function(){                 // a two-shelf steel cart: a flask and a clipboard on top, a red toolbox below
  R(13, 1, 1, 7, "stoneD"); R(11, 1, 3, 1, "stoneD");
  R(2, 7, 11, 1, "stoneL"); R(2, 8, 11, 1, "stoneD"); R(2, 7, 1, 7, "stoneD"); R(12, 7, 1, 7, "stoneD");
  R(2, 12, 11, 1, "stoneL"); R(2, 13, 11, 1, "stoneD");
  R(6, 2, 2, 2, "paper"); R(5, 4, 4, 1, "waterL"); R(4, 5, 6, 2, "waterM"); P(5, 5, "paper");
  R(10, 3, 2, 4, "paper"); R(10, 3, 2, 1, "stoneD"); P(11, 5, "stoneM");
  R(4, 9, 8, 3, "red"); R(4, 9, 8, 1, "redD"); R(7, 8, 2, 1, "stoneD");
  R(3, 14, 2, 2, "navyD"); R(11, 14, 2, 2, "navyD");
});

S("lab-gas-cylinder", 1, 1, function(){
  R(1, 4, 2, 10, "woodM"); R(1, 4, 1, 10, "woodL");
  R(6, 1, 4, 1, "goldD"); R(7, 2, 2, 1, "stoneM"); R(6, 3, 4, 1, "teal");
  R(5, 4, 6, 10, "teal"); R(9, 4, 2, 10, "tealD"); R(6, 5, 1, 7, "waterL");
  R(5, 6, 6, 1, "gold"); R(5, 8, 6, 1, "paper"); P(8, 8, "red");
  R(3, 10, 9, 1, "stoneM"); DI(3, 10, 9, 1, "stoneL", 0);
  R(4, 14, 8, 1, "stoneD");
});

S("water-mooring-post", 1, 1, function(){
  R(5, 3, 6, 10, "woodM"); R(5, 3, 2, 10, "woodL"); R(9, 3, 2, 10, "woodD"); R(6, 2, 4, 1, "woodL");
  R(5, 5, 6, 2, "woodD"); DI(5, 5, 6, 2, "stoneL", 0); P(7, 9, "woodD"); P(7, 11, "woodD");
  R(11, 8, 3, 1, "redD"); R(11, 11, 3, 1, "redD"); R(13, 9, 1, 2, "redD");
  P(12, 12, "goldD"); P(12, 13, "goldD"); R(4, 13, 8, 1, "woodD");
});

S("water-duck", 1, 1, function(a){
  var d = a.frame, f = a.frame;
  R(9, 4 + d, 4, 5, "O"); R(12, 6 + d, 4, 2, "O");
  R(4, 8 + d, 7, 1, "O"); R(3, 9 + d, 9, 3, "O"); R(4, 12 + d, 7, 1, "O");
  P(2, 8 + d, "O"); P(3, 7 + d, "O"); P(3, 8 + d, "stoneD");
  R(4, 9 + d, 7, 3, "stoneL"); R(4, 11 + d, 7, 1, "stoneM"); R(5, 10 + d, 4, 1, "stoneM");
  P(7, 10 + d, "navy"); R(9, 10 + d, 2, 2, "woodM");
  R(10, 5 + d, 2, 4, "teal"); R(10, 7 + d, 2, 1, "paper"); P(11, 5 + d, "O");
  R(12, 6 + d, 3, 1, "gold");
  R(2 + f, 14, 4, 1, "waterL"); R(8 - f, 14, 5, 1, "waterL"); R(5, 15, 3, 1, "waterL");
}, { anim: true, outline: false });

S("water-ducks", 1, 1, function(a){
  var f = a.frame, s = 10 - f, y = 7 + f;
  R(1, s, 5, 1, "O"); R(0, s + 1, 7, 3, "O"); R(1, s + 4, 5, 1, "O");
  R(1, s + 1, 5, 3, "stoneL"); R(1, s + 3, 5, 1, "stoneM"); R(2, s + 1, 3, 1, "stoneM");
  R(4, s + 1, 2, 2, "teal"); P(3, s + 2, "gold");
  R(11, y - 3, 4, 4, "O"); R(14, y - 2, 2, 2, "O");
  R(8, y, 5, 1, "O"); R(7, y + 1, 7, 3, "O"); R(8, y + 4, 5, 1, "O");
  R(8, y + 1, 5, 3, "stoneL"); R(8, y + 3, 5, 1, "stoneM"); R(9, y + 2, 3, 1, "stoneM"); P(12, y + 2, "woodM");
  R(12, y - 2, 2, 3, "teal"); P(13, y - 2, "O"); R(12, y, 2, 1, "paper"); P(14, y - 2, "gold");
  R(1, 15, 5, 1, "waterL"); R(8 - f, 13, 5, 1, "waterL");
}, { anim: true, outline: false });

S("food-crate", 1, 1, function(){
  R(2, 3, 3, 3, "red"); P(2, 3, "paper"); P(4, 5, "redD");
  R(6, 2, 3, 3, "gold"); P(6, 2, "paper"); P(8, 4, "goldD");
  R(10, 3, 3, 3, "red"); P(10, 3, "paper"); P(12, 5, "redD");
  R(1, 5, 14, 1, "woodL"); R(1, 6, 14, 7, "woodM");
  R(1, 8, 14, 1, "woodD"); R(1, 11, 14, 1, "woodD");
  R(1, 6, 1, 7, "woodL"); R(14, 6, 1, 7, "woodD"); R(1, 13, 14, 1, "woodD");
  P(3, 7, "stoneL"); P(12, 10, "stoneL");
});

S("food-basket", 1, 1, function(){
  line(2, 7, 3, 3, "woodM"); line(3, 3, 6, 1, "woodM"); R(6, 1, 4, 1, "woodM");
  line(9, 1, 12, 3, "woodD"); line(12, 3, 13, 7, "woodD");
  R(4, 4, 5, 3, "gold"); P(5, 4, "goldD"); P(7, 4, "goldD");
  R(9, 4, 3, 3, "red"); P(9, 4, "paper");
  R(2, 7, 12, 2, "woodM"); R(2, 7, 12, 1, "woodL");
  R(3, 9, 10, 4, "woodL"); DI(3, 9, 10, 4, "woodM", 0); R(12, 9, 1, 4, "woodD");
  R(4, 13, 8, 1, "woodD");
});

S("church-pew", 3, 1, function(){
  R(4, 3, 40, 1, "woodL"); R(4, 4, 40, 5, "woodM");
  for (var x = 8; x < 44; x += 8) R(x, 5, 1, 3, "woodD");
  R(10, 8, 3, 1, "red"); P(11, 8, "gold"); R(30, 8, 3, 1, "navy");
  R(4, 9, 40, 1, "woodL"); R(4, 10, 40, 2, "woodM"); R(4, 12, 40, 1, "woodD");
  R(1, 1, 3, 13, "woodM"); R(1, 1, 1, 13, "woodL"); R(2, 1, 1, 1, "woodL");
  R(44, 1, 3, 13, "woodD"); R(44, 1, 1, 13, "woodM"); P(45, 1, "woodM");
});
