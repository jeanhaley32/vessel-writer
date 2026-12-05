S("street-a-frame-sign", 1, 1, function(){
  R(6, 1, 4, 1, "stoneD"); R(4, 2, 8, 1, "woodL");
  R(3, 3, 10, 11, "woodM"); R(3, 3, 10, 1, "woodL"); R(3, 3, 1, 11, "woodL"); R(12, 3, 1, 11, "woodD"); R(3, 13, 10, 1, "woodD");
  R(4, 4, 8, 8, "paper"); R(4, 4, 8, 2, "red"); P(6, 5, "paper"); P(8, 5, "paper"); P(10, 5, "paper");
  R(5, 7, 6, 1, "stoneM"); R(5, 9, 4, 1, "stoneM"); P(10, 9, "gold"); R(4, 11, 8, 1, "stoneL");
  R(4, 14, 2, 1, "woodD"); R(10, 14, 2, 1, "woodD");
});

S("street-broom-cart", 2, 1, function(){
  line(4, 1, 2, 10, "woodL"); R(1, 10, 5, 1, "woodD"); R(1, 11, 5, 3, "gold"); R(5, 11, 1, 3, "goldD"); R(1, 14, 5, 1, "goldD");
  R(10, 2, 6, 2, "navyD"); P(11, 2, "navy"); P(14, 3, "navy");
  R(5, 4, 20, 1, "stoneL"); R(5, 5, 20, 1, "stoneM");
  R(6, 6, 18, 7, "navy"); R(21, 6, 3, 7, "navyD"); R(6, 12, 18, 1, "navyD");
  R(10, 8, 8, 1, "paper"); R(10, 10, 5, 1, "paper");
  R(24, 8, 5, 1, "stoneM"); R(28, 4, 1, 5, "stoneM"); R(27, 4, 3, 1, "woodD");
  R(9, 10, 3, 5, "stoneD"); R(8, 11, 5, 3, "stoneD"); P(10, 12, "stoneL");
  R(20, 10, 3, 5, "stoneD"); R(19, 11, 5, 3, "stoneD"); P(21, 12, "stoneL");
});

S("street-busker", 1, 1, function(){
  R(6, 11, 2, 3, "navyD"); R(8, 11, 2, 3, "navyD"); R(5, 14, 3, 1, "woodD"); R(8, 14, 3, 1, "woodD");
  R(5, 5, 6, 6, "teal"); R(10, 5, 1, 6, "tealD"); R(4, 6, 1, 3, "teal");
  R(6, 2, 4, 3, "skin"); R(6, 1, 4, 2, "woodD"); P(7, 3, "O"); P(9, 3, "O"); P(9, 4, "skinS");
  line(7, 9, 13, 5, "woodM"); P(13, 4, "woodD");
  R(3, 8, 5, 4, "woodL"); R(3, 11, 5, 1, "woodM"); R(5, 9, 2, 2, "woodD"); P(10, 7, "skin");
  R(11, 13, 4, 2, "navyD"); R(12, 13, 2, 1, "red"); P(13, 13, "gold");
});

S("street-cafe-table", 1, 1, function(){
  // a round marble bistro table on a cast-iron pedestal, a cup and saucer on it
  R(4, 2, 8, 1, "stoneD"); R(2, 3, 12, 1, "stoneD"); R(1, 4, 14, 4, "stoneD"); R(2, 8, 12, 1, "stoneD");
  R(4, 3, 8, 1, "paper"); R(2, 4, 12, 3, "paper"); R(3, 7, 10, 1, "stoneL"); R(4, 8, 8, 1, "stoneM");
  P(3, 4, "stoneL"); P(12, 5, "stoneL"); P(6, 6, "stoneL");
  R(8, 4, 3, 1, "stoneM"); R(8, 3, 3, 1, "woodD"); P(9, 3, "woodM"); P(11, 3, "woodD");
  R(7, 9, 2, 4, "O"); R(6, 12, 4, 1, "O"); R(4, 13, 8, 1, "O"); R(3, 14, 10, 1, "stoneD");
});

S("street-bistro-chair", 1, 1, function(){
  // a bentwood bistro chair facing west, toward the table beside it: cane seat, curved back on the right
  R(10, 1, 4, 1, "woodD"); R(12, 1, 2, 9, "woodD"); R(12, 2, 1, 7, "woodM"); R(10, 2, 1, 2, "woodD");
  R(2, 8, 11, 2, "woodD"); R(3, 8, 9, 1, "woodL"); R(3, 9, 9, 1, "gold");
  P(4, 9, "goldD"); P(6, 9, "goldD"); P(8, 9, "goldD"); P(10, 9, "goldD");
  R(3, 10, 1, 5, "O"); R(11, 10, 1, 5, "O"); R(5, 10, 1, 4, "O"); R(9, 10, 1, 4, "O");
  R(3, 12, 9, 1, "woodD"); R(2, 15, 11, 1, "stoneD");
});

S("street-cart", 2, 1, function(){
  R(8, 1, 16, 1, "red"); R(4, 2, 24, 2, "red"); R(2, 4, 28, 2, "red"); R(2, 5, 28, 1, "redD");
  [6, 10, 14, 18, 22, 26].forEach(function(x){ R(x, 2, 2, 4, "paper"); });
  DI(2, 6, 28, 1, "red", 0); R(5, 6, 1, 2, "stoneD"); R(26, 6, 1, 2, "stoneD");
  R(8, 7, 5, 1, "woodL"); R(9, 7, 3, 1, "red"); R(16, 7, 6, 1, "stoneL");
  R(4, 8, 24, 1, "stoneL"); R(4, 9, 24, 4, "stoneM"); R(4, 9, 1, 4, "stoneL"); R(26, 9, 2, 4, "stoneD"); R(4, 13, 24, 1, "stoneD");
  R(6, 9, 10, 4, "navyD"); R(7, 10, 8, 1, "gold"); R(9, 11, 4, 1, "paper");
  R(18, 9, 6, 3, "stoneD"); P(19, 10, "stoneL");
  R(28, 9, 3, 1, "stoneM"); R(30, 7, 1, 3, "stoneM"); R(1, 11, 3, 1, "stoneM");
  R(7, 11, 3, 4, "stoneD"); R(6, 12, 5, 2, "stoneD"); P(8, 12, "stoneL");
  R(21, 11, 3, 4, "stoneD"); R(20, 12, 5, 2, "stoneD"); P(22, 12, "stoneL");
});

S("street-chalkboard-specials", 1, 1, function(){
  R(5, 1, 6, 1, "woodL"); R(3, 2, 10, 12, "woodM"); R(3, 2, 10, 1, "woodL"); R(3, 2, 1, 12, "woodL"); R(12, 2, 1, 12, "woodD"); R(3, 13, 10, 1, "woodD");
  R(4, 3, 8, 8, "tealD"); R(4, 12, 8, 1, "woodM");
  R(5, 4, 6, 1, "paper"); R(5, 6, 4, 1, "stoneL"); R(5, 8, 5, 1, "stoneL"); R(5, 10, 3, 1, "stoneL");
  P(10, 6, "gold"); P(10, 8, "gold"); P(9, 10, "gold");
  R(3, 14, 2, 1, "woodD"); R(11, 14, 2, 1, "woodD");
});

S("street-door-lamp", 1, 1, function(){
  R(5, 1, 6, 1, "navyD"); R(7, 2, 2, 2, "navyD"); R(6, 4, 4, 1, "navyD"); R(5, 5, 6, 1, "navyD");
  R(6, 6, 4, 4, "gold"); R(9, 6, 1, 4, "goldD"); P(6, 6, "paper"); P(6, 7, "paper");
  R(5, 6, 1, 4, "navyD"); R(10, 6, 1, 4, "navyD"); R(5, 10, 6, 1, "navyD"); R(7, 11, 2, 1, "navyD");
});

S("street-grate-drain", 1, 1, function(){
  R(2, 3, 12, 10, "stoneM"); R(2, 12, 12, 1, "stoneD"); R(13, 3, 1, 10, "stoneD"); R(2, 3, 12, 1, "stoneL");
  R(4, 5, 8, 6, "O"); R(5, 5, 1, 6, "stoneM"); R(7, 5, 1, 6, "stoneM"); R(9, 5, 1, 6, "stoneM");
  P(6, 9, "waterM"); P(10, 7, "waterM"); P(8, 10, "navy");
}, {outline:false});

S("street-hanging-sign", 1, 1, function(){
  R(2, 1, 12, 1, "navyD"); P(2, 2, "navyD"); P(13, 2, "navyD"); R(4, 2, 1, 2, "stoneD"); R(11, 2, 1, 2, "stoneD");
  R(3, 4, 10, 7, "woodM"); R(3, 4, 10, 1, "woodL"); R(3, 4, 1, 7, "woodL"); R(12, 4, 1, 7, "woodD"); R(3, 10, 10, 1, "woodD");
  R(4, 5, 8, 5, "navy"); R(5, 6, 6, 1, "gold"); R(6, 8, 4, 1, "paper");
});

S("street-hydrant", 1, 1, function(){
  R(7, 1, 2, 1, "goldD"); R(6, 2, 4, 1, "red"); R(5, 3, 6, 2, "red"); R(5, 5, 6, 1, "redD");
  R(6, 6, 4, 7, "red"); R(9, 6, 1, 7, "redD"); P(6, 3, "paper"); P(6, 7, "paper");
  R(3, 7, 3, 3, "red"); R(10, 7, 3, 3, "red"); R(12, 7, 1, 3, "redD");
  R(2, 7, 1, 3, "gold"); R(13, 7, 1, 3, "goldD"); R(7, 8, 2, 2, "redD"); P(7, 8, "gold");
  R(5, 13, 6, 2, "redD"); R(5, 13, 6, 1, "red");
});

S("street-iron-fence", 3, 1, function(){
  R(1, 13, 46, 1, "stoneL"); R(1, 14, 46, 1, "stoneM");
  R(1, 5, 46, 1, "navy"); R(1, 6, 46, 1, "navyD"); R(1, 11, 46, 1, "navy"); R(1, 12, 46, 1, "navyD");
  for (let x = 3; x < 46; x += 4){ R(x, 4, 1, 9, "navy"); P(x, 2, "navy"); R(x - 1, 3, 3, 1, "navy"); }
  [1, 22, 43].forEach(function(x){ R(x, 3, 3, 10, "navyD"); R(x, 3, 1, 10, "navy"); R(x, 1, 3, 2, "navy"); P(x, 1, "stoneL"); });
});
