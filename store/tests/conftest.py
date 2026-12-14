"""Every test gets its own folder for saved tool outputs (digest.py), so none writes into the real ~/.margin, and a fixed amount of memory for the model fit and download guards."""

import os

import pytest

from chatstore import digest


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
