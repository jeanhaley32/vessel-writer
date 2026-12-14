/* a5: Jean's review fixes. A proper wall-hung extinguisher, and the caged lamp on a chain. */

S("fixture-extinguisher", 1, 1, function(){
  // lever and valve head
  R(5, 1, 5, 1, "stoneM"); P(5, 1, "stoneL"); R(4, 2, 6, 1, "stoneD"); R(4, 2, 2, 1, "stoneM"); R(5, 3, 4, 1, "stoneD");
  // red cylinder, light from the upper left
  R(5, 4, 4, 1, "red"); R(4, 5, 6, 10, "red");
  R(9, 5, 1, 10, "redD"); P(8, 6, "redD"); P(8, 7, "redD"); P(9, 4, "redD"); R(4, 14, 6, 1, "redD");
  // pressure gauge on the shoulder
  R(5, 5, 2, 2, "paper"); P(6, 6, "redD");
  // cream label band with text lines and a flame mark
  R(4, 9, 6, 4, "paper");
  R(5, 10, 3, 1, "O"); R(5, 11, 2, 1, "stoneM"); R(8, 10, 1, 2, "red"); R(5, 12, 4, 1, "stoneM");
  // wall bracket straps
  R(3, 7, 8, 1, "stoneD"); P(3, 7, "stoneM"); R(3, 14, 8, 1, "stoneD"); P(3, 14, "stoneM");
  // black hose from the head down the right side to the nozzle
  R(10, 2, 3, 1, "navyD"); R(11, 3, 2, 8, "navyD"); R(10, 10, 2, 3, "navyD"); R(9, 12, 2, 1, "navyD");
  P(11, 3, "stoneD"); P(11, 5, "stoneD"); P(11, 7, "stoneD"); P(11, 9, "stoneD"); P(10, 11, "stoneD");
});

S("fixture-lamp-caged", 1, 1, function(){
  // ceiling plate and a short chain, drawn with its own dark edge because the stamp is not auto-outlined
  R(4, 0, 8, 1, "O"); R(5, 0, 6, 1, "stoneD"); P(5, 0, "stoneM");
  R(7, 1, 2, 2, "O"); P(7, 1, "stoneD"); P(8, 2, "stoneD");
  // lamp (the original drawing)
  R(3, 3, 10, 8, "O"); X(3, 3); X(12, 3); X(3, 10); X(12, 10);
  R(4, 4, 8, 6, "stoneM"); R(4, 4, 8, 1, "stoneL");
  R(5, 5, 6, 4, "gold"); R(10, 5, 1, 4, "goldD"); P(5, 5, "paper");
  R(7, 5, 1, 4, "stoneD"); R(9, 5, 1, 4, "stoneD"); R(5, 7, 6, 1, "stoneD");
  DI(2, 11, 12, 1, "gold", 0); DI(3, 12, 10, 1, "gold", 1); DI(5, 13, 6, 1, "gold", 0);
}, {outline:false});
