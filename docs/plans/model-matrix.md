# Plan: test Margin against other local models (C-118)

Maintainer, 2026-12-08: "we need to test our application with other models like kimi and deepseek … local only, with the memory requirements."

Margin has only ever been run against Qwen4-35B-A3B. This plan finds what breaks on other models, on this Mac only. No chats, tool results or keys leave the machine. Nothing here calls an online service.

## 1. What fits (48 GiB Mac)

macOS lets the GPU wire only part of RAM (usually about 75%, about 36 GiB here; check `sysctl iogpu.wired_limit_mb`, 0 means the default). Weights plus KV cache plus compute buffers must fit under that, **with the live model stopped** for anything above about 12 GB.

File sizes are measured from the Hugging Face listings (unsloth GGUFs). KV cache numbers are **estimates** from the usual layer and head counts of these Qwen-based models. The builder must read the real values from each GGUF's metadata (`llama-server` prints them at load) and replace them in the table.

| Model (quant) | Weights | KV cache at 32k ctx, q8_0 (est.) | Total (est.) | Fits beside the live 35B (about 18 GB)? |
|---|---|---|---|---|
| DeepSeek-R1-Distill-Qwen-7B Q4_K_M | 4.7 GB | about 1 GB | about 6.5 GB | yes |
| DeepSeek-R1-0528-Qwen3-8B Q4_K_M | 5.0 GB | about 2.5 GB | about 8 GB | yes |
| DeepSeek-R1-Distill-Qwen-14B Q4_K_M | 9.0 GB | about 3.4 GB | about 13.5 GB | yes, tight |
| DeepSeek-R1-Distill-Qwen-32B Q4_K_M | 19.9 GB | about 4.5 GB | about 26 GB | **no**, stop the live model |
| Kimi-Dev-72B UD-IQ2_XXS | 25.7 GB | about 5.7 GB | about 33 GB | **no**; near the GPU limit, shrink the context |
| Kimi-Dev-72B UD-IQ1_M | 24.0 GB | about 5.7 GB | about 31 GB | **no**; same, quality is poor at 1 bit |

Not tested, because they cannot run here: Kimi K2/K2.5/K2.7/K3 and DeepSeek V3/V4 (hundreds of GB to over 1 TB).

Honest limits:
- The R1 distills are Qwen/Llama models taught by DeepSeek. They test DeepSeek's reasoning style and tags, not the DeepSeek architecture.
- Kimi-Dev-72B is a Qwen2.5-72B code model, not Kimi K2. At 1–2 bits its quality is low, so a failure may be the squeeze, not the model. Mark such results "quant-limited".
- Hybrid-architecture cache behaviour (Qwen4) cannot be copied from a dense model. Say so beside any cache number.

## 2. Order (small to large)

1. 7B and 8B first (fast, safe), to build the harness.
2. 14B beside the live model.
3. 32B and 72B only with the live model stopped through Home, Systems, Chat model, Stop, and restarted afterwards. The builder says in its report that it did this.

## 3. The checks (same script for every model)

Run through a throwaway llama-server (ports 856x) and a throwaway store and data dir. Never `:8123`, `:8124` or `~/.margin`. Check free RAM (`vm_stat`) and `llama-server` memory (`footprint <pid>`) before and after loading, and write both into the report.

| Area | What we check | Where Margin depends on it |
|---|---|---|
| Chat template | the server accepts the template; roles and the system message arrive | `run.sh`, `desktop/services/controller.js` |
| Thinking | reasoning text is split from the answer: `reasoning_content` vs inline `<think>…</think>`; no thinking text in titles, summaries or saved answers | chat UI, `summarize.py`, titles |
| Effort switch | the effort control does something sensible or is hidden | `chat.service.ts` |
| Tool calls | well-formed calls for 5 real tools; right arguments; no call invented; recovery when the model emits a call as plain text | `chat_tools.py`, `agent_run.py:259`, `toolcalls.py` |
| Streaming | stream ends cleanly; the cancel from `model_gate.py` closes it | PR #59 |
| Cache | prefix is reused on the second request (`cache_n` / prompt tokens read); the frozen tool list holds | PR #58 |
| Context | `fitToContext` limit uses the model's real context, not a Qwen number | `utils/context-fit.ts` |
| Jobs | one scheduled job runs to the end and stops | `agent_run.py` |
| Privacy | private tool output stays redacted | `privacy.py` |
| Speed and memory | prompt reading and writing t/s, peak memory | `docs/PERFORMANCE.md` |

Each check records pass, fail or quant-limited, with the evidence line.

## 4. Deliverables

1. `docs/plans/model-matrix-bench/`: the script, a per-model config (`BENCH_MODEL` style), and raw results (JSON).
2. `docs/MODELS.md`: a table of models tried, what works, what needs a setting, and the memory each takes. The README links to it.
3. One fix PR per real Margin bug found (for example, a hard-coded Qwen tag, the context limit or tool-call parsing), each with a test written failing first. Group them by cause, not by model.
4. Shared fix first: if two models break the same way, one shared function fixes both.

## 5. Risks

- **Memory pressure.** The 72B can push the Mac into swap and freeze it. Run it last, shrink the context to 8k first, stop on any swap growth.
- **Download size.** About 85 GB if all six files are fetched. Download one at a time and delete each after its run unless the maintainer keeps it. Disk has about 176 GB free.
- **License.** Check each model's license before adding it to any docs list or default.
- **Noise.** Each number is the median of 3 on a shared Mac.

## 6. Maintainer decisions (2026-12-08)

- **Keep the downloaded models** after testing (do not delete them). Disk had about 176 GB free; check it before each download and tell the maintainer the running total.
- **72B:** not decided. Default: skip it unless the 32B shows a clear need, then ask the maintainer again before downloading.
