import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import ts from "typescript-eslint";

export default defineConfig(
  globalIgnores([
    "**/node_modules/",
    "**/build/",
    "**/dist/",
    "**/.svelte-kit/",
    "**/test-results/",
    "**/playwright-report/",
    "**/coverage/",
  ]),
  js.configs.recommended,
  ts.configs.recommended,
  svelte.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ["apps/web/src/**"],
    languageOptions: { globals: { ...globals.browser, __TELESCOPE_ISSUES_URL__: "readonly" } },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: {
      parserOptions: { parser: ts.parser, extraFileExtensions: [".svelte"] },
    },
  },
  {
    // Engine packages are pure TypeScript: no Svelte, SvelteKit, app code or
    // DOM (see docs/specs/architecture.md, ARCH-001).
    files: ["packages/*/src/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(svelte(/.*)?|@sveltejs/.*|\\$app/.*|\\$lib(/.*)?|#lib/.*)$",
              message: "Engine packages must not depend on Svelte, SvelteKit or app code.",
            },
            {
              regex: "(^|/)apps/",
              message: "Engine packages must not import from apps/.",
            },
          ],
        },
      ],
    },
  },
);
