"""A keeper that hides nothing, for the tests: it has what it was given in one file."""
import json, sys, time
from pathlib import Path
at = Path(sys.argv[1])
kept, asked = json.loads(at.read_text()) if at.exists() else {}, json.loads(sys.stdin.readline())
name, said = asked.get("name"), {"ok": True}
if asked["do"] == "names":
    said = {"secrets": [{"name": n, "at": k["at"], "for": k["for"]} for n, k in kept.items()]}
elif asked["do"] == "give":
    said = {"values": {n: kept[n]["value"] for n in asked["names"]}} if all(asked["for"] in kept.get(n, {"for": []})["for"] for n in asked["names"]) else {"wrong": "it may not have that"}
elif asked["do"] == "keep":
    if name in kept and not asked["replace"]:
        said = {"wrong": f"there is a secret called {name} already: {asked['value']}"}
    else:
        kept[name] = {"value": asked["value"], "at": time.time(), "for": [*kept.get(name, {"for": []})["for"], asked["for"]]}
elif asked["do"] == "allow":
    kept[name]["for"].append(asked["for"])
else:
    del kept[name]
at.write_text(json.dumps(kept))
print(json.dumps(said))
