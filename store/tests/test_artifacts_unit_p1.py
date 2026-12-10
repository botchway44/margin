import pytest
from chatstore.artifacts import ArtifactError, kind_of


def test_kind_of_known_extensions():
    assert kind_of("photo.png") == "image"
    assert kind_of("script.py") == "code"
    assert kind_of("readme.md") == "document"
    assert kind_of("data.csv") == "data"
    assert kind_of("page.html") == "web"


def test_kind_of_case_insensitive():
    assert kind_of("IMAGE.JPG") == "image"
    assert kind_of("Script.PY") == "code"


def test_kind_of_unknown_extension_returns_other():
    assert kind_of("archive.zip") == "other"
    assert kind_of("mystery.xyz") == "other"


def test_kind_of_no_extension():
    assert kind_of("Makefile") == "other"
    assert kind_of("") == "other"


def test_artifact_error_is_value_error():
    err = ArtifactError("test message")
    assert isinstance(err, ValueError)
    assert str(err) == "test message"


def test_artifact_error_raised_and_caught():
    with pytest.raises(ArtifactError, match="boom"):
        raise ArtifactError("boom")
