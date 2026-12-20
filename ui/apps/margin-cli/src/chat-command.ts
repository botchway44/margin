// `margin chat`: which store the chat talks to. By default the owner's LIVE one (the app's, at 127.0.0.1:8124 or MARGIN_STORE_URL), reached through an in-process
// grant (guard.ts) with the page token read from the app's data folder. `--own-store [DIR]` (or `--data-dir DIR`) starts a store of its own, as `chat` always did;
// `--store URL` uses a `margin-cli stack` that is already running. The four ways to name a store exclude each other.
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { Flags } from "./args.js";
import { UsageError } from "./args.js";
import { chatOptions, type CliDeps } from "./cli.js";
import { dataDir, readUiToken } from "./datadir.js";
import { isInsideFolder, issueLiveStoreGrant, liveFolders, LiveRefusal, real, refuseLiveUrl, refuseNonLoopback, refuseWorkingFolder } from "./guard.js";
import { parseGrants } from "./grants.js";
import type { HistoryLine } from "./chat-history.js";
import { checkLiveShell, checkLiveStorePort, LIVE_ALL_WARNING } from "./live-shell-rules.js";
import { refuseSharedRepository } from "./shell-folder.js";
import { runChat } from "./chat.js";
import { liveStoreUrl } from "./live-store.js";
import { withShellSidecar } from "./shell-sidecar.js";
import { startStack } from "./stack.js";
import { storeFolder } from "./store-folder.js";
import { StoreClient } from "./store-client.js";
import { toolGroups } from "./tools/refusal.js";

/** `context` (only `margin chats` continuing a chat passes it): the earlier messages to show, read once the chat is known to exist */
export async function runChatCommand(flags: Flags, deps: CliDeps, context?: () => Promise<HistoryLine[]>): Promise<number> {
  const named = deps.env?.["MARGIN_STORE_URL"];
  const ways = [flags.has("own-store"), flags.string("store") !== undefined, flags.string("data-dir") !== undefined, named !== undefined && named !== ""];

  if (ways.filter(Boolean).length > 1) throw new UsageError("--own-store, --store, --data-dir and MARGIN_STORE_URL each name a store: give one");

  const folder = storeFolder(flags);

  // the flag exists only for a live chat's shell: another store has no live data to read
  if (flags.boolean("i-understand-live-shell") && (flags.has("own-store") || flags.string("data-dir") !== undefined || flags.string("store") !== undefined)) throw new UsageError("--i-understand-live-shell goes only with a live chat (not --own-store, --data-dir or --store)");

  if (flags.has("own-store") || flags.string("data-dir") !== undefined) {
    const stack = await (deps.startStack ?? startStack)({ backgroundJobs: true, shellGrants: parseGrants(flags.list("shell-grant")), ...(folder === undefined ? {} : { dataDir: folder, keep: true }) });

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

  return runLiveChat(flags, deps, context);
}

/** The owner's live store: judged as a loopback address, the token read from the data folder's file, the grant issued here and carried on the deps of every turn. */
async function runLiveChat(flags: Flags, deps: CliDeps, context?: () => Promise<HistoryLine[]>): Promise<number> {
  const url = liveStoreUrl(deps.env ?? {});

  refuseNonLoopback(url);

  const groups = toolGroups(flags.string("tools") ?? "v1");

  if ("refusal" in groups) throw new UsageError(groups.refusal);

  // grants open things for the sidecar's shell: with no shell they have nothing to open
  const grants = parseGrants(flags.list("shell-grant"));

  if (!groups.shell && grants.length > 0) throw new UsageError("--shell-grant opens things for the shell: use it with --tools shell (or --own-store)");

  const understood = flags.boolean("i-understand-live-shell");

  if (understood && !groups.shell) throw new UsageError("--i-understand-live-shell goes only with --tools shell and --shell-approval all in a live chat");

  // commands run in a store of their own, in a folder that is named, never with unattended approval
  if (groups.shell) {
    checkLiveShell({ approval: flags.string("shell-approval"), folder: flags.string("folder"), noCwd: flags.boolean("no-cwd"), understood });
    checkLiveStorePort(url, grants);
  }

  const folder = dataDir(deps.home ?? homedir(), deps.env ?? {});

  refuseStartFolder(flags, deps, folder);

  // the folder's layout (a linked worktree, a clone sharing objects...) is judged once, here, not on every turn after a sidecar has started
  if (groups.shell) refuseSharedRepository(real(resolve(flags.string("folder") ?? "")), "--folder");

  const token = readUiToken(folder);

  if (token === null) throw new LiveRefusal(`start Margin first (no readable ui-token in ${folder})`);

  const grant = issueLiveStoreGrant(url, token);
  const store = new StoreClient(url, grant);

  // proves the token file belongs to the store that answers (and that something does), before the first message
  await store.identify();

  const conv = flags.string("conv");

  // an id that is not in Margin is not made here: a typo would otherwise start a chat under it
  if (conv !== undefined && (await store.conversation(conv)) === null) throw new LiveRefusal(`no chat ${conv.replace(/[^\w.:-]/g, "?").slice(0, 128)} in Margin; use /new`);

  // the earlier messages of a continued chat (`margin chats`, Enter), read once: both ways of starting the chat below show them
  const history = context === undefined ? undefined : await context();
  const earlier = history === undefined ? {} : { history };

  if (understood) deps.err(`margin-cli: ${LIVE_ALL_WARNING}\n`);

  if (groups.shell) return withShellSidecar({ grants, liveUrl: url, start: deps.startStack ?? startStack, warn: deps.err }, (sidecar) => runChat({ ...chatOptions({ ...deps, liveShellUnderstood: understood, liveStoreGrant: grant, shellSidecarUrl: sidecar }, flags, url), ...earlier }));

  return runChat({ ...chatOptions({ ...deps, liveStoreGrant: grant }, flags, url), ...earlier });
}

/**
 * The folder the chat works in (the folder margin was started in, or --folder) is judged once, here, so a start from `~`, `/` or the data folder is told how to
 * fix it instead of failing at every turn. The turns judge it again (ask.ts).
 */
function refuseStartFolder(flags: Flags, deps: CliDeps, data: string): void {
  if (flags.boolean("no-cwd")) return;

  const named = flags.string("folder");
  const start = named === undefined ? (deps.cwd ?? process.cwd()) : resolve(named);

  const what = named === undefined ? "the current folder" : "--folder";

  try {
    refuseWorkingFolder(start, what, deps.liveFolders ?? liveFolders(), deps.home ?? homedir());

    if (isInsideFolder(start, data) || isInsideFolder(data, start)) throw new LiveRefusal(`${what} ${start} is, holds or lies in the store's own data folder`);
  } catch (error) {
    if (error instanceof LiveRefusal) throw new LiveRefusal(`${error.message}. Start margin from a project folder, pass --folder DIR, or pass --no-cwd`);

    throw error;
  }
}
