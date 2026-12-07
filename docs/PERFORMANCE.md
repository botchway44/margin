# Swap and slowness

Measurements of swap and of slow replies on the author's Mac, and what cleared them. Back to the [README](../README.md).

## Swap, and what actually clears it

Measured on this Mac (2026-12-05): swap was 5,028 of 6,144 MB while 86% of memory was free (`memory_pressure`). Stopping two forgotten `llama-server` processes (small summary models orphaned when I killed the store by hand; the store's cleanup is skipped by a plain `kill`) freed 1.9 GB of swap, and macOS then shrank its swap files from 6,144 to 4,096 MB. So: macOS manages swap itself and resizes the files; the "% full" is of the current files, not a limit; quitting the programs that hold swapped memory does free it (an earlier note here and in `status.sh` said only a restart does: wrong). What matters is free memory and swap activity. `./status.sh` now reports memory free %, lists orphaned `llama-server` processes, and names the biggest holders of pushed-out memory. The store now ends its summary model on `kill` and on a closed Terminal (`exit_on_signals`), and sweeps one left behind by a crash at startup (`summary-model.pid`); tested, with a control that reproduces the old leak.

## Why it got slow, and how to see it

The 45-minute replies happened with Safari holding about 33 GB across 165 web processes and swap nearly full. Closing Safari brought it back to about 61 tokens/s. `./status.sh` shows reclaimable memory, swap use and web process count, and `./run.sh` warns before starting if memory is short.
