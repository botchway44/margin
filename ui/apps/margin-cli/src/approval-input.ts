// The one place the person's answers come from: lines on the process's own stdin (the terminal, or a script that owns the process). Nothing the model wrote
// or any tool printed can reach this reader: it is built from the input stream the caller passed to margin-cli, and nothing else.
import { createInterface } from "node:readline";

export type Line = { kind: "line"; text: string } | { kind: "eof" } | { kind: "timeout" } | { kind: "aborted" };

export interface LineReader {
  /** The next line, or why there is none. `timeoutMs` null waits without limit. A line that arrives after a timeout stays for the next call. */
  next(timeoutMs: number | null, signal?: AbortSignal): Promise<Line>;
  /** Throws away every line already read and not yet taken; the number thrown away. A late answer to an earlier question must not answer the next one. */
  drain(): number;
  /** How many whole lines are waiting, not yet taken (the person typed ahead). */
  buffered(): number;
  close(): void;
}

interface Waiter {
  settle(line: Line): void;
}

/** Lines of `input`, one at a time, with an optional time limit and an abort. */
export function lineReader(input: NodeJS.ReadableStream): LineReader {
  const rl = createInterface({ crlfDelay: Infinity, input });
  const queue: string[] = [];
  const waiters: Waiter[] = [];
  let closed = false;

  rl.on("line", (text) => {
    const waiter = waiters.shift();

    if (waiter) waiter.settle({ kind: "line", text });
    else queue.push(text);
  });
  rl.on("close", () => {
    closed = true;

    for (const waiter of waiters.splice(0)) waiter.settle({ kind: "eof" });
  });

  return {
    close: () => rl.close(),
    buffered: () => queue.length,
    drain: () => queue.splice(0).length,
    next: (timeoutMs, signal) =>
      new Promise<Line>((done) => {
        const queued = queue.shift();

        if (queued !== undefined) return done({ kind: "line", text: queued });

        if (closed) return done({ kind: "eof" });

        if (signal?.aborted) return done({ kind: "aborted" });

        let timer: NodeJS.Timeout | undefined;
        const onAbort = (): void => waiter.settle({ kind: "aborted" });
        const waiter: Waiter = {
          settle: (line) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);

            const at = waiters.indexOf(waiter);

            if (at >= 0) waiters.splice(at, 1);

            done(line);
          },
        };

        waiters.push(waiter);
        signal?.addEventListener("abort", onAbort, { once: true });

        if (timeoutMs !== null) timer = setTimeout(() => waiter.settle({ kind: "timeout" }), timeoutMs);
      }),
  };
}
