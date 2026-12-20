// The after-reply hooks (stores/chat/index.svelte.ts onFlowComplete: notebook sync, pin as we go). Each reports in an event and never throws for a store that said no.
import type { CoreMessage } from "@margin/agent-core";
import type { EventSink, PinsEvent } from "./events.js";
import { StoreClient, StoreError } from "./store-client.js";
import { tryParseJson } from "./json.js";
import { notebookPayload, turnMessages } from "./turn.js";

/** the prefs key the store keeps the chats in that are kept out of the notebook under: a JSON list of chat ids (store/src/chatstore/notebook.py PRIVATE_PREF) */
const PRIVATE_PREF = "Margin.notebookPrivateChats";

/**
 * In the live store: is this chat on the store's own private list? A private chat adds nothing to the notebook from a CLI turn. A list that cannot be read, or
 * is not a list, counts as private (a damaged value never turns a private chat public).
 */
async function keptPrivate(store: StoreClient, conv: string): Promise<boolean> {
  try {
    const raw = (await store.prefs())[PRIVATE_PREF];

    if (raw === undefined) return false;

    const list = tryParseJson(raw);

    return !Array.isArray(list) || list.some((id) => id === conv);
  } catch (error) {
    if (error instanceof StoreError) return true;

    throw error;
  }
}

export interface HookTasks {
  /** work the app does not wait for (the notebook's page summaries): awaited once at the end of a run, so the process does not leave them half done */
  pending: Promise<void>[];
}

export async function afterReply(store: StoreClient, conv: string, branch: CoreMessage[], sink: EventSink, tasks: HookTasks): Promise<void> {
  if (!store.isLive || !(await keptPrivate(store, conv))) await syncNotebook(store, conv, branch, sink, tasks);

  await observe(store, conv, branch, sink);
}

async function syncNotebook(store: StoreClient, conv: string, branch: CoreMessage[], sink: EventSink, tasks: HookTasks): Promise<void> {
  try {
    await store.notebookSync(conv, notebookPayload(branch));
    tasks.pending.push(
      store.notebookSummarize(conv).catch((error) => {
        if (!(error instanceof StoreError)) throw error;

        sink.emit({ data: { error: error.message }, event: "info", command: "notebook_summarize" });
      }),
    );
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;

    sink.emit({ command: "notebook_sync", data: { error: error.message }, event: "info" });
  }
}

async function observe(store: StoreClient, conv: string, branch: CoreMessage[], sink: EventSink): Promise<void> {
  const turn = turnMessages(branch);

  if (!turn.length) return;

  let event: PinsEvent;

  try {
    const outcome = await store.observePins(conv, turn);

    event = { added: outcome.added, event: "pins", moved: outcome.moved, skipped: outcome.skipped };
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;

    event = { added: 0, error: error.message, event: "pins", moved: 0, skipped: null };
  }

  sink.emit(event);
}
