# Notices

Margin's chat interface is a modified copy of the web UI that ships with
[llama.cpp](https://github.com/ggml-org/llama.cpp) (`ui/`), which is released under the MIT license:

    Copyright (c) 2023-2026 The ggml authors

The upstream license text is kept in `ui/LICENSE.llama.cpp`. Individual folders under `ui/` carry the license files
of the parts they were taken from (for example `ui/apps/chat/LICENSE`, "Copyright (c) ggml"). Those notices must be
kept in any copy or fork.

The packaged Margin.app carries llama.cpp's `llama-server` (MIT, same copyright as above; text in
`runtime/licenses/LICENSE.llama.cpp`) and a copy of Python (PSF-2.0, with the libraries listed in
`THIRD_PARTY_NOTICES.md`), so a Mac needs neither installed. A copy you installed yourself is used first. Margin does
not include any model. Thank you to the llama.cpp project and everyone who builds and shares open models.

Margin's own icon (`ui/apps/chat/static/margin-icon.svg`) is original artwork. The Llama logo (CC BY-NC 4.0, ggml-org)
is not used anywhere in Margin, and Margin is not made by or affiliated with Llama, ggml-org or Meta. llama.cpp is credited in text only.

The desktop app is built on [Electron](https://www.electronjs.org/) (MIT). The rest of Margin is under the MIT license
in `LICENSE`.

Every other project Margin was derived from, bundles, runs as a separate program or is built with, with its license
and the license texts that require inclusion, is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The packaged
app carries this file, `LICENSE` and `THIRD_PARTY_NOTICES.md` in `Contents/Resources/margin/`.
