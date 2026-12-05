/* art-nyc-11.js: NYC 1998, the walk-up's front hall and stairwell, drawn after Jean's map reports of 2026-11-17.
   pixel16 kit, 16 px tiles, light from the upper left, front (three-quarter) view like the rest of the nyc set. */

S("nyc-doormat", 1, 1, function(){
  // A worn coir doormat inside a tenement door: bristle brown with a dark rubber border, scuffed pale in the middle.
  R(1, 5, 14, 8, "woodD");
  R(2, 6, 12, 6, "woodM");
  for (var y = 6; y < 12; y++) for (var x = 2 + (y % 2); x < 14; x += 2) P(x, y, "woodL");
  R(5, 8, 6, 2, "woodM"); P(6, 8, "stoneM"); P(9, 9, "stoneM");
  R(1, 12, 14, 1, "O");
}, {outline:false});

S("nyc-umbrella-stand", 1, 1, function(){
  // A cast-iron umbrella stand with a brass band: a black umbrella with a crook handle and a red one with a straight grip.
  R(5, 3, 2, 5, "O"); P(6, 3, "navyD"); R(5, 7, 2, 1, "navyD");
  P(6, 2, "woodM"); P(6, 1, "woodM"); P(7, 0, "woodM"); P(8, 1, "woodM"); P(8, 2, "woodD");
  R(9, 4, 2, 4, "red"); R(10, 4, 1, 4, "redD"); P(9, 4, "paper");
  R(9, 2, 2, 2, "woodL"); P(10, 3, "woodM");
  R(4, 8, 8, 1, "stoneM");
  R(4, 9, 8, 6, "navyD"); R(4, 9, 1, 6, "navy"); R(11, 9, 1, 6, "O");
  R(4, 11, 8, 1, "goldD"); P(5, 11, "gold");
  R(3, 15, 10, 1, "O");
});

S("nyc-stair-flight", 1, 2, function(){
  // A narrow tenement flight climbing north: worn stone treads between a turned wooden banister and the brick
  // stringer wall, darker toward the top where the light runs out, a newel post at the foot.
  R(13, 0, 3, 32, "stoneD"); R(13, 0, 1, 32, "stoneM");
  for (var s = 0; s < 8; s++){
    var y = s * 4, dim = s < 2;
    R(3, y, 10, 2, dim ? "stoneM" : "stoneL"); R(3, y + 2, 10, 1, "stoneM"); R(3, y + 3, 10, 1, "stoneD");
    if (!dim) R(6, y, 4, 1, "paper");
  }
  R(1, 0, 2, 28, "woodM"); R(1, 0, 1, 28, "woodL");
  for (var b = 2; b < 28; b += 4) P(2, b, "woodD");
  R(0, 26, 3, 6, "woodD"); R(0, 26, 3, 1, "woodL"); P(1, 25, "woodM");
});
