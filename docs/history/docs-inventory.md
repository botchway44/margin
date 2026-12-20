# Docs inventory (C-283, step 1)

Step 1 of C-283 (refs #202): a list of every doc under `docs/*.md` and `docs/plans/*.md`, what it is for and what is stale. **No existing doc was edited.** Step 2 rewrites them in the order at the end.

Read on `origin/main` at 3ecd00da (2026-12-11). 6,530 lines in 35 files. "Stale" means a claim checked against the code. Anything not checked is not listed as stale.

## What the docs are, in three kinds

1. **Guides** (true now): ARCHITECTURE, ARCHITECTURE-MEMORY, BROWSER-AND-COMPUTER, DESKTOP, DEVELOPMENT, HOME-AND-TASKS, INSTALL, NOTEBOOK, NOTIFICATIONS, PERFORMANCE, RELEASE, SCHEDULED-JOBS, SECURITY, WATCHER, google-connector.
2. **Plans** (decided to build, then grew "as built" notes): everything in `plans/`.
3. **Change log pretending to be a guide**: UI-CHANGES (782 lines), two weeks of release notes.

## Findings that hold for many docs

- **Plans never got their status updated.** Several say "plan only, nothing built" over built code.
- **Plans carry "as built" and review notes inside**, burying the decision and its reason.
- **Line numbers and counts rot.** ARCHITECTURE-MEMORY quotes `file:line` for about 60 rows, all checked ones off. Test counts and check scores are stale the day after.
- **Same facts in 3 to 5 places** (approval levels, folder guard, connector permissions, settings autosave, Context tab) in AGENTS.md, UI-CHANGES, SECURITY and a plan, and the copies disagree.
- **Measurement data lives in guides** (NOTEBOOK eval tables, PERFORMANCE and gpu-offload bench numbers).
- **`docs/README.md` is out of date**: it lacks the two audits and 14 of 16 plans, and describes UI-CHANGES as the old fork description.
- **Review reports as single paragraphs**: SECURITY line 60 (5,214 chars), shell-fence line 352 (7,545 chars), memory-v2 (3,974), pins (3,768).

## Tests and names that must keep working

- `store/tests/repo/test_diagrams.py`: every image linked from `docs/*.md` or the root README exists; every `.fig` and `docs/images/*.png` of the named families is listed in `docs/diagrams/README.md`. It reads `docs/*.md` only (not `plans/`, not subfolders). `desktop/test/readme-images.test.js` does the same for pictures. So moving a plan into `docs/history/` is safe, but a top-level doc's picture links must stay in some `docs/*.md` (at least one link, 27 diagrams listed).
- Many store tests name `docs/plans/<file>.md` in a docstring or comment (shell-fence, memory-v2, workspaces, pins). No test opens a plan. If a plan moves, grep its name and fix the comments in the same PR.

## The table

Checked stale claims per doc (the rest of each row, purpose and overlaps, is cut):

- `README.md`: misses PAGINATION-AUDIT, SKELETON-AUDIT, 14 plans; UI-CHANGES blurb is the old fork description.
- `ARCHITECTURE.md`: says `scripts/` holds `logs.py` and `memory.sh`, but it also has `release.sh`, `release_scan.py`, `typecheck*.sh`, `ci/`. Nine pictures correct.
- `ARCHITECTURE-MEMORY.md`: line refs off (`shouldAutoCompact` `:1850` now `:1940`; `preserveWithinBudget` `:123` now `:168`; `compactionCut` `:151` now `:196`; `summarize.py:52-83` now `:77`; trimming call `chat.service.ts:1011` now `:1067`). "Verified at 9415a53 / ed35188c" is two weeks old. "Trimmed to 85%": the code trims DOWN to 70% (`TRIM_TARGET`) once over 85% (`REQUEST_LIMIT`). Says six diagrams, links seven.
- `BROWSER-AND-COMPUTER.md`: "Not tested: clicking, typing, screenshots" (also SECURITY), though `desktop/test/computer.mjs` and policy tests exist. Needs a run, not a guess.
- `DESKTOP.md`: not checked in depth; the shell-fence "warning, not a fence" copy at `:45` is gone.
- `DEVELOPMENT.md`: says "`Everything` (the default)"; new installs start at "Inside the opened folder" (`defaultValue: 'folder'`). `uv run pytest` lacks the AGENTS deselects (`test_browser_real.py`, `test_sandbox_real.py`).
- `HOME-AND-TASKS.md`, `INSTALL.md`, `NOTIFICATIONS.md`, `WATCHER.md`, `google-connector.md`, `RELEASE.md` (scripts exist): not checked in depth; HOME-AND-TASKS "Real-app check" is a test log.
- `NOTEBOOK.md`: about 100 lines are raw recall-harness tables of 2026-12-09, measurements not a guide; whether the arms still match `store/tests/memeval/` is unchecked.
- `PERFORMANCE.md`: numbers are one Mac on one day.
- `SCHEDULED-JOBS.md`: test list names real files; ends in a physically unverifiable "Not verified" (keep).
- `SECURITY.md`: content mostly current; problem is form (the 5,214-char "Known limits" bullet; line 6 says "This page is a map" then holds full rules).
- `PAGINATION-AUDIT.md`, `SKELETON-AUDIT.md`: point-in-time audits; the rules are true and also in AGENTS.
- `UI-CHANGES.md`: see next section.
- `plans/C-184.md`: "Plan only" but built (`read_channel.py`).
- `plans/annotate.md` (398): header status accurate (slices 1 to 4 built, 5 not); 32 headings are plan text for built slices.
- `plans/c269-chat-folder.md`, `chat-paging.md`, `job-folder.md`, `pins.md`, `model-matrix.md`: accurate.
- `plans/connectors.md` (345): "plan only" but health, permissions and routes exist; names `add` and `browse` routes that are not built.
- `plans/context-panel.md`: top says "plan only", then a "Build status" paragraph says C1 to C4 built.
- `plans/dynamic-tools.md` (363): "plan only" but `toolsources/` and fingerprint v2 exist; cites `approval.py:33`, the signed text is at `:51` ("llama-ui-lab approve v1", still true).
- `plans/gpu-offload.md`: "Nothing is built" but `context-fit.ts` cites "PR 3" and PR 7 shipped. Bench scripts in `plans/gpu-offload-bench/`.
- `plans/memory-v2.md` (746): "plan only", most slices built; 9.2 is a review note; 12.x harness results.
- `plans/needs-you.md`: "Status: plan" but built (PRs #176, #183, #187).
- `plans/shell-fence.md` (368): "plan only", S1 to S14 built; 10.1 holds signatures the code shows; line 352 is a report.
- `plans/workspaces.md` (499): "plan only", built (W1 to W6); two sections numbered 18; the "Real listing, 2026-12-09" is a one-day snapshot.
- `plans/zero-setup-first-run.md`: "Nothing is built" but `release.sh`, `firstrun/` and "C-90 PR 1" exist.

(`plans/qwen/` and `plans/gpu-offload-bench/` are bench data, out of scope.)

## UI-CHANGES.md in detail (the worst doc)

- **It disagrees with SECURITY and itself.** "Ask before leaving the folder" says only Allow once or Reject; code and SECURITY have a third, "Always allow for this project" (`FENCE_ALWAYS_LABEL`). It says symbolic links are not followed; the store follows them (`folderguard.py` `realpath`). It names a setting "Ask before tools leave the opened folder (on by default)" after saying the setting replaces the old checkbox (only trace: unused `CONFINE_TO_FOLDER`). "The setting is per browser" contradicts its first section (settings live in `prefs.json`). "Chats without a folder" and "MCP tools" are not checked is listed next to sections saying otherwise; not re-verified.
- **Test numbers old**: "`egress_proxy.py` has 39 unit tests" (now 52); "94/94", "7/7", "17 cases" are one day's scores.
- **Request trimming**: "at most 85%" leaves out that it trims down to 70%.
- **First person**: "The 70% default and the 85% shares are my choice. They are not measured." A decision: keep, in the doc's voice.
- **Order is by date**, 61 headings including Fixes, Storybook stories, "second report".
- **Sections that duplicate a plan**: Mark up, Context tab, Connectors, Projects/W3, Memory page, Learned from your chats, Settings save themselves (AGENTS).

## Proposed order of rewrites

Each step is its own PR with "Stale copies updated" and "Same pattern elsewhere", keeping every `docs/images/` link and the test-listed file names.

1. **SECURITY.md.** Keep the picture, what is stored where, what asks first, the read channel (what it does and does NOT stop), each known limit as ONE short bullet with its reason (hard-link read, link swap window, non-atomic earlier-versions copy, `POST /api/prefs` taking no page token, Keychain readable by any program you run). Move the 5,214-char bullet to `docs/history/` as "shell fence review, limits as found". Cut copies of `folderguard.py` and `versions.py` behaviour (one pointer per file). Do not cut: the `~/.llama-ui-lab` link facts, the model's file-tool reach list, the unattended-run rule (written nowhere else).
2. **UI-CHANGES.md** split by topic. Keep decision and reason per feature. Move "Real-model/app check" lists, test counts, Fixes, Storybook, dated "second report" sections, the sandbox story. Cut the folder-guard and private-files sections once replaced by a link to SECURITY (first copying the blocked-store web address scan and the three allowed paths), the autosave section, and the wrong "per browser" and "links not followed" lines.
3. **plans/shell-fence.md.** Keep sections 1 to 5, 9, 11 (open: prefs token, ui-token, `/tools` key). Move 6, 8, 10 and the S8/S13/S14 reports. Status line: "built (S1 to S14); open: C-269".
4. **plans/memory-v2.md** and **ARCHITECTURE-MEMORY.md** together. Keep requirements, tree/ledger/notes reasons, limits (7.1), privacy (11); move as-built, harness results (12.x), audit items 9.x, section 16. In ARCHITECTURE-MEMORY keep the pictures and "four things that surprise people", replace `file:line` with function names, fix 85/70.
5. **plans/workspaces.md.** Keep 1, 4, 6, 9; move the duplicate audit, section 2 snapshot, 14 to 18; fix the duplicate "18".
6. **NOTEBOOK.md.** Keep "How it works" and the picture; move eval tables (lines about 54 to 188).
7. **Built plans marked "plan only"** (dynamic-tools, connectors, C-184, gpu-offload, zero-setup, needs-you, context-panel): fix status lines first in one small PR; then keep decisions, move slices and reviews.
8. **annotate.md.** Keep 1, 3.2/3.5, 4, 7, 12; move wireframes and slice list; keep slice 5 as the only open part.
9. **DEVELOPMENT.md, ARCHITECTURE.md, docs/README.md:** small fixes (default approval, test deselects, `scripts/` list, index entries).
10. **BROWSER-AND-COMPUTER.md / SECURITY:** run `desktop/test/computer.mjs` and the policy tests, then replace "have not been run" with the result or the exact macOS permission the maintainer must grant.
11. Last: audits go to `docs/history/` once AGENTS and tests carry the rule; PERFORMANCE and gpu-offload numbers get a date and "measured on" line.

## The five worst docs

`UI-CHANGES.md` (contradicts SECURITY and itself), `plans/shell-fence.md` ("plan only" over built work plus a 7,545-char report), `SECURITY.md` (a review paragraph away from readable), `plans/memory-v2.md` (decisions, as-built and harness results mixed), `ARCHITECTURE-MEMORY.md` (wrong line references). Runner up: `plans/dynamic-tools.md`.

## Not checked

Claims in HOME-AND-TASKS, INSTALL, NOTIFICATIONS, WATCHER, google-connector, DESKTOP, RELEASE beyond file names; numbers in PERFORMANCE and gpu-offload; recall-harness results in NOTEBOOK and memory-v2 (needs a model run).
