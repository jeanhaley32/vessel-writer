S("church-altar", 2, 1, function(){
  R(2, 4, 28, 3, "paper"); R(2, 6, 28, 1, "stoneL"); R(4, 7, 24, 5, "paper"); R(27, 7, 1, 4, "stoneL");
  R(10, 7, 1, 4, "stoneL"); R(21, 7, 1, 4, "stoneL"); R(4, 11, 24, 1, "gold");
  R(15, 8, 2, 3, "gold"); R(14, 9, 4, 1, "gold");
  R(6, 12, 20, 1, "stoneM"); R(6, 13, 20, 1, "stoneD"); R(5, 14, 22, 1, "stoneD");
  R(15, 1, 2, 4, "gold"); R(14, 2, 4, 1, "gold"); P(16, 3, "goldD");
  R(5, 2, 2, 3, "paper"); R(6, 2, 1, 3, "stoneL"); P(5, 1, "gold"); R(4, 5, 4, 1, "goldD");
  R(25, 2, 2, 3, "paper"); R(26, 2, 1, 3, "stoneL"); P(26, 1, "gold"); R(24, 5, 4, 1, "goldD");
});

S("church-candle-stand", 1, 1, function(){
  R(3, 4, 10, 1, "stoneL"); R(2, 8, 12, 1, "stoneL");
  [4, 7, 10].forEach(function(x){ R(x, 2, 2, 2, "red"); P(x, 1, "gold"); });
  [3, 6, 9, 12].forEach(function(x, i){ R(x, 6, 2, 2, i === 2 ? "redD" : "red"); if (i !== 2) P(x, 5, "gold"); });
  R(3, 9, 10, 5, "stoneM"); R(3, 9, 1, 5, "stoneL"); R(12, 9, 1, 5, "stoneD"); R(3, 13, 10, 1, "stoneD");
  R(7, 10, 2, 1, "O"); P(8, 12, "gold");
});

S("church-guest-book", 1, 1, function(){
  R(2, 3, 12, 7, "woodL"); R(2, 9, 12, 1, "woodM");
  R(3, 4, 10, 5, "paper"); R(8, 4, 1, 5, "stoneM"); R(3, 8, 10, 1, "stoneL");
  R(4, 5, 3, 1, "stoneM"); R(4, 7, 3, 1, "stoneM"); R(9, 5, 3, 1, "stoneM"); R(9, 6, 2, 1, "stoneM");
  P(8, 9, "red"); P(8, 10, "red");
  R(6, 10, 4, 3, "woodM"); R(6, 10, 1, 3, "woodL"); R(9, 10, 1, 3, "woodD");
  R(4, 13, 8, 1, "woodM"); R(4, 14, 8, 1, "woodD");
});

S("church-light-patch", 2, 1, function(){
  [["red", 0], ["gold", 6], ["waterL", 12], ["teal", 18]].forEach(function(p){
    for (let y = 2; y < 14; y++){
      const x = 2 + Math.floor((y - 2) / 2) + p[1];
      if (y < 4 || y > 11) DI(x, y, 5, 1, p[0], y % 2); else R(x, y, 5, 1, p[0]);
    }
  });
  P(6, 6, "paper"); P(12, 5, "paper"); P(19, 7, "paper"); P(26, 8, "paper");
}, {outline:false});

S("church-light-pool", 2, 2, function(){
  const c = ["red", "gold", "waterL", "teal", "waterL", "gold"];
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++){
    const dx = x - 15.5, dy = y - 15.5, d = Math.hypot(dx, dy);
    if (d > 13.5 || Math.abs(dx) < 0.6 || Math.abs(dy) < 0.6) continue;
    if (d > 10.5 && (x + y) % 2) continue;
    if (d < 3) P(x, y, "paper");
    else if (d < 5.5) P(x, y, "gold");
    else P(x, y, c[Math.floor((Math.atan2(dy, dx) + Math.PI) / (Math.PI / 3)) % 6]);
  }
}, {outline:false});

S("church-organ", 3, 1, function(){
  const tops = [5, 3, 2, 1, 2, 4, 2, 1, 2, 3, 5];
  tops.forEach(function(t, i){
    const x = 3 + i * 4;
    R(x, t, 3, 8 - t, "stoneL"); R(x, t, 1, 8 - t, "paper"); R(x + 2, t, 1, 8 - t, "stoneM"); P(x + 1, 6, "O");
  });
  R(1, 8, 46, 6, "woodM"); R(1, 8, 46, 1, "woodL"); R(1, 13, 46, 1, "woodD"); R(1, 9, 1, 4, "woodL"); R(46, 9, 1, 4, "woodD");
  R(13, 9, 22, 4, "woodD"); R(14, 10, 20, 2, "paper");
  for (let x = 16; x < 33; x += 2) if ((x - 16) % 6 !== 4) P(x, 10, "O");
  R(14, 11, 20, 1, "stoneL");
  for (let x = 4; x < 12; x += 2){ P(x, 10, "paper"); P(x, 12, "gold"); }
  for (let x = 37; x < 45; x += 2){ P(x, 10, "gold"); P(x, 12, "paper"); }
  R(3, 14, 4, 1, "woodD"); R(41, 14, 4, 1, "woodD");
});

S("church-pulpit", 1, 1, function(){
  R(2, 2, 12, 3, "woodL"); R(2, 5, 12, 1, "woodM"); R(13, 2, 1, 3, "woodM");
  R(5, 2, 6, 2, "paper"); P(8, 2, "stoneM"); P(8, 3, "stoneM");
  R(3, 6, 10, 7, "woodM"); R(3, 6, 1, 7, "woodL"); R(12, 6, 1, 7, "woodD");
  R(5, 7, 6, 5, "woodD"); R(8, 8, 1, 3, "gold"); R(7, 9, 3, 1, "gold");
  R(2, 13, 12, 1, "woodM"); R(2, 14, 12, 1, "woodD");
});

S("furniture-armchair", 1, 1, function(){
  R(3, 1, 10, 8, "redD"); R(4, 2, 8, 5, "red"); P(8, 4, "redD"); P(6, 5, "redD"); P(10, 5, "redD");
  R(1, 6, 3, 6, "red"); R(3, 7, 1, 5, "redD"); R(1, 12, 3, 1, "redD");
  R(12, 6, 3, 6, "red"); R(12, 7, 1, 5, "redD"); R(14, 6, 1, 7, "redD"); R(12, 12, 3, 1, "redD");
  R(4, 8, 8, 1, "redD"); R(4, 9, 8, 2, "red"); R(4, 11, 8, 1, "redD");
  R(2, 13, 2, 2, "woodD"); R(12, 13, 2, 2, "woodD"); P(2, 13, "woodM");
});

S("furniture-bed", 1, 2, function(){
  R(1, 1, 14, 3, "woodD"); R(1, 1, 14, 1, "woodM"); R(1, 4, 1, 25, "woodM"); R(14, 4, 1, 25, "woodD");
  R(2, 4, 12, 24, "stoneL"); R(3, 5, 10, 5, "paper"); R(3, 9, 10, 1, "stoneM"); R(12, 5, 1, 5, "stoneM");
  R(2, 11, 12, 3, "paper"); R(2, 13, 12, 1, "stoneM");
  R(2, 14, 12, 14, "navy"); R(13, 14, 1, 14, "navyD"); R(2, 27, 12, 1, "navyD");
  R(2, 19, 12, 1, "navyD"); R(2, 23, 12, 1, "navyD"); P(5, 16, "red"); P(9, 21, "red");
  R(1, 28, 14, 1, "woodL"); R(1, 29, 14, 1, "woodM"); R(1, 30, 14, 1, "woodD");
});

S("furniture-club-table", 2, 1, function(){
  R(2, 6, 28, 4, "woodM"); R(2, 6, 28, 1, "woodL"); R(2, 9, 28, 1, "woodD"); R(29, 6, 1, 4, "woodD");
  R(7, 3, 4, 5, "paper"); R(7, 3, 4, 1, "woodD"); R(10, 3, 1, 5, "stoneL");
  P(11, 4, "stoneL"); P(12, 5, "stoneL"); P(11, 6, "stoneL");
  R(17, 6, 9, 3, "navy"); R(17, 8, 9, 1, "navyD"); R(18, 7, 5, 1, "paper"); P(24, 7, "gold");
  R(4, 10, 2, 4, "stoneL"); R(5, 10, 1, 4, "stoneM"); R(26, 10, 2, 4, "stoneL"); R(27, 10, 1, 4, "stoneD");
  R(3, 14, 4, 1, "stoneD"); R(25, 14, 4, 1, "stoneD");
});

S("furniture-couch", 2, 1, function(){
  R(3, 2, 26, 7, "navy"); R(3, 8, 26, 1, "navyD"); R(15, 3, 1, 5, "navyD"); P(8, 5, "navyD"); P(22, 5, "navyD");
  R(1, 5, 4, 8, "navy"); R(4, 6, 1, 6, "navyD"); R(1, 12, 4, 1, "navyD");
  R(27, 5, 4, 8, "navy"); R(27, 6, 1, 6, "navyD"); R(30, 6, 1, 7, "navyD"); R(27, 12, 4, 1, "navyD");
  R(5, 9, 22, 4, "navy"); R(5, 9, 22, 1, "navyD"); R(15, 10, 1, 3, "navyD"); R(5, 12, 22, 1, "navyD");
  R(6, 5, 4, 4, "red"); R(9, 5, 1, 4, "redD");
  R(3, 13, 2, 2, "woodD"); R(27, 13, 2, 2, "woodD");
});

S("furniture-key-cabinet", 1, 1, function(){
  R(2, 1, 12, 11, "stoneM"); R(2, 1, 12, 1, "stoneL"); R(2, 1, 1, 11, "stoneL"); R(13, 1, 1, 11, "stoneD"); R(2, 11, 12, 1, "stoneD");
  R(4, 3, 8, 7, "navyD"); R(4, 3, 8, 1, "stoneL"); R(4, 7, 8, 1, "stoneL");
  [5, 7, 9, 11].forEach(function(x){ R(x, 4, 1, 2, "gold"); P(x, 6, "goldD"); });
  [6, 8, 10].forEach(function(x){ R(x, 8, 1, 1, "gold"); P(x, 9, x === 8 ? "teal" : "red"); });
  P(13, 6, "gold");
});

S("furniture-mailbox-wall", 3, 1, function(){
  R(1, 1, 46, 11, "stoneD"); R(1, 1, 46, 1, "stoneM");
  for (let j = 0; j < 2; j++) for (let i = 0; i < 7; i++){
    const x = 3 + i * 6, y = 2 + j * 5;
    R(x, y, 5, 4, "gold"); R(x, y + 3, 5, 1, "goldD"); R(x + 4, y, 1, 4, "goldD"); P(x, y, "paper");
    if ((i + j) % 3 === 0) R(x + 1, y + 1, 3, 1, "paper"); else R(x + 1, y + 1, 3, 1, "O");
    P(x + 2, y + 2, "goldD");
  }
});

S("furniture-music-stand", 1, 1, function(){
  R(3, 2, 10, 7, "stoneD"); R(3, 2, 10, 1, "stoneM"); R(4, 3, 8, 5, "paper");
  R(5, 4, 6, 1, "stoneM"); R(5, 6, 6, 1, "stoneM"); P(6, 5, "O"); P(8, 4, "O"); P(10, 5, "O"); P(7, 6, "O");
  R(3, 8, 10, 1, "stoneM"); R(7, 9, 2, 4, "stoneM"); R(8, 9, 1, 4, "stoneD");
  line(7, 12, 4, 14, "stoneM"); line(8, 12, 12, 14, "stoneD"); P(8, 13, "stoneD"); P(8, 14, "stoneD");
});

S("furniture-seat-row", 3, 1, function(){
  [1, 13, 25, 37].forEach(function(x){
    R(x, 3, 10, 5, "teal"); R(x, 3, 10, 1, "waterL"); R(x + 9, 3, 1, 5, "tealD"); R(x + 2, 5, 6, 1, "tealD");
    R(x, 8, 10, 3, "teal"); R(x, 8, 10, 1, "waterL"); R(x, 10, 10, 1, "tealD"); R(x + 9, 8, 1, 3, "tealD");
  });
  R(1, 11, 46, 1, "stoneL"); R(1, 12, 46, 1, "stoneD");
  [6, 23, 40].forEach(function(x){ R(x, 13, 2, 2, "stoneD"); P(x, 13, "stoneM"); R(x - 1, 14, 4, 1, "stoneD"); });
});

S("furniture-table-round", 2, 2, function(){
  R(14, 22, 4, 6, "woodD"); R(14, 22, 1, 6, "woodM"); R(9, 28, 14, 1, "woodM"); R(9, 29, 14, 1, "woodD");
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++){
    const dx = (x - 15.5) / 13;
    const e1 = dx * dx + Math.pow((y - 12.5) / 8.5, 2), e2 = dx * dx + Math.pow((y - 14.5) / 8.5, 2);
    if (e1 <= 1) P(x, y, e1 > 0.78 ? (x + y < 27 ? "woodL" : "woodD") : "woodM");
    else if (e2 <= 1) P(x, y, "woodD");
  }
  R(9, 7, 3, 3, "paper"); R(9, 7, 3, 1, "woodD"); P(12, 8, "stoneL");
  R(18, 9, 6, 3, "paper"); R(18, 11, 6, 1, "stoneL"); R(20, 10, 2, 1, "red");
  R(13, 14, 5, 3, "red"); R(13, 16, 5, 1, "redD"); P(14, 15, "paper");
});
