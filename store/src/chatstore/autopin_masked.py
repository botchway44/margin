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
_PASSWORD_VALUE = re.compile(r"\bpasswords?\b\s*(?:(?:is|are|was)\s+|[:=\-–#]\s*)?\S*\d|\bpassword\s*(?:is|was|:|=)", re.I)  # "password hunter2" the mask did not see
_LABEL_WORDS = r"date of birth|birthday|dob|passport(?: number)?|ssn|national id|ghana card(?: number)?|tax id|tin|nhis|account number|card number|iban|cvv|routing number|sort code|pin|passcode|password"
_AFTER_LABEL = re.compile(rf"(?:\b(?:is|was)\s+|[:=\-#]\s*|[A-Za-z]|\b(?:{_LABEL_WORDS})\s+)$", re.I)
_CLAUSES = re.compile(r"[,;]\s*|\s+(?:and|but|so|then)\s+", re.I)
MIN_WORDS_LEFT = 3  # what must remain of a masked sentence for it to be worth a pin


def _labelled(clause: str) -> bool:
    """Is a hidden value in this clause the value of a label ("password is [hidden]", "PIN: [hidden]", "ssn[hidden]")? Then the label's whole clause is not a rule."""
    return any(_AFTER_LABEL.search(clause[:found.start()]) for found in re.finditer(re.escape(MASK), clause))


def without_masked(masked: str) -> str:
    """The part of a masked sentence that is left to judge: clauses that give a label its hidden value are taken out, any other hidden value (a card or a key
    in the middle of a rule) is only removed."""
    return ", ".join(re.sub(r"\s+", " ", part.replace(MASK, "")).strip() for part in _CLAUSES.split(masked) if part and not _labelled(part))


def masked_for_pin(sentence: str) -> tuple[str, str] | None:
    """-> (the masked sentence, the part of it that states the rule), or None when the sentence must not be pinned or shown to a model. Safe to call on text that is already masked."""
    masked = mask_sensitive(sentence)
    hidden = MASK in masked
    rest = without_masked(masked) if hidden else masked
    if hidden and len(rest.split()) < MIN_WORDS_LEFT:
        return None
    if secret_shapes(masked) or _NO_PASSWORD.search(rest) or _PASSWORD_VALUE.search(rest) or denied(rest) or health_denied(masked):
        return None
    return masked, rest
