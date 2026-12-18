// `margin-cli snapshot --data-dir SRC --to DST`: a copy of a stopped store's data folder, the way one fed store serves many runs (each starts its own
// store on its own copy). It stops nothing and refuses while a store holds SRC. The copy is made whole, then its chats.db is brought to one file:
// opened on the COPY (so SQLite replays a WAL a killed store left behind), `wal_checkpoint(TRUNCATE)`, an integrity check, and the -wal and -shm
// files dropped. SRC is never opened.
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join, resolve } from "node:path";
import { LiveRefusal, refuseLiveFolder } from "./guard.js";
import { heldByStore, isMarginCliFolder, MARKER } from "./data-folder.js";

export interface SnapshotResult {
  from: string;
  to: string;
  /** the WAL pages that were folded into chats.db (0 after a clean stop) */
  walPages: number;
}

/** Every SQLite file in the folder: chats.db and the derived word indexes (index/*.sqlite, episodes). */
function databasesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(db|sqlite)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

function foldWal(db: string): number {
  const conn = new DatabaseSync(db);

  try {
    const row = conn.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    const pages = row && typeof row.log === "number" ? Math.max(row.log, 0) : 0;
    const check = conn.prepare("PRAGMA integrity_check").get();

    if (!check || check.integrity_check !== "ok") throw new Error(`the snapshot's chats.db failed its integrity check: ${String(check?.integrity_check)}`);

    return pages;
  } finally {
    conn.close();
  }
}

export function snapshotFolder(srcPath: string, toPath: string): SnapshotResult {
  const from = resolve(srcPath);
  const to = resolve(toPath);

  refuseLiveFolder(from, "--data-dir");
  refuseLiveFolder(to, "--to");

  if (!isMarginCliFolder(from)) throw new LiveRefusal(`--data-dir ${from} was not made by margin-cli (no ${MARKER} in it)`);

  if (heldByStore(from)) throw new LiveRefusal(`--data-dir ${from} is held by a running store: stop it first (a copy of a folder being written is not a snapshot)`);

  if (existsSync(to) && readdirSync(to).length > 0) throw new LiveRefusal(`--to ${to} is not empty: a snapshot never overwrites`);

  try {
    cpSync(from, to, { recursive: true, verbatimSymlinks: true });

    let walPages = 0;

    for (const db of databasesIn(to)) {
      walPages += foldWal(db);
      rmSync(`${db}-wal`, { force: true });
      rmSync(`${db}-shm`, { force: true });
    }

    rmSync(join(to, "watcher", "store.pid"), { force: true });

    return { from, to, walPages };
  } catch (error) {
    rmSync(to, { force: true, recursive: true });

    throw error;
  }
}
