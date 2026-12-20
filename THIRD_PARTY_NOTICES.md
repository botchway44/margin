# Third-party notices

Margin is built on the work of many open-source projects. This file lists what Margin was derived from, what is
bundled in the app, the separate programs it can run, and the tools used to build it, with each license and the
license texts that require including. Margin's own code is under the MIT license (`LICENSE`); the llama.cpp credit
is also in `NOTICE.md`.

"Attribution required" says whether the license requires keeping the copyright notice and license text in what we
distribute. Every license in the bundled and derived groups below does, except the Unlicense (BigInteger.js, kept anyway), so every required text is in the last
section of this file, and this file ships inside the packaged app (`Margin.app/Contents/Resources/margin/`).
Versions come from the lockfiles / installed packages at the time of writing. Only direct dependencies are listed;
their own dependencies are in `ui/apps/chat/package-lock.json` and `desktop/package-lock.json`.

## Licenses that ask for more than attribution

- **Llama brand marks, CC BY-NC 4.0** (`@ggml-org/llama-brand`): the logo files are non-commercial. ggml-org's
  `BRAND-USAGE.md` adds permission to redistribute the marks, commercially too, as part of software, to identify or
  refer to Llama.app and llama.cpp, with attribution by naming the repository (done below). It does not allow
  altering or combining the mark, implying sponsorship, endorsement or affiliation, or putting it on merchandise.
  Margin ships no Llama mark anywhere in the app: the credits name llama.cpp in text only, and a test
  (`ui/apps/chat/tests/unit/no-llama-brand.test.ts`) fails if the mark reaches the UI build, `static/` or the desktop
  assets. It is never Margin's identity, and Margin does not imply it is made by or affiliated with Llama, ggml-org or Meta. Margin's own icon (web favicons, PWA icons, the desktop app icon) is original artwork made for Margin
  (`ui/apps/chat/static/margin-icon.svg`), not derived from the Llama mark or any third-party artwork. Do not use the
  Llama mark as Margin's icon, and do not alter or combine it with Margin's.
- **SearXNG, AGPL-3.0** and **Phoenix, Elastic License 2.0**: Margin neither bundles nor modifies them. It starts
  their official Docker images on the user's own Mac, and talks to them over local HTTP. No source offer applies to
  Margin for that; if anyone redistributes those images or modified copies, the AGPL (source offer) and ELv2 (no
  hosted service, no removing notices) apply to them.
- **Electron and Chromium**: Chromium bundles many third-party components with their own licenses; these are in
  `LICENSES.chromium.html` and `LICENSE.electron.txt`, which Electron ships beside the app and which must stay.
- Nothing bundled is GPL or LGPL. DOMPurify is dual-licensed (MPL-2.0 or Apache-2.0); Margin uses it under
  Apache-2.0.

## (a) Code Margin is derived from or copied

| Name | Version / source | License (SPDX) | Copyright holder | Project | How Margin uses it | Attribution required |
|---|---|---|---|---|---|---|
| llama.cpp web UI (`tools/server/webui`) and its UI libraries | copied into `ui/` in Margin's first commit (753f1bc2, 2026-12-05) from llama.cpp `ui/` at upstream commit c3e91d6 (2026-12-04) | MIT | The ggml authors (2023-2026); `ui/**/LICENSE`: "Copyright (c) ggml" | https://github.com/ggml-org/llama.cpp | Margin's chat interface (`ui/`) is a modified copy: the chat app, `lib/ui`, `lib/voice`, `lib/harness`, `lib/huggingface`, `lib/demo` | yes |
| nerdamer-prime | snapshot of commit 1936145f8af306ec0d883b9bfd7730aedd175c24 (1.4.x) | MIT | together-science (2023); original Nerdamer by Martin Donk | https://github.com/together-science/nerdamer-prime | Vendored in `ui/apps/chat/src/lib/vendors/`, the calculator tool, loaded on first use | yes |
| decimal.js | 10.6.0 | MIT | Michael Mclaughlin (2025) | https://github.com/MikeMcl/decimal.js | Vendored, used by nerdamer-prime | yes |
| BigInteger.js (`big-integer`) | vendored snapshot | Unlicense (public domain) | Peter Olson | https://github.com/peterolson/BigInteger.js | Vendored, used by nerdamer-prime | no (kept anyway) |
| Llama Sans and Llama Mono fonts | `ui/lib/ui/src/lib/assets/fonts/` | OFL-1.1 | The Geist Project Authors (2024), per the bundled `OFL.txt` | https://github.com/ggml-org/llama-brand | The app's typefaces (WOFF2 files shipped in the UI build) | yes |
| Whiteboard fonts (Excalifont, Virgil, Cascadia Code, Nunito, Lilita One, Assistant, Liberation Sans, Comic Shanns) | `ui/apps/chat/static/board-assets/fonts/` (copied from @excalidraw/excalidraw at build time, not committed) | OFL-1.1 (Comic Shanns: MIT) | their authors, as in the font files | https://github.com/excalidraw/excalidraw/tree/master/packages/excalidraw/fonts | The board's typefaces, served from the app so the board never asks a CDN (the 12 MB Xiaolai Chinese font is left out) | yes |
| @ggml-org/llama-brand | 0.1.0 | CC-BY-NC-4.0 (logo), MIT (CSS), OFL-1.1 (fonts) | ggml-org | https://github.com/ggml-org/llama-brand | `css/colors.css` (colours) only; the logo files are not used and do not reach the UI build (guard test), so no logo is redistributed | yes (CC BY: name the source, done here) |
| Ed25519 (RFC 8032) | `store/src/chatstore/ed25519.py` | not copied from a package: written in Margin following the RFC's reference algorithm | Margin; RFC 8032 by the IETF | https://www.rfc-editor.org/rfc/rfc8032 | Verifies the signature on scheduled-job approvals | no |
| Service and model marks | `ui/apps/chat/static/recommended-mcp/`, `ui/lib/ui/src/lib/assets/model-logos/`, `hf-logo.svg` (GitHub, Context7, Exa, Hugging Face; Gemma, GPT, Liquid, Meta, Qwen) | trademarks of their owners | their owners | | Shown only to identify those services and model families; no endorsement is implied | n/a (trademarks) |

KaTeX's math fonts are listed with KaTeX in (b).

## (b) Bundled in the app

### Runtime programs inside the app (`Margin.app/Contents/Resources/margin/runtime`)

Staged by `desktop/scripts/stage-release.sh` from the pins in `desktop/scripts/runtime-pins.json` (exact URLs and SHA-256
values, checked before anything is unpacked). They are separate programs Margin starts as its own processes; they run
the chat store and the model so a Mac needs no Python, Homebrew or llama.cpp install. A copy the user installed
themselves is preferred over these. Their full license texts ship in `runtime/licenses/`; the
MIT and Apache-2.0 texts are also at the end of this file.

| Name | Version / source | License (SPDX) | Copyright holder | Project | How Margin uses it | Attribution required |
|---|---|---|---|---|---|---|
| llama.cpp `llama-server` (official macOS arm64 build) and its ggml libraries | b13146 | MIT | The ggml authors (2023-2026) | https://github.com/ggml-org/llama.cpp | Runs the chat model and serves the chat page; text in `runtime/licenses/LICENSE.llama.cpp` | yes |
| Python (python-build-standalone, 3.12, trimmed: no Tk, pip or IDLE) | 3.12.16, build 20261210 | PSF-2.0 (CNRI-Python) | Python Software Foundation and contributors; build by Astral | https://github.com/astral-sh/python-build-standalone | Runs the chat store from its source | yes |
| cpp-httplib, nlohmann/json, stb_image, miniaudio (with its dr_libs and stb_vorbis decoders), subprocess.h, xxHash, SHA-1, SHA-256, rotate-bits (all compiled into `llama-server`) | the `vendor/` and `licenses/` folders of llama.cpp b13146 | MIT (cpp-httplib, nlohmann/json, rotate-bits, stb_image or public domain); public domain or MIT-0 (miniaudio, same terms for the decoders in it); Unlicense (subprocess.h); BSD-2-Clause (xxHash); public domain (SHA-1, SHA-256) | yhirose (2017); Niels Lohmann (2013-2025); William Casarin (2021); Sean Barrett (2017); David Reid (2026); sheredom; Yann Collet (2012-2021); Steve Reid | https://github.com/yhirose/cpp-httplib, https://github.com/nlohmann/json, https://github.com/nothings/stb, https://github.com/mackron/miniaudio, https://github.com/sheredom/subprocess.h, https://github.com/Cyan4973/xxHash | Web server, JSON, image and audio decoding, running tool programs and hashing inside `llama-server`; texts in `runtime/licenses/LICENSE.llama-*.txt` | yes |
| BoringSSL (linked into `llama-server`'s libraries, for cpp-httplib's HTTPS support) | 0.20261208.0, the revision llama.cpp b13146 fetches (`LLAMA_BUILD_BORINGSSL=ON` in its release build) | Apache-2.0 (its `LICENSE` also has a Go-license section for TLS test code, which is not compiled into libssl or libcrypto) | The BoringSSL authors (Google and others) | https://boringssl.googlesource.com/boringssl | TLS for the model download and other HTTPS calls inside `llama-server`; the text is the upstream `LICENSE` and is also printed by `llama licenses` | yes |
| base64.hpp (compiled into llama.cpp's common library) | llama.cpp b13146, `common/base64.hpp` | Unlicense (public domain) | its author, dedicated to the public domain | https://github.com/ggml-org/llama.cpp | Decoding base64 data | no (text kept) |
| llama.cpp's built-in web page (`ui/apps/chat`, embedded in `llama-server`; Margin serves its own page, so it is not shown) | llama.cpp b13146 | MIT | ggml | https://github.com/ggml-org/llama.cpp | Linked in by llama.cpp's build files (`tools/server/CMakeLists.txt`; not found by string search in the binary) and unused. The npm packages bundled into it have their own licenses, which the release archive does not list; Margin does not guess them here | yes (text kept) |
| OpenSSL 3 (inside that Python) | 3.5.10 | Apache-2.0 | The OpenSSL Project Authors | https://www.openssl.org | TLS and hashing for the store | yes |
| SQLite (inside that Python) | 3.55.0 | public domain | D. Richard Hipp and contributors | https://sqlite.org | The chat database | no (text kept) |
| libffi, expat | libffi (version not exposed by the build), expat 2.11.0 | MIT | Anthony Green, Red Hat and others; Expat maintainers | https://github.com/libffi/libffi, https://libexpat.github.io | Python's ctypes and XML | yes |
| bzip2, zlib / zlib-ng, liblzma (xz), libuuid, mpdecimal, ncurses, libedit | zlib API 1.2.12 (zlib-ng), mpdecimal 4.0.0; the others are not exposed by the build | bzip2-1.0.6, Zlib, 0BSD / public domain, BSD-3-Clause, BSD-2-Clause, X11-style (MIT), BSD-3-Clause | their authors; see each text | https://sourceware.org/bzip2/, https://zlib.net, https://tukaani.org/xz/, https://www.bytereef.org/mpdecimal/, https://invisible-island.net/ncurses/, https://thrysoee.dk/editline/ | Python's compression, uuid, decimal and terminal modules (libedit is the macOS system copy) | yes |

The vendor code in `llama-server` was found by symbols in the build's libraries; the release archive itself carries only llama.cpp's own `LICENSE`. Its texts are copied unchanged from the llama.cpp b13146 tag into `desktop/runtime-licenses/LICENSE.llama-*.txt`. The texts of the libraries inside Python are from python-build-standalone's own `licenses/` folder (archive
`cpython-3.12.16+20261210-aarch64-apple-darwin-pgo+lto-full.tar.zst`, SHA-256
`5fc77f6d23a9fa75d4537c5a2ac7df610a97b0bc22e6f8e6bef2a79885de0171`), kept in `desktop/runtime-licenses/` and copied into
`runtime/licenses/` at staging. Nothing bundled is GPL or LGPL: Python's `readline` module uses the system libedit.

### Desktop shell

| Name | Version | License (SPDX) | Copyright holder | Project | How Margin uses it | Attribution required |
|---|---|---|---|---|---|---|
| Electron | 38.8.6 | MIT (plus Chromium's component licenses) | Electron contributors; GitHub Inc. (2013-2020) | https://www.electronjs.org | The app runtime (Chromium and Node.js included) | yes |

The Swift helper in `desktop/computer/helper` links only macOS system frameworks (AppKit, Carbon, ApplicationServices,
CoreGraphics, Foundation). They are part of macOS and are not distributed with Margin.

The store (`store/`, Python 3.12) has no third-party runtime dependencies: it uses the Python standard library.

### Chat UI (in `ui/apps/chat`, built into the app)

| Name | Version | License (SPDX) | Copyright holder | Project | How Margin uses it | Attribution required |
|---|---|---|---|---|---|---|
| @codemirror/commands | 6.11.1 | MIT | 2018-2021 Marijn Haverbeke and others | https://code.haverbeke.berlin/codemirror/commands | Editor (notes) | yes |
| @codemirror/lang-markdown | 6.5.2 | MIT | 2018-2021 Marijn Haverbeke and others | https://code.haverbeke.berlin/codemirror/lang-markdown | Editor (notes) | yes |
| @codemirror/language | 6.13.1 | MIT | 2018-2021 Marijn Haverbeke and others | https://code.haverbeke.berlin/codemirror/language | Editor (notes) | yes |
| @codemirror/state | 6.7.6 | MIT | 2018-2021 Marijn Haverbeke and others | https://code.haverbeke.berlin/codemirror/state | Editor (notes) | yes |
| @codemirror/view | 6.43.15 | MIT | 2018-2021 Marijn Haverbeke and others | https://code.haverbeke.berlin/codemirror/view | Editor (notes) | yes |
| @lezer/highlight | 1.2.5 | MIT | 2018 Marijn Haverbeke and others | https://code.haverbeke.berlin/lezer/highlight | Editor syntax highlighting | yes |
| @lucide/svelte | 1.46.0 | ISC | 2026 Lucide Icons and Contributors | https://lucide.dev | Lucide icon set (includes icons derived from Feather) | yes |
| @modelcontextprotocol/sdk | 1.32.1 | MIT | 2024 Anthropic, PBC | https://modelcontextprotocol.io | Model Context Protocol client, in the UI | yes |
| @internationalized/date | 3.12.2 | Apache-2.0 | Adobe | https://github.com/adobe/react-spectrum/tree/main/packages/@internationalized/date | Date handling used by bits-ui | yes |
| @sveltejs/kit | 3.2.0 | MIT | 2020 these people | https://svelte.dev | App framework (static build) | yes |
| bits-ui | 2.18.1 | MIT | 2023 Hunter Johnston | https://github.com/huntabyte/bits-ui | Headless UI components (the shadcn-svelte style base) | yes |
| clsx | 2.1.1 | MIT | Luke Edwards | https://github.com/lukeed/clsx | Class-name helper | yes |
| dexie | 4.4.3 | Apache-2.0 | David Fahlander | https://dexie.org | Browser-side storage (IndexedDB) helper | yes |
| dompurify | 3.4.17 | MPL-2.0 OR Apache-2.0 (used under Apache-2.0) | Cure53 and DOMPurify contributors | https://github.com/cure53/DOMPurify | Sanitises rendered HTML/Markdown | yes |
| @excalidraw/excalidraw | 0.18.1 | MIT | 2020 Excalidraw contributors | https://github.com/excalidraw/excalidraw | The whiteboard (Board tab), one lazy chunk; its dependencies are in the lockfile (fuzzy, khroma and pako are listed in `scripts/ci/license-allowlist.json`) | yes |
| fflate | 0.8.3 | MIT | 2026 Arjun Barrett | https://101arrowz.github.io/fflate | Compression (zip) of exports; reads the two parts of a Word file the viewer needs | yes |
| highlight.js | 11.11.1 | BSD-3-Clause | Ivan Sagalaev (2006) | https://highlightjs.org/ | Code highlighting (themes and grammar) | yes |
| katex | 0.19.0 | MIT | 2013-2020 Khan Academy and other contributors | https://katex.org | Math rendering (CSS and fonts bundled with rehype-katex output) | yes |
| liveline | 0.0.7 | MIT | 2025-2026 Benji Taylor | https://github.com/benjitaylor/liveline#readme | Live charts | yes |
| lowlight | 3.3.0 | MIT | Titus Wormer | https://github.com/wooorm/lowlight | Code highlighting for the UI library | yes |
| mode-watcher | 1.1.0 | MIT | 2024 Hunter Johnston | https://github.com/svecosystem/mode-watcher | Light/dark mode | yes |
| pdfjs-dist | 5.4.54 | Apache-2.0 | Mozilla and PDF.js contributors | https://mozilla.github.io/pdf.js/ | Reads PDF attachments | yes |
| pele | 1.13.0 | MIT | 2026 kepano | https://pele.run | Component set used in the UI | yes |
| phosphor-svelte | 3.1.1 | MIT | 2020 Phosphor Icons | https://phosphoricons.com | Phosphor icon set | yes |
| react | 19.3.1 | MIT | Meta Platforms, Inc. and affiliates. | https://react.dev/ | Used by Liveline charts | yes |
| react-dom | 19.3.1 | MIT | Meta Platforms, Inc. and affiliates. | https://react.dev/ | Used by Liveline charts | yes |
| rehype-katex | 7.0.1 | MIT | Junyoung Choi (package author) | https://github.com/remarkjs/remark-math/tree/main/packages/rehype-katex | Markdown math | yes |
| rehype-stringify | 10.0.1 | MIT | Titus Wormer | https://github.com/rehypejs/rehype | Markdown pipeline | yes |
| remark | 15.0.1 | MIT | 2014 Titus Wormer | https://remark.js.org | Markdown pipeline | yes |
| remark-breaks | 4.0.0 | MIT | 2017 Titus Wormer | https://github.com/remarkjs/remark-breaks | Markdown pipeline | yes |
| remark-gfm | 4.0.1 | MIT | Titus Wormer | https://github.com/remarkjs/remark-gfm | Markdown pipeline (GitHub tables, task lists) | yes |
| remark-math | 6.0.0 | MIT | Junyoung Choi (package author) | https://github.com/remarkjs/remark-math/tree/main/packages/remark-math | Markdown math | yes |
| remark-rehype | 11.1.2 | MIT | Titus Wormer | https://github.com/remarkjs/remark-rehype | Markdown pipeline | yes |
| svelte | 5.57.3 | MIT | 2016-2025 Svelte Contributors | https://svelte.dev | UI framework | yes |
| svelte-sonner | 1.1.1 | MIT | 2024 Robert Soriano | https://github.com/wobsoriano/svelte-sonner#readme | Toast notifications | yes |
| tailwind-merge | 3.6.0 | MIT | 2021 Dany Castillo | https://github.com/dcastil/tailwind-merge | Class-name merging | yes |
| tailwind-variants | 3.3.1 | MIT | 2020 Tailwid Variants | https://github.com/heroui-inc/tailwind-variants | Component variants | yes |
| tw-animate-css | 1.4.0 | MIT | 2025 Wombosvideo | https://github.com/Wombosvideo/tw-animate-css#readme | Animation utilities (CSS) | yes |
| unified | 11.0.5 | MIT | 2015 Titus Wormer | https://unifiedjs.com | Markdown pipeline | yes |
| unist-util-visit | 5.1.0 | MIT | 2015 Titus Wormer | https://github.com/syntax-tree/unist-util-visit | Markdown pipeline helper | yes |
| vaul-svelte | 1.0.0-next.7 | MIT | 2023 Hunter Johnston | https://github.com/huntabyte/vaul-svelte | Drawers and sheets | yes |
| mdsvex | 0.12.7 | MIT | 2020 pngwn | https://github.com/pngwn/MDsveX | Markdown in Svelte (docs and stories) | yes |

### Build-time tools whose output ends up in the UI build

| Name | Version | License (SPDX) | Copyright holder | Project | How Margin uses it | Attribution required |
|---|---|---|---|---|---|---|
| @sveltejs/adapter-static | 4.0.1 | MIT | 2020 these people | https://svelte.dev/docs/kit/adapter-static |  | yes |
| @sveltejs/vite-plugin-svelte | 7.3.1 | MIT | 2021 these people | https://github.com/sveltejs/vite-plugin-svelte#readme |  | yes |
| @tailwindcss/forms | 0.5.10 | MIT | Tailwind Labs, Inc. | https://github.com/tailwindlabs/tailwindcss-forms |  | yes |
| @tailwindcss/typography | 0.5.20 | MIT | Tailwind Labs, Inc. | https://github.com/tailwindlabs/tailwindcss-typography |  | yes |
| @tailwindcss/vite | 4.3.5 | MIT | Tailwind Labs, Inc. | https://tailwindcss.com |  | yes |
| @vite-pwa/assets-generator | 1.0.4 | MIT | 2023-PRESENT Anthony Fu | https://github.com/vite-pwa/assets-generator#readme |  | yes |
| sass | 1.100.0 | MIT | 2016, Google Inc. | https://github.com/sass/dart-sass |  | yes |
| tailwindcss | 4.3.5 | MIT | Tailwind Labs, Inc. | https://tailwindcss.com |  | yes |
| typescript | 6.0.3 | Apache-2.0 | Microsoft Corporation | https://www.typescriptlang.org/ |  | yes |
| vite | 8.3.6 | MIT | 2019-present, VoidZero Inc. and Vite contributors | https://vite.dev |  | yes |
| vite-plugin-devtools-json | 1.1.2 | MIT | 2025 Google, LLC. | https://github.com/ChromeDevTools/vite-plugin-devtools-json#readme |  | yes |

## (c) Separate programs Margin can run or call (not bundled)

| Name | License (SPDX) | Project | How Margin uses it | Attribution required |
|---|---|---|---|---|
| llama.cpp `llama-server` (your own build) | MIT | https://github.com/ggml-org/llama.cpp | A copy you installed or built is used first; the app carries its own only for a Mac that has none (section (b)) | not distributed here: see (b) for the bundled copy |
| SearXNG | AGPL-3.0 | https://github.com/searxng/searxng | Optional web search: Margin runs the official `searxng/searxng` Docker image on your Mac | not distributed by Margin |
| Arize Phoenix | Elastic License 2.0 (ELv2) | https://github.com/Arize-ai/phoenix | Optional trace viewer: Margin runs the official `arizephoenix/phoenix` image on your Mac | not distributed by Margin |
| Playwright (Python) in `mcr.microsoft.com/playwright/python` | Apache-2.0 (image also carries Ubuntu and browser builds under their own licenses) | https://github.com/microsoft/playwright-python | The browser Margin lets the model drive runs in this container image | not distributed by Margin |
| `python:3.12-slim` image (Python, Debian) | PSF-2.0 and Debian package licenses | https://hub.docker.com/_/python | The code sandbox runs in this image | not distributed by Margin |
| uv | Apache-2.0 OR MIT | https://github.com/astral-sh/uv | Used when running from a source checkout; the packaged app uses the Python inside it (section (b)) | not distributed by Margin |
| Docker Desktop or OrbStack | proprietary | https://orbstack.dev | You install one; runs the containers above | not distributed by Margin |
| Hugging Face, Google (Gmail, Calendar, Drive, Contacts, Tasks) | online services, their terms | https://huggingface.co | Optional model downloads and the optional read-only Google connector | n/a |

These programs are separate processes or images started from the user's machine. Their licenses apply to them, not
to Margin, and Margin does not modify them.

## (c2) Model files Margin downloads on first run (not bundled)

These are downloaded from huggingface.co onto the user's Mac when the person agrees; Margin does not ship them. All
are listed as `apache-2.0` (the search model below as `mit`) and not gated by the Hugging Face API
(`https://huggingface.co/api/models/<repo>`, checked 2026-12-11; the search model 2026-12-18). Sizes and SHA-256 values
are in `store/src/chatstore/model_catalog.json`.

| Model | Files from | License | Copyright holder |
|---|---|---|---|
| Gemma 4 E4B, 12B and 26B A4B (GGUF conversions) | `ggml-org/gemma-4-E4B-it-GGUF`, `ggml-org/gemma-4-12B-it-GGUF`, `ggml-org/gemma-4-26B-A4B-it-GGUF`, `unsloth/gemma-4-E4B-it-GGUF` (the summary helper) | Apache-2.0 | Google DeepMind (the Gemma 4 license page footer reads "Copyright © 2026 Google DeepMind") |
| Qwen4 35B A3B (GGUF, three files) | `ggml-org/Qwen4-35B-A3B-GGUF` | Apache-2.0 | The Qwen team (Alibaba Cloud) |
| Qwen3 4B, 8B, 14B, 30B A3B | `Qwen/Qwen3-4B-GGUF`, `Qwen/Qwen3-8B-GGUF`, `Qwen/Qwen3-14B-GGUF`, `Qwen/Qwen3-30B-A3B-GGUF` | Apache-2.0 | The Qwen team (Alibaba Cloud) |
| BGE small English v1.5 (GGUF q8_0, 37 MB; the small search-by-meaning model, downloaded only when the person turns that search on) | `CompendiumLabs/bge-small-en-v1.5-gguf` (a GGUF conversion of `BAAI/bge-small-en-v1.5`) | MIT | Beijing Academy of Artificial Intelligence (BAAI), the model's authors; the conversion is by CompendiumLabs |

**Gemma 4 license.** The Gemma 4 model cards link `https://ai.google.dev/gemma/docs/gemma_4_license`. Fetched
2026-12-11, that page is titled "Apache License 2.0" and carries the unmodified Apache License, Version 2.0, January 2004
(`http://www.apache.org/licenses/`), from "TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION" to "END OF TERMS
AND CONDITIONS". It adds no extra use restrictions. The full Apache-2.0 text is in the last section of this file. Gemma
is a trademark of Google; Margin names it only to identify the model.

## (d) Development tools (not shipped)

| Name | Version | License (SPDX) | Copyright holder | Project | How Margin uses it | Attribution required |
|---|---|---|---|---|---|---|
| @chromatic-com/storybook | 5.5.1 | MIT | 2023 Storybook contributors | https://github.com/chromaui/addon-visual-tests | Dev only | yes |
| @eslint/compat | 2.1.1 | Apache-2.0 | OpenJS Foundation and contributors | https://github.com/eslint/rewrite/tree/main/packages/compat#readme | Dev only | yes |
| @eslint/js | 10.0.1 | MIT | OpenJS Foundation and other contributors, <www.openjsf.org> | https://eslint.org | Dev only | yes |
| @playwright/test | 1.56.1 | Apache-2.0 | Microsoft Corporation | https://playwright.dev | Dev only | yes |
| @storybook/addon-a11y | 10.6.6 | MIT | Storybook contributors | https://github.com/storybookjs/storybook/tree/next/code/addons/a11y | Dev only | yes |
| @storybook/addon-docs | 10.6.6 | MIT | Storybook contributors | https://github.com/storybookjs/storybook/tree/next/code/addons/docs | Dev only | yes |
| @storybook/addon-mcp | 10.6.6 | MIT | Storybook contributors | https://github.com/storybookjs/storybook/tree/next/code/addons/mcp | Dev only | yes |
| @storybook/addon-svelte-csf | 5.1.6 | MIT | 2021 Storybook contributors | https://github.com/storybookjs/addon-svelte-csf | Dev only | yes |
| @storybook/addon-vitest | 10.6.6 | MIT | Storybook contributors | https://github.com/storybookjs/storybook/tree/next/code/addons/vitest | Dev only | yes |
| @storybook/sveltekit | 10.6.6 | MIT | Storybook contributors | https://github.com/storybookjs/storybook/tree/next/code/frameworks/sveltekit | Dev only | yes |
| @sveltejs/load-config | 0.2.3 | MIT | 2020-Present these people | https://github.com/sveltejs/language-tools | Dev only | yes |
| @types/mdast | 4.0.4 | MIT | Microsoft Corporation. | https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/mdast | Dev only | yes |
| @types/node | 24.13.0 | MIT | Microsoft Corporation. | https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node | Dev only | yes |
| @types/react | 19.3.3 | MIT | Microsoft Corporation. | https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react | Dev only | yes |
| @types/react-dom | 19.3.0 | MIT | Microsoft Corporation. | https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react-dom | Dev only | yes |
| @vitest/browser | 4.1.12 | MIT | 2021-Present VoidZero Inc. and Vitest contributors | https://vitest.dev/guide/browser/ | Dev only | yes |
| @vitest/browser-playwright | 4.1.12 | MIT | 2021-Present VoidZero Inc. and Vitest contributors | https://vitest.dev/config/browser/playwright | Dev only | yes |
| @vitest/coverage-v8 | 4.1.12 | MIT | 2021-Present VoidZero Inc. and Vitest contributors | https://vitest.dev/guide/coverage | Dev only | yes |
| electron-builder | 26.18.0 | MIT | electron-builder contributors (no license file in this checkout) | https://www.npmjs.com/package/electron-builder | Dev only | yes |
| eslint | 10.14.0 | MIT | OpenJS Foundation and other contributors, <www.openjsf.org> | https://eslint.org | Dev only | yes |
| eslint-config-prettier | 10.1.8 | MIT | 2017, 2018, 2019, 2020, 2021, 2022, 2023 Simon Lydell and contributors | https://github.com/prettier/eslint-config-prettier#readme | Dev only | yes |
| eslint-plugin-perfectionist | 5.13.0 | MIT | 2023 Azat S. | https://perfectionist.dev | Dev only | yes |
| eslint-plugin-simple-import-sort | 14.0.0 | MIT | 2018, 2019, 2020, 2022, 2023, 2024 Simon Lydell | https://github.com/lydell/eslint-plugin-simple-import-sort | Dev only | yes |
| eslint-plugin-storybook | 10.6.6 | MIT | 2022 Storybook contributors | https://github.com/storybookjs/storybook/tree/next/code/lib/eslint-plugin#readme | Dev only | yes |
| eslint-plugin-svelte | 3.24.1 | MIT | 2021 Yosuke Ota | https://sveltejs.github.io/eslint-plugin-svelte | Dev only | yes |
| globals | 16.5.0 | MIT | Sindre Sorhus | https://github.com/sindresorhus/globals | Dev only | yes |
| http-server | 14.1.1 | MIT | 2011-2022 Charlie Robbins, Marak Squires, Jade Michael Thornton and the Contributors. | https://github.com/http-party/http-server | Dev only | yes |
| playwright | 1.56.1 | Apache-2.0 | Microsoft Corporation | https://playwright.dev | Dev only | yes |
| playwright-core | 1.65.2 | Apache-2.0 | Microsoft Corporation | https://playwright.dev | Dev only | yes |
| prettier | 3.8.3 | MIT | James Long and contributors | https://prettier.io | Dev only | yes |
| prettier-plugin-svelte | 4.1.0 | MIT | 2019 Contributors | https://github.com/sveltejs/prettier-plugin-svelte#readme | Dev only | yes |
| prettier-plugin-tailwindcss | 0.8.0 | MIT | Tailwind Labs Inc. | https://github.com/tailwindlabs/prettier-plugin-tailwindcss | Dev only | yes |
| rehype-highlight | 7.0.2 | MIT | Titus Wormer | https://github.com/rehypejs/rehype-highlight | Dev only | yes |
| remark-html | 16.0.1 | MIT | 2015 Titus Wormer | https://github.com/remarkjs/remark-html | Dev only | yes |
| storybook | 10.6.6 | MIT | Storybook contributors | https://storybook.js.org | Dev only | yes |
| svelte-check | 4.7.8 | MIT | 2020-Present these people | https://github.com/sveltejs/language-tools#readme | Dev only | yes |
| typescript-eslint | 8.72.1 | MIT | 2019 typescript-eslint and other contributors | https://typescript-eslint.io/packages/typescript-eslint | Dev only | yes |
| uuid | 13.0.2 | MIT | 2010-2020 Robert Kieffer and other contributors | https://github.com/uuidjs/uuid | Dev only | yes |
| vitest | 4.1.12 | MIT | 2021-Present VoidZero Inc. and Vitest contributors | https://vitest.dev | Dev only | yes |
| vitest-browser-svelte | 2.1.1 | MIT | Vitest Community (package author) | https://github.com/vitest-community/vitest-browser-svelte#readme | Dev only | yes |
| parse5 | 8.1.1 | MIT | (add copyright holder) | https://www.npmjs.com/package/parse5 | Dev only | yes |
| esbuild | 0.28.2 | MIT | (add copyright holder) | https://www.npmjs.com/package/esbuild | Dev only | yes |
| ink | 8.0.0 | MIT | Vadym Demedes and Sindre Sorhus | https://github.com/vadimdemedes/ink | margin-cli's interactive chat screen (the CLI is not shipped in the app) | yes |
| ink-testing-library | 4.0.0 | MIT | Vadym Demedes | https://github.com/vadimdemedes/ink-testing-library | Dev only | yes |
| string-width | 8.3.0 | MIT | Sindre Sorhus | https://github.com/sindresorhus/string-width | margin-cli's interactive chat screen (measures text the way Ink does; the CLI is not shipped in the app) | yes |

Store tests use pytest (MIT, https://github.com/pytest-dev/pytest, Copyright (c) 2004 Holger Krekel and others).
Desktop tests use `playwright-core` (Apache-2.0, listed above).

The UI lockfile also holds optional `@img/sharp-*` packages (the sharp image tool, used only at build time to make app icons). Their libvips binaries are LGPL-3.0-or-later. They are not bundled in the app or the UI build. This is a documented exception in `scripts/ci/license-allowlist.json`.

## Full texts of the licenses that require inclusion

### MIT license

The text below applies to every MIT-licensed project listed in (a) and (b), each with its own copyright line as
given in the tables and in this list:


- @codemirror/commands: Copyright (c) 2018-2021 Marijn Haverbeke and others
- @codemirror/lang-markdown: Copyright (c) 2018-2021 Marijn Haverbeke and others
- @codemirror/language: Copyright (c) 2018-2021 Marijn Haverbeke and others
- @codemirror/state: Copyright (c) 2018-2021 Marijn Haverbeke and others
- @codemirror/view: Copyright (c) 2018-2021 Marijn Haverbeke and others
- @lezer/highlight: Copyright (c) 2018 Marijn Haverbeke and others
- @modelcontextprotocol/sdk: Copyright (c) 2024 Anthropic, PBC
- @sveltejs/kit: Copyright (c) 2020 these people
- bits-ui: Copyright (c) 2023 Hunter Johnston
- clsx: Copyright (c) Luke Edwards
- fflate: Copyright (c) 2026 Arjun Barrett
- katex: Copyright (c) 2013-2020 Khan Academy and other contributors
- liveline: Copyright (c) 2025-2026 Benji Taylor
- lowlight: Copyright (c) Titus Wormer
- mode-watcher: Copyright (c) 2024 Hunter Johnston
- pele: Copyright (c) 2026 kepano
- phosphor-svelte: Copyright (c) 2020 Phosphor Icons
- react: Copyright (c) Meta Platforms, Inc. and affiliates.
- react-dom: Copyright (c) Meta Platforms, Inc. and affiliates.
- rehype-katex: Copyright (c) Junyoung Choi (package author)
- rehype-stringify: Copyright (c) Titus Wormer
- remark: Copyright (c) 2014 Titus Wormer
- remark-breaks: Copyright (c) 2017 Titus Wormer
- remark-gfm: Copyright (c) Titus Wormer
- remark-math: Copyright (c) Junyoung Choi (package author)
- remark-rehype: Copyright (c) Titus Wormer
- svelte: Copyright (c) 2016-2025 Svelte Contributors
- svelte-sonner: Copyright (c) 2024 Robert Soriano
- tailwind-merge: Copyright (c) 2021 Dany Castillo
- tailwind-variants: Copyright (c) 2020 Tailwid Variants
- tw-animate-css: Copyright (c) 2025 Wombosvideo
- unified: Copyright (c) 2015 Titus Wormer
- unist-util-visit: Copyright (c) 2015 Titus Wormer
- vaul-svelte: Copyright (c) 2023 Hunter Johnston
- mdsvex: Copyright (c) 2020 pngwn
- @sveltejs/adapter-static: Copyright (c) 2020 these people
- @sveltejs/vite-plugin-svelte: Copyright (c) 2021 these people
- @tailwindcss/forms: Copyright (c) Tailwind Labs, Inc.
- @tailwindcss/typography: Copyright (c) Tailwind Labs, Inc.
- @tailwindcss/vite: Copyright (c) Tailwind Labs, Inc.
- @vite-pwa/assets-generator: Copyright (c) 2023-PRESENT Anthony Fu
- sass: Copyright (c) 2016, Google Inc.
- tailwindcss: Copyright (c) Tailwind Labs, Inc.
- vite: Copyright (c) 2019-present, VoidZero Inc. and Vite contributors
- vite-plugin-devtools-json: Copyright (c) 2025 Google, LLC.
- Electron: Copyright (c) Electron contributors; Copyright (c) 2013-2020 GitHub Inc.
- llama.cpp web UI and its libraries: Copyright (c) 2023-2026 The ggml authors; Copyright (c) ggml
- nerdamer-prime: Copyright (c) 2023 together-science
- decimal.js: Copyright (c) 2025 Michael Mclaughlin
- Feather icons (inside Lucide): Copyright (c) 2013-present Cole Bemis
- @ggml-org/llama-brand (CSS): Copyright (c) ggml-org

```text
MIT License

Copyright (c) <each holder above>

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### ISC license (Lucide icons, `@lucide/svelte`)

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

```

Lucide's license also covers icons derived from Feather (MIT, Copyright (c) 2013-present Cole Bemis), under the MIT text above.

### BSD 3-Clause license (highlight.js)

```text
BSD 3-Clause License

Copyright (c) 2006, Ivan Sagalaev.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of the copyright holder nor the names of its
  contributors may be used to endorse or promote products derived from
  this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### Apache License 2.0

Applies to DOMPurify (chosen from its MPL-2.0 OR Apache-2.0 offer), Dexie, PDF.js (`pdfjs-dist`), `@internationalized/date`, TypeScript, Playwright and `@eslint/compat`; the holders are in the tables.

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Portions Copyright (c) Microsoft Corporation.
   Portions Copyright 2017 Google Inc.

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

NOTICE files that Apache-2.0 requires passing on:

```text
Dexie.js

Copyright (c) 2014-2017 David Fahlander

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

----

Playwright
Copyright (c) Microsoft Corporation

This software contains code derived from the Puppeteer project (https://github.com/puppeteer/puppeteer),
available under the Apache 2.0 license (https://github.com/puppeteer/puppeteer/blob/master/LICENSE).
```

### Unlicense (BigInteger.js)

```text
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <http://unlicense.org>
```

### SIL Open Font License 1.1 (Llama Sans, Llama Mono)

```text
Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

KaTeX's math fonts are bundled with KaTeX (MIT, Copyright (c) 2013-2020 Khan Academy and other contributors). The fonts' own licenses were not separately verified; see https://github.com/KaTeX/KaTeX/blob/main/LICENSE and `katex/dist/fonts`.

### Creative Commons Attribution-NonCommercial 4.0 (Llama logo)

The llama.cpp / Llama.app mark is by ggml-org, from https://github.com/ggml-org/llama-brand, licensed CC BY-NC 4.0
(https://creativecommons.org/licenses/by-nc/4.0/legalcode). Margin no longer shows the mark anywhere; this credit
stays because the package is still a dependency (its colours) and for the history of earlier builds.
