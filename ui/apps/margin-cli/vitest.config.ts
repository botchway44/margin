import { defineConfig } from "vitest/config";

// the goldens were recorded with the clock in UTC (desktop/test/helpers/utc-flag.mjs), and the times in a request depend on it
process.env.TZ = "UTC";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      { test: { name: "e2e", include: ["tests/e2e/**/*.test.ts"], testTimeout: 120000, hookTimeout: 120000 } },
    ],
  },
});
