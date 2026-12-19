import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import { testEnv } from "../../tests/helpers/env.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

type Server = {
  command: string;
  env: Record<string, string>;
  url: string;
  reuseExistingServer: boolean;
};

/** The Playwright config, loaded fresh with `CI` and `BASE_PATH` stubbed (`undefined` unsets). */
async function load(ci: string | undefined, base?: string) {
  vi.resetModules();
  vi.stubEnv("CI", ci);
  vi.stubEnv("BASE_PATH", base);
  return import("./playwright.config.ts");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Playwright config", () => {
  it("[RELEASE-017] the web server gets only PATH, HOME, BASE_PATH, SF2E_DATA_URL, GITHUB_REPOSITORY and TELESCOPE_CHANNEL", async () => {
    const { ISOLATED, default: config } = await load(undefined);
    const server = config.webServer as Server;
    expect(server.command).toBe(
      `${ISOLATED} sh -c 'bun run build && bun run preview --port 4173 --strictPort'`,
    );
    const env = testEnv({
      HOME: "/home/x",
      BASE_PATH: "/b",
      SF2E_DATA_URL: "https://example.org",
      GITHUB_REPOSITORY: "a/b",
      TELESCOPE_CHANNEL: "delta",
      SECRET: "x",
    });
    const r = spawnSync("sh", ["-c", `${ISOLATED} env`], {
      env,
      encoding: "utf8",
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trimEnd().split("\n").sort()).toEqual([
      "BASE_PATH=/b",
      "GITHUB_REPOSITORY=a/b",
      "HOME=/home/x",
      `PATH=${env["PATH"]}`,
      "SF2E_DATA_URL=https://example.org",
      "TELESCOPE_CHANNEL=delta",
    ]);
  });

  it.each([
    [undefined, "/telescope"],
    ["/telescope/delta", "/telescope/delta"],
    ["", ""],
  ])(
    "[RELEASE-016] BASE_PATH=%j runs the suite under %j",
    async (base, expected) => {
      const { BASE_PATH, default: config } = await load(undefined, base);
      const server = config.webServer as Server;
      expect(BASE_PATH).toBe(expected);
      expect(server.env).toEqual({ BASE_PATH: expected });
      expect(new URL(config.use?.baseURL ?? "").pathname).toBe(`${expected}/`);
      expect(new URL(server.url).pathname).toBe(`${expected}/`);
    },
  );

  it("[RELEASE-016] BASE_PATH=/a b is rejected with basePath's message", async () => {
    await expect(load(undefined, "/a b")).rejects.toThrow(
      new Error(
        `BASE_PATH must be empty or /name segments of letters, digits, ".", "_", "~" and "-", none "." or "..", got ${escapeForLog("/a b")}`,
      ),
    );
  });

  it.each([undefined, "", "false", "0", "TRUE", "1"])(
    "[RELEASE-016] CI=%j is not CI",
    async (ci) => {
      const { default: config } = await load(ci);
      expect(config.forbidOnly).toBe(false);
      expect(config.retries).toBe(0);
      expect(config.reporter).toBe("list");
    },
  );

  it('[RELEASE-016] CI="true" is CI', async () => {
    const { default: config } = await load("true");
    expect(config.forbidOnly).toBe(true);
    expect(config.retries).toBe(1);
    expect(config.reporter).toEqual([["list"], ["html", { open: "never" }]]);
  });

  it.each([undefined, "true"])(
    "[RELEASE-016] CI=%j never reuses an existing server",
    async (ci) => {
      const { default: config } = await load(ci);
      expect((config.webServer as Server).reuseExistingServer).toBe(false);
    },
  );
});
