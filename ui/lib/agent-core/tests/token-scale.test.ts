import { describe, expect, it } from "vitest";
import { TokenScale } from "../src/token-scale.js";

describe("TokenScale", () => {
  it("starts at 1 and is raised only from what the server reports", () => {
    const scale = new TokenScale();

    expect(scale.value()).toBe(1);
    scale.observe(1000, 1000);
    expect(scale.value()).toBe(1);
    scale.observe(2000, 1000);
    expect(scale.value()).toBe(2);
  });

  it("is capped at 8 and can be reset, and two instances never share a value", () => {
    const a = new TokenScale();
    const b = new TokenScale();

    a.observe(1_000_000, 1);
    expect(a.value()).toBe(8);
    expect(b.value()).toBe(1);
    a.reset();
    expect(a.value()).toBe(1);
  });
});
