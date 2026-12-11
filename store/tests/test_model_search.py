"""Tests for model_catalog.search() — Hugging Face model search (C-156).

The fixture tests/fixtures/hf_models_search.json is a trimmed copy of the REAL
response from https://huggingface.co/api/models?search=qwen&filter=gguf&sort=downloads&limit=2&expand[]=siblings
(2 items, at most 6 siblings each, real field names). Tests must use it, never
an invented shape: with expand[]=siblings each item has _id, id, downloads,
modelId and siblings (a list of {"rfilename": ...} only, no sizes).
"""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

import pytest

from chatstore import model_catalog

FIXTURE = Path(__file__).parent / "fixtures" / "hf_models_search.json"


def _fixture_body() -> list[dict]:
    """The real HF response shape, trimmed to 2 items."""
    return json.loads(FIXTURE.read_text())


def _fake_hf_response(body: list[dict]) -> io.BytesIO:
    """Return a fake urlopen response with the given JSON body."""
    return io.BytesIO(json.dumps(body).encode())


class TestSearch:
    """search() queries the Hugging Face API and returns results with all GGUF files."""

    def test_fixture_parsed_correctly(self):
        """The real fixture parses into results with repo, downloads and the full gguf file list."""
        fake_resp = _fake_hf_response(_fixture_body())
        with patch("urllib.request.urlopen", return_value=fake_resp):
            results = model_catalog.search("qwen")

        assert len(results) == 2
        first = results[0]
        assert first.repo == "unsloth/Qwen4-35B-A3B-GGUF"
        assert first.downloads == 22053345
        # ALL .gguf files from the fixture, sorted, not just one:
        assert list(first.files) == [
            "BF16/Qwen4-35B-A3B-BF16-00001-of-00003.gguf",
            "BF16/Qwen4-35B-A3B-BF16-00002-of-00003.gguf",
            "BF16/Qwen4-35B-A3B-BF16-00003-of-00003.gguf",
        ]
        second = results[1]
        assert second.repo == "unsloth/Qwen3.8-27B-GGUF"
        assert second.downloads == 9149366
        assert list(second.files) == [
            "BF16/Qwen3.8-27B-BF16-00001-of-00002.gguf",
            "BF16/Qwen3.8-27B-BF16-00002-of-00002.gguf",
            "MTP/mtp-Qwen3.8-27B-Q4_0.gguf",
            "Qwen3.8-27B-Q4_0.gguf",
            "Qwen3.8-27B-Q4_1.gguf",
        ]

    def test_request_url_contains_expand_siblings(self):
        """The request URL asks for siblings via expand[]=siblings (URL-encoded)."""
        fake_resp = _fake_hf_response(_fixture_body())
        with patch("urllib.request.urlopen", return_value=fake_resp) as mock_urlopen:
            model_catalog.search("qwen")

        assert mock_urlopen.call_count == 1
        req = mock_urlopen.call_args[0][0]
        assert isinstance(req, urllib.request.Request)
        assert "expand%5B%5D=siblings" in req.full_url
        assert "search=qwen" in req.full_url
        assert "filter=gguf" in req.full_url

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

    def test_bad_json_raises_search_error(self):
        """A response that is not valid JSON raises SearchError."""
        fake_resp = io.BytesIO(b"not json at all")
        with patch("urllib.request.urlopen", return_value=fake_resp):
            with pytest.raises(model_catalog.SearchError):
                model_catalog.search("llama")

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
        assert list(results[0].files) == ["model-Q4_K_M.gguf"]