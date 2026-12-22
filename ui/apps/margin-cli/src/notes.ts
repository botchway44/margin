// The notes of a chat, read the way the app reads them (services/learning-memory.ts fetchChatMemory): the store's answer, and the two places the core
// keeps to word the compaction frame (where the chat's episodes are, where the store's folder is). Those two are module state in the core (follow-up
// C-437), which is why this runs once per read and not once per run.
import { setDataDir, setEpisodesDir } from "@margin/agent-core";
import type { MemoryNotes, StoreClient } from "./store-client.js";

export async function readNotes(store: StoreClient, conv: string, windowTokens: number | null, start?: string): Promise<MemoryNotes> {
  const notes = await store.memory(conv, windowTokens, start);

  setEpisodesDir(conv, notes.episodesDir);

  if (notes.dataDir !== null) setDataDir(notes.dataDir);

  return notes;
}
