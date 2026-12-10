"""The pin path for the person's own sentences with a secret in them (docs/plans/pins.md, sensitive facts, C-251).

The secret VALUE is masked (mask_sensitive) and the sentence is kept: "My password is hunter2, always run the tests first." pins as "My password is [hidden],
always run the tests first.", and the model and the pins file only ever hold the masked words. What the masking cannot see stays refused: a personal fact or
health text in the part that is left, any secret SHAPE, and a sentence with nothing left once the secret is taken out. `sensitive()` is unchanged for every
other caller; this narrower check drops only the bare word "password".
"""

from __future__ import annotations

import re

from .autopin_deny import denied, health_denied
from .autopin_rules import SENSITIVE_WORDS, secret_shapes, sentences_of
from .mask_sensitive import MASK, mask_sensitive

_NO_PASSWORD = re.compile(SENSITIVE_WORDS.pattern.replace("password|", "", 1), re.I)  # every secret word as before, except the bare "password"
# every way to write "password" the code knows (typos, other languages, pw/pwd, passphrase, passcode, "my pass"): a sentence that has one is pinned ONLY when it is the
# label of a value the mask hid ("my password is [hidden]"); any other use ("password reset tests", "the password field") is refused, as `sensitive()` does
_PW = r"(?:passwords?|passwd|paswords?|passwrods?|passowrds?|passworts?|contrase[\u00f1n]as?|mots? de passe|pwd?|passphrases?|passcodes?|(?:my|our|your|the|his|her|their|wi-?fi|login|user|use|using|with|via|enter|type)\s+pass)"
_PW_WORD = re.compile(rf"\b{_PW}\b", re.I)
_PW_LABEL = re.compile(rf"\b{_PW}\b\s*(?:(?:is|was)\s+|[:=\-#]\s*){re.escape(MASK)}(?!\w)", re.I)
_ABBREVIATION = re.compile(r"\b(?:i\.e|e\.g|viz)\.", re.I)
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


def _value_tail_left(masked: str) -> bool:
    """A hidden value that has words after it in its own clause (a passphrase longer than the mask reaches, a card's last digits), or digits after any hidden value."""
    if re.search(rf"{re.escape(MASK)}\s+\S*\d", masked):
        return True
    return any(_labelled(clause) and re.search(rf"{re.escape(MASK)}\s+[^\s,;.]", clause) for clause in _CLAUSES.split(masked) if clause)


def _password_misused(masked: str) -> bool:
    """Is a password word anywhere but as the label of a hidden value?"""
    labels = {found.start() for found in _PW_LABEL.finditer(masked)}
    return any(found.start() not in labels for found in _PW_WORD.finditer(masked))


def own_sentences(body: str) -> list[str]:
    """The person's own sentences of a message; none at all when a sentence with a password word is refused or the message has "i.e." / "e.g." / "viz." beside one (the value may sit in the next sentence)."""
    said = sentences_of(body)
    if _PW_WORD.search(body) and (_ABBREVIATION.search(body) or any(_PW_WORD.search(sentence) and masked_for_pin(sentence) is None for sentence in said)):
        return []
    return said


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
    if secret_shapes(masked) or _NO_PASSWORD.search(rest) or _EXTRA_LABELS.search(rest) or _password_misused(masked) or denied(rest) or health_denied(masked):
        return None
    return masked, rest
