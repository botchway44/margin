"""A diagram's editable source (docs/diagrams/*.fig) must hold the text of its exported picture (docs/images/<page>.svg).

Why: an OpenPencil save that happens before every page is loaded drops the text of the pages it did not load. The file still opens,
the page names are still there, the exports still look right, and nobody can edit those pictures any more (C-282: runtime.fig lost
the text of 6 of 8 pages; memory.fig had already lost four pages). `test_diagrams.py` never reads the .fig files, so it passed.

The check counts the text strings of each page in the .fig (figtext.py reads them) and in its SVG (one `<text>` element is one
string; an element with no words is skipped, as is whitespace). Tolerance is zero: on every intact page the two counts are equal
today, and "a few strings missing" is exactly what a half-lost page looks like. Then the strings themselves are compared, so a
source that still holds as many strings but says something older (a renamed product) fails too.
"""

from __future__ import annotations

import html
import re
import shutil
from collections import Counter
from pathlib import Path

from figtext import HIDDEN_PAGE, page_texts

ROOT = Path(__file__).resolve().parents[2]
DIAGRAMS = ROOT / "docs" / "diagrams"
IMAGES = ROOT / "docs" / "images"
TEXT_ELEMENT = re.compile(r"<text\b.*?</text>", re.S)
TSPAN = re.compile(r"<tspan[^>]*>(.*?)</tspan>", re.S)


def _squash(text: str) -> str:
    """Line breaks and the spaces around them differ between a source box and its export; the words do not."""
    return re.sub(r"\s+", "", text)


def svg_strings(svg: Path) -> list[str]:
    """The strings drawn in an exported SVG, whitespace removed, empty ones dropped."""
    found = (_squash(html.unescape("".join(TSPAN.findall(t)))) for t in TEXT_ELEMENT.findall(svg.read_text(encoding="utf-8")))
    return [s for s in found if s]


def source_problems(diagrams: Path, images: Path) -> list[str]:
    """One line per page whose .fig holds fewer strings than its SVG, or other strings than its SVG."""
    problems: list[str] = []
    for fig in sorted(diagrams.glob("*.fig")):
        for page, raw in page_texts(fig).items():
            if page == HIDDEN_PAGE:
                continue
            svg = images / f"{page}.svg"
            if not svg.is_file():
                problems.append(f"{fig.name} / {page}: no exported {svg.name}")
                continue
            in_fig = Counter(s for s in map(_squash, raw) if s)
            in_svg = Counter(svg_strings(svg))
            n_fig, n_svg = sum(in_fig.values()), sum(in_svg.values())
            if n_fig < n_svg:
                problems.append(f"{fig.name} / {page}: the .fig holds {n_fig} text strings, its SVG {n_svg}")
            elif in_fig != in_svg:
                only_svg, only_fig = sum((in_svg - in_fig).values()), sum((in_fig - in_svg).values())
                problems.append(f"{fig.name} / {page}: {only_svg} strings only in the SVG, {only_fig} only in the .fig ({n_fig} and {n_svg} in all)")
    return problems


def test_every_figure_page_holds_the_text_of_its_picture() -> None:
    assert source_problems(DIAGRAMS, IMAGES) == []


def test_the_reader_finds_text_in_every_source_file() -> None:
    """A reader that silently found nothing would make the check above pass for the wrong reason."""
    files = sorted(DIAGRAMS.glob("*.fig"))
    assert len(files) >= 5
    for fig in files:
        pages = {p: t for p, t in page_texts(fig).items() if p != HIDDEN_PAGE}
        assert pages, fig.name
        assert sum(len(t) for t in pages.values()) > 20, fig.name


def _copy(tmp_path: Path, fig: str, page: str) -> tuple[Path, Path]:
    diagrams, images = tmp_path / "diagrams", tmp_path / "images"
    diagrams.mkdir()
    images.mkdir()
    shutil.copy(DIAGRAMS / fig, diagrams / fig)
    shutil.copy(IMAGES / f"{page}.svg", images / f"{page}.svg")
    return diagrams, images


def test_a_loss_planted_in_a_copy_is_caught(tmp_path: Path) -> None:
    """Copy an intact page, add two strings to the copied SVG that the copied .fig does not hold: the check names the page and counts."""
    diagrams, images = _copy(tmp_path, "architecture.fig", "arch-01-system-map")
    # only this page has an SVG in the copy, so the other pages of the file are reported as "no exported svg": look at this one only
    assert [p for p in source_problems(diagrams, images) if "arch-01-system-map" in p] == []
    svg = images / "arch-01-system-map.svg"
    svg.write_text(svg.read_text(encoding="utf-8").replace("</svg>", '<text><tspan x="0" y="0">planted one</tspan></text><text><tspan x="0" y="0">planted two</tspan></text></svg>'), encoding="utf-8")
    planted = [p for p in source_problems(diagrams, images) if "arch-01-system-map" in p]
    assert planted == ["architecture.fig / arch-01-system-map: the .fig holds 60 text strings, its SVG 62"]


def test_a_renamed_word_with_the_same_count_is_caught(tmp_path: Path) -> None:
    diagrams, images = _copy(tmp_path, "architecture.fig", "arch-01-system-map")
    svg = images / "arch-01-system-map.svg"
    words = re.search(r"<tspan[^>]*>([A-Za-z]{5,})</tspan>", svg.read_text(encoding="utf-8"))
    assert words
    svg.write_text(svg.read_text(encoding="utf-8").replace(words.group(1), "Zzzzzz", 1), encoding="utf-8")
    found = [p for p in source_problems(diagrams, images) if "arch-01-system-map" in p]
    assert len(found) == 1 and "only in the SVG" in found[0]
