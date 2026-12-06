"""Lesson questions: what a question is, how an answer is read and marked, and what the page may be told about one.

A question is data in the lesson script (the "questions" object, id to question), asked by a beat ("ask": "id" or
["id", ...]) and marked here, so the right answer never leaves the server until the question is resolved. The shapes are in
docs/lessons-questions.md. This module holds no state; the session's open questions live with the script's own state
(lessonscript), which calls in here.

    {"by": "kessler", "type": "number", "ask": "...", "answer": 7.2, "tolerance": 0.05, "unit": "minutes",
     "working": "...", "hints": ["...", "..."], "tries": 3, "set": ["flag"], "then": [beats], "similar": ["other-id"]}

Tries are unlimited and cost nothing; "tries" is how many wrong ones it takes before the card offers "Explain this".
"""
from __future__ import annotations

import logging
import math
import random
import re
import unicodedata
from typing import NamedTuple

log = logging.getLogger("vessel-writer.lessonquestions")

TYPES = ("choice", "choices", "number", "text")
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}")
PERSON = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,39}")
ASK_CAP = WORKING_CAP = 4000
OPTION_CAP = HINT_CAP = 400
ANSWER_CAP = 300
OPTIONS_MAX, HINTS_MAX, TRIES_MAX, THEN_MAX, ACCEPT_MAX, FLAGS_MAX, SIMILAR_MAX = 8, 8, 10, 8, 20, 12, 8
DEFAULT_TRIES = 3
EPSILON = 1e-9


class Invalid(ValueError):
    """A question that cannot be asked, with what is wrong with it."""


class Refused(Exception):
    """A request the question cannot take as it is now: `status` is the HTTP status it deserves."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class Verdict(NamedTuple):
    correct: bool
    why: str        # for a choice: what the script says about each wrong option picked


# --- validation ---

def _line(raw: dict, field: str, cap: int, required: bool = False) -> str:
    value = raw.get(field)
    if value in (None, "") and not required:
        return ""
    if not isinstance(value, str) or not value.strip() or len(value) > cap:
        raise Invalid(f"{field} must be a text of 1-{cap} characters")
    return value.strip()


def _lines(raw: dict, field: str, cap: int, most: int) -> list[str]:
    value = raw.get(field)
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > most or not all(isinstance(x, str) and x.strip() and len(x) <= cap for x in value):
        raise Invalid(f"{field} must be a list of at most {most} texts of 1-{cap} characters")
    return [x.strip() for x in value]


def _tries(raw: dict) -> int:
    value = raw.get("tries", DEFAULT_TRIES)
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= TRIES_MAX:
        raise Invalid(f"tries must be a whole number from 1 to {TRIES_MAX}")
    return value


def _flags(raw: dict) -> list[str]:
    value = raw.get("set")
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > FLAGS_MAX or not all(isinstance(f, str) and 0 < len(f) <= 80 for f in value):
        raise Invalid(f"set must be a list of at most {FLAGS_MAX} flag names")
    return value


def _beats(raw: dict) -> list[dict]:
    value = raw.get("then")
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > THEN_MAX or not all(isinstance(b, dict) for b in value):
        raise Invalid(f"then must be a list of at most {THEN_MAX} beats")
    return value


def _similar(raw: dict, qid: str, declared) -> list[str]:
    """The questions that stand in for this one once it has been explained. An entry that is not another question of the
    script is logged and ignored."""
    value = raw.get("similar")
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > SIMILAR_MAX:
        raise Invalid(f"similar must be a list of at most {SIMILAR_MAX} question ids")
    keep = []
    for other in value:
        if not isinstance(other, str) or other == qid or (declared is not None and other not in declared):
            log.warning("lesson script: question %r lists %r as similar, which is not another question; ignored", qid, other)
        elif other not in keep:
            keep.append(other)
    return keep


def _person(raw: dict) -> str:
    value = raw.get("by")
    if value is None or value == "":
        return ""
    if not isinstance(value, str) or not PERSON.fullmatch(value):
        raise Invalid("by must be a person's id")
    return value


def _options(raw: dict, kind: str) -> dict:
    options = raw.get("options")
    if not isinstance(options, list) or not 2 <= len(options) <= OPTIONS_MAX:
        raise Invalid(f"options must be a list of 2-{OPTIONS_MAX} options")
    out = []
    for i, o in enumerate(options):
        if not isinstance(o, dict):
            raise Invalid(f"options[{i}] must be an object like {{\"text\": ..., \"correct\": true}}")
        if o.get("correct") not in (None, True, False):
            raise Invalid(f"options[{i}].correct must be true or false")
        out.append({"text": _line(o, "text", OPTION_CAP, required=True), "correct": o.get("correct") is True,
                    "why": _line(o, "why", OPTION_CAP)})
    if len({o["text"] for o in out}) != len(out):
        raise Invalid("each option needs its own text")
    right = sum(o["correct"] for o in out)
    if kind == "choice" and right != 1:
        raise Invalid("a choice question has exactly one correct option")
    if kind == "choices" and not right:
        raise Invalid("a choices question has at least one correct option")
    return {"options": out}


def _number(raw: dict) -> dict:
    answer, tolerance = raw.get("answer"), raw.get("tolerance", 0)
    for name, value in (("answer", answer), ("tolerance", tolerance)):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise Invalid(f"{name} must be a number")
    if tolerance < 0:
        raise Invalid("tolerance must not be negative")
    return {"answer": answer, "tolerance": tolerance, "unit": _line(raw, "unit", 20)}


def _text(raw: dict) -> dict:
    accept = _lines(raw, "accept", ANSWER_CAP, ACCEPT_MAX)
    if not accept:
        raise Invalid("accept must list at least one accepted answer")
    return {"accept": accept}


_BY_TYPE = {"choice": lambda r: _options(r, "choice"), "choices": lambda r: _options(r, "choices"), "number": _number, "text": _text}


def validate(qid, raw, declared=None) -> dict:
    """The question as the rest of the code reads it, with its defaults filled in. Raises Invalid with what is wrong.
    `declared` (the script's questions) lets "similar" be checked against the questions that exist."""
    if not isinstance(qid, str) or not ID.fullmatch(qid):
        raise Invalid("its id must be 1-60 letters, digits, . : _ or -")
    if not isinstance(raw, dict):
        raise Invalid("it must be an object")
    if raw.get("type") not in TYPES:
        raise Invalid(f"type must be one of {', '.join(TYPES)}")
    return {"type": raw["type"], "by": _person(raw), "ask": _line(raw, "ask", ASK_CAP, required=True),
            "working": _line(raw, "working", WORKING_CAP), "hints": _lines(raw, "hints", HINT_CAP, HINTS_MAX),
            "tries": _tries(raw), "set": _flags(raw), "then": _beats(raw), "similar": _similar(raw, qid, declared), **_BY_TYPE[raw["type"]](raw)}


def clean(script: dict) -> dict[str, dict]:
    """The script's questions that can be asked, by id. One that cannot is logged and left out; the lesson goes on without it."""
    declared = script.get("questions")
    if declared is None:
        return {}
    if not isinstance(declared, dict):
        log.warning("lesson script: questions must be an object of id to question")
        return {}
    good = {}
    for qid, raw in declared.items():
        try:
            good[qid] = validate(qid, raw, declared)
        except Invalid as exc:
            log.warning("lesson script: question %r is not opened (%s)", qid, exc)
    return good


# --- what a beat asks ---

def split(beat: dict, declared) -> tuple[dict, list[str]]:
    """A beat without its question references, and the question ids it asks. A beat's "ask" is a list of question ids, or one
    id the script declares; any other "ask" is a person who can be asked anything and stays. dress() has already moved
    the references to "questions" when the same beat also carries that person."""
    ids = [i for i in beat.get("questions") or [] if isinstance(i, str)]
    ask = beat.get("ask")
    refs = [i for i in ask if isinstance(i, str)] if isinstance(ask, list) else [ask] if isinstance(ask, str) and ask in (declared or {}) else None
    plain = {k: v for k, v in beat.items() if k != "questions" and not (refs is not None and k == "ask")}
    return plain, list(dict.fromkeys(ids + (refs or [])))


# --- reading an answer ---

_SPACES = " \u00a0\u2009\u202f"      # a space, no-break space, thin space, narrow no-break space: thousands marks as people type them
_DASHES = "-\u2212\u2013"        # hyphen-minus, minus sign, en dash
# A minus sign is a hyphen or a minus sign not stuck to the word or number before it, or an en dash at the start, after a space or after an opening bracket.
_NUMBER = re.compile(rf"((?<![\w.,])[-\u2212]|(?<![^\s(\[{{])\u2013)?(\d{{1,3}}(?:[{_SPACES}]\d{{3}})+(?:[.,]\d+)?(?!\d)|\d(?:[\d.,]*\d)?|(?<![\d.,])[.,]\d+)")
_SPACE_MARK = re.compile(f"[{_SPACES}]")


def _grouped(digits: str, mark: str) -> bool:
    """Whether digits is a number in thousands groups split by mark: 1,440 and 12,345,678 but not 1,44 or 1234,567."""
    return bool(re.fullmatch(rf"\d{{1,3}}(?:{re.escape(mark)}\d{{3}})+", digits))


def _value(token: str) -> float | None:
    """The number a token such as 7,2, .5 or 1,440.5 stands for, or None when its separators do not add up. A comma is a decimal
    mark only when it cannot be a thousands mark: 7,2 is 7.2 and 1,440 is 1440."""
    token = _SPACE_MARK.sub("", token)
    if token[0] in ".,":
        token = "0" + token
    dots, commas = token.count("."), token.count(",")
    if dots and commas:
        decimal = "." if token.rfind(".") > token.rfind(",") else ","
        whole, _, frac = token.rpartition(decimal)
        thousands = "," if decimal == "." else "."
        if token.count(decimal) != 1 or not frac.isdigit() or not _grouped(whole, thousands):
            return None
        return float(whole.replace(thousands, "") + "." + frac)
    mark = "." if dots else "," if commas else ""
    if not mark:
        return float(token)
    if token.count(mark) > 1:
        return float(token.replace(mark, "")) if _grouped(token, mark) else None
    whole, frac = token.split(mark)
    if mark == "," and len(frac) == 3 and len(whole) <= 3 and whole != "0":
        return float(whole + frac)
    return float(f"{whole}.{frac}")


def _unclear(text: str, found: re.Match) -> bool:
    """Whether the number found is stuck to something that changes what it means: a fraction or a superscript or subscript digit
    (1½, 10²), or a dash that is not its minus sign (T-7)."""
    start, end = found.start(2), found.end(2)
    if not found.group(1) and start and text[start - 1] in _DASHES:
        return True
    near = text[max(start - 1, 0):start] + text[end:end + 1]
    return any(unicodedata.category(c) == "No" for c in near)


def read_number(text) -> float:
    """The number the player wrote, "43.2 minutes", "7,2", "about 7.2 min", "1 440" or "97.5%": one number, with the words and
    units around it ignored. Raises Refused (400, no try counted) when there is no number, its separators are unclear, or
    there is more than one (a fraction, a sum, "43 min 12 s"): nothing is guessed. An actual number passes through."""
    if isinstance(text, bool):
        raise Refused(400, "I could not find a number in that")
    if isinstance(text, (int, float)):
        try:
            value = float(text)
        except OverflowError:
            value = math.inf
        if not math.isfinite(value):
            raise Refused(400, "I could not find a number in that")
        return value
    found = list(_NUMBER.finditer(text)) if isinstance(text, str) else []
    if len(found) > 1 or found and _unclear(text, found[0]):
        raise Refused(400, "Give just the number.")
    try:
        value = _value(found[0].group(2)) if found else None
    except (ValueError, OverflowError):
        value = None
    if value is None or not math.isfinite(value):
        raise Refused(400, "I could not find a number in that")
    return -value if found[0].group(1) else value


def parse_number(text) -> float | None:
    """read_number, with None for an answer it refuses."""
    try:
        return read_number(text)
    except Refused:
        return None


_QUOTES = str.maketrans({"\u2019": "'", "\u2018": "'", "\u201c": '"', "\u201d": '"'})
_EDGE = " `'\""


def norm_text(text: str) -> str:
    """How a typed answer is compared with the accepted ones: Unicode-normalised, lowercased, curly quotes made straight,
    surrounding backticks and quotes and one trailing full stop taken off, spaces collapsed."""
    out = unicodedata.normalize("NFKC", str(text)).translate(_QUOTES).strip(_EDGE)
    if out.endswith("."):
        out = out[:-1].strip(_EDGE)
    return " ".join(out.casefold().split())


def _shown(given) -> str:
    return "; ".join(map(str, given)) if isinstance(given, list) else str(given).strip()


def said(given) -> str:
    """The answer as one line, for the conversation thread."""
    return _shown(given)[:ANSWER_CAP * 2]


def _typed(given):
    if isinstance(given, bool) or not isinstance(given, (str, int, float)):
        raise Refused(400, "answer with a word or a number")
    if isinstance(given, str) and len(given) > ANSWER_CAP:
        raise Refused(400, f"an answer is at most {ANSWER_CAP} characters")
    return given


def _picked(q: dict, given) -> list[dict]:
    names = [given] if isinstance(given, str) else given
    if not isinstance(names, list) or not all(isinstance(n, str) for n in names) or len(names) > OPTIONS_MAX:
        raise Refused(400, "answer with the text of the option you pick")
    by_text = {o["text"]: o for o in q["options"]}
    chosen = list(dict.fromkeys(n.strip() for n in names))
    if not chosen or (q["type"] == "choice" and len(chosen) != 1):
        raise Refused(400, "pick one option" if q["type"] == "choice" else "pick at least one option")
    if any(n not in by_text for n in chosen):
        raise Refused(400, "that is not one of the options")
    return [by_text[n] for n in chosen]


def judge(q: dict, given) -> Verdict:
    """Whether the answer is right. Raises Refused (400) for an answer that is not in a form this question takes, which
    costs no try. A wrong try on a "choice" carries the picked option's why; on "choices" it carries none, so all-or-nothing
    does not turn into feedback per option (result() gives them once the question is resolved)."""
    kind = q["type"]
    if kind == "number":
        value = read_number(_typed(given))
        slack = q["tolerance"] + EPSILON * max(1.0, abs(q["answer"]))
        return Verdict(abs(value - q["answer"]) <= slack, "")
    if kind == "text":
        return Verdict(norm_text(_typed(given)) in {norm_text(a) for a in q["accept"]}, "")
    picked = _picked(q, given)
    wrong = [o for o in picked if not o["correct"]]
    right = {o["text"] for o in q["options"] if o["correct"]}
    why = " ".join(o["why"] for o in wrong if o["why"]) if kind == "choice" else ""
    return Verdict(not wrong and {o["text"] for o in picked} == right, why)


# --- what the page is told ---

def shuffled(session: str, qid: str, texts: list[str]) -> list[str]:
    """The options in an order that is the same for this session and question every time and differs between sessions."""
    rng = random.Random(f"{session}\0{qid}")
    out = list(texts)
    rng.shuffle(out)
    return out


def right_answer(q: dict):
    if q["type"] == "number":
        return q["answer"]
    if q["type"] == "text":
        return q["accept"][0]
    return [o["text"] for o in q["options"] if o["correct"]]


def can_explain(q: dict, rec: dict) -> bool:
    """Whether the card offers "Explain this": enough wrong tries, and the question not yet resolved."""
    return rec["result"] is None and rec["tries"] >= q["tries"]


def result(q: dict, rec: dict) -> dict | None:
    """What a resolved question shows, key included; None while it is unanswered. A question explained is resolved
    without a pass."""
    if rec.get("result") is None:
        return None
    why = " ".join(o["why"] for o in q["options"] if not o["correct"] and o["why"]) if q["type"] == "choices" else rec.get("why")
    return {"correct": rec["result"]["correct"], "explained": bool(rec["result"].get("explained")), "working": q["working"], "answer": right_answer(q), "why": why or None}


def card(session: str, qid: str, q: dict, rec: dict, place: str, position: int, of: int, can_similar: bool = False) -> dict:
    """A question as the page gets it. Nothing here gives the answer away until the question is resolved."""
    return {"id": qid, "by": place or None, "type": q["type"], "ask": q["ask"],
            "options": shuffled(session, qid, [o["text"] for o in q["options"]]) if "options" in q else [],
            "unit": q.get("unit", ""), "tries_used": rec["tries"], "can_explain": can_explain(q, rec), "can_similar": can_similar,
            "hints": q["hints"][:rec["hints"]], "hints_more": rec["hints"] < len(q["hints"]),
            "position": position, "of": of, "result": result(q, rec)}


def guard_terms(q: dict) -> list[str]:
    """Strings no fast reply may contain while the question is unanswered: the number as written, each accepted text, each
    correct option."""
    if q["type"] == "number":
        return list(dict.fromkeys([str(q["answer"]), format(q["answer"], "g")]))
    if q["type"] == "text":
        return list(q["accept"])
    return [o["text"] for o in q["options"] if o["correct"]]
