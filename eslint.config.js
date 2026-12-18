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
  ...tsPlugin.configs["flat/recommended"]
    .filter((config) => !config.files)
    .map((c) => c.rules),
);

const TS_FILES = ["**/*.ts", "**/*.mts", "**/*.cts", "**/*.tsx"];

export default defineConfig(
  globalIgnores([
    "guard-git/",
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
    files: TS_FILES,
    languageOptions: { parser: tsParser },
  },
  {
    // Oxlint doesn't check a declaration file's unused imports and type parameters.
    files: ["**/*.d.ts", "**/*.d.mts", "**/*.d.cts"],
    // A directive here may name a rule only Oxlint runs.
    linterOptions: { reportUnusedDisableDirectives: "off" },
    plugins: { "@typescript-eslint": tsPlugin },
    rules: { "@typescript-eslint/no-unused-vars": "error" },
  },
  {
    files: ["apps/web/src/**"],
    languageOptions: {
      globals: {
        ...globals.browser,
        __TELESCOPE_ISSUES_URL__: "readonly",
        __TELESCOPE_CHANNEL__: "readonly",
        __SF2E_DATA_BASE__: "readonly",
        __TELESCOPE_LICENSES_URL__: "readonly",
      },
    },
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
