// The after-reply hooks (stores/chat/index.svelte.ts onFlowComplete: notebook sync, pin as we go). Each reports in an event and never throws for a store that said no.
import type { CoreMessage } from "@margin/agent-core";
import type { EventSink, PinsEvent } from "./events.js";
import { StoreClient, StoreError } from "./store-client.js";
import { notebookPayload, turnMessages } from "./turn.js";

export interface HookTasks {
  /** work the app does not wait for (the notebook's page summaries): awaited once at the end of a run, so the process does not leave them half done */
  pending: Promise<void>[];
}

export async function afterReply(store: StoreClient, conv: string, branch: CoreMessage[], sink: EventSink, tasks: HookTasks): Promise<void> {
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
