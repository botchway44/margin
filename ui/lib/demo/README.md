# @ggml-org/llama-demo

Scripted demo videos of the llama.cpp frontend apps, for pull requests and docs: a Playwright script drives the app like a person, and the harness records it and renders an mp4 with an animated GIF preview. It lives at `ui/lib/demo`. It is a private package, not published to npm: an app adds it as a local dependency and imports it by name.

- **PR demos** live in the PR description, as a `ts demo` code block.
- **Docs demos** live in the storage target, under `scripts/docs/`.

Sources in `src/`: `index.ts` (entry for an app's fixtures), `demo.ts` (`Demo`: cursor or fingertip, human timing, captions, voice, camera zooms), `recording.ts` (`prepareDemoPage`, `recordDemo`), `recorder.ts` (screencast and plain mp4), `polish.ts` (the render), `cli.ts` (`runDemoCli`: the `pr` and `docs` commands), `storage.ts` (`hf://`, `file://`).

Playwright is only a type here: the app passes in its page and test, so the harness loads no Playwright of its own. `npm ci` here is only for `npm run check`.

## In an app

Add it to the app's `devDependencies` as a local package (npm links it; nothing is installed or published):

```json
"@ggml-org/llama-demo": "file:../../lib/demo"
```

Import `@ggml-org/llama-demo` for `Demo`, `prepareDemoPage`, `recordDemo` and `@ggml-org/llama-demo/cli` for `runDemoCli`. Node runs the TypeScript sources directly.

An app has a `demo/` folder with three files ([Llama Chat's](../../apps/chat/demo/README.md) is the example):

- **`helpers.ts`**: a Playwright `test` with a `demo` fixture and a `page` fixture. The page fixture calls `prepareDemoPage(page, testInfo)` before the page loads, then `recordDemo(page, testInfo, options, () => use(page))` once the app is ready. `options` names `@ggml-org/llama-brand`'s folder, whether the page is dark, and where videos go.
- **`playwright.config.ts`**: the servers the app needs. `demo:pr` passes `DEMO_UI_DIR` (the PR's checkout), `DEMO_UI_PORT` and `DEMO_STORYBOOK_PORT`.
- **`cli.ts`**: `runDemoCli({ demoDir, dir, commands, linkNodeModules })`, with the app's own commands beside `pr` and `docs`.

## Setup

| Tool | Used for |
| --- | --- |
| Node 22.18+ | runs the TypeScript directly (type stripping) |
| `npx playwright install chromium` | the browser demos record in, sandbox on |
| `ffmpeg` | mp4 encoding and the GIF preview |
| `gh`, logged in | reads the PR description and writes the `## Demo` section (needs edit rights on the PR) |
| `hf`, logged in with a write token (`hf auth login`) | uploads to the bucket |

`gh` is only for `demo:pr`, `hf` only with the bucket below. Without them the video stays in the app's `demo/videos/`.

The page is recorded through Chromium's screencast at the app config's device pixel ratio (2x in Llama Chat) and 60 fps, once the page has settled, then rendered at 1920x1080 (1080x1920 for a portrait viewport); see [The render](#the-render).

### Hugging Face bucket (videos, previews, scripts)

The bucket must be public, since GitHub loads the preview from it:

```bash
hf buckets create <owner>/llama-ui-demos
```

Set it in the app's `.env`:

```bash
DEMO_STORAGE='hf://buckets/<owner>/llama-ui-demos'
DEMO_STORAGE_PUBLIC_URL='https://huggingface.co/buckets/<owner>/llama-ui-demos/resolve'
```

Layout: `videos/pr/<number>/<sha>.{mp4,gif,demo.ts}`, `videos/docs/<name>.{mp4,gif}`, `scripts/docs/*.demo.ts`. Without `DEMO_STORAGE_PUBLIC_URL`, videos upload but are not linked in the PR. `DEMO_STORAGE='file:///some/dir'` stores them locally. Only Hugging Face buckets and `file://` are supported; another store would be one more class in `storage.ts` (`upload`, `downloadDir`) plus its public URL.

## Recording a pull request

Add the script to the PR description:

````md
<details>
<summary>Demo script</summary>

```ts demo
test("demo", async ({ demo, page }) => {
  await demo.click(page.getByRole("button", { exact: true, name: "Settings" }));
  await demo.caption("What this shows");
});
```

</details>
````

Run `npm run demo:pr -- <number>` in the app. It checks out the PR head in a temporary worktree, records the script, uploads `videos/pr/<number>/<sha>.{mp4,gif,demo.ts}` and adds or updates a `## Demo` section in the PR description. `DEMO_GITHUB_REPO` picks another repository, such as a fork.

A PR by someone else runs its code and demo script on your machine, with your `gh` and `hf` logins, so `demo:pr` refuses it until you've read its diff and demo block and pass the head commit you read: `npm run demo:pr -- <number> --trust <sha>`. New commits make it refuse again.

Each `test()` in the block is recorded as its own video (`<sha>-1.mp4`, `<sha>-2.mp4`, ...), shown in a table headed by the test's title (up to four portrait videos to a row, or two landscape). Helpers and `test.use` at the top are shared. Give a test a `description` annotation (`annotation: { description: "...", type: "description" }`) and the table shows one video per row with title and description beside it. GitHub has no API for attachments; for an inline player, drag the mp4 from `demo/videos/` into the description.

## Recording docs

`npm run demo:docs` in the app records every `scripts/docs/*.demo.ts` from the storage target and uploads `videos/docs/<name>.{mp4,gif}`.

## Writing a demo

Scripts get `test` and `expect` from the app's `helpers.ts`. `demo.click`, `demo.hover` and `demo.type` glide a visible cursor to the target with human timing (seeded per demo, so re-takes match); on a touch device (`hasTouch`) a click shows as a fingertip tap. `demo.scroll` turns the mouse wheel over a target. `demo.zoom` moves the camera in on a control or point, holds, and moves back; `demo.zoomIn` and `demo.zoomOut` do the two halves (a phone demo rarely needs either). `demo.caption` shows a caption under the window. For voice input, `demo.microphone()` gives the page a microphone that hears only `demo.speak(text)`, which reads the text in a synthetic voice (macOS `say`) and shows it as a caption, since the video has no sound.

```ts
await demo.zoomIn(page.getByRole("dialog"), 1.5);
await demo.type(search, "Inkling-2-Mini");
await demo.zoomOut();
```

## The render

A video is not the raw screencast. The app sits in a rounded window on a Llama brand ground (day sky, or night sky for a dark recording), a phone viewport gets a phone's rounder corners, and captions are chips under the window in Llama Sans. `demo.zoom` moves a camera over the whole stage, with eased moves and motion blur. Grounds, fonts and lockup come from `@ggml-org/llama-brand`, and sizes follow the brand's grid (u = short side / 24, margin 2u).

| Variable | Values | Default |
| --- | --- | --- |
| `DEMO_POLISH` | `0` for the plain screencast | on |
| `DEMO_POLISH_GROUND` | `day`, `night`, `light`, `dark`, `sand` | `day`, or `night` for a dark recording |
| `DEMO_POLISH_LOGO` | `start`, `end`, `both`: a Llama logo card | none |

With `DEMO_POLISH=0` the video is the screencast as recorded: `demo.zoom` pinches the page (fingertips drawn on touch), captions show over the app, and `demo.zoomIn` and `demo.zoomOut` do nothing.

The render needs no extra tool: a Chromium page lays out each frame from the recorded frames and the script's timeline, and `ffmpeg` encodes them. It takes a few times as long as the video, longer with many camera moves.

For agents, a skill walks through a demo, an e2e check and docs media for one change (it is not in this repository).
