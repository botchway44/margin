"""C-291: when a reader falls so far behind a job that the ring dropped output (fence_jobs.RING_BYTES), `follow` says so with a plain gap marker that holds the
exact number of bytes skipped. No process is run: a `Job` is fed by hand, so every number here is exact and does not depend on machine speed."""

from __future__ import annotations

from chatstore.fence_jobs import RING_BYTES, Job
from chatstore.fence_run import ShellResult
from chatstore.fence_stream import Chunk, follow, gap_text
from chatstore.sandbox import cut_output

FIRST = 1000  # bytes the reader takes before it falls behind


def _job() -> Job:
    return Job(1, "", "yes", "/work", False)


def _stream(width: int, extra: int) -> tuple[bytes, list[str], ShellResult, Job]:
    """Feed FIRST bytes, let the reader take them, then feed `extra` more at once (more than the ring holds) and end the job. Returns all bytes fed, the texts
    of the Chunks, the final result and the job."""
    full = b"".join(b"%0*d\n" % (width - 1, n) for n in range((FIRST + extra) // width + 1))[: FIRST + extra]
    job = _job()
    job.feed(full[:FIRST])
    events = follow(job)
    texts: list[str] = []
    first = next(events)
    assert isinstance(first, Chunk)
    texts.append(first.text)
    job.feed(full[FIRST:])
    result = ShellResult(0, "the model's text", False, False, 0.1)
    job.finish(result)
    final: ShellResult | None = None
    for event in events:
        if isinstance(event, Chunk):
            texts.append(event.text)
        elif isinstance(event, ShellResult):
            final = event
    assert final is not None
    return full, texts, final, job


def test_the_gap_marker_names_the_exact_skipped_bytes_and_sits_between_the_data() -> None:
    for width in (10, 7):  # 7 does not divide the ring's start, so the cut falls mid line
        extra = RING_BYTES + 500_000
        full, texts, _, job = _stream(width, extra)
        skipped = len(full) - RING_BYTES - FIRST
        assert skipped == 500_000
        assert texts[0] == full[:FIRST].decode()
        assert texts[1] == gap_text(skipped)
        assert "".join(texts[2:]).encode() == full[FIRST + skipped :], "every byte after the gap arrives, in order"
        assert len(texts) == 3 and job.offset == len(full)


def test_the_marker_is_plain_words_with_the_number() -> None:
    assert gap_text(500_000) == "\n[... 500000 bytes of output not shown: the command printed faster than the page could read ...]\n"
    assert gap_text(1) == "\n[... 1 byte of output not shown: the command printed faster than the page could read ...]\n"


def test_one_byte_over_the_ring_skips_exactly_one_byte() -> None:
    full, texts, _, _ = _stream(10, RING_BYTES + 1)
    assert texts[1] == gap_text(1)
    assert texts[0] + "".join(texts[2:]) == full[:FIRST].decode() + full[FIRST + 1 :].decode()


def test_no_marker_when_nothing_was_skipped() -> None:
    full, texts, _, _ = _stream(10, RING_BYTES - FIRST)  # exactly what the ring holds
    assert "".join(texts).encode() == full
    assert not any("not shown" in text for text in texts)


def test_no_marker_for_a_short_output() -> None:
    _, texts, _, _ = _stream(10, 500)
    assert len(texts) == 2 and not any("not shown" in text for text in texts)


def test_the_models_result_is_unchanged_by_the_gap() -> None:
    full, _, final, job = _stream(10, RING_BYTES + 500_000)
    assert final.output == "the model's text" and final.exit_code == 0 and final is job.result
    kept = full[len(full) - RING_BYTES :].decode()
    assert job.cut_output() == cut_output(kept), "what a background start and a detach hand the model is the cut of what the ring holds, as before"
    assert "not shown" not in job.cut_output()
