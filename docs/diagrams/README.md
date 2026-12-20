# Diagram sources

The pictures in `docs/images/` (`arch-*`, `mem-*`, `browser-*`, `watcher-*`, `notifications-*`, `desktop-*`, `home-*`, `notebook-*`, `context-*`, `install-*`, `release-*`, `google-*`, `security-*`, `memory-v2-architecture`) are made in [OpenPencil](https://github.com/open-pencil/open-pencil). The `.fig` files here are the editable source. The PNG and SVG in `docs/images/` are exports of them. Every box is a rounded frame with one title and one body text, every arrow is a connector attached to its boxes (or, where an arrow bends around other boxes or is dashed, a plain line), and the colours are variables in each document (`Margin palette`, `Memory v2 palette`).

## How to edit a picture

1. Open the `.fig` file in OpenPencil. Each picture is one page, named like its image file.
2. Click a box to change its text or colour. Move a box and the connectors attached to it follow. Change a colour by editing the variable, not each box.
3. Export the picture's top frame twice, with the same name as the page: PNG about 2400 px wide to `docs/images/<name>.png`, and SVG to `docs/images/<name>.svg`.
4. Open the PNG at full size and read it: look for clipped text and arrows that miss a box.
5. Before you save, open every page of the file once (the app saves only the pages it has loaded; a save after touching two pages once emptied six). After the save run `cd store && uv run pytest -q tests/repo/test_diagram_sources.py`: it compares the text of each page in the `.fig` with its SVG and names the page that lost text.
6. Commit the `.fig` and both exports together. Never edit an exported SVG by hand.

## Files and pages

| File | Pages (one picture each) |
|---|---|
| `architecture.fig` | `arch-01-system-map`, `arch-02-message-journey`, `arch-03-tool-approval`, `arch-04-memory-compaction`, `arch-05-scheduled-jobs`, `arch-06-connectors-permissions`, `arch-07-stays-or-leaves`, `arch-08-processes-restarts`, `arch-09-code-vs-judgment` |
| `memory.fig` | `mem-01-layers`, `mem-02-compaction-steps`, `mem-03-frame-after-compaction`, `mem-04-folders`, `mem-05-notes-budget`, `mem-06-recall-path` |
| `runtime.fig` | `browser-01-hidden-and-visible`, `browser-02-computer-control`, `watcher-01-restart-loop`, `notifications-01-open-or-closed`, `desktop-01-open-a-folder`, `home-01-what-lands-on-home`, `notebook-01-write-and-read`, `context-01-tab` |
| `guides.fig` | `install-01-first-run`, `release-01-build-pipeline`, `google-01-connect-and-use`, `security-01-trust-boundaries` |
| `memory-v2.fig` | `memory-v2-architecture` |

`store/tests/repo/test_diagrams.py` checks that every image a doc links exists, is not empty, and that every `.fig` here is listed in this file. `store/tests/repo/test_diagram_sources.py` reads the `.fig` files (standard library only: `figtext.py`, with a small zstd reader in `zstd_pure.py`) and fails when a page holds fewer text strings than its SVG, or other words.

## Scripting

`src/pencil_client.py` is a small client (standard library only) for the OpenPencil desktop app's local MCP server. Turn the server on in the app (default `http://127.0.0.1:7600/mcp`), then:

    python3 -I -c "import sys; sys.path.insert(0, 'docs/diagrams/src'); import pencil_client as p; print(p.call('list_documents'))"

Notes from using it:
- The server allows only a few sessions at once. The client closes its own session when the script ends; end every script normally, or a restart of the app's server is needed.
- The app saves only `.fig` files (not `.pen`), inside the folder it is allowed to use.
- A dashed line is a stroke dash on a frame or vector (`strokeDash={[7,6]}` in render JSX); a connector cannot be dashed, so dashed arrows are plain lines.
