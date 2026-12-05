S("tech-cable-reel", 1, 1, function(){
  R(5, 2, 6, 1, "woodL"); R(4, 3, 8, 1, "woodL"); R(3, 4, 10, 8, "woodM"); R(4, 12, 8, 1, "woodM"); R(5, 13, 6, 1, "woodD");
  R(3, 4, 2, 8, "woodL"); R(11, 4, 2, 8, "woodD"); R(11, 12, 1, 1, "woodD");
  R(5, 4, 6, 8, "navyD"); R(5, 4, 6, 1, "navy"); R(5, 6, 6, 1, "navy"); R(5, 8, 6, 1, "navy"); R(5, 10, 6, 1, "navy");
  R(7, 7, 2, 2, "stoneD"); P(7, 7, "stoneL");
  line(11, 10, 14, 13, "navy"); P(14, 14, "gold");
});

S("tech-cable-tangle", 1, 1, function(){
  line(1, 8, 5, 3, "navyD"); line(5, 3, 9, 7, "navyD"); line(9, 7, 14, 4, "navyD");
  line(2, 12, 7, 6, "red"); line(7, 6, 12, 12, "red"); line(12, 12, 14, 9, "red");
  line(3, 5, 8, 11, "tealD"); line(8, 11, 13, 13, "tealD"); line(1, 13, 6, 13, "tealD");
  line(10, 2, 12, 8, "gold"); line(4, 9, 11, 10, "stoneD");
  R(13, 3, 2, 2, "goldD"); P(13, 3, "gold"); R(1, 7, 2, 2, "stoneM"); P(1, 7, "stoneL");
}, {outline:false});

S("tech-camera-wall", 1, 1, function(){
  R(2, 1, 3, 8, "stoneM"); R(2, 1, 1, 8, "stoneL"); R(4, 1, 1, 8, "stoneD"); P(3, 3, "stoneD"); P(3, 7, "stoneD");
  R(5, 2, 8, 1, "stoneM"); R(5, 3, 7, 5, "stoneL"); R(5, 3, 7, 1, "paper"); R(5, 7, 7, 1, "stoneM"); R(11, 3, 1, 5, "stoneM");
  R(12, 4, 3, 3, "navyD"); P(13, 5, "waterL"); P(12, 4, "stoneM");
  P(6, 5, "red"); R(8, 5, 2, 1, "stoneM");
  R(3, 9, 1, 3, "navyD");
});

S("tech-dish-antenna", 2, 2, function(){
  R(14, 19, 4, 8, "stoneM"); R(14, 19, 1, 8, "stoneL"); R(17, 19, 1, 8, "stoneD");
  line(9, 26, 14, 22, "stoneD"); line(22, 26, 17, 22, "stoneD");
  R(7, 27, 18, 2, "stoneM"); R(7, 27, 18, 1, "stoneL"); R(7, 29, 18, 1, "stoneD");
  P(9, 28, "paper"); P(22, 28, "paper");
  for (let y = 2; y <= 20; y++) for (let x = 3; x <= 28; x++){
    const dx = (x - 15.5) / 12.5, dy = (y - 11) / 9.5, d = dx * dx + dy * dy, s = dx + dy;
    if (d > 1) continue;
    P(x, y, d > 0.8 ? (s < 0 ? "paper" : "stoneD") : s < -0.5 ? "paper" : s < 0 ? "stoneL" : s < 0.5 ? "stoneM" : "stoneD");
  }
  R(16, 12, 1, 8, "stoneD"); R(15, 8, 3, 4, "stoneD"); P(15, 8, "stoneL"); P(16, 9, "red");
  R(25, 22, 3, 1, "navyD"); R(27, 23, 1, 4, "navyD");
});

S("tech-junction-box", 1, 1, function(){
  R(6, 1, 3, 2, "stoneD"); R(6, 1, 1, 2, "stoneM");
  R(3, 3, 10, 11, "stoneM"); R(3, 3, 10, 1, "stoneL"); R(3, 3, 1, 11, "stoneL"); R(12, 3, 1, 11, "stoneD"); R(3, 13, 10, 1, "stoneD");
  R(5, 5, 6, 1, "stoneD"); R(5, 5, 1, 7, "stoneD"); R(10, 6, 1, 6, "stoneL"); R(5, 11, 6, 1, "stoneL");
  R(6, 6, 4, 3, "gold"); P(8, 6, "O"); P(7, 7, "O"); P(8, 7, "O"); P(8, 8, "O");
  R(9, 10, 1, 1, "red"); P(6, 10, "stoneD"); R(13, 7, 2, 1, "navyD");
  R(3, 14, 2, 1, "stoneD"); R(11, 14, 2, 1, "stoneD");
});

S("tech-keypad", 1, 1, function(){
  R(4, 1, 8, 11, "stoneM"); R(4, 1, 8, 1, "stoneL"); R(4, 1, 1, 11, "stoneL"); R(11, 1, 1, 11, "stoneD"); R(4, 11, 8, 1, "stoneD");
  R(5, 2, 6, 2, "tealD"); P(6, 2, "teal"); P(7, 2, "teal"); P(9, 3, "teal");
  [5, 7, 9].forEach(function(y){
    P(5, y, "paper"); P(7, y, "paper"); P(9, y, "paper");
    P(5, y + 1, "stoneD"); P(7, y + 1, "stoneD"); P(9, y + 1, "stoneD");
  });
  P(10, 5, "red"); P(10, 7, "grassL");
});

S("tech-mixing-desk", 2, 1, function(){
  R(1, 2, 30, 9, "stoneM"); R(1, 2, 30, 1, "stoneL"); R(1, 2, 1, 9, "stoneL"); R(30, 2, 1, 9, "stoneD"); R(1, 10, 30, 1, "stoneD");
  for (let i = 0; i < 8; i++){
    const x = 3 + i * 3;
    R(x, 4, 1, 5, "O"); R(x, 5 + i % 3, 2, 1, i % 3 === 0 ? "red" : "paper");
    if (i % 2) P(x, 3, "gold"); else P(x, 3, "teal");
  }
  R(27, 3, 3, 4, "tealD"); P(28, 4, "gold"); P(29, 5, "red"); R(27, 7, 3, 1, "stoneD");
  R(2, 11, 28, 4, "woodD"); R(2, 11, 28, 1, "woodM");
  R(4, 12, 10, 2, "woodM"); R(18, 12, 10, 2, "woodM"); P(9, 13, "gold"); P(23, 13, "gold");
});

S("tech-patch-panel", 2, 1, function(){
  R(1, 1, 30, 10, "woodM"); R(1, 1, 30, 1, "woodL"); R(1, 1, 1, 10, "woodL"); R(30, 1, 1, 10, "woodD"); R(1, 10, 30, 1, "woodD");
  R(3, 2, 26, 5, "stoneM"); R(3, 2, 26, 1, "stoneL"); R(28, 2, 1, 5, "stoneD"); R(3, 6, 26, 1, "stoneD");
  for (let i = 0; i < 12; i++){ P(4 + i * 2, 3, "O"); P(4 + i * 2, 5, "O"); }
  P(2, 2, "stoneL"); P(29, 2, "stoneL"); P(2, 9, "stoneD"); P(29, 9, "stoneD");
  line(6, 6, 7, 10, "red"); line(10, 6, 10, 9, "gold"); line(10, 9, 13, 10, "gold");
  line(16, 6, 15, 10, "tealD"); line(20, 6, 22, 10, "navyD"); line(24, 6, 26, 9, "red"); line(26, 9, 25, 10, "red");
});

S("tech-phone-red", 1, 1, function(){
  R(3, 1, 10, 11, "red"); R(12, 1, 1, 11, "redD"); R(3, 11, 10, 1, "redD");
  R(4, 2, 8, 2, "paper"); DI(5, 3, 6, 1, "red", 0); P(4, 2, "stoneL");
  R(4, 5, 2, 3, "stoneD"); R(10, 5, 2, 3, "stoneD"); R(6, 6, 4, 1, "stoneM"); P(4, 5, "stoneM");
  R(5, 8, 6, 3, "stoneD"); DI(5, 8, 6, 3, "paper", 0);
});

S("tech-printer", 1, 1, function(){
  R(4, 2, 8, 5, "paper"); R(11, 2, 1, 5, "stoneL"); R(5, 3, 5, 1, "stoneM"); R(5, 5, 4, 1, "stoneM");
  R(2, 7, 12, 6, "paper"); R(13, 7, 1, 6, "stoneL"); R(2, 12, 12, 1, "stoneM");
  R(4, 8, 8, 1, "stoneD"); R(3, 10, 6, 2, "stoneL"); P(11, 10, "grassL"); P(12, 10, "red"); R(11, 11, 2, 1, "stoneM");
  R(3, 13, 2, 1, "stoneD"); R(11, 13, 2, 1, "stoneD");
});

S("tech-projection-table", 2, 2, function(){
  R(1, 17, 30, 5, "woodL"); R(1, 22, 30, 2, "woodM"); R(1, 24, 30, 1, "woodD"); R(30, 17, 1, 7, "woodM");
  R(3, 25, 3, 6, "woodD"); R(26, 25, 3, 6, "woodD"); R(3, 25, 1, 6, "woodM"); R(6, 26, 20, 1, "woodD");
  R(6, 17, 16, 1, "woodM");
  R(12, 5, 3, 7, "stoneM"); R(12, 5, 1, 7, "stoneL"); R(14, 5, 1, 7, "stoneD");
  R(9, 3, 14, 3, "paper"); R(9, 5, 14, 1, "stoneL"); R(22, 3, 1, 3, "stoneL");
  R(21, 1, 4, 3, "stoneD"); P(22, 1, "paper"); P(21, 1, "stoneM");
  R(5, 12, 16, 5, "paper"); R(5, 16, 16, 1, "stoneM"); R(20, 12, 1, 5, "stoneL");
  R(7, 12, 12, 2, "waterL"); DI(7, 12, 12, 2, "waterM", 0);
  P(8, 15, "red"); P(10, 15, "stoneD"); R(16, 15, 2, 1, "gold");
  R(23, 15, 6, 2, "paper"); R(23, 16, 6, 1, "stoneL"); R(24, 14, 4, 1, "paper");
  line(5, 14, 2, 19, "navyD");
});

S("tech-rack", 1, 2, function(a){
  R(2, 1, 12, 29, "stoneD"); R(2, 1, 1, 29, "stoneL"); R(13, 1, 1, 29, "stoneD"); R(3, 2, 10, 27, "navyD");
  for (let i = 0; i < 6; i++){
    const y = 3 + i * 4;
    R(3, y, 10, 3, "stoneM"); R(3, y, 10, 1, "stoneL");
    if (i === 0) DI(4, y + 1, 8, 1, "O", 0);
    else { R(4, y + 1, 5, 1, "stoneD"); P(10, y + 1, (i + a.frame) % 2 ? "grassL" : "stoneD"); P(12, y + 1, (i + a.frame) % 2 ? "red" : "gold"); }
  }
  R(3, 27, 10, 2, "stoneM"); R(3, 27, 10, 1, "stoneL"); R(6, 28, 4, 1, "navy");
  R(1, 30, 14, 1, "stoneM");
}, {anim:true});

S("tech-screen-display", 2, 1, function(){
  R(1, 1, 30, 10, "stoneD"); R(1, 1, 30, 1, "stoneM"); R(1, 1, 1, 10, "stoneM");
  R(3, 2, 26, 8, "navyD");
  R(4, 3, 10, 1, "gold"); R(16, 3, 6, 1, "gold"); R(24, 3, 4, 1, "teal");
  R(4, 5, 8, 1, "gold"); R(14, 5, 4, 1, "gold"); R(24, 5, 4, 1, "red");
  R(4, 7, 11, 1, "gold"); R(17, 7, 5, 1, "gold"); R(24, 7, 4, 1, "teal");
  R(4, 9, 6, 1, "goldD"); R(12, 9, 8, 1, "goldD");
  P(3, 2, "waterM"); P(4, 2, "waterM"); P(3, 3, "waterM");
  R(14, 11, 4, 1, "stoneD");
});

S("tech-telescope", 1, 1, function(){
  line(4, 8, 12, 3, "paper"); line(4, 9, 12, 4, "stoneL"); line(5, 10, 13, 5, "stoneM");
  R(13, 3, 1, 3, "navyD"); R(2, 9, 2, 2, "stoneD"); P(2, 9, "stoneM");
  line(6, 6, 9, 4, "stoneD"); P(6, 6, "gold");
  R(7, 10, 3, 1, "stoneD"); R(7, 9, 3, 1, "stoneM");
  line(8, 11, 4, 14, "woodD"); line(9, 11, 12, 14, "woodD"); R(8, 11, 1, 4, "woodM");
});

S("tech-terminal", 1, 1, function(){
  R(2, 1, 12, 9, "paper"); R(13, 1, 1, 9, "stoneL"); R(2, 9, 12, 1, "stoneM");
  R(4, 3, 8, 5, "navyD"); R(5, 4, 5, 1, "grassL"); R(5, 5, 3, 1, "grassM"); R(5, 6, 4, 1, "grassL"); P(10, 6, "grassL");
  P(4, 3, "waterM"); P(11, 9, "grassL");
  R(5, 10, 6, 1, "stoneM");
  R(3, 11, 10, 2, "paper"); R(3, 13, 10, 1, "stoneL"); DI(4, 11, 8, 2, "stoneM", 1);
});
