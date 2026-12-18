// The chat's pins block, held the way the app holds it. The decisions (built once, kept so the next run sends the same bytes, rebuilt after a compaction,
// evicted oldest-first over the cap, the changes since told on the next user message) are the agent core's `HeldPins`, the same code the app runs
// (services/pins.service.ts). margin-cli gives it its two ports: the pins from the store, the blocks kept in the store's prefs route (the settings file).
import { HELD_PREFIX, HeldPins as SharedHeldPins } from "@margin/agent-core";
import type { StoreClient } from "./store-client.js";

export { HELD_BLOCKS_MAX_CHARS, HELD_PREFIX, heldStoreSize } from "@margin/agent-core";
export type { PinNote } from "@margin/agent-core";

export class HeldPins extends SharedHeldPins {
  constructor(store: StoreClient, now: () => number = Date.now) {
    super(
      { pins: (conv) => store.pins(conv) },
      {
        entries: async () => Object.entries(await store.prefs()).flatMap(([key, text]) => (key.startsWith(HELD_PREFIX) ? [{ key, text }] : [])),
        read: async (key) => (await store.prefs())[key] ?? null,
        remove: (key) => store.setPref(key, null),
        write: (key, text) => store.setPref(key, text),
      },
      now,
    );
  }
}
