// The one reader that owns a terminal's input. The approval prompt and the chat REPL both read through ONE instance, so a line typed while a model turn runs
// stays in the buffer (never taken as an approval) and each approval prompt drops anything typed ahead first.
import { lineReader, type Line, type LineReader as ReaderCore } from "./approval-input.js";

export class LineReader implements ReaderCore {
  private readonly core: ReaderCore;
  private readonly write: ((text: string) => void) | undefined;

  constructor(input: NodeJS.ReadableStream, write?: (text: string) => void) {
    this.core = lineReader(input);
    this.write = write;
  }

  /** The next typed line (the prompt is written first), or null at end of input, or when `signal` aborts. */
  async readLine(prompt?: string, signal?: AbortSignal): Promise<string | null> {
    if (prompt !== undefined) this.write?.(prompt);

    const line = await this.core.next(null, signal);

    return line.kind === "line" ? line.text : null;
  }

  /** Throws away lines typed ahead; the number thrown away. */
  dropBuffered(): number {
    return this.core.drain();
  }

  /** Lines typed ahead and not yet taken. */
  buffered(): number {
    return this.core.buffered();
  }

  next(timeoutMs: number | null, signal?: AbortSignal): Promise<Line> {
    return this.core.next(timeoutMs, signal);
  }

  drain(): number {
    return this.dropBuffered();
  }

  close(): void {
    this.core.close();
  }
}
