# Plan: "This is my own Mac": switches for the model's browser and shell blocks (C-422)

Owner, 2026-12-16, after the model said "only public web addresses open here" and "My shell here is blocked from touching local ports":

> **"you are blocking ... local urls too. at this point this is my personal local harness so why all these blocks? it also cant touch local ports"**

Then: **"please it should be able to do all these ... enable them, i will review all the others and give feedback and lets build all these in the same agent and close the blocks out please. we can run the full suite after they are all fixed or enabled"**

"All these" = no local addresses or ports (both browsers and the shell); no unix sockets (docker, tmux, ssh-agent); no launching apps or Apple Events; the shell's time and count limits.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

**Risk: HIGH (network and sandbox boundary).** One Sonnet builder, four slices in order. Each slice gets an Opus security review before the next. Full suites run once, at the end.

## What is there today (verified)

- **Fenced shell:** `POST /api/shell/run` (`shell_routes.py`) then `fence_run.py`. The profile is built per command in `fence_profile.py` `profile_for`; its last block denies unix sockets (mDNSResponder allowed), `localhost:*`, `appleevent-send`, `lsopen` and the launchservices mach lookup. LAN and internet are already open; only loopback is refused (`docs/SECURITY.md`).
- **Limits:** foreground default 120 s, max 600 s, command 20,000 characters, background 4 h; jobs: 8 running, 4 per chat, 1 MB ring, keep 600 s, 40 finished, 16 MB. `llama_profile.py` repeats the four network and launch rules for llama-server; `run.sh` writes it once at server start.
- **Visible browser (desktop):** `desktop/browser/public-address.js` refuses private addresses and `localhost`, `*.local`, `*.localhost`, `*.internal` by name. `controller.js` `canReach` guards every request and every open path (model `open`/`goto`, panel `go`, address bar, popups, tab revival). It spawns its own copy of `STORE/egress_proxy.py` (`PROXY_MODE=open`, `<-loopback>`, so loopback also goes through the proxy).
- **Egress proxy:** standalone; ports 80 and 443 only; `is_public` unwraps embedded IPv4; `EXTRA_DENIED` covers `0.250.250.0/24`, `198.18/15`, `192.0.0/24`, `100.64/10`; `decide` connects to the checked address (DNS-rebinding defence); mode read once at start.
- **Hidden browser:** container on the sandbox's `--internal` network, sharing ONE proxy container with the sandbox machine. It is internal because a normal network reached the chat store at `0.250.250.254:8124`. Scheduled jobs use the same daemon in private contexts.
- **Settings:** `~/.margin/prefs.json`; UI fields are keys in `Margin.config`. `POST /api/prefs` has NO page-token check today (verified in review): a follow-up.
- **Precedent for carve-outs:** `server.py` `own_ports = {8123, 8124, args.port, agent port}`.
- **Margin's own launch paths:** store and UI listen on TCP only; Electron's `SingletonSocket` is in user-data. `second-instance` and `open-url` act on argv: a `margin://` link opens a page, and `folderFromArgv` **opens a folder as the project** (writable by the shell).

## Decisions

**D1. One Settings group, "This is my own Mac", in Settings > Tools.** One switch per block, one plain line each. Code stays; behaviour is data from the settings file, live without restart (D8).

| Key (in `Margin.config`) | Label |
|---|---|
| `ownMacBrowserLocal` | Let the browsers open local addresses (a web page still cannot reach them on its own) |
| `ownMacShellLocal` | Let the shell reach local ports |
| `ownMacShellSockets` | Let the shell use local sockets (Docker can mount any folder, so file limits no longer hold) |
| `ownMacShellLaunch` | Let the shell start apps (a started app runs outside the sandbox) |
| `ownMacShellAppleEvents` | Let the shell control other apps (osascript can run commands outside the sandbox) |
| `ownMacShellLongRuns` | Let commands run longer and in parallel (D9) |

Above the group: **"With these on, the shell's sandbox limits files only on a best-effort basis. Your approvals, file guard and Margin's own ports stay protected."**

**D2. Default ON for this build; each switch can be turned off.** Owner is the only user. `OWN_MAC_DEFAULT = true` is ONE constant, in the UI (`settings.constants.ts`) and the store (`STORE/local_access.py`), so a public release flips one line. A missing key takes the default (no migration). Turning off writes `false`. A present non-boolean counts as **off** (fail closed). First start after upgrade shows one Home note. Public repo: see "For the owner to confirm" 1.

**D3. Kept closed whatever the switches say** (each lets a page or command get around approvals):
- **Margin's own TCP ports on ANY local address** (loopback, LAN IP, `::1`, embedded IPv6): `own_ports`, Phoenix `6026`, and the desktop's live ports (egress-proxy listener, Google OAuth loopback port while sign-in waits). `:8123` is the Margin UI with its page token (the model could turn on approve-all); `:8124` reads every chat; the proxy listener is a pivot.
- **Margin's own launch paths**, even with "start apps" on: the fence denies `lsopen` of the Margin app and `margin://` if SBPL can express it (builder verifies first); otherwise `second-instance` refuses `folderFromArgv` from a process not launched by the person. Attack: `open -a Margin ~/` makes home the writable project folder.
- **`SingletonSocket`** stays denied even with sockets on (deny placed after the allow).
- **Never-local ranges:** `169.254/16`, `fe80::/10` (cloud metadata), CGNAT `100.64/10` (also Tailscale/NetBird; owner's prod mesh is `100.108.x.x`), `0.0.0.0` and `::`, `0.250.250.0/24`, `198.18/15`, `192.0.0/24`, multicast.
- **Browser schemes:** only `http:`/`https:` and `about:blank`.
- **Shell writes to the data folder** stay denied in the profile (no guarantee once sockets, launch or Apple Events are on, D10).
- **Scheduled jobs** never get any of this (D7).

**D4. "Local" is decided by how the address is WRITTEN, never by what a name resolves to (DNS-rebinding rule).** Local = a loopback literal or `localhost`; an RFC1918 or ULA `fc00::/7` literal; a `*.local` name whose every address is loopback, RFC1918 or ULA. A public-looking name resolving local stays refused. Cost: `/etc/hosts` names like `myapp.test` are unsupported (refusal says "use localhost, an IP or a .local name"). Parse like a browser (`127.1`, `0x7f.1`, `2130706433`, `[::ffff:127.0.0.1]`, `localhost.`): Python `socket.inet_aton`, JS `new URL`; never match the raw string (`localhost:3000@evil.com` is `evil.com`). Any port to a local destination, minus D3; public keeps 80 and 443.

**D5. Browser: only the address the model or person opens counts, not what a page loads.** With the switch on, a top-level navigation by `browser_open`, `browser_goto`, panel `go` or address bar may go local. Inside a page whose top URL is local, local subresources, links and local-to-local redirects are allowed (a dev app on `:3000` can call `:8000`). A public page can never reach local: not by `fetch`, `img`, WebSocket, form, link, public-to-local redirect, or a request with no tab (service worker). Why: else any malicious site could probe the owner's dev servers through the model's browser.

**D6. No one-tap card in the chat.** The switches are boundaries; a card lets an injected page make the model ask until a tired person taps yes. Refusal texts name the path (Settings > Tools > This is my own Mac), with variants for Margin's own ports and rebinding names. Shell refusals get one hint line from `fence_run`.

**D7. Scheduled jobs are excluded:** job tabs (`desktop/schedule/bridge.js`) and hidden-browser job contexts act as if every switch is off. Jobs never use the fenced shell.

**D8. Live, through one mirror folder.** The store writes `~/.margin/local-access/state.json` (six booleans plus `ports`, 0600, atomic rename) at start and after a save that changes them. The desktop writes `local-access/desktop-ports.json` (`{proxy, oauth}`). The proxy (`PROXY_LOCAL_DIR`) and Electron re-read on mtime change; the fence reads prefs per command. **Containers mount the FOLDER read-only, never the file** (a rename swaps the inode). The model cannot write it. llama-server's profile reads the state at **model start only**: the one non-live place (the help says so).

**D9. `ownMacShellLongRuns` swaps one table for another; finite caps stay** (each command holds a store thread and a pipe).

| | off (today) | on |
|---|---|---|
| Foreground default / max | 120 s / 600 s | 600 s / 3,600 s |
| Background max | 4 h | 24 h |
| Running in the store / per chat | 8 / 4 | 16 / 8 |
| Output retention | 1 MB per job, 40 jobs, 16 MB, 10 min | 4 MB per job, 80 jobs, 64 MB, 60 min |

`MAX_COMMAND` 20,000 is unchanged (a parse limit). Constants become a frozen `ShellLimits` (`STORE/shell_limits.py`) read per command. Write scope unchanged.

**D10. What survives with all switches on.** With **sockets** (`docker run -v /:/host`), **start apps** or **Apple Events** on, a command can start a process **outside** the sandbox that reads and writes anything the user can. So the shell's write scope, the `~/.margin` read/write deny and the job-state deny become **advisory** (they still stop plain direct cases). With only local ports on, the file fence stays real.
Still enforced (independent of the shell sandbox): the page token on writes (`x-margin-ui`) and pairing token; the read channel refusing shell, stream and job routes; D3's ports in both browsers and the proxy; the file tools' own guard (`folderguard.py`, `jobguard.py`, llama profile); tool approvals; signed-in browser levels and first-use card (C-418); board gates; job approval signatures (Keychain key, C-259).
`docs/SECURITY.md` gets this in a section "This is my own Mac", and shell-fence bullets say which switch turns each off.

**D11. Coverage:** visible browser, hidden browser (slice 3), macOS fenced shell, llama-server's profile (at model start). **Not covered:** `sandbox_run`'s machine, which keeps the strict shared proxy; a second proxy serves the hidden browser only.

## Slices (ONE Sonnet builder, in order; Opus security review after each)

- **Slice 1: settings, mirror, shell.** New `STORE/local_access.py` (`OwnMac`, `margin_ports()`, `write_mirror()`) and `shell_limits.py`; `fence_profile.py` `_network_rules(own_mac, ports)` replaces the literal block (denies unless switch on; Margin-port denies LAST, then SingletonSocket and launch denies); `llama_profile.py` `--own-mac-state`; UI group and Home note; SECURITY.md section. **Verify first** with real `sandbox-exec`: deny-after-allow for `remote ip` and `unix-socket`, and whether `lsopen` can be narrowed; put results in the PR.
- **Slice 2: address rule, proxy, visible browser.** `egress_proxy.py` gets `classify(host) -> public | local | never` and `decide(..., local)`; new `egress_local.py` (live reader); new `desktop/browser/local-access.js` (classifier, `policyFor({url, kind, tab})`, refusal texts); `controller.js` grows at most 12 lines; update tool-definition text and `docs/BROWSER-AND-COMPUTER.md`.
- **Slice 3: hidden browser.** Second proxy container `<name>-browser-proxy` (`--add-host margin-mac:host-gateway`, mirror mounted read-only; loopback translated to gateway, D3 ports refused, LAN direct). Jobs: per-context proxy credentials (chat contexts carry a secret, job contexts none). `headless_daemon.py`: `context.route` D5 guard, `service_workers="block"` on chat contexts while on. Docs and diagram.
- **Slice 4: the end.** Full store pytest and ruff, `npm run check`/lint/build, desktop tests once; fix what they find (never by relaxing a test); numbers in the PRs.

## Scope fences

- Do not touch board files, the Files tab, `page_script.js`, `pick_layer.js`, `login_wall.js`.
- **browser-choice slice 3 runs in parallel** and owns the permission and signed-in card components, `signed-in-access.ts`, `browser-choice.ts`, `browser-choice-gate.ts`, `browser-fallback.ts`, `browser.service.ts`, `agentic/index.svelte.ts`. This plan edits none (no card, D6). A local refusal is a "refused address", so its fallback must not fire. If both touch `browser-tool-definitions.ts`, the second rebases.
- No change to `webtools.py`, `mcp_client.py`, the sandbox machine's proxy, approvals, `decideSignedIn` or the write scope. No `any`, `unknown`, `as`. New files under 300 lines.

## Known traps

- The proxy re-resolves the NAME Chromium sends: it must apply D4 itself.
- Keep `<-loopback>` so carve-outs are judged in one place.
- WebRTC UDP skips the proxy: use `webRTCIPHandlingPolicy: 'disable_non_proxied_udp'`.
- D5 tab lookup uses the tab id, never `active`.
- Host-gateway reachability differs between OrbStack, Docker Desktop and Lima: test on the real runtime.
- A half-written mirror means off (atomic rename; JSON error = off).
- Fence `localhost` covers `127.x` and `::1`: prove both.
- SBPL takes the last match: every carve-out deny goes after its allow; prove it.
- Positive control first: each refused case also runs with the switch on and must succeed.

## Tests

Shared table `store/tests/fixtures/local-addresses.json` (D4 encodings, userinfo, fullwidth `localhost`, `0.0.0.0`, `169.254.169.254`, `100.108.1.1`, `0.250.250.254`, `.local` names) read by pytest and the desktop unit test. Store tests for defaults, limits and a REAL local server through the proxy (reached, refused, flipped mid-run). Real-fence test (macOS only, each case off then on): local ports, Margin port always refused, unix socket, SingletonSocket, `open`/`osascript`, `margin://`, a 700 s run. Desktop unit plus one Electron e2e (off gives D6 text; on opens; public page's local fetch refused; live flip; Settings at 1440/1024/768/390). Slice 3: chat context reaches host server, job context and sandbox machine refused. Mutations by file backup: D4 by resolution, port denies dropped, `policyFor` ignoring `page`, job credential ignored, non-boolean as ON.

## Other blocks found while reading (for the owner to review; NOT decided here)

1. web_fetch/search: private refused, ports 80/443, 3 redirects, 10 s, 2 MB, text only.
2. MCP servers: Margin's own ports refused, names must resolve public.
3. Sandbox machine: internal network, public-only proxy, 2 GB / 2 CPUs / 512 pids.
4. Fence data-folder and job-state read denies; llama profile default-deny writes and `.git` deny.
5. llama-server file tools write only in folders known at server start (C-268).
6. Visible browser: 12 tabs per chat, 60 s per action, downloads never opened.
7. Hidden browser is signed out, shared, no downloads.
8. Scheduled jobs: 25 steps, no Mac files, no visible browser unless signed in, no questions.
9. Shell 20,000-character limit; shell routes refused on the read channel.
10. Agentic turn cap (`agenticMaxTurns`).

## For the owner to confirm

1. **Defaults ON** via one constant. The repo is public, so others' fresh installs would also start open. Keep ON for everyone, or ON only when `MARGIN_OWN_MAC=1` is set at launch?
2. **The D9 "on" numbers:** right, or does any cap go entirely?
3. **D4:** `/etc/hosts` names stay refused.
4. **D3 and D7:** `100.64/10` stays closed, Margin can never be launched or handed a folder by the shell, jobs get none of this.
