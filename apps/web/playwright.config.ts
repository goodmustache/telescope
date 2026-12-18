import { defineConfig, devices } from "@playwright/test";
import { basePath } from "./base-path.ts";

// End-to-end tests run against the production build served by `vite preview` under the configured
// base path.
const PORT = 4173;
const CI = process.env.CI === "true";

/**
 * The base path the suite builds and tests under: `/telescope` (GitHub Pages) when `BASE_PATH` is
 * unset, and otherwise the validated value, so `BASE_PATH=` tests the empty base (RELEASE-016).
 */
const ENV_BASE_PATH = process.env.BASE_PATH;
export const BASE_PATH =
  ENV_BASE_PATH === undefined ? "/telescope" : basePath(ENV_BASE_PATH);

/**
 * Playwright starts the web server with its own environment merged into `webServer.env`, so the
 * command clears it and passes on only the names the build reads (RELEASE-017).
 */
export const ISOLATED =
  'env -i PATH="$PATH" HOME="$HOME" BASE_PATH="$BASE_PATH" SF2E_DATA_URL="$SF2E_DATA_URL" GITHUB_REPOSITORY="$GITHUB_REPOSITORY" TELESCOPE_CHANNEL="$TELESCOPE_CHANNEL"';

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
    command: `${ISOLATED} sh -c 'bun run build && bun run preview --port ${PORT} --strictPort'`,
    env: { BASE_PATH },
    url: `http://localhost:${PORT}${BASE_PATH}/`,
    // A server already on the port may have been built for another base; --strictPort then fails
    // the run instead of testing it.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
