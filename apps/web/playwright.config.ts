import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against the production build served by `vite preview`
// under the same base path GitHub Pages uses.
const PORT = 4173;
export const BASE_PATH = "/telescope";
const CI = process.env.CI === "true";

/**
 * Playwright starts the web server with its own environment merged into `webServer.env`, so the
 * command clears it and passes on only PATH, HOME and BASE_PATH (RELEASE-010).
 */
export const ISOLATED = 'env -i PATH="$PATH" HOME="$HOME" BASE_PATH="$BASE_PATH"';

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}${BASE_PATH}/`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `${ISOLATED} sh -c 'pnpm build && pnpm preview --port ${PORT} --strictPort'`,
    env: { BASE_PATH },
    url: `http://localhost:${PORT}${BASE_PATH}/`,
    reuseExistingServer: !CI,
    timeout: 120_000,
  },
});
