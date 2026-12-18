import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { parseDataUrl } from "../csp.ts";
import { normalize, PAGES } from "./helpers.ts";
import { resourceUrls } from "./resource-urls.ts";

/** The data host the build was configured with. */
const DATA_ORIGIN = parseDataUrl(process.env.SF2E_DATA_URL);
const ALLOWED_THIRD_PARTY = new Set<string>([DATA_ORIGIN]);

/** The build `bun run test:e2e` serves. */
const BUILD_DIR = fileURLToPath(new URL("../build/", import.meta.url));

/** Stands in for the site's own origin when resolving the built HTML's relative URLs. */
const BUILD_ORIGIN = "https://self.invalid";

/** The URLs in `urls` whose origin is neither `own` nor the data origin. */
const foreignUrls = (urls: string[], own: string) =>
  urls.filter((u) => {
    const origin = new URL(u).origin;
    return origin !== own && !ALLOWED_THIRD_PARTY.has(origin);
  });

test("[PRIV-001] built HTML links resources and resource hints only to its own origin and the data host", async ({
  page,
}) => {
  const files = readdirSync(BUILD_DIR, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".html"))
    .sort();
  expect(files).toContain("index.html");

  const offending: string[] = [];
  for (const file of files) {
    const html = readFileSync(`${BUILD_DIR}${file}`, "utf8");
    const urls = await page.evaluate(resourceUrls, {
      html,
      base: `${BUILD_ORIGIN}/${file}`,
    });
    offending.push(
      ...foreignUrls(urls, BUILD_ORIGIN).map((u) => `${file}: ${u}`),
    );
  }
  expect(offending).toEqual([]);
});

for (const { name, path } of PAGES) {
  test(`[PRIV-001] ${name} page only contacts its own origin and the data host`, async ({
    page,
    baseURL,
  }) => {
    const own = new URL(baseURL ?? "").origin;
    const origins = new Set<string>();
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.protocol === "data:" || url.protocol === "blob:") return;
      origins.add(url.origin);
    });

    await page.goto(path);
    await page.waitForLoadState("networkidle");

    const foreign = [...origins].filter(
      (o) => o !== own && !ALLOWED_THIRD_PARTY.has(o),
    );
    expect(foreign).toEqual([]);
  });

  test(`[PRIV-001] ${name} page links resources and resource hints only to its own origin and the data host`, async ({
    page,
    baseURL,
  }) => {
    const own = new URL(baseURL ?? "").origin;
    await page.goto(path);
    await page.waitForLoadState("networkidle");

    const urls = await page.evaluate(resourceUrls, { base: page.url() });
    expect(urls.length).toBeGreaterThan(0);
    expect(foreignUrls(urls, own)).toEqual([]);
  });

  test(`[PRIV-002] ${name} page is served with the restrictive CSP and violates none of it`, async ({
    page,
  }) => {
    const violations: string[] = [];
    page.on("console", (msg) => {
      if (/content security policy/i.test(msg.text()))
        violations.push(msg.text());
    });

    await page.goto(path);
    await page.waitForLoadState("networkidle");

    const csp = await page
      .locator('meta[http-equiv="content-security-policy"]')
      .getAttribute("content");
    const directives = new Map(
      normalize(csp ?? "")
        .split(";")
        .map((d) => d.trim().split(" "))
        .map(([key, ...values]) => [key, values]),
    );
    expect(directives.get("connect-src")).toEqual(["'self'", DATA_ORIGIN]);
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(violations).toEqual([]);
  });
}
