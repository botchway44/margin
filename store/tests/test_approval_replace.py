"""Replacing the approval key (C-70). The key is the only thing that makes a job's approval real, so a swap must need
a fresh nonce, a signature from the new key, AND a person's yes on this Mac. No web page, model or remote caller can do it."""

import json
import threading
import urllib.error
import urllib.request

import pytest

from chatstore import ed25519
from chatstore.approval import ApprovalError, Approver, approve_message, confirm_message
from chatstore.db import Store
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.updates import Updates

OLD = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")  # the key whose private half was lost
NEW = bytes(range(1, 33))
THIRD = bytes(range(2, 34))
OLD_PUB, NEW_PUB, THIRD_PUB = (ed25519.public_key(k).hex() for k in (OLD, NEW, THIRD))


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


class Person:
    """Stands in for the native macOS dialog: counts how often it was shown and answers as told."""

    def __init__(self, answer: bool = True) -> None:
        self.answer = answer
        self.shown = 0

    def __call__(self) -> bool:
        self.shown += 1
        return self.answer


def make(tmp_path, answer=True):
    clock, person = Clock(), Person(answer)
    approver = Approver(tmp_path / "approver.json", confirmer=person, clock=clock)
    approver.register(OLD_PUB)
    return approver, person, clock


def proof(secret: bytes, nonce: str, public: str) -> str:
    return ed25519.sign(secret, confirm_message(nonce, public)).hex()


def test_a_confirmed_replacement_swaps_the_key_and_voids_old_approvals(tmp_path):
    approver, person, _ = make(tmp_path)
    old_sig = ed25519.sign(OLD, approve_message("j-1", "f" * 64)).hex()
    assert approver.verify("j-1", "f" * 64, old_sig) is True
    nonce = approver.challenge(NEW_PUB)
    assert approver.replace(NEW_PUB, nonce, proof(NEW, nonce, NEW_PUB)) == NEW_PUB
    assert person.shown == 1
    assert approver.public() == NEW_PUB
    assert approver.verify("j-1", "f" * 64, old_sig) is False  # every old approval stops counting
    assert approver.verify("j-1", "f" * 64, ed25519.sign(NEW, approve_message("j-1", "f" * 64)).hex()) is True
    assert oct((tmp_path / "approver.json").stat().st_mode)[-3:] == "600"


def test_cancel_changes_nothing(tmp_path):
    approver, person, _ = make(tmp_path, answer=False)
    nonce = approver.challenge(NEW_PUB)
    with pytest.raises(ApprovalError, match="not confirmed"):
        approver.replace(NEW_PUB, nonce, proof(NEW, nonce, NEW_PUB))
    assert person.shown == 1
    assert approver.public() == OLD_PUB


def test_a_dialog_that_cannot_be_shown_is_a_refusal(tmp_path):
    def broken() -> bool:
        raise OSError("no osascript")

    approver = Approver(tmp_path / "approver.json", confirmer=broken)
    approver.register(OLD_PUB)
    nonce = approver.challenge(NEW_PUB)
    with pytest.raises(ApprovalError):
        approver.replace(NEW_PUB, nonce, proof(NEW, nonce, NEW_PUB))
    assert approver.public() == OLD_PUB


def test_the_dialog_is_never_shown_for_a_bad_proof(tmp_path):
    approver, person, _ = make(tmp_path)
    nonce = approver.challenge(NEW_PUB)
    for bad in (proof(THIRD, nonce, NEW_PUB), proof(NEW, "0" * 32, NEW_PUB), proof(NEW, nonce, THIRD_PUB), "zz", ""):
        with pytest.raises(ApprovalError):
            approver.replace(NEW_PUB, nonce, bad)
    assert person.shown == 0
    assert approver.public() == OLD_PUB


def test_a_challenge_works_once_only(tmp_path):
    approver, person, _ = make(tmp_path, answer=False)
    nonce = approver.challenge(NEW_PUB)
    with pytest.raises(ApprovalError):
        approver.replace(NEW_PUB, nonce, proof(NEW, nonce, NEW_PUB))  # cancelled: the nonce is spent
    person.answer = True
    with pytest.raises(ApprovalError):
        approver.replace(NEW_PUB, nonce, proof(NEW, nonce, NEW_PUB))
    assert person.shown == 1 and approver.public() == OLD_PUB


def test_a_challenge_expires(tmp_path):
    approver, person, clock = make(tmp_path)
    nonce = approver.challenge(NEW_PUB)
    clock.t += 121
    with pytest.raises(ApprovalError, match="expired"):
        approver.replace(NEW_PUB, nonce, proof(NEW, nonce, NEW_PUB))
    assert person.shown == 0 and approver.public() == OLD_PUB


def test_a_challenge_is_for_one_key_only(tmp_path):
    approver, person, _ = make(tmp_path)
    nonce = approver.challenge(NEW_PUB)
    with pytest.raises(ApprovalError):
        approver.replace(THIRD_PUB, nonce, proof(THIRD, nonce, THIRD_PUB))  # someone else's key with the nonce they overheard
    assert person.shown == 0 and approver.public() == OLD_PUB


def test_a_replacement_without_a_challenge_is_refused(tmp_path):
    approver, person, _ = make(tmp_path)
    with pytest.raises(ApprovalError):
        approver.replace(NEW_PUB, "a" * 32, proof(NEW, "a" * 32, NEW_PUB))
    assert person.shown == 0


def test_there_must_be_a_different_key_to_replace(tmp_path):
    approver = Approver(tmp_path / "approver.json", confirmer=Person())
    with pytest.raises(ApprovalError, match="no key"):
        approver.challenge(NEW_PUB)  # first registration is register(), not a replacement
    approver.register(OLD_PUB)
    with pytest.raises(ApprovalError, match="already"):
        approver.challenge(OLD_PUB)
    with pytest.raises(ApprovalError):
        approver.challenge("not hex")
    with pytest.raises(ApprovalError):
        approver.challenge("00" * 32)  # a key that signs anything


def test_asking_over_and_over_is_slowed_down(tmp_path):
    approver, _, clock = make(tmp_path, answer=False)
    for _ in range(3):
        nonce = approver.challenge(NEW_PUB)
        with pytest.raises(ApprovalError):
            approver.replace(NEW_PUB, nonce, proof(NEW, nonce, NEW_PUB))
    with pytest.raises(ApprovalError, match="too many"):
        approver.challenge(NEW_PUB)
    clock.t += 601
    assert approver.challenge(NEW_PUB)


def test_the_old_way_still_needs_the_old_key(tmp_path):
    approver, person, _ = make(tmp_path)
    with pytest.raises(ApprovalError):
        approver.register(NEW_PUB)
    assert person.shown == 0


# ---- over HTTP: a web page cannot do it -----------------------------------------------------

def serve(tmp_path, answer=True):
    approver, person, _ = make(tmp_path, answer)
    clock = Clock()
    sched = Scheduler(JobBook(tmp_path), lambda job, stop: RunResult("ok", answer="x", steps=[]), Updates(tmp_path / "updates.json", clock=clock), clock=clock, approver=approver)
    server = make_server(Store(":memory:"), 0, {"http://127.0.0.1:8123"}, scheduler=sched)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def send(path, body=None, headers=None):
        request = urllib.request.Request(base + path, None if body is None else json.dumps(body).encode(), {"content-type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    return approver, person, send, server


def test_over_http_the_app_can_replace_and_a_web_page_cannot(tmp_path):
    approver, person, send, server = serve(tmp_path)
    try:
        page = {"Origin": "http://127.0.0.1:8123", "Sec-Fetch-Site": "same-origin"}
        assert send("/api/schedule/approver/challenge", {"public": NEW_PUB}, page)[0] == 403  # even the app's own page: a page can be fed by a stranger's text
        assert send("/api/schedule/approver/challenge", {"public": NEW_PUB}, {"Origin": "https://evil.example"})[0] == 403
        status, made = send("/api/schedule/approver/challenge", {"public": NEW_PUB})  # the desktop app's main process sends no Origin
        assert status == 200
        nonce = made["nonce"]
        assert send("/api/schedule/approver/replace", {"public": NEW_PUB, "nonce": nonce, "proof": proof(NEW, nonce, NEW_PUB)}, page)[0] == 403
        assert approver.public() == OLD_PUB and person.shown == 0
        status, done = send("/api/schedule/approver/replace", {"public": NEW_PUB, "nonce": nonce, "proof": proof(NEW, nonce, NEW_PUB)})
        assert status == 200 and done == {"public": NEW_PUB}
        assert approver.public() == NEW_PUB
        assert send("/api/schedule/approver/replace", {"public": NEW_PUB, "nonce": nonce, "proof": "00"})[0] == 400
    finally:
        server.shutdown()


def test_after_a_replacement_the_job_list_shows_the_task_as_needing_approval(tmp_path):
    approver, person, send, server = serve(tmp_path)
    try:
        job = send("/api/schedule/create", {"name": "n", "prompt": "do it", "schedule": "every 1h"})[1]["job"]
        signature = ed25519.sign(OLD, approve_message(job["id"], job["fingerprint"])).hex()
        assert send("/api/schedule/approve", {"id": job["id"], "fingerprint": job["fingerprint"], "signature": signature})[1]["job"]["approved"] is True
        assert send("/api/schedule")[1]["jobs"][0]["approved"] is True
        nonce = send("/api/schedule/approver/challenge", {"public": NEW_PUB})[1]["nonce"]
        assert send("/api/schedule/approver/replace", {"public": NEW_PUB, "nonce": nonce, "proof": proof(NEW, nonce, NEW_PUB)})[0] == 200
        listed = send("/api/schedule")[1]["jobs"][0]
        assert listed["approved"] is False and listed["nextRun"] is None  # shown as needing approval, never run
        assert send("/api/schedule/run", {"id": job["id"]})[0] == 400
    finally:
        server.shutdown()
