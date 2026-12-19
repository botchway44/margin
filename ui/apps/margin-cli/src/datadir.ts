import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";

const NAME = ".margin";
const LEGACY_NAME = ".llama-ui-lab";

/**
 * The folder in use right now: ~/.margin, or ~/.llama-ui-lab while that is the only one (not moved yet).
 * MARGIN_DATA_DIR (a non-empty value) wins for a throwaway instance. TypeScript twin of data_dir() in
 * store/src/chatstore/datadir.py; nothing is ever moved here.
 */
export function dataDir(home: string, env: Record<string, string | undefined>): string {
  const override = env["MARGIN_DATA_DIR"];
  if (override !== undefined && override.length > 0) return override;

  const fresh = join(home, NAME);
  if (existsSync(fresh)) return fresh;

  const legacy = join(home, LEGACY_NAME);
  if (existsSync(legacy) && statSync(legacy).isDirectory()) return legacy;

  return fresh;
}

/**
 * The store's start token at <dataDir>/ui-token, trimmed. null when the file is missing, empty, a symlink,
 * or its mode has any group/other bit: a token file anyone else could read is not trusted. Never logs the token.
 */
export function readUiToken(dataDir: string): string | null {
  const file = join(dataDir, "ui-token");

  let stats: Stats;
  try {
    stats = lstatSync(file);
  } catch {
    return null;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) return null;
  if ((stats.mode & 0o077) !== 0) return null;

  const text = readFileSync(file, "utf8").trim();
  return text.length === 0 ? null : text;
}
