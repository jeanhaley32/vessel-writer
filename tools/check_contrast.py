"""Check every theme's structure colours against WCAG 2.2 on that theme's paper.

Text roles (heading, link, code, quote, ink-soft) need 4.5:1 (SC 1.4.3); diagram hues are
borders and strokes and need 3:1 (SC 1.4.11). Exits 1 if any pair falls short.

    python3 tools/check_contrast.py [static/tokens.css]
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
        tokens = dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6})", body))
        name = re.search(r'data-theme="(\w+)"', selector)
        yield (name.group(1) if name else ("system-dark" if "not(" in selector else "light")), tokens


def main(path):
    failures = 0
    for name, tokens in themes(open(path).read()):
        for role, need in [(r, 4.5) for r in TEXT] + [(r, 3.0) for r in GRAPHIC]:
            if role not in tokens:
                print(f"{name:12} {role:9} missing")
                failures += 1
                continue
            got = ratio(tokens[role], tokens["paper"])
            if got < need:
                print(f"{name:12} {role:9} {tokens[role]} {got:.2f} < {need}")
                failures += 1
    print("all pass" if not failures else f"{failures} below threshold")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "static/tokens.css"))
