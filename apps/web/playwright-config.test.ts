import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

/** The Playwright config, loaded fresh with `CI` set to `ci` (or unset). */
async function load(ci: string | undefined) {
  vi.resetModules();
  vi.stubEnv("CI", ci);
  return import("./playwright.config.ts");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Playwright config", () => {
  it("[RELEASE-010] the web server gets only PATH, HOME and BASE_PATH", async () => {
    const { ISOLATED, default: config } = await load(undefined);
    const server = config.webServer as { command: string; env: Record<string, string> };
    expect(server.command).toBe(
      `${ISOLATED} sh -c 'pnpm build && pnpm preview --port 4173 --strictPort'`,
    );
    expect(server.env).toEqual({ BASE_PATH: "/telescope" });
    const path = process.env["PATH"] ?? "";
    const r = spawnSync("sh", ["-c", `${ISOLATED} env`], {
      env: { PATH: path, HOME: "/home/x", BASE_PATH: "/b", SECRET: "x" },
      encoding: "utf8",
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trimEnd().split("\n").sort()).toEqual([
      "BASE_PATH=/b",
      "HOME=/home/x",
      `PATH=${path}`,
    ]);
  });

  it.each([undefined, "", "false", "0", "TRUE", "1"])(
    "[RELEASE-010] CI=%j is not CI",
    async (ci) => {
      const { default: config } = await load(ci);
      expect(config.forbidOnly).toBe(false);
      expect(config.retries).toBe(0);
      expect(config.reporter).toBe("list");
      expect((config.webServer as { reuseExistingServer: boolean }).reuseExistingServer).toBe(true);
    },
  );

  it('[RELEASE-010] CI="true" is CI', async () => {
    const { default: config } = await load("true");
    expect(config.forbidOnly).toBe(true);
    expect(config.retries).toBe(1);
    expect(config.reporter).toEqual([["list"], ["html", { open: "never" }]]);
    expect((config.webServer as { reuseExistingServer: boolean }).reuseExistingServer).toBe(false);
  });
});
