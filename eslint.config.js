// Oxlint (.oxlintrc.json) does the general linting; ESLint runs only what Oxlint can't:
// the Svelte rules, undefined globals and useless assignments, and the recommended core and
// typescript-eslint rules on .svelte files, because Oxlint reads only their <script> blocks.
import { defineConfig, globalIgnores } from "eslint/config";
import { builtinRules } from "eslint/use-at-your-own-risk";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import svelte from "eslint-plugin-svelte";
import globals from "globals";

const coreRecommended = Object.fromEntries(
  [...builtinRules]
    .filter(([, rule]) => rule.meta?.docs?.recommended)
    .map(([name]) => [name, "error"]),
);
const tsRecommended = Object.assign(
  {},
  ...tsPlugin.configs["flat/recommended"].filter((config) => !config.files).map((c) => c.rules),
);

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
  {
    languageOptions: { globals: { ...globals.node } },
    rules: { "no-useless-assignment": "error" },
  },
  {
    files: ["**/*.ts"],
    languageOptions: { parser: tsParser },
  },
  {
    files: ["apps/web/src/**"],
    languageOptions: { globals: { ...globals.browser, __TELESCOPE_ISSUES_URL__: "readonly" } },
  },
  svelte.configs.recommended,
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: {
      parserOptions: { parser: tsParser, extraFileExtensions: [".svelte"] },
    },
  },
  {
    files: ["**/*.js", "**/*.mjs", "**/*.cjs", "**/*.svelte"],
    rules: { "no-undef": "error" },
  },
  {
    files: ["**/*.svelte"],
    plugins: { "@typescript-eslint": tsPlugin },
    rules: { ...coreRecommended, ...tsRecommended },
  },
);
