S("sign-directory", 1, 1, function(){
  R(3, 1, 10, 11, "stoneD"); R(3, 1, 10, 1, "stoneL"); R(3, 2, 1, 10, "stoneM");
  R(4, 2, 8, 9, "navyD"); R(4, 2, 8, 2, "red"); R(4, 3, 8, 1, "redD"); R(5, 2, 2, 1, "paper");
  [5, 7, 9].forEach(function(y){ R(5, y, 2, 1, "paper"); R(8, y, 3, 1, "stoneL"); });
  P(10, 7, "teal");
  R(5, 12, 1, 2, "stoneM"); R(10, 12, 1, 2, "stoneD");
  R(4, 14, 8, 1, "stoneM"); R(4, 14, 3, 1, "stoneL");
});

S("sign-banner-red", 1, 1, function(){
  R(3, 1, 10, 1, "stoneM"); P(3, 1, "stoneL"); P(2, 1, "stoneD"); P(13, 1, "stoneD");
  R(5, 2, 6, 8, "red"); R(5, 2, 6, 1, "redD"); R(10, 3, 1, 7, "redD");
  R(5, 10, 2, 1, "red"); R(9, 10, 2, 1, "redD"); P(5, 11, "red"); P(10, 11, "redD");
  R(6, 4, 1, 4, "paper"); R(8, 4, 1, 4, "paper"); P(7, 4, "paper"); R(9, 5, 1, 3, "paper");
});

S("sign-exit", 1, 1, function(){
  R(7, 1, 2, 2, "stoneM"); P(8, 1, "stoneD");
  R(1, 3, 14, 7, "grassM"); R(1, 3, 14, 1, "grassL"); R(1, 9, 14, 1, "grassD"); R(14, 4, 1, 5, "grassD");
  R(2, 5, 1, 3, "paper"); P(3, 5, "paper"); P(3, 6, "paper"); P(3, 7, "paper");
  P(5, 5, "paper"); P(7, 5, "paper"); P(6, 6, "paper"); P(5, 7, "paper"); P(7, 7, "paper");
  R(9, 5, 1, 3, "paper");
  R(11, 5, 3, 1, "paper"); R(12, 6, 1, 2, "paper");
});

S("sign-room-number", 1, 1, function(){
  R(2, 3, 12, 8, "stoneD"); R(2, 3, 12, 1, "stoneM"); R(13, 4, 1, 7, "navyD"); R(2, 10, 12, 1, "navyD");
  R(3, 5, 1, 5, "red");
  R(5, 5, 3, 1, "paper"); P(7, 6, "paper"); R(6, 7, 2, 1, "paper"); P(7, 8, "paper"); R(5, 9, 3, 1, "paper");
  R(9, 5, 3, 1, "paper"); P(11, 6, "paper"); R(9, 7, 3, 1, "paper"); P(9, 8, "paper"); R(9, 9, 3, 1, "paper");
});

S("street-taxi", 2, 3, function(){                 // parked along the lane, nose up: a cab as big as the street it is on
  R(3, 4, 26, 40, "gold"); R(27, 4, 2, 40, "goldD"); R(3, 42, 26, 2, "goldD"); X(3, 4); X(28, 4); X(3, 43); X(28, 43);
  R(4, 2, 24, 2, "stoneM"); R(4, 44, 24, 2, "stoneM");
  R(1, 8, 3, 8, "navyD"); R(28, 8, 3, 8, "navyD"); R(1, 30, 3, 8, "navyD"); R(28, 30, 3, 8, "navyD");
  R(6, 15, 20, 6, "navyD"); P(8, 16, "waterL"); P(9, 16, "waterL"); R(6, 31, 20, 4, "navyD");
  R(11, 24, 10, 4, "paper"); R(12, 25, 8, 1, "navyD"); R(12, 27, 8, 1, "goldD");
  for (var y = 6; y < 42; y += 4) { R(3, y, 2, 2, "navyD"); R(27, y + 2, 2, 2, "navyD"); }
  R(5, 4, 4, 2, "paper"); R(23, 4, 4, 2, "paper"); R(5, 42, 4, 2, "red"); R(23, 42, 4, 2, "red");
});

S("street-taxi-h", 3, 2, function(){               // the same cab side-on, for an east-west street
  R(2, 12, 44, 12, "gold"); R(2, 22, 44, 2, "goldD"); X(2, 12); X(45, 12); X(2, 23); X(45, 23);
  R(12, 4, 22, 9, "gold"); R(14, 6, 8, 6, "navyD"); R(24, 6, 8, 6, "navyD"); P(15, 7, "waterL"); P(25, 7, "waterL");
  R(19, 1, 10, 3, "paper"); R(20, 2, 8, 1, "navyD");
  for (var x = 4; x < 44; x += 4) { R(x, 17, 2, 1, "navyD"); R(x + 2, 18, 2, 1, "navyD"); }
  R(8, 21, 9, 8, "navyD"); R(31, 21, 9, 8, "navyD"); R(11, 24, 3, 3, "stoneM"); R(34, 24, 3, 3, "stoneM");
  R(44, 14, 2, 3, "paper"); R(2, 14, 2, 3, "red"); R(1, 22, 3, 2, "stoneM"); R(44, 22, 3, 2, "stoneM"); P(25, 15, "goldD");
});

S("street-bus-stop", 2, 1, function(){
  R(1, 1, 25, 2, "stoneL"); R(1, 3, 25, 1, "stoneD"); R(25, 1, 1, 2, "stoneM");
  R(3, 4, 21, 8, "waterL"); R(13, 4, 1, 8, "stoneM"); R(3, 12, 21, 1, "stoneM");
  R(4, 5, 3, 3, "paper"); R(4, 6, 3, 1, "stoneM"); P(5, 5, "red");
  line(8, 9, 10, 6, "paper"); line(16, 8, 18, 5, "paper"); P(21, 5, "paper");
  R(2, 4, 1, 10, "stoneL"); R(24, 4, 1, 10, "stoneD");
  R(5, 9, 17, 1, "woodL"); R(5, 10, 17, 1, "woodM"); R(6, 11, 1, 3, "stoneD"); R(20, 11, 1, 3, "stoneD");
  R(1, 14, 25, 1, "stoneM");
  R(28, 5, 2, 10, "stoneM"); R(29, 5, 1, 10, "stoneD");
  R(27, 1, 4, 4, "red"); R(30, 1, 1, 4, "redD"); R(27, 4, 4, 1, "redD"); R(28, 2, 2, 1, "paper");
  R(27, 14, 4, 1, "stoneD");
});

S("street-ev-charger", 1, 1, function(){
  R(6, 1, 4, 1, "paper"); R(5, 2, 6, 11, "paper"); R(10, 2, 1, 11, "stoneL"); R(5, 2, 1, 11, "stoneL");
  R(6, 4, 3, 2, "navyD"); P(7, 4, "teal"); P(8, 5, "gold");
  R(6, 7, 3, 1, "grassL"); R(6, 10, 3, 1, "red");
  R(11, 7, 2, 2, "stoneD"); P(11, 7, "stoneM");
  R(4, 13, 8, 2, "stoneM"); R(4, 13, 8, 1, "stoneL"); R(11, 13, 1, 2, "stoneD");
  R(12, 9, 1, 5, "navyD"); P(13, 11, "navyD");
});

S("street-planter", 1, 1, function(){
  R(5, 6, 6, 2, "grassM"); P(6, 6, "grassL");
  line(6, 7, 2, 3, "grassD"); line(7, 7, 4, 2, "grassM"); line(7, 7, 6, 1, "grassL");
  line(8, 7, 9, 1, "grassL"); line(9, 7, 12, 2, "grassM"); line(9, 7, 13, 4, "grassD");
  P(4, 2, "gold"); P(9, 1, "paper"); P(12, 2, "gold"); P(2, 3, "goldD");
  R(2, 8, 12, 7, "stoneM"); R(2, 8, 12, 1, "stoneL"); R(2, 9, 1, 5, "stoneL");
  R(12, 9, 2, 6, "stoneD"); R(2, 14, 12, 1, "stoneD");
  P(4, 11, "stoneD"); P(9, 11, "stoneD"); P(6, 12, "stoneL"); P(10, 13, "stoneL");
});

S("street-sculpture-abstract", 2, 2, function(){
  R(3, 23, 26, 3, "stoneL"); R(3, 26, 26, 3, "stoneM"); R(3, 29, 26, 1, "stoneD"); R(28, 23, 1, 7, "stoneD");
  R(16, 25, 10, 1, "stoneM");
  for (let y = 3; y < 25; y++){
    const t = (y - 3) / 21, a = 7 + Math.round(5 * Math.sin(t * Math.PI)), w = 2 + Math.min(3, (y - 3) >> 1);
    R(a, y, w, 1, "stoneL"); if (w > 3) P(a + 1, y, t < 0.5 ? "waterL" : "waterM");
    P(a, y, "paper"); P(a + w - 1, y, "stoneD");
  }
  for (let y = 6; y < 25; y++){
    const t = (y - 6) / 18, a = 22 - Math.round(7 * t), w = 2 + Math.round(5 * t);
    R(a, y, w, 1, "stoneM"); R(a + 1, y, Math.max(1, w - 3), 1, y < 15 ? "waterL" : "waterM");
    P(a, y, "stoneL"); P(a + w - 1, y, "stoneD");
  }
  P(22, 6, "paper"); P(8, 4, "paper"); P(12, 12, "paper");
});

S("street-fountain-modern", 2, 2, function(){
  R(2, 8, 28, 19, "stoneL");
  for (let y = 8; y < 27; y++) for (let x = 2; x < 30; x++) if (hash(x, y, 7) < 0.1) P(x, y, "stoneM");
  R(2, 8, 27, 1, "paper"); R(29, 8, 1, 19, "stoneM");
  R(4, 10, 24, 15, "waterM"); R(4, 10, 24, 1, "navy"); R(4, 11, 1, 14, "navy");
  R(7, 21, 4, 1, "waterL"); R(19, 22, 5, 1, "waterL"); R(12, 23, 3, 1, "waterL"); P(25, 13, "waterL");
  R(2, 27, 28, 2, "stoneM"); R(2, 29, 28, 1, "stoneD"); R(29, 27, 1, 2, "stoneD");
  [8, 23].forEach(function(x){
    R(x, 6, 1, 11, "paper"); P(x - 1, 6, "waterL"); P(x + 1, 6, "waterL"); P(x - 1, 8, "waterL"); P(x + 1, 9, "waterL");
    R(x - 2, 17, 5, 1, "waterL"); P(x, 18, "paper");
  });
  R(15, 2, 2, 15, "paper"); R(16, 3, 1, 14, "waterL"); P(14, 2, "waterL"); P(17, 2, "waterL"); P(13, 4, "waterL"); P(18, 5, "waterL");
  R(13, 17, 6, 1, "waterL"); R(15, 18, 2, 1, "paper");
});

S("street-t-stop", 1, 1, function(){
  for (let y = 1; y < 11; y++) for (let x = 2; x < 14; x++){
    const d = Math.hypot(x - 7.5, y - 5.5);
    if (d < 4.6) P(x, y, d >= 3.8 ? (x + y < 13 ? "stoneL" : "stoneM") : "O");
  }
  R(5, 3, 6, 2, "paper"); R(7, 5, 2, 4, "paper");
  R(7, 11, 2, 3, "stoneM"); R(8, 11, 1, 3, "stoneD"); R(7, 12, 2, 1, "red");
  R(5, 14, 6, 1, "stoneD"); R(5, 14, 3, 1, "stoneM");
});

S("street-trash-recycle", 1, 1, function(){
  R(1, 3, 7, 1, "waterL"); R(1, 4, 7, 1, "waterM");
  R(2, 5, 5, 9, "waterM"); R(2, 5, 1, 9, "waterL"); R(6, 5, 1, 9, "navy"); R(2, 13, 5, 1, "navy");
  R(3, 6, 3, 1, "navyD"); P(3, 9, "paper"); P(5, 9, "paper"); P(4, 11, "paper");
  R(10, 2, 4, 1, "stoneL"); R(9, 3, 6, 1, "stoneL"); R(9, 4, 6, 1, "stoneM");
  R(10, 5, 4, 9, "stoneM"); R(10, 5, 1, 9, "stoneL"); R(13, 5, 1, 9, "stoneD"); R(10, 13, 4, 1, "stoneD");
  R(11, 6, 2, 1, "O"); R(11, 9, 2, 1, "paper");
});
