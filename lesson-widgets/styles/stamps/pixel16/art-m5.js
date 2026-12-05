S("street-lamp@modern", 1, 1, function(){
  R(5, 3, 2, 10, "stoneM"); R(5, 3, 1, 10, "stoneL"); R(5, 9, 2, 1, "red"); P(6, 9, "redD");
  R(5, 2, 9, 1, "stoneL"); R(9, 3, 5, 1, "stoneM"); R(13, 2, 1, 2, "stoneD");
  R(9, 4, 5, 1, "paper"); R(11, 4, 2, 1, "gold");
  R(4, 13, 4, 2, "stoneM"); R(4, 13, 4, 1, "stoneL"); R(7, 13, 1, 2, "stoneD");
});

S("fixture-pillar@modern", 1, 1, function(){
  R(4, 1, 8, 2, "paper"); R(4, 3, 8, 1, "stoneL"); R(11, 1, 1, 3, "stoneL");
  R(4, 4, 8, 11, "stoneL"); R(4, 4, 1, 11, "paper"); R(9, 4, 1, 11, "stoneM"); R(10, 4, 2, 11, "stoneD");
  DI(10, 4, 1, 11, "stoneM", 0); R(5, 9, 4, 1, "stoneM");
  P(6, 7, "stoneM"); P(8, 7, "stoneM"); P(6, 12, "stoneM"); P(8, 12, "stoneM");
  R(4, 14, 6, 1, "stoneM");
});

S("furniture-chair@modern", 1, 1, function(){
  R(4, 2, 8, 5, "stoneL"); R(4, 3, 1, 4, "paper"); R(11, 3, 1, 4, "stoneM");
  R(5, 2, 6, 1, "red"); P(10, 2, "redD"); X(4, 2); X(11, 2); R(7, 4, 2, 1, "stoneM");
  R(3, 7, 10, 3, "paper"); R(4, 7, 8, 1, "stoneL"); R(12, 7, 1, 3, "stoneL"); R(3, 10, 10, 1, "stoneM");
  X(3, 10); X(12, 10);
  line(4, 11, 3, 14, "stoneD"); line(11, 11, 12, 14, "stoneD"); R(6, 11, 1, 3, "stoneM"); R(9, 11, 1, 3, "stoneM");
});

S("furniture-bench@modern", 2, 1, function(){
  R(2, 4, 28, 5, "woodL"); R(2, 6, 28, 1, "woodD"); R(29, 4, 1, 5, "woodM"); R(5, 4, 4, 1, "paper");
  R(2, 9, 28, 1, "paper"); R(2, 10, 28, 1, "woodM"); DI(2, 10, 28, 1, "woodL", 0);
  R(19, 5, 7, 3, "red"); R(19, 7, 7, 1, "redD"); R(25, 5, 1, 3, "redD"); P(20, 5, "paper");
  R(4, 11, 2, 4, "stoneD"); R(4, 11, 1, 4, "stoneM"); R(26, 11, 2, 4, "stoneD"); R(26, 11, 1, 4, "stoneM");
  R(6, 11, 20, 1, "stoneD");
});

S("furniture-desk@modern", 2, 1, function(){
  R(1, 6, 30, 4, "paper"); R(30, 6, 1, 4, "stoneL"); R(1, 10, 30, 1, "stoneL"); R(1, 11, 30, 1, "stoneM");
  R(2, 12, 2, 3, "stoneD"); R(2, 12, 1, 3, "stoneM"); R(28, 12, 2, 3, "stoneD"); R(28, 12, 1, 3, "stoneM");
  R(20, 12, 7, 3, "stoneL"); R(20, 12, 7, 1, "paper"); R(26, 12, 1, 3, "stoneM"); R(22, 13, 3, 1, "stoneD");
  R(2, 8, 4, 1, "stoneD"); line(4, 8, 3, 4, "stoneD"); line(3, 4, 5, 2, "stoneD"); R(5, 2, 4, 1, "red"); R(6, 3, 2, 1, "gold");
  R(9, 1, 12, 5, "stoneD"); R(9, 1, 12, 1, "stoneM"); R(10, 2, 10, 3, "navyD");
  R(11, 2, 4, 1, "teal"); R(12, 3, 5, 1, "tealD"); R(11, 4, 3, 1, "teal"); P(17, 2, "gold");
  R(14, 6, 2, 1, "stoneD"); R(12, 7, 6, 1, "stoneD");
  R(9, 9, 10, 1, "stoneM"); DI(9, 9, 10, 1, "stoneL", 0); P(20, 9, "stoneM");
  R(24, 8, 3, 1, "navyD"); P(26, 8, "teal");
});

S("furniture-desk-student@modern", 1, 1, function(){
  R(2, 5, 12, 4, "paper"); R(13, 5, 1, 4, "stoneL"); R(2, 9, 12, 1, "stoneM");
  R(3, 10, 1, 4, "stoneD"); R(12, 10, 1, 4, "stoneD"); R(2, 14, 3, 1, "stoneD"); R(11, 14, 3, 1, "stoneD");
  R(4, 11, 8, 1, "stoneM");
  R(3, 1, 7, 5, "stoneM"); R(3, 1, 7, 1, "stoneL"); R(4, 2, 5, 3, "navyD"); R(5, 3, 3, 1, "teal"); P(7, 2, "gold");
  R(3, 6, 7, 2, "stoneL"); DI(4, 6, 5, 1, "stoneM", 0); P(9, 7, "stoneM");
  R(10, 5, 3, 3, "red"); R(12, 5, 1, 3, "redD"); DI(10, 5, 3, 1, "stoneL", 0);
});

S("furniture-cabinet@modern", 1, 1, function(){
  R(3, 1, 10, 2, "stoneL"); R(3, 1, 10, 1, "paper");
  R(3, 3, 10, 11, "stoneM"); R(3, 3, 1, 11, "stoneL"); R(12, 3, 1, 11, "stoneD"); R(3, 14, 10, 1, "stoneD");
  DI(4, 3, 1, 11, "stoneL", 1); R(4, 6, 8, 1, "stoneD"); R(4, 10, 8, 1, "stoneD");
  [3, 7, 11].forEach(function(y, i){
    R(5, y, 6, 1, "stoneL"); R(5, y + 1, 6, 1, "stoneD"); R(7, y + 2, 2, 1, i ? "paper" : "red");
  });
});

S("furniture-table-long@modern", 3, 1, function(){
  R(1, 4, 46, 5, "paper"); R(46, 4, 1, 5, "stoneL"); R(1, 9, 46, 1, "stoneL"); R(1, 10, 46, 1, "stoneM");
  R(4, 11, 2, 3, "stoneD"); R(4, 11, 1, 3, "stoneM"); R(42, 11, 2, 3, "stoneD"); R(42, 11, 1, 3, "stoneM");
  R(3, 14, 4, 1, "stoneD"); R(41, 14, 4, 1, "stoneD"); R(6, 12, 36, 1, "stoneM");
  R(8, 4, 6, 3, "teal"); R(8, 6, 6, 1, "tealD");
  R(4, 5, 6, 3, "paper"); R(4, 8, 6, 1, "stoneL"); P(10, 7, "stoneL"); R(5, 6, 3, 1, "stoneM");
  R(20, 5, 3, 3, "red"); P(21, 5, "woodD"); R(22, 6, 1, 2, "redD"); P(23, 6, "redD");
  R(29, 1, 9, 4, "stoneD"); R(29, 1, 9, 1, "stoneM"); R(30, 2, 7, 2, "navyD"); R(31, 2, 3, 1, "teal"); P(35, 3, "gold");
  R(29, 5, 9, 3, "stoneL"); DI(30, 5, 7, 2, "stoneM", 0); R(32, 7, 3, 1, "stoneM");
  R(41, 4, 3, 4, "waterL"); R(41, 4, 3, 1, "paper"); R(41, 6, 3, 2, "teal");
});

S("street-bench@modern", 2, 1, function(){
  R(2, 1, 2, 14, "stoneM"); R(2, 1, 1, 14, "stoneL"); R(28, 1, 2, 14, "stoneD"); R(28, 1, 1, 14, "stoneM");
  R(4, 2, 24, 2, "woodL"); R(4, 3, 24, 1, "woodM"); R(4, 5, 24, 2, "woodL"); R(4, 6, 24, 1, "woodM");
  R(4, 8, 24, 4, "woodL"); R(4, 9, 24, 1, "woodM"); R(4, 11, 24, 1, "woodD");
  for (var x = 4; x < 28; x++) if (hash(x, 8, 3) < .12) P(x, 10, "woodM");
  R(4, 12, 24, 1, "stoneD"); R(15, 13, 2, 2, "stoneD");
  P(9, 8, "paper"); P(20, 5, "paper");
});

S("sign-board@modern", 1, 1, function(){
  R(3, 1, 10, 11, "navyD"); R(3, 3, 1, 9, "navy"); R(3, 1, 10, 2, "red"); R(12, 1, 1, 2, "redD");
  R(5, 5, 4, 1, "paper"); R(9, 4, 1, 3, "paper"); P(10, 5, "paper");
  R(5, 8, 6, 1, "stoneL"); R(5, 10, 4, 1, "stoneM");
  R(7, 12, 2, 1, "stoneM"); P(7, 12, "stoneL");
  R(5, 13, 6, 2, "stoneM"); R(5, 13, 6, 1, "stoneL"); R(10, 13, 1, 2, "stoneD");
});

S("fixture-window@modern", 1, 1, function(){
  R(1, 1, 14, 12, "stoneM"); R(1, 1, 14, 1, "stoneL"); R(1, 1, 1, 12, "stoneL"); R(1, 12, 14, 1, "stoneD");
  R(2, 2, 12, 10, "waterM"); R(2, 2, 12, 5, "waterL"); DI(2, 7, 12, 2, "waterL", 0);
  R(4, 3, 3, 1, "paper"); R(3, 4, 5, 1, "paper"); P(11, 3, "paper"); R(10, 4, 3, 1, "paper");
  DI(2, 10, 12, 1, "stoneL", 0);
  line(10, 11, 13, 8, "waterL"); line(3, 11, 5, 9, "waterL");
  R(8, 2, 1, 10, "stoneM");
});
