"""Check every theme's structure colours against WCAG 2.2 on that theme's paper.

Text roles (heading, link, code, quote, ink-soft) need 4.5:1 (SC 1.4.3); diagram hues are
borders and strokes and need 3:1 (SC 1.4.11). The sidebar text must also read on --side, and
the two surfaces that restate a palette are checked as the page composes them: wren's
(static/wren/m12-type.css, over tokens.css) and a theme's own #sidebar block. Exits 1 if any
pair falls short.

    python3 tools/check_contrast.py [static/tokens.css [static/wren/m12-type.css]]
"""
import re
import sys

TEXT = ("ink", "ink-soft", "heading", "link", "code", "quote")
GRAPHIC = tuple(f"dia-{i}" for i in range(1, 7))


def luminance(hex_colour):
    channels = [int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def ratio(a, b):
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def themes(css):
    for selector, body in re.findall(r"(:root[^{]*)\{([^{}]*--paper[^{}]*)\}", css):
        if "#sidebar" in selector:
            continue
        tokens = dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6})", body))
        name = re.search(r'data-theme="(\w+)"', selector)
        yield (name.group(1) if name else ("system-dark" if "not(" in selector else "light")), tokens


def blocks(css, scope):
    """{theme: tokens} for every `<root>[data-theme="x"] <scope> { ... }` block; light is the un-stamped one."""
    out = {}
    for selector, body in re.findall(r"([^{}]*" + re.escape(scope) + r")\s*\{([^{}]*)\}", css):
        tokens = dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6})", body))
        for part in selector.split(","):
            name = re.search(r'data-theme="(\w+)"', part)
            if name:
                out.setdefault(name.group(1), {}).update(tokens)
            elif ":not([data-theme])" in part and "prefers-color-scheme" not in selector:
                out.setdefault("light", {}).update(tokens)
    return out


SIDE_TEXT = ("ink", "ink-2", "ink-soft")


def check(name, tokens, pairs):
    failures = 0
    for role, ground, need in pairs:
        if role not in tokens or ground not in tokens:
            continue
        got = ratio(tokens[role], tokens[ground])
        if got < need:
            print(f"{name:20} {role:9} {tokens[role]} on {ground} {tokens[ground]} {got:.2f} < {need}")
            failures += 1
    return failures


def main(path, wren_path=None):
    failures = 0
    css = open(path).read()
    base = dict(themes(css))
    sidebars = blocks(css, "#sidebar")
    for name, tokens in base.items():
        for role, need in [(r, 4.5) for r in TEXT] + [(r, 3.0) for r in GRAPHIC]:
            if role not in tokens:
                print(f"{name:12} {role:9} missing")
                failures += 1
                continue
            got = ratio(tokens[role], tokens["paper"])
            if got < need:
                print(f"{name:12} {role:9} {tokens[role]} {got:.2f} < {need}")
                failures += 1
        failures += check(name + " side", tokens, [(r, "side", 4.5) for r in SIDE_TEXT])
    wren = blocks(open(wren_path).read(), "body.wren") if wren_path else {}
    for name, tokens in base.items():
        page = {**tokens, **wren.get(name, {})}
        if name in wren:
            failures += check(name + " wren", page, [(r, g, 4.5) for r in SIDE_TEXT for g in ("paper", "side")])
        if name in sidebars:   # the sidebar restates its own ground, and every text colour on it must come with it
            side = {**page, **sidebars[name]}
            missing = [r for r in SIDE_TEXT if r not in sidebars[name]]
            if missing:
                print(f"{name + ' #sidebar':20} restates the ground but not {', '.join(missing)}")
                failures += 1
            failures += check(name + " #sidebar", side, [(r, g, 4.5) for r in SIDE_TEXT for g in ("side", "paper")])
    print("all pass" if not failures else f"{failures} below threshold")
    return 1 if failures else 0


if __name__ == "__main__":
    args = sys.argv[1:] or ["static/tokens.css", "static/wren/m12-type.css"]
    sys.exit(main(*args))
