# Plan: test Margin against other local models (C-118)

Maintainer, 2026-12-08: "we need to test our application with other models like kimi and deepseek … local only, with the memory requirements."

Margin has only run against Qwen4-35B-A3B. This finds what breaks on other models, on this Mac only; nothing leaves the machine.

## 1. What fits (48 GiB Mac)
The GPU can wire about 75% of RAM (about 36 GiB; check `sysctl iogpu.wired_limit_mb`). Weights plus KV cache plus buffers must fit, **with the live model stopped** above about 12 GB. KV numbers are estimates; the builder replaces them with GGUF metadata values.

| Model (quant) | Weights | Total (est., 32k ctx q8_0) | Fits beside live 35B (about 18 GB)? |
|---|---|---|---|
| DeepSeek-R1-Distill-Qwen-7B Q4_K_M | 4.7 GB | about 6.5 GB | yes |
| DeepSeek-R1-0528-Qwen3-8B Q4_K_M | 5.0 GB | about 8 GB | yes |
| DeepSeek-R1-Distill-Qwen-14B Q4_K_M | 9.0 GB | about 13.5 GB | yes, tight |
| DeepSeek-R1-Distill-Qwen-32B Q4_K_M | 19.9 GB | about 26 GB | **no** |
| Kimi-Dev-72B UD-IQ2_XXS | 25.7 GB | about 33 GB | **no**; shrink the context |
| Kimi-Dev-72B UD-IQ1_M | 24.0 GB | about 31 GB | **no**; poor quality at 1 bit |

Not tested (too big): Kimi K2/K2.5/K2.7/K3, DeepSeek V3/V4. Limits: R1 distills are Qwen/Llama models, so they test DeepSeek's reasoning style and tags, not its architecture; Kimi-Dev-72B is a Qwen2.5-72B code model, and at 1 to 2 bits a failure may be quant-limited (mark it so); hybrid-architecture cache behaviour (Qwen4) cannot be copied from a dense model.

## 2. Order
7B and 8B first (build the harness), then 14B, then 32B and 72B only with the live model stopped (Home, Systems, Chat model, Stop) and restarted after; the report says so.

## 3. The checks (same script per model)
Throwaway llama-server (ports 856x) and store; never `:8123`, `:8124` or `~/.margin`. Record free RAM (`vm_stat`) and `footprint <pid>` before and after load. Each check is pass, fail or quant-limited, with the evidence line.
- **Chat template:** accepted; roles and system message arrive.
- **Thinking:** reasoning split from the answer (`reasoning_content` vs inline `<think>`); none in titles, summaries or saved answers.
- **Effort switch:** sensible or hidden.
- **Tool calls:** well-formed for 5 real tools, right arguments, none invented, recovery when a call is emitted as plain text.
- **Streaming:** ends cleanly; `model_gate.py` cancel closes it.
- **Cache:** prefix reused on the second request; frozen tool list holds.
- **Context:** `fitToContext` uses the model's real context.
- **Jobs:** one scheduled job runs to the end. **Privacy:** private tool output stays redacted.
- **Speed and memory:** read and write t/s, peak memory.

## 4. Deliverables
1. `docs/plans/model-matrix-bench/`: script, per-model config, raw JSON results.
2. `docs/MODELS.md`: models tried, what works, settings needed, memory; linked from the README.
3. One fix PR per real Margin bug (hard-coded Qwen tag, context limit, tool-call parsing), RED test first, grouped by cause; a shared break gets one shared fix.

## 5. Risks
- Memory: the 72B can swap and freeze the Mac. Run it last, 8k context, stop on swap growth.
- Download: about 85 GB for all six; one at a time; disk about 176 GB free.
- Check each model's license before listing it. Each number is the median of 3.

## 6. Maintainer decisions (2026-12-08)
- **Keep the downloaded models** after testing; check disk before each download and tell the maintainer the running total.
- **72B:** not decided. Default: skip unless the 32B shows a clear need, then ask again before downloading.
