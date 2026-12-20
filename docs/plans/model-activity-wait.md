# Model activity: the wait before the answer starts, and reading speed (C-316, issue #634)

## (a) Where the wait is recorded
`/slots` sampling cannot give a per-request wait, and the store is not in the chat's request path. **Chosen: llama-server's `print_timing` log line** (`prompt eval time = X ms / N tokens`), one per request: time reading the new prompt and new tokens read (cached ones not counted). The store owns `~/.margin/logs/llama-server.log` but did not parse it. Lines carry only server uptime, so the recorder tails the file every 2 s and stamps lines with the store's clock (at most 2 s late). It starts at the END of the file, follows a truncated or replaced file, and matches only the "prompt eval time" line.

## (b) The recorder
`store/src/chatstore/model_waits.py` (`ModelWaits`). One row per request in `model-waits.log`: `time,new_tokens,wait_ms`. Numbers only, never text. No "kind" (the log does not say chat vs background), so the card says "All model requests". 30 days, rewritten hourly (temp file, atomic rename), capped at 200,000 rows; rows are never averaged (the slowest is wanted).

## (c) API
`GET /api/model/waits?window=&end=` (same parameters and refusals as the activity route). Answer: `{count, reading:{fastest, typical}, wait:{typical, slowest10, slowest:{ms,t,tokens}}, sizes:[...], window}`. Reading speed counts only requests of 20 or more new tokens. "Typical" = median, "slowest 10%" = 90th percentile.

## (d) UI
On `/systems/activity` (was a dialog until C-390): a second row of three cards (Fastest reading, Typical wait, Slowest wait) on the same range picker. The split by prompt size is one button, "Wait by prompt size", opening a five-row list only when picked. Empty: "No requests recorded yet".

## (e) Bad readings (owner addition)
Some 2k to 8k token requests in the real log show waits of 700 to 1,900 s (Mac asleep or model paused). Cards show median and 90th percentile, never the average. A wait over 10 s that read under 10 tokens a second is "paused or asleep": left out of typical, slowest 10% and reading speed, but still shown as "slowest" when longest, with that note (`slowest.paused`, a `paused` count). If every request is paused, all are used.

## (f) The wait for the FIRST WORD (owner correction)
Prompt eval is only reading, so the main number is the wait from the request leaving the page to the first visible word, for chat sends only.
- The page times it (`utils/wait-probe.ts`, in `ChatService.sendMessage`, first `reasoning_content` or `content` delta; llama's log has no first-token time) and reports to `POST /api/model/waits` (`model_first_word.py`, `model-first-word.log`: time, kind, new tokens, ms to first thinking token (-1 none), ms to first word, total ms, tokens written; 30 days, never text).
- **Kind** (`waitKind`): `send` (incl. an agent run's first call), `tool-step`, `compaction`, `continue`, else `other`. Background jobs run in the store, so appear only in the log-based numbers.
- **Start** is when `sendMessage` is entered, not the key press.
- **Not done, on purpose:** no backfill of old chats (stored timings have only prompt and decode times; nothing inferred from `predicted_ms`); no per-message schema change.
- **Cards:** "Wait for the first word" (median, slowest 10%), "Fastest first word", "Slowest first word"; the smaller "Reading the new text, every request" card keeps prompt-eval numbers. The pause rule applies to both.
- **Graph:** chip "Wait for the first word" (off by default) swaps the two speed lines for one dot per chat send (`WaitChart.svelte`; the chart has one scale, tok/s). Paused sends are faint rings pinned to the top.
- **For C-317:** `waitNumbers()` in `utils/model-waits.ts` returns the labelled values as plain words.
- **Chat footer** speed is llama's tokens over decode time; only tooltips were reworded.
