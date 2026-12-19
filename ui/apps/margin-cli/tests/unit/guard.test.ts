import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { liveFolders, LiveRefusal, refuseLiveFolder, refuseLiveModelUrl, refuseLivePort, refuseLiveUrl } from "../../src/guard.js";
import { StoreClient } from "../../src/store-client.js";

describe("the live-stack guard (same rule as desktop/test/helpers/guard.mjs)", () => {
  it("refuses the live ports in every spelling of the address", () => {
    for (const url of ["http://127.0.0.1:8123", "http://localhost:8124/", "http://127.0.0.1:8124/api/x"]) expect(() => refuseLiveUrl(url, "the store")).toThrow(LiveRefusal);

    expect(() => refuseLivePort(8124)).toThrow(LiveRefusal);
    expect(() => refuseLiveUrl("http://127.0.0.1:18124", "the store")).not.toThrow();
  });

  it("a StoreClient cannot even be made for a live store", () => {
    expect(() => new StoreClient("http://127.0.0.1:8124")).toThrow(/live port/);
    expect(() => new StoreClient("http://127.0.0.1:41000")).not.toThrow();
  });

  it("refuses the live folders and anything inside them, never a throwaway one", () => {
    const home = mkdtempSync(join(tmpdir(), "guard-home-"));

    for (const live of liveFolders(home)) {
      expect(() => refuseLiveFolder(live, "data", home)).toThrow(LiveRefusal);
      expect(() => refuseLiveFolder(join(live, "chats.db"), "data", home)).toThrow(LiveRefusal);
    }

    expect(() => refuseLiveFolder(mkdtempSync(join(tmpdir(), "elsewhere-")), "data", home)).not.toThrow();
  });
});

describe("refuseLiveModelUrl (ask)", () => {
  it("allows the shared live model port", () => {
    expect(() => refuseLiveModelUrl("http://127.0.0.1:8123")).not.toThrow();
    expect(() => refuseLiveModelUrl("http://localhost:8123/v1")).not.toThrow();
  });

  it("still refuses the store and every other live port", () => {
    for (const url of ["http://127.0.0.1:8124", "http://127.0.0.1:6026", "http://127.0.0.1:8888"]) expect(() => refuseLiveModelUrl(url)).toThrow(LiveRefusal);
  });

  it("leaves a spare port alone", () => {
    expect(() => refuseLiveModelUrl("http://127.0.0.1:8199")).not.toThrow();
  });
});
