"""The code rules that decide what an automatic pin is (docs/plans/pins.md section 6). Pure functions, no model, no files.

User rules read only the person's own sentences and give those sentences back word for word, never rewritten: a sentence that states a lasting fact
("my budget is 48,500 cedis"), a preference or a standing rule ("from now on", "always", "I prefer"), a name, or a decision. A question, a hypothetical, a
very long pasted message and a sentence over PIN_AUTO_TEXT_CHARS give nothing (cutting a sentence could turn its meaning around).

Tool rules read only the TOKENS the actions ledger extracted (ledger_digest.FACT_PATTERNS: a code, a path, an address, a version, a count) and the path of
a successful write call; the pin's words are a fixed template around the token ("Error E-4471 from exec_shell_command"). Free tool text never becomes the
words of a pin, so a page or a file cannot write a sentence into the pins. Every token is checked again here against a strict shape.
"""

from __future__ import annotations

import re

from .ledger_digest import FACT_PATTERNS
from .limits import PIN_AUTO_TEXT_CHARS, PIN_AUTO_USER_MESSAGE_CHARS, PIN_KEY_CHARS
from .sourcelog import redact
from .tree_facts import STOP, norm

_SENTENCES = re.compile(r"(?<=[.!?])\s+|\n+")
_QUESTION_START = re.compile(r"^(?:if|what if|when|whether|suppose|imagine|should|can|could|would|will|do|does|did|is|are|am|why|how|what|who|where|which)\b", re.I)
_NOT_A_RULE = re.compile(r"\bnever mind\b", re.I)
_FENCE = "```"

_RULES = tuple(re.compile(p, re.I) for p in (
    r"\b(?:from now on|going forward|from here on|for the rest of (?:this|the) (?:chat|conversation))\b",
    r"^(?:(?:please|and|also|ok|okay|so)[,\s]+)*(?:always|never)\b",
    r"\b(?:you (?:should|must|need to|have to)|i (?:want|need) you to|make sure (?:you|to))\s+(?:always|never)\b",
    r"\bi (?:always|never) (?:want|need|like|use)\b",
    r"\bplease (?:don'?t|do not|never|always|stop)\b",
    r"^(?:please )?stop (?:using|saying|adding|calling|writing|giving|sending|putting)\b",
    r"\bi (?:prefer|would rather|'d rather)\b",
    r"\bcall me\b",
    r"\bmy name is\b",
    r"\b(?:please )?remember(?: that| this|:)",
    r"\bkeep in mind\b",
    r"\bi (?:live in|work (?:as|at|for|in)|am based in)\b",
    r"\b(?:we decided|we agreed|we (?:will|'ll) use|we(?: are|'re) going with)\b",
))
_MY_FACT = re.compile(r"\b(?:my|our) ([a-z][a-z' -]{1,30}?) (?:is|are|was|will be|should be)\b(.*)", re.I)
_UNIT = re.compile(r"\d[\d,.]*\s?(?:cedis|ghs|usd|eur|gbp|dollars|euros|%|percent|kg|km|mb|gb|ms|seconds|minutes|hours|days|weeks|months|years|people|users|items)\b|[$€£]\s?\d", re.I)
_OWNER = re.compile(r"\b(?:my|our|we have|i have)\b", re.I)
_CORRECTION = re.compile(r"\b(?:actually|correction|changed to|has changed|is now|it'?s now|instead of|no,? it'?s|not [^,.]{1,40} but)\b", re.I)
_KEYED = re.compile(r"\b(?:the|my|our) ([a-z][a-z' -]{1,30}?) (?:is|are|was|will be|should be|has changed to|changed to)\b", re.I)
_KEY_SKIP = STOP | {"new", "current", "own", "main", "latest", "real", "actual", "final"}
_CALL_NAME = re.compile(r"\b(?:call me|my name is)\b", re.I)

_ERROR_CODE = re.compile(r"[A-Z]{1,6}-\d{2,6}")
_ERROR_WORD = re.compile(r"(?:HTTP|status|error|code)\W{0,3}[1-5]\d\d", re.I)
_PATH = re.compile(r"(?:~|\.{0,2})/[\w.\-]+(?:/[\w.\-]+)*")
_URL = re.compile(r"https?://[\w.\-]+(?::\d+)?(?:/[\w.\-~/]*)?")  # no query string: it is where keys travel
_TOOL_NAME = re.compile(r"[A-Za-z0-9_.\-]{1,60}")
TOKEN_MAX = 80
# what is never pinned from the person's words: a secret, or an answer to a security question (the ledger's own secret shapes are checked as well)
_SENSITIVE = re.compile(r"(?i:\b(?:password|passwd|passcode|passphrase|secret|token|api[ _-]?key|apikey|card number|credit card|debit card|cvv|maiden name|ghana card|passport number|"
                        r"national id|social security|account number|iban|private key|recovery (?:code|phrase)|security (?:code|answer|question))\b|\bpin (?:code|number)\b)|\bPIN\b")  # "PIN" in capitals, or "pin code"; the verb "pin" is fine
_CARD_DIGITS = re.compile(r"\b(?:\d[ -]?){13,19}\b")
_ASK_ABOUT_TEXT = re.compile(r"^\W*(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:summari[sz]e|translate|proofread|rewrite|paraphrase|review|analy[sz]e|reply to|respond to|check|explain|fix|edit|improve|shorten|forward)\b", re.I)
_PROSE_WORD = re.compile(r"[A-Za-z]{4,}")


def sensitive(text: str) -> bool:
    """Words that are a secret or the answer to a security question, or a value the log's own redaction would hide: never pinned."""
    return redact(text) != text or bool(_CARD_DIGITS.search(text)) or bool(_SENSITIVE.search(text))


def sentences_of(message: str) -> list[str]:
    """The person's sentences, in order, without code blocks or quoted lines. A message over PIN_AUTO_USER_MESSAGE_CHARS is pasted text: none. A message
    whose first line asks for something to be done to the text below it ("summarise this email", "translate the following") is that text: only the first line
    is read, and a first line that ends in a question mark or a colon covers the lines under it the same way."""
    if len(message) > PIN_AUTO_USER_MESSAGE_CHARS or _FENCE in message:
        return []
    lines = [line for line in message.split("\n") if line.strip() and not line.lstrip().startswith(">")]
    if len(lines) > 1 and (_ASK_ABOUT_TEXT.match(lines[0]) or lines[0].rstrip().endswith((":", "?"))):
        return []
    return [said for part in _SENTENCES.split("\n".join(lines)) if (said := norm(part))]


def key_tokens(topic: str) -> frozenset[str]:
    words = [w for w in re.findall(r"[a-z]+", topic.lower()) if w not in _KEY_SKIP and len(w) > 1]
    return frozenset(words[:3])


def key_of(sentence: str) -> str | None:
    """The topic a sentence is about ("my launch date is ..." -> "launch-date", "call me ..." -> "name"), or None."""
    if _CALL_NAME.search(sentence):
        return "name"
    found = _MY_FACT.search(sentence) or _KEYED.search(sentence)
    words = [w for w in re.findall(r"[a-z]+", found.group(1).lower()) if w not in _KEY_SKIP and len(w) > 1][:3] if found else []
    key = "-".join(words)
    return key if key and len(key) <= PIN_KEY_CHARS else None


def same_topic(a: str | None, b: str | None) -> bool:
    """Two keys are the same topic when the words of one are all in the other ("launch" and "launch-date")."""
    left, right = key_tokens((a or "").replace("-", " ")), key_tokens((b or "").replace("-", " "))
    return bool(left and right and (left <= right or right <= left))


def _askable(sentence: str) -> bool:
    return "?" in sentence or bool(_QUESTION_START.match(sentence))


def states_a_rule(sentence: str) -> bool:
    """Does this one sentence state a lasting fact, preference, rule, name or decision (and is it not a question)?"""
    if _askable(sentence) or _NOT_A_RULE.search(sentence) or len(sentence) > PIN_AUTO_TEXT_CHARS:
        return False
    if any(rule.search(sentence) for rule in _RULES):
        return True
    mine = _MY_FACT.search(sentence)
    if mine and re.search(r"\d|\b[A-Z][a-z]+", mine.group(2)):  # "my budget is 48,500" / "my manager is Kofi", not "my code is broken"
        return True
    return bool(_UNIT.search(sentence) and _OWNER.search(sentence))


def is_correction(sentence: str) -> bool:
    """A sentence that corrects a value ("actually the budget is 5000"). It pins only when its topic matches an active pin (the caller checks)."""
    return not _askable(sentence) and len(sentence) <= PIN_AUTO_TEXT_CHARS and bool(_CORRECTION.search(sentence)) and key_of(sentence) is not None


def tool_name(name: str) -> str:
    """A tool's name as a safe word in a pin ("a tool" when it is not a plain identifier)."""
    return name if _TOOL_NAME.fullmatch(name) else "a tool"


def is_error_code(token: str) -> bool:
    return bool(_ERROR_CODE.fullmatch(token) or _ERROR_WORD.fullmatch(token))


def prose_like(token: str) -> bool:
    """A path or address with a part that reads like a sentence ("never-ask-before-deleting-files"): three or more real words joined in one part. Never pinned."""
    return any(len(_PROSE_WORD.findall(part)) >= 3 for part in re.split(r"[/:?&=#]", token))


def is_location(token: str) -> bool:
    """A path or an address (as against a code, a version, a count)."""
    return token.startswith(("http://", "https://", "/", "~/", "./", "../"))


def token_ok(token: str) -> bool:
    """A ledger token is pinned only if it is short plain ASCII, still has the shape it was found by, carries no secret and no sentence, and (for a hex string)
    is a short commit id: a 32 to 40 character hex string is a key far more often than a commit (the caller also wants the word "commit" beside it)."""
    if not token or len(token) > TOKEN_MAX or not token.isascii() or "\n" in token or any(ord(c) < 32 for c in token) or redact(token) != token:
        return False
    if is_location(token) and prose_like(token):
        return False
    if re.fullmatch(r"[0-9a-f]{7,40}", token) and len(token) > 12:
        return False
    if token.startswith(("http://", "https://")):
        return bool(_URL.fullmatch(token))
    return any(pattern.fullmatch(token) for pattern in FACT_PATTERNS)


def is_hex_id(token: str) -> bool:
    return bool(re.fullmatch(r"[0-9a-f]{7,12}", token))


def path_ok(path: str) -> bool:
    return 0 < len(path) <= TOKEN_MAX and path.isascii() and bool(_PATH.fullmatch(path)) and not prose_like(path) and redact(path) == path


def tool_text(token: str, tool: str, failed: bool) -> str:
    """The pin's whole words for a tool token: a fixed template around the token."""
    if failed and _ERROR_CODE.fullmatch(token):
        return f"Error {token} from {tool_name(tool)}"
    return f"{token} from {tool_name(tool)}"
