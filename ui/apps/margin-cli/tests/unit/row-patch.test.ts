// C-447: the fallback for a store without the patch action must change a row the way the real store does.
import { afterEach, describe, expect, it } from "vitest";
import { applyPatch, expectMet } from "../../src/row-patch.js";
import { StoreClient } from "../../src/store-client.js";
import { fakeStore, type FakeStore } from "../helpers/fake-store.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

describe("applyPatch", () => {
  it("remove on an absent or null field leaves it as it is", () => {
    const row = { id: "a", tags: null };

    applyPatch(row, { id: "a", remove: { children: ["x"], tags: ["y"] } });

    expect(row).toEqual({ id: "a", tags: null });
  });

  it("append on an absent field makes the list; an id already there is skipped", () => {
    const row: { id: string; children?: string[] } = { id: "a" };

    applyPatch(row, { append: { children: ["x", "y"] }, id: "a" });
    applyPatch(row, { append: { children: ["y", "z"] }, id: "a" });

    expect(row.children).toEqual(["x", "y", "z"]);
  });
});

describe("expectMet", () => {
  it("compares JSON exactly, an absent field equals null, key order does not matter", () => {
    expect(expectMet({ a: 1 }, { a: 1 })).toBe(true);
    expect(expectMet({ a: 1 }, { a: "1" })).toBe(false);
    expect(expectMet({}, { a: null })).toBe(true);
    expect(expectMet({ a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } })).toBe(true);
    expect(expectMet({ a: 1 }, { a: null })).toBe(false);
  });
});

describe("the fallback to get + put", () => {
  it("says so once, through the client's notice", async () => {
    store = await fakeStore({ "POST /api/messages/get": { body: [{ id: "a" }] }, "POST /api/messages/patch": { body: { error: "unknown action: patch" }, status: 404 }, "POST /api/messages/put": { body: {} } });

    const notes: string[] = [];
    const client = new StoreClient(store.url);

    client.notice = (text) => notes.push(text);

    await client.patchRows("messages", [{ id: "a", set: { x: 1 } }]);
    await client.patchRows("messages", [{ id: "a", set: { x: 2 } }]);

    expect(notes).toHaveLength(1);
    expect(store.seen.filter((s) => s.path.endsWith("/patch"))).toHaveLength(1);
  });

  it("a 404 that is not 'unknown action: patch' is an error and does not switch the fallback on", async () => {
    store = await fakeStore({ "POST /api/messages/patch": { body: { error: "no such route" }, status: 404 } });

    const client = new StoreClient(store.url);

    await expect(client.patchRows("messages", [{ id: "a", set: { x: 1 } }])).rejects.toMatchObject({ status: 404 });
    await expect(client.patchRows("messages", [{ id: "a", set: { x: 1 } }])).rejects.toMatchObject({ status: 404 });
    expect(store.seen.filter((s) => s.path.endsWith("/patch"))).toHaveLength(2);
  });
});
