import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vitest/config";
import { buildSettings } from "./build-settings.ts";

// The base path, the game data origin and the repository behind the issues link
// are configured by the build; each is validated before use.
const { base, directives, issuesUrl } = buildSettings({
  BASE_PATH: process.env.BASE_PATH,
  SF2E_DATA_URL: process.env.SF2E_DATA_URL,
  GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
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
  ],
  define: { __TELESCOPE_ISSUES_URL__: JSON.stringify(issuesUrl) },
  test: {
    name: "web",
    include: ["src/**/*.test.ts", "*.test.ts"],
  },
});
