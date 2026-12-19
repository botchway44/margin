import time
from pathlib import Path

from chatstore.model_activity import ModelActivity


def _make(tmp_path, clock_val, slots):
    """Return a ModelActivity with a fixed clock and a fetch that returns *slots*."""
    return ModelActivity(
        url="http://fake",
        fetch=lambda url: slots,
        clock=lambda: clock_val,
        path=tmp_path / "activity.csv",
    )


# ── sample ──────────────────────────────────────────────────────────────

def test_sample_normal(tmp_path):
    """One sample with two busy slots produces a row with non-zero wrote/read/context.

    On the first call there is no prior state, so wrote and read are 0
    (the code only counts deltas when a previous snapshot exists).
    Context is still computed from n_prompt_tokens / n_ctx.
    """
    slots = [
        {"id_task": 1, "next_token": [{"n_decoded": 100}], "n_prompt_tokens_processed": 50,
         "is_processing": True, "n_ctx": 2048, "n_prompt_tokens": 512},
        {"id_task": 2, "next_token": [{"n_decoded": 200}], "n_prompt_tokens_processed": 80,
         "is_processing": True, "n_ctx": 4096, "n_prompt_tokens": 1024},
    ]
    ma = _make(tmp_path, clock_val=1000.0, slots=slots)
    ma.sample()

    assert len(ma.samples) == 1
    t, wrote, read, context = ma.samples[0]
    assert t == 1000.0
    assert wrote == 0.0            # first sample: no prior state to diff against
    assert read == 0.0             # first sample: no prior state to diff against
    assert context == 0.25         # max(512/2048, 1024/4096)
    assert ma.reachable is True


def test_sample_unreachable(tmp_path):
    """When fetch raises OSError the sample is skipped and reachable becomes False."""
    def bad_fetch(url):
        raise OSError("connection refused")

    ma = ModelActivity(
        url="http://fake",
        fetch=bad_fetch,
        clock=lambda: 500.0,
        path=tmp_path / "activity.csv",
    )
    ma.sample()

    assert len(ma.samples) == 0
    assert ma.reachable is False


# ── series ──────────────────────────────────────────────────────────────

def test_series_normal(tmp_path):
    """Samples are bucketed; the trailing gap (last sample far from now) is reported."""
    slots = [
        {"id_task": 1, "next_token": [{"n_decoded": 100}], "n_prompt_tokens_processed": 50,
         "is_processing": True, "n_ctx": 2048, "n_prompt_tokens": 512},
    ]
    ma = _make(tmp_path, clock_val=1000.0, slots=slots)
    ma.sample()

    # clock jumps 20 s forward → last sample is > GAP_AFTER (10 s) old
    ma.clock = lambda: 1020.0
    result = ma.series(window=60.0, points=10)

    assert result["reachable"] is True
    assert result["window"] == 60.0
    assert len(result["points"]) == 1
    assert result["points"][0]["wrote"] == 0.0   # first sample has no prior state
    assert len(result["gaps"]) == 1
    assert result["gaps"][0]["from"] == 1000.0
    assert result["gaps"][0]["to"] == 1020.0


def test_series_edge_empty(tmp_path):
    """With no samples the result has empty points and gaps."""
    ma = _make(tmp_path, clock_val=1000.0, slots=[])
    result = ma.series(window=60.0)

    assert result["points"] == []
    assert result["gaps"] == []
    assert result["window"] == 60.0


# ── start ───────────────────────────────────────────────────────────────

def test_start(tmp_path):
    """start() launches a daemon thread that calls sample() at least once."""
    slots = [
        {"id_task": 1, "next_token": [{"n_decoded": 10}], "n_prompt_tokens_processed": 5,
         "is_processing": True, "n_ctx": 1024, "n_prompt_tokens": 256},
    ]
    ma = _make(tmp_path, clock_val=1000.0, slots=slots)
    ma.start()

    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline and len(ma.samples) == 0:
        time.sleep(0.1)

    assert len(ma.samples) >= 1
    assert ma.reachable is True
