"""A realistic markdown document of a chosen size, for merge tests and timing."""
import random

WORDS = ("the of and to in is you that it was for on are as with they at be this from have or by one had "
         "not but what all were when we there can an your which their said if do will each about how up out "
         "them then she many some so these would other into has more two like him see time could make than "
         "first been its who now people made over did down only way find use may water long little very "
         "after called just where most know garden river engine letter window morning copper harbour").split()


def sentence(rnd, n=None):
    n = n or rnd.randint(6, 16)
    return " ".join(rnd.choice(WORDS) for _ in range(n)).capitalize() + "."


def document(size, seed=7):
    """Headings, paragraphs of numbered sentences, lists and code fences, about `size` characters.
    Every sentence carries its own number, so each one is unique and can be found again."""
    rnd = random.Random(seed)
    out, total, n = [], 0, 0
    while total < size:
        n += 1
        kind = rnd.random()
        if kind < 0.1:
            block = f"## Section {n}: {sentence(rnd, 4)[:-1]}\n"
        elif kind < 0.25:
            block = "".join(f"- Item {n}.{i}: {sentence(rnd, 8)}\n" for i in range(rnd.randint(3, 6)))
        elif kind < 0.3:
            block = f"```python\nvalue_{n} = compute({n})\nprint(value_{n})\n```\n"
        else:
            block = " ".join(f"[{n}.{i}] {sentence(rnd)}" for i in range(rnd.randint(3, 8))) + "\n"
        out.append(block)
        total += len(block) + 1
    return "\n".join(out)
