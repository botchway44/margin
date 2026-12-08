"""Writes the three fake downloads of the guided install and a manifest pointing at a local server, for the Electron test.
    python make_fake_release.py OUTDIR BASE_URL   ->  OUTDIR/{lima.tgz,docker.tgz,image.img,manifest.json}
Nothing here downloads anything or touches a real engine."""
import hashlib
import json
import sys
from pathlib import Path

from runtime_fakes import make_release

out, base = Path(sys.argv[1]), sys.argv[2]
out.mkdir(parents=True, exist_ok=True)
files = make_release(out / "src")
manifest: dict[str, object] = {"version": "fake"}
for key, name in (("lima", "lima.tgz"), ("docker_cli", "docker.tgz"), ("image", "image.img")):
    (out / name).write_bytes(files[name])
    manifest[key] = {"url": f"{base}/{name}", "sha256": hashlib.sha256(files[name]).hexdigest(), "size": len(files[name])}
(out / "manifest.json").write_text(json.dumps(manifest))
