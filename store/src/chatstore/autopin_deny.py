"""Sensitive personal facts that are never pinned automatically (docs/plans/pins.md, decided 2026-12-10 as a default, C-202).

A date of birth, a national id, passport or social security number, a PIN, a bank or card number, a password or secret or code word, and a health condition or
medicine are not made into a pin by the code rules or by the model observer, even when the sentence is a clear lasting fact ("My date of birth is 4 May 1990"),
and the model is never shown them. The person can still pin such a line by hand with /pin. This is a deny list on top of `autopin_rules.sensitive` (which catches
secret SHAPES): it catches the SUBJECT, whatever the value looks like.

denied() is a deny list for PINS: it needs a personal subject (my, your, his, her, their, I) or a label that is followed by its value ("SSN: ...", "the code word
is ..."), so work sentences ("Never store passwords in plain text", "Always run flutter doctor", "I'm on the backend team") still pin.

Nothing here is for outside writers: pin text is never sent to claude or codex at all (pin_observer.py, owner decision 2026-12-10).
"""

from __future__ import annotations

import re

from .autopin_rules import fold_text, health_specific

_OWNER = r"(?:my|your|his|her|their)"
_FAMILY = r"(?:daughter|son|wife|husband|mum|mom|mother|father|dad|partner|friend|brother|sister|child|children|kids?|baby|boss|colleague)"
_NEAR = rf"\b{_OWNER}\b(?:\W+\w+){{0,3}}?\W+"  # "my passport", "your old bank account", "her passport number"
# a label followed by its value: ":" "=" "is" "est" "ist", "-" or "#" before 3+ digits, or a space before 4+ digits ("PIN 4821", "PIN - 4821"), so "pin 13" and "pin 2fa" are code
_IS = r"(?:\s*[:=]\s*|\s+(?:is|was|est|ist)\s+|\s*[#\-–]\s*(?=\S*\d{3})|\s+(?=#?\d{3,}|\d(?: \d){3}))"
_LABELS = (r"date[- ]of[- ]birth|birth ?date|birthday|d\.?o\.?b\.?|passwords?|passwort|passcode|passphrase|(?:code|safe|pass|secret) ?words?(?: (?:for|of|to) (?:the |my |our )?\w+)?|"
           r"pin[- ]?code|pin|p\.i\.n\.?|p i n|p[1l]n|(?:safe|alarm|door|gate|access|unlock) code|security (?:answer|code|question)|maiden name|"
           r"national id|id (?:card )?(?:number|no\.?)|passport(?: (?:number|no\.?))?|s\.?s\.?n\.?|social(?:[ .-]?security)?(?: (?:number|no))?|tax id|tin(?: number)?|nhis(?: number)?|"
           r"ghana card(?: number)?|account (?:number|no\.?)|card (?:number|no\.?)|iban|cvv|sort code|routing number|mot de passe|code pin|date de naissance|"
           r"num[eé]ro de s[eé]curit[eé] sociale")
_PERSONAL = re.compile("|".join([
    rf"{_NEAR}(?:passwords?|pass ?word|passcode|passphrase|(?:code|safe|secret) ?words?|national id|national identity|id (?:number|no|card)|identity (?:number|card)|ghana card|passport|"
    r"ssn|social security|tax (?:id|number)|tin number|driver'?s licen[cs]e|bank account|account (?:number|no|num)|card (?:number|no|num)|credit card|debit card|iban|sort code|"
    r"routing number|cvv|date[- ]of[- ]birth|birth ?date)\b(?!\s+(?:lists?|policy|field|fields|reset|manager|file|column|hash\w*|rules?|flow|form|screen|page|input|validation)\b)",
    r"\bmy birthday\b(?:\s+(?:is|on|falls))",
    r"\b(?:mon|ma|mes)\s+(?:\w+\s+){0,2}?(?:mot de passe|code pin|code secret|date de naissance)\b",
    rf"\b(?:{_LABELS}){_IS}",
    r"\b(?:date[- ]of[- ]birth|dob|d\.o\.b\.?|birthday)\s*[:=\-]?\s*\d",
    r"\b(?:pin|ssn|dob|tin)\d{3,}",
    rf"\b{_OWNER}\s+(?:\w+\s+){{0,2}}?(?:pwd|pw|pass|login|momo pin|atm pin)\s*(?:is|are|=|:)",
    r"\bmein(?:e)?\s+passwort\b",
    r"\b(?:i was|i'm|i am) born\b|\bborn (?:on|in) \d",
]), re.I)
# "I take / I'm on X": denied only when X can be a medicine (not an OS, a team, a shift, a version, notes, a ride, a drink)
_TAKE = re.compile(r"\b(?:i take|i'm taking|i am taking|i'm on|i am on|im on|im taking)\b", re.I)
_NOT_A_MEDICINE = re.compile(r"\b(?:macos|windows|linux|ubuntu|ios|android|chrome|firefox|team|shift|version|v\d+|notes?|rotation|call|project|sprint|leave|vacation|holiday|duty|backend|"
                             r"frontend|platform|plan|schedule|train|bus|taxi|bike|metro|ferry|flight|course|training|task|ticket|branch|laptop|phone|wifi|vpn|server|cloud|aws|"
                             r"gcp|azure|slack|zoom|github|time|remote|site|campus|payroll|salary|page|screen|feature|work|the (?:lead|job)|coffee|tea|lunch|break|diet|it)\b", re.I)
# the person's own health, said with a frame that a work sentence does not have
_MY_HEALTH = re.compile("|".join([
    r"\bmy (?:doctor|physician|therapist|psychiatrist|psychologist|counsel\w*|dentist|nurse|diagnosis|prescription|surgery|illness|disease|disorder|symptoms?|allerg\w*|disabilit\w*|"
    r"medication|medicine|therapy|treatment|rehab|meds?|pills?|tablets?|bp|blood sugar|glucose|a1c)\b",
    r"\bi (?:was|am|have been|got|get|had|have|need|am having|am getting) (?:an? |the )?(?:diagnosed|prescribed|hospitali[sz]ed|admitted|operated|sick|ill|allergic|pregnant|addicted|"
    r"surgery|operation|treatment|therapy|illness|disease|disorder|symptoms?|allerg\w*|disabilit\w*)",
    r"\bi (?:see|visit|visited|saw|go to) (?:a |an |my |the )(?:doctor|therapist|psychiatrist|psychologist|counsel\w*|dentist|clinic|hospital)\b",
    r"\bi(?:'m| am) (?:sick|ill|allergic|pregnant|diabetic|disabled|in (?:the )?hospital|in rehab|in therapy)\b",
    r"\b(?:i|my)\b[^.]{0,30}\b\d+ ?mg\b(?!-)",
    r"\bmy \w+(?:'s)? (?:meds?|pills?|tablets?)\b|\bremind me to take\b",
    rf"\bmy {_FAMILY}\b(?:\s+\w+){{0,3}}?\s+(?:takes|is taking|was diagnosed|lives with)\b",
]), re.I)
_TOOLS = (r"python|node(?:js)?|java(?:script)?|typescript|rust|golang|git(?:hub)?|npm|yarn|pnpm|docker|vim|neovim|emacs|vscode|bash|zsh|linux|ruby|php|swift|kotlin|flutter|react|django|"
          r"fastapi|postgres|sql|make|cargo|pip|uv|pytest|eslint|prettier|black|ruff|tsc|webpack|vite|svelte|vue|angular|rails|go|c\+\+|kubectl|terraform|aws|gcp|azure|nginx|redis|sqlite|json|yaml|toml|html|css")
_CODE_LIKE = re.compile(rf"\d+\.\d+|[/\\`]|\b\w+\.(?:py|js|ts|tsx|json|ya?ml|md|sh|go|rs|java|rb|php|txt|toml|lock|html|css|cpp|h)\b|\b(?:{_TOOLS})\b", re.I)


def personal_fact(text: str) -> bool:
    """Does the sentence state somebody's date of birth, identity, passport, PIN, bank or card number, password, or secret or code word?"""
    return bool(_PERSONAL.search(fold_text(text)))


def _takes_a_medicine(text: str) -> bool:
    return bool(_TAKE.search(text)) and not _NOT_A_MEDICINE.search(text) and not _CODE_LIKE.search(text)


def health_denied(text: str) -> bool:
    """A named medicine or condition, the person's own health in a personal frame, or "I take / I'm on X" where X can be a medicine."""
    plain = fold_text(text)
    return health_specific(plain) or bool(_MY_HEALTH.search(plain)) or _takes_a_medicine(plain)


def denied(text: str) -> bool:
    """Never auto-pinned, and never shown to a model: a personal fact (above), a named medicine or condition, the person's own health said in a personal frame, or
    "I take / I'm on X" where X can be a medicine."""
    return personal_fact(text) or health_denied(text)
