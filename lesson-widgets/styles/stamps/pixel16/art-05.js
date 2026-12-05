S("clutter-bag", 1, 1, function(){
  R(6, 2, 4, 1, "tealD"); P(5, 3, "tealD"); P(10, 3, "tealD");
  R(3, 4, 10, 10, "teal"); R(3, 4, 10, 1, "waterL"); DI(3, 5, 1, 8, "waterL", 0);
  R(12, 5, 1, 9, "tealD"); R(3, 13, 10, 1, "tealD"); R(3, 7, 10, 1, "tealD");
  R(7, 7, 2, 2, "gold"); P(8, 8, "goldD");
  R(5, 9, 6, 4, "tealD"); R(5, 9, 6, 1, "teal"); P(8, 10, "gold");
  R(1, 13, 2, 1, "tealD");
});

S("clutter-box-stack", 2, 1, function(){
  R(1, 8, 14, 7, "woodM"); R(1, 8, 14, 2, "woodL"); R(14, 8, 1, 7, "woodD"); R(1, 14, 14, 1, "woodD");
  R(7, 8, 2, 7, "paper"); R(8, 10, 1, 5, "stoneL");
  R(3, 2, 10, 6, "woodM"); R(3, 2, 10, 2, "woodL"); R(12, 2, 1, 6, "woodD"); R(3, 7, 10, 1, "woodD");
  R(7, 2, 2, 5, "paper"); R(4, 5, 3, 2, "paper"); P(4, 5, "red");
  R(17, 6, 14, 9, "woodM"); R(17, 6, 14, 2, "woodL"); R(30, 6, 1, 9, "woodD"); R(17, 14, 14, 1, "woodD");
  R(19, 8, 1, 6, "woodD"); R(23, 6, 2, 3, "paper");
  R(26, 9, 4, 4, "paper"); R(26, 9, 4, 1, "red"); R(27, 11, 2, 1, "stoneM");
});

S("clutter-box", 1, 1, function(){
  R(2, 3, 12, 5, "woodL"); R(13, 3, 1, 5, "woodM"); R(2, 8, 12, 1, "woodD");
  R(2, 9, 12, 5, "woodM"); R(2, 9, 1, 4, "woodL"); R(13, 9, 1, 5, "woodD"); R(2, 13, 12, 1, "woodD");
  R(7, 3, 2, 8, "paper"); R(8, 5, 1, 6, "stoneL");
  R(10, 10, 3, 2, "paper"); P(10, 10, "red"); P(11, 11, "stoneM");
});

S("clutter-umbrella", 1, 1, function(){
  P(1, 11, "gold"); R(2, 10, 2, 2, "red");
  R(4, 9, 6, 4, "red"); R(4, 12, 6, 1, "redD"); R(9, 10, 1, 3, "redD"); DI(5, 11, 4, 1, "redD", 0);
  P(5, 9, "paper"); P(6, 9, "paper"); R(7, 9, 1, 4, "navy");
  R(10, 10, 1, 3, "redD"); R(10, 11, 3, 1, "stoneM");
  R(13, 11, 2, 1, "woodM"); P(14, 12, "woodM"); P(13, 13, "woodM");
});

S("sign-board", 1, 1, function(){
  R(3, 2, 10, 11, "woodM"); R(3, 2, 10, 1, "woodL"); R(3, 2, 1, 11, "woodL"); R(12, 3, 1, 10, "woodD"); R(3, 12, 10, 1, "woodD");
  R(4, 3, 8, 9, "tealD");
  R(5, 4, 6, 1, "paper"); R(5, 6, 4, 1, "stoneL"); R(5, 8, 6, 1, "stoneL"); P(10, 6, "gold"); R(5, 10, 3, 1, "stoneM");
  R(4, 13, 2, 2, "woodD"); R(10, 13, 2, 2, "woodD"); P(4, 13, "woodM"); P(10, 13, "woodM");
});

S("sign-arrow", 1, 1, function(){
  R(7, 8, 2, 6, "stoneM"); R(7, 8, 1, 6, "stoneL"); R(8, 8, 1, 6, "stoneD");
  R(5, 13, 6, 2, "stoneM"); R(5, 13, 6, 1, "stoneL");
  R(2, 2, 11, 6, "navyD"); R(2, 2, 11, 1, "navy"); R(2, 2, 1, 6, "navy");
  R(13, 3, 1, 4, "navyD"); P(14, 4, "navyD"); P(14, 5, "navyD");
  R(4, 4, 6, 2, "paper"); R(10, 3, 1, 4, "paper"); R(11, 4, 1, 2, "paper");
});

S("sign-wet-floor", 1, 1, function(){
  R(5, 1, 6, 3, "gold"); R(4, 4, 8, 5, "gold"); R(3, 9, 10, 5, "gold");
  R(10, 1, 1, 3, "goldD"); R(11, 4, 1, 5, "goldD"); R(12, 9, 1, 5, "goldD"); R(3, 13, 10, 1, "goldD");
  P(5, 1, "paper"); P(4, 4, "paper"); P(3, 9, "paper");
  R(6, 3, 2, 2, "O"); line(7, 5, 8, 8, "O"); line(5, 6, 10, 6, "O"); line(8, 8, 11, 9, "O"); line(8, 8, 6, 10, "O");
  R(4, 12, 8, 1, "waterM"); P(6, 12, "waterL"); P(9, 12, "waterL");
});

S("sign-plaque-brass", 1, 1, function(){
  R(3, 3, 10, 8, "goldD"); R(4, 4, 8, 6, "gold"); R(4, 4, 8, 1, "paper");
  R(5, 6, 6, 1, "woodM"); R(6, 8, 4, 1, "woodM");
  P(3, 3, "gold"); P(12, 3, "gold"); P(3, 10, "woodD"); P(12, 10, "woodD");
});

S("books-shelf", 2, 1, function(){
  R(1, 1, 30, 14, "woodD"); R(1, 1, 30, 1, "woodM"); R(2, 2, 28, 12, "O");
  R(15, 2, 2, 12, "woodD"); R(15, 2, 1, 12, "woodM");
  const cols = ["red", "navy", "teal", "gold", "paper", "grassM", "redD", "woodL"];
  for (let s = 0; s < 3; s++){
    const y = 2 + s * 4;
    R(2, y + 3, 28, 1, "woodM");
    let x = 2;
    while (x < 30){
      if (x >= 15 && x < 17){ x = 17; continue; }
      const h = hash(x, s, 21), w = Math.min(h < 0.3 ? 2 : 1, (x < 15 ? 15 : 30) - x), ht = h < 0.5 ? 3 : 2;
      R(x, y + 3 - ht, w, ht, cols[(hash(x, s, 23) * cols.length) | 0]);
      if (ht === 3 && hash(x, s, 25) < 0.3) P(x, y + 1, "paper");
      x += w + (hash(x, s, 24) < 0.15 ? 1 : 0);
    }
  }
});

S("books-trolley", 1, 1, function(){
  R(2, 1, 12, 1, "stoneL"); R(2, 2, 1, 12, "stoneM"); R(13, 2, 1, 12, "stoneD");
  R(3, 2, 10, 5, "woodD"); R(3, 9, 10, 3, "woodD");
  R(3, 7, 10, 1, "woodL"); R(3, 8, 10, 1, "woodM"); R(3, 12, 10, 1, "woodL"); R(3, 13, 10, 1, "woodD");
  R(3, 4, 2, 3, "red"); R(5, 3, 1, 4, "navy"); R(6, 4, 2, 3, "gold"); R(8, 3, 2, 4, "teal"); R(10, 5, 1, 2, "paper"); R(11, 4, 2, 3, "redD");
  R(3, 9, 2, 3, "teal"); R(5, 10, 2, 2, "paper"); R(7, 9, 1, 3, "red"); R(8, 9, 2, 3, "gold"); R(10, 10, 2, 2, "navy"); R(12, 9, 1, 3, "redD");
  R(3, 14, 2, 1, "navyD"); R(11, 14, 2, 1, "navyD");
});

S("books-pile", 1, 1, function(){
  R(2, 12, 12, 1, "red"); R(3, 13, 11, 1, "paper"); R(2, 14, 12, 1, "redD"); P(2, 13, "redD"); P(6, 12, "gold");
  R(3, 9, 10, 1, "teal"); R(4, 10, 9, 1, "paper"); R(3, 11, 10, 1, "tealD"); P(3, 10, "tealD");
  R(2, 6, 9, 1, "gold"); R(3, 7, 8, 1, "paper"); R(2, 8, 9, 1, "goldD"); P(2, 7, "goldD");
  R(4, 3, 7, 1, "navy"); R(5, 4, 6, 1, "paper"); R(4, 5, 7, 1, "navyD"); P(4, 4, "navyD");
  P(13, 11, "red"); P(13, 12, "red");
});

S("books-shelf-tall", 1, 2, function(){
  R(1, 1, 14, 30, "woodD"); R(1, 1, 14, 1, "woodM"); R(1, 2, 1, 29, "woodM"); R(2, 2, 12, 28, "O");
  const cols = ["red", "navy", "teal", "gold", "paper", "grassM", "redD", "woodL"];
  for (let s = 0; s < 7; s++){
    const y = 2 + s * 4;
    R(2, y + 3, 12, 1, "woodM");
    let x = 2;
    while (x < 14){
      const h = hash(x, s, 31), w = Math.min(h < 0.3 ? 2 : 1, 14 - x), ht = h < 0.5 ? 3 : 2;
      R(x, y + 3 - ht, w, ht, cols[(hash(x, s, 33) * cols.length) | 0]);
      if (ht === 3 && hash(x, s, 35) < 0.3) P(x, y + 1, "gold");
      x += w + (hash(x, s, 34) < 0.15 ? 1 : 0);
    }
  }
});
