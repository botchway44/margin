# Plan: "This is my own Mac": switches for the model's browser and shell blocks (C-422)

Owner, 2026-12-16, after the model answered "It did not open: only public web addresses open here" and "My shell here is blocked from touching local ports. Let me try another way to test if it actually answers.":

> **"you are blocking ... local urls too. at this point this is my personal local harness so why all these blocks? it also cant touch local ports"**

Then, widening the plan:

> **"please it should be able to do all these, we dont need all these, enable them, i will review all the others and give feedback and lets build all these in the same agent and close the blocks out please. we can run the full suite after they are all fixed or enabled"**

"All these" means these blocks:
- no connection to local addresses or ports (both browsers and the shell);
- no unix sockets (docker, tmux, ssh-agent);
- no launching apps or Apple Events;
- the shell's time and count limits.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

**Risk: HIGH (network and sandbox boundary).** One Sonnet builder builds all four slices in order, in the same branch series. **Each slice gets an Opus security review before the next one starts.** The full store and desktop suites run once, at the end.

## What is there today (verified)

**Fenced shell** (`exec_shell_command` goes to `POST /api/shell/run`, `STORE/shell_routes.py:129`, then `STORE/fence_run.py:147`):
- **The profile is built per command:** `STORE/fence_profile.py:99` `profile_for`. The last block, `:123-129`, holds:
  - `(deny network-outbound (remote unix-socket))`, with mDNSResponder allowed back;
  - `(deny network-outbound (remote ip "localhost:*"))`;
  - `(deny appleevent-send)`, `(deny lsopen)`;
  - `(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))`.
- LAN and internet are already open. Only loopback is refused (`docs/SECURITY.md:162`).
- **Limits:**
  - `shell_routes.py:29-31`: `DEFAULT_TIMEOUT 120`, `MAX_TIMEOUT 600`, and `MAX_COMMAND 20_000` characters at `:28`;
  - `fence_run.py:22`: `BACKGROUND_SECONDS = 4 h`;
  - `STORE/fence_jobs.py:16-21`: `MAX_RUNNING 8`, `PER_CONVERSATION 4`, `RING_BYTES 1 MB`, `KEEP_FINISHED 600 s`, `MAX_FINISHED 40`, `MAX_FINISHED_BYTES 16 MB`.
- `STORE/llama_profile.py:136-140` repeats the four network and launch rules for llama-server itself. `run.sh` writes that profile once, when the server starts.

**Visible browser (desktop):**
- `desktop/browser/public-address.js`: `:39` `isPrivateAddress`, `:73` `hostAllowed`, which also refuses `localhost`, `*.local`, `*.localhost` and `*.internal` by name (`:82`), `:96` `urlAllowed` (http(s) only).
- `controller.js:56` `canReach`. It is used by `onBeforeRequest` on every request, subresources included (`:211-215`), and also by:
  - model `open` (`:607`) and `goto` (`:927`);
  - the side panel's typed address `go` (`:1309`, the exact text "only public web addresses open here": the owner's own typed address);
  - the address bar (`:1412`), popups and links (`:517`, `:537`), and tab revival (`chat-views.js:123`).
- **Its own proxy copy:** `controller.js:173-196` spawns `STORE/egress_proxy.py` (`PROXY_MODE=open`, `127.0.0.1:<random>`, `proxyBypassRules '<-loopback>'`, so loopback goes through the proxy too).

**Egress proxy** (`STORE/egress_proxy.py`), standalone with no package imports:
- `PORTS = {80, 443}` (`:34`).
- `is_public` (`:45`) unwraps embedded IPv4 (`:59`).
- `EXTRA_DENIED` (`:38`): OrbStack's Mac range `0.250.250.0/24`, `198.18/15`, `192.0.0/24`, CGNAT `100.64/10`.
- `decide` (`:82`) checks, then connects to the checked address (the DNS-rebinding defence).
- Mode is read from the environment once, at start (`:196-200`).

**Hidden browser:** a container on the sandbox's `--internal` network (`STORE/sandbox.py:123`), sharing **one** proxy container with the sandbox machine (`sandbox.py:125-132,146`, `STORE/browser.py:38`, `browser/headless_daemon.py:25,99`). `sandbox.py:9` and `docs/UI-CHANGES.md:302` record why it is internal: a normal network reached the chat store at `0.250.250.254:8124`. Scheduled jobs use the same daemon, in private contexts (`STORE/connectors/web.py:55,83`).

**Settings:** `~/.margin/prefs.json` (`STORE/prefs.py:1`). UI fields are keys inside `Margin.config` (`UI/constants/storage.constants.ts:22`), and `POST /api/prefs` has NO page-token check today (verified in review; `server.py:1104` is `_search_config_post`, which does have one). Prefs writes need the token: a follow-up.

**The precedent for carve-outs:** `STORE/server.py:1787` `own_ports = {8123, 8124, args.port, agent port}`, "an outside tool server can never be pointed at Margin itself".

**Margin's own sockets and launch paths:**
- The store and the UI listen on TCP only. There is no app unix socket in `store/` or `desktop/`.
- Electron's single-instance lock (`desktop/main.js:800`) is a `SingletonSocket` in the app's user-data folder.
- **`second-instance` (`:805`) and `open-url` (`:792`) act on argv:**
  - a `margin://` link opens a page;
  - `folderFromArgv` **opens a folder as the project**, and an opened folder is writable by the shell.

## Decisions

**D1. One Settings group, "This is my own Mac", in Settings > Tools.**
- Each block is its own switch, one plain line each (wording below).
- Code stays. Behaviour is data from the settings file, live without restart (D8). The shell reads it per command.

| Key (in `Margin.config`) | Label | One line |
|---|---|---|
| `ownMacBrowserLocal` | Let the browsers open local addresses | localhost, your local network and .local names. A web page still cannot reach them on its own. |
| `ownMacShellLocal` | Let the shell reach local ports | Commands can talk to servers on this Mac. |
| `ownMacShellSockets` | Let the shell use local sockets | Docker, tmux, ssh-agent. Docker can mount any folder, so the shell's file limits no longer hold. |
| `ownMacShellLaunch` | Let the shell start apps | `open`, launching apps. A started app runs outside the sandbox. |
| `ownMacShellAppleEvents` | Let the shell control other apps | osascript and Apple Events. They can run commands outside the sandbox. |
| `ownMacShellLongRuns` | Let commands run longer and in parallel | Higher time and count limits (D9). |

- Above the group, one line: **"With these on, the shell's sandbox limits files only on a best-effort basis. Your approvals, file guard and Margin's own ports stay protected."**

**D2. Default ON for this build, and each switch can be turned off.**
- **Owner decision:** the owner is the only user of this build. `OWN_MAC_DEFAULT = true` is ONE constant, in the UI (`settings.constants.ts` `defaultValue`) and in the store (`STORE/local_access.py`), so a public release can flip one line.
- **Existing install:** the keys are missing in `Margin.config`, so the default applies and they are ON at the first start after the upgrade. No migration writes anything.
- **Fresh install:** the same default, so ON.
- **Turning a switch off** writes `false` and wins from the next call. A present value that is not a boolean counts as **off** (fail closed). Only a missing key takes the default.
- A first start after the upgrade shows one note on Home: "This is my own Mac is on: the shell and browsers can reach local things. Settings > Tools."
- **The public repo:** see "For the owner to confirm", item 1.

**D3. Kept closed whatever the switches say.**

These are the attacks: each one lets a page or a command get around approvals.
- **Margin's own TCP ports, on ANY local address** (loopback, the Mac's LAN IP, `::1`, embedded IPv6 forms): `own_ports`, Phoenix `6026`, and the desktop's live ports (its egress-proxy listener, and the Google OAuth loopback port while a sign-in waits, `desktop/google/oauth.js:166`).
  - `:8123` in the model's browser is the Margin UI with its page token: the model could open Settings, turn on approve-all, or turn these switches on.
  - `:8124` reads every chat and accepts writes.
  - The proxy listener is a pivot: a shell with local ports off could ask it for `localhost:3000`.
- **Margin's own launch paths**, even with "start apps" on:
  - the fence denies `lsopen` of the Margin app and `margin://` URLs: `(deny lsopen (...))` for the app's bundle path and the scheme, if SBPL can express it. The builder **verifies** this first;
  - if SBPL cannot express it, `second-instance` refuses `folderFromArgv` from a process that is not launched by the person (the folder needs a confirm in the window).
  - **The attack:** `open -a Margin ~/` makes home the opened, writable project folder.
- **Margin's `SingletonSocket`** stays denied even with sockets on: `(deny network-outbound (remote unix-socket (path-regex ".*/Margin/SingletonSocket$")))`, placed after the allow.
- **Cloud metadata and other never-local ranges:**
  - link-local `169.254/16` and `fe80::/10` (`169.254.169.254`, `fd00:ec2::254`);
  - CGNAT `100.64/10`. This is also Tailscale and NetBird, and the owner's production mesh is `100.108.x.x`;
  - `0.0.0.0` and `::` (macOS routes them to localhost);
  - `0.250.250.0/24`, `198.18/15`, `192.0.0/24`, and multicast.
- **Browser schemes:** only `http:`/`https:` and `about:blank`. `file:`, `chrome:`, `devtools:`, `view-source:`, `javascript:`, and top-level `data:`/`blob:` from the model stay refused.
- **Writes to the data folder by the shell's own process** stay denied in the profile. They are no longer a guarantee once sockets, launch or Apple Events are on (D10).
- **Scheduled jobs** never get any of these (D7).

**D4. "Local" is decided by how the address is WRITTEN, never by what a name resolves to (the DNS-rebinding rule).**
- A destination is local only if its host is:
  - a loopback literal or `localhost` (`*.localhost` maps to loopback, never to DNS);
  - an RFC1918 or ULA `fc00::/7` literal;
  - a `*.local` name whose every address is loopback, RFC1918 or ULA.
- A public-looking name that resolves to a local address stays refused, so `evil.com` rebinding to `127.0.0.1` gets nothing. The cost is that `/etc/hosts` names like `myapp.test` are not supported, and the refusal says "use localhost, an IP or a .local name".
- **Encodings:**
  - parse like a browser: `127.1`, `0x7f.1`, `0177.0.0.1`, `2130706433`, `[::1]`, `[::ffff:127.0.0.1]`, `::ffff:7f00:1`, `localhost.`;
  - Python uses `socket.inet_aton` for numeric hosts, JS uses `new URL`;
  - never match the raw string, so in `localhost:3000@evil.com` the host is `evil.com`.
- **Ports:** any port to a local destination, minus D3. Public destinations keep 80 and 443.

**D5. Browser: only the address the model or the person opens counts, not what a page loads.**
- With the switch on, a top-level navigation to a local address started by `browser_open`, `browser_goto`, the panel's `go` or the address bar is allowed.
- Inside a page whose top URL is syntactically local, local subresources, links and local-to-local redirects are allowed, so a dev app on `:3000` can call `:8000`.
- A public page can never reach local:
  - not through `fetch`, `img`, a WebSocket, a form or a link;
  - not through a public-to-local **redirect**;
  - not through a request with no tab (a service worker).
- **Why:** otherwise any malicious site could probe and CSRF the owner's dev servers through the model's browser, unseen. Addresses the person types follow the same switch (it is ON by default, so the owner's own case opens).

**D6. No one-tap card in the chat.**
- The switches are boundaries. A chat card is where an injected page can make the model ask until a tired person taps yes.
- Refusal texts name the path:
  - `blocked: <url> is a local address, and local addresses are off. The person can turn them on in Settings > Tools > This is my own Mac.`
  - Carve-out: `... is one of Margin's own ports: it never opens, whatever the settings say.`
  - Rebinding: `... is a name that points at a local address: use localhost, an IP address or a .local name.`
- The shell refusals (an `Operation not permitted` on a denied socket, launch or connect) get one line from `fence_run`'s existing refusal hint: `(Settings > Tools > This is my own Mac controls this.)`.

**D7. Scheduled jobs are excluded.** Job tabs in the visible browser (`desktop/schedule/bridge.js:77-86`) and job contexts in the hidden browser act as if every switch is off. Jobs never use the fenced shell.

**D8. Live, through one mirror folder.**
- The store writes `~/.margin/local-access/state.json` (the six booleans plus `ports`, 0600, atomic rename) at start and after a `Margin.config` save that changes them.
- The desktop writes `local-access/desktop-ports.json` (`{proxy, oauth}`).
- The proxy (`PROXY_LOCAL_DIR`) and Electron re-read when the mtime changes. The fence reads prefs per command.
- **Containers mount the FOLDER read-only, never the file:** an atomic rename swaps the inode under a single-file mount.
- The model cannot write it: it is in the data folder.
- **llama-server's profile** (`llama_profile.py`) reads the same state at **model start only**: `run.sh` passes it. That is the one place that is not live, and the switch's help says "the model server picks this up when it restarts".

**D9. Limits: `ownMacShellLongRuns` swaps one table for another. Finite caps stay** (runaway protection: each running command holds a store thread and a pipe).

| | off (today) | on |
|---|---|---|
| Foreground default / max | 120 s / 600 s | 600 s / 3,600 s |
| Background max | 4 h | 24 h |
| Running in the store / per chat | 8 / 4 | 16 / 8 |
| Output retention | 1 MB per job, 40 jobs, 16 MB, 10 min | 4 MB per job, 80 jobs, 64 MB, 60 min |

- `MAX_COMMAND` 20,000 characters is unchanged (it is a parse limit, not a block).
- The constants become a frozen `ShellLimits` read per command and per job start (`STORE/shell_limits.py`).
- The write scope (work/, the opened folder, always-folders) is unchanged, as the owner said.

**D10. Being honest: what survives with all switches on.**
- With **sockets** (`docker run -v /:/host`), **start apps** (`open -a Terminal`, any app) or **Apple Events** (`osascript -e 'do shell script ...'`, Terminal `do script`) on, a command can start a process **outside** the sandbox that can read and write anything the user can.
- The shell's write scope, the `~/.margin` read and write deny and the job-state deny therefore become **best-effort (advisory)**, not guarantees. They still stop the plain, direct cases.
- With only local ports on, the file fence stays a real fence.

**Still enforced, because they do not depend on the shell's sandbox:**
- the store's page token on writes (`x-margin-ui`), and the pairing token on paired-device routes;
- the read channel refusing the shell, stream and job routes;
- D3's Margin ports, in both browsers and the proxy;
- the model's FILE tools' own guard (`folderguard.py`, `jobguard.py`, the llama profile's file rules), which is separate from the shell;
- tool approvals ("Approve tool calls" level unchanged: the shell card still asks as today);
- the signed-in browser levels and the first-use card (C-418);
- the board gates;
- job approval signatures. The key is in the Keychain, encrypted; an outside process can still ask the Keychain, which is open already (C-259).

**Becomes advisory:** the shell's write scope, the shell's `~/.margin` and `job.json` read denies, and "anything started outside the app is not fenced" (already stated) now includes anything the shell starts.

`docs/SECURITY.md` gets this list in its own section, "This is my own Mac", and the shell-fence bullets say which switch turns each off.

**D11. Coverage:**
- the visible browser;
- the hidden browser (slice 3);
- the macOS fenced shell;
- llama-server's profile (network and launch rules, at model start).

**Not covered:** `sandbox_run`'s machine, which keeps the strict shared proxy. A second proxy serves the hidden browser only.

## Slices (ONE Sonnet builder, in order; an Opus security review after each slice; full suites once at the end)

**Slice 1: the settings, the mirror and the shell.**
- New `STORE/local_access.py` (about 180 lines): `OwnMac` (6 booleans, the D2 default rule), `margin_ports()`, `write_mirror()`.
- New `STORE/shell_limits.py` (about 60 lines, D9).
- `STORE/server.py` (about 6 lines) and `STORE/prefs_routes.py` (mirror rewrite, about 10 lines).
- `STORE/fence_scope.py` gains `own_mac: OwnMac` and `margin_ports`.
- `STORE/fence_profile.py`: a new helper `_network_rules(own_mac, ports)` replaces the literal block at `:123-129`. Each deny is emitted unless its switch is on. When local ports are on: `(allow network-outbound (remote ip "localhost:*"))`, then a `(deny ... (remote ip "*:<p>"))` per Margin port, LAST. Then D3's SingletonSocket and Margin launch denies.
  - **Verify first** with a real `sandbox-exec`: deny-after-allow for `remote ip` and `remote unix-socket`, and whether `lsopen` can be narrowed. Write the results into the PR.
- `shell_routes.py` and `fence_jobs.py` read `ShellLimits` per command.
- `llama_profile.py` gets `--own-mac-state <file>`, and `run.sh` passes it.
- UI: the group, six checkboxes and the warning line in `UI/constants/settings.constants.ts` and `settings-keys.constants.ts`; the Home note.
- Docs: the `docs/SECURITY.md` "This is my own Mac" section (D10) and the shell-fence bullets.

**Slice 2: the address rule, the proxy and the visible browser.**
- `STORE/egress_proxy.py` gets `classify(host) -> public | local | never` and a `decide(..., local)` policy. A new standalone sibling, `STORE/egress_local.py` (the live `PROXY_LOCAL_DIR` reader), keeps the proxy under 300 lines.
- New `desktop/browser/local-access.js` (about 180 lines): the classifier, `policyFor({url, kind: model|person|page|job, tab})` with the per-tab "local navigation" flag (D5), and the refusal texts.
- `controller.js` (1,480 lines): **at most 12 lines** at `:212, :517, :537, :607, :927, :1309, :1412`, the proxy env, and writing `desktop-ports.json`. `chat-views.js:123`: 1 line.
- `UI/utils/browser-tool-definitions.ts:23,97`: "Only public websites open (not localhost ...)" becomes "localhost and the local network open when the person allows it in Settings > Tools > This is my own Mac; Margin's own ports never do."
- Docs: `docs/BROWSER-AND-COMPUTER.md:21,101`.

**Slice 3: the hidden browser.**
- In `STORE/sandbox.py` / `browser.py`, a second proxy container, `<name>-browser-proxy`, serves the browser only. It runs with `--add-host margin-mac:host-gateway`, `PROXY_GATEWAY=margin-mac` and the mirror folder mounted read-only. Loopback is translated to the gateway, D3 ports are refused there too, and LAN goes straight.
- Jobs: per-context proxy credentials. Chat contexts carry a secret passed to both containers at start, and job contexts carry none, so no local for them.
- `browser/headless_daemon.py`: a `context.route` D5 guard, and `service_workers="block"` on chat contexts while on.
- Docs: `docs/BROWSER-AND-COMPUTER.md:13`, the picture (redrawn in OpenPencil from `docs/diagrams/`), the `settings.constants.ts:598` help, and `docs/UI-CHANGES.md`.

**Slice 4: the end.**
- Run the full store pytest and ruff, `npm run check`/lint/build, and the desktop tests once.
- Fix what they find (never by relaxing a test).
- Every number goes into the PRs.

## Scope fences

- Do not touch board files, the Files tab (`UI/components/app/files/`, `STORE/browser_file*.py`, `files_page.py`), `browser/page_script.js`, `pick_layer.js` or `login_wall.js`.
- **browser-choice slice 3 runs in parallel.** It owns `ChatMessageAgentTrace.svelte`, `ChatMessageActionCardPermissionRequest.svelte`, `SignedInUseCard.svelte`, `UI/utils/signed-in-access.ts`, `UI/utils/browser-choice.ts`, `UI/services/browser-choice-gate.ts`, `browser-fallback.ts`, `browser.service.ts` and `UI/stores/agentic/index.svelte.ts`. **This plan edits none of them** (no card, D6). A local refusal is a "refused address", so its fallback must not fire on one. If both touch `browser-tool-definitions.ts`, the second rebases.
- No change to `webtools.py`, `mcp_client.py`, the sandbox machine's proxy, approvals, `decideSignedIn` or the write scope.
- No `any`, `unknown` or `as`. New files stay under 300 lines. `controller.js` grows by the stated lines only.

## Known traps

- **The proxy re-resolves the NAME Chromium sends.** It must apply D4 itself, not trust Electron.
- **Keep `<-loopback>`**, so the carve-outs are judged in one place.
- **WebRTC** UDP skips the proxy. Make sure the session uses `webRTCIPHandlingPolicy: 'disable_non_proxied_udp'` (add 1 line if it is missing, and note the earlier gap).
- **The D5 tab lookup uses the tab id**, never `active`: a background chat's tab is not the person's front tab.
- **Host-gateway reachability** differs between OrbStack, Docker Desktop and Lima, for `127.0.0.1`-bound services. Test it on the real runtime and state the result.
- **A half-written mirror** means off: use an atomic rename and treat a JSON error as off.
- **The fence's `localhost`** covers `127.x` and `::1`. Re-prove the allow and each port deny for both.
- **SBPL** takes the last match. Every carve-out deny goes after its allow. Prove it with a test, never assume it.
- **Positive control first:** each refused case also runs with the switch on and must succeed.

## Tests

- **Shared table** `store/tests/fixtures/local-addresses.json`, read by pytest and the desktop unit test: the D4 encodings, userinfo, fullwidth `ｌｏｃａｌｈｏｓｔ`, `0.0.0.0`, `169.254.169.254`, `[fd00:ec2::254]`, `100.108.1.1`, `0.250.250.254`, `fe80::1%en0`, `printer.local`, and a `.local` name that resolves public.
- **Store:**
  - `test_local_access.py`: defaults; missing means ON; a non-boolean means off; the mirror is written on save.
  - `test_shell_limits.py`.
  - `test_egress_local.py`: a REAL local server on a free port, reached and refused by policy; a Margin port refused; `0.0.0.0` refused; a rebinding fake resolver refused; a flip mid-run takes effect.
- **Real fence** (`test_fence_own_mac.py`, macOS only), each case off and then on:
  - `curl` to a local server on `127.0.0.1`, `127.1` and `[::1]`;
  - the Margin port, and its LAN-IP form: always refused;
  - a unix socket server in scratch (refused, then reached);
  - the SingletonSocket path: always refused;
  - `open -a TextEdit` (lsopen), `osascript -e 'tell app "System Events" to get name'`;
  - `open margin://` / `open -a Margin <folder>`: always refused (or the second-instance confirm proven);
  - a 700 s foreground run is refused off and allowed on (use a short fake clock).
- **Desktop:** `desktop/test/local-access.test.mjs`. E2E `desktop/test/local-access.mjs` (real Electron app, throwaway store, local fixtures):
  - off gives the D6 text;
  - on, it opens, and local subresources load from the local page;
  - a public page's local `fetch` and public-to-local redirect are refused;
  - the Margin port is refused;
  - a live flip works;
  - the Settings group at 1440/1024/768/390: no overflow, 44 px targets.
- **Slice 3:** a chat context reaches a host server, while a job context and the sandbox machine are refused.
- **Mutations** (file backup, never git):
  - D4 judged by resolution;
  - the port denies dropped;
  - `policyFor` ignoring `page`;
  - the job credential ignored;
  - a non-boolean treated as ON.

## Other blocks found while reading (for the owner to review; NOT decided here)

1. web_fetch/search: private addresses refused, ports 80 and 443 only, 3 redirects, 10 s, 2 MB, text types only (`STORE/webtools.py:6-17`).
2. MCP servers: Margin's own ports refused, and a name must resolve public (`toolsources/mcp_client.py:78-110`).
3. The sandbox machine: internal network, allowlist or open mode, public-only proxy, 2 GB / 2 CPUs / 512 pids (`sandbox.py:123-145`).
4. The fence's data-folder read deny and job-state deny (`fence_profile.py:115,120`); the llama profile's default-deny writes and `.git` deny (`llama_profile.py:124-133`).
5. llama-server's file tools write only in folders known at server start (`docs/history/shell-fence-history.md`, C-268).
6. The visible browser: 12 tabs per chat (`controller.js:40`), 60 s per action (`:44`), downloads never opened.
7. The hidden browser is signed out and shared, and has no downloads.
8. Scheduled jobs: 25 steps (`agent_run.py:37`), no Mac files, no visible browser unless signed-in, no questions.
9. The shell's 20,000-character command limit (`shell_routes.py:28`); the shell routes are refused on the read channel.
10. Agentic turn cap (`agenticMaxTurns` setting).

## For the owner to confirm

1. **Defaults ON** via one constant. The repo is public, so other people's fresh installs would also start open. Keep ON for everyone, or ON only when `MARGIN_OWN_MAC=1` is set at launch (`run.sh`/the app), which your install sets?
2. **The D9 numbers** ("on" column): are they right, or does any cap go entirely?
3. **D4:** `/etc/hosts` names stay refused (rebinding safety).
4. **D3 and D7:** the NetBird/Tailscale range `100.64/10` stays closed, Margin can never be launched or handed a folder by the shell, and jobs get none of this.
