#!/usr/bin/env python3
"""stampsheet: a contact sheet of every stamp a style has drawn, light and night side by side, on a floor and on grass.

    python3 stampsheet.py pixel16 > ../static/design2/assets/stamps-pixel16.html
"""
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
KITS = {"pixel16": ("pixel16.js", "PIX", 16, "STAMP_ART_PIXEL16")}


def main():
    style = sys.argv[1] if len(sys.argv) > 1 else "pixel16"
    kit, var, native, marker = KITS[style]
    src = (HERE / "styles" / kit).read_text()
    art = HERE / "styles" / "stamps" / style
    src = src.replace(f"/*{marker}*/", "\n".join(f.read_text() for f in sorted(art.glob("*.js"))))
    index = json.loads(pathlib.Path.home().joinpath("vessel-log/notes/writer-mud/stamps/index.json").read_text())
    meta = {k: {"name": v["name"], "w": v["w"], "h": v["h"]} for k, v in index.items()}
    print(f"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Stamps, {style}</title>
<style>body{{font:14px system-ui,sans-serif;margin:16px;background:#e9e4d6;color:#2b1d22}}h1{{font-size:20px}}
.grid{{display:flex;flex-wrap:wrap;gap:10px}}.c{{background:#fff8;border:1px solid #0002;padding:6px;border-radius:4px}}
.c b{{display:block;font-size:12px;margin-bottom:4px}}.r{{display:flex;gap:4px}}canvas{{image-rendering:pixelated;display:block}}
.err{{color:#a00}}</style>
<h1>Stamps, {style}</h1><p id="sum"></p><div class="grid" id="g"></div>
<script>{src}</script>
<script>
var META={json.dumps(meta)}, K={var}, N={native}, Z=4, ids=Object.keys(K.STAMP).sort(), g=document.getElementById("g"), bad=[];
function cell(id){{
  var d=K.STAMP[id], m=META[id]||{{}}, c=document.createElement("div"); c.className="c";
  var t=document.createElement("b"); t.textContent=id+"  "+d.w+"x"+d.h+(m.w&&(m.w!==d.w||m.h!==d.h)?"  CATALOGUE SAYS "+m.w+"x"+m.h:""); c.appendChild(t);
  var row=document.createElement("div"); row.className="r"; c.appendChild(row);
  [["light","floor"],["light","grass"],["dark","floor"],["dark","grass"]].forEach(function(p){{
    K.usePalette(p[0]); var cv=document.createElement("canvas"), w=d.w*N, h=d.h*N; cv.width=w; cv.height=h; cv.style.width=w*Z+"px"; cv.style.height=h*Z+"px";
    var x=cv.getContext("2d"); x.imageSmoothingEnabled=false;
    for(var j=0;j<d.h;j++)for(var i=0;i<d.w;i++)K.drawTile(x,p[1],i*N,j*N,{{variant:(i+j)&1}});
    var im=K.stampImg(id,0); if(im)x.drawImage(im,0,0); else {{t.className="err"; bad.push(id);}}
    row.appendChild(cv);
  }});
  g.appendChild(c);
}}
ids.forEach(cell);
document.getElementById("sum").textContent=ids.length+" stamps drawn"+(bad.length?"; failed to draw: "+bad.join(", "):"");
</script>""")


if __name__ == "__main__":
    main()
