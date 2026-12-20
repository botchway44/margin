// The reader the shell approval of an interactive turn reads its answer from. It is the same `LineReader` shape the typed prompt uses (`approval-input.ts`), so
// `ask` and the approval gate are unchanged, but its only source is `press`, and `press` is called from ONE place: the keyboard handler of the screen, for a
// real keypress on the process's own stdin. An event, a model message or a tool result has no way to reach it.
// A key pressed while nothing is waiting is dropped, never kept for the next question (the "dropBuffered" rule: a late `y` must not answer a later command).
import type { Line, LineReader } from "../approval-input.js";

interface Waiter {
  /** the question this waiter answers, as the screen told the reader when the request came (null: it was not told) */
  id: number | null;
  settle(line: Line): void;
}

export class KeyReader implements LineReader {
  private waiter: Waiter | null = null;
  private expected: number | null = null;

  /** The screen saw the request for question `id`: the next waiter belongs to it. */
  expect(id: number): void {
    this.expected = id;
  }

  /**
   * Gives `text` to the question that is waiting, when it is question `id`, the one the key was armed for. A key for another question refuses the one that
   * waits (an answer is never carried over to a different command); false when nothing was delivered.
   */
  press(text: string, id: number): boolean {
    const waiter = this.waiter;

    if (waiter === null) return false;

    if (waiter.id !== id) {
      waiter.settle({ kind: "line", text: "n" });

      return false;
    }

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
        id: this.expected,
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
