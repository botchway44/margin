"""The diagrams in docs/ are OpenPencil documents (docs/diagrams/*.fig) exported to docs/images/.

This does not read the .fig files (they are made and edited in the app). It checks what a reader and a maintainer rely on:
every picture a doc links exists and is a real image, and every .fig is described in docs/diagrams/README.md.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
LINK = re.compile(r"\]\((?:\./)?((?:\.\./)?(?:docs/)?images/[A-Za-z0-9._-]+\.(?:png|svg))\)")


def _linked_images() -> dict[Path, str]:
    """Every docs/images/*.png|svg a markdown file links, with the file that links it."""
    found: dict[Path, str] = {}
    for md in [*DOCS.glob("*.md"), ROOT / "README.md"]:
        for target in LINK.findall(md.read_text(encoding="utf-8")):
            base = md.parent
            path = (ROOT / target) if target.startswith("docs/") else (base / target).resolve()
            found[path] = md.name
    return found


def test_every_linked_image_exists_and_is_real() -> None:
    linked = _linked_images()
    assert linked, "no image links found: the link pattern is broken"
    for path, doc in linked.items():
        assert path.is_file(), f"{doc} links {path.relative_to(ROOT)}, which does not exist"
        if path.suffix == ".png":
            assert path.stat().st_size > 10_000 and path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", f"{path.name} is not a real PNG"


def test_every_diagram_png_has_an_svg_and_a_page_in_the_readme() -> None:
    # install-02..05 are real screenshots from the clean-Mac test (INSTALL.md), not drawn diagrams, so they have no SVG
    readme = (DOCS / "diagrams" / "README.md").read_text(encoding="utf-8")
    names = [p.stem for p in (DOCS / "images").glob("*.png") if re.match(r"(arch|mem|browser|watcher|notifications|desktop|home|notebook|release|google|security)-0|install-01-|memory-v2-architecture", p.stem)]
    assert len(names) >= 27, names
    for name in names:
        assert (DOCS / "images" / f"{name}.svg").is_file(), f"{name}.svg is missing next to its PNG"
        assert f"`{name}`" in readme, f"{name} is not listed in docs/diagrams/README.md"


def test_every_fig_is_listed_in_the_readme() -> None:
    readme = (DOCS / "diagrams" / "README.md").read_text(encoding="utf-8")
    figs = sorted((DOCS / "diagrams").glob("*.fig"))
    assert len(figs) == 5, figs
    for fig in figs:
        assert f"`{fig.name}`" in readme, f"{fig.name} is not listed in docs/diagrams/README.md"
