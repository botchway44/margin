import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { UsageError } from "../../src/args.js";
import { clockFor, DEFAULT_SETTINGS, loadSettings, parseDate } from "../../src/run-options.js";
import { StoreClient } from "../../src/store-client.js";
import { fakeStore, type FakeStore } from "../helpers/fake-store.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

describe("--date", () => {
  it("reads a day as local midnight, a moment as it is, and the LongMemEval spelling", () => {
    expect(parseDate("2026-12-17").getTime()).toBe(new Date(2026, 11, 17, 0, 0).getTime());
    expect(parseDate("2026-12-17T14:30").getTime()).toBe(new Date(2026, 11, 17, 14, 30).getTime());
    expect(parseDate("2023/05/30 (Tue) 23:40").getTime()).toBe(new Date(2023, 4, 30, 23, 40).getTime());
    expect(parseDate("2023/05/30 (Tue)").getTime()).toBe(new Date(2023, 4, 30, 0, 0).getTime());
  });

  it("says when it is not a date", () => {
    expect(() => parseDate("someday")).toThrow(UsageError);
    expect(() => clockFor("31st of nothing")).toThrow(/not a date/);
  });

  it("the clock is fixed by --date and is the real time without it", () => {
    expect(clockFor("2023/05/30")()).toEqual(new Date(2023, 4, 30));
    expect(Math.abs(clockFor(undefined)().getTime() - Date.now())).toBeLessThan(1000);
  });
});

describe("settings", () => {
  it("are the app's defaults, then what the store saved, then the --settings file", async () => {
    store = await fakeStore({ "GET /api/prefs": { body: { items: { "Margin.config": JSON.stringify({ temperature: 0.2, top_k: 40 }), other: "x" } } } });

    const file = join(mkdtempSync(join(tmpdir(), "settings-")), "s.json");

    writeFileSync(file, JSON.stringify({ top_k: 10, learningMemory: false }));

    expect(await loadSettings(new StoreClient(store.url), undefined)).toEqual({ ...DEFAULT_SETTINGS, temperature: 0.2, top_k: 40 });
    expect(await loadSettings(new StoreClient(store.url), file)).toEqual({ ...DEFAULT_SETTINGS, learningMemory: false, temperature: 0.2, top_k: 10 });
  });

  it("a store with no saved settings gives the defaults, a file that is not an object is a usage error", async () => {
    store = await fakeStore({ "GET /api/prefs": { body: { items: {} } } });

    const file = join(mkdtempSync(join(tmpdir(), "settings-")), "s.json");

    writeFileSync(file, "[1]");

    expect(await loadSettings(new StoreClient(store.url), undefined)).toEqual(DEFAULT_SETTINGS);
    await expect(loadSettings(new StoreClient(store.url), file)).rejects.toThrow(UsageError);
  });
});
