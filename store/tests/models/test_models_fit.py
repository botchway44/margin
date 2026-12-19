"""How each installed model fits this Mac (docs/plans/change-model.md 3.4, 3.9): the band the Models page prints."""

from __future__ import annotations

from pathlib import Path

import pytest

from chatstore import models_fit, models_routes

from test_models_delete import GB, QWEN, active, world



@pytest.mark.parametrize(("ram_gib", "band"), [(8, "too-big"), (16, "too-big"), (32, "too-big"), (48, "tight"), (64, "good")])
def test_the_band_of_the_owners_32_9_gb_model_on_each_mac(monkeypatch: pytest.MonkeyPatch, ram_gib: int, band: str) -> None:
    assert models_fit.band_of(32_900_000_000, ram_gib * GB) == band


def test_the_route_gives_each_installed_model_its_band(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    world(tmp_path)
    monkeypatch.setenv(models_fit.RAM_TEST_ENV, str(16 * GB))
    active(tmp_path, QWEN)
    status, body = models_routes.get(tmp_path, ["api", "models"])
    assert status == 200
    assert {e["id"]: e["band"] for e in body["installed"]} == {"qwen4-35b-a3b": "good", "gemma-4-12b": "good", "mine": "good"}  # the files are tiny fakes


def test_a_memory_reading_that_cannot_be_trusted_gives_no_band_never_a_guess(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    world(tmp_path)
    for bad in ("0", "nan", "-5", ""):
        monkeypatch.setenv(models_fit.RAM_TEST_ENV, bad)
        assert models_fit.ram_bytes() is None
        assert {e["band"] for e in models_routes.get(tmp_path, ["api", "models"])[1]["installed"]} == {None}
    monkeypatch.delenv(models_fit.RAM_TEST_ENV)
    monkeypatch.setattr("os.sysconf", lambda name: (_ for _ in ()).throw(ValueError(name)))
    assert models_fit.ram_bytes() is None


def test_the_real_memory_of_this_machine_is_read(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(models_fit.RAM_TEST_ENV, raising=False)
    ram = models_fit.ram_bytes()
    assert ram is not None and ram > GB  # a positive control: the reader can report a value




def test_a_host_without_a_readable_memory_size_is_unreadable_never_huge(monkeypatch: pytest.MonkeyPatch) -> None:
    """On a host where the reading fails (no sysconf names, an OS error, a zero page size) ram_bytes() is None, and every guard that reads it REFUSES in words
    (downloads_guard.UNREADABLE_WORDS): it never returns a big number that would let a model through on a Mac that cannot be read."""
    monkeypatch.delenv(models_fit.RAM_TEST_ENV, raising=False)

    def fail(error: Exception):
        def read(name: str) -> int:
            raise error
        return read

    for error in (OSError("no"), AttributeError("no sysconf"), ValueError("unknown name")):
        monkeypatch.setattr("os.sysconf", fail(error))
        assert models_fit.ram_bytes() is None
    monkeypatch.setattr("os.sysconf", lambda name: 0)
    assert models_fit.ram_bytes() is None
