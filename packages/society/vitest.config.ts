import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "society",
    include: ["src/**/*.test.ts"],
  },
});
