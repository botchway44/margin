"""C-23 slice 2: the small model lane (small_lane.py). One job at a time on the small model; a background taker never waits, a foreground one cancels it."""

import threading
import time
from pathlib import Path

import pytest

from chatstore.me_consolidate import MeConsolidation
from chatstore.node_writer import local_of, make_writer
from chatstore.notebook import Notebook
from chatstore.small_lane import LaneBusy, NobodyWaiting, SmallLane

from chatstore.chatdirs import ChatDirs
from test_notebook import _turns
from test_me_consolidate import World, Writer
from test_memory_tree import CONV, dirs_of, folder_of, saved
from chatstore import memory_tree


def test_a_second_background_taker_is_told_busy_and_the_lane_is_free_again_after_it_ends():
    lane = SmallLane()
    with lane.background():
        assert lane.busy()
        with pytest.raises(LaneBusy):
            with lane.background():
                pass
    assert not lane.busy()
    with lane.background():
        pass


def test_the_lane_is_let_go_when_the_call_inside_fails():
    lane = SmallLane()
    with pytest.raises(RuntimeError):
        with lane.background():
            raise RuntimeError("the writer failed")
    assert not lane.busy()


def test_a_foreground_taker_cancels_the_background_holder_and_takes_the_lane_when_it_lets_go():
    lane = SmallLane()
    order: list[str] = []
    holding, cancelled_seen = threading.Event(), threading.Event()

    def draft() -> None:
        with lane.background() as hold:
            holding.set()
            assert hold.cancel.wait(2)  # what a stopped call polls
            cancelled_seen.set()
            time.sleep(0.2)
            order.append("draft let go")

    thread = threading.Thread(target=draft)
    thread.start()
    assert holding.wait(2)
    started = time.monotonic()
    with lane.foreground():
        order.append("foreground in")
    thread.join(2)
    assert cancelled_seen.is_set() and order == ["draft let go", "foreground in"] and time.monotonic() - started < 2


def test_a_foreground_taker_waits_for_another_foreground_one_and_never_cancels_it():
    lane = SmallLane()
    entered, release = threading.Event(), threading.Event()
    seen: list[bool] = []

    def first() -> None:
        with lane.foreground() as hold:
            entered.set()
            release.wait(2)
            seen.append(hold.cancel.is_set())

    thread = threading.Thread(target=first)
    thread.start()
    assert entered.wait(2)
    threading.Timer(0.3, release.set).start()
    with lane.foreground():
        pass
    thread.join(2)
    assert seen == [False]


def test_a_foreground_taker_that_cannot_get_the_lane_in_time_is_told_busy():
    lane = SmallLane()
    with lane.foreground():
        with pytest.raises(LaneBusy):
            with lane.foreground(wait=0.3):
                pass


def test_a_draft_and_a_job_that_write_through_the_shared_writer_start_together_and_only_one_runs():
    lane = SmallLane()
    writer = make_writer(None, local_of(None, "http://127.0.0.1:9", lane))
    assert writer is not None
    with lane.background():  # the draft holds the lane
        with pytest.raises(LaneBusy):
            writer.write([{"role": "user", "content": "x"}], "y")  # the tree upgrader, the pin observer and the consolidation all write through this


def test_a_tree_node_whose_writer_found_the_lane_busy_is_not_counted_as_a_failed_try(tmp_path: Path):
    saved(tmp_path)
    lane = SmallLane()
    writer = make_writer(None, local_of(None, "http://127.0.0.1:9", lane))
    assert writer is not None
    with lane.background():
        assert memory_tree.upgrade(dirs_of(tmp_path), CONV, 1, writer) is False
    node = memory_tree.load_node(folder_of(tmp_path), 1)
    assert node is not None and node.get("tries", 0) == 0 and node["writer"] == "code"


def test_a_notebook_summary_that_finds_the_lane_busy_stops_without_a_failure(tmp_path: Path):
    nb = Notebook(ChatDirs.at(tmp_path))
    nb.sync("c-1", _turns(("one", "a"), ("two", "b"), ("three", "c"), ("four", "d")))

    def busy(text: str) -> str:
        raise LaneBusy("the small model is busy")

    answer = nb.summarize_pending("c-1", busy, 3)
    assert answer["summarized"] == 0 and answer["failed"] is False and answer["busy"] is True and answer["pending"] > 0


def test_the_learn_from_my_chats_run_waits_inside_its_idle_wait_and_ends_busy_without_an_error_while_the_lane_stays_taken(tmp_path: Path):
    world = World(tmp_path)
    lane = SmallLane()
    clock = {"now": 1_000_000.0}

    def sleep(seconds: float) -> None:
        clock["now"] += seconds

    job = MeConsolidation(world.dirs, world.conversations, lane.when_free(lambda: True), lambda: Writer().node(), None, lambda c: True, world.owner,
                          clock=lambda: clock["now"], sleep=sleep, wait_seconds=30)
    with lane.background():
        outcome = job.run()
    assert outcome.status == "busy" and "again next time" in outcome.error


def test_a_foreground_taker_whose_page_hung_up_stops_waiting_and_never_takes_the_lane():
    lane = SmallLane()
    gone = {"yes": False}
    threading.Timer(0.3, lambda: gone.update(yes=True)).start()
    with lane.foreground():  # another person's call holds the lane
        started = time.monotonic()
        with pytest.raises(NobodyWaiting):
            with lane.foreground(wait=5, gone=lambda: gone["yes"]):
                raise AssertionError("must not get the lane")
        assert time.monotonic() - started < 2
    assert not lane.busy()
