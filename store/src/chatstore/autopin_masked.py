"""The pin path for the person's own sentences with a secret in them (docs/plans/pins.md, sensitive facts, C-251).

The secret VALUE is masked (mask_sensitive) and the sentence is kept: "My password is hunter2, always run the tests first." pins as "My password is [hidden],
always run the tests first.", and the model and the pins file only ever hold the masked words. What the masking cannot see stays refused: a personal fact or
health text in the part that is left, any secret SHAPE, and a sentence with nothing left once the secret is taken out. `sensitive()` is unchanged for every
other caller; this narrower check drops only the bare word "password".
"""

from __future__ import annotations

import re

from .autopin_deny import denied, health_denied
from .autopin_rules import SENSITIVE_WORDS, secret_shapes
from .mask_sensitive import MASK, mask_sensitive

_NO_PASSWORD = re.compile(SENSITIVE_WORDS.pattern.replace("password|", "", 1), re.I)  # every secret word as before, except the bare "password"
_PASSWORD = re.compile(r"\b(passwords?|paswords?|passwrods?|passowrds?|passwds?|passworts?|contrase[\u00f1n]as?|mots? de passe)\b([^,;.]*)", re.I)  # also common typos and other languages
# the only words that may directly follow "password": real nouns of ordinary work sentences ("the password reset tests"); any other next word may be the value
_AFTER_PASSWORD = frozenset("""reset resets policy policies manager managers field fields hash hashes hashed hashing rule rules flow form forms screen page input validation strength
    requirements complexity prompt check checks test tests testing expiry expiration rotation vault isolation storage database column table encryption leak leaks changes""".split())
# after the PLURAL generic ("never store passwords in plain text") a function word may follow, unless the clause carries a value
_AFTER_PLURAL = frozenset("in on for to must should can cannot never always and or of with when before after at from".split())
_VALUE_IN_CLAUSE = re.compile(r"\b(?:is|are|be|to)\s+\S|:\s*\S|[=(\[\"'\u201c]", re.I)
_ENTRY_VERB = re.compile(r"\b(?:type|typing|enter|entering|put|paste|write|fill|supply)\b", re.I)
_EXTRA_LABELS = re.compile(r"\b(?:cvc|cvv2?|creds?)\b", re.I)  # card codes and "creds": never in a pin
_LABEL_WORDS = r"date of birth|birthday|dob|passport(?: number)?|ssn|national id|ghana card(?: number)?|tax id|tin|nhis|account number|card number|iban|cvv|routing number|sort code|pin|passcode|password"
_AFTER_LABEL = re.compile(rf"(?:\b(?:is|was)\s+|[:=\-#]\s*|[A-Za-z]|\b(?:{_LABEL_WORDS})\s+)$", re.I)
_NEGATED_LABEL = re.compile(rf"\b(?:{_LABEL_WORDS})\s*(?:(?:is|was|are)\s+)?(?:not|no|never)\b|\b(?:{_LABEL_WORDS})\s+(?:isn'?t|wasn'?t)\b", re.I)
_CLAUSES = re.compile(r"[,;]\s*|\s+(?:and|but|so|then)\s+", re.I)
MIN_WORDS_LEFT = 3  # what must remain of a masked sentence for it to be worth a pin


def _labelled(clause: str) -> bool:
    """Is a hidden value in this clause the value of a label ("password is [hidden]", "PIN: [hidden]", "ssn[hidden]")? Then the label's whole clause is not a rule."""
    return any(_AFTER_LABEL.search(clause[:found.start()]) for found in re.finditer(re.escape(MASK), clause))


def without_masked(masked: str) -> str:
    """The part of a masked sentence that is left to judge: clauses that give a label its hidden value are taken out, any other hidden value (a card or a key
    in the middle of a rule) is only removed."""
    return ", ".join(re.sub(r"\s+", " ", part.replace(MASK, "")).strip() for part in _CLAUSES.split(masked) if part and not _labelled(part))


def password_value_left(text: str) -> bool:
    """Is "password" (or a typo or foreign word for it) used where its neighbour may be the value? Refused unless the next word is an ordinary noun, or the word is the
    plural generic ("never store passwords in plain text") with no value in its clause. At the end of a clause a value may come before it ("sunflower as the password")."""
    for found in _PASSWORD.finditer(text):
        word, tail = found.group(1).lower(), found.group(2).strip()
        first = re.match(r"[A-Za-z]+", tail)
        nxt = first.group(0).lower() if first else None
        if _ENTRY_VERB.search(re.split(r"[,;.]", text[:found.start()])[-1]):
            return True  # "type sunflower into the password field": a value is being entered
        if nxt in _AFTER_PASSWORD or (word.endswith("s") and nxt in _AFTER_PLURAL and not _VALUE_IN_CLAUSE.search(tail)):
            continue
        return True
    return False


def _value_tail_left(masked: str) -> bool:
    """A hidden value that has words after it in its own clause (a passphrase longer than the mask reaches, a card's last digits), or digits after any hidden value."""
    if re.search(rf"{re.escape(MASK)}\s+\S*\d", masked):
        return True
    return any(_labelled(clause) and re.search(rf"{re.escape(MASK)}\s+[^\s,;.]", clause) for clause in _CLAUSES.split(masked) if clause)


def masked_for_pin(sentence: str, already_masked: bool = False) -> tuple[str, str] | None:
    """-> (the masked sentence, the part of it that states the rule), or None when the sentence must not be pinned or shown to a model. The text is masked exactly
    once, here; `already_masked` is for text that has been through this function before (a pin text or quote a model handed back)."""
    masked = sentence if already_masked else mask_sensitive(sentence)
    hidden = MASK in masked
    if hidden and not already_masked and _NEGATED_LABEL.search(sentence):
        return None  # masking would hide "not": "my password is not hunter2" must not read as a statement about the password
    rest = without_masked(masked) if hidden else masked
    if hidden and (len(rest.split()) < MIN_WORDS_LEFT or _value_tail_left(masked)):
        return None
    if secret_shapes(masked) or _NO_PASSWORD.search(rest) or _EXTRA_LABELS.search(rest) or password_value_left(rest) or denied(rest) or health_denied(masked):
        return None
    return masked, rest
