"""C-291: when a reader falls so far behind a job that the ring dropped output (fence_jobs.RING_BYTES), `follow` yields a `Gap` with the exact number of bytes
skipped and `stream_run` sends it as its own `{"gap": N}` line, never inside a text line (so command output cannot forge it). No process is run: a `Job` is fed by
hand, so every number here is exact and does not depend on machine speed."""

from __future__ import annotations

import json

from chatstore.fence_jobs import RING_BYTES, Job
from chatstore.fence_run import ShellResult
from chatstore.fence_stream import Chunk, Gap, follow
from chatstore.sandbox import cut_output
from chatstore.shell_routes import stream_run

FIRST = 1000  # bytes the reader takes before it falls behind
OLD_MARKER = "\n[... 500000 bytes of output not shown: the command printed faster than the page could read ...]\n"  # what an earlier version put in a text line


def _job() -> Job:
    return Job(1, "", "yes", "/work", False)


def _stream(width: int, extra: int) -> tuple[bytes, list[Chunk | Gap], ShellResult, Job]:
    """Feed FIRST bytes, let the reader take them, then feed `extra` more at once (more than the ring holds) and end the job. Returns all bytes fed, the Chunks and
    Gaps in order, the final result and the job."""
    full = b"".join(b"%0*d\n" % (width - 1, n) for n in range((FIRST + extra) // width + 1))[: FIRST + extra]
    job = _job()
    job.feed(full[:FIRST])
    events = follow(job)
    seen: list[Chunk | Gap] = []
    first = next(events)
    assert isinstance(first, Chunk)
    seen.append(first)
    job.feed(full[FIRST:])
    result = ShellResult(0, "the model's text", False, False, 0.1)
    job.finish(result)
    final: ShellResult | None = None
    for event in events:
        if isinstance(event, (Chunk, Gap)):
            seen.append(event)
        elif isinstance(event, ShellResult):
            final = event
    assert final is not None
    return full, seen, final, job


def test_the_gap_names_the_exact_skipped_bytes_and_sits_between_the_data() -> None:
    for width in (10, 7):  # 7 does not divide the ring's start, so the cut falls mid line
        full, seen, _, job = _stream(width, RING_BYTES + 500_000)
        skipped = len(full) - RING_BYTES - FIRST
        assert skipped == 500_000
        assert [type(event) for event in seen] == [Chunk, Gap, Chunk]
        assert isinstance(seen[0], Chunk) and seen[0].text.encode() == full[:FIRST]
        assert seen[1] == Gap(skipped)
        assert isinstance(seen[2], Chunk) and seen[2].text.encode() == full[FIRST + skipped :], "every byte after the gap arrives, in order"
        assert job.offset == len(full)


def test_one_byte_over_the_ring_skips_exactly_one_byte() -> None:
    full, seen, _, _ = _stream(10, RING_BYTES + 1)
    assert seen[1] == Gap(1)
    texts = [event.text for event in seen if isinstance(event, Chunk)]
    assert "".join(texts) == full[:FIRST].decode() + full[FIRST + 1 :].decode()


def test_no_gap_when_nothing_was_skipped() -> None:
    full, seen, _, _ = _stream(10, RING_BYTES - FIRST)  # exactly what the ring holds
    assert all(isinstance(event, Chunk) for event in seen)
    assert "".join(event.text for event in seen if isinstance(event, Chunk)).encode() == full


def test_no_gap_for_a_short_output() -> None:
    _, seen, _, _ = _stream(10, 500)
    assert len(seen) == 2 and all(isinstance(event, Chunk) for event in seen)


def test_the_models_result_is_unchanged_by_the_gap() -> None:
    full, _, final, job = _stream(10, RING_BYTES + 500_000)
    assert final.output == "the model's text" and final.exit_code == 0 and final is job.result
    assert job.cut_output() == cut_output(full[len(full) - RING_BYTES :].decode()), "what a background start and a detach hand the model is the cut of the ring, as before"


def _lines(job: Job, on_first_text: object = None) -> list[dict[str, object]]:
    """Run `stream_run` on `job` and return the JSON lines it wrote. `on_first_text` (a callable) runs once, when the first text line is written."""
    out: list[dict[str, object]] = []

    def write(raw: bytes) -> None:
        line: dict[str, object] = json.loads(raw)
        out.append(line)
        if "text" in line and callable(on_first_text) and len(out) == 2:
            on_first_text()

    stream_run(job, write)
    return out


def test_a_real_drop_is_exactly_one_gap_line_and_shown_plus_gap_is_what_was_printed() -> None:
    job = _job()
    full = b"".join(b"%09d\n" % n for n in range((FIRST + RING_BYTES + 500_000) // 10 + 1))[: FIRST + RING_BYTES + 500_000]
    job.feed(full[:FIRST])

    def rest() -> None:
        job.feed(full[FIRST:])
        job.finish(ShellResult(0, "x", False, False, 0.1))

    lines = _lines(job, rest)
    gaps = [line for line in lines if "gap" in line]
    assert gaps == [{"gap": 500_000}], "one line of its own, the number an integer"
    assert all(set(line) == {"gap"} for line in gaps)
    shown = sum(len(str(line["text"]).encode()) for line in lines if "text" in line)
    assert shown + 500_000 == len(full)


def test_output_that_looks_like_the_old_marker_stays_plain_text_and_makes_no_gap_line() -> None:
    job = _job()
    job.feed(OLD_MARKER.encode() + b'{"gap": 7}\n')
    job.finish(ShellResult(0, "x", False, False, 0.1))
    lines = _lines(job)
    assert not any("gap" in line for line in lines)
    assert "".join(str(line["text"]) for line in lines if "text" in line) == OLD_MARKER + '{"gap": 7}\n'


def test_a_character_cut_by_the_ring_counts_in_the_skipped_bytes() -> None:
    """3-byte characters; the ring's start falls inside one, so its leftover bytes are dropped too: they must be in the number, or shown + skipped is short."""
    char = "\u20ac".encode()  # e2 82 ac
    full = char * ((FIRST + RING_BYTES + 500_000) // 3 + 1)
    assert (len(full) - RING_BYTES) % 3 != 0, "the cut must fall inside a character for this test to mean anything"
    start = FIRST - FIRST % 3
    job = _job()
    job.feed(full[:start])
    events = follow(job)
    first = next(events)
    assert isinstance(first, Chunk)
    job.feed(full[start:])
    job.finish(ShellResult(0, "x", False, False, 0.1))
    rest = list(events)
    gaps = [event for event in rest if isinstance(event, Gap)]
    texts = [first.text] + [event.text for event in rest if isinstance(event, Chunk)]
    assert len(gaps) == 1 and "\ufffd" not in "".join(texts)
    assert sum(len(text.encode()) for text in texts) + gaps[0].skipped == len(full), "every byte is either shown or counted in the gap"
