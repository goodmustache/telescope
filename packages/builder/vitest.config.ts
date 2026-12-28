import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "builder",
    include: ["src/**/*.test.ts", "tools/**/*.test.ts"],
    // The tests over generated rulesets take seconds, and several times longer
    // on a slow machine. A test of speed asserts its own bound.
    testTimeout: 60_000,
  },
});
