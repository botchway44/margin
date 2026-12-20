// The folder named with --own-store or --data-dir. A folder name never starts with `--`: it would be the next flag taken for a name (`--own-store --plain`
// made a folder called "--plain"). Imports nothing heavy: the chat command and `chats` both load it.
import type { Flags } from "./args.js";
import { UsageError } from "./args.js";

/** the folder, or undefined when none was named; throws a usage error for a name that looks like a flag. `needed`: `--own-store` alone is not enough here. */
export function storeFolder(flags: Flags, needed = false): string | undefined {
  const folders: Array<[string, string | undefined]> = [["--data-dir", flags.string("data-dir")], ["--own-store", flags.string("own-store")]];

  for (const [name, value] of folders) {
    if (value !== undefined && value.startsWith("--")) throw new UsageError(`${name} needs a folder DIR, and "${value.slice(0, 40).replace(/[^\w.:/ -]/g, "?")}" looks like a flag`);
  }

  const folder = flags.string("own-store") ?? flags.string("data-dir");

  if (needed && folder === undefined && flags.has("own-store")) throw new UsageError("--own-store needs a folder DIR here (margin chats reads the chats kept in it)");

  return folder;
}
