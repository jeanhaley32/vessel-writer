#!/usr/bin/env python3
"""Zips this folder into a .vsix, which is how VS Code takes an extension that is not in its gallery.

    python3 pack.py /tmp/writer-tour.vsix
"""
import json
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import quoteattr

HERE = Path(__file__).resolve().parent
FILES = ["package.json", "extension.js", "README.md", *sorted(f"src/{p.name}" for p in (HERE / "src").glob("*.js"))]

TYPES = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/>
<Default Extension="md" ContentType="text/markdown"/><Default Extension="vsixmanifest" ContentType="text/xml"/>
</Types>"""

MANIFEST = """<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata><Identity Language="en-US" Id={name} Version={version} Publisher={publisher}/>
<DisplayName>Writer Tour</DisplayName><Description>Guided tours of code changes.</Description></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>"""


def main(out: str) -> None:
    package = json.loads((HERE / "package.json").read_text())
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as vsix:
        vsix.writestr("[Content_Types].xml", TYPES)
        vsix.writestr("extension.vsixmanifest",
                      MANIFEST.format(**{k: quoteattr(package[k]) for k in ("name", "version", "publisher")}))
        for name in FILES:
            vsix.write(HERE / name, f"extension/{name}")
    print(out)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "writer-tour.vsix")
