// `margin chat`: which store the chat talks to. By default the owner's LIVE one (the app's, at 127.0.0.1:8124 or MARGIN_STORE_URL), reached through an in-process
// grant (guard.ts) with the page token read from the app's data folder. `--own-store [DIR]` (or `--data-dir DIR`) starts a store of its own, as `chat` always did;
// `--store URL` uses a `margin-cli stack` that is already running. The four ways to name a store exclude each other.
import { homedir } from "node:os";
import type { Flags } from "./args.js";
import { UsageError } from "./args.js";
import { chatOptions, type CliDeps } from "./cli.js";
import { dataDir, readUiToken } from "./datadir.js";
import { issueLiveStoreGrant, LiveRefusal, refuseLiveUrl, refuseNonLoopback } from "./guard.js";
import { parseGrants } from "./grants.js";
import { runChat } from "./chat.js";
import { liveStoreUrl } from "./live-store.js";
import { startStack } from "./stack.js";
import { StoreClient } from "./store-client.js";
import { toolGroups } from "./tools/refusal.js";

export async function runChatCommand(flags: Flags, deps: CliDeps): Promise<number> {
  const named = deps.env?.["MARGIN_STORE_URL"];
  const ways = [flags.has("own-store"), flags.string("store") !== undefined, flags.string("data-dir") !== undefined, named !== undefined && named !== ""];

  if (ways.filter(Boolean).length > 1) throw new UsageError("--own-store, --store, --data-dir and MARGIN_STORE_URL each name a store: give one");

  const folder = flags.string("own-store") ?? flags.string("data-dir");

  if (flags.has("own-store") || flags.string("data-dir") !== undefined) {
    const stack = await startStack({ backgroundJobs: true, shellGrants: parseGrants(flags.list("shell-grant")), ...(folder === undefined ? {} : { dataDir: folder, keep: true }) });

    try {
      return await runChat(chatOptions(deps, flags, stack.url));
    } finally {
      await stack.stop();
    }
  }

  const store = flags.string("store");

  if (store !== undefined) {
    refuseLiveUrl(store, "--store");

    return runChat(chatOptions(deps, flags, store));
  }

  return runLiveChat(flags, deps);
}

/** The owner's live store: judged as a loopback address, the token read from the data folder's file, the grant issued here and carried on the deps of every turn. */
async function runLiveChat(flags: Flags, deps: CliDeps): Promise<number> {
  const url = liveStoreUrl(deps.env ?? {});

  refuseNonLoopback(url);

  // until S3 the shell does not run in the live store (and its grants have nothing to open)
  const groups = toolGroups(flags.string("tools") ?? "v1");

  if ("refusal" in groups) throw new UsageError(groups.refusal);

  if (groups.shell) throw new LiveRefusal("--tools shell does not run in the live store yet: use --own-store for coding with the shell");

  if (flags.list("shell-grant").length > 0) throw new UsageError("--shell-grant opens things for a store of its own: use it with --own-store");

  const folder = dataDir(deps.home ?? homedir(), deps.env ?? {});
  const token = readUiToken(folder);

  if (token === null) throw new LiveRefusal(`start Margin first (no readable ui-token in ${folder})`);

  const grant = issueLiveStoreGrant(url, token);
  const store = new StoreClient(url, grant);

  // proves the token file belongs to the store that answers (and that something does), before the first message
  await store.identify();

  const conv = flags.string("conv");

  // an id that is not in Margin is not made here: a typo would otherwise start a chat under it
  if (conv !== undefined && (await store.conversation(conv)) === null) throw new LiveRefusal(`no chat ${conv} in Margin; use /new`);

  return runChat(chatOptions({ ...deps, liveStoreGrant: grant }, flags, url));
}
