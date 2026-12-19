// H-16 S0a: a long tool run must not lose the goal or its key details (board H-16: the pinned zone).
import { beforeEach, describe, expect, it } from "vitest";
import { resetTrimMemory } from "../../src/context-fit.js";
import { MidRunCompactor } from "../../src/midrun-compaction.js";
import { resetTokenScale } from "../../src/token-scale.js";
import type { ApiChatMessageData } from "../../src/types.js";
import { addStep, GOAL, newRun } from "./scripted.js";

// The loop the real run does: append the next step, then ask the compactor for the request to send.
async function runLoop(summaryText: string): Promise<ApiChatMessageData[][]> {
  const messages = newRun();
  const compactor = new MidRunCompactor({
    enabled: () => true,
    extraTokens: () => 0,
    summarize: async () => summaryText,
    windowTokens: () => 65_536,
  });
  const requests: ApiChatMessageData[][] = [];

  for (let step = 1; step <= 100; step += 1) {
    addStep(messages, step);
    requests.push(await compactor.prepare("long-run", messages));
  }

  return requests;
}

// The last 10 requests as plain text (system, user and summary messages included).
function lastTenTexts(requests: ApiChatMessageData[][]): string[] {
  return requests.slice(-10).map((request) => JSON.stringify(request));
}

beforeEach(() => {
  resetTokenScale();
  resetTrimMemory();
});

describe("goal survival over a 100-step run (window 65,536)", () => {
  // RED today: the pinned zone (H-16 S1) makes this pass; then remove .fails
  it.fails("the goal sentence and report-7.csv are word for word in each of the last 10 requests", async () => {
    const requests = await runLoop("Read several files and started the rename.");

    for (const text of lastTenTexts(requests)) {
      expect(text).toContain(GOAL);
      expect(text).toContain("report-7.csv");
    }
  });

  it("positive control: when the scripted summary keeps report-7.csv, the detail is in the last 10 requests", async () => {
    const requests = await runLoop("Read several files and started the rename. The output file must be called report-7.csv.");

    for (const text of lastTenTexts(requests)) {
      expect(text).toContain("report-7.csv");
    }
  });

  it.todo("look back by slide tool, 10 slides in a row guard, restart in the middle, cache bytes identical up to the pinned zone");
});
