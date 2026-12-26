import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "character",
    include: ["src/**/*.test.ts"],
    // Tests of large inputs take seconds while the other test runs share the machine.
    testTimeout: 30_000,
  },
});
