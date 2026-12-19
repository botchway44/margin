// `margin-cli chat`, end to end through a REAL pseudo-terminal: the CLI starts its own store, a SCRIPTED model answers (no big model), two lines are typed, and
// the test asserts STATE: both answers shown, the second request carries the first question (one chat), `bye (2 turns)`, exit 0, no store process of ours left.
// The fake home lives in the system temp folder; the owner's home, live ports and live folders are never touched. Needs macOS or Linux, python3 and uv.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

const has = (command: string): boolean => spawnSync("which", [command], { encoding: "utf8" }).status === 0;
const CAN_RUN = (process.platform === "darwin" || process.platform === "linux") && has("python3") && has("uv");

/** a tiny pty driver: it runs the command on a pseudo-terminal, types each line once the `you> ` prompt shows, and prints the transcript and the exit code */
const DRIVER = `
import os, pty, re, select, sys, time
cwd, node, bin_, model = sys.argv[1:5]
lines = sys.argv[5:]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.execv(node, [node, bin_, "chat", "--model", model, "--no-cwd", "--window", "32768"])
buf = b""
def wait_prompt(count, timeout):
    global buf
    end = time.time() + timeout
    while time.time() < end:
        if buf.count(b"you> ") >= count:
            return True
        ready, _, _ = select.select([fd], [], [], 1)
        if ready:
            try:
                data = os.read(fd, 4096)
            except OSError:
                return False
            if not data:
                return False
            buf += data
    return False
ok = True
for index, line in enumerate(lines):
    ok = wait_prompt(index + 1, 150) and ok
    os.write(fd, (line + "\\n").encode())
ok = wait_prompt(len(lines) + 1, 150) and ok
end = time.time() + 60
while time.time() < end:
    ready, _, _ = select.select([fd], [], [], 1)
    if ready:
        try:
            data = os.read(fd, 4096)
        except OSError:
            break
        if not data:
            break
        buf += data
_, status = os.waitpid(pid, 0)
code = os.waitstatus_to_exitcode(status)
text = re.sub(r"\\x1b\\[[0-9;?]*[A-Za-z]", "", buf.decode(errors="ignore")).replace("\\r", "")
print("PROMPTS_OK=" + str(ok))
print("EXIT=" + str(code))
print("----")
print(text)
`;

let base: string;
let model: ScriptedModel;

/** pids of processes that look like a store or llama server (compared before and after, so other work on the machine is left alone) */
function serverPids(): Set<number> {
  const rows = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n");

  return new Set(
    rows
      .filter((row) => /chatstore|llama-server/.test(row) && !row.includes("vitest"))
      .map((row) => Number(row.trim().split(/\s+/)[0]))
      .filter((pid) => Number.isInteger(pid)),
  );
}

beforeAll(async () => {
  if (!CAN_RUN) return;

  base = mkdtempSync(join(tmpdir(), "margin-cli-chat-e2e-"));
  mkdirSync(join(base, "home"));
  writeFileSync(join(base, "driver.py"), DRIVER);
  model = await startScriptedModel([{ text: "ANSWER-ONE" }, { text: "ANSWER-TWO" }]);
}, 60000);

afterAll(async () => {
  if (!CAN_RUN) return;

  await model.close();
  rmSync(base, { force: true, recursive: true });
});

describe.skipIf(!CAN_RUN)("margin-cli chat on a pseudo-terminal", () => {
  it("answers two lines in one chat, says bye (2 turns), exits 0 and leaves no store behind", () => {
    const bin = resolve("dist/bin.js");

    expect(existsSync(bin)).toBe(true);

    const before = serverPids();
    const ran = spawnSync("python3", ["-I", join(base, "driver.py"), base, process.execPath, bin, model.url, "first question QZX1", "second question QZX2", "/quit"], {
      encoding: "utf8",
      env: { ...process.env, HOME: join(base, "home") },
      timeout: 400000,
    });

    expect(ran.status, ran.stderr).toBe(0);

    const out = ran.stdout;

    expect(out).toContain("PROMPTS_OK=True");
    expect(out).toContain("EXIT=0");
    expect(out).toContain("you> ");
    expect(out).toContain("ANSWER-ONE");
    expect(out).toContain("ANSWER-TWO");
    expect(out).toContain("bye (2 turns)");

    // the scripted model saw both questions, and the second request carries the first (one chat, one history)
    const bodies = model.chats.map((body) => JSON.stringify(body));
    const questions = bodies.filter((body) => body.includes("QZX"));

    expect(questions.length).toBeGreaterThanOrEqual(2);
    expect(bodies.find((body) => body.includes("QZX2"))).toContain("QZX1");

    // nothing of ours survives: every store or llama process now running was already running before
    const leftover = [...serverPids()].filter((pid) => !before.has(pid));

    expect(leftover).toEqual([]);
  }, 420000);
});
