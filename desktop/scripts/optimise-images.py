"""Shrinks the README screenshots (docs/images/*.png that screenshots.mjs makes) to a 256-colour palette.
    uv run --with pillow desktop/scripts/optimise-images.py [folder]
Screens of flat UI lose nothing visible. Fails if any picture stays above 400 KB."""
import pathlib
import sys

from PIL import Image

LIMIT = 400 * 1024
NAMES = {"home", "catchup", "chat", "scheduled", "scheduled-job", "scheduled-run", "updates", "systems", "connectors", "home-phone", "side-panel-browser"}
folder = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parents[2] / "docs/images")
big = []
for path in sorted(folder.glob("*.png")):
    if path.stem.removesuffix("-light") not in NAMES:
        continue
    before = path.stat().st_size
    image = Image.open(path).convert("RGB")
    image.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)
    after = path.stat().st_size
    print(f"{path.name}: {before // 1024} KB -> {after // 1024} KB")
    if after > LIMIT:
        big.append(path.name)
if big:
    sys.exit(f"still over 400 KB: {big}")
