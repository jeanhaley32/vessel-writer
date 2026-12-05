S("fixture-door-double", 2, 1, function(){
  R(2, 1, 28, 15, "woodD"); R(2, 1, 28, 1, "woodM");
  R(3, 3, 12, 12, "woodM"); R(17, 3, 12, 12, "woodM");
  R(3, 3, 12, 1, "woodL"); R(17, 3, 12, 1, "woodL"); R(3, 3, 1, 12, "woodL"); R(17, 3, 1, 12, "woodL");
  R(14, 4, 1, 11, "woodD"); R(28, 4, 1, 11, "woodD");
  [5, 19].forEach(function(x){
    R(x, 5, 8, 4, "woodM"); R(x, 5, 8, 1, "woodL"); R(x, 5, 1, 4, "woodL"); R(x, 8, 8, 1, "woodD"); R(x + 7, 5, 1, 4, "woodD");
    R(x, 10, 8, 3, "woodM"); R(x, 10, 8, 1, "woodL"); R(x, 10, 1, 3, "woodL"); R(x, 12, 8, 1, "woodD"); R(x + 7, 10, 1, 3, "woodD");
  });
  R(13, 8, 1, 3, "gold"); P(13, 10, "goldD"); R(18, 8, 1, 3, "gold"); P(18, 10, "goldD");
  R(2, 15, 28, 1, "stoneL"); R(3, 14, 12, 1, "woodD"); R(17, 14, 12, 1, "woodD");
});

S("fixture-whiteboard", 2, 1, function(){
  R(1, 1, 30, 10, "stoneM"); R(1, 1, 30, 1, "stoneL"); R(1, 1, 1, 10, "stoneL"); R(1, 10, 30, 1, "stoneD"); R(30, 1, 1, 10, "stoneD");
  R(2, 2, 28, 8, "paper"); R(2, 9, 28, 1, "stoneL"); R(29, 2, 1, 8, "stoneL");
  R(4, 3, 9, 1, "teal"); R(4, 5, 16, 1, "navy"); R(4, 7, 6, 1, "red");
  DI(14, 7, 5, 2, "stoneL", 0);
  R(20, 3, 8, 5, "teal"); R(21, 4, 6, 3, "paper"); R(23, 5, 2, 1, "red");
  R(3, 11, 26, 1, "stoneL"); R(3, 12, 26, 1, "stoneD");
  R(6, 11, 3, 1, "red"); R(11, 11, 3, 1, "teal"); R(16, 11, 2, 1, "navyD"); R(23, 11, 4, 1, "stoneM");
});

S("fixture-stairs", 2, 2, function(){
  R(1, 1, 2, 29, "stoneL"); R(2, 1, 1, 29, "stoneM"); R(29, 1, 2, 29, "stoneM"); R(30, 1, 1, 29, "stoneD");
  for (let s = 0; s < 7; s++){
    const y = 1 + s * 4;
    R(3, y, 26, 2, "stoneL"); R(3, y + 2, 26, 1, "stoneM"); R(3, y + 3, 26, 1, "stoneD");
    R(11, y, 10, 1, "paper");
    if (s === 2 || s === 5) P(5 + s * 3, y + 2, "grassM");
  }
  R(3, 29, 26, 1, "stoneM");
});

S("fixture-lamp-floor", 1, 1, function(){
  R(6, 1, 4, 1, "paper"); R(5, 2, 6, 2, "gold"); R(4, 4, 8, 3, "gold");
  R(10, 2, 1, 2, "goldD"); R(11, 4, 1, 3, "goldD"); R(4, 7, 8, 1, "goldD");
  DI(6, 3, 4, 4, "paper", 1); P(5, 2, "paper");
  R(7, 8, 2, 5, "woodD"); P(7, 9, "woodM"); P(7, 11, "woodM"); P(10, 8, "goldD"); P(10, 9, "gold");
  R(5, 13, 6, 2, "woodM"); R(5, 13, 6, 1, "woodL"); R(10, 13, 1, 2, "woodD");
});

S("street-lamp", 1, 1, function(a){
  R(7, 1, 2, 1, "tealD"); R(6, 2, 4, 1, "tealD");
  R(5, 3, 1, 3, "tealD"); R(10, 3, 1, 3, "tealD"); R(6, 3, 4, 3, "gold"); R(9, 3, 1, 3, "goldD");
  P(a.frame ? 7 : 6, 3, "paper"); R(5, 6, 6, 1, "tealD");
  R(6, 7, 4, 1, "teal"); R(7, 8, 2, 4, "tealD"); P(7, 9, "teal"); P(7, 11, "teal"); R(6, 9, 4, 1, "tealD");
  R(6, 12, 4, 1, "tealD"); R(5, 13, 6, 2, "tealD"); R(5, 13, 3, 1, "teal");
}, {anim:true});

S("street-bench", 2, 1, function(){
  R(3, 2, 26, 1, "woodL"); R(3, 3, 26, 1, "woodM"); R(3, 5, 26, 1, "woodL"); R(3, 6, 26, 1, "woodM");
  R(4, 2, 1, 7, "navyD"); R(27, 2, 1, 7, "navyD"); R(14, 2, 4, 2, "gold"); R(14, 3, 4, 1, "goldD");
  R(2, 9, 28, 1, "woodL"); R(2, 10, 28, 1, "woodM"); R(2, 11, 28, 1, "woodL"); R(2, 12, 28, 1, "woodD");
  R(2, 7, 3, 1, "navyD"); R(27, 7, 3, 1, "navyD");
  R(4, 13, 2, 2, "navyD"); R(26, 13, 2, 2, "navyD"); R(15, 13, 2, 1, "navyD");
  R(9, 9, 2, 1, "paper"); P(21, 11, "paper");
});

S("street-bin", 1, 1, function(){
  R(4, 5, 8, 9, "teal"); R(10, 5, 2, 9, "tealD"); R(4, 13, 8, 1, "tealD");
  R(3, 3, 10, 2, "stoneM"); R(3, 3, 10, 1, "stoneL"); R(12, 3, 1, 2, "stoneD"); R(6, 2, 4, 1, "stoneM");
  R(5, 7, 6, 2, "O"); P(7, 7, "paper"); R(7, 10, 2, 2, "paper"); P(8, 11, "stoneL");
});

S("street-puddle", 1, 1, function(a){
  const rows = [[6, 4, 5], [4, 5, 9], [3, 6, 11], [2, 7, 12], [3, 8, 12], [3, 9, 11], [4, 10, 9], [6, 11, 5]];
  rows.forEach(function(r){ R(r[0], r[1], r[2], 1, "waterM"); P(r[0], r[1], "waterL"); P(r[0] + r[2] - 1, r[1], "navy"); });
  R(6, 4, 5, 1, "waterL"); R(6, 11, 5, 1, "navy");
  R(5, 6, 3, 1, "waterL"); P(10, 7, "paper"); DI(9, 9, 3, 1, "navy", 0);
  if (a.frame) R(7, 8, 4, 1, "waterL"); else R(6, 8, 6, 1, "waterL");
}, {outline:false, anim:true});

S("street-bike", 1, 1, function(){
  [1, 9].forEach(function(x){
    R(x + 1, 9, 4, 1, "stoneD"); R(x + 1, 14, 4, 1, "stoneD"); R(x, 10, 1, 4, "stoneD"); R(x + 5, 10, 1, 4, "stoneD");
    R(x + 1, 10, 4, 4, "stoneL"); DI(x + 1, 10, 4, 4, "stoneM", 0); R(x + 2, 11, 2, 2, "stoneD");
  });
  line(3, 11, 5, 6, "redD"); line(5, 6, 10, 6, "red"); line(3, 11, 7, 11, "red");
  line(7, 11, 5, 6, "red"); line(7, 11, 10, 7, "redD"); line(10, 6, 11, 11, "redD");
  R(4, 5, 3, 1, "O"); R(10, 4, 3, 1, "O"); P(10, 5, "stoneD"); P(12, 5, "gold"); P(7, 12, "gold");
});

S("street-bollard", 1, 1, function(){
  R(6, 3, 4, 1, "stoneL"); R(5, 4, 6, 1, "stoneM"); R(5, 5, 6, 8, "stoneM");
  R(5, 5, 2, 8, "stoneL"); R(9, 5, 2, 8, "stoneD");
  R(5, 7, 6, 2, "red"); R(9, 7, 2, 2, "redD"); P(6, 7, "paper");
  R(4, 13, 8, 2, "stoneM"); R(4, 13, 8, 1, "stoneL"); R(10, 13, 2, 2, "stoneD");
});

S("street-manhole", 1, 1, function(){
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++){
    const d = Math.hypot(x - 7.5, y - 7.5);
    if (d >= 6.6) continue;
    if (d >= 5.6) P(x, y, x + y < 15 ? "stoneL" : "stoneD");
    else if (d >= 5 || (x + y) % 4 === 0) P(x, y, "stoneD");
    else P(x, y, "stoneM");
  }
  R(6, 7, 4, 2, "stoneD"); R(7, 7, 2, 2, "O");
}, {outline:false});

S("street-bike-rack", 2, 1, function(){
  [3, 13, 23].forEach(function(x){
    R(x + 1, 5, 5, 1, "stoneL"); R(x + 1, 6, 5, 1, "stoneM"); P(x, 6, "stoneL"); P(x + 6, 6, "stoneM");
    R(x, 7, 1, 7, "stoneL"); R(x + 6, 7, 1, 7, "stoneD"); P(x + 2, 5, "paper");
    R(x - 1, 14, 3, 1, "stoneD"); R(x + 5, 14, 3, 1, "stoneD");
  });
});
