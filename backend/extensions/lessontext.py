"""Checks shared by the lessons modules: bounded strings and identifiers."""
import re

from fastapi import HTTPException

IDENT = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,39}")


def text(value, field: str, cap: int, required: bool = False) -> str:
    if value is None or value == "":
        if required:
            raise HTTPException(400, f"{field} is required")
        return ""
    if not isinstance(value, str):
        raise HTTPException(400, f"{field} must be a string")
    if len(value) > cap:
        raise HTTPException(400, f"{field} is {len(value)} characters; the cap is {cap}")
    return value


def ident(value, field: str) -> str:
    if not isinstance(value, str) or not IDENT.fullmatch(value):
        raise HTTPException(400, f"{field} must be 1-40 letters, digits, - or _, starting with a letter or digit")
    return value
