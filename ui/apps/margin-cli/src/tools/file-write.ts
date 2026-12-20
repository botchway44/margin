// C-466: write_file and edit_file run inside margin-cli itself, confined to the chat's work folder. The server's copies of these two tools can only write
// under /tmp, so the execution moves here; the definitions stay as the server lists them. The gate: an absolute path, no `..`, no `.git` segment, no live
// Margin folder, the target is not a symlink, and the real path (links followed, the deepest existing parent real) stays inside env.folder or env.extraRoots.
import { blockedLivePaths, type ToolOutput } from "@margin/agent-core";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fsPaths, isInsideFolder } from "../guard.js";

/** What the two tools need to know to confine a path: the chat's work folder, more roots, the home folder, and the owner's live Margin folders. */
export interface FileWriteEnv {
  folder: string | null;
  extraRoots: readonly string[];
  home: string | null;
  live: readonly string[];
  /** the live store only: the chat's own folder inside a live folder stays open */
  allowedLiveRoot?: string | null;
}

export interface FileEdit {
  old_text: string;
  new_text: string;
}

function ok(content: string): ToolOutput {
  return { content, isError: false };
}

function refuse(content: string): ToolOutput {
  return { content, isError: true };
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Where a path must stay: the chat's work folder and the extra roots, each judged on its real path. */
function rootsOf(env: FileWriteEnv): string[] {
  return env.folder === null ? [...env.extraRoots] : [env.folder, ...env.extraRoots];
}

/** The real path of the deepest existing parent of `path`, with the missing tail re-attached, so a link in the tail cannot lead out. */
function realTarget(raw: string): string | null {
  const full = resolve(raw);
  let parent = full;

  while (!existsSync(parent)) {
    const up = dirname(parent);

    if (up === parent) return null;
    parent = up;
  }

  const kept: string[] = [];
  let cursor = full;

  while (cursor !== parent && kept.length < 1000) {
    kept.unshift(basename(cursor));
    cursor = dirname(cursor);
  }

  return join(realpathSync(parent), ...kept);
}

/** Why a path was not absolute, and what to send instead: "~" is never expanded here, and a relative path is not judged against any folder. */
function absoluteHint(raw: string, env: FileWriteEnv): string {
  const tilde = raw === "~" || raw.startsWith("~/") ? "A leading ~ is not expanded by this tool. " : "";
  const suggestion = env.folder === null ? "" : ` For example: ${join(env.folder, tilde ? raw.replace(/^~\/?/, "") : raw)}`;

  return `${tilde}Use an absolute path inside the work folder.${suggestion}`;
}

/** The system's own reason for a failed file operation (its code and text), so the model is told why and not only that. */
function reasonOf(error: Error): string {
  const code = "code" in error && typeof error.code === "string" ? `${error.code}: ` : "";

  return `${code}${error.message}`;
}

/** The gate every path passes, in order; null when the path is allowed and the target is where it really leads. */
function gate(raw: string, tool: string, env: FileWriteEnv): { target: string } | { refusal: ToolOutput } {
  if (!isAbsolute(raw)) return { refusal: refuse(`${tool}: ${raw} is not an absolute path. ${absoluteHint(raw, env)}`) };

  const segments = raw.split("/");

  if (segments.includes("..")) return { refusal: refuse(`${tool}: refusing a path with a .. segment: ${raw}`) };
  if (segments.includes(".git")) return { refusal: refuse(`${tool}: refusing a .git path: ${raw}`) };

  const live = blockedLivePaths(tool, { path: raw }, { allowed: env.allowedLiveRoot ?? null, folder: env.folder, home: env.home, live: env.live }, fsPaths);

  if (live.length) return { refusal: refuse(`Blocked: ${live.join(", ")} is the owner's live Margin data, which margin-cli never reads or writes.`) };

  if (env.folder === null) return { refusal: refuse(`${tool}: no work folder is open, so nothing can be written. Refusing ${raw}.`) };

  if (isSymlink(raw)) return { refusal: refuse(`${tool}: the target ${raw} is a symlink; refusing to write through a link.`) };

  const target = realTarget(raw);

  if (target === null || !rootsOf(env).some((root) => isInsideFolder(target, root))) {
    return { refusal: refuse(`${tool}: ${raw} resolves outside the work folder (or a root of it). Refusing.`) };
  }

  const root = rootsOf(env).find((candidate) => isInsideFolder(target, candidate)) ?? "";
  const below = relative(root, target);

  if (below.split("/").includes(".git")) {
    return { refusal: refuse(`${tool}: refusing a .git path (the real target is inside .git): ${raw}`) };
  }

  return { target };
}

/** write_file: create or replace the file, making the parent folders. The reply names the path and the size in bytes. */
export function runWriteFile(args: { path: string; content: string }, env: FileWriteEnv): ToolOutput {
  const gated = gate(args.path, "write_file", env);

  if ("refusal" in gated) return gated.refusal;

  try {
    mkdirSync(dirname(gated.target), { recursive: true });
    writeFileSync(gated.target, args.content);
  } catch (error) {
    return refuse(`write_file: could not write ${args.path} (the path as given; the real target is ${gated.target}): ${error instanceof Error ? reasonOf(error) : String(error)}. Nothing was written.`);
  }

  return ok(`file written successfully: ${args.path} (${Buffer.byteLength(args.content, "utf8")} bytes)`);
}

/** Every place `needle` occurs in `text`, non-overlapping, in order. */
function occurrences(text: string, needle: string): number[] {
  const found: number[] = [];
  let at = text.indexOf(needle);

  while (at !== -1) {
    found.push(at);
    at = text.indexOf(needle, at + Math.max(needle.length, 1));
  }

  return found;
}

interface Range {
  start: number;
  end: number;
  newText: string;
}

/** edit_file: each old_text must occur exactly once in the ORIGINAL content and the matches must not overlap; all are applied or none. */
export function runEditFile(args: { path: string; edits: FileEdit[] }, env: FileWriteEnv): ToolOutput {
  const gated = gate(args.path, "edit_file", env);

  if ("refusal" in gated) return gated.refusal;

  let text: string;

  try {
    text = readFileSync(gated.target, "utf8");
  } catch (error) {
    return refuse(`edit_file: cannot read ${args.path} (the path as given; the real target is ${gated.target}): ${error instanceof Error ? reasonOf(error) : String(error)}. Nothing was changed.`);
  }

  const ranges: Range[] = [];

  for (const [index, edit] of args.edits.entries()) {
    const at = occurrences(text, edit.old_text);

    if (at.length === 0) return refuse(`edit_file: edit ${index + 1}: old_text not found in ${args.path}; nothing was changed.`);
    if (at.length > 1) return refuse(`edit_file: edit ${index + 1}: old_text occurs ${at.length} times in ${args.path}; it must occur exactly once. Nothing was changed.`);

    ranges.push({ start: at[0], end: at[0] + edit.old_text.length, newText: edit.new_text });
  }

  for (const [j, right] of ranges.entries()) {
    for (const [i, left] of ranges.entries()) {
      if (i !== j && right.start < left.end && left.start < right.end) {
        return refuse(`edit_file: edit ${j + 1} overlaps edit ${i + 1}; nothing was changed.`);
      }
    }
  }

  let out = text;

  for (const range of [...ranges].sort((a, b) => b.start - a.start)) out = out.slice(0, range.start) + range.newText + out.slice(range.end);

  try {
    writeFileSync(gated.target, out);
  } catch (error) {
    return refuse(`edit_file: could not write ${args.path} (the path as given; the real target is ${gated.target}): ${error instanceof Error ? reasonOf(error) : String(error)}. Nothing was changed.`);
  }

  return ok(`file edited: ${args.path} (${args.edits.length} edits)`);
}
