// `margin chats`: a read-only look at the chats of a store. Loaded by `cli.ts` with a dynamic import, so no other command pays for it. The store is the owner's
// live one by default (reading needs no token, and `ChatsReader` only ever sends GET); `--store URL` names a throwaway one, `--data-dir DIR` starts one on a kept
// folder and stops it on every way out. In a terminal the picker is drawn (run.tsx); with `--plain`, `--json` or no terminal, one JSON line per chat of the first page.
import { UsageError, type Flags } from "../args.js";
import type { CliDeps } from "../cli.js";
import { startStack } from "../stack.js";
import { wantsTui } from "../tui-gate.js";
import { ChatsReader } from "./reader.js";

/** the chat store of the owner's running app */
export const LIVE_STORE = "http://127.0.0.1:8124";

async function printFirstPage(reader: ChatsReader, deps: CliDeps): Promise<void> {
  const { rows } = await reader.page({});

  for (const row of rows) deps.out(`${JSON.stringify({ id: row.id, lastModified: row.lastModified, name: row.name, private: row.priv, workspace: row.workspace })}\n`);
}

export async function runChats(flags: Flags, deps: CliDeps): Promise<number> {
  const store = flags.string("store");
  const folder = flags.string("data-dir");

  if (store !== undefined && folder !== undefined) throw new UsageError("--store and --data-dir name a store each: give one");

  const fetchImpl = deps.fetchImpl ?? fetch;

  if (folder === undefined) {
    // the address is judged here, before anything is requested
    return show(new ChatsReader(store ?? LIVE_STORE, fetchImpl), flags, deps);
  }

  const stack = await startStack({ backgroundJobs: false, dataDir: folder, keep: true });

  try {
    return await show(new ChatsReader(stack.url, fetchImpl), flags, deps);
  } finally {
    await stack.stop();
  }
}

async function show(reader: ChatsReader, flags: Flags, deps: CliDeps): Promise<number> {
  // the screen needs a terminal on stdin and stdout; --plain, --json, NO_COLOR and TERM=dumb keep the JSON lines
  if (!flags.boolean("json") && deps.stdout !== undefined && wantsTui({ env: deps.env ?? {}, flags, stdinIsTTY: deps.stdinIsTTY === true, stdoutIsTTY: deps.stdoutIsTTY === true })) {
    // loaded only here: the plain path never imports ink or react
    const { runChatsScreen } = await import("./run.js");

    return runChatsScreen(reader, deps);
  }

  await printFirstPage(reader, deps);

  return 0;
}
