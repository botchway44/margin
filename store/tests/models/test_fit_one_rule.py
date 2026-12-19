"""ONE fit rule (docs/plans/change-model.md 3.4): the band a model gets when it is listed (catalog), when it is downloaded (download guard) and when it is switched to
(model_switch) is the same for every catalog model on every Mac. The rule is S1's, unchanged: the model's bytes through 55% (good) and, with the 2,000,000,000-byte
allowance that stands for the drafter, the vision file and the context cache, 70% (tight)."""

from __future__ import annotations

from pathlib import Path

import pytest

from chatstore import downloads_guard, model_catalog, model_env, models_catalog_routes, models_fit
from chatstore.downloads_items import Item
from chatstore.model_switch import ModelSwitch, SwitchRefused
from chatstore.models_installed import Manifest, make_entry, part

GIB = 1 << 30
RAM_SIZES_GIB = (4, 8, 12, 16, 18, 24, 32, 36, 48, 64, 96, 128)


def _switch(tmp: Path, ram: float) -> ModelSwitch:
    return ModelSwitch(tmp, tmp / "server.env", jobs_running=lambda: [], downloading=lambda: False, ram=lambda: ram, free_disk=lambda _p: 10e12, clock=lambda: 1.0)


@pytest.mark.parametrize("gib", RAM_SIZES_GIB)
def test_download_time_band_equals_catalog_band_equals_switch_time_band_for_every_catalog_model(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, gib: int) -> None:
    ram = gib * GIB
    monkeypatch.setenv(models_fit.RAM_TEST_ENV, str(ram))
    catalog = {e["id"]: e for e in models_catalog_routes.get(tmp_path, None)[1]["entries"]}
    switch = _switch(tmp_path, float(ram))
    for entry in model_catalog.CATALOG:
        if entry.role != "chat":
            continue
        expected = model_catalog.fit_band(entry, float(ram))
        assert catalog[entry.id]["band"] == expected, (gib, entry.id)
        refused = downloads_guard.refusal(tmp_path, tmp_path / "server.env", Item("chat", entry, tmp_path / "models", use=False), ram, 10**13)[0]
        assert (refused == downloads_guard.TOO_BIG_WORDS) == (expected == "too-big"), (gib, entry.id)
        target = {"label": entry.label, "bytes": entry.bytes}
        if expected == "too-big":
            with pytest.raises(SwitchRefused) as info:
                switch._fits(target)  # noqa: SLF001 (the one place the switch decides fit)
            assert info.value.status == 400 and "needs more memory" in info.value.words, (gib, entry.id)
        else:
            assert switch._fits(target) == expected, (gib, entry.id)  # noqa: SLF001


def test_the_owners_qwen4_35b_on_48_gib_is_tight_downloadable_and_switchable_with_its_drafter(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ram = 48 * GIB
    monkeypatch.setenv(models_fit.RAM_TEST_ENV, str(ram))
    xl = model_catalog.entry("xl")
    assert xl is not None and xl.drafter is not None
    assert model_catalog.fit_band(xl, float(ram)) == "tight"
    assert downloads_guard.refusal(tmp_path, tmp_path / "server.env", Item("chat", xl, tmp_path / "models", use=False), ram, 10**13)[0] is None  # downloadable
    models = tmp_path / "models"
    models.mkdir()
    old, new = "old.gguf", "xl.gguf"
    for name in (old, new):
        (models / name).write_bytes(b"GGUF" + b"0" * 60)
    with open(models / xl.drafter.name, "wb") as handle:
        handle.truncate(xl.drafter.bytes)  # sparse: the real drafter's size, no disk
    model_env.bind(tmp_path / "server.env", old)
    manifest = Manifest(tmp_path, tmp_path / "server.env")
    manifest.save([make_entry("old", "Old", "own", models, [old]), make_entry("xl", "Qwen4 35B A3B", "own", models, [new])])
    entry = next(e for e in manifest.entries() if e["id"] == "xl")
    entry["bytes"] = xl.bytes  # the catalog size: the fit rule reads the entry's bytes
    entry["drafter"] = part(models, xl.drafter.name, "d" * 64)
    manifest.upsert(entry)
    view = _switch(tmp_path, float(ram)).prepare("xl")
    assert view["band"] == "tight" and view["warning"] == "Tight: replies may be slow"  # switchable, with the plain warning
