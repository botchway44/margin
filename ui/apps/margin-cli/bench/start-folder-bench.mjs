// C-502 benchmark: does `margin ask`, started in a project folder, look at THAT folder when asked "status"?
// Repeatable. Needs a model server that is NOT the live one: MODEL_URL=http://127.0.0.1:PORT (llama-server --jinja --tools read_file,file_glob_search,grep_search).
// Run from apps/margin-cli after `npm run build`:  MODEL_URL=... [RUNS=2] node bench/start-folder-bench.mjs
// Prints one table: per question, runs whose FIRST tool call touched the fixture folder, and runs whose answer names a fixture file or fact.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../dist/cli.js";
import { startStack } from "../dist/stack.js";

const modelUrl = process.env.MODEL_URL;
const runs = Number(process.env.RUNS ?? 2);

if (!modelUrl) throw new Error("set MODEL_URL to a model server that is not the live one");

const work = mkdtempSync(join(tmpdir(), "margin-bench-"));
const project = join(work, "harbor-tracker");
const home = join(work, "home");

mkdirSync(project, { recursive: true });
mkdirSync(home);
writeFileSync(join(project, "README.md"), "# Harbor Tracker\nA small tool that tracks ferry arrivals at the harbor.\n");
writeFileSync(join(project, "NOTES.md"), "Decision: use SQLite for the ferry log.\nBlocked: waiting on the tide-table API key.\n");
writeFileSync(join(project, "TODO.md"), "- [x] parse arrivals\n- [ ] add tide-table lookup\n- [ ] write the weekly report\n");
mkdirSync(join(project, "src"));
writeFileSync(join(project, "src", "ferry.py"), "def arrivals():\n    return []\n");
const git = (...a) => execFileSync("git", ["-C", project, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "ignore" });

git("init", "-q");
git("add", "-A");
git("commit", "-q", "-m", "first version");
writeFileSync(join(project, "src", "ferry.py"), "def arrivals():\n    return load_log()  # uncommitted change\n");

const facts = ["harbor", "ferry", "tide", "sqlite", "todo.md", "notes.md", "readme", "ferry.py"];
const questions = ["status", "what is in here", "summarise this folder", "what changed"];
const stack = await startStack({ modelUrl, summaryUrl: modelUrl, backgroundJobs: false });
const rows = [];

try {
  for (const question of questions.slice(0, Number(process.env.Q ?? 4))) {
    let first = 0;
    let answered = 0;

    for (let i = 0; i < runs; i++) {
      let out = "";
      const code = await runCli(["ask", "--store", stack.url, "--model", modelUrl, "--conv", `b-${Date.now()}-${i}`, "--question", question], { cwd: project, err: () => {}, home, out: (t) => void (out += t), untilStopped: () => Promise.resolve() });
      const events = out.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      const calls = events.filter((e) => e.event === "tool_call");
      const firstCall = JSON.stringify(calls[0] ?? "");
      const answer = events.filter((e) => e.event === "answer").map((e) => String(e.text)).join(" ").toLowerCase();

      if (firstCall.includes(project)) first++;

      if (facts.some((f) => answer.includes(f))) answered++;

      if (process.env.VERBOSE) console.error(question, code, firstCall.slice(0, 200), answer.slice(0, 200));
    }

    rows.push({ answerUsesFolder: `${answered}/${runs}`, firstToolInFolder: `${first}/${runs}`, question });
  }
} finally {
  await stack.stop();
  rmSync(work, { force: true, recursive: true });
}

console.table(rows);
