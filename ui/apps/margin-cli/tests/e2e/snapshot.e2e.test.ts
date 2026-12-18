// `stack --data-dir DIR --keep` and `snapshot` (slice S5): one fed store serves many runs. Each run starts its own store on a COPY of the snapshot.
import { existsSync, mkdtempSync, realpathSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MARKER } from "../../src/data-folder.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { run } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

let work: string;
let chat: ScriptedModel;
const started: Stack[] = [];

async function open(dir: string): Promise<{ stack: Stack; store: StoreClient }> {
  const stack = await startStack({ dataDir: dir, keep: true, modelUrl: chat.url });

  started.push(stack);

  const store = new StoreClient(stack.url);

  await store.identify();

  return { stack, store };
}

/**
 * What a run can see of a store, with the folders' own paths taken out. The notes a chat holds name the folder it was FED in (text written then), so the
 * source folder is taken out as well as the store's own: two arms hold the same text, and it says where the feed was made.
 */
async function state(store: StoreClient, convs: string[], folders: string[]): Promise<string> {
  const parts: string[] = [JSON.stringify(await store.call("/api/conversations")), JSON.stringify(await store.call("/api/workspaces"))];

  for (const conv of convs) parts.push(JSON.stringify(await store.notebook(`conv=${conv}&what=index`)), JSON.stringify(await store.notebook(`conv=${conv}&what=search&q=tea`)), JSON.stringify(await store.messagesOf([conv])));

  return folders.flatMap((dir) => [realpathSync(dir), dir]).reduce((text, dir) => text.split(dir).join("<DATA>"), parts.join("\n"));
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-snap-"));
  chat = await startScriptedModel();
}, 120000);

afterAll(async () => {
  for (const stack of started) await stack.stop();

  await chat?.close();
  rmSync(work, { force: true, recursive: true });
});

describe("stack --data-dir --keep and snapshot", () => {
  it("two stores started from one snapshot hold the same chats, projects, notebook and messages", async () => {
    const src = join(work, "fed");
    const fed = await open(src);
    const file = join(work, "turns.jsonl");

    writeFileSync(file, [{ content: "I like green tea", role: "user", timestamp: 1_710_000_000_000 }, { content: "Tea is nice.", role: "assistant", timestamp: 1_710_000_001_000 }, { content: "And I drink tea daily", role: "user", timestamp: 1_710_000_002_000 }, { content: "Good habit.", role: "assistant", timestamp: 1_710_000_003_000 }].map((l) => JSON.stringify(l)).join("\n"));

    for (const conv of ["feed-1", "feed-2"]) expect((await run(["ingest", "--store", fed.stack.url, "--conv", conv, "--file", file, "--window", "32768", "--workspace", "q1"])).code).toBe(0);

    const before = await state(fed.store, ["feed-1", "feed-2"], [src]);

    await fed.stack.stop();

    expect(existsSync(join(src, MARKER))).toBe(true);
    expect(existsSync(join(src, "chats.db"))).toBe(true); // kept after the stop

    const a = join(work, "arm-a");
    const b = join(work, "arm-b");
    const snap = await run(["snapshot", "--data-dir", src, "--to", a]);

    expect(snap.code).toBe(0);
    expect(snap.stderr).toBe("");
    expect((await run(["snapshot", "--data-dir", src, "--to", b])).code).toBe(0);
    expect(existsSync(join(a, "chats.db-wal"))).toBe(false);
    expect(existsSync(join(a, "chats.db-shm"))).toBe(false);

    const armA = await open(a);
    const armB = await open(b);
    const seenA = await state(armA.store, ["feed-1", "feed-2"], [src, a]);
    const seenB = await state(armB.store, ["feed-1", "feed-2"], [src, b]);

    expect(seenA).toBe(seenB);
    expect(seenA).toBe(before); // and both equal what the fed store held
    expect(seenA).toContain("I like green tea");
    expect((await armA.store.messagesOf(["feed-1"])).length).toBeGreaterThan(4);

    // the arms are separate: a write in one is not in the other, nor in the snapshot source
    await run(["ingest", "--store", armA.stack.url, "--conv", "only-a", "--file", file, "--window", "32768"]);
    expect(await armA.store.conversation("only-a")).not.toBeNull();
    expect(await armB.store.conversation("only-a")).toBeNull();
  }, 240000);

  it("refuses a snapshot while a store holds the folder, and leaves nothing behind", async () => {
    const src = join(work, "running");
    const { stack } = await open(src);
    const to = join(work, "refused");
    const ran = await run(["snapshot", "--data-dir", src, "--to", to]);

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("held by a running store");
    expect(existsSync(to)).toBe(false);

    // and a second store is not started on the same folder
    await expect(startStack({ dataDir: src, keep: true })).rejects.toThrow(/held by a running store/);
    await stack.stop();
    expect((await run(["snapshot", "--data-dir", src, "--to", to])).code).toBe(0);
  }, 120000);

  it("a store killed in the middle of writing leaves a snapshot that holds every write it had answered", async () => {
    const src = join(work, "killed");
    const { stack, store } = await open(src);
    const acked: string[] = [];
    const writing = (async (): Promise<void> => {
      for (let i = 0; i < 400; i++) {
        const id = `m-${i}`;

        await store.putRows("messages", [{ content: `row ${i}`, convId: "kill-c", id, parent: null, role: "user", timestamp: 1_710_000_000_000 + i, type: "text" }]);
        acked.push(id);
      }
    })().catch(() => undefined); // the store dies under it

    while (acked.length < 30) await new Promise<void>((done) => setTimeout(done, 5));

    const pid = Number(readFileSync(join(src, "watcher", "store.pid"), "utf8"));

    process.kill(pid, "SIGKILL");
    await writing;

    const walSize = existsSync(join(src, "chats.db-wal")) ? statSync(join(src, "chats.db-wal")).size : 0;

    expect(walSize).toBeGreaterThan(0); // the writes are in the log, not yet in chats.db: this is the case a plain copy of chats.db would lose
    await stack.stop();

    const to = join(work, "from-killed");
    const ran = await run(["snapshot", "--data-dir", src, "--to", to]);

    expect(ran.code).toBe(0);
    expect(existsSync(join(to, "chats.db-wal"))).toBe(false);

    const arm = await open(to);
    const have = new Set((await arm.store.queryRows("messages", "convId", "eq", "kill-c")).map((row) => row.id));

    expect(acked.length).toBeGreaterThanOrEqual(30);
    expect(acked.filter((id) => !have.has(id))).toEqual([]);
  }, 240000);

  it("`stack --data-dir DIR --keep` keeps the folder after it stops, and without --keep removes it", async () => {
    const kept = join(work, "kept");
    const gone = join(work, "gone");

    expect((await run(["stack", "--data-dir", kept, "--keep"])).code).toBe(0);
    expect(existsSync(join(kept, MARKER))).toBe(true);
    expect((await run(["stack", "--data-dir", gone])).code).toBe(0);
    expect(existsSync(gone)).toBe(false);

    // a folder a --keep run kept is only reused by a run without --keep: it is not the stack's to remove
    expect((await run(["stack", "--data-dir", kept])).code).toBe(0);
    expect(existsSync(join(kept, MARKER))).toBe(true);
  }, 120000);
});
