// `margin-cli consolidate`: the `me/` consolidation, the scheduled "Learn from my chats" job (store/src/chatstore/me_job.py). In the app it runs once a day
// and ONLY after the person approved it (a signed approval the desktop app makes); the store refuses a run without it (schedule.py run_now).
// This command carries the same rule twice: it refuses without an explicit --approved, and it refuses when the store does not report the job as
// approved. It is not used by the benchmark. The job is looked up in the store (GET /api/memory/learned), not named here.
import type { EventSink } from "./events.js";
import { StoreClient } from "./store-client.js";

export class ConsolidationRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConsolidationRefused";
  }
}

export interface ConsolidateOptions {
  approved: boolean;
  /** how long to wait for the run (ms) */
  waitMs: number;
  sleep?: (ms: number) => Promise<void>;
}

export async function runConsolidate(store: StoreClient, options: ConsolidateOptions, sink: EventSink): Promise<void> {
  if (!options.approved) {
    throw new ConsolidationRefused('consolidate rewrites me/notes.md from recent chats and the app only runs it after the person approved it: pass --approved to say they did (the store still checks its own approval)');
  }

  const job = await store.consolidationJob();

  if (!job) throw new ConsolidationRefused("this store has no consolidation job (scheduled jobs are off)");

  if (!job.approved) throw new ConsolidationRefused("the store says the consolidation job is waiting for the person's approval: approve it on the Scheduled page of the app first");

  if (!job.enabled) throw new ConsolidationRefused("the consolidation job is paused");

  await store.runJob(job.id);

  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const deadline = Date.now() + options.waitMs;
  let state = "running";

  while (state === "running" && Date.now() < deadline) {
    await sleep(1000);
    state = (await store.consolidationJob())?.state ?? "unknown";
  }

  sink.emit({ command: "consolidate", data: { job: job.id, state }, event: "info" });
}
