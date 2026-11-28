import { expect, test } from "@playwright/test";
import { normalize, PAGES } from "./helpers.ts";

const ALLOWED_THIRD_PARTY = new Set(["https://goodmustache.github.io"]);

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

    const foreign = [...origins].filter((o) => o !== own && !ALLOWED_THIRD_PARTY.has(o));
    expect(foreign).toEqual([]);
  });

  test(`[PRIV-002] ${name} page is served with the restrictive CSP and violates none of it`, async ({
    page,
  }) => {
    const violations: string[] = [];
    page.on("console", (msg) => {
      if (/content security policy/i.test(msg.text())) violations.push(msg.text());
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
    expect(directives.get("connect-src")).toEqual(["'self'", "https://goodmustache.github.io"]);
    expect(directives.get("default-src")).toEqual(["'self'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(violations).toEqual([]);
  });
}
