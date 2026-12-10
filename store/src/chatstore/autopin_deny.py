"""Sensitive personal facts that are never pinned automatically (docs/plans/pins.md, decided 2026-12-10 as a default, C-202).

A date of birth, a national id, passport or social security number, a bank or card number, a password or secret word, and a health condition are not made into a
pin by the code rules or by the model observer, even when the sentence is a clear lasting fact ("My date of birth is 4 May 1990"). The person can still pin such a
line by hand with /pin. This is a deny list on top of `autopin_rules.sensitive` (which catches secret SHAPES): it catches the SUBJECT, whatever the value looks like.
"""

from __future__ import annotations

import re

from .autopin_rules import health_related

_PERSONAL = re.compile(
    r"\b(?:date of birth|birth ?date|birthday|d\.?o\.?b|(?:i was|i'm|i am|was) born|born (?:on|in|at)|place of birth|"
    r"national id|national identity|id (?:number|no|card)|identity (?:number|card)|ghana card|passport|ssn|social security|tax (?:id|number)|tin number|driver'?s licen[cs]e|"
    r"bank account|account (?:number|no|num)|card (?:number|no|num)|credit card|debit card|iban|sort code|routing number|cvv|"
    r"passwords?|passcode|passphrase|secret (?:word|answer|question)|pin (?:code|number))\b", re.I)


def personal_fact(text: str) -> bool:
    """Does the sentence state a date of birth, an identity or passport number, a bank or card number, or a password or secret word?"""
    return bool(_PERSONAL.search(text))


def denied(text: str) -> bool:
    """Never auto-pinned: a personal fact (above) or a health condition."""
    return personal_fact(text) or health_related(text)
