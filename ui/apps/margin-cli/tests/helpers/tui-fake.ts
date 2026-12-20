// A fake `chat` for the interactive screen: the turn is a script that writes event lines and may ask for a shell approval through the REAL gate and the REAL
// tty responder, reading its answer from whatever reader the screen gives it (the screen's key reader).
import type { ChatDeps } from "../../src/chat.js";
import type { LineReader } from "../../src/approval-input.js";
import { ApprovalGate, ttyResponder } from "../../src/approval.js";
import { Flags } from "../../src/args.js";
import type { CliDeps } from "../../src/cli.js";
import { jsonLines, type EventSink } from "../../src/events.js";

export interface TurnApi {
  argv: string[];
  /** one event line, as `ask` prints it */
  emit(event: object): void;
  /** the real gate, wired to the screen's reader like `ask` wires it */
  gate: ApprovalGate;
  sink: EventSink;
  reader: LineReader;
  signal: AbortSignal;
  err(text: string): void;
}

export const tick = (ms = 15): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function flagsOf(values: Record<string, string | number | boolean> = {}): Flags {
  return new Flags(new Map(Object.entries(values)));
}

export function fakeChat(script: (api: TurnApi) => Promise<number>, flags: Flags = flagsOf()): { chat: ChatDeps; argvs: string[][]; written: string[] } {
  const argvs: string[][] = [];
  const written: string[] = [];
  const deps: CliDeps = { err: () => undefined, out: () => undefined, untilStopped: async () => undefined };
  const chat: ChatDeps = {
    deps,
    flags,
    runTurn: async () => 1,
    runTurnWith: async (argv, out, reader, err, signal) => {
      argvs.push(argv);

      const sink = jsonLines(out);
      const gate = new ApprovalGate("ask", ttyResponder(reader, err, null), sink);

      return script({ argv, emit: (event) => out(`${JSON.stringify(event)}\n`), err, gate, reader, signal, sink });
    },
    storeUrl: "http://127.0.0.1:1",
    write: (text) => void written.push(text),
  };

  return { argvs, chat, written };
}
