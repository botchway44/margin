import re
from chatstore.model_catalog import CATALOG, entry, url


def test_ids_and_order():
    ids = [e.id for e in CATALOG]
    assert ids == ["small", "medium", "large", "xl", "qwen3-4b", "qwen3-8b", "qwen3-14b", "qwen3-30b", "summary"]
    assert len(ids) == len(set(ids))


def test_bytes_ascending():
    sizes = [e.bytes for e in CATALOG if e.tier in ("small", "medium", "large", "xl")]
    assert sizes == sorted(sizes)


def test_sha256_format_and_uniqueness():
    hashes = [f.sha256 for e in CATALOG for f in e.files]
    for h in hashes:
        assert re.fullmatch(r"[0-9a-f]{64}", h)
    assert len(hashes) == len(set(hashes))


def test_min_ram_ascending():
    rams = [e.min_ram_gb for e in CATALOG if e.tier in ("small", "medium", "large", "xl")]
    assert rams == sorted(rams)


def test_file_suffix_and_url():
    for e in CATALOG:
        for f in e.files:
            assert f.name.endswith(".gguf")
            u = url(e, f.name)
            assert u.startswith("https://huggingface.co/")
            assert u.endswith(f.name)


def test_entry_lookup():
    medium = entry("qwen3-8b")
    assert medium is not None and medium.bytes == 5027783488
    assert entry("nope") is None