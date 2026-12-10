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
import unicodedata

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
# what is never pinned from the person's words: a secret, an identity or account number, or the answer to a security question (the ledger's own secret shapes
# are checked as well). Words are matched in any case; the plain verb "pin" is fine, "my momo pin" and "pin code" are not.
_SENSITIVE = re.compile(
    r"\b(?:password|passwd|pwd|pw|passcode|passphrase|secret|token|credentials?|cvv|otp|nin|ssn|iban|bic|swift|mnemonic|combination|licen[cs]e|passport|"
    r"api[ _-]?key|apikey|private key|card number|credit card|debit card|bank account|account (?:no|number|num)|sort code|routing number|maiden name|ghana card|"
    r"national id|social security|tax id|seed (?:words?|phrase)|recovery (?:code|phrase)|security (?:code|answer|question|pin)|back code|pin (?:code|number)|"
    r"(?:door|alarm|gate|safe|access|private|unlock|reset|verification|backup|secret|security|master) (?:code|key)|"
    r"(?:my|our|the) (?:\w+ ){0,2}(?:pin|pass|key|social|login)(?: is| are|:|=)|"
    r"wi-?fi (?:key|password|pass|code)|(?:router|network) (?:key|password|pass)|pin (?:is|are|was)|card (?:ends|ending|expires)|key (?:is|are)\b)\b", re.I)
_CARD_DIGITS = re.compile(r"\b(?:\d[ -]?){13,19}\b")
_LONG_MIXED = re.compile(r"\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b")
_ASK_ABOUT_TEXT = re.compile(r"^\W*(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:summari[sz]e|translate|proofread|rewrite|paraphrase|review|analy[sz]e|reply to|respond to|check|explain|fix|edit|improve|shorten|forward)\b", re.I)
_GREETING = re.compile(r"^\W*(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)|greetings)\b.{0,40}$", re.I)
_SIGN_OFF = re.compile(r"^\W*(?:thanks|thank you|regards|best regards|kind regards|warm regards|best|cheers|sincerely|yours (?:truly|sincerely|faithfully))\s*(?:,\s*[\w .'-]{1,30})?[.!]?\s*$", re.I)
_SOMEBODY_ELSE = re.compile(r"\b(?:wrote|written|said|says|sent|forwarded|emailed|texted|messaged|quoted|told me|this is from|here is what|here's what|from the)\b", re.I)
_QUOTED_RULE = re.compile(r"[:\"\u201c\u2018]\s*(?:from now on|going forward|always|never|please|remember|i prefer|keep in mind|we decided)\b", re.I)
_ID_TOKEN = re.compile(r"(?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{5,}|\d{4,}")
_NOT_AN_ID = re.compile(r"\d[\d,.]*\s?(?:cedis|ghs|usd|eur|gbp|dollars|euros|%|percent|kg|km|mb|gb|ms|seconds|minutes|hours|days|weeks|months|years|people|users|items)\b|[$\u20ac\u00a3]\s?\d|"
                        r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b", re.I)
_PROSE_WORD = re.compile(r"[A-Za-z]{4,}")


def _id_shaped(value: str) -> bool:
    """A value that is a number or a code to quote back, not a quantity or a date: four or more digits in a row, or letters mixed with digits, and no unit,
    currency, month or weekday beside it."""
    return bool(_ID_TOKEN.search(value)) and not _NOT_AN_ID.search(value)


def sensitive(text: str) -> bool:
    """Words that are a secret, an identity or account number or the answer to a security question, or a value the log's own redaction would hide: never pinned."""
    mine = _MY_FACT.search(text)
    return (redact(text) != text or bool(_CARD_DIGITS.search(text)) or bool(_SENSITIVE.search(text)) or bool(_LONG_MIXED.search(text)) or "-----BEGIN" in text
            or bool(mine and _id_shaped(mine.group(2))))


def pasted_from_somebody(message: str, lines: list[str]) -> bool:
    """Does this message look like somebody else's words (an email, a quote, a contract) that the person pasted? Then none of it is theirs to pin: a greeting or a
    sign-off line, more than one paragraph, a short heading line over more text, a first line that asks about the text or ends in a colon or question mark, the
    words "wrote", "said", "forwarded", "from the" near its start, or a rule phrase that follows a colon or an opening quote."""
    if len(lines) > 1:
        head = lines[0].strip()
        if (_ASK_ABOUT_TEXT.match(head) or head.endswith((":", "?")) or any(_GREETING.match(line) for line in lines) or any(_SIGN_OFF.match(line) for line in lines[1:])
                or (len(head) <= 25 and not head.endswith((".", "!")))):
            return True
    return bool(re.search(r"\n\s*\n", message.strip()) or _SOMEBODY_ELSE.search(message[:80]) or _QUOTED_RULE.search(message))


def sentences_of(message: str) -> list[str]:
    """The person's own sentences, in order, without code blocks or quoted lines. A message over PIN_AUTO_USER_MESSAGE_CHARS is pasted text: none; so is a message
    that looks like somebody else's words (see `pasted_from_somebody`)."""
    if len(message) > PIN_AUTO_USER_MESSAGE_CHARS or _FENCE in message:
        return []
    lines = [line for line in message.split("\n") if line.strip() and not line.lstrip().startswith(">")]
    if pasted_from_somebody(message, lines):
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


def asks(sentence: str) -> bool:
    """A question or a hypothetical: never a pin (used by the model observer as well)."""
    return _askable(sentence)


def asks_about_text(sentence: str) -> bool:
    """A request to do something with a text ("summarize this", "translate ..."): the message is a task, and what follows is the text, not the person's facts."""
    return bool(_ASK_ABOUT_TEXT.match(sentence))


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


def prose_like(token: str, strict: bool = False) -> bool:
    """A path or address with a part that reads like a sentence ("never-ask-before-deleting-files"). In an ADDRESS two real words in one part are enough (the
    host is not read); in a path, three, or (strict, for a path a program printed) two parts that join words with - or _."""
    if token.startswith(("http://", "https://")):
        path = token.split("://", 1)[1].partition("/")[2]
        return any(len(_PROSE_WORD.findall(part)) >= 2 for part in re.split(r"[/:?&=#]", path))
    if any(len(_PROSE_WORD.findall(part)) >= 3 for part in re.split(r"[/:?&=#]", token)):
        return True
    return strict and len(re.findall(r"[A-Za-z][-_][A-Za-z]", token)) >= 2


_SECRET_PATH = re.compile(r"(?:^|[/~])\.?(?:ssh|aws|gnupg|gpg|kube|docker|netrc|npmrc|pypirc|env|secrets?|credentials?|private|keychains?|id_[a-z0-9]+)(?:$|[/.])|\.(?:pem|key|p12|pfx|keystore|env|kdbx)$|passw|token", re.I)


def random_looking(token: str) -> bool:
    """A part that is a long run of letters and digits (a capability link, a key in a path): never pinned."""
    for part in re.split(r"[/:?&=#.]", token.split("://", 1)[-1]):
        if len(part) >= 12 and re.search(r"\d", part) and re.search(r"[A-Za-z]", part):
            return True
        if len(part) >= 16 and re.fullmatch(r"[A-Za-z0-9_-]+", part) and not re.search(r"[-_]", part):
            return True
    return False


def is_address(token: str) -> bool:
    return token.startswith(("http://", "https://"))


def is_location(token: str) -> bool:
    """A path or an address (as against a code, a version, a count)."""
    return token.startswith(("http://", "https://", "/", "~/", "./", "../"))


def token_ok(token: str) -> bool:
    """A ledger token is pinned only if it is short plain ASCII, still has the shape it was found by, carries no secret and no sentence, and (for a hex string)
    is a short commit id: a 32 to 40 character hex string is a key far more often than a commit (the caller also wants the word "commit" beside it)."""
    if not token or len(token) > TOKEN_MAX or not token.isascii() or "\n" in token or any(ord(c) < 32 for c in token) or redact(token) != token:
        return False
    if is_location(token) and (prose_like(token) or random_looking(token) or _SECRET_PATH.search(token)):
        return False
    if re.fullmatch(r"[0-9a-f]{7,40}", token) and len(token) > 12:
        return False
    if token.startswith(("http://", "https://")):
        return bool(_URL.fullmatch(token))
    return any(pattern.fullmatch(token) for pattern in FACT_PATTERNS)


def is_hex_id(token: str) -> bool:
    return bool(re.fullmatch(r"[0-9a-f]{7,12}", token))


def path_ok(path: str) -> bool:
    return 0 < len(path) <= TOKEN_MAX and path.isascii() and bool(_PATH.fullmatch(path)) and not prose_like(path) and not _SECRET_PATH.search(path) and redact(path) == path


def tool_text(token: str, tool: str, failed: bool) -> str:
    """The pin's whole words for a tool token: a fixed template around the token."""
    if failed and _ERROR_CODE.fullmatch(token):
        return f"Error {token} from {tool_name(tool)}"
    return f"{token} from {tool_name(tool)}"


_LOOKALIKES = str.maketrans({**{ord(c): l for c, l in zip("\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0456\u0458\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u0420\u0421\u0422\u0425\u0406\u0408", "aeopcyxijABEKMHOPCTXIJ")},
                             **{ord(c): l for c, l in zip("\u0399\u0391\u0392\u0395\u0396\u0397\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7\u03bf\u03b9\u03bd\u03c1", "IABEZHKMNOPTYXoivp")}})


def clean_text(text: str) -> str:
    """Plain characters: Unicode compatibility form (full-width letters become plain ones), curly quotes made straight, and every invisible format character
    (zero-width space or joiner, soft hyphen, word joiner, direction marks: Unicode category Cf) removed."""
    straight = unicodedata.normalize("NFKC", text).translate({0x2018: "'", 0x2019: "'", 0x02BC: "'", 0x00B4: "'", 0x201C: '"', 0x201D: '"'})
    return "".join(c for c in straight if unicodedata.category(c) != "Cf")


def fold_text(text: str) -> str:
    """`clean_text`, and Cyrillic and Greek letters that look like Latin ones made Latin, so "I t\u0430ke" matches like "I take"."""
    return clean_text(text).translate(_LOOKALIKES)


def mixed_alphabets(text: str) -> bool:
    """Is any one word written with letters of more than one alphabet (Latin with Cyrillic or Greek)? Honest text never is; look-alike tricks always are."""
    for word in re.findall(r"\w+", clean_text(text)):
        scripts = {unicodedata.name(c, "?").split()[0] for c in word if c.isalpha()}
        if len(scripts & {"LATIN", "CYRILLIC", "GREEK"}) > 1:
            return True
    return False


# Words that name a medicine or a condition wherever they appear.
_SPECIFIC = (r"depress\w*|anxiety|anxious|bipolar|schizo\w*|mental health|cancer|tumou?r|chemo\w*|hiv|diabet\w*|insulin|asthma|epilep\w*|pregnan\w*|lupus|endometriosis|crohn\w*|"
             r"dementia|sertraline|antidepressants?|metformin|adderall|lexapro|prozac|zoloft|ritalin|xanax|valium|lisinopril|atorvastatin|statins?|amlodipine|omeprazole|warfarin|"
             r"levothyroxine|ibuprofen|lamotrigine|ozempic|epipen|keppra|blood (?:pressure|type|group|sugar|test)|cholesterol|hypertens\w*|arthritis|migraines?|adhd|autis\w*|ptsd|"
             r"seizures?|bp|ocd|eczema|sickle|inhaler|dialysis|heart (?:disease|condition|attack)|thyroid|i(?:'m| am) on (?:medication|meds|treatment)")
# Words that also name things in software work ("flutter doctor", "the clinic app"): health in a note about anybody, but not enough alone to hold back a line about the person's own work.
_GENERAL = (r"medication|medicine|medicines|diagnos\w*|prescri\w*|doctor|physician|nurse|therap\w*|psychiatr\w*|psycholog\w*|counsel\w*|dentist|surgery|illness|disease|disorder|"
            r"symptoms?|hospital|clinic|sick(?:ness)?|disabilit\w*|allerg\w*|addict\w*|rehab|aids|vaccin\w*|menopaus\w*|contracepti\w*|\d+ ?mg|meds?|pills?|tablets?|milligrams?|"
            r"asthmatic|poz|diab[e\u00e8]t\w*|diab[e\u00e9]tique")
_HEALTH_SPECIFIC = re.compile(rf"\b(?:{_SPECIFIC})\b", re.I)
_HEALTH_STRICT = re.compile(rf"\b(?:{_SPECIFIC}|{_GENERAL})\b", re.I)


def health_related(sentence: str) -> bool:
    """STRICT: a sentence that has any health word in it, about anybody (notes are in the third person: "Sees a therapist", "Ama had surgery"). Used for everything
    that leaves the computer or goes into me/ (me_consolidate, the outside writers). The narrower rules for pinning are in autopin_deny."""
    return bool(_HEALTH_STRICT.search(fold_text(sentence)))


def health_specific(sentence: str) -> bool:
    """A named medicine or condition (never a word that is also a software word)."""
    return bool(_HEALTH_SPECIFIC.search(fold_text(sentence)))
