# Swap and slowness

Measurements of swap and of slow replies on the author's Mac, and what fixed them.

Back to the [README](../README.md) or the [docs index](README.md).

## Swap, and what really clears it

Measured on this Mac (2026-12-05): swap was 5,028 of 6,144 MB, while 86% of memory was free (`memory_pressure`).

- Two forgotten `llama-server` processes were still running. They were small summary models, left behind when I killed the store by hand. (A plain `kill` skips the store's cleanup.)
- Stopping them freed 1.9 GB of swap. Then macOS shrank its swap files from 6,144 to 4,096 MB.

What this tells us:

- macOS manages swap itself and resizes the files. The "% full" is about the current files. It is not a limit.
- Quitting the programs that hold swapped memory does free it. An earlier note here, and in `status.sh`, said only a restart does. That was wrong.
- What matters is free memory and swap activity.

What we changed:

- `./status.sh` now reports free memory in %, lists orphaned `llama-server` processes, and names the biggest holders of pushed-out memory.
- The store now ends its summary model on `kill` and when Terminal is closed (`exit_on_signals`).
- At startup, the store also cleans up a summary model left behind by a crash (`summary-model.pid`).
- This is tested, with a control that reproduces the old leak.

## Why it got slow, and how to see it

The 45-minute replies happened while Safari held about 33 GB across 165 web processes, and swap was nearly full. Closing Safari brought the speed back to about 61 tokens/s.

- `./status.sh` shows reclaimable memory, swap use and the number of web processes.
- `./run.sh` warns you before it starts if memory is short.

## Model settings

`run.sh` passes four speed settings to llama-server. They are measured, not guessed: the benchmark scripts are in `docs/plans/gpu-offload-bench/` and the plan is `docs/plans/gpu-offload.md`. They are read from `~/.margin/server.env` (keys `UBATCH`, `DRAFT_N`, `CACHE_RAM`, `CHECKPOINT_STEP`), with no field in the Configure dialog. They apply when the model is restarted (Home > Systems > Chat model > Restart).

| Setting | Default | Why |
|---|---|---|
| `UBATCH` (`-b` and `-ub`) | 2048 | reads a long prompt about 15% faster |
| `DRAFT_N` (drafter guesses ahead) | 2 | writes about 19% faster, wastes about 40% fewer guesses |
| `CACHE_RAM` (`--cache-ram`, MiB) | 8192 | keeps each chat's state, so a job or a title in between does not make the next turn re-read the whole chat (0.55 s against 11.4 s) |
| `CHECKPOINT_STEP` (`-cms`) | 2048 | Qwen4 can only rewind to a saved point, so more points mean a smaller re-read after a change in the middle |

Measured on the real model (Qwen4-35B-A3B Q4_K_M with the MTP drafter, one slot, a 10k-token prompt, then a 400-token answer):

| Setting | Prompt read | Writing |
|---|---|---|
| Before (`-ub 512`, drafter 3) | 881-925 tokens/s | 62-64 tokens/s |
| `-ub 2048 -b 2048` | 1,004 | 62.5 |
| Drafter 2 | 958 | 70 |
| Both | 1,059 | 74 |
| Drafter off | 1,043 | 53 |
| `--n-cpu-moe 40` (experts on the CPU) | 232 | 37 |

There is no `--n-cpu-moe`. Apple Silicon has one shared memory, so putting experts on the CPU saves no space and only moves the work to a slower unit (4x slower reading, 40% slower writing). The small summary model (`ondemand.py`) has its own flags; they are handled in a later step of the plan.

## Summary model: GPU by default, CPU as an option

The small summary model (gemma-4-E4B, loaded on demand) runs with all layers on the GPU (`-ngl 99`). Measured on 2026-12-08 (throwaway servers, same model and flags): a page summary of 3.2k tokens and a 300-token answer took 13.6 s on the GPU (prompt 2.7 s, 27.6 tokens/s) and 150 s on the CPU (prompt 20.6 s, about 2.3 tokens/s). A 12.9k-token page took 20.6 s on the GPU. The CPU is far over the 30 s bar, so it stays on the GPU.

For a machine whose GPU memory is short, set `MARGIN_SUMMARY_GPU_LAYERS=0` in the environment of the chat store (a whole number, 0 = CPU). A bad value is ignored and falls back to 99. It takes effect the next time the summary model loads.

## Summary model: thinking and the token limit (C-17)

The small model thinks before it writes. llama-server returns that thinking in `reasoning_content`, and it counts against `max_tokens`, so a limit that is too small leaves the answer empty (`finish_reason: "length"`). Turning the thinking off (`enable_thinking: false`) made it answer "no conversation provided" on a 24k-token chat, so it stays on and the fixed limit (4096) leaves room for it.

We tried deriving the limit from the input size (a quarter of it, between 4096 and 8192). The measurements (`store/tests/evals/summary_eval.py`, real model) showed no gain in how often the summary finished, and fact survival was worse at 30 and 40 turn pairs, so the limit stays fixed.

A reply that is cut off or empty is retried ONCE on the small model with a stricter "be brief" instruction. Only after that does the store answer 502 and the chat page may use the chat model. The log says which path ran (`summary path=small-ok`, `small-retry` or `fallback`, with running counts), and `/api/summarize` returns it as `path`. The store reads the answer as a stream and closes the call when the page hangs up or a summary the person asked for needs the small model (`summary_call.py`, `small_lane.py`).

## What a picture costs (marked pictures, measured 2026-12-09)

The Ask pill sends a marked picture in the chat message. The app used to guess 1,000 tokens per picture (`TOKENS_PER_IMAGE`, which drives compaction). I measured it.

How: a throwaway `llama-server` on port 8561 (not the live model, not `~/.margin`), the vision file loaded, one user message with a picture, `prompt_tokens` read from the usage block with the text-only cost (23 tokens) taken off, `cache_prompt` off, three runs, last one timed. Script: the measurement is repeatable with any model that has an `mmproj*.gguf`.

Model: **Qwen2.5-VL-3B Q4_K_M with its Q8_0 mmproj, NOT the Qwen4 35B model.** The big model needs about 33 GB and two other `llama-server` processes were already holding memory, so I used the small one the plan names as the fallback. The Qwen4 number is not measured. The vision encoder is what sets the count, so treat 1,280 per megapixel as the 3B number.

| Picture | Megapixels | Tokens for the picture | Tokens per megapixel | Time to read it (this Mac, 3B) |
|---|---|---|---|---|
| 640 x 400 | 0.256 | 324 | 1,266 | 0.67 s |
| 1280 x 800 | 1.024 | 1,336 | 1,305 | 2.55 s |
| 1441 x 901 (the cap) | 1.298 | 1,634 | 1,259 | 2.99 s |
| 1568 x 980 | 1.537 | 1,962 | 1,277 | 3.91 s |

What it means:

- About **1,280 tokens per megapixel**, linear in the area. The old 1,000 guess was low for anything over 0.8 MP. `TOKENS_PER_IMAGE` is now 1,300.
- A marked-up picture is capped at 1.3 MP and 1,568 px on its longest side (`constants/annotate.constants.ts`), so it costs **at most about 1,650 tokens** and about **3 seconds** of reading on this Mac with the 3B model.
- A bigger model reads slower per token. Time for the Qwen4 35B model is not measured.
