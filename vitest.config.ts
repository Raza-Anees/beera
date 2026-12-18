import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/beera-core/test/**/*.test.ts", "packages/shared/test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: "forks",
  },
});
