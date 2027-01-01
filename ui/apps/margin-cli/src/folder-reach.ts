// The folders a chat has, as the file tools see them (C-503 S3). The store lists them (`folderList` of `GET /api/memory`): the folder margin was started in, and the
// project's attached folders. The start folder and every `always` folder are open to the file tools (reads, and writes with the write group), the same as the app
// opens them; an `ask` folder is asked about in the terminal when the model first uses it (tools/index.ts). Nothing is refused here: the only refusals are the
// ones every path already passes (Margin's own data folder and the owner's live app folders).
import type { RunFolder } from "./events.js";
import type { ChatFolderEntry } from "./store-client.js";

export interface FolderReach {
  /** folders reachable with no prompt: the start folder (when there is one) and the project's `always` folders */
  open: string[];
  /** folders attached at `ask`: the person is asked first */
  ask: Array<{ path: string; label: string }>;
  entries: readonly ChatFolderEntry[];
}

/** `current`: the folder margin was started in (or --folder), as given; it is always open, as before. */
export function folderReach(entries: readonly ChatFolderEntry[], current: string | null): FolderReach {
  const open: string[] = current === null ? [] : [current];
  const ask: FolderReach["ask"] = [];

  for (const entry of entries) {
    if (entry.access === "ask" && !entry.working) ask.push({ label: entry.label, path: entry.path });
    else if (!open.includes(entry.path)) open.push(entry.path);
  }

  return { ask, entries, open };
}

/** The `run_start` list: the chat's own folder, then every folder the store listed, each with where it came from and whether it is open or asks first. */
export function runFolders(input: { chat: string; current: string | null; currentSource: "flag" | "cwd" | "none"; entries: readonly ChatFolderEntry[] }): RunFolder[] {
  const list: RunFolder[] = [{ access: "open", label: "chat folder", path: input.chat, source: "chat-folder" }];

  for (const entry of input.entries) {
    const source = input.current !== null && entry.path === input.current && input.currentSource !== "none" ? input.currentSource : "project";

    list.push({ access: entry.access === "ask" && !entry.working ? "ask" : "open", label: entry.label, path: entry.path, source });
  }

  return list;
}
