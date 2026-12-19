// The shell's start and end for one run: the checks that must hold before a command can run (the folder rule, the folder's layout, the store's mode), the
// store's opened folder (set, read back, compared) and the cleanup. They live here, called by runAsk, so no caller of runAsk can skip them.
import { UsageError } from "./args.js";
import { LiveRefusal, real } from "./guard.js";
import { hasTopGit, refuseSharedRepository } from "./shell-folder.js";
import { type ShellMode, type StoreClient, StoreError } from "./store-client.js";

/** What one shell run keeps: whether this run opened the store's folder (only then is it this run's to close), and why the run was stopped as unsafe. */
export interface ShellRunState {
  opened: boolean;
  unsafe: string | null;
  /** the stop is about a nested repository or a refused folder: the owner must not run plain git there (NESTED_WARNING) */
  gitDanger: boolean;
  /** the folder the run opened and whether it had a top-level `.git` BEFORE the run (null until opened) */
  startFolder: string | null;
  gitBefore: boolean | null;
  abort: AbortController;
}

export function newShellRunState(): ShellRunState {
  return { abort: new AbortController(), gitBefore: null, gitDanger: false, opened: false, startFolder: null, unsafe: null };
}

/** True when the store says its fence is usable, in headless mode, and that it reports the processes a command left behind. */
export function modeIsSafe(mode: ShellMode | null): mode is ShellMode {
  return mode !== null && mode.available && mode.headless && mode.survivorReport;
}

/**
 * Everything that must be true before the shell is offered, in one place. `current` is the working folder (null with --no-cwd). The folder is judged on its
 * REAL path, the same one that is sent to the store. Throws UsageError (exit 2) or LiveRefusal (exit 4); nothing has run yet.
 */
export async function assertShellReady(store: StoreClient, folder: { flag: string | null; noCwd: boolean }, current: string | null): Promise<ShellMode> {
  if (!folder.flag && !folder.noCwd) throw new UsageError("--tools shell needs --folder DIR (a git clone --no-hardlinks, or a temp folder) or --no-cwd: it never runs in the folder margin-cli was started in");

  if (current !== null) refuseSharedRepository(real(current), "--folder");

  const mode = await store.shellMode();

  if (!modeIsSafe(mode)) throw new LiveRefusal(`the store at ${store.url} is not running its shell in headless mode with survivor reports (margin-cli stack starts it so; an app store or an older store does not): --tools shell was not offered`);

  return mode;
}

/**
 * The folder the shell starts in and may write: opened on the store, then READ BACK and compared with the real path. A store that already has a folder open
 * belongs to another run (one shell run per stack) and is refused, whatever it holds. `state.opened` is set only once this run's own open was accepted.
 */
export async function openShellFolder(store: StoreClient, folder: string | null, state: ShellRunState): Promise<{ path: string | null }> {
  const wanted = folder === null ? null : real(folder);
  const same = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : real(a) === real(b));
  const busy = (open: string): LiveRefusal => new LiveRefusal(`the store already has a folder open for a shell (${open}): one shell run per stack. Start another stack, or wait for that run to end`);
  const before = await store.openedFolder();
  const gitBefore = wanted === null ? null : hasTopGit(wanted);

  if (before !== null) throw busy(before);

  let kept: string | null;

  try {
    kept = await store.setOpenedFolder(wanted);
  } catch (error) {
    if (error instanceof StoreError && error.status === 409) throw busy("another run's folder");

    throw error;
  }

  state.opened = true;
  state.startFolder = wanted;
  state.gitBefore = gitBefore;

  const seen = await store.openedFolder();

  if (!same(kept, wanted) || !same(seen, wanted)) throw new LiveRefusal(`the store did not open ${wanted ?? "no folder"} for the shell (it says ${seen ?? "none"} is open): nothing was run`);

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
