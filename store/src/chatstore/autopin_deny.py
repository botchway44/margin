"""Sensitive personal facts that are never pinned automatically (docs/plans/pins.md, decided 2026-12-10 as a default, C-202).

A date of birth, a national id, passport or social security number, a PIN, a bank or card number, a password or secret or code word, and a health condition or
medicine are not made into a pin by the code rules or by the model observer, even when the sentence is a clear lasting fact ("My date of birth is 4 May 1990"),
and the model is never shown them. The person can still pin such a line by hand with /pin. This is a deny list on top of `autopin_rules.sensitive` (which catches
secret SHAPES): it catches the SUBJECT, whatever the value looks like.

Two strengths, on purpose:
  denied()          for PINS: needs a personal subject (my, your, his, her, their, I) or a label that is followed by its value ("SSN: ...", "the code word is ..."),
                    so work sentences ("Never store passwords in plain text", "Always run flutter doctor", "I'm on the backend team") still pin.
  outside_unsafe()  for an OUTSIDE writer: cheap and wide. Anything health-like (the strict list), anything denied, and every "I take / I use / I see / I have ...",
                    family or doctor sentence, in several languages, with NO code-like exemption. Over-blocking here only costs the observer a sentence.
"""

from __future__ import annotations

import re

from .autopin_rules import fold_text, health_related, health_specific

_OWNER = r"(?:my|your|his|her|their)"
_NEAR = rf"\b{_OWNER}\b(?:\W+\w+){{0,3}}?\W+"  # "my passport", "your old bank account", "her passport number"
# a label followed by its value: ":" "=" "-" "#" "is" "est", or just a space when the next word has a digit ("PIN 4821", "Date of birth 4 May 1990")
_IS = r"(?:\s*[:=]\s*|\s+(?:is|was|est)\s+|\s*[#\-–]\s*(?=\S*\d)|\s+(?=#?\S*\d))"
_LABELS = (r"date[- ]of[- ]birth|birth ?date|birthday|passwords?|passcode|passphrase|(?:code|safe|pass|secret) ?words?(?: (?:for|of|to) (?:the |my |our )?\w+)?|pin|"
           r"national id|id number|passport(?: (?:number|no))?|s\.?s\.?n\.?|social(?:[ .-]?security)?(?: (?:number|no))?|tax id|ghana card(?: number)?|account number|card number|"
           r"iban|cvv|sort code|routing number|mot de passe|code pin|date de naissance|num[eé]ro de s[eé]curit[eé] sociale")
_PERSONAL = re.compile("|".join([
    rf"{_NEAR}(?:passwords?|pass ?word|passcode|passphrase|(?:code|safe|secret) ?words?|national id|national identity|id (?:number|no|card)|identity (?:number|card)|ghana card|passport|"
    r"ssn|social security|tax (?:id|number)|tin number|driver'?s licen[cs]e|bank account|account (?:number|no|num)|card (?:number|no|num)|credit card|debit card|iban|sort code|"
    r"routing number|cvv|date[- ]of[- ]birth|birth ?date)\b",
    rf"\bmy birthday\b(?:\s+(?:is|on|falls))",
    rf"\b(?:mon|ma|mes)\s+(?:\w+\s+){{0,2}}?(?:mot de passe|code pin|code secret|date de naissance)\b",
    rf"\b(?:{_LABELS}){_IS}",
    r"\bd\.?o\.?b\b\s*[:=\-]?\s*\d",
    r"\b(?:i was|i'm|i am) born\b|\bborn (?:on|in) \d",
]), re.I)
# "I take / I'm on X": denied only when X can be a medicine (not an OS, a team, a shift, a version, notes, a ride)
_TAKE = re.compile(r"\b(?:i take|i'm taking|i am taking|i'm on|i am on|im on|im taking)\b", re.I)
_NOT_A_MEDICINE = re.compile(r"\b(?:macos|windows|linux|ubuntu|ios|android|chrome|firefox|team|shift|version|v\d+|notes?|rotation|call|project|sprint|leave|vacation|holiday|duty|backend|"
                             r"frontend|platform|plan|schedule|train|bus|taxi|bike|metro|ferry|flight|course|training|task|ticket|branch|laptop|phone|wifi|vpn|server|cloud|aws|"
                             r"gcp|azure|slack|zoom|github|time|remote|site|campus|payroll|salary|page|screen|feature|work|the (?:lead|job)|\d+)\b", re.I)
# the person's own health, said with a frame that a work sentence does not have
_MY_HEALTH = re.compile("|".join([
    r"\bmy (?:doctor|physician|therapist|psychiatrist|psychologist|counsel\w*|dentist|nurse|diagnosis|prescription|surgery|illness|disease|disorder|symptoms?|allerg\w*|disabilit\w*|"
    r"medication|medicine|therapy|treatment|rehab)\b",
    r"\bi (?:was|am|have been|got|get|had|have|need|am having|am getting) (?:an? |the )?(?:diagnosed|prescribed|hospitali[sz]ed|admitted|operated|sick|ill|allergic|pregnant|addicted|"
    r"surgery|operation|treatment|therapy|illness|disease|disorder|symptoms?|allerg\w*|disabilit\w*)",
    r"\bi (?:see|visit|visited|saw|go to) (?:a |an |my |the )(?:doctor|therapist|psychiatrist|psychologist|counsel\w*|dentist|clinic|hospital)\b",
    r"\bi(?:'m| am) (?:sick|ill|allergic|pregnant|diabetic|disabled|in (?:the )?hospital|in rehab|in therapy)\b",
    r"\b(?:i|my)\b[^.]{0,30}\b\d+ ?mg\b(?!-)",
]), re.I)
_TOOLS = r"python|node(?:js)?|java(?:script)?|typescript|rust|golang|git(?:hub)?|npm|yarn|pnpm|docker|vim|neovim|emacs|vscode|bash|zsh|linux|ruby|php|swift|kotlin|flutter|react|django|fastapi|postgres|sql|make|cargo|pip|uv"
_CODE_LIKE = re.compile(rf"\d+\.\d+|[/\\`]|\b\w+\.(?:py|js|ts|tsx|json|ya?ml|md|sh|go|rs|java|rb|php|txt|toml|lock|html|css|cpp|h)\b|\b(?:{_TOOLS})\b", re.I)

_FAMILY = r"(?:daughter|son|wife|husband|mum|mom|mother|father|dad|partner|friend|brother|sister|child|children|kids?|baby|boss|colleague)"
_OUTSIDE = re.compile("|".join([
    r"\b(?:i|im|ive)\b(?:\s+\w+){0,2}?\s+(?:take|takes|taking|use|using|see|seeing|have|had|need|needs|started|get|got|on|diagnosed|live with|living with)\b",
    rf"\bmy\s+{_FAMILY}\b(?:\s+\w+){{0,3}}?\s+(?:takes|taking|is on|has|had|needs|gets|got|was diagnosed|started|lives with)\b",
    r"\b(?:doctor|doc|physio\w*|therapist|counsel\w*|psychiatrist|psychologist|dentist|gp|nurse|oncolog\w*|cardiolog\w*|obgyn|ob|specialist|pharmac\w*)\b",
    r"\bme yare\b|\bme fa\b[^.]{0,40}\bdaa\b|\bje prends\b|\bm[eé]decin\b|\benceinte\b|\bantid[eé]presseur\b|\bich nehme\b|\bmon mot de passe\b|\bmon code pin\b|"
    r"\bmedikament\w*|\bschwanger\w*|\barzt\b|\bcomprim[eé]s?\b|\btabletten\b",
]), re.I)


def personal_fact(text: str) -> bool:
    """Does the sentence state somebody's date of birth, identity, passport, PIN, bank or card number, password, or secret or code word?"""
    return bool(_PERSONAL.search(fold_text(text)))


def _takes_a_medicine(text: str) -> bool:
    return bool(_TAKE.search(text)) and not _NOT_A_MEDICINE.search(text) and not _CODE_LIKE.search(text)


def denied(text: str) -> bool:
    """Never auto-pinned, and never shown to a model: a personal fact (above), a named medicine or condition, the person's own health said in a personal frame, or
    "I take / I'm on X" where X can be a medicine."""
    plain = fold_text(text)
    return personal_fact(plain) or health_specific(plain) or bool(_MY_HEALTH.search(plain)) or _takes_a_medicine(plain)


def outside_unsafe(text: str) -> bool:
    """Never sent to an OUTSIDE writer (claude, codex): anything denied, any health word at all (the strict list), and the wide "I take / I use / I see / I have ...",
    family and doctor sentences in English, French, German and Twi, with no code-like exemption. Quotes, full-width letters and a missing apostrophe do not help
    ("I’m on keppra", "Ive started"). It drops harmless lines too ("I take the bus"), on purpose: no word list of medicines is ever complete."""
    plain = fold_text(text)
    squeezed = plain.replace("'", "")
    return denied(plain) or health_related(plain) or bool(_OUTSIDE.search(squeezed))
