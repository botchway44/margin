"""Every test gets its own folder for saved tool outputs (digest.py), so none writes into the real ~/.margin, and a fixed amount of memory for the model fit and download guards."""

import os

import pytest

from chatstore import digest, downloads_api, models_catalog_routes


@pytest.fixture(autouse=True)
def _sweep_only_what_a_test_started(monkeypatch: pytest.MonkeyPatch) -> None:
    """The headless sweep may only ever see processes this test run started (safe_sweep.py): never the owner's sandboxed apps."""
    from safe_sweep import restrict_sweep

    restrict_sweep(monkeypatch)


@pytest.fixture(autouse=True)
def _own_outputs_folder(tmp_path_factory: pytest.TempPathFactory):
    root = tmp_path_factory.mktemp("outputs")
    digest.configure(digest.OutputStore(root))
    yield
    digest.configure(None)



HOST_FREE_RAM = int(os.environ.get("MARGIN_TEST_RAM_BYTES", 64 * 1024**3))  # MARGIN_TEST_RAM_BYTES=8589934592 runs the whole suite as a small Mac (proof that no test depends on the host)


@pytest.fixture(autouse=True)
def _a_fixed_amount_of_memory(monkeypatch: pytest.MonkeyPatch) -> None:
    """The download guard, the catalog bands and the model switch read this Mac's memory (models_fit.ram_bytes). A test must not depend on the machine it runs on (a CI runner
    has little), so every test starts with 64 GiB; a test that is about memory sets its own value (monkeypatch.setenv of MARGIN_RAM_BYTES, or an injected `ram_bytes`)."""
    monkeypatch.setenv("MARGIN_RAM_BYTES", str(HOST_FREE_RAM))


HOST_FREE_DISK = 10 * 1024**4


@pytest.fixture(autouse=True)
def _a_fixed_amount_of_disk(monkeypatch: pytest.MonkeyPatch) -> None:
    """The catalog route and the download manager read the free disk (models_catalog_routes._free, downloads_api._free_space). A test must not depend on how full the machine
    it runs on is (a 34 GB model does not fit a Mac with 26 GiB free), so every test starts with 10 TiB free; a test about room patches the same functions with its own number."""
    monkeypatch.setattr(models_catalog_routes, "_free", lambda _folder: HOST_FREE_DISK)
    monkeypatch.setattr(downloads_api, "_free_space", lambda _folder: HOST_FREE_DISK)
