// C-466: write_file and edit_file run inside margin-cli itself, in temp folders only.
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolCall, ToolDefinition } from "@ggml-org/llama-harness";
import { runEditFile, runWriteFile, type FileWriteEnv } from "../../src/tools/file-write.js";
import { createRunTools, type ToolEnv } from "../../src/tools/index.js";
import { StoreClient, type GuardVerdict, type MemoryNotes } from "../../src/store-client.js";
import type { JsonObject } from "../../src/json.js";

function tempRoot(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "margin-c466-")));
}

function envFor(folder: string | null, extra: Partial<FileWriteEnv> = {}): FileWriteEnv {
  return { folder, extraRoots: [], home: null, live: [], ...extra };
}

describe("runWriteFile", () => {
  it("creates the file and its parent folders", () => {
    const root = tempRoot();
    const target = join(root, "a", "b", "note.txt");
    const out = runWriteFile({ path: target, content: "hello" }, envFor(root));
    expect(out.isError).toBe(false);
    expect(out.content).toBe(`file written successfully: ${target} (5 bytes)`);
    expect(readFileSync(target, "utf8")).toBe("hello");
  });

  it("overwrites an existing file", () => {
    const root = tempRoot();
    const target = join(root, "note.txt");
    writeFileSync(target, "old content");
    const out = runWriteFile({ path: target, content: "bye" }, envFor(root));
    expect(out.isError).toBe(false);
    expect(out.content).toBe(`file written successfully: ${target} (3 bytes)`);
    expect(readFileSync(target, "utf8")).toBe("bye");
  });

  it("refuses a path outside the folder", () => {
    const root = tempRoot();
    const target = join(tempRoot(), "x.txt");
    const out = runWriteFile({ path: target, content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/outside/);
    expect(existsSync(target)).toBe(false);
  });

  it("refuses a .. escape", () => {
    const root = tempRoot();
    mkdirSync(join(root, "inner"));
    // built by hand: path.join would normalise `inner/..` away, and the raw escape is what the tool must refuse
    const out = runWriteFile({ path: `${root}/inner/../escape.txt`, content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(existsSync(join(root, "escape.txt"))).toBe(false);
  });

  it("refuses a symlink inside pointing out", () => {
    const root = tempRoot();
    const folder = join(root, "folder");
    const outside = tempRoot();
    mkdirSync(folder);
    symlinkSync(outside, join(folder, "link"));
    const out = runWriteFile({ path: join(folder, "link", "x.txt"), content: "x" }, envFor(folder));
    expect(out.isError).toBe(true);
    expect(existsSync(join(outside, "x.txt"))).toBe(false);
  });

  it("refuses the target itself being a symlink", () => {
    const root = tempRoot();
    const real = join(root, "real.txt");
    writeFileSync(real, "x");
    symlinkSync(real, join(root, "link.txt"));
    const out = runWriteFile({ path: join(root, "link.txt"), content: "y" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/symlink/);
    expect(readFileSync(real, "utf8")).toBe("x");
  });

  it("refuses a .git path", () => {
    const root = tempRoot();
    const out = runWriteFile({ path: join(root, ".git", "config"), content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(existsSync(join(root, ".git", "config"))).toBe(false);
  });

  it("refuses a relative path", () => {
    const root = tempRoot();
    const out = runWriteFile({ path: "notes/x.txt", content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/absolute/);
  });
});

describe("runEditFile", () => {
  it("applies two edits at once", () => {
    const root = tempRoot();
    const target = join(root, "note.txt");
    writeFileSync(target, "alpha beta gamma");
    const edits = [{ old_text: "alpha", new_text: "ALPHA" }, { old_text: "gamma", new_text: "GAMMA" }];
    const out = runEditFile({ path: target, edits }, envFor(root));
    expect(out.isError).toBe(false);
    expect(out.content).toBe(`file edited: ${target} (2 edits)`);
    expect(readFileSync(target, "utf8")).toBe("ALPHA beta GAMMA");
  });

  it("refuses when old_text is not found and changes nothing", () => {
    const root = tempRoot();
    const target = join(root, "note.txt");
    writeFileSync(target, "alpha beta gamma");
    const out = runEditFile({ path: target, edits: [{ old_text: "zeta", new_text: "Z" }] }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/edit 1/);
    expect(readFileSync(target, "utf8")).toBe("alpha beta gamma");
  });

  it("refuses a duplicated old_text", () => {
    const root = tempRoot();
    const target = join(root, "note.txt");
    writeFileSync(target, "aa aa");
    const out = runEditFile({ path: target, edits: [{ old_text: "aa", new_text: "b" }] }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/2 times/);
    expect(readFileSync(target, "utf8")).toBe("aa aa");
  });

  it("refuses overlapping edits and leaves the file unchanged", () => {
    const root = tempRoot();
    const target = join(root, "note.txt");
    writeFileSync(target, "abcdef");
    const edits = [{ old_text: "abc", new_text: "X" }, { old_text: "bcd", new_text: "Y" }];
    const out = runEditFile({ path: target, edits }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/overlap/);
    expect(readFileSync(target, "utf8")).toBe("abcdef");
  });
});

describe("a link that leads into .git", () => {
  it("refuses write_file through a symlink into .git", () => {
    const root = tempRoot();
    const gitDir = join(root, ".git");
    mkdirSync(gitDir);
    symlinkSync(gitDir, join(root, "g"));
    const out = runWriteFile({ path: join(root, "g", "hooks", "pre-commit"), content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/inside \.git/);
    expect(existsSync(join(gitDir, "hooks", "pre-commit"))).toBe(false);
  });

  it("refuses edit_file through a symlink into .git", () => {
    const root = tempRoot();
    const gitDir = join(root, ".git");
    mkdirSync(gitDir);
    symlinkSync(gitDir, join(root, "g"));
    const out = runEditFile({ path: join(root, "g", "hooks", "pre-commit"), edits: [{ old_text: "a", new_text: "b" }] }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/inside \.git/);
    expect(existsSync(join(gitDir, "hooks", "pre-commit"))).toBe(false);
  });

  it("still writes a normal file in the same folder", () => {
    const root = tempRoot();
    mkdirSync(join(root, ".git"));
    symlinkSync(join(root, ".git"), join(root, "g"));
    const out = runWriteFile({ path: join(root, "notes.txt"), content: "hello" }, envFor(root));
    expect(out.isError).toBe(false);
    expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("hello");
  });
});

class AllowStore extends StoreClient {
  override async folderGuard(_convId: string, _tool: string, _args: JsonObject, folder: string | null, _toolCallId: string): Promise<GuardVerdict | null> {
    return { verdict: "allow", blocked: [], folder: folder ?? "", paths: [], reason: "" };
  }
}

function notesFor(folder: string | null): MemoryNotes {
  return { text: "", folderList: [], folderText: "", episodesDir: null, dataDir: folder, allowed: [], aliases: [], project: false };
}

function defFor(name: string): ToolDefinition {
  return { type: "function", function: { name, description: `test ${name}`, parameters: { type: "object", properties: {}, required: [] } } };
}

function envForRun(root: string): ToolEnv {
  return {
    store: new AllowStore("http://127.0.0.1:9"),
    modelUrl: "http://127.0.0.1:9",
    conversationId: "c466",
    folder: root,
    extraRoots: [],
    // the store's own folder is not the run's working folder: a dataDir of the temp root would make every write target look private to the app
    notes: notesFor(null),
    home: null,
    clock: () => new Date(0),
    live: [],
    write: true,
    shell: null,
  };
}

function toolCtx(): { update(content: string): void; pauseTimeout(): () => void } {
  return { update: () => {}, pauseTimeout: () => () => {} };
}

describe("dispatch wiring", () => {
  it("runs write_file in margin-cli itself when env.write is on", async () => {
    const root = tempRoot();
    const tool = createRunTools([defFor("write_file")], envForRun(root))[0];
    const target = join(root, "out.txt");
    const call: ToolCall = { id: "call1", type: "function", function: { name: "write_file", arguments: JSON.stringify({ path: target, content: "hi" }) } };
    const result = await tool.execute(call, toolCtx());
    expect(result.isError).toBeFalsy();
    expect(result.content).toMatch(/file written successfully/);
    expect(readFileSync(target, "utf8")).toBe("hi");
  });

  it("runs edit_file in margin-cli itself too", async () => {
    const root = tempRoot();
    const tool = createRunTools([defFor("edit_file")], envForRun(root))[0];
    const target = join(root, "note.txt");
    writeFileSync(target, "alpha beta");
    const call: ToolCall = { id: "call2", type: "function", function: { name: "edit_file", arguments: JSON.stringify({ path: target, edits: [{ old_text: "beta", new_text: "BETA" }] }) } };
    const result = await tool.execute(call, toolCtx());
    expect(result.isError).toBeFalsy();
    expect(result.content).toMatch(/file edited/);
    expect(readFileSync(target, "utf8")).toBe("alpha BETA");
  });
});

describe("C-481: a failed file tool says why", () => {
  it("write_file onto a folder reports the system's reason and the path form, instead of throwing", () => {
    const root = tempRoot();
    const target = join(root, "dir");
    mkdirSync(target);
    const out = runWriteFile({ path: target, content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/^write_file: could not write /);
    expect(out.content).toContain(target);
    expect(out.content).toMatch(/EISDIR/);
  });

  it("write_file under a parent that is a file reports the code (EEXIST or ENOTDIR)", () => {
    const root = tempRoot();
    writeFileSync(join(root, "plain"), "x");
    const out = runWriteFile({ path: join(root, "plain", "child.txt"), content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/EEXIST|ENOTDIR/);
  });

  it("edit_file on a folder reports why it could not read", () => {
    const root = tempRoot();
    const target = join(root, "dir");
    mkdirSync(target);
    const out = runEditFile({ path: target, edits: [{ old_text: "a", new_text: "b" }] }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/EISDIR/);
  });

  it("a ~ path is refused with the reason: ~ is not expanded", () => {
    const out = runWriteFile({ path: "~/notes.txt", content: "x" }, envFor(tempRoot()));
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/~ is not expanded/);
  });

  it("a relative path is refused with the work folder named as the place to start", () => {
    const root = tempRoot();
    const out = runWriteFile({ path: "a/b.txt", content: "x" }, envFor(root));
    expect(out.isError).toBe(true);
    expect(out.content).toContain(join(root, "a/b.txt"));
  });
});
