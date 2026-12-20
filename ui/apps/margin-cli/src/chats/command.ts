// `margin chats`: a look at the chats of a store, and in a terminal Enter continues the chat under the cursor (continue.ts). Loaded by `cli.ts` with a dynamic
// import, so no other command pays for it. The store is the owner's live one by default (the picker only ever sends GET, and reading needs no token);
// `--store URL` names a running throwaway one, `--data-dir DIR` (or `--own-store DIR`) starts one on a kept folder and stops it on every way out. In a terminal
// the picker is drawn (run.tsx); with `--plain`, `--json` or no terminal, one JSON line per chat of the first page.
import { UsageError, type Flags } from "../args.js";
import type { CliDeps } from "../cli.js";
import { LIVE_STORE, liveStoreUrl } from "../live-store.js";
import { startStack } from "../stack.js";
import { storeFolder } from "../store-folder.js";
import { wantsTui } from "../tui-gate.js";
import type { Attach } from "./continue.js";
import { ChatsReader } from "./reader.js";

export { LIVE_STORE };

async function printFirstPage(reader: ChatsReader, deps: CliDeps): Promise<void> {
  const { rows } = await reader.page({});

  for (const row of rows) deps.out(`${JSON.stringify({ id: row.id, lastModified: row.lastModified, name: row.name, private: row.priv, workspace: row.workspace })}\n`);
}

export async function runChats(flags: Flags, deps: CliDeps): Promise<number> {
  const store = flags.string("store");
  const folders = [flags.string("data-dir"), flags.string("own-store")].filter((name) => name !== undefined);
  const named = deps.env?.["MARGIN_STORE_URL"] ?? "";

  if (folders.length > 1 || (store !== undefined && (folders.length > 0 || flags.has("own-store"))) || (named !== "" && (store !== undefined || folders.length > 0 || flags.has("own-store")))) throw new UsageError("--store, --data-dir, --own-store and MARGIN_STORE_URL name a store each: give one");

  const fetchImpl = deps.fetchImpl ?? fetch;
  const folder = storeFolder(flags, true);

  if (folder === undefined) {
    // the address is judged here, before anything is requested; the chat Enter continues is on this same store
    return show(new ChatsReader(store ?? liveStoreUrl(deps.env ?? {}), fetchImpl), flags, deps, store === undefined ? { kind: "live" } : { kind: "store", url: store });
  }

  const stack = await startStack({ backgroundJobs: false, dataDir: folder, keep: true });

  try {
    // the chat uses this very stack, and the stop below is the only one
    return await show(new ChatsReader(stack.url, fetchImpl), flags, deps, { kind: "kept", url: stack.url });
  } finally {
    await stack.stop();
  }
}

async function show(reader: ChatsReader, flags: Flags, deps: CliDeps, attach: Attach): Promise<number> {
  // the screen needs a terminal on stdin and stdout; --plain, --json, NO_COLOR and TERM=dumb keep the JSON lines
  if (!flags.boolean("json") && deps.stdout !== undefined && wantsTui({ env: deps.env ?? {}, flags, stdinIsTTY: deps.stdinIsTTY === true, stdoutIsTTY: deps.stdoutIsTTY === true })) {
    // loaded only here: the plain path never imports ink or react
    const { pickChat } = await import("./run.js");
    const picked = await pickChat(reader, deps);

    if (picked.chosen === null) return picked.exit;

    const { continueChat } = await import("./continue.js");

    return continueChat(picked.chosen, attach, flags, deps);
  }

  await printFirstPage(reader, deps);

  return 0;
}
