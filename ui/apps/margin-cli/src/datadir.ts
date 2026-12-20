import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, statSync } from "node:fs";
import { TOKEN_SHAPE } from "./guard.js";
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
 * The store's start token at <dataDir>/ui-token. null unless the file is, as opened (no link followed), a regular file of this user with no group/other
 * bits, at most 256 bytes, holding only a urlsafe token of 16 to 128 characters. The token is never logged and never put in an error.
 */
export function readUiToken(dataDir: string): string | null {
  let fd: number;

  try {
    fd = openSync(join(dataDir, "ui-token"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }

  try {
    const stats = fstatSync(fd);

    if (!stats.isFile() || (stats.mode & 0o077) !== 0 || stats.size > MAX_TOKEN_FILE) return null;
    if (typeof process.getuid === "function" && stats.uid !== process.getuid()) return null;

    const text = readFileSync(fd, "utf8").trim();

    return TOKEN_SHAPE.test(text) ? text : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

const MAX_TOKEN_FILE = 256;
