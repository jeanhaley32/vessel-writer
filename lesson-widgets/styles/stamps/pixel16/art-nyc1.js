S("street-newsstand", 3, 1, function(){
  R(1, 1, 46, 1, "grassL"); R(1, 2, 46, 2, "grassM"); R(1, 4, 46, 1, "grassD"); R(46, 2, 1, 2, "grassD");
  R(18, 2, 18, 2, "paper"); DI(19, 2, 16, 2, "navy", 0);
  R(2, 5, 44, 9, "grassM"); R(2, 5, 1, 9, "grassL"); R(45, 5, 1, 9, "grassD"); R(2, 13, 44, 1, "grassD");
  R(1, 14, 46, 1, "stoneM");
  for (let y = 5; y < 12; y++) R(3, y, 11, 1, y % 2 ? "stoneL" : "stoneM");
  R(3, 12, 11, 1, "stoneD"); R(13, 5, 1, 7, "stoneD"); R(4, 6, 3, 2, "paper"); P(5, 6, "red");
  R(14, 5, 2, 8, "grassD"); R(16, 5, 21, 6, "navyD");
  [[17, "red"], [21, "gold"], [25, "waterM"], [29, "paper"], [33, "teal"]].forEach(function(c){
    R(c[0], 5, 3, 3, c[1]); P(c[0], 5, c[1] === "paper" ? "red" : "paper");
  });
  R(16, 8, 21, 1, "stoneM"); DI(16, 8, 21, 1, "stoneL", 0);
  [17, 22, 27, 32].forEach(function(x, i){ R(x, 9, 4, 2, "paper"); R(x, 9, 4, 1, i % 2 ? "navy" : "red"); P(x + 2, 10, "stoneM"); });
  R(37, 5, 2, 8, "grassD"); R(15, 11, 23, 1, "woodL"); R(15, 12, 23, 1, "woodM");
  R(39, 5, 6, 8, "paper"); R(39, 6, 6, 2, "red"); P(40, 6, "paper"); P(42, 6, "paper"); P(41, 7, "paper"); P(43, 7, "paper");
  R(39, 9, 6, 3, "gold"); R(40, 10, 2, 1, "navy"); P(43, 10, "navy"); R(39, 12, 6, 1, "goldD");
  R(3, 12, 9, 3, "paper"); R(11, 12, 1, 3, "stoneL"); R(3, 14, 9, 1, "stoneL"); R(6, 12, 1, 3, "woodL"); R(9, 12, 1, 3, "woodL");
  P(4, 13, "red"); P(5, 13, "stoneM");
  R(5, 9, 7, 3, "stoneL"); R(5, 9, 7, 1, "paper"); R(8, 9, 1, 3, "woodM");
});

S("street-payphone-booth", 1, 1, function(){
  R(3, 1, 10, 1, "stoneL"); R(2, 2, 12, 2, "stoneM"); R(2, 2, 12, 1, "stoneL"); R(13, 2, 1, 2, "stoneD");
  R(3, 4, 10, 9, "stoneM"); R(3, 4, 10, 1, "stoneD"); R(3, 5, 1, 8, "stoneL"); R(12, 5, 1, 8, "stoneD"); R(3, 12, 10, 1, "stoneD");
  R(4, 5, 2, 2, "stoneD"); R(4, 7, 1, 3, "stoneD"); R(4, 10, 2, 2, "stoneD"); P(4, 5, "stoneL"); P(4, 10, "stoneL");
  R(7, 5, 5, 5, "navy"); R(7, 5, 5, 1, "waterM"); P(9, 6, "paper"); R(8, 7, 3, 1, "paper"); R(7, 8, 5, 1, "paper"); P(9, 9, "paper");
  R(7, 10, 4, 2, "stoneD"); DI(7, 10, 4, 2, "stoneL", 0); R(11, 10, 1, 2, "O");
  P(5, 12, "O"); P(4, 13, "O"); P(5, 13, "O");
  R(6, 13, 4, 1, "stoneM"); R(4, 14, 8, 1, "stoneD");
});

S("office-copier", 1, 1, function(){
  R(4, 1, 7, 1, "paper"); R(4, 2, 7, 1, "stoneL"); R(4, 3, 7, 1, "paper"); R(10, 1, 1, 3, "stoneL");
  R(1, 4, 14, 3, "stoneL"); R(1, 4, 14, 1, "paper"); R(1, 6, 14, 1, "stoneM"); R(14, 4, 1, 3, "stoneM");
  R(1, 7, 14, 7, "stoneM"); R(1, 7, 1, 7, "stoneL"); R(14, 7, 1, 7, "stoneD"); R(1, 13, 14, 1, "stoneD");
  R(2, 9, 6, 1, "O"); R(4, 8, 3, 1, "paper");
  R(8, 8, 5, 3, "stoneD"); R(9, 8, 3, 1, "grassL"); R(9, 9, 3, 1, "grassM");
  P(9, 10, "red"); P(10, 10, "paper"); P(11, 10, "gold");
  R(2, 11, 12, 1, "stoneD"); R(2, 12, 12, 1, "paper");
  R(2, 14, 2, 1, "stoneD"); R(12, 14, 2, 1, "stoneD");
});

S("office-paper-cutter", 1, 1, function(){
  R(2, 5, 2, 5, "stoneD"); P(2, 5, "stoneM");
  R(4, 5, 10, 1, "stoneL"); R(4, 6, 10, 1, "stoneM"); P(12, 5, "paper");
  line(3, 5, 5, 3, "stoneL"); line(4, 5, 6, 3, "stoneD");
  R(5, 1, 3, 2, "red"); R(7, 1, 1, 2, "redD");
  R(5, 8, 8, 2, "paper"); R(5, 9, 8, 1, "stoneL");
  R(1, 10, 14, 1, "stoneL"); R(1, 11, 14, 1, "stoneD");
  R(2, 12, 2, 3, "stoneD"); R(12, 12, 2, 3, "stoneD"); R(2, 12, 1, 3, "stoneM"); R(3, 13, 9, 1, "stoneM");
});

S("shop-record-bin", 1, 1, function(){
  R(2, 3, 2, 5, "navy"); R(4, 4, 1, 4, "gold"); R(11, 4, 3, 4, "paper"); P(12, 5, "red"); R(12, 6, 2, 1, "stoneM"); R(14, 5, 1, 3, "teal");
  R(1, 8, 14, 1, "woodL");
  R(5, 2, 6, 7, "red"); R(10, 2, 1, 7, "redD"); R(5, 8, 6, 1, "redD"); R(6, 3, 4, 4, "gold"); R(7, 4, 2, 2, "O"); P(7, 4, "stoneM");
  R(1, 9, 14, 5, "woodM"); R(1, 9, 1, 5, "woodL"); R(14, 9, 1, 5, "woodD"); R(1, 11, 14, 1, "woodD"); R(1, 13, 14, 1, "woodD");
  R(6, 9, 4, 2, "paper"); P(7, 10, "stoneM"); P(8, 10, "stoneM");
  R(2, 14, 3, 1, "woodD"); R(11, 14, 3, 1, "woodD");
});

S("sign-on-air", 1, 1, function(){
  R(1, 1, 14, 11, "redD"); R(1, 1, 14, 1, "red"); R(1, 1, 1, 11, "red"); R(2, 2, 12, 9, "red");
  R(5, 3, 3, 1, "paper"); P(5, 4, "paper"); P(7, 4, "paper"); R(5, 5, 3, 1, "paper");
  R(9, 3, 1, 3, "paper"); R(11, 3, 1, 3, "paper"); P(10, 4, "paper");
  P(5, 7, "paper"); R(4, 8, 3, 1, "paper"); P(4, 9, "paper"); P(6, 9, "paper");
  R(8, 7, 1, 3, "paper");
  R(10, 7, 2, 2, "paper"); P(10, 9, "paper"); P(12, 9, "paper");
  R(7, 12, 2, 1, "stoneD");
});
