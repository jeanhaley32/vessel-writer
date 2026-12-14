S("street-grate-drain", 1, 1, function(){
  // stone gutter slab, lit on the top and left edges
  R(0, 2, 16, 12, "stoneM"); R(0, 2, 16, 1, "stoneL"); R(0, 13, 16, 1, "stoneD");
  R(0, 3, 1, 10, "stoneL"); R(15, 3, 1, 10, "stoneD");
  P(3, 3, "stoneL"); P(13, 12, "stoneD"); P(14, 4, "stoneD");
  // cast-iron frame set into the slab
  R(1, 3, 14, 10, "stoneD"); R(1, 3, 14, 1, "stoneM"); R(1, 3, 1, 10, "stoneM");
  // dark pit under the bars
  R(2, 4, 12, 8, "O");
  // four fat bars with a lit left edge, a slot of dark water between each
  for (let b = 0; b < 4; b++){
    const x = 2 + b * 3;
    R(x, 4, 2, 8, "stoneD"); R(x, 4, 1, 8, "stoneM");
  }
  // cross rib
  R(2, 7, 12, 2, "stoneD"); R(2, 7, 12, 1, "stoneM");
  // wet gleam in the slots
  P(4, 10, "waterM"); P(7, 10, "waterM"); P(10, 11, "waterM");
  // rust where the water splashes
  P(5, 5, "woodM"); P(8, 10, "woodM"); P(11, 6, "woodM");
}, {outline:false});

S("tech-cable-reel", 1, 1, function(){
  // timber cable drum standing on its lower flange: top flange with axle hole, wound black cable between, lower flange, loose end on the ground
  R(3, 1, 8, 1, "woodL"); R(2, 2, 10, 1, "woodL"); R(1, 3, 12, 1, "woodL");
  P(6, 2, "stoneD"); P(7, 2, "stoneM");                              // axle bolt
  R(1, 4, 12, 2, "woodM"); R(1, 4, 12, 1, "woodL"); R(12, 4, 1, 2, "woodD"); R(1, 5, 12, 1, "woodD");
  P(4, 4, "woodD"); P(4, 5, "woodD"); P(9, 4, "woodD"); P(9, 5, "woodD");
  R(7, 3, 6, 1, "woodM"); P(2, 3, "woodM");
  // the coil between the flanges: orange cable, one turn per row, glossy on the left and shaded on the right
  for (let i = 0; i < 5; i++){
    const y = 6 + i;
    if (i & 1){ R(3, y, 8, 1, "goldD"); R(8, y, 3, 1, "woodM"); }
    else { R(3, y, 8, 1, "gold"); R(8, y, 3, 1, "goldD"); P(4, y, "paper"); P(3, y, "goldD"); }
  }
  // lower flange, thick and shadowed
  R(1, 11, 12, 2, "woodM"); R(1, 11, 12, 1, "woodL"); R(12, 11, 1, 2, "woodD"); R(1, 12, 12, 1, "woodD");
  P(4, 11, "woodD"); P(4, 12, "woodD"); P(9, 11, "woodD"); P(9, 12, "woodD");
  R(2, 13, 11, 1, "stoneD");
  // cable end leaves the coil, drops over the flange and curls along the ground
  R(11, 8, 2, 1, "gold"); R(13, 9, 1, 2, "gold"); R(14, 11, 1, 3, "goldD"); P(14, 11, "gold");
  R(11, 14, 4, 1, "goldD"); R(9, 14, 2, 1, "gold"); R(12, 13, 2, 1, "gold"); R(7, 14, 2, 1, "goldD"); P(6, 14, "stoneL"); P(6, 15, "stoneM");
});

S("fixture-window", 1, 1, function(){
  // painted sash window seen face on: frame, two sashes of four panes, glazing bars, stone sill
  R(1, 0, 14, 14, "paper"); R(14, 0, 1, 14, "stoneM"); R(1, 13, 14, 1, "stoneM"); R(1, 0, 14, 1, "stoneM");
  R(1, 0, 1, 13, "paper");
  // panes: each pane lit top-left, shadowed bottom-right
  const cols = [[2, 5], [9, 5]], rows = [[1, 2], [4, 2], [8, 2], [11, 2]];
  for (const [px, pw] of cols) for (const [py, ph] of rows){
    R(px, py, pw, ph, "waterM");
    R(px, py, 3, 1, "waterL");
    P(px, py + 1, "waterL");
  }
  for (const py of [1, 8]){ P(3, py, "paper"); P(2, py + 1, "paper"); P(10, py, "paper"); P(9, py + 1, "paper"); }
  // central bar: lit left, shaded right
  R(7, 1, 2, 5, "paper"); P(8, 1, "stoneL"); R(8, 2, 1, 4, "stoneL");
  R(7, 8, 2, 5, "paper"); R(8, 8, 1, 5, "stoneL");
  // horizontal bars
  R(2, 3, 5, 1, "paper"); R(9, 3, 5, 1, "paper"); R(2, 10, 5, 1, "paper"); R(9, 10, 5, 1, "paper");
  R(9, 3, 5, 1, "paper");
  // meeting rail with its brass catch, shadow beneath
  R(2, 6, 12, 2, "paper"); R(2, 7, 12, 1, "stoneL"); P(7, 6, "gold"); P(8, 6, "goldD");
  // projecting stone sill with a shadow under it
  R(0, 14, 16, 1, "stoneL"); R(0, 15, 16, 1, "stoneD"); P(15, 14, "stoneM");
});
