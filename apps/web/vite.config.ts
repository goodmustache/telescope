import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vitest/config";
import { buildSettings } from "./build-settings.ts";
import { legalNotices } from "./legal-plugin.ts";

// The base path, the game data URL, the repository behind the issues link and the
// channel are configured by the build; each is validated before use.
const { base, directives, issuesUrl, channel, dataBase } = buildSettings({
  BASE_PATH: process.env.BASE_PATH,
  SF2E_DATA_URL: process.env.SF2E_DATA_URL,
  GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
  TELESCOPE_CHANNEL: process.env.TELESCOPE_CHANNEL,
});

export default defineConfig({
  plugins: [
    sveltekit({
      // Pure SPA: a single index.html; routes live in the URL hash so deep
      // links work on GitHub Pages without 404.html tricks.
      adapter: adapter(),
      router: { type: "hash" },
      paths: { base, relative: false },
      csp: { mode: "hash", directives },
    }),
    legalNotices(),
  ],
  define: {
    __TELESCOPE_ISSUES_URL__: JSON.stringify(issuesUrl),
    __TELESCOPE_CHANNEL__: JSON.stringify(channel),
    __SF2E_DATA_BASE__: JSON.stringify(dataBase),
    // The licence file is served as a plain file beside index.html, outside the hash router.
    __TELESCOPE_LICENSES_URL__: JSON.stringify(
      `${base}/third-party-licenses.md`,
    ),
  },
  // The licences of the packages bundled into the client, which ships in the site (LEGAL-005).
  build: { license: { fileName: "third-party-licenses.md" } },
  test: {
    name: "web",
    include: ["src/**/*.test.ts", "*.test.ts"],
    // Tests of large inputs take seconds while the other test runs share the machine.
    testTimeout: 30_000,
  },
});
