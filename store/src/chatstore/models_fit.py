"""How each installed model fits this Mac, for the Models page (docs/plans/change-model.md 3.4 and 3.9).

The page never decides fit itself: it reads `band` ("good", "tight" or "too-big", the rule of model_catalog.fit_band, the same one the first-run chooser uses)
from GET /api/models. An unreadable memory size gives
`band: null` and the page says nothing about fit: it is never guessed.
"""

from __future__ import annotations

import os

from . import model_catalog

RAM_TEST_ENV = "MARGIN_RAM_BYTES"  # a test sets the Mac's memory (plain bytes); never set in a real run


def ram_bytes() -> int | None:
    """This Mac's memory in bytes, or None when it cannot be read (NaN, zero or an error all count as unreadable)."""
    forced = os.environ.get(RAM_TEST_ENV)
    if forced is not None:
        return int(forced) if forced.isdigit() and int(forced) > 0 else None
    try:
        total = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (ValueError, OSError, AttributeError):
        return None
    return total if total > 0 else None


def band_of(size: int, ram: int | None) -> str | None:
    """The fit band of a model of `size` bytes, or None when the memory is unreadable."""
    if ram is None:
        return None
    probe = model_catalog.CatalogEntry("", "", "chat", "alt", "", "", 0, (model_catalog.CatalogFile("", size, ""),))
    return model_catalog.fit_band(probe, float(ram))


def annotate(entries: list[dict[str, object]], ram: int | None) -> list[dict[str, object]]:
    """Each entry with its `band` added (the entry itself is not changed)."""
    out: list[dict[str, object]] = []
    for entry in entries:
        size = entry.get("bytes")
        out.append({**entry, "band": band_of(size, ram) if isinstance(size, int) and not isinstance(size, bool) else None})
    return out
