# Contributing to Margin

Thank you for helping. The full rules are in [AGENTS.md](AGENTS.md). Read it first. This page is the short version.

## Run it

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # then open http://127.0.0.1:8123
    ./desktop.sh                                     # or the Electron app

More: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Test it

    cd store && uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py
    cd desktop && node --test test/*.test.js
    cd ui/apps/chat && npx vitest run --project=unit
    cd ui/apps/chat && npx svelte-kit sync && npx svelte-check --output machine | python3 ../../../scripts/ci/svelte-check-gate.py

Never touch your real data, or ports 8123/8124, in a test. Use a throwaway folder and port.

CI runs the same commands on every pull request, plus a secret scan, a license check and a check that
`THIRD_PARTY_NOTICES.md` matches the lockfiles (`python3 scripts/ci/third-party.py --write` fixes the notices).
Real-Electron tests run nightly on macOS, not on each pull request ([why](.github/workflows/electron-nightly.yml)).

## Send a change

1. Branch from `main` as `feature/<name>` or `fix/<name>`, in its own worktree.
2. Write the failing test first, then the fix.
3. Push, then open a pull request to `main`. Fill in the template: what changed, how you tested it (with numbers).
4. Wait for the checks to be green and for a review. Do not merge your own change without it. Never push to `main`.

## Other pages

- Report a security problem privately: [SECURITY.md](SECURITY.md).
- Be kind: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
