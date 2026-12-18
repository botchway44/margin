import { afterEach, describe, expect, it } from "vitest";
import { collector } from "../../src/events.js";
import { ConsolidationRefused, runConsolidate } from "../../src/consolidate.js";
import { StoreClient } from "../../src/store-client.js";
import { run } from "../helpers/run.js";
import { fakeStore, type FakeStore } from "../helpers/fake-store.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const job = (patch: object) => ({ job: { approved: true, enabled: true, id: "j-from-the-store", state: "ready", ...patch } });
const instant = () => Promise.resolve();

describe("consolidate carries the app's approval rule", () => {
  it("refuses without --approved, and asks the store nothing", async () => {
    store = await fakeStore({});

    await expect(runConsolidate(new StoreClient(store.url), { approved: false, waitMs: 1000, sleep: instant }, collector())).rejects.toBeInstanceOf(ConsolidationRefused);
    expect(store.seen).toEqual([]);
  });

  it("refuses when the store says the job is not approved, and never runs it", async () => {
    store = await fakeStore({ "GET /api/memory/learned": { body: job({ approved: false, state: "waiting" }) } });

    await expect(runConsolidate(new StoreClient(store.url), { approved: true, waitMs: 1000, sleep: instant }, collector())).rejects.toThrow(/waiting for the person's approval/);
    expect(store.seen.some((s) => s.path === "/api/schedule/run")).toBe(false);
  });

  it("refuses a paused job", async () => {
    store = await fakeStore({ "GET /api/memory/learned": { body: job({ enabled: false }) } });

    await expect(runConsolidate(new StoreClient(store.url), { approved: true, waitMs: 1000, sleep: instant }, collector())).rejects.toThrow(/paused/);
  });

  it("runs the job the store names (it is looked up, not hardcoded) and waits until it is no longer running", async () => {
    let polls = 0;

    store = await fakeStore({
      "GET /api/memory/learned": () => ({ body: job({ state: ++polls < 3 ? "running" : "ready" }) }),
      "POST /api/schedule/run": { body: { job: {} } },
    });

    const sink = collector();

    await runConsolidate(new StoreClient(store.url), { approved: true, waitMs: 60000, sleep: instant }, sink);

    expect(store.seen.find((s) => s.path === "/api/schedule/run")?.body).toEqual({ id: "j-from-the-store" });
    expect(sink.events).toEqual([{ command: "consolidate", data: { job: "j-from-the-store", state: "ready" }, event: "info" }]);
  });

  it("through the command line: exit 4 without --approved, 0 with it", async () => {
    store = await fakeStore({ "GET /api/memory/learned": { body: job({}) }, "GET /api/ui-token": { body: { token: "T" } }, "POST /api/schedule/run": { body: { job: {} } } });

    const without = await run(["consolidate", "--store", store.url]);
    const withFlag = await run(["consolidate", "--store", store.url, "--approved", "--wait-seconds", "0"]);

    expect(without.code).toBe(4);
    expect(without.stderr).toContain("pass --approved");
    expect(withFlag.code).toBe(0);
  });
});
