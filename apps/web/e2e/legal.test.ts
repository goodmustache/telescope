import { expect, test } from "@playwright/test";
import { BASE_PATH } from "../playwright.config.ts";
import { issuesUrl } from "../repository.ts";
import { inlineText, parseMarkdown } from "../src/lib/markdown.ts";
import { cupNotice, LEGAL_MD, normalize, PAGES } from "./helpers.ts";

/** The issue tracker of the repository the build was configured with. */
const ISSUES_URL = issuesUrl(process.env.GITHUB_REPOSITORY);

for (const { name, path } of PAGES) {
  test(`[LEGAL-001] ${name} page footer shows the CUP notice verbatim`, async ({
    page,
  }) => {
    await page.goto(path);
    const notice = page.locator("footer [data-testid=cup-notice]");
    await expect(notice).toBeVisible();
    expect(normalize(await notice.innerText())).toBe(normalize(cupNotice()));
  });

  test(`[LEGAL-002] ${name} page footer links to Legal and the issue tracker`, async ({
    page,
    baseURL,
  }) => {
    await page.goto(path);
    const footer = page.locator("footer");
    await expect(footer).toContainText(
      "Game mechanics used under the ORC License — see Legal.",
    );
    await expect(footer).toContainText("Not affiliated with Paizo Inc.");
    await expect(footer.locator(`a[href="${ISSUES_URL}"]`)).toHaveCount(1);

    await footer.getByRole("link", { name: "Legal" }).click();
    // The whole URL, so the app's root under an empty base is checked as exactly as /telescope/.
    await expect(page).toHaveURL(new URL("#/legal", baseURL).href);
    await expect(
      page.getByRole("heading", { level: 1, name: "Legal Notices" }),
    ).toBeVisible();
  });
}

test("[LEGAL-001] with JavaScript off, the page shows the CUP notice verbatim and links to the shipped LEGAL.md", async ({
  browser,
  baseURL,
  request,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
  });
  try {
    const page = await context.newPage();
    await page.goto("./");
    const notice = page.locator("noscript [data-testid=cup-notice]");
    await expect(notice).toBeVisible();
    expect(normalize(await notice.innerText())).toBe(normalize(cupNotice()));
    const link = page
      .locator("noscript")
      .getByRole("link", { name: "LEGAL.md" });
    // A plain file beside index.html: the base path, or nothing under the empty base, then the name.
    const href = `${BASE_PATH}/LEGAL.md`;
    await expect(link).toHaveAttribute("href", href);
    const response = await request.get(href);
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe(LEGAL_MD);
  } finally {
    await context.close();
  }
});

test("[LEGAL-003] /legal renders the full LEGAL.md content", async ({
  page,
}) => {
  await page.goto("./#/legal");
  const article = page.locator("main article");
  await expect(
    article.getByRole("heading", { name: "ORC Notice" }),
  ).toBeVisible();
  const text = normalize(await article.innerText());

  // Key statements required by the ORC License.
  for (const required of [
    "This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067",
    "Reserved Material: Reserved Material elements in this product include",
    "Expressly Designated Licensed Material: This product contains no Expressly Designated Licensed Material.",
    "Attribution: This product is based on Licensed Material from the following works:",
  ]) {
    expect(text).toContain(required);
  }

  // Every heading, paragraph and attribution entry in LEGAL.md is on the page.
  for (const block of parseMarkdown(LEGAL_MD)) {
    const parts =
      block.type === "list"
        ? block.items.map(inlineText)
        : [inlineText(block.children)];
    for (const part of parts) expect(text).toContain(normalize(part));
  }
});

test("[LEGAL-005] /legal links to the bundled packages' licences, which the site serves", async ({
  page,
  request,
}) => {
  await page.goto("./#/legal");
  const link = page.getByRole("link", {
    name: "third-party licences",
    exact: true,
  });
  await expect(link).toHaveCount(1);
  // A plain file beside index.html, so no "#": rel="external" keeps the hash router from taking the click.
  const href = `${BASE_PATH}/third-party-licenses.md`;
  expect(await link.getAttribute("href")).toBe(href);
  expect(await link.getAttribute("rel")).toBe("external");

  const response = await request.get(href);
  expect(response.status()).toBe(200);
  const body = await response.text();
  // Vite's heading and preamble; the package list is Vite's to derive, so only one certainly bundled package
  // (the Svelte runtime) and one devDependency that never is (vitest) are checked.
  expect(
    body.startsWith(
      "# Licenses\n\nThe app bundles dependencies which contain the following licenses:\n",
    ),
  ).toBe(true);
  const headings = body.split("\n").filter((line) => line.startsWith("## "));
  expect(
    headings.filter((line) => /^## svelte - \d+\.\d+\.\d+ \(MIT\)$/.test(line)),
  ).toHaveLength(1);
  expect(headings.filter((line) => line.startsWith("## vitest "))).toEqual([]);
});
