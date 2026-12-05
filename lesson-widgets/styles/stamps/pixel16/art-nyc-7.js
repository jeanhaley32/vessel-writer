// NYC 1998, the car set: every body is drawn in one box so cars on the same street agree in scale.
// Along an avenue (nose up) a car is 2 x 3 tiles (32 x 48 px); along a street (nose right) 3 x 2 (48 x 32). A truck is a tile longer.
// Bodies: sedan, suv, van, truck, bug. Colours are palette pairs [body, shade]. The cab (street-taxi, street-taxi-h) stays as it was.

var CAR_COLOURS = { teal: ["teal", "tealD"], red: ["red", "redD"], navy: ["navy", "navyD"], white: ["paper", "stoneL"], grey: ["stoneL", "stoneM"],
  green: ["grassM", "grassD"], gold: ["gold", "goldD"], brown: ["woodM", "woodD"] };

// A body seen from above, nose up, in a w x h pixel box. Returns the drawer.
function carUp(shape, col){
  var body = CAR_COLOURS[col][0], shade = CAR_COLOURS[col][1];
  return function(){
    var W = 32, L = shape === "truck" ? 64 : 48, top = 4, bot = L - 4, x0 = 4, x1 = 28;
    if (shape === "bug"){ top = 10; bot = L - 10; x0 = 6; x1 = 26; }
    if (shape === "suv"){ x0 = 3; x1 = 29; }
    var w = x1 - x0;
    R(x0, top, w, bot - top, body); R(x1 - 2, top, 2, bot - top, shade); R(x0, bot - 2, w, 2, shade);
    X(x0, top); X(x1 - 1, top); X(x0, bot - 1); X(x1 - 1, bot - 1);                        // rounded corners
    if (shape === "bug"){ X(x0 + 1, top); X(x1 - 2, top); X(x0, top + 1); X(x1 - 1, top + 1); X(x0 + 1, bot - 1); X(x1 - 2, bot - 1); X(x0, bot - 2); X(x1 - 1, bot - 2); }
    R(x0 + 1, top - 2, w - 2, 2, "stoneM"); R(x0 + 1, bot, w - 2, 2, "stoneM");            // bumpers
    var ty = [top + 4, bot - 12];                                                           // tyres
    if (shape === "truck") ty = [top + 6, bot - 14];
    ty.forEach(function(y){ R(x0 - 3, y, 3, 8, "navyD"); R(x1, y, 3, 8, "navyD"); R(x0 - 2, y + 3, 1, 2, "stoneM"); R(x1 + 1, y + 3, 1, 2, "stoneM"); });
    var glass = "navyD";
    if (shape === "sedan"){
      R(x0 + 2, top + 7, w - 4, 6, glass); R(x0 + 4, top + 14, w - 8, 12, shade); R(x0 + 5, top + 15, w - 10, 10, body);
      R(x0 + 2, bot - 13, w - 4, 4, glass);
      R(x0 + 1, top + 8, 1, 10, glass); R(x1 - 2, top + 8, 1, 10, glass);
    } else if (shape === "suv"){
      R(x0 + 2, top + 6, w - 4, 6, glass); R(x0 + 3, top + 13, w - 6, 20, shade); R(x0 + 4, top + 14, w - 8, 18, body);
      R(x0 + 5, top + 15, 2, 16, "stoneM"); R(x1 - 7, top + 15, 2, 16, "stoneM");            // roof rails
      R(x0 + 2, bot - 9, w - 4, 4, glass); R(x0 + 1, top + 7, 1, 24, glass); R(x1 - 2, top + 7, 1, 24, glass);
      R(x1 - 6, bot - 4, 4, 3, "navyD");                                                   // spare wheel on the tailgate
    } else if (shape === "van"){
      R(x0 + 2, top + 3, w - 4, 6, glass); R(x0 + 3, top + 10, w - 6, 26, shade); R(x0 + 4, top + 11, w - 8, 24, body);
      R(x0 + 1, top + 4, 1, 8, glass); R(x1 - 2, top + 4, 1, 8, glass);
      R(x0 + 2, bot - 8, w - 4, 3, glass); R(x0 + 6, top + 20, w - 12, 1, shade);
    } else if (shape === "truck"){
      R(x0 + 2, top + 3, w - 4, 6, glass); R(x0 + 1, top + 10, w - 2, 2, "O");              // the cab, then the box
      R(x0, top + 12, w, bot - top - 12, "paper"); R(x0, top + 12, w, 1, "stoneL"); R(x1 - 2, top + 12, 2, bot - top - 12, "stoneL"); R(x0, bot - 2, w, 2, "stoneM");
      R(x0 + 3, top + 22, w - 6, 1, "stoneL"); R(x0 + 3, top + 34, w - 6, 1, "stoneL"); R(x0 + 6, top + 26, w - 12, 6, "red");
      R(x0 + 1, top + 4, 1, 6, glass); R(x1 - 2, top + 4, 1, 6, glass);
    } else if (shape === "bug"){
      R(x0 + 2, top + 6, w - 4, 5, glass); R(x0 + 3, top + 12, w - 6, 10, shade); R(x0 + 4, top + 13, w - 8, 8, body);
      R(x0 + 2, bot - 9, w - 4, 4, glass); R(x0 + 5, top + 2, 2, 2, "paper"); R(x1 - 7, top + 2, 2, 2, "paper");
    }
    if (shape !== "truck"){ R(x0 + 2, top, 4, 2, "paper"); R(x1 - 6, top, 4, 2, "paper"); R(x0 + 2, bot - 2, 4, 2, "red"); R(x1 - 6, bot - 2, 4, 2, "red"); }
    else { R(x0 + 2, top, 4, 2, "paper"); R(x1 - 6, top, 4, 2, "paper"); R(x0 + 2, bot - 2, 4, 2, "red"); R(x1 - 6, bot - 2, 4, 2, "red"); }
  };
}

// The same body side-on, nose to the right, in a 48 x 32 box (64 x 32 for the truck).
function carSide(shape, col){
  var body = CAR_COLOURS[col][0], shade = CAR_COLOURS[col][1];
  return function(){
    var L = shape === "truck" ? 64 : 48, x0 = 2, x1 = L - 2, base = 24, roofY = 8, glass = "navyD";
    if (shape === "bug"){ x0 = 8; x1 = L - 8; }
    var w = x1 - x0;
    R(x0, 12, w, base - 12, body); R(x0, base - 2, w, 2, shade); X(x0, 12); X(x1 - 1, 12); X(x0, base - 1); X(x1 - 1, base - 1);
    if (shape === "sedan"){
      R(x0 + 10, roofY - 2, w - 20, 7, body); R(x0 + 12, roofY, 8, 5, glass); R(x0 + 22, roofY, 8, 5, glass); P(x0 + 13, roofY + 1, "waterL");
      R(x0 + 8, 11, 2, 2, body); R(x0 + 10, roofY - 2, w - 20, 1, shade);
    } else if (shape === "suv"){
      R(x0 + 6, roofY - 4, w - 10, 9, body); R(x0 + 8, roofY - 2, 9, 6, glass); R(x0 + 19, roofY - 2, 8, 6, glass); R(x0 + 29, roofY - 2, 8, 6, glass);
      R(x0 + 8, roofY - 5, w - 14, 1, "stoneM"); P(x0 + 13, roofY - 1, "waterL");
      R(x0 + 1, 14, 3, 6, "navyD");                                                        // spare on the back
    } else if (shape === "van"){
      R(x0 + 2, roofY - 5, w - 4, 10, body); R(x0 + 2, roofY - 5, w - 4, 1, shade);
      R(x1 - 12, roofY - 3, 9, 7, glass); R(x0 + 4, roofY - 2, 10, 5, glass); R(x0 + 16, roofY - 2, 10, 5, glass); P(x1 - 11, roofY - 2, "waterL");
    } else if (shape === "truck"){
      R(x1 - 16, roofY - 4, 14, 9, body); R(x1 - 12, roofY - 2, 9, 6, glass); P(x1 - 11, roofY - 1, "waterL");   // the cab
      R(x0, roofY - 7, w - 18, 20, "paper"); R(x0, roofY - 7, w - 18, 1, "stoneL"); R(x0, roofY + 12, w - 18, 1, "stoneM");
      R(x0 + 4, roofY + 1, w - 26, 6, "red"); R(x0 + w - 19, roofY - 7, 1, 20, "stoneM");
    } else if (shape === "bug"){
      R(x0 + 6, roofY, w - 12, 5, body); R(x0 + 8, roofY - 2, w - 16, 3, body); X(x0 + 8, roofY - 2); X(x1 - 9, roofY - 2);
      R(x0 + 9, roofY, 7, 5, glass); R(x0 + 17, roofY, 7, 5, glass); P(x0 + 10, roofY + 1, "waterL");
    }
    for (var x = x0 + 3; x < x1 - 3; x += 6) R(x, base - 6, 3, 1, shade);                  // the body crease
    var wheels = shape === "truck" ? [x0 + 8, x1 - 8] : [x0 + 9, x1 - 9];
    wheels.forEach(function(cx){ for (var y = -4; y <= 4; y++) for (var dx = -4; dx <= 4; dx++) if (dx * dx + y * y <= 17) P(cx + dx, base + y - 1, "navyD"); P(cx, base - 1, "stoneM"); P(cx - 1, base - 2, "stoneL"); });
    R(x1 - 2, 15, 2, 4, "gold"); R(x0, 15, 2, 4, "red");                                    // head and tail lights
  };
}

[["sedan", "teal"], ["sedan", "red"], ["sedan", "navy"], ["sedan", "brown"], ["suv", "navy"], ["suv", "green"], ["van", "white"], ["van", "grey"],
 ["truck", "white"], ["bug", "gold"], ["bug", "red"]].forEach(function(p){
  var shape = p[0], col = p[1], len = shape === "truck" ? 4 : 3;
  S("street-" + shape + "-" + col + "-v", 2, len, carUp(shape, col));
  S("street-" + shape + "-" + col + "-h", len, 2, carSide(shape, col));
});
