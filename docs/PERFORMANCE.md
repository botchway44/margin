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
