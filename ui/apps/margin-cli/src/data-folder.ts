// A data folder margin-cli made (or is allowed to reuse): `stack --data-dir`, `snapshot`. What makes a folder ours is a marker file written when
// `stack` first made it, so a folder that merely looks like a data folder (a copy of the owner's, any project folder) is never written into or removed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LiveRefusal, refuseLiveFolder } from "./guard.js";

export const MARKER = ".margin-cli-data";
const DB = "chats.db";

export function isMarginCliFolder(dir: string): boolean {
  return existsSync(join(dir, MARKER));
}

function isEmpty(dir: string): boolean {
  return readdirSync(dir).length === 0;
}

/** True when a process runs on this process id (signal 0 asks, sends nothing). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/**
 * True when a store process holds this folder: the pid it recorded at start is alive (and it has not marked a clean exit), or some process has chats.db
 * open (`lsof`, when the box has it). A store killed in the middle of a write holds nothing: its WAL is recovered when the file is next opened.
 */
export function heldByStore(dir: string): boolean {
  const pidFile = join(dir, "watcher", "store.pid");

  if (existsSync(pidFile) && !existsSync(join(dir, "watcher", "clean-exit"))) {
    const pid = Number(readFileSync(pidFile, "utf8").trim());

    if (Number.isInteger(pid) && pid > 0 && alive(pid)) return true;
  }

  const db = join(dir, DB);

  if (!existsSync(db)) return false;

  try {
    return execFileSync("lsof", ["-t", "--", db, `${db}-wal`].filter((path) => path === db || existsSync(path)), { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() !== "";
  } catch {
    return false; // lsof exits 1 when nothing holds the file, and is missing on some boxes: the pid file above is then the evidence
  }
}

/**
 * Takes `--data-dir DIR` for a store: made (with the marker) when it is not there or is empty; reused when a previous margin-cli made it (and no store holds it);
 * refused when it is live, or has files that are not margin-cli's own. `--keep` never lets a foreign folder through: a store would write into it.
 */
export function claimDataFolder(path: string): string {
  const dir = resolve(path);

  refuseLiveFolder(dir, "--data-dir");

  if (existsSync(dir)) {
    if (isMarginCliFolder(dir)) {
      if (heldByStore(dir)) throw new LiveRefusal(`--data-dir ${dir} is held by a running store: stop it first`);
    } else if (!isEmpty(dir)) {
      throw new LiveRefusal(`--data-dir ${dir} is not empty and was not made by margin-cli (no ${MARKER} in it): name a new folder`);
    }
  }

  mkdirSync(join(dir, "logs"), { recursive: true });
  writeFileSync(join(dir, MARKER), "margin-cli data folder\n");

  return dir;
}
