"""A figure as one Typst file that compiles without the writer (GET /api/export?path=...&standalone=1): the house
helpers, the kits the figure names, then the figure's own text. With no colours given, house.typ draws in the
light theme's."""
from __future__ import annotations

from . import typst_figures as tf
from . import typst_kits as kits


def _header() -> str:
    packages = ", ".join(f"@preview/{name}:{version}" for name, version in sorted(tf.ALLOWED))
    return (f"// A figure from the writer, on its own: typst compile this-file.typ\n"
            f"// Made for Typst {tf.VERSION} with {packages}.\n")


def _kits(source: str) -> str:
    """Each named kit as content flow() can read, and a flow() that has them."""
    texts = {name: text for name in kits.named_in(source) or [] if (text := kits.text(name)) is not None}
    if not texts:
        return ""
    blocks = "".join(f"#let _the-kit-{i} = [\n{text.rstrip()}\n]\n" for i, text in enumerate(texts.values(), 1))
    offered = "".join(f"{kits.quoted(name)}: _the-kit-{i}, " for i, name in enumerate(texts, 1))
    known = "".join(f"{kits.quoted(name)}, " for name in texts)
    return f"{blocks}#let flow = flow.with(known: ({known}), kits: ({offered}))\n\n"


def standalone(source: str) -> str:
    return f"{_header()}\n{tf.HOUSE.rstrip()}\n\n#show: house\n\n// --- the figure ---\n{_kits(source)}{source}"
