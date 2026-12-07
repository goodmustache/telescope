import { expect, test } from "@playwright/test";
import { escapeRegExp } from "../../../scripts/cli.mjs";
import { BASE_PATH } from "../playwright.config.ts";
import { issuesUrl } from "../repository.ts";
import { inlineText, parseMarkdown } from "../src/lib/markdown.ts";
import { cupNotice, LEGAL_MD, normalize, PAGES } from "./helpers.ts";

/** The issue tracker of the repository the build was configured with. */
const ISSUES_URL = issuesUrl(process.env.GITHUB_REPOSITORY);

for (const { name, path } of PAGES) {
  test(`[LEGAL-001] ${name} page footer shows the CUP notice verbatim`, async ({ page }) => {
    await page.goto(path);
    const notice = page.locator("footer [data-testid=cup-notice]");
    await expect(notice).toBeVisible();
    expect(normalize(await notice.innerText())).toBe(normalize(cupNotice()));
  });

  test(`[LEGAL-002] ${name} page footer links to Legal and the issue tracker`, async ({ page }) => {
    await page.goto(path);
    const footer = page.locator("footer");
    await expect(footer).toContainText("Game mechanics used under the ORC License — see Legal.");
    await expect(footer).toContainText("Not affiliated with Paizo Inc.");
    await expect(footer.locator(`a[href="${ISSUES_URL}"]`)).toHaveCount(1);

    await footer.getByRole("link", { name: "Legal" }).click();
    await expect(page).toHaveURL(new RegExp(`${escapeRegExp(BASE_PATH)}/#/legal$`));
    await expect(page.getByRole("heading", { level: 1, name: "Legal Notices" })).toBeVisible();
  });
}

test("[LEGAL-003] /legal renders the full LEGAL.md content", async ({ page }) => {
  await page.goto("./#/legal");
  const article = page.locator("main article");
  await expect(article.getByRole("heading", { name: "ORC Notice" })).toBeVisible();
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
      block.type === "list" ? block.items.map(inlineText) : [inlineText(block.children)];
    for (const part of parts) expect(text).toContain(normalize(part));
  }
});
