// The folder a shell may work in: a self-contained copy, never the owner's own clone. Commands write there (git mv, git commit), so the layout is judged
// before anything runs: a linked worktree or submodule would write into another repository, a folder inside a repository would write that repository's
// `.git` from outside the fence, and a clone that shares object files by hard link would let a write inside the fence change the owner's clone.
import { lstatSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { LiveRefusal, real } from "./guard.js";

/** The most entries looked at under the folder for a nested `.git`, and under `.git/objects`: a bigger object store cannot be shown free of hard links, and is refused. */
const OBJECT_LIMIT = 400_000;
const TREE_LIMIT = 500_000;

function kind(path: string): "dir" | "file" | "link" | "none" {
  try {
    const stat = lstatSync(path);

    return stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "dir" : "file";
  } catch {
    return "none";
  }
}

/** True when a file under `dir` has more than one hard link (or when there are too many entries to tell). */
function sharesObjects(dir: string): boolean {
  const pending = [dir];
  let seen = 0;

  while (pending.length > 0) {
    const here = pending.pop() ?? "";
    let entries;

    try {
      entries = readdirSync(here, { withFileTypes: true });
    } catch {
      return true; // unreadable: it cannot be shown clean
    }

    for (const entry of entries) {
      if (++seen > OBJECT_LIMIT) return true;

      const path = join(here, entry.name);

      if (entry.isDirectory()) pending.push(path);
      else if (lstatSync(path).nlink > 1) return true;
    }
  }

  return false;
}

/** The first path below `dir` named `.git`, or the first file with more than one hard link (a folder, a file or a link), or null. Links are not followed. Null is only answered when the whole tree was looked at; a tree past the limit, or one that cannot be read, is answered with its top. */
function scanTree(dir: string): { nested: string | null; linked: string | null } {
  const pending = [dir];
  let seen = 0;

  while (pending.length > 0) {
    const here = pending.pop() ?? "";
    let entries;

    try {
      entries = readdirSync(here, { withFileTypes: true });
    } catch {
      return { linked: null, nested: here }; // unreadable: it cannot be shown clean
    }

    for (const entry of entries) {
      if (++seen > TREE_LIMIT) return { linked: null, nested: dir };

      const path = join(here, entry.name);

      if (entry.name === ".git" && here !== dir) return { linked: null, nested: path };

      if (entry.isDirectory()) {
        if (entry.name !== ".git") pending.push(path);
      } else if (entry.isFile() && lstatSync(path).nlink > 1) {
        // a write through this name changes the same file under another name, which may lie outside the folder
        return { linked: path, nested: null };
      }
    }
  }

  return { linked: null, nested: null };
}

/**
 * Throws a LiveRefusal (exit 4) unless `folder` is a temp folder or a `git clone --no-hardlinks` that nothing else shares. `what` names the flag in the message.
 */
export function refuseSharedRepository(folder: string, what: string): void {
  const path = real(folder);
  const git = join(path, ".git");
  const own = kind(git);

  if (own === "file" || own === "link") {
    throw new LiveRefusal(`${what} ${folder} has a .git that is a file or a link (a linked worktree or a submodule): its repository lives elsewhere and commands would write there. Clone it instead: git clone --no-hardlinks <source> <dir>`);
  }

  for (let up = dirname(path); ; up = dirname(up)) {
    if (kind(join(up, ".git")) !== "none") throw new LiveRefusal(`${what} ${folder} lies inside another repository (${up}): commands would write a .git outside the fence's working folder. Use a folder of its own, for example a git clone --no-hardlinks`);

    if (dirname(up) === up) break;
  }

  // a repository BELOW the top is not covered by the fence's .git protection (only the top .git is): refused, and so is a tree too big to look through
  const { linked, nested } = scanTree(path);

  if (linked !== null) throw new LiveRefusal(`${what} ${folder} holds a file with more than one hard link (${linked}): writing it would change it under its other names, which may be outside the folder. Copy the folder (git clone --no-hardlinks, cp -R) instead`);

  if (nested !== null) throw new LiveRefusal(`${what} ${folder} holds a git repository below its top (${nested}), which the fence does not protect (or its tree is too big to check): use a folder with one repository at its top and nothing nested`);

  if (own === "dir") {
    if (kind(join(git, "objects", "info", "alternates")) !== "none") throw new LiveRefusal(`${what} ${folder} borrows objects from another repository (.git/objects/info/alternates): clone it with git clone --no-hardlinks`);

    if (sharesObjects(join(git, "objects"))) throw new LiveRefusal(`${what} ${folder} shares object files with another clone by hard link (or its object store cannot be checked): clone it with git clone --no-hardlinks`);
  }
}

/** True when `folder` has a top-level `.git` of any kind (folder, file or link). */
export function hasTopGit(folder: string): boolean {
  return kind(join(folder, ".git")) !== "none";
}

/**
 * Only for a `.git` that existed BEFORE the run (a clone the owner made) and only without the `git` grant: the fence refused the config writes that would make git run model
 * code there (no filter, no text conversion, no external diff, no pager, no submodule, no file-system monitor). NEVER for a repository the model made: see NESTED_WARNING.
 */
export const HARDENED_DIFF = "git -c core.fsmonitor=false -c core.pager=cat -c submodule.recurse=false --no-pager diff --ignore-submodules=all --no-ext-diff --no-textconv";

/**
 * Said whenever a run was stopped because a nested repository or a refused folder was found. In a folder that had no `.git` when the run began (or with the `git` grant) the
 * model could configure a repository in one command (`filter.x.clean`, `include.path`, `git init --separate-git-dir`), and even the hardened diff then runs its code: the only safe
 * advice is to not run git there at all.
 */
export const NESTED_WARNING = `Do NOT run git in this folder at all (status, diff, log and format-patch can run code a model configured, and so can the hardened diff in a repository the model made). Delete the model-made .git first (and any folder it points to with gitdir or --separate-git-dir), then read the files directly or copy them out. The hardened diff \`${HARDENED_DIFF}\` is only for a .git that existed BEFORE the run, without the git grant.`;

/** Said at the end of a run in which a top-level `.git` appeared in a folder that had none. */
export const MODEL_MADE_GIT = "the model created a git repository here: do not run git in this folder; delete .git first";
