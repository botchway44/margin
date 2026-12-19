import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startStack, stackArgs, stackEnv, storeSupportsHeadlessShell, storeSupportsShellGrants } from "../../src/stack.js";
import { grantWarnings, parseGrants } from "../../src/grants.js";
import { UsageError } from "../../src/args.js";
import { run } from "../helpers/run.js";

describe("stack --background-jobs", () => {
  it("passes --no-background-jobs and no model when off", () => {
    const args = stackArgs({ backgroundJobs: false }, 41234);

    expect(args).toContain("--no-background-jobs");
    expect(args[args.indexOf("--agent-url") + 1]).toBe("http://127.0.0.1:9");
  });

  it("the default and on are unchanged: no switch is passed", () => {
    expect(stackArgs({}, 41234)).not.toContain("--no-background-jobs");
    expect(stackArgs({ backgroundJobs: true }, 41234)).not.toContain("--no-background-jobs");
  });

  it("a value other than on or off is a usage error", async () => {
    const ran = await run(["stack", "--background-jobs", "maybe"]);

    expect(ran.code).toBe(2);
    expect(ran.stderr).toContain("--background-jobs must be on or off");
  });
});

describe("stack always starts the store's shell in headless mode", () => {
  it("--headless-shell is in the arguments whatever the options are", () => {
    for (const options of [{}, { backgroundJobs: false }, { storeArgs: ["--no-schedule"] }, { modelUrl: "http://127.0.0.1:41001" }]) expect(stackArgs(options, 41234)).toContain("--headless-shell");
  });

  it("the test-only extra home never reaches the store from the caller's environment; only the test seam sets it", () => {
    const base = { MARGIN_HEADLESS_EXTRA_HOME: "/from/the/owner", PATH: "/usr/bin" };

    expect(stackEnv(base, { HOME: "/h" }).MARGIN_HEADLESS_EXTRA_HOME).toBeUndefined();
    expect(stackEnv(base, { HOME: "/h" }).HOME).toBe("/h");
    expect(stackEnv(base, { HOME: "/h" }, "/fake/home").MARGIN_HEADLESS_EXTRA_HOME).toBe("/fake/home");
    expect(base.MARGIN_HEADLESS_EXTRA_HOME).toBe("/from/the/owner");
  });
});

describe("a checkout from before --headless-shell (the benchmark passes --repo)", () => {
  const checkout = (source: string | null): string => {
    const root = mkdtempSync(join(tmpdir(), "margin-cli-old-store-"));

    mkdirSync(join(root, "store", "src", "chatstore"), { recursive: true });

    if (source !== null) writeFileSync(join(root, "store", "src", "chatstore", "server.py"), source);

    return root;
  };

  it("is probed from the store's own source, and an old one is started without the flag, as it always was", () => {
    const old = checkout('parser.add_argument("--no-sandbox", action="store_true")\n');
    const current = checkout('parser.add_argument("--headless-shell", action="store_true")\n');
    const empty = checkout(null);

    try {
      expect(storeSupportsHeadlessShell(old)).toBe(false);
      expect(storeSupportsHeadlessShell(current)).toBe(true);
      expect(storeSupportsHeadlessShell(empty)).toBe(false); // cannot be shown: no flag
      expect(stackArgs({}, 41234, storeSupportsHeadlessShell(old))).not.toContain("--headless-shell");
      expect(stackArgs({}, 41234, storeSupportsHeadlessShell(current))).toContain("--headless-shell");
      expect(stackArgs({ backgroundJobs: false }, 41234, false)).toEqual(stackArgs({ backgroundJobs: false }, 41234, true).filter((a) => a !== "--headless-shell"));
    } finally {
      for (const root of [old, current, empty]) rmSync(root, { force: true, recursive: true });
    }
  });
});

describe("stack --embedding-url", () => {
  it("is passed to the store as --embedding-url, like --summary-url", () => {
    const args = stackArgs({ embeddingUrl: "http://127.0.0.1:41130" }, 41234);

    expect(args[args.indexOf("--embedding-url") + 1]).toBe("http://127.0.0.1:41130");
    expect(stackArgs({}, 41234)).not.toContain("--embedding-url");
  });

  it("refuses a live port before anything starts, exit 4", async () => {
    for (const port of [8123, 8124, 6026, 8888]) {
      const ran = await run(["stack", "--embedding-url", `http://127.0.0.1:${port}`]);

      expect(ran.code, String(port)).toBe(4);
      expect(ran.stderr).toContain("live port");
      expect(ran.stderr).toContain("--embedding-url");
    }
  });
});

describe("the store's environment is an allowlist", () => {
  it("a token in the caller's environment never reaches the store; the stack's own folders and the allowlisted names do", () => {
    const base = { AWS_SECRET_ACCESS_KEY: "FAKE-AWS", GITHUB_TOKEN: "FAKE-GH", HOME: "/owners/home", HTTPS_PROXY: "http://user:FAKE@proxy", LANG: "en_US.UTF-8", MARGIN_API_KEY: "FAKE-MARGIN", MARGIN_BACKGROUND_JOBS: "off", PATH: "/usr/bin", SSH_AUTH_SOCK: "/tmp/agent", TMPDIR: "/tmp/x", UV_INDEX_URL: "https://u:FAKE@pypi" };
    const env = stackEnv(base, { HOME: "/stack/home", MARGIN_DATA_DIR: "/stack/data", UV_CACHE_DIR: "/c" });

    expect(env).toEqual({ HOME: "/stack/home", LANG: "en_US.UTF-8", MARGIN_BACKGROUND_JOBS: "off", MARGIN_DATA_DIR: "/stack/data", PATH: "/usr/bin", TMPDIR: "/tmp/x", UV_CACHE_DIR: "/c" });
    expect(JSON.stringify(env)).not.toContain("FAKE");
  });
});

describe("--shell-grant", () => {
  it("is parsed from comma lists and repeats, with exact names and absolute folders only", () => {
    expect(parseGrants(["network,home-read", "path:/a/b", "path-write:/c", "network"])).toEqual(["network", "home-read", "path:/a/b", "path-write:/c"]);
    expect(parseGrants(["git"])).toEqual(["git"]);

    for (const bad of ["Git", "GIT", "git-all", "Network", "everything", "path:relative", "path-write:", "net work", "ALL"]) expect(() => parseGrants([bad]), bad).toThrow(UsageError);
  });

  it("goes to the store's command line only with --headless-shell, and never without it", () => {
    expect(stackArgs({ shellGrants: ["network", "path:/a"] }, 41234, true).join(" ")).toContain("--shell-grant network --shell-grant path:/a");
    expect(stackArgs({ shellGrants: ["network"] }, 41234, false)).not.toContain("--shell-grant");
    expect(stackArgs({}, 41234, true)).not.toContain("--shell-grant");
  });

  it("is refused (usage, before a store is started) for a checkout whose store predates it", async () => {
    const root = mkdtempSync(join(tmpdir(), "margin-cli-old-grant-"));

    mkdirSync(join(root, "store", "src", "chatstore"), { recursive: true });
    writeFileSync(join(root, "store", "src", "chatstore", "server.py"), 'parser.add_argument("--headless-shell")\n');

    try {
      expect(storeSupportsShellGrants(root)).toBe(false);
      await expect(startStack({ port: 49555, repoRoot: join(root), shellGrants: ["network"] })).rejects.toThrow(/predates/);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("a bad grant on the command line is exit 2, and nothing is started", async () => {
    const ran = await run(["stack", "--shell-grant", "everything"]);

    expect(ran.code).toBe(2);
    expect(ran.stderr).toContain("is not a grant");
  });

  it("says loudly what home-read, own-mac and all open", () => {
    expect(grantWarnings([])).toEqual([]);
    expect(grantWarnings(["network", "path:/a"])).toEqual([]);
    expect(grantWarnings(["git"])).toEqual(["shell access: git (model-made .git config/hooks can run code when you later use git in this folder: you review the commands)"]);
    expect(grantWarnings(["home-read"]).join("\n")).toMatch(/~\/\.ssh, ~\/\.aws and ~\/\.config become readable.*send them out/);
    expect(grantWarnings(["own-mac"]).join("\n")).toContain("Apple Events");
    expect(grantWarnings(["all"])[0]).toContain("shell access: ALL (owner granted at launch)");
    expect(grantWarnings(["all"])).toHaveLength(3);
  });
});

describe("the environment the store receives", () => {
  it("keeps MARGIN_SEARCH and sets the stack's own HOME, data folder and uv cache", () => {
    const env = stackEnv({ MARGIN_SEARCH: "hybrid", HOME: "/real" }, { HOME: "/h", MARGIN_DATA_DIR: "/d", UV_CACHE_DIR: "/u" });

    expect(env).toMatchObject({ HOME: "/h", MARGIN_DATA_DIR: "/d", MARGIN_SEARCH: "hybrid", UV_CACHE_DIR: "/u" });
  });
});
