// How the picker is started and taken down: on the terminal's alternate screen (Ink's option), and unmounted on every way out of the run, so the
// screen is left again after a quit, a stop signal and an error.
import { describe, expect, it } from "vitest";
import { runChatsScreen, type Draw } from "../../src/chats/run.js";
import { ChatsReader } from "../../src/chats/reader.js";
import type { CliDeps } from "../../src/cli.js";
import { fakeChatsFetch, manyChats } from "../helpers/chats-fake.js";

/** a stand-in for Ink's render: records its options and when it was unmounted; the test decides how the run ends */
function stub() {
  const seen: { alternateScreen: boolean | undefined; unmounts: number } = { alternateScreen: undefined, unmounts: 0 };
  let finish: (error?: Error) => void = () => undefined;
  const exited = new Promise<void>((resolve, reject) => {
    finish = (error) => (error === undefined ? resolve() : reject(error));
  });
  const draw: Draw = (_tree, options) => {
    seen.alternateScreen = options.alternateScreen;

    return { unmount: () => void seen.unmounts++, waitUntilExit: () => exited };
  };

  return { draw, finish, seen };
}

function deps(signal: AbortSignal): CliDeps {
  return { err: () => undefined, out: () => undefined, signal, stdin: process.stdin, stdout: process.stdout, untilStopped: () => Promise.resolve() };
}

const reader = (): ChatsReader => new ChatsReader("http://127.0.0.1:41999", fakeChatsFetch({ chats: manyChats(2) }).fetch);

describe("the alternate screen", () => {
  it("is asked for, and the screen is taken down when the run ends", async () => {
    const s = stub();
    const run = runChatsScreen(reader(), deps(new AbortController().signal), s.draw);

    s.finish();
    expect(await run).toBe(0);
    expect(s.seen.alternateScreen).toBe(true);
    expect(s.seen.unmounts).toBe(1);
  });

  it("is taken down when the process is told to stop (the abort signal the bin raises on SIGTERM)", async () => {
    const s = stub();
    const abort = new AbortController();
    const run = runChatsScreen(reader(), deps(abort.signal), s.draw);

    abort.abort();
    s.finish();
    expect(await run).toBe(0);
    expect(s.seen.unmounts).toBe(1);
  });

  it("is taken down when drawing fails, and the failure is not swallowed", async () => {
    const s = stub();
    const run = runChatsScreen(reader(), deps(new AbortController().signal), s.draw);

    s.finish(new Error("boom"));
    await expect(run).rejects.toThrow("boom");
    expect(s.seen.unmounts).toBe(1);
  });
});
