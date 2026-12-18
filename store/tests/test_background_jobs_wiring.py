"""C-434 S5b: the flag and the environment reach `make_server`. `main()` is run up to the point where it would serve: `make_server` is replaced by a recorder
that stops it, so what `main()` passed is what is checked. Either the flag or `MARGIN_BACKGROUND_JOBS=off` switches the jobs off; nothing switches them back on
(the flag has no "on" form), so with both given, off wins."""

import sys
from pathlib import Path

import pytest

from chatstore import models_routes, server, sourcelog, traces


class Stopped(Exception):
    """Raised by the recorder: main() went no further than make_server."""


def passed_to_make_server(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, flags: list[str], env: str | None) -> bool:
    seen: list[bool] = []

    def record(*args: object, **kwargs: object) -> None:
        value = kwargs["background_jobs"]
        assert isinstance(value, bool)
        seen.append(value)
        raise Stopped

    data = tmp_path / "data"
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("MARGIN_DATA_DIR", str(data))
    if env is None:
        monkeypatch.delenv("MARGIN_BACKGROUND_JOBS", raising=False)
    else:
        monkeypatch.setenv("MARGIN_BACKGROUND_JOBS", env)
    monkeypatch.setattr(server, "make_server", record)
    monkeypatch.setattr(server.ModelActivity, "start", lambda self: None)  # threads that poll a model server
    monkeypatch.setattr(server.ModelWaits, "start", lambda self: None)
    monkeypatch.setattr(server, "configure_outputs", lambda pool: None)  # process-wide settings main() would change
    monkeypatch.setattr(sourcelog, "configure", lambda folder: None)
    monkeypatch.setattr(traces, "configure", lambda url: None)
    monkeypatch.setattr(models_routes, "refresh", lambda folder: None)
    monkeypatch.setattr(sys, "argv", ["chatstore", "--port", "1", "--no-sandbox", "--no-schedule", "--traces-url", "", "--build-id", "t", *flags])
    with pytest.raises(Stopped):
        server.main()
    return seen[0]


@pytest.mark.parametrize(
    "flags,env,expected",
    [
        ([], None, True),  # nothing given: as the app
        ([], "", True),
        ([], "on", True),
        (["--no-background-jobs"], None, False),
        ([], "off", False),
        ([], " OFF ", False),
        (["--no-background-jobs"], "on", False),  # the flag only switches off: the environment's "on" does not undo it
    ],
)
def test_main_passes_what_the_flag_and_the_environment_say_to_make_server(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, flags: list[str], env: str | None, expected: bool) -> None:
    assert passed_to_make_server(monkeypatch, tmp_path, flags, env) is expected


def test_the_help_and_the_docstring_name_what_the_flag_skips_and_say_the_scheduler_is_separate(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.setattr(sys, "argv", ["chatstore", "--help"])
    with pytest.raises(SystemExit):
        server.main()
    helped = " ".join(capsys.readouterr().out.split())
    docs = " ".join((server.make_server.__doc__ or "").split())
    for text in (helped, docs):
        assert "every background model job" not in text and "background model jobs" not in text  # it does not cover the scheduler or the model health probe
        assert "pin observer" in text and "page summaries" in text and "tree-node upgrades" in text
        assert "--no-schedule" in text and "scheduler" in text
