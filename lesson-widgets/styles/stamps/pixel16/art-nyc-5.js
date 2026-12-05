S("street-mailbox", 1, 1, function(){
  R(6, 2, 4, 1, "navy"); R(4, 3, 8, 1, "navy"); R(3, 4, 10, 8, "navy");
  R(3, 4, 1, 7, "waterM"); R(4, 3, 2, 1, "waterM"); P(6, 2, "waterM");
  R(12, 4, 1, 8, "navyD"); R(11, 3, 1, 1, "navyD"); R(3, 11, 10, 1, "navyD");
  R(5, 5, 6, 1, "waterM"); R(5, 6, 6, 2, "O"); R(5, 9, 3, 1, "paper"); P(10, 9, "gold");
  R(4, 12, 2, 3, "navyD"); R(10, 12, 2, 3, "navyD"); R(4, 14, 8, 1, "navyD");
});

S("street-newspaper-box", 1, 1, function(){
  R(2, 2, 12, 2, "stoneM"); R(2, 2, 12, 1, "stoneL"); R(13, 2, 1, 2, "stoneD");
  R(3, 4, 10, 9, "teal"); R(12, 4, 1, 9, "tealD"); R(3, 12, 10, 1, "tealD");
  R(5, 5, 6, 4, "paper"); R(5, 8, 6, 1, "stoneL");
  R(6, 6, 4, 1, "stoneD"); R(6, 7, 2, 1, "stoneM"); P(9, 7, "red");
  R(5, 10, 6, 2, "stoneM"); P(9, 10, "O"); R(6, 11, 2, 1, "stoneD"); P(5, 10, "stoneL");
  R(4, 13, 2, 2, "stoneD"); R(10, 13, 2, 2, "stoneD");
});

S("street-parking-meter", 1, 1, function(){
  R(6, 1, 4, 1, "stoneL"); R(5, 2, 6, 5, "stoneM"); R(5, 2, 1, 5, "stoneL"); R(10, 2, 1, 5, "stoneD");
  R(6, 3, 4, 2, "paper"); R(7, 4, 2, 1, "red"); R(6, 6, 4, 1, "stoneD"); P(8, 6, "O");
  R(7, 7, 2, 6, "stoneM"); R(7, 7, 1, 6, "stoneL"); R(8, 7, 1, 6, "stoneD");
  R(6, 13, 4, 2, "stoneD"); R(6, 13, 4, 1, "stoneM");
});

S("street-postbox", 1, 1, function(){
  R(7, 1, 2, 1, "redD"); R(5, 2, 6, 1, "red");
  R(4, 3, 8, 1, "redD"); R(4, 4, 8, 9, "red"); R(10, 4, 2, 9, "redD");
  R(5, 5, 1, 4, "paper"); R(5, 6, 5, 2, "O");
  R(4, 10, 8, 1, "gold"); R(10, 10, 2, 1, "goldD"); P(7, 11, "redD");
  R(3, 13, 10, 2, "stoneD"); R(3, 13, 10, 1, "stoneM");
});

S("street-railing", 1, 1, function(){
  [4, 7, 10, 13].forEach(function(x){ R(x, 3, 1, 11, "tealD"); P(x, 2, "teal"); });
  R(0, 5, 16, 1, "teal"); R(0, 6, 16, 1, "tealD"); R(0, 11, 16, 1, "teal"); R(0, 12, 16, 1, "tealD");
  R(0, 1, 2, 13, "tealD"); R(0, 1, 1, 13, "teal"); R(0, 1, 2, 1, "stoneL");
  R(0, 14, 16, 1, "stoneD");
});

S("street-railing-v", 1, 1, function(){
  // the same teal railing seen running north-south: two rails the full height so a column of tiles reads as one fence
  R(10, 0, 2, 16, "stoneD");
  R(5, 0, 1, 16, "teal"); R(6, 0, 1, 16, "tealD"); R(8, 0, 1, 16, "teal"); R(9, 0, 1, 16, "tealD");
  [3, 11].forEach(function(y){ R(4, y, 7, 2, "tealD"); R(4, y, 7, 1, "teal"); P(4, y, "stoneL"); });
});

S("street-steps-corner", 4, 3, function(){
  // the diagonal flight at the corner of a sunken plaza: wide at the sidewalk (bottom), stepping back as it goes down into the plaza
  for (var i = 0; i < 7; i++) {
    var y = 42 - 6 * i, len = 64 - 8 * i;
    R(0, y, len, 1, "paper"); R(0, y + 1, len, 3, "stoneL"); R(0, y + 4, len, 1, "stoneM"); R(0, y + 5, len, 1, "stoneD");
    R(len - 3, y, 3, 6, "stoneM"); R(len - 1, y, 1, 6, "stoneD");
    R(len - 3, y - 4, 1, 4, "tealD"); P(len - 3, y - 5, "teal");
  }
  for (var j = 0; j < 6; j++) { R(64 - 8 * j - 11, 37 - 6 * j, 9, 1, "teal"); }
});

S("street-shopfront-window", 2, 1, function(){
  R(1, 1, 30, 12, "woodD"); R(1, 1, 30, 1, "woodM");
  [4, 10, 16, 22, 28].forEach(function(x){ R(x, 1, 3, 3, "paper"); });
  [1, 7, 13, 19, 25].forEach(function(x){ R(x, 1, 3, 3, "red"); });
  R(1, 4, 30, 1, "redD");
  R(2, 5, 28, 6, "waterM"); DI(3, 5, 10, 3, "waterL", 0); R(16, 5, 1, 6, "woodD");
  R(5, 7, 3, 3, "gold"); R(5, 7, 3, 1, "goldD"); R(10, 6, 2, 4, "teal"); R(19, 8, 4, 2, "red"); R(24, 7, 4, 3, "paper"); R(25, 8, 2, 1, "stoneM");
  R(2, 10, 28, 1, "woodL"); R(1, 11, 30, 1, "woodM"); R(1, 12, 30, 1, "woodD");
});

S("street-signpost", 1, 1, function(){
  R(7, 5, 2, 9, "stoneM"); R(7, 5, 1, 9, "stoneL"); R(8, 5, 1, 9, "stoneD");
  R(6, 13, 4, 2, "stoneD"); R(6, 13, 4, 1, "stoneM");
  R(2, 1, 12, 4, "tealD"); R(2, 1, 12, 1, "teal");
  R(3, 2, 3, 1, "paper"); R(7, 2, 2, 1, "paper"); R(10, 2, 3, 1, "paper"); R(4, 3, 5, 1, "paper"); R(10, 3, 2, 1, "paper");
  R(4, 6, 8, 3, "stoneD"); R(5, 7, 5, 1, "paper"); P(9, 6, "paper"); P(9, 8, "paper"); P(10, 7, "paper");
});

S("street-steps", 4, 1, function(){
  [1, 5, 9].forEach(function(y){
    R(4, y, 56, 2, "stoneL"); R(4, y + 2, 56, 1, "stoneM"); R(4, y + 3, 56, 1, "stoneD");
    P(14, y, "stoneM"); P(31, y + 1, "stoneM"); P(47, y, "stoneM");
  });
  R(4, 13, 56, 2, "stoneM"); R(4, 13, 56, 1, "stoneL");
  R(2, 1, 2, 13, "tealD"); R(2, 1, 1, 13, "teal"); R(60, 1, 2, 13, "tealD"); R(60, 1, 1, 13, "teal");
  R(2, 1, 2, 1, "stoneL"); R(60, 1, 2, 1, "stoneL"); R(2, 13, 2, 1, "stoneD"); R(60, 13, 2, 1, "stoneD");
});

S("street-steps-broad", 4, 1, function(){
  [1, 4, 7, 10].forEach(function(y){
    R(1, y, 62, 1, "paper"); R(1, y + 1, 62, 1, "stoneL"); R(1, y + 2, 62, 1, "stoneD");
    R(16, y + 1, 1, 1, "stoneM"); R(32, y + 1, 1, 1, "stoneM"); R(48, y + 1, 1, 1, "stoneM");
  });
  R(1, 13, 62, 2, "stoneM"); R(1, 13, 62, 1, "stoneL");
  DI(20, 13, 10, 1, "stoneD", 0);
});

S("street-traffic-light", 1, 1, function(){
  R(5, 1, 6, 9, "navyD"); R(5, 1, 1, 9, "navy");
  R(6, 2, 4, 2, "red"); P(6, 2, "paper");
  R(6, 5, 4, 2, "goldD"); R(6, 8, 4, 2, "tealD");
  R(5, 4, 6, 1, "navy"); R(5, 7, 6, 1, "navy");
  R(7, 10, 2, 3, "stoneM"); R(7, 10, 1, 3, "stoneL"); R(8, 10, 1, 3, "stoneD");
  R(6, 13, 4, 2, "stoneD"); R(6, 13, 4, 1, "stoneM");
});

S("street-turnstile", 1, 1, function(){
  R(3, 3, 10, 2, "stoneL"); R(12, 3, 1, 2, "stoneD");
  R(4, 5, 8, 8, "stoneM"); R(4, 5, 1, 8, "stoneL"); R(11, 5, 1, 8, "stoneD");
  R(6, 6, 4, 3, "stoneD"); R(7, 7, 2, 1, "O"); P(6, 6, "teal"); P(9, 8, "gold");
  R(7, 10, 3, 3, "stoneD"); P(7, 10, "stoneL");
  R(1, 11, 7, 1, "stoneL"); line(9, 11, 14, 8, "stoneM"); line(9, 12, 12, 14, "stoneD");
  R(3, 13, 10, 2, "stoneD"); R(3, 13, 10, 1, "stoneM");
});
