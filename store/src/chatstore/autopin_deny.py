"""Sensitive personal facts that are never pinned automatically (docs/plans/pins.md, decided 2026-12-10 as a default, C-202).

A date of birth, a national id, passport or social security number, a PIN, a bank or card number, a password or secret or code word, and a health condition or
medicine are not made into a pin by the code rules or by the model observer, even when the sentence is a clear lasting fact ("My date of birth is 4 May 1990"),
and the model is never shown them. The person can still pin such a line by hand with /pin. This is a deny list on top of `autopin_rules.sensitive` (which catches
secret SHAPES): it catches the SUBJECT, whatever the value looks like.

A word alone is not enough ("Never store passwords in plain text", "Always run flutter doctor", "the clinic app" are work sentences): each rule needs a personal
subject (my, your, his, her, their, I) or a label that is followed by its value ("SSN: ...", "the code word is ...").
Health words live in `autopin_rules` (one list, also used to keep health text from an outside writer).
"""

from __future__ import annotations

import re

from .autopin_rules import health_related

_OWNER = r"(?:my|your|his|her|their)"
_NEAR = rf"\b{_OWNER}\b(?:\W+\w+){{0,3}}?\W+"  # "my passport", "your old bank account", "her passport number"
_IS = r"\s*(?::|=|\b(?:is|was)\b)"  # a label followed by its value
_PERSONAL = re.compile("|".join([
    rf"{_NEAR}(?:date[- ]of[- ]birth|birth ?date|birthday|passwords?|pass ?word|passcode|passphrase|(?:code|safe|secret) ?words?|pin|"
    r"national id|national identity|id (?:number|no|card)|identity (?:number|card)|ghana card|passport|ssn|social security|tax (?:id|number)|tin number|driver'?s licen[cs]e|"
    r"bank account|account (?:number|no|num)|card (?:number|no|num)|credit card|debit card|iban|sort code|routing number|cvv)\b",
    rf"\b(?:date[- ]of[- ]birth|birth ?date|passwords?|passcode|passphrase|(?:code|safe|pass|secret) ?words?(?: (?:for|of|to) (?:the |my |our )?\w+)?|pin|"
    rf"national id|id number|passport(?: (?:number|no))?|ssn|tax id|ghana card(?: number)?|account number|card number|iban|cvv|sort code|routing number){_IS}",
    r"\bd\.?o\.?b\b\s*[:=\-]?\s*\d",
    r"\b(?:i was|i'm|i am) born\b|\bborn (?:on|in) \d",
]), re.I)
_MEDICAL = re.compile(r"\b(?:i take|i'm taking|i am taking|i'm on|i am on)\b", re.I)  # "I take lamotrigine every morning": no word list of medicines is ever complete
_MEDICAL_WIDE = re.compile(r"\b(?:i (?:take|use|see)|i'm taking|i am taking|i'm on|i am on|my (?:doctor|therapist|counsel\w*|psychiatrist|psychologist|dentist|gp|nurse))\b", re.I)
_TOOLS = r"python|node(?:js)?|java(?:script)?|typescript|rust|golang|git(?:hub)?|npm|yarn|pnpm|docker|vim|neovim|emacs|vscode|bash|zsh|linux|ruby|php|swift|kotlin|flutter|react|django|fastapi|postgres|sql|make|cargo|pip|uv"
_CODE_LIKE = re.compile(rf"\d+\.\d+|[/\\`]|\b\w+\.(?:py|js|ts|tsx|json|ya?ml|md|sh|go|rs|java|rb|php|txt|toml|lock|html|css|cpp|h)\b|\b(?:{_TOOLS})\b", re.I)


def personal_fact(text: str) -> bool:
    """Does the sentence state somebody's date of birth, identity, passport, PIN, bank or card number, password, or secret or code word?"""
    return bool(_PERSONAL.search(text))


def _medical(text: str, pattern: re.Pattern[str]) -> bool:
    return bool(pattern.search(text)) and not _CODE_LIKE.search(text)


def denied(text: str) -> bool:
    """Never auto-pinned, and never shown to a model: a personal fact (above), a health condition or medicine, or "I take / I'm on ..." with nothing code-like in it."""
    return personal_fact(text) or health_related(text) or _medical(text, _MEDICAL)


def outside_unsafe(text: str) -> bool:
    """Never sent to an OUTSIDE writer (claude, codex): everything `denied` covers, and also "I use / I see ..." and "my doctor ..." with nothing code-like in it
    (so "I take the bus" is dropped too: harmless, but a word list of medicines can never be complete)."""
    return denied(text) or _medical(text, _MEDICAL_WIDE)
