// `margin-cli stack`: a throwaway chat store on a free port, with its own data folder and its own HOME (as desktop/test/helpers/stack.mjs does).
// The model server is started by the caller and passed on as --model / --summary-url / --embedding-url. Refuses the live ports and folders (guard.ts).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, mkdtempSync, openSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CLI_ORIGIN } from "./store-client.js";
import { claimDataFolder } from "./data-folder.js";
import { UsageError } from "./args.js";
import { LiveRefusal, refuseLiveFolder, refuseLivePort, refuseLiveUrl } from "./guard.js";

export interface StackOptions {
  /** the checkout that holds store/ (default: found from this file) */
  repoRoot?: string;
  port?: number;
  /** llama-server for scheduled jobs and `consolidate` (the store's --agent-url) */
  modelUrl?: string;
  /** llama-server that writes compaction summaries (the store's --summary-url) */
  summaryUrl?: string;
  /** an already-running embedding server for hybrid search (the store's --embedding-url) */
  embeddingUrl?: string;
  /** more store flags, e.g. --no-schedule */
  storeArgs?: string[];
  timeoutMs?: number;
  /** `--data-dir`: the data folder to use (made, or reused when a previous margin-cli made it); default: a new one in a temp folder. Only a folder the stack made is removed at the stop */
  dataDir?: string;
  /** `--keep`: leave the data folder in place after the stop, so it can be snapshotted (the folder's home is still removed) */
  keep?: boolean;
  /** `--background-jobs`: false starts the store with `--no-background-jobs` (skips page summaries, tree upgrades and the model pin observer; code-rule pins stay; the scheduler and the health probe are not covered: see `storeArgs` and `--no-schedule`). Default true, as the app. */
  backgroundJobs?: boolean;
  /** `--shell-grant`: what the owner opens for the store's headless shell (network, home-read, own-mac, git, all, path:DIR, path-write:DIR), passed to the store's own command line only */
  shellGrants?: string[];
  /** tests only (no flag reaches it): a fake home the store's shell fence denies as well as the real one (MARGIN_HEADLESS_EXTRA_HOME) */
  testExtraHome?: string;
}

export interface Stack {
  url: string;
  port: number;
  dataDir: string;
  home: string;
  pid: number;
  /** false when the checkout's store predates --headless-shell: it runs, but `ask --tools shell` will not use it */
  headlessShell: boolean;
  stop(): Promise<void>;
}

export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();

    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      server.close(() => (address && typeof address === "object" ? done(address.port) : fail(new Error("no port"))));
    });
  });
}

/** True when nothing listens on `port` (a health answer from an existing listener is no proof it is ours: the port is tried, not asked). */
export function portIsFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();

    server.once("error", () => done(false));
    server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
  });
}

/** The checkout this file lives in: the nearest parent that has store/pyproject.toml. */
export function findRepoRoot(from: string = import.meta.dirname): string {
  let dir = resolve(from);

  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, "store", "pyproject.toml"))) return dir;

    dir = dirname(dir);
  }

  throw new Error("could not find store/pyproject.toml above margin-cli: pass --repo");
}

async function healthy(url: string): Promise<boolean> {
  try {
    return (await fetch(`${url}/health`, { redirect: "error", signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

/**
 * `--repo` names a checkout to run the store from. A main clone (its `.git` is a folder) may be the one the owner's own Margin runs from, and `uv run`
 * there would touch its environment: only a linked worktree (its `.git` is a file) is taken when the checkout is named.
 */
export function refuseMainClone(repoRoot: string): void {
  if (existsSync(join(repoRoot, ".git", "HEAD"))) throw new LiveRefusal(`--repo ${repoRoot} is a main clone (its .git is a folder): the owner's own Margin may run from it. Use a git worktree of it`);
}

/** True when the checkout's store knows `--headless-shell`. An older checkout (the benchmark passes `--repo`) starts as it always did, and `ask --tools shell` refuses it. */
export function storeSupportsHeadlessShell(repoRoot: string): boolean {
  try {
    return readFileSync(join(repoRoot, "store", "src", "chatstore", "server.py"), "utf8").includes('"--headless-shell"');
  } catch {
    return false;
  }
}

/** True when the checkout's store takes `--shell-grant`. */
export function storeSupportsShellGrants(repoRoot: string): boolean {
  try {
    return readFileSync(join(repoRoot, "store", "src", "chatstore", "server.py"), "utf8").includes('"--shell-grant"');
  } catch {
    return false;
  }
}

/** The `uv run chatstore ...` arguments for a stack: the guards above have already run. */
export function stackArgs(options: StackOptions, port: number, headlessShell = true): string[] {
  const grants = headlessShell ? (options.shellGrants ?? []).flatMap((grant) => ["--shell-grant", grant]) : [];

  return [
    "run",
    "-q",
    "chatstore",
    "--port",
    String(port),
    "--no-sandbox",
    // the shell of a stack store is the headless one (no network, no reads of the real home, an environment allowlist) whenever the store has it: margin-cli
    // refuses to offer the shell on a store without it. A checkout from before the flag is started as it always was (the flag would make it exit)
    ...(headlessShell ? ["--headless-shell"] : []),
    "--traces-url",
    "",
    "--allow-origin",
    CLI_ORIGIN,
    // never the live chat model: a store with no model of its own points scheduled jobs at a port nothing listens on
    "--agent-url",
    options.modelUrl ?? "http://127.0.0.1:9",
    ...(options.summaryUrl ? ["--summary-url", options.summaryUrl] : []),
    ...(options.embeddingUrl ? ["--embedding-url", options.embeddingUrl] : []),
    ...(options.backgroundJobs === false ? ["--no-background-jobs"] : []),
    ...grants,
    ...(options.storeArgs ?? []),
  ];
}

/**
 * The environment names the store may inherit from the caller. A headless command can read the environment of any other process of the same user through
 * `sysctl KERN_PROCARGS2` and no sandbox rule closes it, so the store (and everything it starts) must hold nothing secret: tokens, keys and proxy credentials in the
 * caller's environment stop here. Not secrets, and kept: the search path, the locale, the temp folder, the time zone, and the two MARGIN_ switches below.
 */
export const STACK_ENV_ALLOWLIST: readonly string[] = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ", "USER", "LOGNAME", "MARGIN_BACKGROUND_JOBS", "MARGIN_SEARCH"];

/** The store's environment: the allowlisted names of the caller's, then the stack's own folders. The test-only extra home is set only by the test seam. */
export function stackEnv(base: NodeJS.ProcessEnv, own: Record<string, string>, testExtraHome?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};

  for (const name of STACK_ENV_ALLOWLIST) {
    const value = base[name];

    if (value !== undefined) env[name] = value;
  }

  Object.assign(env, own);

  if (testExtraHome) env.MARGIN_HEADLESS_EXTRA_HOME = testExtraHome;

  return env;
}

export async function startStack(options: StackOptions = {}): Promise<Stack> {
  if (options.repoRoot) refuseMainClone(options.repoRoot);

  const repoRoot = options.repoRoot ?? findRepoRoot();
  const port = options.port ?? (await freePort());

  refuseLivePort(port);

  if (options.port !== undefined && !(await portIsFree(port))) throw new Error(`port ${port} is already in use: margin-cli stack only starts a store on a port nothing listens on`);

  if (options.modelUrl) refuseLiveUrl(options.modelUrl, "--model");

  if (options.summaryUrl) refuseLiveUrl(options.summaryUrl, "--summary-url");

  if (options.embeddingUrl) refuseLiveUrl(options.embeddingUrl, "--embedding-url");

  const uvCache = process.env.UV_CACHE_DIR ?? join(homedir(), ".cache", "uv");
  const tmp = mkdtempSync(join(tmpdir(), "margin-cli-stack-"));
  const home = join(tmp, "home");

  refuseLiveFolder(tmp, "the stack folder");

  let dataDir: string;
  // a folder that was already there (a kept, fed one) is the caller's: it is used, and left in place at the stop whether or not --keep is given
  const wasThere = options.dataDir !== undefined && existsSync(resolve(options.dataDir));

  try {
    dataDir = claimDataFolder(options.dataDir ?? join(tmp, "data"));
  } catch (error) {
    rmSync(tmp, { force: true, recursive: true });

    throw error;
  }

  mkdirSync(home);

  const log = openSync(join(dataDir, "logs", "store.log"), "a");
  const url = `http://127.0.0.1:${port}`;
  const headlessShell = storeSupportsHeadlessShell(repoRoot);

  // a grant goes to a store that can take it, together with --headless-shell, or nowhere: a store that cannot report it would run without what the owner asked for
  if ((options.shellGrants?.length ?? 0) > 0 && !(headlessShell && storeSupportsShellGrants(repoRoot))) throw new UsageError("--shell-grant needs a store that has --headless-shell and --shell-grant: this checkout's store predates them");

  const args = stackArgs(options, port, headlessShell);
  const child: ChildProcess = spawn("uv", args, {
    cwd: join(repoRoot, "store"),
    env: stackEnv(process.env, { HOME: home, MARGIN_DATA_DIR: dataDir, UV_CACHE_DIR: uvCache }, options.testExtraHome),
    stdio: ["ignore", log, log],
    // its own process group: the stop ends `uv` and the store it started together, and a Ctrl-C or a hangup meant for margin-cli is not also delivered to the store
    detached: true,
  });
  const exited = new Promise<void>((done) => child.once("exit", () => done()));

  const keeps = options.keep === true || wasThere;
  // the signal goes to the whole group (a store that outlives its `uv` would still hold the folder); a group already gone is no error
  const killGroup = (signal: NodeJS.Signals): void => {
    try {
      process.kill(-(child.pid ?? 0), signal);
    } catch {
      child.kill(signal);
    }
  };
  const stop = async (): Promise<void> => {
    if (child.exitCode === null) {
      killGroup("SIGTERM");
      await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 5000))]);
    }

    // a store that ignored SIGTERM would still hold the folder: end it, so a kept folder is never one a store is writing to
    if (child.exitCode === null && child.signalCode === null) {
      killGroup("SIGKILL");
      await exited;
    }

    rmSync(home, { force: true, maxRetries: 8, recursive: true, retryDelay: 250 });

    // a data folder the stack made is removed with the stack folder, unless --keep; the stack folder itself goes once nothing is left in it
    if (!keeps) rmSync(dataDir, { force: true, maxRetries: 8, recursive: true, retryDelay: 250 });

    if (existsSync(tmp) && readdirSync(tmp).length === 0) rmSync(tmp, { force: true, recursive: true });
  };

  const deadline = Date.now() + (options.timeoutMs ?? 60000);

  while (!(await healthy(url))) {
    if (child.exitCode !== null || Date.now() > deadline) {
      await stop();

      throw new Error(`the chat store did not start on ${url} (${keeps ? `see its log in ${join(dataDir, "logs", "store.log")}` : "its log was in the stack folder, now removed"})`);
    }

    await new Promise<void>((done) => setTimeout(done, 250));
  }

  return { dataDir, headlessShell, home, pid: child.pid ?? 0, port, stop, url };
}
