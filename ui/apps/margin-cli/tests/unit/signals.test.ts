import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { abortOnSignals } from "../../src/signals.js";

describe("the bin's signals", () => {
  it("SIGINT and SIGTERM each abort the signal and release the wait; nothing before them does", async () => {
    for (const name of ["SIGINT", "SIGTERM"]) {
      const source = new EventEmitter();
      const { signal, stopped } = abortOnSignals(source);
      let released = false;

      void stopped.then(() => void (released = true));
      await Promise.resolve();
      expect(signal.aborted).toBe(false);
      expect(released).toBe(false);
      source.emit(name);
      await stopped;
      expect(signal.aborted).toBe(true);
      expect(released).toBe(true);
    }
  });

  it("each signal is taken once: a second one is left to the default", () => {
    const source = new EventEmitter();

    abortOnSignals(source);
    source.emit("SIGINT");
    expect(source.listenerCount("SIGINT")).toBe(0);
  });
});
