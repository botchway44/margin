# Swap and slowness

Measurements of swap and slow replies on the author's Mac, and what fixed them.

Back to the [README](../README.md) or the [docs index](README.md).

## Swap, and what really clears it

Measured 2026-12-05: swap was 5,028 of 6,144 MB while 86% of memory was free (`memory_pressure`). Two forgotten `llama-server` processes (small summary models left behind when I killed the store by hand; a plain `kill` skips the store's cleanup) were still running. Stopping them freed 1.9 GB of swap, then macOS shrank its swap files from 6,144 to 4,096 MB.

- macOS manages and resizes swap itself; "% full" is about the current files, not a limit.
- Quitting the programs that hold swapped memory does free it. An earlier note here, and in `status.sh`, said only a restart does. That was wrong.
- What matters is free memory and swap activity.

Changed: `./status.sh` reports free memory in %, lists orphaned `llama-server` processes and names the biggest holders of pushed-out memory. The store ends its summary model on `kill` and when Terminal closes (`exit_on_signals`), and at startup cleans up one left by a crash (`summary-model.pid`). Tested, with a control that reproduces the old leak.

## Why it got slow, and how to see it

The 45-minute replies happened while Safari held about 33 GB across 165 web processes and swap was nearly full. Closing Safari brought speed back to about 61 tokens/s. `./status.sh` shows reclaimable memory, swap use and web process count; `./run.sh` warns before starting if memory is short.

## Model settings

`run.sh` passes four measured speed settings to llama-server (benchmarks in `docs/plans/gpu-offload-bench/`, plan `docs/plans/gpu-offload.md`), read from `~/.margin/server.env` (`UBATCH`, `DRAFT_N`, `CACHE_RAM`, `CHECKPOINT_STEP`; no Configure field), applied when the model restarts.

| Setting | Default | Why |
|---|---|---|
| `UBATCH` (`-b` and `-ub`) | 2048 | reads a long prompt about 15% faster |
| `DRAFT_N` (drafter guesses ahead) | 2 | writes about 19% faster, about 40% fewer wasted guesses |
| `CACHE_RAM` (`--cache-ram`, MiB) | 8192 | keeps each chat's state, so a job or title in between does not make the next turn re-read the whole chat (0.55 s against 11.4 s) |
| `CHECKPOINT_STEP` (`-cms`) | 2048 | Qwen4 can only rewind to a saved point, so more points mean a smaller re-read after a change in the middle |

Measured on Qwen4-35B-A3B Q4_K_M with the MTP drafter, one slot, 10k-token prompt, 400-token answer:

| Setting | Prompt read | Writing |
|---|---|---|
| Before (`-ub 512`, drafter 3) | 881-925 tokens/s | 62-64 tokens/s |
| `-ub 2048 -b 2048` | 1,004 | 62.5 |
| Drafter 2 | 958 | 70 |
| Both | 1,059 | 74 |
| Drafter off | 1,043 | 53 |
| `--n-cpu-moe 40` (experts on the CPU) | 232 | 37 |

There is no `--n-cpu-moe`: Apple Silicon has one shared memory, so it saves no space and only moves work to a slower unit (4x slower reading, 40% slower writing). The small summary model (`ondemand.py`) has its own flags, handled in a later plan step.

## Summary model: GPU by default, CPU as an option

The small summary model (gemma-4-E4B, on demand) runs all layers on the GPU (`-ngl 99`). Measured 2026-12-08: a 3.2k-token page and 300-token answer took 13.6 s on the GPU (27.6 tokens/s) and 150 s on the CPU (about 2.3 tokens/s); a 12.9k-token page 20.6 s on the GPU. The CPU is far over the 30 s bar, so it stays on the GPU. For a machine short on GPU memory set `MARGIN_SUMMARY_GPU_LAYERS=0` in the chat store's environment (a whole number, 0 = CPU; a bad value falls back to 99); applies at the next load.

## Summary model: thinking and the token limit (C-17)

The small model thinks before it writes; llama-server returns that in `reasoning_content` and it counts against `max_tokens`, so a too-small limit leaves the answer empty (`finish_reason: "length"`). Turning thinking off (`enable_thinking: false`) made it answer "no conversation provided" on a 24k-token chat, so it stays on and the fixed limit (4096) leaves room. Deriving the limit from input size (a quarter, between 4096 and 8192) showed no gain in finishing and worse fact survival at 30 and 40 turn pairs (`store/tests/evals/summary_eval.py`, real model), so the limit stays fixed.

A cut-off or empty reply is retried ONCE on the small model with a stricter "be brief" instruction; only then does the store answer 502 and the page may use the chat model. The log names the path (`summary path=small-ok`, `small-retry` or `fallback`), and `/api/summarize` returns it as `path`. The store streams the answer and closes the call when the page hangs up or a summary the person asked for needs the small model (`summary_call.py`, `small_lane.py`).

## What a picture costs (Mark up, measured 2026-12-09)

The app guessed 1,000 tokens per picture (`TOKENS_PER_IMAGE`, which drives compaction). Measured with a throwaway `llama-server` on port 8561 (not the live model or `~/.margin`), vision file loaded, `prompt_tokens` minus the text-only cost (23), `cache_prompt` off, three runs, last timed. Repeatable with any model that has an `mmproj*.gguf`.

Model: **Qwen2.5-VL-3B Q4_K_M with its Q8_0 mmproj, NOT the Qwen4 35B model** (it needs about 33 GB and two other `llama-server` processes held memory). The Qwen4 number is not measured; the vision encoder sets the count, so treat 1,280 per megapixel as the 3B number.

| Picture | Megapixels | Tokens | Tokens per megapixel | Time to read (this Mac, 3B) |
|---|---|---|---|---|
| 640 x 400 | 0.256 | 324 | 1,266 | 0.67 s |
| 1280 x 800 | 1.024 | 1,336 | 1,305 | 2.55 s |
| 1441 x 901 (the cap) | 1.298 | 1,634 | 1,259 | 2.99 s |
| 1568 x 980 | 1.537 | 1,962 | 1,277 | 3.91 s |

About **1,280 tokens per megapixel**, linear. The 1,000 guess was low above 0.8 MP, so `TOKENS_PER_IMAGE` is now 1,300. A marked-up picture is capped at 1.3 MP and 1,568 px (`constants/annotate.constants.ts`): **at most about 1,650 tokens** and about **3 seconds** of reading with the 3B model. A bigger model reads slower per token (Qwen4 35B time not measured).
