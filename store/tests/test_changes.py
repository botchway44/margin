"""The book of prepared changes (changes.py), without any Google: a stub backend, the digest vectors shared with the desktop app, and the HTTP routes.

What must hold whatever service a change belongs to: the order of the approval steps, one approval writes once even when two arrive together,
a partial write is reported and never retried, and only the desktop app's pairing token plus its signature can approve over HTTP.
"""

import json
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import ed25519
from chatstore.approval import Approver, approve_message, change_message
from chatstore.bridge import SignedInBrowser
from chatstore.change_record import Cell, Change, Target
from chatstore.changes import (
    CELLS_PER_MINUTE,
    WAITING_IN_STORE,
    ChangeBook,
    ChangeError,
    ChangeFailed,
    ChangeStale,
)
from chatstore.db import Store
from chatstore.schedule import JobBook, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates

from test_schedule import Clock as SchedClock

HERE = Path(__file__).parent
SECRET = bytes(range(1, 33))
NOW = 1_800_000_000
UI_ORIGIN = "http://127.0.0.1:8123"
UI_HEADERS = {"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-site"}
PAIR = "p" * 24


class Clock:
    def __init__(self) -> None:
        self.t = float(NOW)

    def __call__(self) -> float:
        return self.t


class Stub:
    """A backend that remembers what it was asked and can be told to fail."""

    tool = "stub_update"

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.now: list = []
        self.applied = 0
        self.wrote: int | None = None
        self.fail_on: str | None = None
        self.hold = threading.Event()
        self.hold.set()

    def check(self, change):
        self.calls.append("check")
        if self.fail_on == "check":
            raise ChangeFailed("the account is gone", "a@x.com", "stub")

    def current(self, change):
        self.calls.append("current")
        if self.fail_on == "stale":
            raise ChangeStale("renamed")
        return [c.before for c in change.cells] if self.now == [] else self.now

    def shown(self, change):
        self.calls.append("shown")
        return [str(v) for v in self.now]

    def apply(self, change):
        self.calls.append("apply")
        self.hold.wait(5)
        if self.fail_on == "apply":
            raise ChangeFailed("Google said no")
        self.applied += 1
        return len(change.cells) if self.wrote is None else self.wrote

    def holds_new(self, change):
        self.calls.append("holds_new")
        return [c.a1 for c in change.cells][:1]


def make(
    conversation="chat-1",
    cells=(("A1", "old", "new"),),
    kind="write",
    id_="c-0123456789ab",
    undo_of="",
) -> Change:
    return Change(
        id_,
        "stub",
        conversation,
        "a@x.com",
        Target("sheet", 0, "Title", "Tab", ""),
        tuple(Cell(a, b, str(b), x) for a, b, x in cells),
        "RAW",
        NOW,
        NOW + 600,
        kind,
        undo_of,
    )


@pytest.fixture
def parts():
    clock, stub = Clock(), Stub()
    settings: dict[str, str] = {}
    book = ChangeBook(
        {"stub": stub}, lambda connector, tool: settings.get(tool, "ask"), clock
    )
    return book, stub, clock, settings


def yes(change: Change, key: bytes = SECRET) -> dict:
    digest = change.digest()
    return {
        "change_id": change.id,
        "digest": digest,
        "signature": ed25519.sign(key, change_message(change.id, digest)).hex(),
    }


def verifier(key: bytes = SECRET):
    public = ed25519.public_key(key)

    def verify(change_id, digest, signature):
        return (
            isinstance(signature, str)
            and len(signature) == 128
            and ed25519.verify(
                public, change_message(change_id, digest), bytes.fromhex(signature)
            )
        )

    return verify


# ---- the digest vectors, shared with the desktop app -------------------------------------------------------------------------


def from_json(record: dict) -> Change:
    t = record["target"]
    cells = tuple(
        Cell(c["a1"], c["before"], c["beforeShown"], c["after"])
        for c in record["cells"]
    )
    return Change(
        record["id"],
        record["connector"],
        "chat-1",
        record["account"],
        Target(
            t["spreadsheetId"],
            t["sheetId"],
            t["spreadsheetTitle"],
            t["tabTitle"],
            t["ownerNote"],
        ),
        cells,
        record["mode"],
        record["created"],
        record["expires"],
        record["kind"],
        record["undoOf"],
    )


def test_the_digest_vectors_match_the_store_and_the_desktop_app_checks_the_same_file():
    vectors = json.loads((HERE / "change-digest-vectors.json").read_text())
    assert len(vectors) >= 6
    for v in vectors:
        change = from_json(v["change"])
        assert change.canonical().decode() == v["canonical"], v["label"]
        assert change.digest() == v["digest"], v["label"]
    assert len({v["digest"] for v in vectors}) == len(vectors)


def test_every_part_of_a_change_that_matters_changes_the_digest():
    base = make(cells=(("A1", "old", "new"), ("B2", 1, 2)))
    other = [
        make(cells=(("A1", "old", "new2"), ("B2", 1, 2))),
        make(cells=(("A1", "older", "new"), ("B2", 1, 2))),
        make(cells=(("A1", "old", "new"), ("B2", "1", 2))),
        make(cells=(("A2", "old", "new"), ("B2", 1, 2))),
        make(cells=(("A1", "old", "new"),)),
        make(cells=(("B2", 1, 2), ("A1", "old", "new"))),
        make(kind="undo", cells=(("A1", "old", "new"), ("B2", 1, 2))),
        make(id_="c-0123456789ac", cells=(("A1", "old", "new"), ("B2", 1, 2))),
    ]
    assert len({base.digest(), *[c.digest() for c in other]}) == 1 + len(other)


# ---- the order of the steps ---------------------------------------------------------------------------------------------------


def test_the_steps_run_in_order_and_nothing_is_applied_before_the_stale_check(parts):
    book, stub, _, _ = parts
    change = make()
    book.add(change)
    done = book.approve(**yes(change), verify=verifier())
    assert (
        done["state"] == "written"
        and stub.calls == ["check", "current", "apply"]
        and stub.applied == 1
    )


def test_a_refused_signature_or_digest_reaches_no_backend_call(parts):
    book, stub, _, _ = parts
    change = make()
    book.add(change)
    for bad in (
        yes(change, key=bytes(range(9, 41))),
        {**yes(change), "digest": "f" * 64},
        {**yes(change), "signature": None},
    ):
        with pytest.raises(ChangeError):
            book.approve(**bad, verify=verifier())
    assert stub.calls == [] and book.get(change.id)["state"] == "waiting"


def test_two_approvals_arriving_together_write_once(parts):
    book, stub, _, _ = parts
    change = make()
    book.add(change)
    stub.hold.clear()  # the first approval stops inside the write
    results: list[object] = []

    def go():
        try:
            results.append(book.approve(**yes(change), verify=verifier())["state"])
        except ChangeError as error:
            results.append(error.status)

    first, second = threading.Thread(target=go), threading.Thread(target=go)
    first.start()
    time.sleep(0.3)
    second.start()
    time.sleep(0.3)
    stub.hold.set()
    first.join(5)
    second.join(5)
    assert sorted(results, key=str) == [409, "written"] and stub.applied == 1


def test_a_stale_backend_a_check_failure_and_a_count_that_does_not_match_each_end_the_change_without_a_retry(
    parts,
):
    book, stub, _, _ = parts
    for how, state in (("stale", "stale"), ("check", "failed")):
        change = make(id_=f"c-{how.encode().hex():0<12}"[:14])
        book.add(change)
        stub.fail_on = how
        assert book.approve(**yes(change), verify=verifier())["state"] == state
    stub.fail_on = None
    short = make(id_="c-00000000000a", cells=(("A1", "a", "b"), ("A2", "a", "b")))
    book.add(short)
    stub.wrote = 1
    done = book.approve(**yes(short), verify=verifier())
    assert (
        done["state"] == "failed"
        and "wrote 1 of 2 cells" in done["error"]
        and "A1" in done["error"]
        and stub.calls.count("apply") == 1
    )
    broken = make(id_="c-00000000000b")
    book.add(broken)
    stub.wrote, stub.fail_on = None, "apply"
    done = book.approve(**yes(broken), verify=verifier())
    assert (
        done["state"] == "failed"
        and "Google said no" in done["error"]
        and "holds_new" in stub.calls
    )


def test_the_reconnect_reason_travels_with_a_failed_change(parts):
    book, stub, _, _ = parts
    change = make()
    book.add(change)
    stub.fail_on = "check"
    done = book.approve(**yes(change), verify=verifier())
    assert (
        done["reconnect"] == {"account": "a@x.com", "service": "stub"}
        and done["state"] == "failed"
    )


def test_a_change_with_no_backend_or_blocked_is_not_written(parts):
    book, stub, _, settings = parts
    lost = make(id_="c-00000000000c")
    book.add(lost)
    book.backends.clear()
    assert (
        book.approve(**yes(lost), verify=verifier())["state"] == "failed"
        and stub.calls == []
    )
    book.backends["stub"] = stub
    blocked = make(id_="c-00000000000d")
    book.add(blocked)
    settings["stub_update"] = "blocked"
    assert (
        book.approve(**yes(blocked), verify=verifier())["state"] == "failed"
        and stub.calls == []
    )


# ---- limits -------------------------------------------------------------------------------------------------------------------


def test_fifty_waiting_changes_in_the_store_is_the_ceiling_across_chats(parts):
    book, _, _, _ = parts
    for n in range(WAITING_IN_STORE):
        book.add(make(conversation=f"chat-{n // 3}", id_=f"c-{n:012x}"))
    with pytest.raises(ChangeError, match="Too many changes are waiting"):
        book.add(make(conversation="chat-new", id_="c-ffffffffffff"))


def test_the_cells_per_minute_ceiling_counts_prepared_cells_not_approved_ones(parts):
    book, _, clock, _ = parts
    book.add(
        make(
            id_="c-000000000001", cells=tuple((f"A{i}", "a", "b") for i in range(1, 51))
        )
    )
    book.deny("c-000000000001")
    for n in range(2, 5):
        book.add(
            make(
                id_=f"c-{n:012x}",
                cells=tuple((f"A{i}", "a", "b") for i in range(1, 51)),
            )
        )
        book.deny(f"c-{n:012x}")
    with pytest.raises(ChangeError, match=f"{CELLS_PER_MINUTE} cells"):
        book.room("chat-1", 1)
    book.room("chat-2", 50)  # another chat has its own minute
    clock.t += 61
    book.room("chat-1", 50)


def test_a_finished_change_that_nothing_can_undo_is_forgotten_after_six_hours_but_a_waiting_one_is_not(
    parts,
):
    book, _, clock, _ = parts
    done, waiting = (
        make(id_="c-00000000000e"),
        make(id_="c-00000000000f", conversation="chat-2"),
    )
    book.add(done)
    book.deny(done.id)
    book.add(waiting)
    clock.t += 7 * 3600
    book.add(make(id_="c-000000000010", conversation="chat-3"))
    assert "c-00000000000e" not in book._entries and "c-00000000000f" in book._entries


# ---- the key: a job approval and a change approval cannot stand in for each other ------------------------------------------------


def test_the_two_approval_messages_have_different_prefixes_and_the_approver_checks_changes_without_a_shortcut(
    tmp_path,
):
    assert change_message("c-1", "d").startswith(
        b"llama-ui-lab change v1:"
    ) and approve_message("c-1", "d").startswith(b"llama-ui-lab approve v1:")
    approver = Approver(tmp_path / "approver.json")
    assert (
        approver.verify_change("c-1", "d", "00" * 64) is False
    )  # no key registered yet: nothing can be approved
    approver.register(ed25519.public_key(SECRET).hex())
    good = ed25519.sign(SECRET, change_message("c-1", "d")).hex()
    assert approver.verify_change("c-1", "d", good) and not approver.verify(
        "c-1", "d", good
    )  # a change signature is not a job signature
    assert not approver.verify_change(
        "c-1", "d", ed25519.sign(SECRET, approve_message("c-1", "d")).hex()
    )  # and a job signature is not a change signature
    assert (
        not approver.verify_change("c-2", "d", good)
        and not approver.verify_change("c-1", "e", good)
        and not approver.verify_change("c-1", "d", None)
        and not approver.verify_change("c-1", "d", good[:-2])
    )


# ---- over HTTP: who may do what -------------------------------------------------------------------------------------------------


class Served:
    def __init__(self, tmp_path) -> None:
        self.book, self.stub = ChangeBook({"stub": Stub()}, None, Clock()), None
        sched = Scheduler(
            JobBook(tmp_path),
            lambda job, stop: None,
            Updates(tmp_path / "updates.json", clock=SchedClock()),
            clock=SchedClock(),
        )
        sched.approver.register(ed25519.public_key(SECRET).hex())
        self.bridge = SignedInBrowser()
        self.bridge.hello(PAIR)
        self.server = make_server(
            Store(str(tmp_path / "c.db")),
            0,
            {UI_ORIGIN},
            scheduler=sched,
            bridge=self.bridge,
            changes=self.book,
        )
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        with urllib.request.urlopen(
            urllib.request.Request(self.base + "/api/ui-token", headers=UI_HEADERS),
            timeout=10,
        ) as r:
            self.page = json.loads(r.read())["token"]

    def send(self, method, path, body=None, page=False, desktop=False):
        headers = {"content-type": "application/json"}
        if page:
            headers["x-margin-ui"] = self.page
        if desktop:
            headers["x-bridge-token"] = PAIR
        request = urllib.request.Request(
            self.base + path,
            json.dumps(body).encode() if body is not None else None,
            headers,
            method=method,
        )
        try:
            with urllib.request.urlopen(request, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def served(tmp_path):
    s = Served(tmp_path)
    yield s
    s.close()


def test_the_record_is_never_an_open_get_the_page_or_the_desktop_app_may_read_it(
    served,
):
    change = make()
    served.book.add(change)
    assert served.send("GET", f"/api/changes/{change.id}")[0] == 403
    assert (
        served.send("GET", f"/api/changes/{change.id}?convId=chat-1", page=True)[1][
            "change"
        ]["cells"][0]["after"]
        == "new"
    )
    # a card names its chat: another chat's change is "no such change", and no chat at all is refused
    assert served.send("GET", f"/api/changes/{change.id}?convId=chat-2", page=True)[0] == 404
    assert served.send("GET", f"/api/changes/{change.id}", page=True)[0] == 400
    status, body = served.send("GET", f"/api/changes/{change.id}", desktop=True)
    assert status == 200 and body["change"]["state"] == "waiting"
    wrong = urllib.request.Request(
        served.base + f"/api/changes/{change.id}", headers={"x-bridge-token": "q" * 24}
    )
    with pytest.raises(urllib.error.HTTPError) as refused:
        urllib.request.urlopen(wrong, timeout=10)
    assert refused.value.code == 403
    assert (
        served.send("GET", "/api/changes/c-000000000000?convId=chat-1", page=True)[0]
        == 404
        and served.send("GET", "/api/changes/not-an-id?convId=chat-1", page=True)[0]
        == 400
    )


def test_a_web_page_cannot_approve_even_with_a_valid_signature_only_the_desktop_app_can(
    served,
):
    change = make()
    served.book.add(change)
    body = {
        "id": change.id,
        "digest": change.digest(),
        "signature": yes(change)["signature"],
    }
    assert (
        served.send("POST", "/api/changes/approve", body)[0] == 403
    )  # no token at all
    assert (
        served.send("POST", "/api/changes/approve", body, page=True)[0] == 403
    )  # the page's token is not enough
    assert (
        served.send("POST", "/api/changes/approve", body, desktop=True, page=False)[0]
        == 200
    )  # the desktop app's token with the signature
    assert served.book.backends["stub"].applied == 1
    assert (
        served.send("POST", "/api/changes/approve", body, desktop=True)[0] == 409
    )  # replayed


def test_the_desktop_token_without_a_signature_does_not_approve(served):
    change = make()
    served.book.add(change)
    status, body = served.send(
        "POST",
        "/api/changes/approve",
        {"id": change.id, "digest": change.digest()},
        desktop=True,
    )
    assert status == 403 and served.book.backends["stub"].applied == 0
    status, _ = served.send(
        "POST",
        "/api/changes/approve",
        {
            "id": change.id,
            "digest": change.digest(),
            "signature": ed25519.sign(
                SECRET, approve_message(change.id, change.digest())
            ).hex(),
        },
        desktop=True,
    )
    assert status == 403


def test_deny_and_undo_need_the_page_token_and_the_desktop_token_alone_cannot_deny(
    served,
):
    change = make()
    served.book.add(change)
    mine = {"id": change.id, "convId": "chat-1"}
    assert served.send("POST", "/api/changes/deny", mine)[0] == 403
    assert served.send("POST", "/api/changes/deny", mine, desktop=True)[0] == 403
    status, body = served.send("POST", "/api/changes/deny", mine, page=True)
    assert status == 200 and body["change"]["state"] == "denied"
    assert served.send("POST", "/api/changes/undo", mine, page=True)[0] == 409
    assert served.send("POST", "/api/changes/undo", mine)[0] == 403


def test_deny_and_undo_belong_to_the_chat_the_card_is_in(served):
    change = make()  # prepared in chat-1
    served.book.add(change)
    for action in ("deny", "undo"):
        # another chat, no chat, and a chat id that is not an id: the same plain refusal, and nothing changes
        other = served.send(
            "POST",
            f"/api/changes/{action}",
            {"id": change.id, "convId": "chat-2"},
            page=True,
        )
        assert other[0] == 404 and other[1]["error"] == "There is no such change."
        assert (
            served.send("POST", f"/api/changes/{action}", {"id": change.id}, page=True)[
                0
            ]
            == 400
        )
        assert (
            served.send(
                "POST",
                f"/api/changes/{action}",
                {"id": change.id, "convId": "../chat-1"},
                page=True,
            )[0]
            == 400
        )
    assert served.book.get(change.id)["state"] == "waiting"
    assert (
        served.send(
            "POST",
            "/api/changes/deny",
            {"id": change.id, "convId": "chat-1"},
            page=True,
        )[0]
        == 200
    )
    # an undo is checked the same way: only the chat that wrote can ask for it
    written = make(id_="c-0000000000aa")
    served.book.add(written)
    served.book.approve(**yes(written), verify=verifier())
    assert (
        served.send(
            "POST",
            "/api/changes/undo",
            {"id": written.id, "convId": "chat-2"},
            page=True,
        )[0]
        == 404
    )
    assert (
        served.send(
            "POST",
            "/api/changes/undo",
            {"id": written.id, "convId": "chat-1"},
            page=True,
        )[0]
        == 200
    )


def test_a_request_that_is_not_json_or_is_too_big_is_refused(served):
    raw = urllib.request.Request(
        served.base + "/api/changes/deny",
        b"x" * 20000,
        {"content-type": "application/json", "x-margin-ui": served.page},
        method="POST",
    )
    with pytest.raises(urllib.error.HTTPError) as big:
        urllib.request.urlopen(raw, timeout=10)
    assert big.value.code == 413
    text = urllib.request.Request(
        served.base + "/api/changes/deny",
        b"{}",
        {"content-type": "text/plain", "x-margin-ui": served.page},
        method="POST",
    )
    with pytest.raises(urllib.error.HTTPError) as ctype:
        urllib.request.urlopen(text, timeout=10)
    assert ctype.value.code == 415
    assert (
        served.send(
            "POST", "/api/changes/deny", {"id": 5, "convId": "chat-1"}, page=True
        )[0]
        == 400
    )


class Ticker:
    def __init__(self, t: float) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def real_clock_book():
    """A book on its real clocks (so the wall clock and the monotonic one are separate), each replaced by a ticker we move by hand."""
    stub = Stub()
    book = ChangeBook({"stub": stub}, None)
    book.clock, book.mono = Ticker(float(NOW)), Ticker(1000.0)
    return book, stub


def test_setting_the_wall_clock_back_does_not_revive_an_expired_change():
    book, stub = real_clock_book()
    change = make()
    book.add(change)
    book.mono.t += 601  # ten minutes pass
    book.clock.t -= 3600  # and someone sets the clock back an hour
    done = book.approve(
        change.id, change.digest(), yes(change)["signature"], verifier()
    )
    assert done["state"] == "expired" and stub.applied == 0


def test_a_change_still_waiting_is_approved_even_if_the_wall_clock_jumps_forward():
    """Positive control for the test above: only the monotonic clock decides."""
    book, stub = real_clock_book()
    change = make()
    book.add(change)
    book.mono.t += 30
    book.clock.t += 7200
    done = book.approve(
        change.id, change.digest(), yes(change)["signature"], verifier()
    )
    assert done["state"] == "written" and stub.applied == 1


def test_a_real_book_decides_deadlines_on_the_monotonic_clock_and_shows_the_wall_clock():
    book = ChangeBook({"stub": Stub()}, None)
    assert book.mono is time.monotonic and book.clock is time.time
    fake = ChangeBook({"stub": Stub()}, None, Ticker(5.0))
    assert fake.mono is fake.clock  # a test's one clock replaces both
