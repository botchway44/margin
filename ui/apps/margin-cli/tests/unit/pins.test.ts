import { MessageRole, MessageType, type CoreMessage } from "@margin/agent-core";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonObject } from "../../src/json.js";
import { HELD_BLOCKS_MAX_CHARS, HELD_PREFIX, HeldPins, heldStoreSize } from "../../src/pins.js";
import { StoreClient } from "../../src/store-client.js";
import { fakeStore, type FakeStore, type Seen } from "../helpers/fake-store.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const pin = (id: string, text: string): JsonObject => ({ from: "you", id, kind: "hand", text, tool: null });

/** A store whose pins and prefs the test controls. */
async function pinsStore(pins: { current: JsonObject[] }, prefs: Record<string, string> = {}): Promise<FakeStore> {
  return fakeStore({
    "GET /api/pins": () => ({ body: { pins: pins.current } }),
    "GET /api/prefs": () => ({ body: { items: prefs } }),
    "GET /api/ui-token": { body: { token: "T" } },
    "POST /api/prefs": (seen: Seen) => {
      const body = seen.body;

      if (body !== null && typeof body === "object" && !Array.isArray(body) && typeof body.key === "string") {
        if (body.value === null) delete prefs[body.key];
        else prefs[body.key] = String(body.value);
      }

      return { body: { ok: true } };
    },
  });
}

function message(id: string, extra: Partial<CoreMessage>): CoreMessage {
  return { children: [], content: "m", convId: "c", id, parent: null, role: MessageRole.USER, timestamp: 100, type: MessageType.TEXT, ...extra };
}

describe("the held pins block", () => {
  it("is built from the store's pins the first time, kept in the settings file, and found there by the next run (the same bytes)", async () => {
    const pins = { current: [pin("1", "the budget is 48,500 cedis")] };
    const prefs: Record<string, string> = {};

    store = await pinsStore(pins, prefs);

    const first = new HeldPins(new StoreClient(store.url), () => 500);

    await first.ensure("c");

    expect(first.block("c")).toContain("the budget is 48,500 cedis");
    expect(first.builtAt("c")).toBe(500);
    expect(Object.keys(prefs)).toEqual([`${HELD_PREFIX}c`]);

    pins.current = [pin("1", "changed behind its back")];

    const next = new HeldPins(new StoreClient(store.url), () => 900);

    await next.ensure("c");

    expect(next.block("c")).toBe(first.block("c"));
    expect(next.builtAt("c")).toBe(500);
  });

  it("is empty when the chat has no pins, and is built again on request (after a compaction)", async () => {
    const pins: { current: JsonObject[] } = { current: [] };

    store = await pinsStore(pins);

    const held = new HeldPins(new StoreClient(store.url), () => 1);

    await held.ensure("c");
    expect(held.block("c")).toBe("");

    pins.current = [pin("1", "a fact")];
    await held.rebuild("c");
    expect(held.block("c")).toContain("a fact");
  });
});

describe("the cap on held blocks", () => {
  it("counts a prefs entry as the store does (non-ASCII units are six characters each)", () => {
    expect(heldStoreSize("k", "ab")).toBe(5 + JSON.stringify("k").length + JSON.stringify("ab").length);
    expect(heldStoreSize("k", "é")).toBe(5 + 3 + 2 + 6);
  });

  it("removes the oldest blocks first once all together are over 1 MiB, and never the block just written", async () => {
    const pins = { current: [pin("1", "a fact")] };
    const old = (at: number) => JSON.stringify({ at, block: "x".repeat(300_000), snapshot: [] });
    const prefs: Record<string, string> = { [`${HELD_PREFIX}a`]: old(100), [`${HELD_PREFIX}b`]: old(200), [`${HELD_PREFIX}c`]: old(300), [`${HELD_PREFIX}d`]: old(400), other: "kept" };

    store = await pinsStore(pins, prefs);

    const held = new HeldPins(new StoreClient(store.url), () => 500);

    await held.ensure("new");

    // four blocks of 300 KB (1.2 MB) and the new one: over 1 MiB, so the oldest goes and the 900 KB left are under the cap
    expect(Object.keys(prefs).sort()).toEqual([`${HELD_PREFIX}b`, `${HELD_PREFIX}c`, `${HELD_PREFIX}d`, `${HELD_PREFIX}new`, "other"]);
    expect(Object.entries(prefs).filter(([key]) => key.startsWith(HELD_PREFIX)).reduce((n, [key, text]) => n + heldStoreSize(key, text), 0)).toBeLessThanOrEqual(HELD_BLOCKS_MAX_CHARS);
  });
});

describe("the pin note on a user message", () => {
  it("tells what was added and removed since the held block, and nothing when nothing changed", async () => {
    const pins = { current: [pin("1", "the budget is 48,500 cedis"), pin("2", "the party is on Friday")] };

    store = await pinsStore(pins);

    const held = new HeldPins(new StoreClient(store.url));

    await held.ensure("c");
    expect(await held.takeDelta("c", [])).toBeNull();

    pins.current = [pin("1", "the budget is 48,500 cedis"), pin("3", "the venue is the rooftop")];

    const note = await held.takeDelta("c", []);

    expect(note?.pinDelta).toContain('added [you pinned]: "the venue is the rooftop"');
    expect(note?.pinDelta).toContain('removed: "the party is on Friday"');
    expect(JSON.parse(note?.pinSeen ?? "[]").map((p: { id: string }) => p.id)).toEqual(["1", "3"]);
  });

  it("is told once: the next note starts from the list the last note saw (read from the branch)", async () => {
    const pins = { current: [pin("1", "a")] };

    store = await pinsStore(pins);

    const held = new HeldPins(new StoreClient(store.url));

    await held.ensure("c");
    pins.current = [pin("1", "a"), pin("2", "b")];

    const first = await held.takeDelta("c", []);
    const path = [message("u1", { pinDelta: first?.pinDelta, pinSeen: first?.pinSeen })];

    expect(await held.takeDelta("c", path)).toBeNull();

    pins.current = [pin("1", "a"), pin("2", "b"), pin("3", "c")];
    expect((await held.takeDelta("c", path))?.pinDelta).toContain('"c"');
    expect((await held.takeDelta("c", path))?.pinDelta).not.toContain('"b"');
  });

  it("after a compaction the block was rebuilt from, notes older than the node are not the baseline any more", async () => {
    const pins = { current: [pin("1", "a")] };

    store = await pinsStore(pins);

    let clock = 1000;
    const held = new HeldPins(new StoreClient(store.url), () => clock);

    await held.ensure("c");
    pins.current = [pin("1", "a"), pin("2", "b")];

    const note = await held.takeDelta("c", []);
    const before = message("u1", { pinDelta: note?.pinDelta, pinSeen: note?.pinSeen, timestamp: 100 });
    const node = message("n1", { content: "summary", timestamp: 2000, type: MessageType.COMPACTION });

    // the block was built before the node (1000 < 2000): the node is not folded in, the note before it still counts
    expect(await held.takeDelta("c", [before, node])).toBeNull();

    clock = 3000;
    await held.rebuild("c");

    // built after the node: the block holds everything, nothing after the node told yet
    expect(await held.takeDelta("c", [before, node])).toBeNull();
  });
});
