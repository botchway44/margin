// The store's opened folder for a shell run, and the cleanup after it. The folder decides where a command starts and what it may write, so it is set, then
// READ BACK and compared before the model is asked anything: a store that did not take it (or kept an older one) is a refusal, never a guess.
import { LiveRefusal, real } from "./guard.js";
import type { StoreClient } from "./store-client.js";

/** What the shell starts in: `path` is the real path of --folder, or null with --no-cwd (the chat's own work folder). */
export async function openShellFolder(store: StoreClient, folder: string | null): Promise<{ path: string | null }> {
  const wanted = folder === null ? null : real(folder);
  const kept = await store.setOpenedFolder(wanted);
  const seen = await store.openedFolder();
  const same = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : real(a) === real(b));

  if (!same(kept, wanted) || !same(seen, wanted)) {
    throw new LiveRefusal(`the store did not open ${wanted ?? "no folder"} for the shell (it says ${seen ?? "none"} is open): nothing was run`);
  }

  return { path: wanted };
}

/** Stops every command of this chat that still runs, then closes the opened folder. Throws when something could not be done (the caller reports it). */
export async function cleanupShell(store: StoreClient, conversationId: string): Promise<void> {
  const problems: string[] = [];

  try {
    for (const id of await store.shellJobs(conversationId)) await store.stopShellJob(conversationId, id).catch((error: Error) => void problems.push(`could not stop shell job ${id}: ${error.message}`));
  } catch (error) {
    problems.push(`could not list the shell jobs: ${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    await store.setOpenedFolder(null);

    if ((await store.openedFolder()) !== null) problems.push("the store still has a folder open after the run");
  } catch (error) {
    problems.push(`could not close the opened folder: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (problems.length) throw new Error(`shell cleanup failed: ${problems.join("; ")}`);
}
