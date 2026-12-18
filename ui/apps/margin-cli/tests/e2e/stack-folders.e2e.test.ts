// What `stack` removes when it stops, and what it says when the store does not start. The checkout it is pointed at has no store in it, so the store
// process exits at once: no store, model or port is needed, and the stop that follows a failed start is the stop under test.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MARKER } from "../../src/data-folder.js";
import { startStack } from "../../src/stack.js";

let work: string;
let repo: string;
let tmpBefore: string | undefined;
let stackTmp: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-folders-"));
  repo = join(work, "repo");
  stackTmp = join(work, "tmp");
  mkdirSync(join(repo, "store"), { recursive: true });
  mkdirSync(stackTmp);
  tmpBefore = process.env.TMPDIR;
  process.env.TMPDIR = stackTmp; // every folder a stack makes for itself is made here, so what it leaves behind can be counted
});

afterAll(() => {
  if (tmpBefore === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = tmpBefore;

  rmSync(work, { force: true, recursive: true });
});

const fails = (options: { dataDir: string; keep?: boolean }): Promise<string> =>
  startStack({ ...options, repoRoot: repo, timeoutMs: 20000 }).then(
    () => {
      throw new Error("the stack started");
    },
    (error: Error) => error.message,
  );

describe("what a stack removes when it stops", () => {
  it("a data folder that was already there (a kept, fed one) is left in place without --keep", async () => {
    const kept = join(work, "kept");

    mkdirSync(kept);
    writeFileSync(join(kept, MARKER), "margin-cli data folder\n");
    writeFileSync(join(kept, "chats.db"), "fed");
    await fails({ dataDir: kept });

    expect(existsSync(join(kept, "chats.db"))).toBe(true);
    expect(existsSync(join(kept, MARKER))).toBe(true);
  }, 60000);

  it("a data folder the stack made itself is removed without --keep", async () => {
    const mine = join(work, "mine");

    await fails({ dataDir: mine });

    expect(existsSync(mine)).toBe(false);
  }, 60000);

  it("with --keep nothing is left in the temp folder", async () => {
    await fails({ dataDir: join(work, "kept-new"), keep: true });

    expect(readdirSync(stackTmp)).toEqual([]);
    expect(existsSync(join(work, "kept-new", "logs", "store.log"))).toBe(true);
  }, 60000);

  it("with --keep a failed start points at the kept log, not at a removed folder", async () => {
    const kept = join(work, "kept-msg");
    const message = await fails({ dataDir: kept, keep: true });

    expect(message).toContain(join(kept, "logs", "store.log"));
    expect(message).not.toContain("now removed");
  }, 60000);

  it("without --keep a failed start says its log was removed with the stack folder", async () => {
    expect(await fails({ dataDir: join(work, "gone-new") })).toContain("now removed");
  }, 60000);
});
