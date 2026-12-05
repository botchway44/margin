# llama-ui-lab

The llama.cpp chat UI, patched so conversations are stored in a local SQLite database on disk instead of inside the browser. Used as a learning chat, and later as a front end for tools (email, a better PDF reader).

## Layout

- `ui/` - a copy of https://github.com/ggml-org/llama.cpp/tree/master/ui (MIT, see `ui/LICENSE.llama.cpp`) at commit c3e91d6 (2026-12-04).
- `store/` - (next) a small Python service that owns the SQLite database and serves the UI.

## Build and serve the UI unchanged

    cd ui/apps/chat && npm ci && npm run build      # Node 24
    llama-server -m <model.gguf> --path ui/apps/chat/dist

## Plan

1. Storage API with the same tables as the UI (conversations, messages, groups), plus an importer for exported chats.
2. Replace the browser database calls in `ui/apps/chat/src/lib/services/database.service.ts` with calls to that API.
3. Check: old chats import, branching works, a restart keeps everything.

Related, separate project: https://github.com/botchway44/harness-lab (the agent harness).
