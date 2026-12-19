"""GET /api/models/catalog (models_catalog_routes.py): fit band, room, what each model brings, the suggestion and the one summary model."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from chatstore import models_catalog_routes, models_routes, model_catalog
from chatstore.downloads_api import DownloadManager
from chatstore.firstrun_state import FirstRun
from chatstore.models_installed import Manifest, make_entry

GIB = 1 << 30


def get(tmp: Path, manager: DownloadManager | None = None) -> dict:
    status, body = models_routes.get(tmp, ["api", "models", "catalog"], manager=manager)
    assert status == 200
    return body


def entries(body: dict) -> dict[str, dict]:
    return {e["id"]: e for e in body["entries"]}


def test_every_chat_model_is_listed_smallest_first_with_what_it_brings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(48 * GIB))
    body = get(tmp_path)
    ids = [e["id"] for e in body["entries"]]
    assert ids == [e.id for e in sorted((e for e in model_catalog.CATALOG if e.role == "chat"), key=lambda e: e.bytes)]
    medium = entries(body)["medium"]
    small = model_catalog.entry("medium")
    assert small is not None and small.drafter is not None and small.vision is not None
    assert medium["drafter"] == {"name": small.drafter.name, "bytes": small.drafter.bytes} and medium["vision"]["name"] == small.vision.name
    assert medium["downloadBytes"] == small.bytes + small.drafter.bytes + small.vision.bytes
    assert entries(body)["qwen3-8b"]["drafter"] is None and entries(body)["qwen3-8b"]["vision"] is None


def test_the_band_comes_from_the_store_and_tight_is_still_downloadable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    xl_entry = model_catalog.entry("xl")
    assert xl_entry is not None
    need = xl_entry.download_bytes + model_catalog.MARGIN  # the free disk is a fake number, never this machine's
    monkeypatch.setattr(models_catalog_routes, "_free", lambda _folder: need)
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(48 * GIB))  # the owner's Mac: Qwen4 35B A3B is Tight, not Too big
    xl = entries(get(tmp_path))["xl"]
    assert xl["band"] == "tight" and xl["words"] == "Tight: replies may be slow" and xl["room"] is True
    monkeypatch.setattr(models_catalog_routes, "_free", lambda _folder: need - 1)  # one byte short: Tight, but no room
    xl = entries(get(tmp_path))["xl"]
    assert xl["band"] == "tight" and xl["room"] is False and xl["words"] == models_catalog_routes.NO_ROOM
    monkeypatch.setattr(models_catalog_routes, "_free", lambda _folder: need)
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(16 * GIB))
    xl = entries(get(tmp_path))["xl"]
    assert xl["band"] == "too-big" and xl["words"] == "Needs more memory than this Mac has."


def test_unreadable_memory_gives_no_band_and_no_summary_offer(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MARGIN_RAM_BYTES", "nan")
    body = get(tmp_path)
    assert all(e["band"] is None for e in body["entries"]) and body["ram"] is None and body["suggestion"] is None
    assert body["summary"]["state"] == "unavailable"


def test_an_installed_model_says_so_and_reading_writes_nothing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(64 * GIB))
    models = tmp_path / "models"
    models.mkdir()
    (models / "gemma-4-12B-it-Q4_0.gguf").write_bytes(b"GGUF")
    Manifest(tmp_path).save([make_entry("medium", "Gemma 4 12B", "catalog", models, ["gemma-4-12B-it-Q4_0.gguf"], verified=True)])
    before = sorted(p.name for p in tmp_path.rglob("*"))
    assert entries(get(tmp_path))["medium"]["installed"] is True and entries(get(tmp_path))["medium"]["words"] == "Already on this Mac."
    assert sorted(p.name for p in tmp_path.rglob("*")) == before


def test_the_summary_model_is_offered_from_16_gb_and_says_when_it_is_set_up(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(8 * GIB))
    assert get(tmp_path)["summary"]["state"] == "unavailable"
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(32 * GIB))
    summary = get(tmp_path)["summary"]
    assert summary["state"] == "available" and summary["id"] == "summary" and summary["bytes"] > 0
    (tmp_path / "models-summary").mkdir()
    (tmp_path / "models-summary" / "s.gguf").write_bytes(b"GGUF")
    (tmp_path / "server.env").write_text("SUMMARY_FILE=s.gguf\n")
    assert get(tmp_path)["summary"]["state"] == "installed"


def test_a_download_in_progress_is_marked(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(64 * GIB))
    manager = DownloadManager(tmp_path / "models", free_bytes=lambda: 10**13, state=FirstRun(tmp_path))
    assert not any(e["downloading"] for e in get(tmp_path, manager)["entries"])


def test_the_answer_holds_no_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(64 * GIB))
    text = json.dumps(get(tmp_path))
    assert str(tmp_path) not in text and "/Users" not in text and "huggingface" not in text
    assert models_catalog_routes.TOO_BIG
