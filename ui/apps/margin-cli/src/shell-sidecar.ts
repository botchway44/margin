// The sidecar of a live chat with `--tools shell`: a store of its own (a headless-shell throwaway stack: own HOME, own data folder, a free port) started next to
// the chat and used ONLY to run commands, so the owner's live store is never asked to run anything or to open a folder (that folder is one global shared with the
// app). It is stopped on every way out: the chat ends, throws, is aborted, or the start itself fails or answers on a port it must not use.
import { UsageError } from "./args.js";
import { LiveRefusal, refuseLiveUrl, refuseNonLoopback } from "./guard.js";
import type { Stack, StackOptions } from "./stack.js";

export interface SidecarOptions {
  start: (options: StackOptions) => Promise<Stack>;
  /** `--shell-grant`: goes to the sidecar's own command line and nowhere else */
  grants: string[];
  /** the live store's address: the sidecar must be another one */
  liveUrl: string;
  /** where a warning goes (a stop that failed while something else was already failing) */
  warn(text: string): void;
}

/** Starts the sidecar, runs `run` with its address, and always stops it. A start that fails or gives an unusable address exits 4 and `run` never starts. */
export async function withShellSidecar<T>(options: SidecarOptions, run: (url: string) => Promise<T>): Promise<T> {
  let stack: Stack;

  try {
    stack = await options.start({ backgroundJobs: false, shellGrants: options.grants });
  } catch (error) {
    if (error instanceof UsageError || error instanceof LiveRefusal) throw error;

    throw new LiveRefusal(`the shell's own store could not be started (${error instanceof Error ? error.message : String(error)}): --tools shell was not offered`);
  }

  try {
    refuseNonLoopback(stack.url);
    refuseLiveUrl(stack.url, "the shell's own store");

    if (stack.url.replace(/\/+$/, "") === options.liveUrl.replace(/\/+$/, "")) throw new LiveRefusal("the shell's own store answers at the live store's address: nothing was run");

    if (!stack.headlessShell) throw new LiveRefusal("the shell's own store is not running its shell in headless mode: --tools shell was not offered");

    return await run(stack.url);
  } finally {
    try {
      await stack.stop();
    } catch (error) {
      options.warn(`margin-cli: the shell's own store did not stop cleanly: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
}
