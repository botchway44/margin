"""Fake container engines for the runtime tests: small scripts named `docker` that answer like a real one would,
so the runtime's code (discovery, self-test, install) runs for real without any engine installed."""
import stat
from pathlib import Path


def fake_docker(folder: Path, up: bool = True, name: str = "docker", leak: bool = False, no_control: bool = False,
                share_ok: bool = True, only_host: str | None = None) -> Path:
    """A `docker` that records its calls in calls.log next to it.

    up          `info` succeeds (the engine is running)
    only_host   `info` only succeeds when DOCKER_HOST is exactly this (an engine reached through a socket)
    leak        a container on the internal network CAN reach the Mac (an engine that would be unsafe)
    no_control  a container on the normal network can NOT reach the Mac (the check could prove nothing)
    share_ok    a bind-mounted folder shows what is in it (False: the silent empty folder of an unshared path)
    """
    folder.mkdir(parents=True, exist_ok=True)
    script = folder / name
    log = folder / "calls.log"
    up_test = f'[ "$DOCKER_HOST" = "{only_host}" ]' if only_host else ("true" if up else "false")
    script.write_text(f"""#!/bin/bash
echo "$DOCKER_HOST :: $@" >> {log}
connect() {{ python3 -c "import socket,sys; socket.create_connection(('127.0.0.1',int(sys.argv[1])),timeout=2).close()" "$1" 2>/dev/null; }}
case "$1" in
  info) if {up_test}; then echo 29.0; else echo "Cannot connect to the Docker daemon" >&2; exit 1; fi ;;
  image) exit 0 ;;
  inspect) exit 1 ;;
  pull) exit 0 ;;
  network)
    case "$2" in
      inspect) echo "172.17.0.1" ; exit 0 ;;
      *) exit 0 ;;
    esac ;;
  rm) exit 0 ;;
  run)
    net=""; port=""; mounts=0
    for ((i=1;i<=$#;i++)); do
      a="${{!i}}"; n=$((i+1))
      [ "$a" = "--network" ] && net="${{!n}}"
      [ "$a" = "-v" ] && mounts=$((mounts+1))
    done
    port="${{@: -2:1}}"
    if [ "$mounts" -gt 0 ]; then
      {'for ((k=0;k<mounts;k++)); do echo margin-share-ok; done; exit 0' if share_ok else 'echo; exit 0'}
    fi
    if [ "$net" = "bridge" ]; then
      {'echo DONE' if no_control else 'connect "$port" && echo "REACHED 192.168.5.2"; echo DONE'}
    else
      {'connect "$port" && echo "REACHED 192.168.5.2"; echo DONE' if leak else 'echo DONE'}
    fi ;;
  *) exit 0 ;;
esac
""")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return script


FAKE_LIMACTL = """#!/bin/bash
# a pretend limactl: keeps its state in $LIMA_HOME/state and records every call
mkdir -p "$LIMA_HOME"
echo "$LIMA_HOME :: $@" >> "$LIMA_HOME/calls.log"
case "$1" in
  start) { [ -n "$FAKE_LIMA_FAIL" ] || [ -f "$LIMA_HOME/../fail" ]; } && { echo "boom: cannot start" >&2; exit 1; }
         mkdir -p "$LIMA_HOME/margin/sock"; touch "$LIMA_HOME/margin/sock/docker.sock"; echo Running > "$LIMA_HOME/state" ;;
  stop) echo Stopped > "$LIMA_HOME/state" ;;
  list) cat "$LIMA_HOME/state" 2>/dev/null || true ;;
  delete) rm -rf "$LIMA_HOME/margin" "$LIMA_HOME/state" ;;
esac
exit 0
"""


def make_release(tmp_path: Path) -> dict[str, bytes]:
    """The three downloads of the guided install, as tiny fakes: a Lima tarball with a pretend limactl, a Docker client
    tarball holding the fake docker, and a pretend VM image."""
    import io
    import tarfile

    def tgz(files: dict[str, bytes]) -> bytes:
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as tar:
            for name, data in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                info.mode = 0o755
                tar.addfile(info, io.BytesIO(data))
        return buf.getvalue()

    docker = fake_docker(tmp_path / "dockersrc").read_bytes()
    return {
        "lima.tgz": tgz({"bin/limactl": FAKE_LIMACTL.encode(), "share/lima/note.txt": b"guest agent"}),
        "docker.tgz": tgz({"docker/docker": docker}),
        "image.img": bytes(range(256)) * 2000,
    }
