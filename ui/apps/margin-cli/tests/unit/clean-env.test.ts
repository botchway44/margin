import { describe, expect, it } from "vitest";
import { CLI_ENV_ALLOWLIST, cleanedEnv, ensureCleanEnv, needsCleanEnv, strayNames, type CleanEnvProcess } from "../../src/clean-env.js";

const DIRTY = { GITHUB_TOKEN: "FAKE-GH", HOME: "/h", LANG: "C", MARGIN_API_KEY: "FAKE-M", PATH: "/usr/bin", SSH_AUTH_SOCK: "/s", UV_CACHE_DIR: "/c" };

function proc(env: NodeJS.ProcessEnv, execve?: CleanEnvProcess["execve"]): CleanEnvProcess {
  return { argv: ["/node", "/app/dist/bin.js", "ask"], env, execArgv: ["--no-warnings"], execPath: "/node", execve };
}

describe("which command lines need a clean environment", () => {
  it("stack always; ask only with the shell in --tools (either spelling); nothing else", () => {
    expect(needsCleanEnv(["stack"])).toBe(true);
    expect(needsCleanEnv(["stack", "--port", "1234"])).toBe(true);
    expect(needsCleanEnv(["ask", "--tools", "shell", "--no-cwd"])).toBe(true);
    expect(needsCleanEnv(["ask", "--tools=v1,files-write,shell"])).toBe(true);
    expect(needsCleanEnv(["chat", "--tools", "shell", "--folder", "/x"])).toBe(true);
    expect(needsCleanEnv(["chat", "--tools", "v1"])).toBe(false);
    expect(needsCleanEnv(["chat"])).toBe(false);
    expect(needsCleanEnv(["ask", "--tools", "v1"])).toBe(false);
    expect(needsCleanEnv(["ask", "--tools", "files-write"])).toBe(false);
    expect(needsCleanEnv(["ask", "--question", "shell"])).toBe(false);
    expect(needsCleanEnv(["ingest", "--tools", "shell"])).toBe(false);
    expect(needsCleanEnv(["seed"])).toBe(false);
    expect(needsCleanEnv([])).toBe(false);
  });
});

describe("the clean environment", () => {
  it("keeps the allowlisted names only, values untouched", () => {
    expect(cleanedEnv(DIRTY)).toEqual({ HOME: "/h", LANG: "C", MARGIN_CLI_CLEAN_ENV: "1", PATH: "/usr/bin", UV_CACHE_DIR: "/c" });
    expect(strayNames(DIRTY).sort()).toEqual(["GITHUB_TOKEN", "MARGIN_API_KEY", "SSH_AUTH_SOCK"]);
    expect(strayNames({ PATH: "/x", HOME: "/h" })).toEqual([]);
    expect(CLI_ENV_ALLOWLIST).toContain("HOME");
  });

  it("restarts this process (execve, same node, same script and arguments) with ONLY the clean environment", () => {
    const calls: { file: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
    const execve: CleanEnvProcess["execve"] = (file, args, env) => {
      calls.push({ args: args ?? [], env, file });

      throw new Error("replaced");
    };

    expect(() => ensureCleanEnv(proc(DIRTY, execve), ["ask", "--tools", "shell"])).toThrow("replaced");
    expect(calls).toEqual([{ args: ["/node", "--no-warnings", "/app/dist/bin.js", "ask"], env: { HOME: "/h", LANG: "C", MARGIN_CLI_CLEAN_ENV: "1", PATH: "/usr/bin", UV_CACHE_DIR: "/c" }, file: "/node" }]);
    expect(JSON.stringify(calls[0]?.env)).not.toContain("FAKE");
  });

  it("does nothing for a command that does not need it, or an environment that is already clean (no restart loop)", () => {
    const execve: CleanEnvProcess["execve"] = () => {
      throw new Error("must not run");
    };

    expect(ensureCleanEnv(proc(DIRTY, execve), ["ask", "--tools", "v1"])).toBeNull();
    expect(ensureCleanEnv(proc(cleanedEnv(DIRTY), execve), ["stack"])).toBeNull();
  });

  it("a system-added name (macOS adds __CF_USER_TEXT_ENCODING to every process) is not a stray; a restarted process never restarts again", () => {
    const execve: CleanEnvProcess["execve"] = () => {
      throw new Error("must not run");
    };

    expect(strayNames({ PATH: "/x", __CF_USER_TEXT_ENCODING: "0x1F5:0:0" })).toEqual([]);
    expect(ensureCleanEnv(proc({ MARGIN_CLI_CLEAN_ENV: "1", PATH: "/x", SOMETHING_ELSE: "v" }, execve), ["stack"])).toContain("SOMETHING_ELSE");
    expect(ensureCleanEnv(proc({ MARGIN_CLI_CLEAN_ENV: "1", PATH: "/x" }, execve), ["stack"])).toBeNull();
  });

  it("refuses (a sentence for exit 2) when it needs a clean environment and this Node cannot restart itself", () => {
    expect(ensureCleanEnv(proc(DIRTY, undefined), ["stack"])).toContain("process.execve");
    expect(ensureCleanEnv(proc(DIRTY, undefined), ["ask", "--tools", "v1"])).toBeNull();
  });
});

describe("chat with the shell keeps what the live chat itself reads", () => {
  it("the live store's address and data folder and the terminal's switches stay; a secret does not", () => {
    const clean = cleanedEnv({ AWS_SECRET_ACCESS_KEY: "x", MARGIN_DATA_DIR: "/d", MARGIN_STORE_URL: "http://127.0.0.1:8124", NO_COLOR: "1", PATH: "/bin", TERM: "xterm" });

    expect(Object.keys(clean).sort()).toEqual(["MARGIN_CLI_CLEAN_ENV", "MARGIN_DATA_DIR", "MARGIN_STORE_URL", "NO_COLOR", "PATH", "TERM"]);
  });
});
