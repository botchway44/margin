"""More of the model observer (pin_observer.py): the pure answer parser, the writer check, and the quiet skips of propose().

No server and no model here: the writer is a plain function, the clock and the sleep are counted, the pins log goes to a tmp folder.
"""

import json
import threading
from collections.abc import Callable, Iterator
from contextlib import nullcontext
from pathlib import Path

import pytest

from chatstore import sourcelog
from chatstore.limits import PIN_AUTO_TEXT_CHARS, PIN_AUTO_USER_MESSAGE_CHARS, PIN_KEY_CHARS, PIN_OBSERVER_MIN_WORDS
from chatstore.node_writer import NodeWriter, make_writer
from chatstore.pin_observer import OUTPUT_MAX_CHARS, PinObserver, Proposal, parse_proposal, writer_allowed
from chatstore.providers import Providers

SENTENCE = "We are planning the Accra office move for early spring and the lease ends in April."  # 16 words
GOOD = {"text": "The lease ends in April.", "quote": "the lease ends in April.", "key": "lease-end"}


def writer_of(answer: str | Exception, name: str = "local-small") -> NodeWriter:
    def write(messages: list[dict], instruction: str) -> str:
        if isinstance(answer, Exception):
            raise answer
        return answer

    return NodeWriter(write, name, 10_000)


def observer_of(writer: Callable[[], NodeWriter | None], providers: Providers | None = None, *, deadline: float = 5.0, wait: float = 0.0) -> PinObserver:
    return PinObserver(lambda: True, writer, providers, deadline_seconds=deadline, wait_seconds=wait, sleep=lambda seconds: None, clock=lambda: 0.0)


def ask(observer: PinObserver, sentences: list[str] | None = None, still_ok: Callable[[], bool] = lambda: True,
        outside_trim: Callable[[list[str]], list[str]] = lambda s: s) -> tuple[object, object]:
    return observer.propose([SENTENCE] if sentences is None else sentences, still_ok, outside_trim)


def log_lines(tmp_path: Path) -> list[str]:
    sourcelog.configure(tmp_path / "logs")
    page = sourcelog.read(tmp_path / "logs", "pins", 50)
    return [] if page is None else page["lines"]


@pytest.fixture
def logs(tmp_path: Path) -> Iterator[None]:
    sourcelog.configure(tmp_path / "logs")
    yield
    sourcelog.configure(None)


# ---- parse_proposal: the one {text, quote, key} object, or nothing

def test_parse_proposal_takes_only_the_one_object_and_drops_everything_else() -> None:
    assert parse_proposal(json.dumps(GOOD)) == GOOD
    assert parse_proposal("  ```json\n" + json.dumps(GOOD) + "\n```  ") == GOOD
    no_key = parse_proposal(json.dumps({**GOOD, "key": None}))
    assert no_key is not None and no_key["key"] is None
    assert parse_proposal('{"text": "oops", "quote": }') is None  # not json
    assert parse_proposal('{"text": "' + "a" * PIN_AUTO_TEXT_CHARS + '", "quote": "q", "key": null}') is not None
    assert parse_proposal('{"text": "' + "a" * (PIN_AUTO_TEXT_CHARS + 1) + '", "quote": "q", "key": null}') is None
    assert parse_proposal('{"text": "t", "quote": "' + "q" * PIN_AUTO_USER_MESSAGE_CHARS + '", "key": null}') is not None
    assert parse_proposal('{"text": "t", "quote": "' + "q" * (PIN_AUTO_USER_MESSAGE_CHARS + 1) + '", "key": null}') is None
    assert parse_proposal('{"text": "t", "quote": "q", "key": "' + "k" * PIN_KEY_CHARS + '"}') is not None
    assert parse_proposal('{"text": "t", "quote": "q", "key": "' + "k" * (PIN_KEY_CHARS + 1) + '"}') is None
    assert parse_proposal('{"text": "t", "quote": "q", "key": 7}') is None
    assert parse_proposal('{"text": "t", "quote": "q", "extra": 1}') is None
    assert parse_proposal('{"text": "t", "quote": "q", "key": null, "key": null}') is None  # a repeated key is junk
    assert parse_proposal('{"text": "   ", "quote": "q", "key": null}') is None
    assert parse_proposal('{"text": "t", "quote": "", "key": null}') is None
    assert parse_proposal("x" * (OUTPUT_MAX_CHARS + 1)) is None
    assert parse_proposal(None) is None and parse_proposal({"text": "t"}) is None and parse_proposal([]) is None
    assert parse_proposal("[" + json.dumps(GOOD) + "]") is None and parse_proposal("```json\n{}\n```") is None


# ---- writer_allowed: an outside writer only with the saved choice AND allowExternal

def test_writer_allowed_needs_the_saved_choice_and_allow_external(tmp_path: Path) -> None:
    providers = Providers(tmp_path / "summarizer.json", tmp_path / "run", local_available=True, binaries={"claude": "/bin/claude"})
    local = writer_of("{}", "local-small")
    outside = writer_of("{}", "claude")
    assert writer_allowed(local, providers) is True  # a writer that stays on this machine is always allowed
    assert writer_allowed(outside, providers) is False  # nothing saved: the choice falls back to the local model
    assert writer_allowed(outside, None) is False
    providers.choose("claude", "haiku", allow_external=True)
    assert writer_allowed(outside, providers) is True  # the saved choice is claude, with the tick on
    assert writer_allowed(local, providers) is True  # staying home is still fine whatever the saved choice
    providers.config_path.write_text('{"provider": "claude", "model": "haiku", "allowExternal": false}', encoding="utf-8")  # the tick taken away
    assert writer_allowed(outside, providers) is False
    assert writer_allowed(local, providers) is True


# ---- propose: the writer is asked again, the gates are quiet, the lock is one at a time

def test_a_broken_writer_choice_is_quiet_and_logged(logs: None, tmp_path: Path) -> None:
    def broken() -> NodeWriter:
        raise OSError("no settings")

    assert ask(observer_of(broken)) == (None, None)
    assert any("observer.skip" in line and "OSError" in line for line in log_lines(tmp_path))


def test_no_writer_at_all_is_quiet_and_logged(logs: None, tmp_path: Path) -> None:
    assert ask(observer_of(lambda: None)) == (None, None)
    assert any("no-model" in line for line in log_lines(tmp_path))


def test_a_writer_the_settings_no_longer_allow_is_not_called(logs: None, tmp_path: Path) -> None:
    calls: list[str] = []

    def chosen() -> NodeWriter:
        calls.append("claude")
        return writer_of("{}", "claude")  # leaves the machine, but nothing is saved with allowExternal

    assert ask(observer_of(chosen)) == (None, None)
    assert calls == ["claude"]
    assert any("not-allowed" in line for line in log_lines(tmp_path))


def test_a_chat_that_is_off_while_the_observer_waits_sends_nothing(logs: None, tmp_path: Path) -> None:
    ticks = [0.0]

    def clock() -> float:
        return ticks[0]

    def sleep(seconds: float) -> None:
        ticks[0] += seconds

    observer = PinObserver(lambda: False, lambda: writer_of(json.dumps(GOOD)), None, deadline_seconds=5.0, wait_seconds=1.0, sleep=sleep, clock=clock)
    assert ask(observer) == (None, None)
    assert ticks == [1.0]  # it waited the whole wait and then gave up for this reply
    assert any("busy" in line for line in log_lines(tmp_path))


def test_a_chat_made_private_before_the_call_sends_nothing(logs: None, tmp_path: Path) -> None:
    assert ask(observer_of(lambda: writer_of(json.dumps(GOOD))), still_ok=lambda: False) == (None, None)
    assert any("chat-off" in line for line in log_lines(tmp_path))


def test_fewer_words_than_the_minimum_are_never_sent(logs: None, tmp_path: Path) -> None:
    assert ask(observer_of(lambda: writer_of(json.dumps(GOOD))), sentences=["one two three"]) == (None, None)
    assert ask(observer_of(lambda: writer_of(json.dumps(GOOD))), sentences=[]) == (None, None)
    enough = " ".join(["word"] * PIN_OBSERVER_MIN_WORDS)
    assert ask(observer_of(lambda: writer_of(json.dumps(GOOD))), sentences=[enough]) == (
        Proposal(GOOD, "auto-model", "local-small", False, [enough]), None)
    assert any("nothing-to-send" in line for line in log_lines(tmp_path))


def test_a_writer_that_fails_gives_no_pin_and_no_error(logs: None, tmp_path: Path) -> None:
    assert ask(observer_of(lambda: writer_of(RuntimeError("down")))) == (None, None)
    assert any("RuntimeError" in line for line in log_lines(tmp_path))


def test_an_answer_that_is_not_one_object_gives_no_pin(logs: None, tmp_path: Path) -> None:
    assert ask(observer_of(lambda: writer_of("I think nothing qualifies"))) == (None, None)
    assert any("nothing-or-junk" in line for line in log_lines(tmp_path))


def test_a_slow_writer_ends_at_the_deadline_and_the_lock_is_free_again(logs: None, tmp_path: Path) -> None:
    release = threading.Event()

    def slow(messages: list[dict], instruction: str) -> str:
        release.wait(5)
        return json.dumps(GOOD)

    observer = PinObserver(lambda: True, lambda: NodeWriter(slow, "local-small", 10_000), None, deadline_seconds=0.05, wait_seconds=0.0,
                           sleep=lambda seconds: None, clock=lambda: 0.0)
    assert ask(observer) == (None, None)
    assert observer.busy  # the call is still in flight: the next reply must not stack on it
    assert ask(observer) == (None, None)
    assert any("slow" in line for line in log_lines(tmp_path))
    assert any("busy-call" in line for line in log_lines(tmp_path))
    release.set()


def test_a_local_writer_never_trims_and_never_says_it_left(logs: None, tmp_path: Path) -> None:
    def outside_trim(sentences: list[str]) -> list[str]:
        return []

    assert ask(observer_of(lambda: writer_of(json.dumps(GOOD))), outside_trim=outside_trim) == (
        Proposal(GOOD, "auto-model", "local-small", False, [SENTENCE]), None)


def test_the_local_writer_is_built_from_the_saved_choice(tmp_path: Path) -> None:
    providers = Providers(tmp_path / "summarizer.json", tmp_path / "run", local_available=True, binaries={})
    writer = make_writer(providers, lambda: nullcontext("http://127.0.0.1:1"))
    assert writer is not None and writer.name == "local-small" and writer.write_within is not None
    assert make_writer(providers, None) is None
    assert writer_allowed(writer, providers) is True