"""Tests for model_catalog.search() — Hugging Face model search (C-156)."""

from __future__ import annotations

import io
import json
import urllib.error
from unittest.mock import patch

import pytest

from chatstore import model_catalog


def _fake_hf_response(body: list[dict]) -> io.BytesIO:
    """Return a fake urlopen response with the given JSON body."""
    raw = json.dumps(body).encode()
    return io.BytesIO(raw)


class TestSearch:
    """search() queries the Hugging Face API and returns CatalogEntry-shaped results."""

    def test_returns_entries_for_matching_query(self):
        """A search for 'qwen' returns parsed entries with expected fields."""
        hf_body = [
            {
                "_id": "Qwen/Qwen3-8B-GGUF",
                "modelId": "Qwen/Qwen3-8B-GGUF",
                "downloads": 50000,
                "siblings": [
                    {"rfilename": "Qwen3-8B-Q4_K_M.gguf"},
                    {"rfilename": "Qwen3-8B-Q8_0.gguf"},
                ],
            },
            {
                "_id": "Qwen/Qwen3-4B-GGUF",
                "modelId": "Qwen/Qwen3-4B-GGUF",
                "downloads": 30000,
                "siblings": [
                    {"rfilename": "Qwen3-4B-Q4_K_M.gguf"},
                ],
            },
        ]
        fake_resp = _fake_hf_response(hf_body)
        with patch("urllib.request.urlopen", return_value=fake_resp):
            results = model_catalog.search("qwen")

        assert len(results) >= 1
        first = results[0]
        assert hasattr(first, "id")
        assert hasattr(first, "label")
        assert hasattr(first, "repo")
        assert hasattr(first, "file")
        assert first.repo == "Qwen/Qwen3-8B-GGUF"
        assert first.file.endswith(".gguf")

    def test_empty_query_raises_value_error(self):
        """An empty or whitespace-only query raises ValueError."""
        with pytest.raises(ValueError):
            model_catalog.search("")
        with pytest.raises(ValueError):
            model_catalog.search("   ")

    def test_network_error_raises_search_error(self):
        """A network failure raises SearchError with a plain-words message."""
        with patch("urllib.request.urlopen", side_effect=urllib.error.URLError("timeout")):
            with pytest.raises(model_catalog.SearchError) as exc_info:
                model_catalog.search("llama")
        assert "search" in str(exc_info.value).lower() or "network" in str(exc_info.value).lower()

    def test_results_sorted_by_downloads(self):
        """Results are sorted by download count, highest first."""
        hf_body = [
            {"_id": "small/model-GGUF", "modelId": "small/model-GGUF", "downloads": 100, "siblings": [{"rfilename": "m-Q4.gguf"}]},
            {"_id": "big/model-GGUF", "modelId": "big/model-GGUF", "downloads": 99999, "siblings": [{"rfilename": "m-Q8.gguf"}]},
        ]
        fake_resp = _fake_hf_response(hf_body)
        with patch("urllib.request.urlopen", return_value=fake_resp):
            results = model_catalog.search("model")

        assert results[0].repo == "big/model-GGUF"
        assert results[1].repo == "small/model-GGUF"

    def test_no_gguf_files_skipped(self):
        """Repos with no .gguf files are excluded from results."""
        hf_body = [
            {"_id": "text/model", "modelId": "text/model", "downloads": 5000, "siblings": [{"rfilename": "model.bin"}]},
            {"_id": "gguf/model-GGUF", "modelId": "gguf/model-GGUF", "downloads": 3000, "siblings": [{"rfilename": "model-Q4_K_M.gguf"}]},
        ]
        fake_resp = _fake_hf_response(hf_body)
        with patch("urllib.request.urlopen", return_value=fake_resp):
            results = model_catalog.search("model")

        assert len(results) == 1
        assert results[0].repo == "gguf/model-GGUF"