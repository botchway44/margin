# @margin/agent-core

The pure parts of the Margin agent's loop: request shape, compaction math, prompt parts, the pins block, the loop guard and the notebook and `search_chats` formatters. No Svelte, no `$app`, no `#lib/*`, no browser globals, so it loads in plain Node. The chat app compiles it from source (`@margin/agent-core` alias in `apps/chat/vite.config.ts` and `tsconfig.json`); the old paths in the app re-export it. Plan: `docs/plans/agent-core-cli.md` (C-436).

Checks: `npm run check` (tsc), `npm test` (a boundary test fails on any forbidden import or global). The app side has `apps/chat/tests/unit/agent-core-node-import.test.ts`, which loads the modules in a real Node process.

## Known follow-up: module-level mutable state

`pageTokenScale` in `src/token-scale.ts` and the folder maps in `src/episodes-dir.ts` are module-level state, which plan section 2 bans in the core. They moved as they were (no logic change in the move) and become session fields in a later step. Tracked on board line C-437.
