"""The three fit bands (good, tight, too-big) are the same in Python (model_catalog.fit_band) and JavaScript (desktop/firstrun/choose.js fitBand).

One table of machines runs through both. The owner's Qwen4 35B A3B (32.9 GB) on a 48 GiB Mac must be TIGHT, never too big (docs/plans/change-model.md 3.4)."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from chatstore.model_catalog import CATALOG, CACHE_ALLOWANCE, GB, TIGHT_WORDS, entry, fit_band, fits

REPO = Path(__file__).resolve().parents[2]
NODE = shutil.which("node") or "/opt/homebrew/opt/node@24/bin/node"
SCRIPT = """
const c = require(process.argv[1]);
const rams = JSON.parse(process.argv[2]);
const out = {};
for (const ram of rams) out[ram] = Object.fromEntries(c.CATALOG.map((e) => [e.id, c.fitBand(e, ram)]));
process.stdout.write(JSON.stringify(out));
"""
GIB_TABLE = [8, 16, 24, 32, 48, 64]


def test_the_owners_qwen4_on_a_48_gib_mac_is_tight_not_too_big() -> None:
    xl = entry("xl")
    assert xl is not None and xl.bytes == 32_897_838_496
    assert not fits(xl, 48 * GB)  # the 55% rule alone would refuse the model the owner uses every day
    assert fit_band(xl, 48 * GB) == "tight"


def test_the_table_of_machines() -> None:
    expected = {
        8: {"small": "good", "medium": "too-big", "large": "too-big", "xl": "too-big"},
        16: {"small": "good", "medium": "good", "large": "too-big", "xl": "too-big"},
        32: {"small": "good", "medium": "good", "large": "good", "xl": "too-big"},
        48: {"small": "good", "medium": "good", "large": "good", "xl": "tight"},
        64: {"small": "good", "medium": "good", "large": "good", "xl": "good"},
    }
    for gib, bands in expected.items():
        for ident, band in bands.items():
            found = entry(ident)
            assert found is not None
            assert fit_band(found, gib * GB) == band, (gib, ident)


def test_the_edges_of_the_tight_band() -> None:
    xl = entry("xl")
    assert xl is not None
    ram_at_limit = (xl.bytes + CACHE_ALLOWANCE) / 0.70
    assert fit_band(xl, ram_at_limit) == "tight"
    assert fit_band(xl, ram_at_limit - 1_000) == "too-big"
    ram_good = xl.bytes / 0.55
    assert fit_band(xl, ram_good) == "good"
    assert fit_band(xl, ram_good - 1_000) == "tight"


def test_the_words_are_the_owners() -> None:
    assert TIGHT_WORDS == "Tight: replies may be slow"


def test_python_and_javascript_agree_on_every_entry_of_every_machine() -> None:
    if not Path(NODE).exists():
        pytest.skip("node is not installed")
    rams = [g * GB for g in GIB_TABLE] + [int(g * GB * 0.999) for g in GIB_TABLE] + [int(g * GB * 1.001) for g in GIB_TABLE]
    js = json.loads(subprocess.run([NODE, "-e", SCRIPT, str(REPO / "desktop" / "firstrun" / "choose.js"), json.dumps(rams)], capture_output=True, text=True, check=True).stdout)
    for ram in rams:
        for e in CATALOG:
            assert js[str(ram)][e.id] == fit_band(e, ram), (ram, e.id)
