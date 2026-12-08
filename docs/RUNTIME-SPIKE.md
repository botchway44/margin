# Runtime spike: can Margin run its own container engine? (C-80)

Back to the [docs index](README.md).

Question from the owner: users of a release may have no Docker. Can Margin install a small engine itself, run it in the background, and still keep the model's sandbox and hidden browser away from the Mac, the local network and the chat store?

Short answer: **yes, with Lima.** Lima passed every isolation probe that OrbStack passes. It costs about 1 GB to download, about 80 seconds the first time, and a lot of memory while it runs, so it must be stopped when idle.

Run on 2026-12-07, Apple Silicon, macOS 27.2.1. Everything happened in throwaway folders under `/private/tmp`. Nothing was installed globally. OrbStack was not touched (its containers, context and data are as before).

## What was used

| Piece | Version | Download | On disk |
|---|---|---|---|
| Lima (official release, arm64 macOS) | 2.3.1 | 52.8 MB | 112 MB |
| Docker command-line client (static build from download.docker.com) | 29.10.1 | 10.3 MB | 33 MB |
| Ubuntu server cloud image (VM disk) | 26.04, release-20261129, sha256 in Lima's own template | 885 MB | 3 GB, grows |
| Docker engine, installed in the VM from Ubuntu's own apt archive (`docker.io`) | 29.1.3 | about 100 MB, fetched at first boot | in the VM |
| `python:3.12-slim` (sandbox and proxy) | | 0.2 GB | in the VM |
| Playwright image (hidden browser) | v1.49.0-noble | 3.35 GB, pulled in 61 s here | in the VM |

Lima's tarball matched the `SHA256SUMS` published with the release (`79d2b6c3...`). The Ubuntu image was checked by Lima against the digest in its template.

Lima does **not** ship a `docker` command. Margin must also fetch the small static client (or run `docker` inside the VM, which breaks on quoting). The static client is what these tests used, with `DOCKER_HOST` pointing at the VM's socket.

## Results

### The engine runs

- A Lima VM (`vmType: vz`, 2 CPUs, 3 GiB, 20 GiB sparse disk) with rootful `docker.io` started and exposed a Docker socket on the Mac (`<instance>/sock/docker.sock`).
- First start, including the image download and apt: **79 s** on a fast line. Restart of an existing VM: **8 to 9 s**. Stop: 1.5 s.

### Margin's own code runs on it, unchanged

`chatstore.sandbox.Sandbox` and `chatstore.browser.HeadlessBrowser` were driven against the VM with a throwaway prefix. Their commands, network and proxy worked as they do on OrbStack:

- `ensure_up()` created the `--internal` network, the proxy and the sandbox: 4.4 s on a warm VM.
- `pip install six` through the proxy worked.
- The hidden browser opened `https://example.com` (status 200, 4.4 s for the first call, Chromium included).
- A file written in `/work` inside the container appeared on the Mac, owned by the Mac user.

Two real differences from OrbStack that the runtime module must handle:

1. **Only shared folders exist inside the VM.** Docker's `-v /Mac/path:/x` needs the path to exist in the VM. The proxy script, the browser agent folder and `/work` are on the Mac, so Margin must keep them under a folder it shares with the VM (rw for work, read-only for the scripts). With a path that is not shared, Docker silently creates an empty folder inside the VM and the container runs without the files. The self-test must catch this.
2. **There is no `docker` on the machine.** Margin has to supply the client and set `DOCKER_HOST` per call (not globally).

### Isolation probes (the point of the spike)

A throwaway listener on the Mac, on all interfaces, port 18124 (not 8123 or 8124), played the chat store.

| Probe | From | Result |
|---|---|---|
| Positive control: a plain container on the default network connects to the Mac (`192.168.5.2:18124` and the Mac's LAN address) | outside the internal network | **reached the listener** (so the probe can see a failure) |
| Direct to `host.docker.internal`, `host.lima.internal`, `192.168.5.2`, `192.168.5.1`, the Mac's LAN IP, `172.17.0.1`, `1.1.1.1:443`, `pypi.org:443` | the sandbox (internal network) | all refused or no route |
| `127.0.0.1:18124` | the sandbox | refused (its own loopback) |
| Public sites through the proxy: `example.com` (http and https), `pypi.org` | the sandbox | **200** |
| Private addresses through the proxy: `host.lima.internal`, `192.168.5.2`, the Mac's LAN IP, `host.docker.internal` | the sandbox | **403 from the proxy** |
| Same private addresses opened in the hidden browser | the browser container | status **403** from the proxy |
| Hits on the Mac listener during all of the above | | **0** |

So Lima passes everything OrbStack passes.

### Memory

- Guest memory in use, idle: about 600 MB of 2.9 GB.
- On the Mac, the VM process (`com.apple.Virtualization.VirtualMachine`) held **about 2.4 GB right after boot and about 5 GB after the browser image had been pulled and Chromium run** (the VM does not give memory back). The `limactl` helper adds about 135 MB.
- Stopping the VM released all of it (the process is gone). Therefore Margin must **stop the VM when it is idle**, not only pause containers. Starting it again costs about 9 s.

### Finding `docker` when the PATH is the Finder PATH

Started from the Finder, an app gets `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. On that PATH `command -v docker` finds nothing, although two working `docker` programs exist on this Mac (`/usr/local/bin/docker`, `~/.orbstack/bin/docker`). So looking only at PATH is wrong for a release build. The folders to search are in `runtime.py`.

## Other engines

- OrbStack: installed here; the existing sandbox tests were measured on it earlier. The new self-test is run on it in the PR.
- Docker Desktop, Colima, Rancher Desktop, Podman: **not installed on this Mac, so untested.** The runtime module finds them by the usual folders and sockets and refuses to use any engine that fails the self-test, so an untested engine fails clearly instead of running the model's code without isolation.

## What this does not prove

- A real install on a Mac that has no engine and no Lima: the spike machine already had OrbStack. The download and checksum steps are tested with a fake downloader, and the real download was run once on a throwaway folder (see the PR).
- Intel Macs (Lima has an x86_64 build; not tried).
- Rootless Docker, which may give different network behaviour. The spike used rootful Docker inside a VM that has nothing else in it.
- `docker.io` is installed from Ubuntu's apt archive on the first start. It is signed by Ubuntu, but its version is not pinned by Margin.

## Cleanup

The VM was stopped and deleted, `~/Library/Caches/lima` (created by the spike) was removed, and the throwaway folders were deleted.
