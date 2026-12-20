// The rules for a shell in the owner's LIVE store, in one place: `chat` judges them before anything starts, and a turn (`ask`) judges them again, so neither can
// be skipped. Commands run in a sidecar store; these rules say what may be asked of it.
import { UsageError } from "./args.js";
import { LiveRefusal } from "./guard.js";
import type { StoreClient } from "./store-client.js";
import { StoreError } from "./store-client.js";

/** The port of the owner's own store: the sidecar's fence already denies it (and 8123, 6026, 8888). Any other live port is not known to the fence. */
const DEFAULT_LIVE_STORE_PORT = "8124";

/** What is said, once at the start and when `a` is pressed, in a live chat whose commands are all approved. */
export const LIVE_ALL_WARNING = "shell approvals: ALL in a LIVE chat: commands can read and change your live Margin data (and, with a network grant, call your live store)";
/** The persistent line of the interactive screen. */
export const LIVE_ALL_BANNER = "shell: approve ALL (live)";

/** A shell start folder is named and approvals are never unattended: `all` runs every command with the fence's live-data and live-port denials switched off. */
export function checkLiveShell(options: { noCwd: boolean; folder: string | undefined; approval: string | undefined; understood: boolean }): void {
  if (options.noCwd || !options.folder) throw new UsageError("--tools shell in the live store needs --folder DIR (a git clone --no-hardlinks, or a temp folder); --no-cwd is not allowed: the chat's own folder is inside Margin's data folder and is never a shell start folder");

  if (options.approval === "all" && !options.understood) throw new UsageError("--shell-approval all in a live chat runs every command without asking, including ones that read your Margin data (the token file, chats.db) and, with a network grant, call your live store. If you want that, add --i-understand-live-shell.");

  if (options.understood && options.approval !== "all") throw new UsageError("--i-understand-live-shell goes only with --shell-approval all in a live chat");
}

/** The grants that open the network or loopback (store fence_grants.py: `network`, `own-mac` adds loopback, `all` holds both). The other grants open no connection. */
const OPENS_LOOPBACK = ["network", "own-mac", "all"];

/** A live store on another port is not in the sidecar's denied ports: a grant that opens the network or loopback could reach it without anyone asking. */
export function checkLiveStorePort(liveUrl: string, grants: readonly string[]): void {
  const port = new URL(liveUrl).port;
  const opens = grants.find((grant) => OPENS_LOOPBACK.includes(grant));

  if (port !== DEFAULT_LIVE_STORE_PORT && opens !== undefined) throw new UsageError(`--shell-grant ${opens} is not allowed when the live store is not on port ${DEFAULT_LIVE_STORE_PORT} (it is on ${port || "the default web port"}): the shell's fence does not know that port, so a command could reach your store`);
}

/** The sidecar answers or the turn does not run: its death between turns fails closed, and is said so. */
export async function identifyExecutor(executor: StoreClient | undefined): Promise<void> {
  try {
    await executor?.identify();
  } catch (error) {
    if (error instanceof StoreError && error.status === 0) throw new LiveRefusal("the shell helper stopped (its store does not answer): nothing was run. Leave the chat and start margin again");

    throw error;
  }
}
