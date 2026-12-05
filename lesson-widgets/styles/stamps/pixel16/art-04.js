S("furniture-chair", 1, 1, function(){
  R(4, 2, 8, 6, "woodM"); R(4, 2, 8, 1, "woodL"); R(4, 2, 1, 6, "woodL"); R(11, 2, 1, 6, "woodD");
  R(6, 3, 1, 4, "woodD"); R(9, 3, 1, 4, "woodD");
  R(3, 8, 10, 4, "woodL"); R(3, 11, 10, 1, "woodD"); R(12, 8, 1, 3, "woodM");
  R(4, 8, 8, 2, "red"); R(4, 10, 8, 1, "redD"); P(5, 8, "gold");
  R(3, 12, 2, 3, "woodD"); R(11, 12, 2, 3, "woodD"); P(3, 12, "woodM");
});

S("furniture-desk-student", 1, 1, function(){
  R(2, 2, 12, 6, "woodL"); R(13, 2, 1, 6, "woodM"); R(2, 8, 12, 1, "woodM");
  R(4, 3, 5, 3, "red"); R(4, 3, 1, 3, "redD"); R(4, 6, 5, 1, "paper");
  line(10, 5, 12, 3, "gold"); P(11, 6, "woodD");
  R(3, 9, 1, 5, "navyD"); R(12, 9, 1, 5, "navyD");
  R(4, 9, 8, 2, "woodD"); R(4, 9, 8, 1, "woodM");
  R(5, 12, 6, 1, "woodL"); R(5, 13, 6, 1, "woodD");
});

S("furniture-bench", 2, 1, function(){
  R(2, 5, 28, 3, "woodL"); R(2, 8, 28, 2, "woodM"); R(2, 10, 28, 1, "woodD"); R(29, 5, 1, 5, "woodM");
  R(5, 6, 6, 1, "woodM"); R(14, 6, 5, 1, "woodM"); P(8, 5, "paper");
  R(3, 11, 3, 3, "woodD"); R(26, 11, 3, 3, "woodD"); R(3, 11, 1, 3, "woodM"); R(26, 11, 1, 3, "woodM");
  R(6, 12, 20, 1, "woodD");
  R(20, 2, 6, 4, "navy"); R(20, 2, 6, 1, "navyD"); R(25, 3, 1, 3, "navyD"); P(22, 4, "gold");
});

S("furniture-table-long", 3, 1, function(){
  R(1, 3, 46, 6, "woodL"); R(46, 3, 1, 6, "woodM");
  DI(2, 3, 44, 1, "paper", 0);
  R(12, 7, 6, 1, "woodM"); R(38, 7, 6, 1, "woodM"); R(22, 4, 4, 1, "woodM");
  R(1, 9, 46, 2, "woodM"); R(1, 11, 46, 1, "woodD");
  R(3, 12, 3, 3, "woodD"); R(42, 12, 3, 3, "woodD"); R(3, 12, 1, 3, "woodM"); R(6, 13, 36, 1, "woodD");
  R(4, 4, 6, 4, "paper"); R(4, 7, 6, 1, "stoneL"); R(5, 5, 3, 1, "stoneM");
  R(20, 4, 3, 3, "red"); R(20, 6, 3, 1, "redD"); P(23, 5, "redD");
  R(29, 4, 6, 4, "teal"); R(29, 7, 6, 1, "tealD"); R(30, 5, 4, 1, "paper");
});

S("furniture-desk", 2, 1, function(){
  R(1, 3, 30, 5, "woodL"); R(1, 8, 30, 1, "woodM"); R(3, 4, 26, 3, "navy");
  R(1, 9, 30, 5, "woodM"); R(1, 14, 30, 1, "woodD");
  R(2, 9, 8, 5, "woodD"); R(3, 10, 6, 3, "woodM"); P(5, 11, "gold");
  R(22, 9, 8, 5, "woodD"); R(23, 10, 6, 3, "woodM"); P(26, 11, "gold");
  R(10, 9, 12, 5, "woodD"); R(11, 10, 10, 3, "O");
  R(5, 4, 6, 3, "paper"); R(5, 6, 6, 1, "stoneL");
  R(14, 4, 5, 2, "red"); R(14, 6, 5, 1, "redD");
  R(23, 4, 3, 3, "gold"); R(25, 4, 1, 3, "goldD"); P(24, 3, "gold");
});

S("furniture-stool", 1, 1, function(){
  line(5, 9, 3, 14, "stoneM"); line(10, 9, 12, 14, "stoneD"); R(8, 9, 1, 5, "stoneD");
  R(4, 12, 8, 1, "stoneL");
  R(5, 4, 6, 1, "teal"); R(4, 5, 8, 2, "teal"); R(4, 7, 8, 1, "tealD"); R(5, 8, 6, 1, "tealD");
  P(5, 5, "paper"); P(6, 5, "paper");
});

S("furniture-cabinet", 1, 1, function(){
  R(3, 1, 10, 1, "stoneL"); R(3, 2, 10, 12, "stoneM"); R(3, 2, 1, 12, "stoneL"); R(12, 2, 1, 12, "stoneD");
  R(4, 5, 8, 1, "stoneD"); R(4, 9, 8, 1, "stoneD"); R(3, 14, 10, 1, "stoneD");
  R(6, 2, 4, 1, "paper"); R(7, 3, 2, 1, "stoneD");
  R(6, 6, 4, 1, "paper"); R(7, 7, 2, 1, "stoneD");
  R(6, 10, 4, 1, "paper"); R(7, 11, 2, 1, "stoneD");
  P(10, 3, "goldD");
});

S("furniture-coat-rail", 1, 1, function(){
  R(7, 2, 1, 11, "woodL"); R(8, 2, 1, 11, "woodD"); R(7, 1, 2, 1, "gold");
  R(4, 3, 3, 1, "woodD"); R(9, 3, 3, 1, "woodD"); P(4, 2, "woodD"); P(11, 2, "woodD");
  R(3, 4, 4, 8, "navy"); R(6, 4, 1, 8, "navyD"); R(3, 12, 4, 1, "navyD"); P(4, 4, "stoneL"); P(3, 7, "navyD");
  R(9, 4, 2, 5, "red"); R(10, 4, 1, 5, "redD"); P(9, 9, "gold"); P(10, 9, "gold");
  R(5, 13, 6, 2, "woodD"); R(5, 13, 6, 1, "woodM");
});

S("furniture-counter", 3, 1, function(){
  R(1, 3, 46, 4, "woodL"); R(1, 7, 46, 1, "woodM");
  R(2, 8, 44, 6, "woodM"); R(2, 14, 44, 1, "woodD");
  R(4, 9, 12, 4, "woodD"); R(5, 10, 10, 2, "woodM");
  R(18, 9, 12, 4, "woodD"); R(19, 10, 10, 2, "woodM");
  R(32, 9, 12, 4, "woodD"); R(33, 10, 10, 2, "woodM");
  R(8, 4, 3, 2, "gold"); R(10, 4, 1, 2, "goldD"); P(9, 3, "gold");
  R(20, 3, 8, 3, "paper"); R(23, 3, 1, 3, "stoneL"); R(21, 4, 2, 1, "stoneM"); R(25, 4, 2, 1, "stoneM");
  R(37, 4, 5, 2, "paper"); R(37, 5, 5, 1, "stoneL"); P(34, 4, "navy");
});

S("clutter-cup", 1, 1, function(){
  R(6, 8, 5, 1, "woodD"); R(6, 9, 5, 4, "paper"); R(10, 9, 1, 4, "stoneL");
  R(6, 10, 4, 1, "red");
  P(11, 10, "stoneL"); P(12, 10, "stoneL"); P(12, 11, "stoneL"); P(11, 12, "stoneL");
  R(5, 13, 7, 1, "stoneL"); R(6, 14, 5, 1, "stoneM");
});

S("clutter-papers", 1, 1, function(){
  R(3, 4, 7, 8, "paper"); R(3, 11, 7, 1, "stoneL");
  R(4, 5, 4, 1, "stoneM"); R(4, 7, 2, 1, "stoneM"); R(4, 9, 2, 1, "stoneM");
  R(6, 6, 7, 8, "paper"); R(12, 6, 1, 8, "stoneL"); R(6, 13, 7, 1, "stoneL");
  R(7, 8, 4, 1, "stoneM"); R(7, 10, 3, 1, "stoneM"); R(10, 11, 2, 2, "red"); P(7, 7, "stoneL");
});

S("clutter-pigeon", 1, 1, function(){
  R(5, 7, 7, 4, "stoneM"); R(6, 6, 5, 1, "stoneM"); R(4, 8, 1, 2, "stoneM");
  R(12, 8, 3, 2, "stoneD"); R(7, 7, 5, 3, "stoneD"); R(8, 8, 3, 1, "stoneM");
  R(5, 10, 7, 1, "stoneD"); R(5, 9, 2, 1, "stoneL");
  R(4, 6, 3, 2, "teal"); R(3, 4, 3, 3, "stoneM"); P(4, 5, "red"); P(2, 5, "gold");
  R(6, 11, 1, 3, "redD"); R(9, 11, 1, 3, "redD"); R(5, 14, 2, 1, "redD"); R(8, 14, 2, 1, "redD");
});
