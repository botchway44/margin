"""Hide secret values in text while keeping the surrounding sentence intact."""

from __future__ import annotations

import re

MASK = "[hidden]"

# Labels that can precede a secret value
_LABELS = (
    r"password|passcode|passphrase|pw|pwd|pin|code word|secret word|ssn|social security(?: number)?|"
    r"social|passport(?: number)?|national id|ghana card(?: number)?|tax id|account number|"
    r"card number|iban|cvv|routing number|sort code|date of birth|birthday|dob"
)

# Separators between label and value (required for most labels)
_SEP_REQUIRED = r"(?:\s*[:=\-#]\s*|\s+(?:is|was)\s+)"

# For 'date of birth', a space is also allowed as separator
_SEP_OPTIONAL_SPACE = r"(?:\s*[:=\-#]\s*|\s+(?:is|was)\s+|\s+)"

# Value pattern: up to 3 tokens for date of birth, otherwise 1 token
# Value ends at comma, semicolon, period+space, or end of string
_VALUE = r"((?:[^\s,;]+(?:\s+[^\s,;]+){0,2}))"

# Main label-value pattern with required separator
_LABEL_VALUE_RE = re.compile(
    rf"\b(?:{_LABELS})\b{_SEP_REQUIRED}{_VALUE}",
    re.IGNORECASE
)

# Date of birth can have space as separator
_DOB_RE = re.compile(
    rf"\b(?:date of birth|birthday|dob)\b{_SEP_OPTIONAL_SPACE}{_VALUE}",
    re.IGNORECASE
)

# Card-like digit runs: 13-19 digits with optional spaces or dashes
_CARD_RE = re.compile(r"\b(?:\d[ -]?){12,18}\d\b")

# Card number label followed by value (to hide all digits after label)
_CARD_LABEL_RE = re.compile(
    rf"\b(?:card number|card)\b{_SEP_REQUIRED}\s*((?:\d[ -]?){12,18}\d)\b",
    re.IGNORECASE
)

# Multi-word value pattern: up to 6 tokens for non-DOB labels
# Value ends at comma, semicolon, period+space, or end of string
# Also stops before any word that is itself a sensitive label
_STOP_BEFORE_LABELS = r"pin|ssn|dob|tin|cvv|passcode|password|pwd|passport|nhis|social|national id|ghana card|tax id|account number|card number|iban|routing number|sort code|date of birth|birthday|passphrase|secret word|code word"
_MULTI_WORD_VALUE = rf"((?:[^\s,;]+(?:\s+(?!{_STOP_BEFORE_LABELS}\b)[^\s,;]+){{0,5}}))"

# Main label-value pattern with required separator and multi-word support
_LABEL_MULTI_WORD_RE = re.compile(
    rf"\b(?:{_LABELS})\b{_SEP_REQUIRED}{_MULTI_WORD_VALUE}",
    re.IGNORECASE
)

# Long mixed alphanumeric tokens (20+ chars, at least one digit and one letter)
_MIXED_RE = re.compile(r"\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{20,}\b")

# Prefixed tokens: sk-, pk_, re_, cfat_, ghp_, xoxb- followed by 10+ chars
_PREFIX_RE = re.compile(r"\b(?:sk-|pk_|re_|cfat_|ghp_|xoxb-)[A-Za-z0-9]{10,}\b")

# Email addresses: x@y.z
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")

# Phone-like runs of 9+ digits with spaces or dashes
_PHONE_RE = re.compile(r"\b(?:\d[ -]?){8,17}\d\b")

# Labels that can be followed by a space and then a value containing a digit
_SPACE_VALUE_LABELS = (
    r"passport(?: number)?|ssn|national id|ghana card(?: number)?|tax id|tin|"
    r"account number|card number|cvv|routing number|sort code"
)

# IBAN pattern: label followed by value (with or without separator)
# Value can be alphanumeric with optional spaces, ending at comma/semicolon/period+space
# Stops before any word that is itself a sensitive label
# IBAN allows bare space as separator (unlike other labels)
_IBAN_RE = re.compile(
    rf"\b(iban)\b({_SEP_REQUIRED}|\s+)((?:[A-Z0-9]+(?:\s+(?!{_STOP_BEFORE_LABELS}\b)[A-Z0-9]+)*))",
    re.IGNORECASE
)

# Pattern for labels followed by a space and then a value containing a digit
# For passport/ghana card/national id, allow an optional LETTERS- prefix (e.g., GHA-123456789-0)
_SPACE_VALUE_RE = re.compile(
    rf"\b(?:{_SPACE_VALUE_LABELS})\b\s+((?:(?:[A-Za-z]+-)?)((?=[^\s]*\d)[^\s,;]+))",
    re.IGNORECASE
)

# Pattern for passport/ghana card with LETTERS- prefix to hide whole token
_PASSPORT_PREFIX_RE = re.compile(
    rf"\b(?:passport(?: number)?|ghana card(?: number)?|national id)\b\s+([A-Za-z]+-[^\s,;]+)",
    re.IGNORECASE
)

# Glued forms: sensitive labels directly followed by 3+ digits (e.g., PIN4821, ssn123456789)
_SENSITIVE_LABELS = r"pin|ssn|dob|tin|cvv|passcode|password|pwd|passport|nhis"
_GLUED_RE = re.compile(rf"\b({_SENSITIVE_LABELS})(\d{{3,}})\b", re.IGNORECASE)

# Environment variable patterns: NAME_PASSWORD=, NAME_SECRET=, NAME_TOKEN=
_ENV_RE = re.compile(r"\b([A-Z_]+(?:_PASSWORD|_SECRET|_TOKEN))=([^\s]+)", re.IGNORECASE)

# MySQL-style password: -p<value> glued to the flag
_MYSQL_RE = re.compile(r"(\s-p)([^\s]+)")

# Deploy key pattern: 'deploy key is <token>'
_DEPLOY_KEY_RE = re.compile(r"\b(deploy key is)\s+([^\s,;]+)", re.IGNORECASE)

# URL query parameters with secret keys
_URL_QUERY_RE = re.compile(r"([?&](?:api_key|token|password|secret|access_token)=)[^&\s]+", re.IGNORECASE)


def mask_sensitive(text: str) -> str:
    """Replace secret values with MASK while keeping labels and surrounding text."""
    if not text:
        return text

    # Rule 1: label followed by value (with required separator)
    def replace_label_value(m: re.Match) -> str:
        full = m.group(0)
        label_part = full[:m.start(1) - m.start(0)]
        return label_part + MASK

    text = _LABEL_VALUE_RE.sub(replace_label_value, text)
    text = _DOB_RE.sub(replace_label_value, text)

    # Rule 1b: IBAN (before multi-word rule to handle multi-token values)
    def replace_iban(m: re.Match) -> str:
        # Keep the label and separator, replace only the value
        return m.group(1) + m.group(2) + MASK

    text = _IBAN_RE.sub(replace_iban, text)

    # Rule 1c: multi-word values after labels (up to 6 words)
    def replace_multi_word(m: re.Match) -> str:
        full = m.group(0)
        label_part = full[:m.start(1) - m.start(0)]
        return label_part + MASK

    text = _LABEL_MULTI_WORD_RE.sub(replace_multi_word, text)

    # Rule 1d: URL query secrets (before other rules to avoid interference)
    text = _URL_QUERY_RE.sub(r"\1" + MASK, text)

    # Rule 2: card-like digit runs
    text = _CARD_RE.sub(MASK, text)

    # Rule 2b: card number label followed by value (hide all digits)
    def replace_card_label(m: re.Match) -> str:
        full = m.group(0)
        label_part = full[:m.start(1) - m.start(0)]
        return label_part + MASK

    text = _CARD_LABEL_RE.sub(replace_card_label, text)

    # Rule 3a: long mixed tokens
    text = _MIXED_RE.sub(MASK, text)

    # Rule 3b: prefixed tokens
    text = _PREFIX_RE.sub(MASK, text)

    # Rule 4: email addresses
    text = _EMAIL_RE.sub(MASK, text)

    # Rule 5: phone-like runs
    text = _PHONE_RE.sub(MASK, text)

    # Rule 6: labels followed by space and value containing digit
    def replace_space_value(m: re.Match) -> str:
        full = m.group(0)
        # group(1) is the full value (including optional LETTERS- prefix)
        label_part = full[:m.start(1) - m.start(0)]
        return label_part + MASK

    text = _SPACE_VALUE_RE.sub(replace_space_value, text)

    # Rule 6b: passport/ghana card with LETTERS- prefix to hide whole token
    def replace_passport_prefix(m: re.Match) -> str:
        full = m.group(0)
        label_part = full[:m.start(1) - m.start(0)]
        return label_part + MASK

    text = _PASSPORT_PREFIX_RE.sub(replace_passport_prefix, text)

    # Rule 7: glued forms (letters directly followed by 3+ digits)
    def replace_glued(m: re.Match) -> str:
        return m.group(1) + MASK

    text = _GLUED_RE.sub(replace_glued, text)

    # Rule 8: environment variables
    def replace_env(m: re.Match) -> str:
        return m.group(1) + "=" + MASK

    text = _ENV_RE.sub(replace_env, text)

    # Rule 9: MySQL-style password
    def replace_mysql(m: re.Match) -> str:
        return m.group(1) + MASK

    text = _MYSQL_RE.sub(replace_mysql, text)

    # Rule 10: deploy key
    def replace_deploy_key(m: re.Match) -> str:
        return m.group(1) + " " + MASK

    text = _DEPLOY_KEY_RE.sub(replace_deploy_key, text)

    return text