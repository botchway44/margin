"""Margin's own container engine: Lima (a small Linux VM on Apple's own virtualization) running Docker.

Used only when the person has no engine of their own and agrees to install this one. Everything lives in ONE folder
(<data>/runtime/managed) and deleting that folder removes it all. Nothing is installed anywhere else, nothing needs
an administrator password, and nothing is shared with the VM except the sandbox's work folder and a read-only
folder of Margin's own scripts (so the model's code cannot see the person's other files).

Three pinned downloads, each checked against a SHA-256 written here before it is used:
  Lima (limactl)  github.com/lima-vm/lima releases     the program that runs the VM
  docker client   download.docker.com static build      Lima has no `docker` command of its own
  VM image        cloud-images.ubuntu.com               the Linux the engine runs in (Lima's own template pins the same digest)
The Docker engine itself is installed inside the VM from Ubuntu's apt archive on the first start. That is signed by
Ubuntu but its version is not pinned by Margin. Measured numbers: docs/RUNTIME-SPIKE.md.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tarfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from .runtime_download import download
from .runtime_find import Engine

INSTANCE = "margin"
Progress = Callable[[str, str, int, int], None]  # step, plain label, bytes done, bytes total


@dataclass(frozen=True)
class Asset:
    url: str
    sha256: str
    size: int  # bytes, for the estimate shown before the person agrees


@dataclass(frozen=True)
class Manifest:
    version: str
    lima: Asset
    docker_cli: Asset
    image: Asset

    def download_bytes(self) -> int:
        return self.lima.size + self.docker_cli.size + self.image.size


PINNED = Manifest(
    "lima-2.3.1+ubuntu-26.04-release-20261129",
    Asset("https://github.com/lima-vm/lima/releases/download/v2.3.1/lima-2.3.1-Darwin-arm64.tar.gz",
          "79d2b6c357cfd1c4a93ead440d7f545c5b5e159d1c2090c4a2b418cfa4198bc1", 52_824_492),
    Asset("https://download.docker.com/mac/static/stable/aarch64/docker-29.10.1.tgz",
          "c4fc3a3afe720b76a23d499a8f43d5b9774a09f7b85f1af75d9005b32a7b2cf4", 10_330_590),
    Asset("https://cloud-images.ubuntu.com/releases/resolute/release-20261129/ubuntu-26.04-server-cloudimg-arm64.img",
          "acb311a9343b123eab094ffd2bc21ba29dea96a39d40f24f0aff3feef1492a89", 928_380_928),
)


class LimaError(Exception):
    """Plain words about what failed."""


def load_manifest(path: Path) -> Manifest:
    """A manifest from a file (for a mirror or a test): the same shape as PINNED."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    parts = {k: Asset(str(raw[k]["url"]), str(raw[k]["sha256"]), int(raw[k]["size"])) for k in ("lima", "docker_cli", "image")}
    return Manifest(str(raw.get("version", "custom")), parts["lima"], parts["docker_cli"], parts["image"])


def _unpack(archive: Path, into: Path) -> None:
    """Extract a tarball into a fresh folder, refusing anything that would land outside it (the `data` filter)."""
    staging = into.with_name(into.name + ".new")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    try:
        with tarfile.open(archive) as tar:
            tar.extractall(staging, filter="data")
    except (tarfile.TarError, OSError) as error:
        shutil.rmtree(staging, ignore_errors=True)
        raise LimaError(f"A downloaded file could not be unpacked ({error}). It was not used.") from error
    shutil.rmtree(into, ignore_errors=True)
    staging.replace(into)


class Lima:
    SOCKET_LIMIT = 100  # a Unix socket path may not be much longer than 104 bytes on macOS
    LONGEST_INSIDE = len(f"/{INSTANCE}/sock/docker.sock")  # the longest file the engine makes under its home folder
    SHORT_BASE = "/tmp"  # short on purpose

    def __init__(self, home: Path, work_dir: Path, manifest: Manifest = PINNED, run: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run) -> None:
        self.root = home / "managed"
        self.work_dir = work_dir
        self.share_dir = home / "share"  # Margin's scripts, read-only inside the VM
        self.manifest = manifest
        self._run = run
        self.real_vm = self.root / "vm"  # where every VM file really lives
        self.vm_home = self._short_home()  # LIMA_HOME: the real folder, or a short link to it when the real path is too long for a socket
        self.downloads = self.root / "downloads"
        self.limactl = self.root / "lima" / "bin" / "limactl"
        self.docker = self.root / "docker-cli" / "docker" / "docker"
        self.socket = self.vm_home / INSTANCE / "sock" / "docker.sock"
        self.marker = self.root / "installed.json"

    def _short_home(self) -> Path:
        """The engine's sockets must fit in about 104 bytes, and a real home folder can be long
        (/Users/<long name>/...). If the real path fits it is used; if not, a short link to it is (the files stay where
        they are: only the NAME the engine and the Docker client use is short). One link per data folder."""
        if len(str(self.real_vm)) + self.LONGEST_INSIDE <= self.SOCKET_LIMIT:
            return self.real_vm
        tag = hashlib.sha1(str(self.root).encode()).hexdigest()[:8]
        return Path(f"{self.SHORT_BASE}/margin-{os.getuid()}-{tag}")

    def _ensure_link(self) -> None:
        if self.vm_home == self.real_vm:
            return
        self.real_vm.mkdir(parents=True, exist_ok=True)
        try:
            if self.vm_home.is_symlink() and self.vm_home.resolve() == self.real_vm.resolve():
                return
            if self.vm_home.is_symlink() or self.vm_home.exists():
                raise OSError("something else is at the short path")
            os.symlink(self.real_vm, self.vm_home)
        except OSError as error:
            raise LimaError("Margin could not set up a short path for the engine's connection. Quit Margin, open it again and press Try again. If it keeps happening, the logs folder (Home, then Logs) has the details.") from error
        if len(str(self.socket)) > self.SOCKET_LIMIT:
            raise LimaError("Margin could not make the engine's connection path short enough. Quit Margin, open it again and press Try again.")

    # -- what is there -----------------------------------------------------------------------------
    def installed(self) -> bool:
        return self.marker.is_file() and self.limactl.is_file() and self.docker.is_file()

    def engine(self) -> Engine:
        return Engine("Margin's own engine", str(self.docker), f"unix://{self.socket}", running=self.is_running(), managed=True)

    def _env(self) -> dict[str, str]:
        import os

        env = dict(os.environ)
        if self.real_vm.exists():
            self._ensure_link()
        env["LIMA_HOME"] = str(self.vm_home)
        return env

    def _lima(self, *args: str, timeout: float = 120) -> subprocess.CompletedProcess[str]:
        try:
            return self._run([str(self.limactl), *args], capture_output=True, text=True, timeout=timeout, check=False, env=self._env())
        except (OSError, subprocess.TimeoutExpired) as error:
            raise LimaError(f"The engine program did not answer ({error}).") from error

    def is_running(self) -> bool:
        if not self.limactl.is_file():
            return False
        try:
            return self._lima("list", INSTANCE, "--format", "{{.Status}}", timeout=20).stdout.strip() == "Running"
        except LimaError:
            return False

    # -- install ----------------------------------------------------------------------------------
    def install(self, progress: Progress) -> None:
        """Download (resuming), check, unpack, write the VM's settings, start it for the first time.
        Raises LimaError with a plain sentence. Safe to call again after a failure: finished files are kept."""
        m = self.manifest
        for step, label, asset, name in (
            ("download-lima", "Downloading the engine program", m.lima, "lima.tgz"),
            ("download-docker", "Downloading the Docker command", m.docker_cli, "docker.tgz"),
            ("download-image", "Downloading the small Linux the engine runs in", m.image, "image.img"),
        ):
            progress(step, label, 0, asset.size)
            download(asset.url, self.downloads / name, asset.sha256, lambda done, total, s=step, lb=label: progress(s, lb, done, total))
        progress("unpack", "Unpacking", 0, 0)
        _unpack(self.downloads / "lima.tgz", self.root / "lima")
        _unpack(self.downloads / "docker.tgz", self.root / "docker-cli")
        for program in (self.limactl, self.docker):
            if not program.is_file():
                raise LimaError("A downloaded file did not contain what was expected, so it was not used.")
            program.chmod(0o755)
        self.write_config()
        progress("start", "Starting the engine for the first time (about a minute)", 0, 0)
        self._start_first_time()
        self.marker.write_text(json.dumps({"version": m.version}), encoding="utf-8")

    def write_config(self) -> None:
        self.work_dir.mkdir(parents=True, exist_ok=True)
        self.share_dir.mkdir(parents=True, exist_ok=True)
        self.real_vm.mkdir(parents=True, exist_ok=True)
        self._ensure_link()
        image = self.manifest.image
        (self.root / "margin.yaml").write_text(
            "minimumLimaVersion: 2.0.0\n"
            "base:\n- template:_images/ubuntu-lts\n"
            "vmType: vz\ncpus: 2\nmemory: 3GiB\ndisk: 20GiB\n"
            f"images:\n- location: \"{self.downloads / 'image.img'}\"\n  arch: aarch64\n  digest: \"sha256:{image.sha256}\"\n"
            "mounts:\n"
            f"- location: \"{self.work_dir}\"\n  writable: true\n"
            f"- location: \"{self.share_dir}\"\n  writable: false\n"
            "containerd:\n  system: false\n  user: false\n"
            "provision:\n- mode: system\n  script: |\n    #!/bin/bash\n    set -eux -o pipefail\n"
            "    export DEBIAN_FRONTEND=noninteractive\n    apt-get update\n    apt-get install -y docker.io\n    usermod -aG docker {{.User}}\n"
            "probes:\n- script: |\n    #!/bin/bash\n    set -eux -o pipefail\n"
            "    timeout 120 bash -c \"until docker info >/dev/null 2>&1 || sudo docker info >/dev/null 2>&1; do sleep 3; done\"\n"
            "portForwards:\n- guestSocket: /var/run/docker.sock\n  hostSocket: \"{{.Dir}}/sock/docker.sock\"\n",
            encoding="utf-8",
        )

    def _start_first_time(self) -> None:
        done = self._lima("start", f"--name={INSTANCE}", "--tty=false", str(self.root / "margin.yaml"), timeout=1800)
        if done.returncode != 0:
            raise LimaError(f"The engine did not start: {(done.stderr or done.stdout).strip()[-300:]}")

    # -- run --------------------------------------------------------------------------------------
    def start(self) -> None:
        if self.is_running():
            return
        done = self._lima("start", INSTANCE, "--tty=false", timeout=600)
        if done.returncode != 0:
            raise LimaError(f"The engine did not start: {(done.stderr or done.stdout).strip()[-300:]}")

    def stop(self) -> None:
        if self.limactl.is_file():
            self._lima("stop", INSTANCE, timeout=120)

    def remove(self) -> None:
        """Delete the VM and everything downloaded. The work folder and the person's files are not under `root`."""
        if self.limactl.is_file():
            self._lima("stop", INSTANCE, timeout=120)
            self._lima("delete", "--force", INSTANCE, timeout=120)
        if self.vm_home != self.real_vm and self.vm_home.is_symlink():
            self.vm_home.unlink()
        shutil.rmtree(self.root, ignore_errors=True)
