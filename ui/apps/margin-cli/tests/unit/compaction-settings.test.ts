// The compaction the saved settings ask for, as the app reads them; the flags override.
import { COMPACTION } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { compactionFor } from "../../src/compaction.js";

describe("compactionFor", () => {
  it("is the app's default with nothing saved: 70% of the window, five steps, 3,000 tokens, the default instruction", () => {
    expect(compactionFor({}, 10000, {})).toEqual({ preserveSteps: 5, preserveTokens: 3000, prompt: COMPACTION.DEFAULT_PROMPT, threshold: 0.7, window: 10000 });
  });

  it("reads the saved point (60, 70 or 80), the steps and tokens kept, and the instruction", () => {
    const settings = { compactionAutoAt: "80", compactionPreservedSteps: "2", compactionPreservedTokens: 1500, compactionPrompt: "Write a short note." };

    expect(compactionFor(settings, 10000, {})).toEqual({ preserveSteps: 2, preserveTokens: 1500, prompt: "Write a short note.", threshold: 0.8, window: 10000 });
  });

  it("is off when the settings switch it off, unless --threshold says otherwise", () => {
    expect(compactionFor({ compactionAuto: false }, 10000, {})).toBeNull();
    expect(compactionFor({ compactionAuto: false }, 10000, { threshold: 0.5 })?.threshold).toBe(0.5);
  });

  it("flags win over the saved settings, and a setting that is not a number or text is left to the default", () => {
    const settings = { compactionAutoAt: 60, compactionPreservedSteps: "many", compactionPrompt: "   " };

    expect(compactionFor(settings, 10000, { preserveSteps: 3, preserveTokens: 900, threshold: 0.9 })).toMatchObject({ preserveSteps: 3, preserveTokens: 900, threshold: 0.9 });
    expect(compactionFor(settings, 10000, {})).toMatchObject({ preserveSteps: 5, prompt: COMPACTION.DEFAULT_PROMPT, threshold: 0.6 });
  });

  it("keeps 0 steps when the settings say 0 (the app keeps none as written), and a blank is no choice", () => {
    expect(compactionFor({ compactionPreservedSteps: 0, compactionPreservedTokens: "0" }, 10000, {})).toMatchObject({ preserveSteps: 0, preserveTokens: 0 });
    expect(compactionFor({ compactionPreservedSteps: "" }, 10000, {})?.preserveSteps).toBe(5);
  });
});
