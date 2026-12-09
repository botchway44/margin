"""Every test gets its own folder for saved tool outputs (digest.py), so none writes into the real ~/.margin."""

import pytest

from chatstore import digest


@pytest.fixture(autouse=True)
def _own_outputs_folder(tmp_path_factory: pytest.TempPathFactory):
    root = tmp_path_factory.mktemp("outputs")
    digest.configure(digest.OutputStore(root))
    yield
    digest.configure(None)

