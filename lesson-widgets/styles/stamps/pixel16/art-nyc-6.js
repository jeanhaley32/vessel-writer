// NYC 1998, street set two: the subway entrance, buses, a hotel canopy, a loading-bay door, cars parked along an avenue.

S("transport-t-entrance", 2, 1, function(){            // a subway stair into the sidewalk: green railings, a green globe on a post, steps going down
  R(2, 6, 28, 9, "stoneD"); R(4, 7, 24, 7, "O");
  for (var y = 8; y < 14; y += 2) R(4, y, 24, 1, "stoneM");
  R(1, 5, 30, 1, "grassD"); R(1, 5, 1, 10, "grassD"); R(30, 5, 1, 10, "grassD");
  for (var x = 4; x < 30; x += 4) R(x, 5, 1, 3, "grassD");
  R(27, 0, 1, 6, "stoneD"); R(25, 0, 5, 3, "grassL"); R(26, 1, 3, 1, "grassM"); P(26, 0, "paper");
  R(5, 1, 12, 3, "paper"); R(6, 2, 10, 1, "navyD"); R(5, 4, 1, 2, "stoneM"); R(16, 4, 1, 2, "stoneM");
});

S("street-crosswalk-signal", 1, 1, function(){         // a pedestrian signal box on a slim pole, the hand lit red
  R(7, 6, 2, 10, "stoneD"); R(6, 14, 4, 2, "stoneM");
  R(4, 1, 8, 6, "O"); R(5, 2, 6, 4, "navyD"); R(6, 3, 4, 2, "red"); P(7, 3, "redD");
});

S("street-hotel-canopy", 3, 1, function(){             // a hotel canopy: dark green cloth on brass poles, a strip of white lettering
  R(2, 2, 44, 5, "grassD"); R(2, 2, 44, 1, "grassM"); R(2, 7, 44, 1, "O");
  for (var x = 4; x < 44; x += 6) R(x, 7, 3, 1, "grassD");
  R(10, 4, 28, 1, "paper"); for (var x = 11; x < 38; x += 3) P(x, 4, "grassD");
  R(3, 8, 1, 8, "gold"); R(44, 8, 1, 8, "gold"); R(2, 15, 3, 1, "goldD"); R(43, 15, 3, 1, "goldD");
});

S("fixture-roller-door", 3, 1, function(){             // a steel roller shutter over a loading bay, half down
  R(1, 1, 46, 3, "stoneD"); R(1, 4, 46, 9, "stoneM");
  for (var y = 5; y < 13; y += 2) R(1, y, 46, 1, "stoneL");
  R(1, 13, 46, 1, "stoneD"); R(1, 14, 46, 2, "O"); R(20, 7, 8, 3, "gold"); R(21, 8, 6, 1, "O");
});

S("street-bus", 4, 2, function(){                      // a city bus side-on at the car scale: white over blue, a black window band, a route box up front
  R(2, 6, 60, 20, "paper"); R(2, 20, 60, 6, "navy"); R(2, 26, 60, 1, "navyD"); R(2, 6, 60, 1, "stoneL");
  R(4, 9, 56, 8, "O"); for (var x = 6; x < 58; x += 7) R(x, 9, 1, 8, "stoneL");
  R(53, 9, 7, 8, "waterL"); R(54, 11, 5, 2, "waterM"); R(3, 3, 12, 3, "gold"); R(4, 4, 10, 1, "O");
  R(60, 14, 2, 6, "red"); R(2, 14, 2, 6, "paper"); R(20, 18, 24, 1, "navy");
  [12, 52].forEach(function(cx){ for (var y = -4; y <= 4; y++) for (var x = -4; x <= 4; x++) if (x * x + y * y <= 17) P(cx + x, 27 + y, "navyD"); P(cx, 27, "stoneM"); P(cx - 1, 26, "stoneL"); });
});

S("transport-bus", 3, 1, function(){                   // the same bus, a short one
  R(2, 3, 44, 10, "paper"); R(2, 10, 44, 3, "navy"); R(2, 13, 44, 1, "navyD");
  R(4, 5, 40, 4, "O"); for (var x = 6; x < 42; x += 7) R(x, 5, 1, 4, "stoneL");
  R(39, 5, 5, 4, "waterL"); R(3, 2, 10, 2, "gold"); R(4, 2, 8, 1, "O"); R(2, 2, 44, 1, "stoneL"); R(44, 7, 2, 4, "red");
  [9, 37].forEach(function(cx){ for (var y = -2; y <= 2; y++) for (var x = -2; x <= 2; x++) if (x * x + y * y <= 5) P(cx + x, 13 + y, "navyD"); P(cx, 13, "stoneM"); });
});

function sedanV(body, bodyD, shape){                // a car parked along an avenue, nose up, at the cab's scale: 32 x 48
  return function(){
    var top = shape === "van" ? 6 : 8, bot = 44;
    R(4, top, 24, bot - top, body); R(26, top, 2, bot - top, bodyD); R(4, bot - 2, 24, 2, bodyD);
    X(4, top); X(27, top); X(4, bot - 1); X(27, bot - 1);
    R(5, top - 2, 22, 2, "stoneM"); R(5, bot, 22, 2, "stoneM");                            // bumpers
    R(1, top + 4, 3, 8, "navyD"); R(28, top + 4, 3, 8, "navyD"); R(1, bot - 14, 3, 8, "navyD"); R(28, bot - 14, 3, 8, "navyD");   // tyres
    if (shape === "van"){
      R(6, top + 4, 20, 6, "navyD"); P(8, top + 5, "waterL"); P(9, top + 5, "waterL");       // windshield, well forward
      R(5, top + 11, 1, 20, "navyD"); R(26, top + 11, 1, 20, "navyD");                       // long side windows
      R(8, top + 12, 16, 22, bodyD); R(9, top + 13, 14, 20, body);                           // the roof panel
      R(6, bot - 9, 20, 4, "navyD");
    } else if (shape === "wagon"){
      R(6, top + 7, 20, 6, "navyD"); P(8, top + 8, "waterL"); P(9, top + 8, "waterL");
      R(8, top + 14, 16, 16, bodyD); R(9, top + 15, 14, 14, body);
      R(9, top + 16, 2, 12, "stoneM"); R(21, top + 16, 2, 12, "stoneM");                     // roof rack rails
      R(6, bot - 10, 20, 5, "navyD");
    } else {
      R(6, top + 7, 20, 6, "navyD"); P(8, top + 8, "waterL"); P(9, top + 8, "waterL");
      R(8, top + 14, 16, 12, bodyD); R(9, top + 15, 14, 10, body);
      R(6, bot - 13, 20, 4, "navyD");
    }
    for (var y = top + 2; y < bot - 2; y += 4){ R(4, y, 2, 2, bodyD); R(26, y + 2, 2, 2, "navyD"); }
    R(6, top, 4, 2, "paper"); R(22, top, 4, 2, "paper"); R(6, bot - 2, 4, 2, "red"); R(22, bot - 2, 4, 2, "red");
    R(14, top + 2, 4, 1, "stoneL");                                                          // the hood badge line
  };
}
S("street-car-v", 2, 3, sedanV("teal", "tealD", "sedan"));
S("street-car-v-red", 2, 3, sedanV("red", "redD", "wagon"));
S("street-car-v-grey", 2, 3, sedanV("stoneL", "stoneM", "van"));
S("street-car-red", 2, 1, function(){                  // a red sedan side-on
  R(10, 3, 12, 1, "red"); R(9, 4, 14, 1, "red"); R(8, 5, 16, 3, "red");
  R(10, 4, 5, 3, "waterL"); R(16, 4, 6, 3, "waterL"); R(10, 6, 5, 1, "waterM"); R(16, 6, 6, 1, "waterM");
  R(2, 8, 28, 4, "red"); R(2, 11, 28, 1, "redD"); R(2, 12, 28, 1, "navyD");
  R(28, 8, 2, 2, "gold"); R(2, 8, 2, 2, "redD"); R(1, 10, 1, 3, "stoneM"); R(30, 10, 1, 3, "stoneL");
  [8, 24].forEach(function(cx){ for (var y = -3; y <= 3; y++) for (var x = -3; x <= 3; x++) if (x * x + y * y <= 10) P(cx + x, 11 + y, "navyD"); P(cx, 11, "stoneM"); });
});
S("street-van", 3, 1, function(){                      // a white delivery van, double-parked
  R(2, 2, 44, 11, "paper"); R(2, 12, 44, 2, "stoneM"); R(2, 2, 44, 1, "stoneL");
  R(34, 4, 10, 5, "waterL"); R(36, 5, 6, 1, "waterM"); R(4, 4, 26, 6, "stoneL"); R(8, 6, 18, 2, "red");
  R(45, 8, 1, 3, "gold"); R(2, 8, 1, 3, "red");
  [9, 37].forEach(function(cx){ for (var y = -2; y <= 2; y++) for (var x = -2; x <= 2; x++) if (x * x + y * y <= 5) P(cx + x, 13 + y, "navyD"); P(cx, 13, "stoneM"); });
});
