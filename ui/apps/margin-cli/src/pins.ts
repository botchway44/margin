// The chat's pins block, held the way the app holds it (services/pins.service.ts ensureHeldPins, rebuildHeldPins, takePinDelta): built from the store's
// pins when the chat first needs it, kept in the settings file (so the next margin-cli run sends the same bytes: the model server's cache depends on
// them), rebuilt after a compaction, and the changes since are told on the next user message in a note. The decisions are the app's; the text is the core's.
import { diffPins, isCompactionBoundary, pinDeltaNote, pinsBlock, type BlockPin, type CoreMessage } from "@margin/agent-core";
import { asNumber, asString, isRecord, tryParseJson } from "./json.js";
import type { StoreClient } from "./store-client.js";
import { toBlockPins } from "./store-docs.js";

export const HELD_PREFIX = "margin.pins.held.v1.";

/**
 * The most the held blocks of all chats may take in the settings file, counted the way the store counts it (services/pins.service.ts HELD_BLOCKS_MAX_CHARS).
 * The file as a whole is capped at 4 MB and a save over it is refused for EVERY setting, so pins must never fill it: a benchmark store with many chats of
 * auto-pins would otherwise reach the cap and every later write would fail. Over the cap the OLDEST blocks go first; the one just written never does.
 */
export const HELD_BLOCKS_MAX_CHARS = 1024 * 1024;

/** What one prefs entry takes in the settings file (store/src/chatstore/prefs.py: ` "key": "value",` and a newline, every non-ASCII UTF-16 unit as \uXXXX, 6 characters). */
export function heldStoreSize(key: string, value: string): number {
  const escaped = JSON.stringify(key) + JSON.stringify(value);
  let size = 5; // the indent, ": ", the comma and the newline

  for (let i = 0; i < escaped.length; i++) size += escaped.charCodeAt(i) > 127 ? 6 : 1;

  return size;
}

interface Held {
  block: string;
  /** The list the block stands for. It changes only when the block is rebuilt. */
  snapshot: BlockPin[];
  /** When the block was built (ms): a compaction node older than this has been folded into it. */
  at: number;
}

/** What a user message that carries a pin note says about the list (JSON of the slim list). */
export interface PinNote {
  pinDelta: string;
  pinSeen: string;
}

function slim(p: BlockPin): BlockPin {
  return { from: p.from, id: p.id, kind: p.kind, text: p.text, tool: p.tool };
}

function parseHeld(text: string | undefined): Held | null {
  const raw = text ? tryParseJson(text) : null;

  if (raw === null || !isRecord(raw)) return null;

  const block = asString(raw.block);

  if (block === undefined || !Array.isArray(raw.snapshot)) return null;

  return { at: asNumber(raw.at) ?? 0, block, snapshot: toBlockPins({ pins: raw.snapshot }).map(slim) };
}

export class HeldPins {
  private readonly held = new Map<string, Held>();

  constructor(
    private readonly store: StoreClient,
    private readonly now: () => number = Date.now,
  ) {}

  private async build(conv: string): Promise<void> {
    const pins = await this.store.pins(conv);
    const h: Held = { at: this.now(), block: pinsBlock(pins), snapshot: pins.map(slim) };

    this.held.set(conv, h);
    await this.store.setPref(`${HELD_PREFIX}${conv}`, JSON.stringify(h));
    await this.evictOld(`${HELD_PREFIX}${conv}`);
  }

  /** The oldest held blocks (by when each was built) are removed while all of them together are over the cap; a chat whose block went rebuilds it from the store's pins. */
  private async evictOld(keep: string): Promise<void> {
    const blocks = Object.entries(await this.store.prefs())
      .filter(([key]) => key.startsWith(HELD_PREFIX))
      .map(([key, text]) => ({ at: parseHeld(text)?.at ?? 0, key, size: heldStoreSize(key, text) }))
      .sort((a, b) => a.at - b.at);
    let total = blocks.reduce((n, b) => n + b.size, 0);

    for (const b of blocks) {
      if (total <= HELD_BLOCKS_MAX_CHARS) break;

      if (b.key === keep) continue;

      await this.store.setPref(b.key, null);
      total -= b.size;
    }
  }

  /** This chat's block is held: the one kept for the chat if there is one (the same bytes as before), else built from the store's pins. */
  async ensure(conv: string): Promise<void> {
    if (this.held.has(conv)) return;

    const kept = parseHeld((await this.store.prefs())[`${HELD_PREFIX}${conv}`]);

    if (kept) this.held.set(conv, kept);
    else await this.build(conv);
  }

  /** A new block from the store's list now: called when a compaction finishes (the notes are folded into it). */
  async rebuild(conv: string): Promise<void> {
    await this.build(conv);
  }

  /** The block for the chat's system message ('' when there are no pins). The same text on every call until the next rebuild. */
  block(conv: string): string {
    return this.held.get(conv)?.block ?? "";
  }

  /** When the block was built, for the request's pin-note folding (undefined: none held). */
  builtAt(conv: string): number | undefined {
    return this.held.get(conv)?.at;
  }

  /** The list the model has been told about at the end of `path` (baselineFor). */
  private baseline(h: Held, path: readonly CoreMessage[]): BlockPin[] {
    const at = path.findLastIndex(isCompactionBoundary);
    const node = at >= 0 ? path[at] : undefined;
    const usable = node && h.at >= (node.timestamp ?? Infinity) ? path.slice(at + 1) : path;

    for (let i = usable.length - 1; i >= 0; i--) {
      const m = usable[i];

      if (!m?.pinDelta || !m.pinSeen) continue;

      const list = tryParseJson(m.pinSeen);

      if (Array.isArray(list)) return toBlockPins({ pins: list }).map(slim);
    }

    return h.snapshot;
  }

  /**
   * What changed since what the model has been told on THIS branch, as the note and the list for the next user message, or null when nothing changed.
   * The baseline is read from the path, never kept in one place, so a note is never lost.
   */
  async takeDelta(conv: string, path: readonly CoreMessage[]): Promise<PinNote | null> {
    await this.ensure(conv);

    const h = this.held.get(conv);

    if (!h) return null;

    const now = await this.store.pins(conv);
    const { added, removed } = diffPins(this.baseline(h, path), now);
    const note = pinDeltaNote(added, removed, now.length);

    return note ? { pinDelta: note, pinSeen: JSON.stringify(now.map(slim)) } : null;
  }
}

