# Model activity: the wait before the answer starts, and reading speed (C-316, issue #634)

## (a) Where the wait is recorded
Three sources were checked.
- `/slots` (sampled every 2 s): cannot give a per-request wait; a short request starts and ends between two samples.
- The chat's own request path: the store does not sit in it (the chat talks to llama-server directly), so it cannot time it.
- **llama-server's log, the `print_timing` line** `slot print_timing: id 0 | task 12 | prompt eval time = 182.31 ms / 46 tokens (...)`.
  One line per request, written when the request finishes, with exactly the two numbers wanted: the time spent reading the new prompt (the wait before the first token) and how many new tokens it read (tokens already in the cache are not counted).

Chosen: the log line. The store already owns `~/.margin/logs/llama-server.log` (run.sh keeps a copy; `sourcelog.py` lists it) but does not parse it. The lines carry only the server's uptime clock, not the date, so the recorder tails the file every 2 s alongside the existing sampler and stamps each new line with the store's clock when it is read (at most 2 s late). It starts at the END of the file (the old 13,800 lines have no date, so they are not guessed). It follows a truncated or replaced file. Only the line `prompt eval time = X ms / N tokens` is matched (the `eval time` line without "prompt" is writing, not waiting).

## (b) The recorder
`store/src/chatstore/model_waits.py`: `ModelWaits(log, path, clock)`. One line per request in `model-waits.log`: `time,new_tokens,wait_ms`. Numbers only, never text; the matched regex captures two numbers. No "kind": the log does not say whether a request was a chat send or a background job, so nothing is claimed; the card says "All model requests". 30 days, loaded at start, rewritten hourly with older rows dropped (temp file and atomic rename, like model-activity.log), capped at 200,000 rows. Per-request rows are not averaged on compaction, because the slowest request is the number wanted.

## (c) API
Sibling route `GET /api/model/waits?window=&end=` (same parameters and refusals as the activity route, `check_end`). `/api/model/activity` is unchanged. Answer: `{count, reading:{fastest, typical}, wait:{typical, slowest10, slowest:{ms,t,tokens}}, sizes:[{id,label,count,typical,slowest10,slowest}], window}`. Reading speed is tokens per second over requests of 20 or more new tokens (a tiny prompt gives a noisy speed). "Typical" is the median, "slowest 10%" the 90th percentile.

## (d) UI
In the big dialog, under the existing three cards: a second row of three cards (Fastest reading, Typical wait, Slowest wait with the time it happened) driven by the same range picker; plus a "Typical reading" and "Slowest 10%" figures inside the cards' small line. The split by prompt size is one button, "Wait by prompt size", that opens a list (five rows) only when picked. Empty: "No requests recorded yet".

## (e) Bad readings (owner addition)
In the owner's real log a few 2k to 8k token requests show waits of 700 to 1,900 s (the Mac slept or the model paused mid-request). Rules: the cards show the MEDIAN ("typical") and the 90th percentile ("slowest 10%"), never the average. Simplest flag, per request and independent of the size bucket: a wait over 10 s that read under 10 tokens a second is "paused or asleep". It is left out of typical, slowest 10% and the reading speed, but is still the "slowest" when it is the longest, with the note "paused or asleep" (the answer carries `slowest.paused` and a `paused` count), so nothing is hidden. If every request in the range is paused they are all used, so a number is still shown. Test: a fixture with a 1,900 s wait for a 5,000-token prompt (store unit test and the e2e).
