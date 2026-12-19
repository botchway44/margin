// The opened folder is set, read back and compared; the cleanup stops running commands and closes the folder, and runAsk does it even when the run throws.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanupShell, newShellRunState, openShellFolder } from "../../src/shell-run.js";
import { StoreClient } from "../../src/store-client.js";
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

    expect(await openShellFolder(s, join(work, "proj"), newShellRunState())).toEqual({ path: realpathSync(join(work, "proj")) });
    expect(await s.openedFolder()).toBe(realpathSync(join(work, "proj")));
    await s.setOpenedFolder(null);
    expect(await openShellFolder(s, null, newShellRunState())).toEqual({ path: null });
    expect(await s.openedFolder()).toBeNull();
  });

  it("refuses a store that already has a folder open (one shell run per stack): nothing is set, and this run does not own the folder", async () => {
    const s = new StoreClient((await workspaceStore({ "GET /api/workspace/remembered": { body: { path: "/another/runs/folder" } } })).url);
    const state = newShellRunState();

    await expect(openShellFolder(s, join(work, "proj"), state)).rejects.toThrow(/one shell run per stack/);
    await expect(openShellFolder(s, null, newShellRunState())).rejects.toThrow(/one shell run per stack/);
    expect(store?.seen.filter((x) => x.method === "POST" && x.path === "/api/workspace")).toEqual([]);
    expect(state.opened).toBe(false);
  });

  it("a 409 from the store's headless lock is the same refusal, and the run does not own the folder", async () => {
    const s = new StoreClient((await workspaceStore({ "POST /api/workspace": { body: { error: "a folder is open" }, status: 409 } })).url);
    const state = newShellRunState();

    await expect(openShellFolder(s, join(work, "proj"), state)).rejects.toThrow(/one shell run per stack/);
    expect(state.opened).toBe(false);
  });

  it("refuses when the store keeps another folder than the one asked after the open (a store that lags), and the run owns the folder so it is closed", async () => {
    let reads = 0;
    const s = new StoreClient((await workspaceStore({ "GET /api/workspace/remembered": () => ({ body: { path: ++reads === 1 ? null : "/some/older/folder" } }) })).url);
    const state = newShellRunState();

    await expect(openShellFolder(s, join(work, "proj"), state)).rejects.toThrow(/did not open/);
    expect(state.opened).toBe(true);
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
