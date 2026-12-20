// SIGINT, SIGTERM and SIGHUP (the one a closed terminal window sends), as the bin wires them: an abort signal for a command that can stop in the middle (`ask`: the
// harness stops, the cleanup runs, the shell's folder is closed and its commands stopped) and a promise for the ones that wait (`stack`).
//
// A handler is NEVER removed. Ink's signal-exit (and node's default) end the process the moment no other listener is left for the signal, which is the moment a
// one-shot handler has removed itself: the process died before the `finally` that stops the stack's store, and the store was left holding the data folder. So the
// first signal starts the cleanup, the handlers stay until the process is gone, and only a SECOND signal ends the process at once (a stuck cleanup can still be
// ended by hand), with the exit code a shell shows for a process ended by that signal.
export interface SignalSource {
  on(signal: NodeJS.Signals, handler: () => void): void;
}

const NUMBERS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };

export function abortOnSignals(source: SignalSource, exit: (code: number) => void = (code) => process.exit(code)): { signal: AbortSignal; stopped: Promise<void> } {
  const controller = new AbortController();
  const names: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  const stopped = new Promise<void>((done) => {
    for (const name of names) {
      source.on(name, () => {
        if (controller.signal.aborted) return exit(128 + (NUMBERS[name] ?? 0));

        controller.abort();
        done();
      });
    }
  });

  return { signal: controller.signal, stopped };
}
