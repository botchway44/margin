import re
from chatstore.model_catalog import CATALOG, entry, url


def test_ids_and_order():
    ids = [e.id for e in CATALOG]
    assert ids == ["small", "medium", "large", "xl"]
    assert len(ids) == len(set(ids))


def test_bytes_ascending():
    sizes = [e.bytes for e in CATALOG]
    assert sizes == sorted(sizes)


def test_sha256_format_and_uniqueness():
    hashes = [e.sha256 for e in CATALOG]
    for h in hashes:
        assert re.fullmatch(r"[0-9a-f]{64}", h)
    assert len(hashes) == len(set(hashes))


def test_min_ram_ascending():
    rams = [e.min_ram_gb for e in CATALOG]
    assert rams == sorted(rams)


def test_file_suffix_and_url():
    for e in CATALOG:
        assert e.file.endswith(".gguf")
        u = url(e)
        assert u.startswith("https://huggingface.co/")
        assert u.endswith(e.file)


def test_entry_lookup():
    medium = entry("medium")
    assert medium is not None and medium.bytes == 5027783488
    assert entry("nope") is None