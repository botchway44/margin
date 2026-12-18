// The opened folder is set, read back and compared; the cleanup stops running commands and closes the folder, and runAsk does it even when the run throws.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runAsk, type AskDeps } from "../../src/ask.js";
import { collector } from "../../src/events.js";
import { cleanupShell, openShellFolder } from "../../src/shell-run.js";
import { StoreClient } from "../../src/store-client.js";
import { builderDouble } from "../helpers/builder-double.js";
import { fakeStore, type Answer, type FakeStore, type Seen } from "../helpers/fake-store.js";

let store: FakeStore | undefined;
let work: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-shell-run-"));
  mkdirSync(join(work, "proj"));
});

afterAll(() => rmSync(work, { force: true, recursive: true }));

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const TOKEN: Answer = { body: { token: "t" } };

/** a store that keeps one opened folder, as the real one does */
async function workspaceStore(extra: Record<string, Answer | ((s: Seen) => Answer)> = {}, jobs: number[] = []): Promise<FakeStore> {
  let open: string | null = null;

  store = await fakeStore({
    "DELETE /api/shell/jobs": (seen) => {
      jobs.splice(jobs.indexOf(Number(new URL(seen.path, "http://x").searchParams.get("id"))), 1);

      return { body: { status: "stopped" } };
    },
    "GET /api/shell/jobs": () => ({ body: { jobs: jobs.map((id) => ({ id })) } }),
    "GET /api/ui-token": TOKEN,
    "GET /api/workspace/remembered": () => ({ body: { path: open } }),
    "POST /api/workspace": (seen) => {
      const path = typeof seen.body === "object" && seen.body !== null && !Array.isArray(seen.body) ? seen.body.path : null;

      open = typeof path === "string" ? realpathSync(path) : null;

      return { body: { path: open } };
    },
    ...extra,
  });

  return store;
}

describe("openShellFolder", () => {
  it("sets the folder, reads it back and says its real path; no folder clears it", async () => {
    const s = new StoreClient((await workspaceStore()).url);

    expect(await openShellFolder(s, join(work, "proj"))).toEqual({ path: realpathSync(join(work, "proj")) });
    expect(await s.openedFolder()).toBe(realpathSync(join(work, "proj")));
    expect(await openShellFolder(s, null)).toEqual({ path: null });
    expect(await s.openedFolder()).toBeNull();
  });

  it("refuses when the store keeps another folder than the one asked (a store that lags or keeps the previous one)", async () => {
    const s = new StoreClient((await workspaceStore({ "GET /api/workspace/remembered": { body: { path: "/some/older/folder" } } })).url);

    await expect(openShellFolder(s, join(work, "proj"))).rejects.toThrow(/did not open/);
  });

  it("refuses when the store says another folder is open after no folder was asked", async () => {
    const s = new StoreClient((await workspaceStore({ "GET /api/workspace/remembered": { body: { path: "/left/open" } } })).url);

    await expect(openShellFolder(s, null)).rejects.toThrow(/did not open/);
  });
});

describe("cleanupShell", () => {
  it("stops every running job of the chat, clears the folder and proves it", async () => {
    const jobs = [4, 9];
    const s = new StoreClient((await workspaceStore({}, jobs)).url);

    await s.setOpenedFolder(join(work, "proj"));
    await cleanupShell(s, "c1");

    expect(jobs).toEqual([]);
    expect(await s.openedFolder()).toBeNull();
    expect(store?.seen.filter((x) => x.method === "DELETE").map((x) => x.headers["x-margin-ui"])).toEqual(["t", "t"]);
  });

  it("throws when the folder is still open afterwards, or a job cannot be stopped", async () => {
    const stuck = new StoreClient((await workspaceStore({ "GET /api/workspace/remembered": { body: { path: "/still/open" } } })).url);

    await expect(cleanupShell(stuck, "c1")).rejects.toThrow(/still has a folder open/);
    await store?.close();

    const cannot = new StoreClient((await workspaceStore({ "DELETE /api/shell/jobs": { body: { error: "no" }, status: 500 } }, [1])).url);

    await expect(cleanupShell(cannot, "c1")).rejects.toThrow(/could not stop shell job 1/);
  });
});

describe("runAsk closes the shell's folder even when the run throws", () => {
  it("a run that fails at its first store call still clears the folder and stops the jobs", async () => {
    const jobs = [2];
    const fake = await workspaceStore({ "POST /api/conversations/get": { body: { error: "boom" }, status: 500 } }, jobs);
    const client = new StoreClient(fake.url);

    await client.setOpenedFolder(join(work, "proj")); // as if an earlier step had opened it

    const deps: AskDeps = {
      builder: builderDouble(), clock: () => new Date(0), compaction: null, conversationId: "c1", folder: { cwd: work, flag: join(work, "proj"), noCwd: false }, home: null, live: [], maxTurns: 2, modelUrl: "http://127.0.0.1:1",
      question: "q", runStart: { cli: "margin-cli", command: "ask", event: "run_start", flags: {}, notCovered: [], versions: { agentCore: "x", cli: "x", node: "x" } }, settings: {}, sink: collector(), store: client,
      toolOptions: { searchChats: false, shell: true, write: true }, window: { source: "flag", tokens: 1000 },
    };

    await expect(runAsk(deps)).rejects.toThrow();
    expect(jobs).toEqual([]);
    expect(await client.openedFolder()).toBeNull();
  });
});
