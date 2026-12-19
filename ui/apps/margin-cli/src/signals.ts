// SIGINT and SIGTERM, as the bin wires them: an abort signal for a command that can stop in the middle (`ask`: the harness stops, the cleanup runs, the
// shell's folder is closed and its commands stopped) and a promise for the ones that wait (`stack`). Each signal is taken once: a second one falls back to the
// default, so a stuck cleanup can still be ended by hand.
export interface SignalSource {
  once(signal: NodeJS.Signals, handler: () => void): unknown;
}

export function abortOnSignals(source: SignalSource): { signal: AbortSignal; stopped: Promise<void> } {
  const controller = new AbortController();
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];
  const stopped = new Promise<void>((done) => {
    for (const name of signals) {
      source.once(name, () => {
        controller.abort();
        done();
      });
    }
  });

  return { signal: controller.signal, stopped };
}
