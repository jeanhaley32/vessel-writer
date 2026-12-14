S("street-cafe-table", 1, 1, function(){
  // a round marble bistro table seen from above: rim and thickness, iron pedestal and tripod foot, coffee cup and a croissant plate on top
  R(4, 2, 8, 1, "paper"); R(2, 3, 12, 1, "paper"); R(1, 4, 14, 3, "paper"); R(2, 7, 12, 1, "paper"); R(4, 8, 8, 1, "paper");
  R(4, 2, 4, 1, "stoneL"); R(2, 3, 2, 1, "stoneL"); R(1, 4, 1, 2, "stoneL"); R(13, 6, 2, 1, "stoneM"); R(11, 7, 2, 1, "stoneM"); R(10, 8, 2, 1, "stoneM"); P(14, 5, "stoneL");
  R(2, 8, 2, 1, "stoneL"); R(4, 9, 8, 1, "stoneM"); R(12, 8, 2, 1, "stoneM"); P(3, 9, "stoneL"); R(5, 10, 6, 1, "stoneD"); P(1, 7, "stoneL"); P(14, 6, "stoneM");
  P(12, 3, "stoneL"); P(3, 7, "stoneL");
  // pedestal and tripod
  R(7, 11, 2, 2, "navy"); R(8, 11, 1, 2, "navyD"); R(6, 12, 4, 1, "navyD"); R(5, 13, 6, 1, "navyD"); R(3, 14, 3, 1, "navyD"); R(10, 14, 3, 1, "navyD"); P(7, 12, "stoneM"); P(6, 13, "navy");
  // saucer and coffee cup, a croissant on a plate
  R(2, 5, 6, 2, "stoneL"); R(3, 7, 4, 1, "stoneM"); P(2, 5, "paper");
  R(3, 3, 4, 3, "red"); R(3, 3, 4, 1, "woodM"); P(3, 3, "paper"); P(4, 3, "woodD"); P(5, 3, "woodD"); R(6, 4, 1, 2, "redD"); P(7, 4, "red"); P(7, 5, "redD"); P(3, 4, "paper");
  R(9, 5, 5, 2, "stoneL"); R(10, 7, 3, 1, "stoneM"); P(9, 5, "paper");
  R(10, 4, 3, 2, "gold"); R(9, 5, 5, 1, "gold"); R(10, 6, 3, 1, "goldD"); P(10, 4, "paper"); P(11, 5, "goldD"); P(13, 5, "goldD"); P(9, 5, "goldD");
});

S("street-chalkboard-specials", 1, 1, function(){
  // a wooden A-frame sandwich board, slate face with chalk writing and a coffee-cup doodle, splayed legs
  R(6, 0, 4, 1, "woodL"); P(5, 1, "woodL"); P(10, 1, "woodD");
  R(3, 1, 10, 13, "woodM"); R(3, 1, 10, 1, "woodL"); R(3, 1, 1, 13, "woodL"); R(12, 1, 1, 13, "woodD"); R(3, 13, 10, 1, "woodD");
  R(4, 2, 8, 9, "navyD"); R(4, 2, 8, 1, "navy"); R(4, 2, 1, 9, "navy"); P(5, 3, "navy");
  R(4, 11, 8, 1, "woodD"); R(5, 12, 6, 1, "woodL"); P(10, 12, "paper");
  // chalk title, cup doodle with steam, price lines
  P(5, 3, "paper"); R(6, 3, 4, 1, "stoneL"); P(10, 3, "paper");
  R(5, 5, 3, 3, "paper"); R(5, 5, 3, 1, "stoneL"); P(6, 6, "stoneL"); P(8, 5, "paper"); P(9, 6, "paper"); P(8, 7, "paper"); R(4, 8, 5, 1, "stoneL");
  P(11, 4, "stoneL"); P(11, 5, "gold"); P(11, 7, "gold"); P(11, 8, "stoneL");
  R(5, 10, 4, 1, "stoneL"); P(10, 10, "stoneL"); P(11, 10, "gold");
  // legs
  R(3, 14, 2, 1, "woodD"); R(2, 15, 2, 1, "woodD"); R(11, 14, 2, 1, "woodD"); R(12, 15, 2, 1, "woodD");
});

S("street-busker", 1, 1, function(){
  // a street musician in a red beanie and teal jacket playing an acoustic guitar, open guitar case with coins at his feet
  R(6, 1, 4, 2, "red"); R(7, 0, 2, 1, "red"); P(6, 1, "paper"); R(6, 2, 4, 1, "redD");
  R(6, 3, 4, 2, "skin"); P(9, 4, "skinS"); P(7, 3, "O"); P(9, 3, "O"); P(6, 4, "woodM"); P(6, 3, "woodM"); R(7, 5, 2, 1, "skinS");
  // body
  R(5, 6, 6, 4, "teal"); R(10, 6, 1, 4, "tealD"); R(5, 6, 1, 1, "paper"); R(4, 7, 1, 3, "teal"); P(11, 7, "tealD"); R(5, 9, 6, 1, "tealD");
  // legs and shoes
  R(6, 10, 2, 2, "navy"); R(8, 10, 2, 2, "navyD"); R(5, 12, 3, 1, "woodD"); R(8, 12, 3, 1, "woodD");
  // guitar: neck rises to the right, body across the lap
  line(8, 8, 13, 4, "woodD"); line(8, 9, 13, 5, "woodM"); R(13, 2, 2, 3, "woodD"); P(14, 2, "gold");
  R(4, 8, 4, 2, "woodL"); R(3, 10, 6, 3, "woodL"); R(3, 12, 6, 1, "woodM"); R(8, 9, 1, 4, "woodM"); R(5, 10, 2, 1, "O"); P(4, 8, "gold"); P(3, 10, "gold"); R(4, 9, 1, 1, "gold");
  R(9, 7, 2, 1, "skin"); P(11, 6, "skin"); R(7, 11, 2, 1, "skin");
  // guitar case with coins
  R(3, 13, 12, 2, "woodD"); R(4, 13, 10, 1, "redD"); R(5, 14, 8, 1, "red"); P(6, 13, "gold"); P(9, 13, "paper"); P(11, 13, "gold"); P(7, 14, "goldD"); P(10, 14, "gold");
});
