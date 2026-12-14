/* a2: a proper Oxford double-decker and a British pillar box. Same ids and sizes as before; these replace the earlier S() blocks. */

S("transport-bus", 3, 1, function(){                   // a double-decker side-on, facing right: red, white roof, cream stripe, navy skirt
  R(1, 1, 45, 13, "red");
  X(1, 1); X(45, 1); X(1, 13); X(45, 13);
  R(2, 1, 43, 1, "stoneL");                               // white roof
  R(1, 13, 45, 1, "navyD"); R(1, 12, 45, 1, "redD"); R(1, 10, 45, 1, "paper");
  R(44, 2, 2, 11, "redD");                                // shaded nose
  // upper deck: a bay every 5 px between red pillars, the front windscreen a lighter blue
  for (var x = 3; x < 40; x += 5){ R(x, 2, 4, 3, "navyD"); P(x, 2, "waterM"); P(x + 1, 2, "waterM"); P(x, 3, "waterM"); }
  R(41, 2, 3, 3, "navy"); R(41, 2, 2, 1, "waterL"); P(41, 3, "waterL");
  // the band between the decks: a cream advert panel and the destination blind
  R(1, 5, 43, 1, "redD");
  R(12, 5, 12, 2, "paper"); R(13, 6, 5, 1, "red"); R(19, 6, 4, 1, "goldD");
  R(32, 5, 9, 2, "O"); R(33, 5, 7, 1, "gold"); R(33, 6, 7, 1, "goldD"); P(35, 6, "gold"); P(37, 6, "gold");
  // lower deck: window bays, the front door with two leaves, the cab window
  [3, 9, 15, 21, 27].forEach(function(x){ R(x, 7, 5, 3, "navyD"); P(x, 7, "waterM"); P(x + 1, 7, "waterM"); P(x, 8, "waterM"); });
  R(33, 7, 3, 3, "navyD"); P(33, 7, "waterM");
  R(37, 7, 4, 5, "O"); R(37, 7, 1, 4, "navy"); R(38, 7, 1, 4, "waterM"); R(40, 7, 1, 4, "navy");
  R(41, 7, 3, 3, "navy"); R(41, 7, 2, 1, "waterL"); P(41, 8, "waterL");
  P(45, 11, "gold"); P(45, 12, "goldD"); P(1, 11, "red"); P(1, 12, "redD");
  // wheels: a dark arch, a round tyre, a grey hub
  [9, 32].forEach(function(cx){
    R(cx - 4, 10, 8, 4, "O");
    R(cx - 2, 11, 4, 1, "navyD"); R(cx - 3, 12, 6, 2, "navyD"); R(cx - 2, 14, 4, 1, "navyD");
    R(cx - 1, 12, 2, 2, "stoneM"); P(cx - 1, 12, "stoneL");
  });
});

S("street-postbox", 1, 1, function(){                  // a Victorian pillar box: domed cap, slot, gold cipher, black base band
  R(6, 1, 3, 1, "red"); R(9, 1, 1, 1, "redD");
  R(5, 2, 6, 1, "red"); R(10, 2, 1, 1, "redD");
  R(4, 3, 8, 1, "red"); R(10, 3, 2, 1, "redD"); P(5, 2, "stoneL");
  R(3, 4, 10, 1, "redD"); R(3, 4, 6, 1, "red");                  // the cap's overhanging lip
  R(3, 5, 10, 1, "redD");
  R(4, 6, 8, 7, "red"); R(10, 6, 2, 7, "redD"); DI(9, 6, 1, 7, "redD", 0); 
  R(5, 7, 5, 1, "O"); R(5, 8, 4, 1, "redD");                     // the posting slot, its lip below
  P(6, 9, "gold"); P(8, 9, "gold"); R(5, 10, 5, 1, "gold"); P(5, 11, "gold"); R(6, 11, 3, 1, "goldD"); P(9, 11, "gold"); // the royal cipher, a crown over the initials
  R(4, 12, 8, 1, "O"); R(4, 13, 8, 1, "navyD");                  // black base band
  R(3, 14, 10, 1, "stoneM"); R(3, 14, 2, 1, "stoneL"); R(11, 14, 2, 1, "stoneD");
});
