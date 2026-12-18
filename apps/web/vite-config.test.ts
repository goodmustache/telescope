import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin, UserConfig } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import { cspDirectives } from "./csp.ts";

const INPUTS = [
  "BASE_PATH",
  "SF2E_DATA_URL",
  "GITHUB_REPOSITORY",
  "TELESCOPE_CHANNEL",
] as const;

type Inputs = Partial<Record<(typeof INPUTS)[number], string>>;

/** The Vite config, imported afresh with exactly these inputs set and the others unset. */
async function loadConfig(inputs: Inputs): Promise<UserConfig> {
  for (const name of INPUTS) {
    vi.stubEnv(name, inputs[name]);
  }
  vi.resetModules();
  return (await import("./vite.config.ts")).default;
}

/** Kit's validated config, from the plugin `sveltekit()` resolves to. */
async function kitOptions(config: UserConfig) {
  const resolved: unknown[] = await Promise.all(
    (config.plugins ?? []).map((p) => Promise.resolve(p)),
  );
  const plugins = resolved.flat(Infinity) as Plugin[];
  const setup = plugins.find((p) => p?.name === "vite-plugin-sveltekit-setup");
  return (
    setup!.api as {
      options: { csp: { directives: unknown }; paths: { base: string } };
    }
  ).options;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("vite.config.ts", () => {
  it("[PRIV-002] [LEGAL-002] takes the CSP data origin, base path and issues link from the env", async () => {
    const config = await loadConfig({
      SF2E_DATA_URL: "https://example.org/data",
      GITHUB_REPOSITORY: "a/b",
    });
    const kit = await kitOptions(config);
    expect(kit.csp.directives).toEqual({
      ...cspDirectives("https://example.org"),
      "upgrade-insecure-requests": false,
      "block-all-mixed-content": false,
    });
    expect(kit.paths.base).toBe("");
    expect(config.define?.["__TELESCOPE_ISSUES_URL__"]).toBe(
      JSON.stringify("https://github.com/a/b/issues"),
    );
  });

  it.each([
    [{}, "", "local", "https://goodmustache.github.io/sf2e-data/delta"],
    [
      {
        BASE_PATH: "/telescope",
        SF2E_DATA_URL: "https://x.example/d/",
        TELESCOPE_CHANNEL: "semver",
      },
      "/telescope",
      "semver",
      "https://x.example/d",
    ],
    [
      { BASE_PATH: "/telescope/delta", TELESCOPE_CHANNEL: "delta" },
      "/telescope/delta",
      "delta",
      "https://goodmustache.github.io/sf2e-data/delta",
    ],
  ])(
    "[RELEASE-011] [REPO-005] [LEGAL-005] defines the channel, data base URL and licences URL from %j",
    async (inputs, base, channel, dataBase) => {
      const config = await loadConfig(inputs);
      expect(config.define).toEqual({
        __TELESCOPE_ISSUES_URL__: JSON.stringify(
          "https://github.com/goodmustache/telescope/issues",
        ),
        __TELESCOPE_CHANNEL__: JSON.stringify(channel),
        __SF2E_DATA_BASE__: JSON.stringify(dataBase),
        __TELESCOPE_LICENSES_URL__: JSON.stringify(
          `${base}/third-party-licenses.md`,
        ),
      });
    },
  );

  it("[LEGAL-005] emits the bundled packages' licences as third-party-licenses.md", async () => {
    const config = await loadConfig({});
    expect(config.build?.license).toEqual({
      fileName: "third-party-licenses.md",
    });
  });

  it("[LEGAL-001] ships LEGAL.md with the build", async () => {
    const config = await loadConfig({});
    const resolved: unknown[] = await Promise.all(
      (config.plugins ?? []).map((p) => Promise.resolve(p)),
    );
    const names = (resolved.flat(Infinity) as Plugin[]).map((p) => p?.name);
    expect(names).toContain("telescope-legal-notices");
  });

  it.each([
    [
      "BASE_PATH",
      "/a b",
      `BASE_PATH must be empty or /name segments of letters, digits, ".", "_", "~" and "-", none "." or "..", got ${escapeForLog("/a b")}`,
    ],
    [
      "SF2E_DATA_URL",
      "http://example.org",
      `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog("http://example.org")}`,
    ],
    [
      "GITHUB_REPOSITORY",
      "a/b/c",
      `GITHUB_REPOSITORY must be owner/name, got ${escapeForLog("a/b/c")}`,
    ],
    [
      "TELESCOPE_CHANNEL",
      "prod",
      `TELESCOPE_CHANNEL must be empty, delta or semver, got ${escapeForLog("prod")}`,
    ],
  ])(
    "[RELEASE-011] rejects %s=%j with its message",
    async (name, value, message) => {
      await expect(loadConfig({ [name]: value })).rejects.toThrow(
        new Error(message),
      );
    },
  );

  it("[ARCH-002] takes the base path from BASE_PATH", async () => {
    const kit = await kitOptions(
      await loadConfig({ BASE_PATH: "/telescope/delta" }),
    );
    expect(kit.paths.base).toBe("/telescope/delta");
  });
});

describe("Footer.svelte", () => {
  const footer = readFileSync(
    join(import.meta.dirname, "src/lib/Footer.svelte"),
    "utf8",
  );

  it("[LEGAL-002] links to the issues URL the build defines", () => {
    const squash = (s: string) => s.replace(/\s+/g, "");
    expect(squash(footer)).toContain(
      squash(
        '<a href={__TELESCOPE_ISSUES_URL__} rel="noopener noreferrer" target="_blank">',
      ),
    );
  });

  it("[LEGAL-002] has no literal GitHub URL", () => {
    expect(footer).not.toContain("github.com/");
  });
});
