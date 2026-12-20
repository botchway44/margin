import { join } from "node:path";
import { defineConfig } from "vitest/config";

// the goldens were recorded with the clock in UTC (desktop/test/helpers/utc-flag.mjs), and the times in a request depend on it
process.env.TZ = "UTC";

// The app compiles the core and the harness from source (apps/chat/vite.config.ts aliases them); the tests do the same, so they run what is in the tree and
// not a build of it that may be old. The shipped bin runs the build (`npm run build:deps`, then `npm run build`).
const lib = join(import.meta.dirname, "..", "..", "lib");
const alias = [
  { find: "@margin/agent-core", replacement: join(lib, "agent-core", "src", "index.ts") },
  { find: "@ggml-org/llama-harness/trace", replacement: join(lib, "harness", "src", "trace", "index.ts") },
  { find: "@ggml-org/llama-harness", replacement: join(lib, "harness", "src", "index.ts") },
];

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      { resolve: { alias }, test: { name: "unit", setupFiles: ["tests/setup-no-live-ports.ts"], include: ["tests/unit/**/*.test.{ts,tsx}"] } },
      { resolve: { alias }, test: { name: "e2e", setupFiles: ["tests/setup-no-live-ports.ts"], include: ["tests/e2e/**/*.test.ts"], testTimeout: 120000, hookTimeout: 120000 } },
    ],
  },
});
