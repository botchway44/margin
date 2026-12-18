"""A sandbox builder moved out of test_sandbox_unit.py."""

import stat
from pathlib import Path

from chatstore.sandbox import Sandbox


def fake_docker(tmp_path: Path, behaviour: str = "ok") -> str:
    """Records every call to calls.log. `inspect` says the container does not exist until `run` made it."""
    script = tmp_path / "docker"
    log = tmp_path / "calls.log"
    script.write_text(f"""#!/bin/bash
echo "$@" >> {log}
case "$1" in
  info) {"exit 1" if behaviour == "down" else "echo 29.0"} ;;
  network) [ "$2" = "inspect" ] && exit 1 || exit 0 ;;
  inspect) exit 1 ;;
  run|start|rm|stop) exit 0 ;;
  exec) echo "hello from the sandbox"; echo "a warning" >&2; exit 0 ;;
  logs) echo "allow CONNECT pypi.org:443 -> 1.2.3.4"; echo "DENY  host.docker.internal is not on the allowed list" ;;
  *) exit 0 ;;
esac
""")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return str(script)


def make(tmp_path: Path, behaviour: str = "ok") -> Sandbox:
    return Sandbox(
        tmp_path / "sb",
        docker=fake_docker(tmp_path, behaviour),
        proxy_script=tmp_path / "egress_proxy.py",
    )
