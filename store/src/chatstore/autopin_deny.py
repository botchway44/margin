"""Sensitive personal facts that are never pinned automatically (docs/plans/pins.md, decided 2026-12-10 as a default, C-202).

A date of birth, a national id, passport or social security number, a PIN, a bank or card number, a password or secret or code word, and a health condition or
medicine are not made into a pin by the code rules or by the model observer, even when the sentence is a clear lasting fact ("My date of birth is 4 May 1990"),
and the model is never shown them. The person can still pin such a line by hand with /pin. This is a deny list on top of `autopin_rules.sensitive` (which catches
secret SHAPES): it catches the SUBJECT, whatever the value looks like.

Two designs, on purpose:
  denied()      for PINS, a deny list: needs a personal subject (my, your, his, her, their, I) or a label that is followed by its value ("SSN: ...", "the code word
                is ..."), so work sentences ("Never store passwords in plain text", "Always run flutter doctor", "I'm on the backend team") still pin.
  outside_ok()  for an OUTSIDE writer (claude, codex), an ALLOWLIST: a sentence goes only when it looks like a work rule (a tool, path, file, version, backtick or
                technical word in it) AND has no people word, no digits glued to letters, no long number, no date, no word of mixed alphabets AND passes
                outside_unsafe(). A deny list of health phrasings can never be complete, so everything else is held back. It also holds back harmless lines
                ("Keep answers short", "I take the bus"): that only costs the observer a sentence.
"""

from __future__ import annotations

import re

from .autopin_rules import clean_text, fold_text, health_related, health_specific, mixed_alphabets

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
    r"medication|medicine|therapy|treatment|rehab|meds?|pills?|tablets?)\b",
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

_OUTSIDE = re.compile("|".join([
    r"\b(?:i|im|ive)\b(?:\s+\w+){0,2}?\s+(?:take|takes|taking|use|using|see|seeing|have|had|need|needs|started|get|got|on|diagnosed|live with|living with)\b",
    rf"\bmy\s+{_FAMILY}\b(?:\s+\w+){{0,3}}?\s+(?:takes|taking|is on|has|had|needs|gets|got|was diagnosed|started|lives with)\b",
    r"\b(?:doctor|doc|physio\w*|therapist|counsel\w*|psychiatrist|psychologist|dentist|gp|nurse|oncolog\w*|cardiolog\w*|obgyn|ob|specialist|pharmac\w*)\b",
    r"\bme yare\b|\bme fa\b[^.]{0,40}\bdaa\b|\bje prends\b|\bm[eé]decin\b|\benceinte\b|\bantid[eé]presseur\b|\bich nehme\b|\bmon mot de passe\b|\bmon code pin\b|"
    r"\bmedikament\w*|\bschwanger\w*|\barzt\b|\bcomprim[eé]s?\b|\btabletten\b",
]), re.I)
# the ALLOWLIST for an outside writer
_WORK_WORDS = (r"run|runs|running|format|formats|commit|commits|test|tests|testing|deploy|deploys|lint|build|builds|compile|refactor|merge|rebase|migrate|install|import|export|api|endpoint|"
               r"function|functions|class|classes|module|variable|variables|branch|branches|repo|pr|ci|database|schema|query|script|scripts|command|commands|config|configs|code|file|files|"
               r"folder|directory|tabs|spaces|semicolons|indent\w*|naming|docstrings?|comments?|type hints?|lockfile|dependency|dependencies|package|packages|compose|container|server|log|logs")
_WORK_TOKEN = re.compile(rf"`|\b(?:{_TOOLS})\b|\b\w+\.(?:py|js|ts|tsx|json|ya?ml|md|sh|go|rs|java|rb|php|txt|toml|lock|html|css|cpp|h)\b|\w/\w|~/|--\w|\b\d+\.\d+(?:\.\d+)?\b|\b(?:{_WORK_WORDS})\b", re.I)
_PEOPLE = re.compile(rf"\b(?:i|im|ive|id|my|me|mine|myself|he|she|his|hers|him|her|{_FAMILY}|mum|mums|moms?|mother-in-law|grand\w+|aunt|aunty|uncle|niece|nephew|cousin|"
                     r"in-laws?|spouse|husbands?|wives|sons?|daughters?)\b", re.I)
_NAME_AFTER = re.compile(r"\b(?:is|takes|on|has|with)\s+([A-Z][a-z]{2,})\b|(?<![.!?]\s)\b(?!(?:The|This|That|There|Always|Never|Use|Run|Keep)\b)([A-Z][a-z]{2,})\s+(?:is|takes|has|had|needs|sees|gets|runs)\b")
_GLUED = re.compile(r"[A-Za-z]\d{3,}|\d{3,}[A-Za-z]")
_LONG_NUMBER = re.compile(r"\d(?:[ -]?\d){5,}")
_MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*"
_DATE = re.compile(rf"\b\d{{1,4}}[/-]\d{{1,2}}[/-]\d{{1,4}}\b|\b\d{{1,2}}\.\d{{1,2}}\.(?:19|20)\d{{2}}\b|\b{_MONTH}\.? \d|\b\d{{1,2}}(?:st|nd|rd|th)? (?:of )?{_MONTH}\b", re.I)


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
    """The deny list inside the outside allowlist: anything denied, any health word at all (the strict list), a word of mixed alphabets, and the wide "I take / I use /
    I see / I have ...", family and doctor sentences in English, French, German and Twi, with no code-like exemption. Quotes, invisible characters, full-width
    letters, look-alike letters and a missing apostrophe do not help ("I’m on keppra", "Ive started")."""
    if mixed_alphabets(text):
        return True
    plain = fold_text(text)
    squeezed = plain.replace("'", "")
    return denied(plain) or health_related(plain) or bool(_OUTSIDE.search(squeezed))


def outside_ok(text: str) -> bool:
    """May this sentence go to an OUTSIDE writer? Only a work rule: it has a work token and nothing about people, no digit-letter blobs, long numbers or dates."""
    plain = clean_text(text)
    if outside_unsafe(text) or not _WORK_TOKEN.search(plain) or _PEOPLE.search(fold_text(plain)):
        return False
    names = [n for pair in _NAME_AFTER.findall(plain) for n in pair if n and not re.fullmatch(_TOOLS, n, re.I)]
    return not (names or _GLUED.search(plain) or _LONG_NUMBER.search(plain) or _DATE.search(plain))
