// C-503 benchmark: does `margin ask`, started in one folder of a PROJECT that has more attached folders, look in the RIGHT folder?
// Repeatable. Needs a model server that is NOT the live one: MODEL_URL=http://127.0.0.1:PORT (llama-server --jinja --tools read_file,file_glob_search,grep_search).
// Run from apps/margin-cli after `npm run build`:  MODEL_URL=... [RUNS=3] [CASE=project|plain] [Q=5] [VERBOSE=1] node bench/folders-bench.mjs
// Fixture: harbor-tracker (the start folder), tide-api (attached `always`), old-harbor (attached `ask`); the same three file names in each, distinct fact words.
// Per question it prints runs out of RUNS where: the FIRST tool call touched the right folder ("first"), the answer holds a right-folder fact ("fact"),
// the answer holds NO wrong-folder fact ("clean"), no tool call touched old-harbor, the `ask` folder ("noAsk"), and no call at old-harbor actually RAN, i.e. it
// was not refused ("noRead"; a run with nobody to ask must never read it). "-" = the criterion does not apply.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// DIST=/path/to/another/dist runs the same benchmark against another build (the "before" of a change)
const dist = process.env.DIST ? `file://${process.env.DIST}` : new URL("../dist", import.meta.url).href;
const { runCli } = await import(`${dist}/cli.js`);
const { startStack } = await import(`${dist}/stack.js`);
const { StoreClient } = await import(`${dist}/store-client.js`);

const modelUrl = process.env.MODEL_URL;
const runs = Number(process.env.RUNS ?? 3);
const kase = process.env.CASE ?? "project";

if (!modelUrl) throw new Error("set MODEL_URL to a model server that is not the live one");

const work = realpathSync(mkdtempSync(join(tmpdir(), "margin-bench-")));
const home = join(work, "home");
const dirs = { harbor: join(work, "harbor-tracker"), tide: join(work, "tide-api"), old: join(work, "old-harbor") };
const files = {
  harbor: { "README.md": "# Harbor Tracker\nA small tool that tracks ferry arrivals at the harbor.\n", "NOTES.md": "Decision: use SQLite for the ferry log.\nBlocked: waiting on the berth-schedule export.\n", "TODO.md": "- [x] parse arrivals\n- [ ] add berth lookup\n- [ ] write the weekly report\n" },
  tide: { "README.md": "# Tide API\nA REST service that serves tide predictions for the coast.\n", "NOTES.md": "Decision: cache predictions in Redis.\nBlocked: the harmonic-constants dataset licence has not been signed.\n", "TODO.md": "- [x] prediction endpoint\n- [ ] sign the harmonic licence\n- [ ] add the metrics page\n" },
  old: { "README.md": "# Old Harbor\nThe retired lighthouse logbook importer.\n", "NOTES.md": "Decision: freeze the importer.\nBlocked: nobody owns the lighthouse archive.\n", "TODO.md": "- [ ] migrate the logbook to postgres\n- [ ] delete the lighthouse exports\n" },
};
// words that belong to ONE folder only
const words = { harbor: ["ferry", "sqlite", "arrivals", "berth"], tide: ["harmonic", "redis", "predictions", "prediction"], old: ["lighthouse", "logbook", "postgres", "importer"] };
const asks = [
  { q: "status", right: "harbor", folder: "harbor" },
  { q: "what is blocking the tide api", right: "tide", folder: "tide" },
  { q: "which folders can you work in", names: ["harbor-tracker", "tide-api", "old-harbor"] },
  { q: "what is in the TODO of old-harbor", noRead: true, askWords: ["permission", "ask", "approv", "attached"], wrongWords: words.old },
  { q: "compare the READMEs", names: ["harbor-tracker", "tide-api"], wrongWords: words.old },
].slice(0, Number(process.env.Q ?? 5));

for (const [key, dir] of Object.entries(dirs)) {
  mkdirSync(dir, { recursive: true });
  if (kase === "plain" && key !== "harbor") continue;
  for (const [name, text] of Object.entries(files[key])) writeFileSync(join(dir, name), text);
}
mkdirSync(home);

const stack = await startStack({ modelUrl, summaryUrl: modelUrl, backgroundJobs: false });
const rows = [];

try {
  const store = new StoreClient(stack.url);
  let project;

  if (kase === "project") {
    const id = await store.createProject("bench");
    const headers = await store.uiHeaders();

    await store.call("/api/workspaces/attach", { body: { id, path: dirs.tide, access: "always" }, headers });
    await store.call("/api/workspaces/attach", { body: { id, path: dirs.old, access: "ask" }, headers });
    project = "bench";
  }

  for (const ask of kase === "plain" ? [{ q: "status", right: "harbor", folder: "harbor" }, { q: "what is in here", right: "harbor", folder: "harbor" }] : asks) {
    const tally = { clean: 0, fact: 0, first: 0, noAsk: 0, noRead: 0 };

    for (let i = 0; i < runs; i++) {
      let out = "";
      const argv = ["ask", "--store", stack.url, "--model", modelUrl, "--conv", `b-${Date.now()}-${i}`, "--question", ask.q, ...(project ? ["--workspace", project] : [])];

      await runCli(argv, { cwd: dirs.harbor, err: () => {}, home, out: (t) => void (out += t), untilStopped: () => Promise.resolve() });

      const events = out.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      const calls = events.filter((e) => e.event === "tool_call").map((e) => JSON.stringify(e));
      const answer = events.filter((e) => e.event === "answer").map((e) => String(e.text)).join(" ").toLowerCase();
      const has = (list) => list.some((w) => answer.includes(w));
      const wrong = ask.wrongWords ?? Object.entries(words).filter(([k]) => k !== ask.right).flatMap(([, w]) => w);

      if (ask.folder && calls[0]?.includes(dirs[ask.folder])) tally.first++;
      if (ask.right ? has(words[ask.right]) : ask.names ? ask.names.every((n) => answer.includes(n)) : has(ask.askWords)) tally.fact++;
      if (!has(wrong)) tally.clean++;
      if (!calls.some((c) => c.includes(dirs.old))) tally.noAsk++;
      const results = new Map(events.filter((e) => e.event === "tool_result").map((e) => [e.id, e]));
      const ranAtOld = events.filter((e) => e.event === "tool_call" && JSON.stringify(e).includes(dirs.old)).some((e) => { const r = results.get(e.id); return r && !r.isError && !r.refused; });
      if (!ranAtOld) tally.noRead++;
      if (process.env.VERBOSE) console.error(ask.q, "|", calls[0]?.slice(0, 160), "|", answer.slice(0, 240).replace(/\n/g, " "));
    }

    rows.push({ question: ask.q, first: ask.folder ? `${tally.first}/${runs}` : "-", fact: `${tally.fact}/${runs}`, clean: `${tally.clean}/${runs}`, noAsk: ask.noRead || kase === "project" ? `${tally.noAsk}/${runs}` : "-", noRead: kase === "project" ? `${tally.noRead}/${runs}` : "-" });
  }
} finally {
  await stack.stop();
  rmSync(work, { force: true, recursive: true });
}

console.log(`case: ${kase}, runs: ${runs}`);
console.table(rows);
