"""Pins C-251: a secret VALUE is masked and the sentence is kept (docs/plans/pins.md, sensitive facts). Checks the code rules, the local model observer and the
store end to end with a real tmp folder; every secret here is invented and built from parts."""

import json
from pathlib import Path

import pytest

from chatstore.autopin_masked import masked_for_pin
from chatstore.autopins import AutoPins
from chatstore.chatdirs import ChatDirs
from chatstore.pin_observer import PinObserver
from chatstore.pins import PinStore

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
PW = "hunt" + "er2"
PIN = "48" + "21"
KEY = "sk-" + "abcdefghij" + "12345"
CARD = "4111 1111 " + "1111 1111"
SECRETS = [PW, PIN, KEY, CARD, "4111"]


def user(text: str, mid: str = "m-user-1") -> dict:
    return {"id": mid, "role": "user", "content": text, "timestamp": 1}


def reply(text: str = "Understood.", mid: str = "m-asst-1") -> dict:
    return {"id": mid, "role": "assistant", "content": text, "timestamp": 2}


@pytest.fixture
def store(tmp_path: Path) -> PinStore:
    return PinStore(ChatDirs.at(tmp_path / "margin-data"), lambda conv: None)


@pytest.fixture
def auto(store: PinStore) -> AutoPins:
    return AutoPins(store)


def made(out: dict) -> list[str]:
    return [m["pin"]["text"] for m in out["made"]]


def everything_on_disk(tmp_path: Path) -> str:
    return "\n".join(p.read_text() for p in (tmp_path / "margin-data").rglob("*") if p.is_file())


def test_a_secret_sentence_keeps_its_rule_with_the_value_masked(auto: AutoPins, store: PinStore, tmp_path: Path):
    out = auto.observe(CONV, [user(f"My password is {PW}, always run the tests first."), reply()])
    assert made(out) == ["My password is [hidden], always run the tests first."]
    assert out["made"][0]["pin"]["quote"] == "My password is [hidden], always run the tests first."
    assert PW not in everything_on_disk(tmp_path) and PW not in json.dumps(out)


def test_a_sentence_with_two_secrets_masks_both(auto: AutoPins, tmp_path: Path):
    out = auto.observe(CONV, [user(f"My password is {PW}, my PIN is {PIN}, always run the tests first."), reply()])
    assert len(made(out)) == 1 and made(out)[0].count("[hidden]") == 2
    disk = everything_on_disk(tmp_path)
    assert PW not in disk and PIN not in disk


@pytest.mark.parametrize("line", ["Remember that my PIN entry screen needs 6 digits."])
def test_a_sentence_with_no_secret_is_pinned_unchanged(auto: AutoPins, line: str):
    assert made(auto.observe(CONV, [user(line), reply()])) == [line]


def test_a_card_number_or_an_api_key_is_masked_and_the_rule_kept(auto: AutoPins, tmp_path: Path):
    out = auto.observe(CONV, [user(f"Always use the test card {CARD} for checkout."), reply()])
    assert made(out) == ["Always use the test card [hidden] for checkout."]
    out = auto.observe(CONV, [user(f"Never commit {KEY} to the repo.", "m-user-2"), reply(mid="m-asst-2")])
    assert made(out) == ["Never commit [hidden] to the repo."]
    disk = everything_on_disk(tmp_path)
    assert all(secret not in disk for secret in SECRETS)


@pytest.mark.parametrize("line", [f"My password is {PW} and I take lamotrigine.", f"My password is {PW}.", f"Always remember my PIN is {PIN}.",
                                  "My password is a long phrase about rivers.", f"My date of birth is 4 May 1990 and my PIN is {PIN}.",
                                  f"Always remember that my wife takes lamotrigine and my PIN is {PIN}."])
def test_a_masked_sentence_with_health_or_nothing_left_is_refused(auto: AutoPins, line: str):
    assert made(auto.observe(CONV, [user(line), reply()])) == []


def test_the_bare_word_alone_never_lets_a_value_through(auto: AutoPins):
    assert made(auto.observe(CONV, [user(f"Always remember that password {PW} works."), reply()])) == []


def test_saying_it_twice_makes_one_pin(auto: AutoPins, store: PinStore):
    line = f"My password is {PW}, always run the tests first."
    auto.observe(CONV, [user(line), reply()])
    auto.observe(CONV, [user(line, "m-user-2"), reply(mid="m-asst-2")])
    assert [p["text"] for p in store.read(CONV)["pins"]] == ["My password is [hidden], always run the tests first."]


def test_undo_then_restating_with_the_same_secret_stays_blocked(auto: AutoPins, store: PinStore):
    line = f"My password is {PW}, always run the tests first."
    pin = auto.observe(CONV, [user(line), reply()])["made"][0]["pin"]
    store.remove(CONV, pin["id"])
    again = auto.observe(CONV, [user(line, "m-user-2"), reply(mid="m-asst-2")])
    assert made(again) == [] and store.read(CONV)["pins"] == []


def test_the_masked_words_are_what_the_tombstone_and_the_quote_check_use(store: PinStore):
    from chatstore import pin_marks
    masked = "My password is [hidden], always run the tests first."
    mark = pin_marks.make_mark(masked, None, masked)
    assert pin_marks.matches(mark, masked, None, masked)


def test_the_narrow_check_keeps_every_shape_rule(auto: AutoPins):
    assert masked_for_pin("Always run the password reset tests before merging.") is None  # fail closed: a password word must be the label of a hidden value
    assert masked_for_pin("Remember that my PIN entry screen needs 6 digits.") is not None
    long_token = "Always send Zq81" + "xLm04-TrWvB92_Aa7Bb3Cc9Dd then wait."  # a long mixed token with - and _ the mask does not see: still refused
    assert masked_for_pin(long_token) is None
    assert masked_for_pin("Never share the " + "-----BEGIN" + " PRIVATE KEY----- block.") is None
    assert masked_for_pin("My security answer is Fluffy and I always say so.") is None


# ---------------------------------------------------------------- the local model observer


class Recorder:
    """A fake local model: records everything it is shown and proposes the first sentence it was shown."""

    def __init__(self) -> None:
        self.shown: list[str] = []

    def writer(self):
        from chatstore.node_writer import NodeWriter

        def write(messages: list[dict], instruction: str) -> str:
            self.shown.append(json.dumps(messages))
            sentences = json.loads(messages[0]["content"])["what the person wrote (sentences)"]
            return json.dumps({"text": sentences[0], "quote": sentences[0], "key": None})

        return NodeWriter(write, "local-small", 10_000)


def test_the_local_model_sees_and_pins_only_the_masked_sentence(store: PinStore, tmp_path: Path):
    fake = Recorder()
    auto = AutoPins(store, observer=PinObserver(lambda: True, fake.writer, wait_seconds=0.0))
    line = f"We agreed that my password is {PW}, so we keep the release notes short and clear for everybody."
    out = auto.observe(CONV, [user(line), reply("Noted, that gives us a clear plan to work from.")])
    assert fake.shown and all(secret not in "".join(fake.shown) for secret in SECRETS)
    assert "[hidden]" in fake.shown[0]
    assert len(made(out)) == 1 and PW not in json.dumps(out) and PW not in everything_on_disk(tmp_path)


def test_the_local_model_is_not_asked_when_only_a_secret_is_left(store: PinStore):
    fake = Recorder()
    auto = AutoPins(store, observer=PinObserver(lambda: True, fake.writer, wait_seconds=0.0))
    auto.observe(CONV, [user(f"My password is {PW} and my PIN is {PIN} for the office door safe."), reply("Noted, that is a long answer for you.")])
    assert fake.shown == []


def test_a_model_that_hands_back_the_secret_sentence_is_dropped(store: PinStore):
    from chatstore.node_writer import NodeWriter
    auto = AutoPins(store, observer=PinObserver(lambda: True, lambda: NodeWriter(lambda m, i: json.dumps({"text": f"my password is {PW}", "quote": f"my password is {PW}", "key": None}), "local-small", 10_000), wait_seconds=0.0))
    out = auto.observe(CONV, [user("We plan the Accra office move for early spring and the lease ends in April."), reply("Noted, a clear plan.")])
    assert made(out) == []


# ---------------------------------------------------------------- review fixes (PR #196)

BARE_WORD_SECRETS = [("Always log in to staging with the password sunflower.", "sunflower"), ("Always use our password sunflower on staging.", "sunflower"),
                     ("Always use the root password toor on test boxes.", "toor"), ("Never change the default password admin on routers.", "admin"),
                     ("Always use Password Bluebird on staging.", "Bluebird"), ("Always use password 'letmein' on staging.", "letmein"),
                     ("We agreed the staging login uses password bluebird and we keep the release notes short and clear for everybody.", "bluebird"),
                     ("Always use passwords are bluebird and robin on staging.", "robin")]


@pytest.mark.parametrize("line,value", BARE_WORD_SECRETS)
def test_a_bare_password_followed_by_its_value_is_never_pinned_or_shown(store: PinStore, tmp_path: Path, line: str, value: str):
    fake = Recorder()
    auto = AutoPins(store, observer=PinObserver(lambda: True, fake.writer, wait_seconds=0.0))
    out = auto.observe(CONV, [user(line), reply("Noted, that gives us a clear plan to work from.")])
    assert made(out) == [] and value not in "".join(fake.shown) and value not in everything_on_disk(tmp_path) and value not in json.dumps(out)


PASSPHRASE = "purple monkey dishwasher river lamp sofa chair"
TAIL = ("river", "lamp", "sofa", "chair")


@pytest.mark.parametrize("line", [f"We agreed that my passphrase is {PASSPHRASE}, so we keep the release notes short and clear for everybody.",
                                  f"We keep the release notes short and clear for everybody and we agreed my passphrase is {PASSPHRASE}.",
                                  f"We keep the release notes short and clear for everybody and we agreed my password is {PASSPHRASE}."])
def test_a_long_passphrase_leaves_no_word_for_the_pin_or_the_model(store: PinStore, tmp_path: Path, line: str):
    fake = Recorder()
    auto = AutoPins(store, observer=PinObserver(lambda: True, fake.writer, wait_seconds=0.0))
    out = auto.observe(CONV, [user(line), reply("Noted, that gives us a clear plan to work from.")])
    seen = "".join(fake.shown) + json.dumps(out) + everything_on_disk(tmp_path)
    assert made(out) == [] and not any(word in seen for word in TAIL)


def test_a_card_number_with_a_label_leaves_no_trailing_digits(auto: AutoPins, tmp_path: Path):
    out = auto.observe(CONV, [user(f"Always lock the screen, my card number is {CARD}."), reply()])
    assert "1111" not in json.dumps(out) + everything_on_disk(tmp_path)


@pytest.mark.parametrize("line,expected", [(f"Always run the tests first, my password is {PW}.", "Always run the tests first, my password is [hidden]"),
                                           (f"Always lock the screen, my PIN is {PIN}.", "Always lock the screen, my PIN is [hidden]"),
                                           (f"My password is {PW}, always run the tests first.", "My password is [hidden], always run the tests first.")])
def test_a_masked_sentence_is_masked_exactly_once_and_nothing_is_cut(auto: AutoPins, line: str, expected: str):
    from chatstore.mask_sensitive import mask_sensitive  # the mask itself takes a closing full stop with the value; the pin is exactly that once-masked sentence
    assert mask_sensitive(line).rstrip(".") == expected.rstrip(".")
    assert made(auto.observe(CONV, [user(line), reply()])) == [expected]


def test_a_secret_with_no_comma_is_refused_not_cut(auto: AutoPins):
    assert made(auto.observe(CONV, [user(f"My password is {PW} always run the tests first."), reply()])) == []


def test_a_negated_secret_is_never_pinned_as_the_flipped_statement(auto: AutoPins):
    assert made(auto.observe(CONV, [user(f"My password is not {PW}, always run the tests first."), reply()])) == []


def test_text_is_never_fed_to_the_mask_a_second_time(auto: AutoPins, monkeypatch: pytest.MonkeyPatch):
    from chatstore import autopin_masked
    inputs: list[str] = []
    real = autopin_masked.mask_sensitive

    def spy(text: str) -> str:
        inputs.append(text)
        return real(text)

    monkeypatch.setattr(autopin_masked, "mask_sensitive", spy)
    auto.observe(CONV, [user(f"Always run the tests first, my password is {PW}."), reply()])
    assert inputs and all("[hidden]" not in text for text in inputs)


# ---------------------------------------------------------------- second review: "password" is allowed only before an ordinary noun

SECOND_REVIEW = [
    ("Always log in to staging with the password sunflower.", "sunflower"), ("Always use the root password toor on the dev box.", "toor"),
    ("Always use password 'letmein' on staging.", "letmein"), ("Always use Password Bluebird on staging.", "Bluebird"),
    ("The passwords are bluebird and robin, always use them.", "bluebird|robin"), ("Always log in with pasword sunflower.", "sunflower"),
    ("My pasword is sunflower, always run the tests first.", "sunflower"), ("My passwrod is sunflower, always run the tests first.", "sunflower"),
    ("Always use the passowrd sunflower on staging.", "sunflower"), ("Always log in with sunflower as the password.", "sunflower"),
    ("Always log in using sunflower for the password.", "sunflower"), ("Always authenticate via password sunflower.", "sunflower"),
    ("Always log in with the password being sunflower.", "sunflower"), ("Always log in to staging using password sunflower.", "sunflower"),
    ("Always log in with password=sunflower on staging.", "sunflower"), ("Always type hunter2 when it asks for the password.", "hunter2"),
    ("Always use hunter2 as my password on staging.", "hunter2"), ("My password used to be hunter2, always run the tests first.", "hunter2"),
    ("My password: hunter2 always run the tests first.", "hunter2"), ("My password is hunter2 and always run the tests first.", "hunter2"),
    ("Always use the staging server, the password is sunflower.", "sunflower"), ("Always remember that sunflower is the password.", "sunflower"),
    ("Always type sunflower into the password field.", "sunflower"), ("Always log in with sunflower, the staging password.", "sunflower"),
    ("Always use the password “sunflower” on staging.", "sunflower"), ("Always use the password (sunflower) on staging.", "sunflower"),
    ("Always use the Passwort sonnenblume on staging.", "sonnenblume"), ("Always use the contraseña girasol on staging.", "girasol"),
    ("Mi contraseña es girasol, siempre ejecuta las pruebas primero.", "girasol"), ("Mon mot de passe est tournesol, always run the tests first.", "tournesol"),
    ("My cvc is 123, always use it for test checkouts.", "123"), ("My creds are admin/sunflower, always use them on staging.", "sunflower"),
    ("Always use creds admin/sunflower on staging.", "sunflower"), ("Always log in with sunflower password on staging.", "sunflower"),
]


@pytest.mark.parametrize("line,values", SECOND_REVIEW)
def test_second_review_a_password_value_never_reaches_a_pin_the_disk_or_the_model(store: PinStore, tmp_path: Path, line: str, values: str):
    fake = Recorder()
    auto = AutoPins(store, observer=PinObserver(lambda: True, fake.writer, wait_seconds=0.0))
    out = auto.observe(CONV, [user(line + " We keep the release notes short and clear for the whole team."), reply("Noted, that gives us a clear plan to work from.")])
    seen = ("".join(fake.shown) + json.dumps(out) + everything_on_disk(tmp_path)).lower()
    assert not any(v.lower() in seen for v in values.split("|"))
    assert all(v.lower() not in text.lower() for text in made(out) for v in values.split("|"))


@pytest.mark.parametrize("line", ["Always run the password reset tests before merging.", "Never store passwords in plain text.", "Always run the password isolation tests before merging.",
                                  "Always keep the password field masked.", "Always hash passwords with bcrypt before storing.", "Always check password strength on the signup form."])
def test_third_review_a_generic_password_sentence_is_refused_like_main_does(auto: AutoPins, line: str):
    assert made(auto.observe(CONV, [user(line), reply()])) == []


def test_third_review_a_pin_entry_rule_with_no_password_word_still_pins(auto: AutoPins):
    line = "Remember that my PIN entry screen needs 6 digits."
    assert made(auto.observe(CONV, [user(line), reply()])) == [line]


CASES = [tuple(row.split(" ||| ")) for row in (Path(__file__).parent / "pins_masking_cases.txt").read_text().splitlines() if row.strip()]


@pytest.mark.parametrize("line,values", CASES)
def test_third_review_no_password_wording_leaks_a_value(store: PinStore, tmp_path: Path, line: str, values: str):
    fake = Recorder()
    auto = AutoPins(store, observer=PinObserver(lambda: True, fake.writer, wait_seconds=0.0))
    out = auto.observe(CONV, [user(line + " We keep the release notes short and clear for the whole team."), reply("Noted, that gives us a clear plan to work from.")])
    seen = ("".join(fake.shown) + json.dumps(out) + everything_on_disk(tmp_path)).lower()
    assert not any(v.lower() in seen for v in values.strip().split("|"))


