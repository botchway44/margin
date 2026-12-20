// The reader the shell approval of an interactive turn reads its answer from. It is the same `LineReader` shape the typed prompt uses (`approval-input.ts`), so
// `ask` and the approval gate are unchanged, but its only source is `press`, and `press` is called from ONE place: the keyboard handler of the screen, for a
// real keypress on the process's own stdin. An event, a model message or a tool result has no way to reach it.
// A key pressed while nothing is waiting is dropped, never kept for the next question (the "dropBuffered" rule: a late `y` must not answer a later command).
import type { Line, LineReader } from "../approval-input.js";

interface Waiter {
  settle(line: Line): void;
}

export class KeyReader implements LineReader {
  private waiter: Waiter | null = null;

  /** Gives `text` to the question that is waiting; false (and the key is lost) when none is. */
  press(text: string): boolean {
    const waiter = this.waiter;

    if (waiter === null) return false;

    waiter.settle({ kind: "line", text });

    return true;
  }

  waiting(): boolean {
    return this.waiter !== null;
  }

  next(timeoutMs: number | null, signal?: AbortSignal): Promise<Line> {
    return new Promise<Line>((done) => {
      if (signal?.aborted) return done({ kind: "aborted" });

      let timer: NodeJS.Timeout | undefined;
      const onAbort = (): void => waiter.settle({ kind: "aborted" });
      const waiter: Waiter = {
        settle: (line) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);

          if (this.waiter === waiter) this.waiter = null;

          done(line);
        },
      };

      this.waiter = waiter;
      signal?.addEventListener("abort", onAbort, { once: true });

      if (timeoutMs !== null) timer = setTimeout(() => waiter.settle({ kind: "timeout" }), timeoutMs);
    });
  }

  /** Nothing is ever kept, so there is nothing to throw away. */
  drain(): number {
    return 0;
  }

  buffered(): number {
    return 0;
  }

  close(): void {
    this.waiter?.settle({ kind: "eof" });
  }
}
