import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "ruleset",
    include: ["src/**/*.test.ts"],
  },
});
