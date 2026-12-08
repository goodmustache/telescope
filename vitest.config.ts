import { defineConfig } from "vitest/config";

// Repo-level tests (tests/): cross-cutting checks on architecture, privacy and
// legal requirements. Each workspace package runs its own unit tests via
// `bun run --filter '*' test`; Playwright end-to-end tests live in apps/web/e2e.
export default defineConfig({
  test: {
    name: "repo",
    include: ["tests/**/*.test.ts"],
  },
});
