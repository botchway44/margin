import { describe, expect, it } from "vitest";
import { buildGetDatetimeToolDefinition, datetimeToolContent, GET_DATETIME_TOOL_NAME } from "../src/index.js";

describe("get_datetime", () => {
  it("is named get_datetime and takes no arguments", () => {
    const tool = buildGetDatetimeToolDefinition();

    expect(tool.function.name).toBe("get_datetime");
    expect(GET_DATETIME_TOOL_NAME).toBe("get_datetime");
    expect(tool.function.parameters).toEqual({ properties: {}, required: [], type: "object" });
  });

  it("answers with the local ISO time and the zone name", () => {
    const content = JSON.parse(datetimeToolContent(new Date(2026, 11, 17, 9, 5, 7), "Africa/Accra"));

    expect(content.timezone).toBe("Africa/Accra");
    expect(content.result).toMatch(/^2026-12-17T09:05:07[+-]\d\d:\d\d$/);
  });
});
