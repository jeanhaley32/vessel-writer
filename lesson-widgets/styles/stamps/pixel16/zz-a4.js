/* a4: boat-rowing redrawn (rowing boat afloat) and boat-rowing-dry (the same boat resting on trestles on the bank). */

/* A clinker rowing boat in side view from slightly above: stern post on the left, stem curling up on the right,
   a painted hull with a red stripe, three thwarts across the open top. dy lifts the whole hull. */
function rowingBoat(dy){
  const rows = [
    "............................L...",
    "..L........................LL...",
    "..LLMMMMMMMMMMMMMMMMMMMMMMLLM...",
    ".LLDDDDDDDDDDDDDDDDDDDDDDDDDMM..",
    ".LLDMMMDDDDMMMDDDDDMMMDDDDDDMM..",
    "LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL.",
    ".ppppppppppppppppppppppppppppp..",
    "..rrrrrrrrrrrrrrrrrrrrrrrrrrr...",
    "...sssssssssssssssssssssss.....",
    ".....SSSSSSSSSSSSSSSSSSS........"
  ];
  const key = { L: "woodL", M: "woodM", D: "woodD", p: "paper", r: "red", s: "stoneL", S: "stoneM" };
  rows.forEach(function(row, j){
    for (let i = 0; i < row.length; i++) if (row[i] !== ".") P(i, 2 + j + dy, key[row[i]]);
  });
}

S("boat-rowing", 2, 1, function(a){
  const d = a.frame;
  R(2, 12, 28, 1, "navy"); R(1, 13, 30, 2, "waterM");
  R(2 + d, 14, 4, 1, "waterL"); R(24 - d, 13, 4, 1, "waterL"); R(12 + d * 2, 14, 3, 1, "waterL");
  rowingBoat(0);
  /* two oars out over the near side, red blades flat on the water, foam at the tips */
  [15, 25].forEach(function(ox){
    line(ox, 6, ox - 9, 13, "woodM"); P(ox, 6, "gold");
    R(ox - 13, 13, 5, 1, "red"); R(ox - 13, 14, 5, 1, "redD");
    P(ox - 14 + d, 14, "waterL"); P(ox - 8 - d, 13, "waterL");
  });
  R(6, 12, 20, 1, "navy"); DI(8, 13, 16, 1, "navy", d);
}, {anim:true});

S("boat-rowing-dry", 2, 1, function(){
  /* two trestles: a padded cradle on splayed legs with a crossbar */
  [9, 22].forEach(function(x){
    R(x - 4, 10, 9, 1, "woodL"); R(x - 4, 11, 9, 1, "woodM");
    R(x - 3, 12, 2, 2, "woodL"); R(x + 2, 12, 2, 2, "woodD");
    R(x - 4, 14, 2, 2, "woodM"); R(x + 3, 14, 2, 2, "woodD");
    R(x - 2, 13, 5, 1, "woodM");
  });
  rowingBoat(-2);
  /* an oar laid along the boat, its red blade resting at the bow end */
  R(7, 3, 17, 1, "woodL"); R(22, 2, 4, 2, "red"); R(22, 3, 4, 1, "redD");
});
