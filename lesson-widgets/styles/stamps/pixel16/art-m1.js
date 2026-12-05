S("tech-server-rack", 1, 1, function(){
  R(3, 1, 10, 2, "stoneD"); R(3, 1, 10, 1, "stoneM");
  R(3, 3, 10, 10, "navyD"); R(3, 3, 1, 10, "navy"); R(12, 3, 1, 10, "O");
  R(4, 4, 7, 8, "navy"); DI(4, 4, 7, 8, "navyD", 0);
  for (let y = 4; y < 12; y += 2){ P(5, y, "grassL"); P(6, y, (y & 2) ? "gold" : "grassL"); R(8, y, 2, 1, "navyD"); }
  R(11, 6, 1, 3, "stoneL"); R(3, 13, 10, 1, "stoneD");
  R(4, 14, 8, 1, "navy"); P(5, 14, "teal"); P(7, 14, "red"); P(9, 14, "gold");
});

S("tech-server-row", 3, 1, function(a){
  [2, 17, 32].forEach(function(x, r){
    R(x, 1, 14, 1, "stoneM"); R(x, 2, 14, 10, "navyD"); R(x, 2, 1, 10, "navy"); R(x + 13, 2, 1, 10, "O");
    R(x + 2, 3, 9, 8, "navy"); DI(x + 2, 3, 9, 8, "navyD", 0);
    for (let j = 0; j < 4; j++){
      const y = 4 + j * 2;
      P(x + 3, y, ((j + r + a.frame) & 1) ? "grassL" : "gold");
      P(x + 5, y, hash(x, j, a.frame) < 0.5 ? "grassL" : "navyD"); R(x + 7, y, 3, 1, "navyD");
    }
    R(x + 11, 5, 1, 4, "stoneL"); R(x, 12, 14, 1, "stoneD");
  });
  R(1, 13, 46, 1, "stoneL"); R(1, 14, 46, 1, "stoneM");
  for (let x = 3; x < 46; x += 3){ P(x, 13, "waterL"); P(x + 1, 14, "waterL"); }
}, {anim:true});

S("tech-workstation", 2, 1, function(){
  R(4, 1, 11, 6, "stoneD"); R(4, 1, 11, 1, "stoneM"); R(5, 2, 9, 4, "navyD");
  R(6, 2, 3, 1, "teal"); R(7, 3, 5, 1, "stoneL"); R(7, 4, 3, 1, "gold"); R(6, 5, 4, 1, "teal");
  R(16, 1, 11, 6, "stoneD"); R(16, 1, 11, 1, "stoneM"); R(17, 2, 9, 4, "navyD");
  line(17, 5, 20, 3, "teal"); line(20, 3, 22, 4, "teal"); line(22, 4, 25, 2, "gold");
  R(1, 7, 30, 3, "paper"); R(1, 10, 30, 1, "woodL"); R(30, 7, 1, 4, "stoneL");
  R(8, 7, 3, 1, "stoneD"); R(20, 7, 3, 1, "stoneD");
  R(10, 8, 10, 2, "stoneD"); for (let x = 11; x < 20; x += 2) P(x, 8, "stoneL");
  P(22, 8, "stoneL"); P(22, 9, "stoneM");
  R(25, 8, 3, 2, "red"); R(27, 8, 1, 2, "redD"); P(28, 9, "redD");
  R(2, 11, 2, 4, "stoneM"); R(2, 11, 1, 4, "stoneL"); R(28, 11, 2, 4, "stoneD"); R(28, 11, 1, 4, "stoneM"); R(4, 11, 24, 1, "stoneD");
});

S("tech-standing-desk", 2, 1, function(){
  R(2, 4, 28, 2, "paper"); R(2, 6, 28, 1, "woodL"); R(29, 4, 1, 3, "stoneL");
  [5, 24].forEach(function(x){
    R(x, 7, 3, 7, "stoneM"); R(x, 7, 1, 7, "stoneL"); R(x + 2, 7, 1, 7, "stoneD"); R(x, 10, 3, 1, "stoneD");
    R(x - 2, 14, 7, 1, "stoneD"); R(x - 2, 14, 3, 1, "stoneM");
  });
  R(8, 8, 16, 1, "stoneD"); R(9, 7, 3, 1, "navyD"); P(10, 7, "teal");
  R(8, 1, 9, 3, "stoneL"); R(9, 2, 7, 2, "navyD"); P(10, 2, "teal"); R(12, 3, 3, 1, "teal"); R(7, 4, 11, 1, "stoneM");
  R(22, 1, 4, 1, "stoneD"); P(21, 2, "stoneD"); P(26, 2, "stoneD");
  R(20, 3, 2, 2, "red"); R(26, 3, 2, 2, "red"); P(21, 4, "redD"); P(27, 4, "redD");
});

S("tech-3d-printer", 1, 1, function(){
  R(2, 1, 12, 9, "stoneL"); R(13, 1, 1, 9, "stoneM"); R(3, 2, 10, 7, "waterL"); line(4, 3, 5, 2, "paper");
  R(3, 4, 10, 1, "stoneD"); R(7, 5, 3, 2, "stoneD"); P(8, 5, "stoneM");
  R(6, 8, 4, 1, "gold"); R(7, 7, 2, 1, "gold"); P(9, 8, "goldD");
  R(3, 9, 10, 1, "stoneD");
  R(2, 10, 12, 4, "stoneM"); R(2, 10, 12, 1, "stoneL"); R(13, 10, 1, 4, "stoneD"); R(2, 14, 12, 1, "stoneD");
  R(4, 11, 4, 2, "navyD"); R(5, 11, 2, 1, "teal"); P(5, 12, "gold"); P(10, 12, "stoneD"); P(11, 12, "red");
});

S("tech-robot-arm", 1, 1, function(){
  R(1, 11, 14, 3, "stoneM"); R(1, 11, 14, 1, "stoneL"); R(14, 11, 1, 3, "stoneD"); R(1, 13, 14, 1, "stoneD");
  R(2, 14, 2, 1, "stoneD"); R(12, 14, 2, 1, "stoneD");
  R(2, 9, 4, 2, "stoneM"); R(2, 9, 1, 2, "stoneL"); P(3, 10, "red"); R(2, 7, 4, 2, "stoneD"); P(3, 7, "stoneM");
  line(3, 6, 5, 3, "gold"); line(4, 6, 6, 3, "gold"); line(5, 6, 7, 3, "goldD");
  R(5, 1, 3, 3, "stoneD"); P(6, 2, "stoneL");
  R(8, 2, 4, 2, "gold"); R(8, 3, 4, 1, "goldD");
  R(12, 1, 2, 3, "stoneD"); R(12, 4, 2, 2, "gold"); R(13, 4, 1, 2, "goldD");
  R(11, 6, 4, 1, "stoneD"); P(11, 7, "stoneM"); P(14, 7, "stoneM");
  R(11, 9, 4, 2, "teal"); R(14, 9, 1, 2, "tealD"); P(11, 9, "waterL");
});

S("tech-monitor-wall", 2, 1, function(a){
  R(2, 1, 29, 13, "stoneD"); R(2, 1, 29, 1, "stoneM"); R(2, 1, 1, 13, "stoneM");
  [[3, 2], [17, 2], [3, 8], [17, 8]].forEach(function(p){ R(p[0], p[1], 13, 5, "navyD"); });
  [2, 3, 2, 4, 3, a.frame ? 2 : 4].forEach(function(h, i){ R(4 + i * 2, 7 - h, 1, h, i === 3 ? "gold" : "teal"); });
  R(18, 3, 4, 2, "tealD"); R(23, 2, 3, 3, "tealD"); R(26, 4, 3, 2, "tealD"); P(19, 3, "teal"); P(24, 3, a.frame ? "red" : "gold");
  R(4, 8, 4, 1, "teal"); R(5, 9, 7, 1, "stoneL"); R(4, 10, 6, 1, "teal"); R(4, 11, 3, 1, "teal"); if (a.frame) P(8, 11, "gold");
  R(17, 12, 13, 1, "tealD");
  line(17, 11, 20, 10, "gold"); line(20, 10, 23, 11, "gold"); line(23, 11, 26, 9, "gold"); line(26, 9, 29, a.frame ? 9 : 8, "gold");
  P(30, 12, a.frame ? "red" : "redD");
}, {anim:true});

S("tech-oscilloscope", 1, 1, function(){
  R(1, 3, 10, 1, "stoneL"); R(1, 4, 10, 9, "stoneM"); R(1, 4, 1, 9, "stoneL"); R(10, 4, 1, 9, "stoneD"); R(1, 12, 10, 1, "stoneD");
  R(2, 5, 5, 4, "navyD"); [6, 5, 6, 7, 6].forEach(function(y, i){ P(2 + i, y, "grassL"); });
  R(8, 5, 2, 2, "stoneD"); P(8, 5, "stoneL"); R(8, 8, 2, 2, "stoneD"); P(8, 8, "stoneL");
  P(3, 10, "gold"); P(5, 10, "gold"); P(9, 11, "red");
  R(12, 10, 2, 1, "navy"); R(11, 11, 1, 2, "navy"); R(14, 11, 1, 2, "navy"); R(12, 13, 2, 1, "navy");
  R(10, 14, 4, 1, "red"); P(14, 14, "stoneL");
});

S("tech-whiteboard-rolling", 1, 1, function(){
  R(2, 1, 12, 9, "stoneM"); R(2, 1, 12, 1, "stoneL"); R(2, 1, 1, 9, "stoneL"); R(13, 1, 1, 9, "stoneD");
  R(3, 2, 10, 7, "paper");
  R(3, 3, 3, 3, "navy"); P(4, 4, "paper"); R(7, 3, 1, 3, "navy"); P(8, 4, "navy");
  R(9, 3, 3, 3, "red"); P(10, 4, "paper"); R(10, 6, 1, 3, "red"); P(9, 7, "red"); P(11, 7, "red");
  R(4, 7, 4, 1, "teal");
  R(3, 9, 10, 1, "stoneL"); P(5, 9, "red"); P(7, 9, "teal");
  R(3, 10, 1, 3, "stoneM"); R(12, 10, 1, 3, "stoneD"); R(2, 13, 12, 1, "stoneM");
  R(2, 14, 2, 1, "navyD"); R(12, 14, 2, 1, "navyD");
});

S("tech-projector-screen", 2, 1, function(){
  R(2, 1, 28, 2, "stoneM"); R(2, 1, 28, 1, "stoneL"); R(29, 1, 1, 2, "stoneD");
  R(3, 3, 26, 8, "paper"); R(28, 3, 1, 8, "stoneL");
  R(8, 4, 15, 1, "red");
  R(9, 6, 1, 3, "stoneD"); R(9, 9, 13, 1, "stoneD");
  R(11, 7, 2, 2, "teal"); R(14, 6, 2, 3, "navy"); R(17, 5, 2, 4, "red"); R(20, 7, 2, 2, "teal");
  R(3, 11, 26, 1, "stoneD"); R(15, 12, 2, 1, "stoneM");
});

S("lab-fume-hood", 2, 1, function(){
  R(1, 1, 30, 2, "stoneM"); R(1, 1, 30, 1, "stoneL"); R(4, 2, 5, 1, "navyD"); P(5, 2, "teal"); P(26, 2, "red");
  R(1, 3, 2, 8, "stoneL"); R(2, 3, 1, 8, "stoneM"); R(29, 3, 2, 8, "stoneD"); R(29, 3, 1, 8, "stoneM");
  R(3, 3, 26, 7, "stoneD");
  R(3, 3, 26, 3, "waterL"); DI(3, 5, 26, 1, "waterM", 0); line(5, 5, 7, 3, "paper"); line(9, 5, 10, 4, "paper");
  R(3, 6, 26, 1, "stoneL"); R(14, 6, 4, 1, "red");
  P(8, 7, "stoneL"); R(7, 8, 3, 1, "waterL"); R(6, 9, 5, 1, "teal");
  P(20, 7, "stoneL"); R(19, 8, 3, 2, "grassL"); P(19, 8, "paper");
  R(3, 10, 26, 1, "stoneL");
  R(1, 11, 30, 4, "stoneM"); R(1, 11, 30, 1, "stoneL"); R(30, 11, 1, 4, "stoneD"); R(1, 14, 30, 1, "stoneD");
  R(16, 12, 1, 2, "stoneD"); P(14, 12, "paper"); P(18, 12, "paper"); R(5, 12, 3, 2, "gold"); P(6, 12, "O");
});

S("lab-microscope", 1, 1, function(){
  R(1, 12, 14, 1, "paper"); R(1, 13, 14, 1, "woodL"); P(2, 14, "stoneM"); P(13, 14, "stoneM");
  R(3, 10, 8, 2, "stoneM"); R(3, 10, 8, 1, "stoneL");
  R(9, 2, 2, 8, "stoneL"); R(10, 2, 1, 8, "stoneM");
  R(5, 2, 4, 2, "stoneL"); R(5, 3, 4, 1, "stoneM");
  R(3, 1, 3, 1, "navyD"); P(4, 2, "navyD");
  R(6, 4, 2, 2, "stoneD"); P(7, 5, "red");
  R(4, 6, 4, 1, "gold"); P(5, 6, "paper"); R(3, 7, 6, 1, "stoneD");
  R(5, 8, 2, 2, "gold"); P(5, 8, "paper");
  R(11, 7, 2, 2, "stoneD"); P(11, 7, "stoneL");
});
