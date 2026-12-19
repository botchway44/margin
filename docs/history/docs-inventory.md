# Docs inventory (C-283, step 1)

Step 1 of C-283 (refs #202): a list of every doc under `docs/*.md` and `docs/plans/*.md`, what it is for, what it repeats, and what is stale. **No existing doc was edited.** Step 2 rewrites them, in the order at the end.

Read on `origin/main` at 3ecd00da (2026-12-11). Total 6,530 lines in 35 files. "Stale" means a claim I checked against the code; the file I checked is in brackets. Anything I did not check is not listed as stale. Line numbers cited from the docs are quoted as the doc gives them.

## What the docs are, in three kinds

1. **Guides** (what is true now): ARCHITECTURE, ARCHITECTURE-MEMORY, BROWSER-AND-COMPUTER, DESKTOP, DEVELOPMENT, HOME-AND-TASKS, INSTALL, NOTEBOOK, NOTIFICATIONS, PERFORMANCE, RELEASE, SCHEDULED-JOBS, SECURITY, WATCHER, google-connector.
2. **Plans** (what we decided to build, then grew "as built" notes): everything in `plans/`.
3. **Change log pretending to be a guide**: UI-CHANGES (782 lines). It is the release notes of two weeks of work, kept as a guide.

## Findings that hold for many docs

- **Plans never got their status updated.** Five plans say "plan only, nothing built" and the code is built (see table). A reader cannot tell what is real.
- **Plans carry "as built" and review notes inside the plan.** shell-fence S8/S13/S14, memory-v2 5.0/10.1, workspaces sections 14 to 18, UI-CHANGES "Real-model check" bullets. The decision and its reason are buried between them.
- **Line numbers and counts rot.** ARCHITECTURE-MEMORY quotes `file:line` for about 60 rows; the ones I checked are all off (below). Test counts ("39 unit tests") and check scores ("94/94") are stale the day after.
- **Same facts in 3 to 5 places.** Tool approval levels, the folder guard, connector permissions, settings autosave and the Context tab are each written in AGENTS.md, UI-CHANGES, SECURITY and a plan, and the copies disagree (see UI-CHANGES).
- **Measurement data lives in guides.** NOTEBOOK.md holds raw eval tables (about 100 lines); PERFORMANCE and gpu-offload hold bench numbers.
- **`docs/README.md` (the index) is out of date**: it does not list PAGINATION-AUDIT, SKELETON-AUDIT or 14 of the 16 plans, and says UI-CHANGES is "what we changed in the llama.cpp chat UI" [UI-CHANGES now covers store, memory, connectors, logs].
- **Whole review reports as single paragraphs**: SECURITY line 60 (5,214 characters, the first "Known limits" bullet) and shell-fence line 352 (7,545 characters, "S8 as built"; the brief's 7,239 is the same paragraph before later edits). memory-v2 line with 3,974 and pins line with 3,768 are the next two.

## Tests and names that must keep working

- `store/tests/repo/test_diagrams.py`: every image linked from `docs/*.md` or the root README exists; every `.fig` and every `docs/images/*.png` of the named families is listed in `docs/diagrams/README.md`. It reads `docs/*.md` only (not `plans/`, not subfolders).
- `desktop/test/readme-images.test.js`: root README and every `docs/*.md` point at pictures that exist. Same glob.
- So: moving a plan into `docs/history/` is safe for both tests; moving a top-level doc that links a picture is safe only if its picture links are kept in a doc under `docs/*.md` (the first test needs at least one link and 27 diagrams to remain listed). `.github/workflows/ci.yml` lists `docs/**` as a path filter only.
- Many store tests name `docs/plans/<file>.md` in a docstring or comment (shell-fence, memory-v2, workspaces, pins). No test opens a plan. If a plan moves, grep its name first and fix the comments in the same PR.

## The table

| Doc | Lines | What it is for | What it repeats | Stale claims (checked against) |
|---|---:|---|---|---|
| `README.md` | 34 | Index of the docs | The first line of every doc | Missing PAGINATION-AUDIT, SKELETON-AUDIT, 14 plans; UI-CHANGES blurb is the old fork description |
| `ARCHITECTURE.md` | 110 | Folder map, how the parts talk, nine diagrams | "Starts from the llama.cpp chat UI" (also README, UI-CHANGES, ui/README) | "`scripts/` holds `logs.py` and `memory.sh`" [`scripts/` also has `release.sh`, `release_scan.py`, `typecheck*.sh`, `ci/`]. Nine pictures: correct [9 PNGs linked] |
| `ARCHITECTURE-MEMORY.md` | 244 | Map of memory and compaction as built, six diagrams, a `file:line` table | memory-v2 (target tree, section 4 here), UI-CHANGES Compaction, NOTEBOOK, pins | Line refs off: `shouldAutoCompact` doc `:1850`, now `:1940`; `preserveWithinBudget` `:123`, now `:168`; `compactionCut` `:151`, now `:196`; `summarize.py:52-83`, `summarize()` now at `:77`; request trimming call `chat.service.ts:1011`, now `:1067` [`index.svelte.ts`, `compaction.ts`, `summarize.py`, `chat.service.ts`]. "Verified at 9415a53 / ed35188c" is two weeks old. "Trimmed to 85%": the code trims DOWN to 70% (`TRIM_TARGET`) once over 85% (`REQUEST_LIMIT`) [`context-fit.ts`, `compaction.constants.ts`]. Says it has six diagrams; links seven PNGs (adds `memory-v2-architecture`) |
| `BROWSER-AND-COMPUTER.md` | 88 | Hidden browser, visible browser, computer control, two diagrams | SECURITY (rules), UI-CHANGES "Browser sign-ins" | "Not tested: clicking, typing, screenshots of real apps" (also SECURITY) [`desktop/test/computer.mjs`, `computer-controller.test.js`, `computer-policy.test.js` exist; AGENTS says verify or fix, not "not verified". Needs a run, not a guess] |
| `DESKTOP.md` | 54 | Electron app, working in a folder, diagram | UI-CHANGES "Folders and commands" | Not checked in depth. shell-fence S14 listed `DESKTOP.md:45` as a "warning, not a fence" copy; I found no such phrase now, so it was fixed |
| `DEVELOPMENT.md` | 72 | Run from source, tests, type checks | AGENTS section 3 (the commands) | "`Everything` (the default)" [new installs start at "Inside the opened folder": `settings.constants.ts` `defaultValue: 'folder'`, `tool-approval.ts`]. `uv run pytest` with no deselect [AGENTS: deselect `test_browser_real.py` and `test_sandbox_real.py`] |
| `HOME-AND-TASKS.md` | 95 | Home page, tasks, control panel, one diagram | UI-CHANGES "Home briefing", needs-you plan | Not checked in depth; the "Real-app check" section is a test log |
| `INSTALL.md` | 151 | Install, first run, two routes | zero-setup plan, RELEASE | Not checked in depth |
| `NOTEBOOK.md` | 188 | How a chat is saved as a notebook the model can search; eval results | ARCHITECTURE-MEMORY, memory-v2 section 12 | About 100 lines are raw recall-harness tables (baseline, harness v2, arm A3) of 2026-12-09: measurements, not a guide. Whether the arms still match `store/tests/memeval/` was not checked |
| `NOTIFICATIONS.md` | 31 | What notifies you, one diagram | WATCHER, HOME-AND-TASKS | Not checked |
| `PAGINATION-AUDIT.md` | 65 | Which lists page and which are capped (C-106) | `plans/chat-paging.md`, AGENTS | A point-in-time audit; the rule it states is true [`GET .../messages?limit=&cursor=` in `server.py`] |
| `PERFORMANCE.md` | 91 | Swap and slow replies, measured | gpu-offload plan | Numbers are one Mac on one day; not re-measured |
| `RELEASE.md` | 112 | Build a release, pipeline diagram | zero-setup plan, INSTALL | Scripts it names all exist [`scripts/release.sh`, `release_scan.py`]. Not checked further |
| `SCHEDULED-JOBS.md` | 210 | Tasks on a timer, approval, access, job folder | SECURITY (approval), dynamic-tools, connectors, memory-v2 job folder, job-folder plan | Test list names real files [all exist]; "What is tested" ends in a "Not verified" about the banner (physically unverifiable, keep) |
| `SECURITY.md` | 65 | Where data is kept, what asks first, known limits, trust diagram | Everything in UI-CHANGES "Tools, approval and safety", shell-fence, workspaces 6.1, C-184 | Content is mostly current [default `folder`, `margin-google`, `POST /api/shell/run`, `read_channel.py` all checked]. Problem is form: one 5,214-char "Known limits" bullet (line 60) is a review report. Line 6 says "This page is a map" and then holds the full rules, so it repeats instead of linking |
| `SKELETON-AUDIT.md` | 67 | Why the maintainer saw no skeleton, what was built (C-71) | AGENTS section 4 (skeleton rule is written there in full) | A point-in-time audit; the rule is also in AGENTS |
| `UI-CHANGES.md` | 782 | Everything changed since the fork, 61 headings, in the order it happened | AGENTS (settings autosave, approval, skeleton, colour), SECURITY (folder rules), memory-v2, connectors, context-panel, annotate, workspaces | See next section: contradicts SECURITY and itself, test counts old, first-person notes |
| `WATCHER.md` | 73 | The login item that keeps the store running, restart diagram | `desktop/store-keeper.js` comments, AGENTS C-187 | Not checked |
| `google-connector.md` | 91 | Connect Google, read-only | connectors plan 4.3 | Not checked |
| `plans/C-184.md` | 88 | Read channel for the model's read tools | SECURITY "read channel" section | Says "Plan only: no app code in this PR". Built [`store/src/chatstore/read_channel.py`, `tests/test_read_channel.py`, PRs on main] |
| `plans/annotate.md` | 398 | Mark up pages and send to the model (C-128), wireframes | UI-CHANGES "Mark up" | Header status is accurate (slices 1 to 4 built, 5 not) [`components/app/annotate/` exists; window capture absent]. 32 headings of wireframes and risks are plan text for built slices |
| `plans/c269-chat-folder.md` | 35 | Fenced shell starts in the chat's own folder | shell-fence | Plan, accurate: `shell_routes.prepare` still takes `opened` [`shell_routes.py`]; no C-269 build commit on main |
| `plans/chat-paging.md` | 39 | Paging a long chat (C-106) | PAGINATION-AUDIT | Accurate [`server.py` route list]. A finished feature spec; fits as a short guide section |
| `plans/connectors.md` | 345 | Connectors as full-screen pages (C-127) | AGENTS section 4 (two long rules), UI-CHANGES "Connectors page", "Connector permissions", "Connectors list shows services" | "Status: plan only. Nothing here is built." [`connectors/health.py`, `permissions.py`, `routes/connectors/` exist]. It names `routes/connectors/add` and `browse` [only `+page` and `[id]` exist: those slices are not built, but the doc cannot say which] |
| `plans/context-panel.md` | 179 | Context tab (C-175) | UI-CHANGES "The Context tab", AGENTS "One right panel" | Top says "plan only" then a bold "Build status" paragraph says C1 to C4 built. Mixed |
| `plans/dynamic-tools.md` | 363 | Live tool catalog for jobs, fingerprint v2 | SCHEDULED-JOBS "access", connectors | "Status: plan only. Nothing here is built yet." [`store/src/chatstore/toolsources/` (catalog, mcp, mcp_client, jobtools), `schedule.py` fingerprint v2]. Cites `approval.py:33`, the signed text is at `:51` and reads `llama-ui-lab approve v1` (still true) [`approval.py`] |
| `plans/gpu-offload.md` | 159 | Take pressure off the GPU, six approaches (C-113) | PERFORMANCE | "Plan only. Nothing is built." [`context-fit.ts` header cites "gpu-offload.md, PR 3"; commit "perf: tool text diet and summary model GPU option (C-113 PR 7)"]. Bench scripts live in `plans/gpu-offload-bench/` |
| `plans/job-folder.md` | 38 | JOB.md, notes.md, work/ for a job (C-258) | memory-v2 3.x, SCHEDULED-JOBS "A job's folder" | Says slices 1 to 3 built; accurate |
| `plans/memory-v2.md` | 746 | Summary tree, ledger, live notes, Memory page, recall harness, 16 sections | ARCHITECTURE-MEMORY, workspaces, pins, NOTEBOOK, UI-CHANGES | "Plan only: no app code in this PR". Most slices built [`tree_nodes.py`, `ledger.py`, `memory_page.py`, `pins.py`]. "Checked against origin/main at 9415a53". Section 9.2 "the doc and the code disagree" is a review note. 12.x is harness results |
| `plans/model-matrix.md` | 71 | Test other local models (C-118) | PERFORMANCE | Plan; no run recorded. Says "Qwen4-35B-A3B" [`run.sh` uses the same name; consistent] |
| `plans/needs-you.md` | 212 | Urgent updates stay on Home (C-204) | HOME-AND-TASKS, UI-CHANGES | "Status: plan." [`needs_you.py`, `test_needs_you.py` and PRs #176, #183, #187 on main: built] |
| `plans/pins.md` | 203 | Pins by hand and automatic (C-178) | memory-v2 slices 6/7, UI-CHANGES "Pins" | Header status is accurate (P1 to P5, P7 built) [`pins.py`, `autopins.py`, `pin_observer.py`] |
| `plans/shell-fence.md` | 368 | Fence the shell with a macOS sandbox (C-166, C-207) | SECURITY, UI-CHANGES "Approve tool calls", DEVELOPMENT | "Plan only: no app code in this PR", and "Code read at 6312350". Slices S1 to S14 are built [`fence_*.py`, `shell_routes.py`, `llama_profile.py`, `link_scan.py`, `DEFAULT_TOOL_APPROVAL = 'folder'`]. Section 10.1 holds exact signatures that the code now shows. Line 352 is a 7,545-char review report |
| `plans/workspaces.md` | 499 | Workspaces and projects, duplicate audit, one tree, migration | memory-v2 3.x, SECURITY "What is stored where", UI-CHANGES "Projects" | "Plan only", "PR #102 ... open, not merged". Built (W1 to W6 sections 14 to 18, `workspaces.py`, `workspaces_migrate.py`). Two sections are numbered 18. "Real listing, 2026-12-09" of the maintainer's data folder is a one-day snapshot |
| `plans/zero-setup-first-run.md` | 164 | Zero-setup first run (C-90) and release gate (C-91) | INSTALL, RELEASE | "Plan only. Nothing here is built yet." [`scripts/release.sh`, `release_scan.py`, `desktop/firstrun/`, downloads API, "Bundle the runtime inside Margin.app (C-90 PR 1)" on main] |

(Non-markdown folders under `docs/plans/`: `qwen/`, `gpu-offload-bench/`. They are bench data and scripts, out of scope here.)

## UI-CHANGES.md in detail (the worst doc)

- **It disagrees with SECURITY and with itself.**
  - "Ask before leaving the folder" says the card offers only **Allow once** or **Reject**; the code and SECURITY have three answers, adding "Always allow for this project" [`utils/fence-words.ts` `FENCE_ALWAYS_LABEL`].
  - Same section says "Symbolic links are not followed"; the store follows them [`folderguard.py` `os.path.realpath`; SECURITY says links are followed].
  - It names a setting "Ask before tools leave the opened folder (on by default)", while the section above it says "This setting replaces the old checkbox". The only trace in code is an unused key `CONFINE_TO_FOLDER` [`settings-keys.constants.ts`; no other use].
  - "The setting is per browser (like the other settings)" contradicts its own first section (settings live in `prefs.json`).
  - "Chats without a folder are not checked" and "MCP tools are not checked" are listed as limits next to sections that say otherwise; not re-verified.
- **Test numbers old**: "`egress_proxy.py` has 39 unit tests" [now 52 collected in `tests/test_egress_proxy.py`]; "`desktop/test/settings-autosave.mjs` 94/94", "`prefs.mjs` 7/7", "17 cases" and the like are scores of one day.
- **Request trimming**: "shrunk to at most 85%" leaves out that it trims down to 70% [`context-fit.ts`].
- **First person**: "The 70% default and the 85% shares are my choice. They are not measured." A decision, so keep it, but in the voice of the doc.
- **Order is by date, not by topic**: Fixes, Storybook stories, "Store bug", "second report" headings. 61 headings.
- **Sections that duplicate a plan**: Mark up (annotate), Context tab (context-panel), Connectors (connectors), Projects/W3 (workspaces), Memory page and Learned from your chats (memory-v2), Settings save themselves (AGENTS).

## Proposed order of rewrites

Each step is its own PR with "Stale copies updated" and "Same pattern elsewhere", and keeps every `docs/images/` link and every file name in the test list above.

1. **SECURITY.md** (65 lines, the one a new reader trusts most).
   - Keep: the picture; what is stored where; what asks first; the read channel (what it does and does NOT stop); each known limit as ONE short bullet with its reason (the hard-link read, the link swap window, the earlier-versions copy not being atomic, `POST /api/prefs` taking no page token, Keychain readable by any program you run).
   - Move to `docs/history/`: the 5,214-char bullet in full, as "shell fence review, limits as found". Each limit left as a one-line bullet in SECURITY pointing at it.
   - Cut: the paragraph copies of `folderguard.py` and `versions.py` behaviour that the code and its tests show (keep one pointer per file in "Where in the code"). Do not cut: the facts about `~/.llama-ui-lab` link, the "model's file tools reach only ..." list, the unattended-run rule; they are written nowhere else.
2. **UI-CHANGES.md** (782 lines) split by topic, not by date.
   - Keep: the decision and why for each feature (autosave mechanism one-liner pointing at AGENTS; the compaction defaults and why 70/85; sandbox network design and why not a plain container; connectors rules; loop guard; logs).
   - Move to `docs/history/`: every "Real-model check" and "Real-app check" bullet list, the test counts, "Fixes", "Storybook stories", the dated "second report" sections, the sandbox "Checked with the real model" story.
   - Cut: the "Ask before leaving the folder" and private-files sections once they are replaced by one link to SECURITY (after copying across the only facts not in SECURITY: the blocked-store web address scan and the three allowed paths); the autosave section (AGENTS has the rule and file names); the "per browser" and "Symbolic links are not followed" lines (wrong).
   - Result: a short guide, `UI-CHANGES.md` renamed in step 2 only if a README link and the docs index are updated in the same PR.
3. **plans/shell-fence.md** (368).
   - Keep: sections 1 to 5 (threat, options, what was checked on the Mac, the four layers), 9 (decisions with reasons), 11 (open items: prefs token, ui-token, `/tools` key).
   - Move to `docs/history/`: section 6 (test lists), 8, 10 (slices, signatures, builder briefs), the S8/S13/S14 "as built" reports.
   - Cut: signatures in 10.1 the code already shows.
   - Fix status line to "built (S1 to S14); open: C-269".
4. **plans/memory-v2.md** (746) and **ARCHITECTURE-MEMORY.md** (244) together.
   - memory-v2 keep: maintainer requirements, tree/ledger/notes design reasons, limits and why (7.1), privacy (11). Move: slice "as built", harness results (12.x), audit items 9.x, section 16. Cut: layout text the code and `limits.py` show.
   - ARCHITECTURE-MEMORY keep: the pictures and the "four things that surprise people". Replace the `file:line` column with function names (lines rot; checked above). Fix 85/70 trimming.
5. **plans/workspaces.md** (499): keep sections 1, 4, 6, 9 (design and migration reasons); move the duplicate audit listing, section 2 snapshot, sections 14 to 18; fix duplicate "18".
6. **NOTEBOOK.md**: keep "How it works" and the picture; move all eval tables (lines about 54 to 188) to `docs/history/`.
7. **Plans marked "plan only" that are built**: dynamic-tools, connectors, C-184, gpu-offload, zero-setup-first-run, needs-you, context-panel (status line). First fix the status line in one small PR (cheap, high value); then per plan keep decisions, move slices and review notes, cut what code shows (dynamic-tools phases, connectors wireframes for built pages).
8. **annotate.md** (398): keep sections 1, 3.2/3.5 (data model, flatten), 4 (send rule), 7 (privacy), 12 (maintainer answers); move wireframes of built slices and the slice list; keep slice 5 as the only open part.
9. **DEVELOPMENT.md, ARCHITECTURE.md, docs/README.md**: small fixes (default approval level, test deselects, `scripts/` list, index entries for the audits and plans).
10. **BROWSER-AND-COMPUTER.md / SECURITY**: run `desktop/test/computer.mjs` and the policy tests, then replace "have not been run" with what the run showed, or with the exact macOS permission the maintainer must grant (AGENTS section 3).
11. Last: audits (PAGINATION-AUDIT, SKELETON-AUDIT) go to `docs/history/` once AGENTS and the tests carry the rule; PERFORMANCE and gpu-offload numbers get a date and a "measured on" line instead of a rewrite.

## The five worst docs

1. `UI-CHANGES.md`: 782 lines, contradicts SECURITY and itself, a change log used as a guide.
2. `plans/shell-fence.md`: says "plan only" for fully built work, holds a 7,545-char report and slice briefs.
3. `SECURITY.md`: the page people trust is a 5,214-char review paragraph away from readable.
4. `plans/memory-v2.md`: 746 lines, "plan only", mixes decisions, as-built, harness results.
5. `ARCHITECTURE-MEMORY.md`: line references already wrong, so the "map" misleads exactly where it promises precision (runner up: `plans/dynamic-tools.md`, "nothing built" over a built subsystem).

## Not checked

Claims in HOME-AND-TASKS, INSTALL, NOTIFICATIONS, WATCHER, google-connector, DESKTOP, RELEASE beyond file names; the numbers in PERFORMANCE and gpu-offload; the recall-harness results in NOTEBOOK and memory-v2 (would need a model run). Step 2 checks each doc as it is rewritten.
