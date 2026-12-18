import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { BASE_PATH } from "../playwright.config.ts";

test("[ARCH-002] the build is a single static index.html with base-prefixed asset URLs", () => {
  const build = new URL("../build/", import.meta.url);
  const html = readFileSync(
    fileURLToPath(new URL("index.html", build)),
    "utf8",
  );
  const urls = [
    ...html.matchAll(/(?:href|src)="([^"]+)"|import\("([^"]+)"\)/g),
  ].map((m) => m[1] ?? m[2] ?? "");
  expect(urls.length).toBeGreaterThan(0);
  const rootRelative = urls.filter((u) => u.startsWith("/"));
  expect(rootRelative.length).toBeGreaterThan(0);
  // Each one is the base followed by a file the build wrote, so under an empty base a URL with another
  // prefix (say /telescope/_app/...) fails too.
  for (const url of rootRelative) {
    expect(url.startsWith(`${BASE_PATH}/`), url).toBe(true);
    const file = new URL(
      `.${url.slice(BASE_PATH.length).split(/[?#]/)[0]}`,
      build,
    );
    expect(existsSync(fileURLToPath(file)), url).toBe(true);
  }
});

test("[ARCH-002] deep links work under the base path via hash routing", async ({
  page,
}) => {
  const response = await page.goto("./#/legal");
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe(`${BASE_PATH}/`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Legal Notices" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Telescope", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Telescope" }),
  ).toBeVisible();
});
