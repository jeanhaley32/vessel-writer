S("lab-centrifuge", 1, 1, function(){
  R(2, 4, 12, 6, "stoneL"); R(2, 9, 12, 1, "stoneM");
  R(5, 3, 6, 1, "paper"); R(4, 4, 8, 4, "paper"); R(11, 4, 1, 4, "stoneM"); R(5, 8, 6, 1, "stoneM");
  R(6, 5, 4, 2, "navyD"); P(6, 5, "teal"); P(8, 6, "stoneM");
  R(2, 10, 12, 4, "stoneM"); R(2, 10, 11, 1, "red"); R(3, 11, 5, 2, "navyD"); R(4, 11, 3, 1, "teal");
  P(10, 12, "stoneL"); P(11, 12, "stoneL"); R(2, 13, 12, 1, "stoneD"); R(13, 4, 1, 10, "stoneD");
  R(3, 14, 2, 1, "stoneD"); R(11, 14, 2, 1, "stoneD");
});

S("lab-sample-fridge", 1, 1, function(){
  R(3, 1, 10, 13, "stoneL"); R(3, 1, 10, 1, "paper"); R(12, 1, 1, 13, "stoneM");
  R(9, 2, 2, 1, "navyD"); P(10, 2, "teal"); R(3, 3, 9, 1, "stoneM");
  R(4, 4, 1, 8, "paper"); R(10, 5, 1, 6, "stoneD"); P(10, 5, "stoneM");
  R(6, 5, 3, 5, "paper"); R(7, 6, 1, 2, "stoneM"); R(7, 8, 1, 2, "red");
  P(7, 10, "gold"); R(6, 11, 3, 1, "gold"); R(5, 12, 5, 1, "gold"); P(7, 11, "O");
  R(3, 13, 10, 1, "stoneM"); DI(4, 13, 8, 1, "stoneD", 0); R(3, 14, 10, 1, "stoneD");
});

S("furniture-sofa-modern", 2, 1, function(){
  R(2, 3, 28, 4, "stoneM"); R(2, 3, 28, 1, "stoneL"); R(16, 4, 1, 3, "stoneD");
  R(1, 5, 3, 8, "stoneM"); R(1, 5, 3, 1, "stoneL"); R(28, 5, 3, 8, "stoneD"); R(28, 5, 3, 1, "stoneM");
  R(4, 7, 24, 3, "stoneL"); R(16, 7, 1, 3, "stoneM");
  R(4, 10, 24, 2, "stoneM"); R(16, 10, 1, 2, "stoneD"); R(1, 12, 30, 1, "stoneD");
  R(5, 4, 6, 4, "red"); R(10, 4, 1, 4, "redD"); R(5, 7, 6, 1, "redD"); P(7, 5, "redD");
  R(3, 13, 1, 2, "stoneD"); R(28, 13, 1, 2, "stoneD");
});

S("furniture-lounge-chair", 1, 1, function(){
  R(5, 2, 6, 1, "teal"); R(3, 3, 10, 1, "teal"); R(2, 4, 12, 6, "teal");
  R(4, 4, 8, 3, "tealD"); R(4, 7, 8, 2, "teal"); P(5, 7, "waterL"); P(6, 7, "waterL");
  R(13, 4, 1, 6, "tealD"); R(3, 9, 10, 1, "tealD"); R(4, 10, 8, 1, "tealD"); P(5, 2, "waterL");
  R(4, 11, 1, 4, "stoneL"); R(11, 11, 1, 4, "stoneM"); R(6, 11, 1, 2, "stoneD"); R(9, 11, 1, 2, "stoneD");
});

S("furniture-beanbag", 1, 1, function(){
  for (let y = 5; y < 15; y++) for (let x = 1; x < 15; x++){
    const dx = (x - 7.5) / 6.8, dy = (y - 9) / (y < 9 ? 5 : 6);
    if (dx * dx + dy * dy > 1) continue;
    P(x, y, -(dx + dy * 1.2) < -0.35 - bayer(x, y) * 0.5 ? "redD" : "red");
  }
  R(5, 7, 5, 1, "redD"); R(4, 8, 6, 1, "redD"); R(5, 9, 4, 1, "red"); P(10, 9, "redD");
  P(4, 6, "paper"); P(3, 7, "paper");
});

S("furniture-conference-table", 3, 2, function(){
  for (const x of [9, 21, 33]){ const y = x === 21 ? 2 : 3; R(x, y, 6, 7, "stoneM"); R(x, y, 6, 1, "stoneL"); R(x + 5, y, 1, 7, "stoneD"); }
  for (let y = 6; y < 26; y++) for (let x = 4; x < 44; x++){
    const dx = (x - 23.5) / 19, a = dx * dx + ((y - 14.5) / 8) ** 2, b = dx * dx + ((y - 16.5) / 8) ** 2;
    if (a <= 1) P(x, y, a > 0.8 && y < 14 ? "paper" : (hash(x, y, 5) < 0.07 ? "woodM" : "woodL"));
    else if (b <= 1) P(x, y, x > 33 ? "woodD" : "woodM");
  }
  R(22, 12, 3, 1, "stoneM"); R(21, 13, 5, 2, "stoneD"); R(22, 15, 3, 1, "stoneD"); P(23, 13, "teal");
  R(11, 10, 7, 2, "stoneM"); R(11, 12, 7, 3, "stoneL"); R(17, 12, 1, 3, "stoneM"); P(14, 13, "red");
  R(29, 9, 7, 2, "stoneM"); R(29, 11, 7, 3, "stoneL"); R(35, 11, 1, 3, "stoneM"); P(32, 12, "red");
  R(30, 15, 7, 4, "navyD"); R(31, 16, 5, 2, "navy"); R(32, 16, 2, 1, "teal"); R(30, 19, 7, 2, "stoneL"); R(31, 19, 5, 1, "stoneM");
  R(12, 17, 6, 4, "paper"); R(12, 20, 6, 1, "stoneL"); R(13, 18, 4, 1, "stoneM"); R(20, 18, 2, 2, "red"); P(22, 19, "redD");
  R(1, 11, 3, 8, "stoneM"); R(1, 11, 3, 1, "stoneL"); R(1, 11, 1, 8, "stoneL");
  R(44, 11, 3, 8, "stoneM"); R(44, 11, 3, 1, "stoneL"); R(46, 11, 1, 8, "stoneD");
  for (const x of [9, 21, 33]){ const y = x === 21 ? 26 : 25; R(x, y, 6, 4, "stoneM"); R(x, y, 6, 1, "stoneL"); R(x + 5, y, 1, 4, "stoneD"); R(x + 2, y + 4, 2, 1, "stoneD"); }
});

S("furniture-lockers", 2, 1, function(){
  R(1, 1, 30, 13, "stoneD"); R(1, 1, 30, 1, "stoneL"); P(3, 1, "paper");
  for (let i = 0; i < 6; i++){
    const x = 1 + i * 5, r = i === 4, d = r ? "redD" : "stoneD";
    R(x, 2, 4, 11, r ? "red" : "stoneM"); if (!r) R(x, 2, 1, 11, "stoneL");
    R(x + 1, 3, 2, 1, d); R(x + 1, 5, 2, 1, d); R(x + 1, 11, 2, 1, d); R(x + 3, 7, 1, 2, r ? "paper" : "stoneD");
  }
  R(2, 14, 2, 1, "stoneD"); R(28, 14, 2, 1, "stoneD");
});

S("furniture-vending", 1, 1, function(){
  R(2, 1, 12, 14, "red"); R(2, 1, 12, 1, "paper"); R(13, 1, 1, 14, "redD");
  R(3, 2, 7, 9, "navyD"); R(3, 2, 7, 1, "paper"); R(3, 5, 7, 1, "stoneM"); R(3, 8, 7, 1, "stoneM");
  R(4, 3, 1, 2, "gold"); R(6, 3, 1, 2, "teal"); R(8, 3, 1, 2, "red");
  R(4, 6, 1, 2, "paper"); R(6, 6, 1, 2, "gold"); R(8, 6, 1, 2, "teal");
  R(4, 9, 1, 2, "red"); R(6, 9, 1, 2, "paper"); R(8, 9, 1, 2, "gold"); P(9, 3, "waterL");
  R(10, 2, 3, 9, "paper"); P(11, 3, "teal"); R(11, 5, 1, 3, "stoneM"); P(11, 9, "stoneD");
  R(2, 11, 11, 1, "paper"); R(3, 12, 7, 2, "navyD"); R(3, 12, 7, 1, "stoneD"); R(2, 14, 11, 1, "redD");
});

S("furniture-coffee-station", 1, 1, function(){
  R(1, 8, 14, 2, "paper"); R(1, 10, 14, 4, "stoneL"); R(1, 10, 14, 1, "stoneM"); R(14, 8, 1, 6, "stoneM");
  R(8, 11, 1, 3, "stoneM"); P(6, 12, "stoneD"); P(10, 12, "stoneD"); R(1, 14, 14, 1, "stoneD");
  R(2, 1, 5, 8, "navyD"); R(2, 1, 5, 1, "stoneM"); P(5, 2, "red"); R(3, 4, 3, 1, "stoneD");
  R(3, 5, 3, 3, "waterL"); R(3, 6, 3, 2, "woodD"); P(3, 5, "paper");
  R(8, 3, 2, 6, "paper"); P(9, 4, "stoneL"); P(9, 6, "stoneL"); R(8, 7, 2, 1, "red");
  R(11, 3, 3, 1, "stoneD"); P(11, 4, "stoneD"); P(13, 4, "stoneD");
  R(11, 5, 3, 4, "stoneL"); R(13, 5, 1, 4, "stoneM"); P(11, 5, "paper"); P(14, 6, "stoneL"); R(11, 8, 3, 1, "stoneD");
});

S("furniture-reception", 3, 1, function(){
  for (let x = 1; x < 47; x++){
    const u = (x - 23.5) / 22.5, c = Math.round(2 * (1 - u * u));
    R(x, 3 + c, 1, 4, "paper"); P(x, 7 + c, "stoneL"); R(x, 8 + c, 1, 4, x > 42 ? "redD" : "red"); P(x, 12 + c, "redD");
  }
  R(20, 10, 1, 3, "paper"); R(22, 10, 1, 3, "paper"); R(24, 10, 1, 2, "paper"); R(26, 10, 1, 3, "paper");
  R(30, 1, 8, 5, "stoneD"); R(31, 2, 6, 3, "navyD"); R(32, 3, 3, 1, "teal"); P(35, 2, "gold");
  R(33, 6, 2, 1, "stoneD"); R(32, 7, 4, 1, "stoneM");
  R(12, 5, 3, 2, "stoneL"); R(14, 5, 1, 2, "stoneM"); P(13, 4, "stoneD"); R(11, 7, 5, 1, "stoneM");
});

S("furniture-bookcase-steel", 2, 1, function(){
  const K = ["red", "navy", "teal", "gold", "stoneL", "redD", "tealD", "paper", "navyD", "woodL"];
  R(1, 1, 30, 14, "stoneD");
  for (let s = 0; s < 2; s++){
    const y = 2 + s * 6; let x = 2;
    while (x < 30){
      if (hash(x, s, 6) < 0.1){ x += 2; continue; }
      const w = Math.min(1 + (hash(x, s, 3) * 2 | 0), 30 - x), h = 3 + (hash(x, s, 4) * 3 | 0);
      R(x, y + 5 - h, w, h, K[hash(x, s, 5) * K.length | 0]); if (w > 1) P(x, y + 3, "paper");
      x += w;
    }
  }
  R(1, 1, 30, 1, "stoneL"); R(1, 7, 30, 1, "stoneL"); R(1, 13, 30, 1, "stoneL");
  R(1, 1, 1, 14, "stoneL"); R(15, 1, 1, 14, "stoneM"); R(30, 1, 1, 14, "stoneM");
});

S("furniture-plant-pot", 1, 1, function(){
  for (let y = 1; y < 10; y++) for (let x = 1; x < 15; x++){
    const dx = x - 7.5, dy = (y - 5) * 1.2, r = 5.6 + 1.2 * Math.sin(Math.atan2(dy, dx) * 6 + 0.5);
    if (dx * dx + dy * dy > r * r) continue;
    const l = -(dx + dy) / 7, b = bayer(x, y);
    P(x, y, l > 0.25 + b * 0.5 ? "grassL" : (l < -0.3 - b * 0.4 ? "grassD" : "grassM"));
  }
  line(7, 9, 4, 3, "grassD"); line(8, 9, 10, 3, "grassD");
  R(4, 10, 8, 5, "paper"); R(4, 10, 8, 1, "stoneL"); R(11, 10, 1, 5, "stoneL"); R(4, 14, 8, 1, "stoneM");
});
