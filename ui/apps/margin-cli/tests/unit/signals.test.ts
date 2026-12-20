import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { abortOnSignals } from "../../src/signals.js";

describe("the bin's signals", () => {
  it("SIGINT, SIGTERM and SIGHUP each abort the signal and release the wait; nothing before them does", async () => {
    for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      const source = new EventEmitter();
      const { signal, stopped } = abortOnSignals(source, () => undefined);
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

  it("the handlers stay installed after the first signal: nothing is left for signal-exit or the default to act on while the cleanup runs", () => {
    const source = new EventEmitter();

    abortOnSignals(source, () => undefined);
    source.emit("SIGTERM");

    for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) expect(source.listenerCount(name)).toBe(1);
  });

  it("the first signal does not end the process; a second one does, with the code a shell shows for it", () => {
    const cases: [string, number][] = [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]];

    for (const [name, code] of cases) {
      const source = new EventEmitter();
      const exits: number[] = [];

      abortOnSignals(source, (value) => void exits.push(value));
      source.emit(name);
      expect(exits).toEqual([]);
      source.emit(name);
      expect(exits).toEqual([code]);
    }
  });

  it("a second signal of another kind also ends the process", () => {
    const source = new EventEmitter();
    const exits: number[] = [];

    abortOnSignals(source, (value) => void exits.push(value));
    source.emit("SIGHUP");
    source.emit("SIGTERM");
    expect(exits).toEqual([143]);
  });
});
