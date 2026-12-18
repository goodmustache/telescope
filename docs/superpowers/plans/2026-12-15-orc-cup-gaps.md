# ORC and CUP compliance gaps (telescope) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adopt sf2e-schema v0.9.0 and close telescope's CUP notice gaps: scenario attribution, a no-JS notice, the notice in release notes, and the full repo-guard notice list.

**Architecture:** The builder reads the retyped fields through `.markdown`. A `<noscript>` block in `app.html` repeats LEGAL.md's CUP paragraph, and an e2e test with JavaScript off keeps the two equal. Release notes append a workflow `CUP_NOTICE` env value, kept equal to LEGAL.md by a test, after the CHANGELOG section and before the generated notes.

**Tech Stack:** SvelteKit 3, Playwright, vitest, Bun, GitHub Actions (bash).

**Spec:** `docs/superpowers/specs/2026-12-15-orc-cup-gaps-design.md`; sub-issue #225. Starts after sf2e-schema v0.9.0 is tagged. The sf2e-schema and sf2e-data plans live in those repos' `docs/superpowers/plans/2026-12-15-orc-cup-gaps.md`.

## Global Constraints

- Commit unsigned; run `bun scripts/repo-guard.mjs` before every commit. Review fixes amend their commit.
- LEGAL.md edits need the maintainer's approval, which comes with the PR.
- Attribution comes word for word from each scenario's ORC notice, with the book's curly apostrophe.
- No new network origins. `app.html` loads nothing new.
- Code citing rules uses `Rules: …` lines, never pages. Tracked YAML stays printable ASCII.
- No history breadcrumbs.

## Review Focus

1. A visitor with JavaScript disabled → sees the CUP notice. Test in Task 2.
2. An empty CHANGELOG section → the semver release still fails; the notice doesn't mask it. Test in Task 3.
3. A feat whose `prerequisitesText` is set to a non-empty TextBlock → it is still shown as a text-only prerequisite. Test in Task 1.
4. A Note effect → the sheet note shows the TextBlock's markdown, not `[object Object]` or empty. Test in Task 1.
5. LEGAL.md loses the trade-dress sentence → repo-guard fails. Test in Task 3.

---

### Task 1: Adopt sf2e-schema v0.9.0

**Files:**

- Modify: `packages/{builder,character,ruleset}/package.json` (pin `#v0.9.0`), `bun.lock`
- Modify: `packages/builder/src/graph-placements.ts:40`, `packages/builder/src/pipeline.ts:107,109`
- Tests: `packages/builder/src/pipeline.test.ts:565-573`, `packages/builder/src/graph.test.ts:875`, `packages/ruleset/src/patch.test.ts:30-34,229,267`, `packages/ruleset/src/refs.test.ts:175,250,440-447`, `packages/ruleset/src/catalog.test.ts:204`
- Modify: `packages/character/src/text.test.ts:18` ("Kira of the Drift" becomes an invented name such as "Kira of the Vale")
- Modify: `docs/specs/builder.md:34` (BUILD-019), `docs/specs/ruleset.md:13` (RULESET-001)

- [ ] **Step 1: Bump the pins** in all three packages, then run `bun install`.
- [ ] **Step 2: Run the tests to find the failures.** Run `bun run test`. Expected: FAIL in `fromJson`.
  - The test builders take JSON objects: `eff` in `packages/builder/src/pipeline.testing.ts:14-15`, `feat` in `test/fixtures/build.ts:10` and `legality.test.ts:11`, and `entity` in `ruleset/src/testing.ts`.
  - So the typecheck doesn't catch the string values.
- [ ] **Step 3: Update the JSON fixtures.**
  - Each feat text string (`prerequisitesText`, `frequency`, `trigger`, `requirements`) becomes `{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: … }`.
  - Each note `markdown: …` becomes `text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: … }`.
  - Assertions are unchanged: a Note's sheet text equals the markdown; a feat with only `prerequisitesText` is `textOnly`.
- [ ] **Step 4: Update the three read sites.**
  - `graph-placements.ts:40`: `(body?.prerequisitesText?.markdown ?? "") !== ""`.
  - `pipeline.ts:107,109`: `kind.value.text?.markdown ?? ""`.
- [ ] **Step 5: Update RULESET-001.**
  - Add a test: `[RULESET-001] a 0.9.x bundle is accepted at the v0.9.0 pin`. Extend the accepted-version list at `catalog.test.ts:204` to include `"0.9.0"`.
  - In RULESET-001, the accepted range becomes "0.2.0 to 0.9.x at the v0.9.0 pin".
  - Expected: the test passes once the pin is bumped. `catalog.ts:9,31` reads the upper bound from the installed schema's version, so the test guards the range rather than driving a code change.
- [ ] **Step 6: Update the spec.** BUILD-019 names `Note.text.markdown`.
- [ ] **Step 7: Verify.** Run `bun run typecheck && bun run test`. Expected: PASS.
- [ ] **Step 8: Commit.** Message: `feat: adopt sf2e-schema v0.9.0 TextBlock fields (BUILD-019, RULESET-001)`.

### Task 2: Scenario attribution and the no-JS notice

**Files:**

- Modify: `LEGAL.md:23-24,38`, `apps/web/src/app.html`, `apps/web/e2e/legal.test.ts`, `docs/specs/legal-notices.md` (LEGAL-001)

- [ ] **Step 1: Write a failing test.** In `apps/web/e2e/legal.test.ts`, add `[LEGAL-001] with JavaScript off, the page shows the CUP notice verbatim`.
  - It opens `browser.newContext({ javaScriptEnabled: false })` and goes to `./`.
  - It checks that `noscript [data-testid=cup-notice]` is visible, and that its `innerText` normalizes to `normalize(cupNotice())`.
  - With JavaScript off, Chromium parses and renders the `<noscript>` content.
- [ ] **Step 2: Run it.** Run `bun run test:e2e -- legal`. Expected: FAIL (no noscript).
- [ ] **Step 3: Add the noscript block to `app.html`.** In `<body>`, before the app root, add `<noscript><p data-testid="cup-notice">…the LEGAL.md CUP paragraph, with "Telescope"…</p><p>This app needs JavaScript. The full notices are in LEGAL.md in the source repository.</p></noscript>`. Escape `'` as needed; it stays plain text.
- [ ] **Step 4: Update the spec.** LEGAL-001 adds that, with JavaScript off, the page's `<noscript>` carries the same notice.
- [ ] **Step 5: Update LEGAL.md.**
  - Add the five scenario credit lines (#1-04 to #1-08) after #1-01, word for word from each scenario's ORC notice.
  - Add each scenario to the copyright line.
  - Change #1-01 to `Invasion’s` in both places.
  - The existing `/legal` test (LEGAL-003) covers the rendering.
- [ ] **Step 6: Verify.** Run `bun run test:e2e && bun run test`. Expected: PASS.
- [ ] **Step 7: Commit.** Message: `feat: CUP notice without JavaScript; scenario attribution (LEGAL-001)`.

### Task 3: CUP notice in release notes; full repo-guard notice list

**Files:**

- Modify: `.github/workflows/publish.yml` (top-level `env`, delta `release create` :286, semver notes :521-593), the gh stub in `tests/helpers/` (record the release body), `tests/publish.test.ts`, `tests/workflow.test.ts`, `docs/specs/release.md` (RELEASE-003)
- Modify: `scripts/repo-guard.mjs:110`, `tests/log-escape.test.ts:131-160`, `docs/specs/repo-hygiene.md` (REPO-002)

**Interfaces:**

- Produces: `env.CUP_NOTICE` in `publish.yml`: LEGAL.md's CUP paragraph, the one starting "Telescope uses trademarks", verbatim. The release body has three parts, in order:
  1. the CHANGELOG section (semver), or the existing delta text;
  2. a blank line, `$CUP_NOTICE`, a blank line, and `Legal notices: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/<built commit>/LEGAL.md`;
  3. on semver, gh's generated notes.

- [ ] **Step 1: Make the gh stub store the release body.** On `release create`, it stores the `--notes` value, or else the `--notes-file` content.
- [ ] **Step 2: Write failing tests.**
  - `tests/workflow.test.ts`: `[RELEASE-003] publish.yml's CUP_NOTICE equals LEGAL.md's CUP paragraph`.
  - `tests/publish.test.ts`:
    - `[RELEASE-003] delta release notes end with the CUP notice and a LEGAL.md link at the built commit`;
    - `[RELEASE-003] semver release notes are the CHANGELOG section, then the CUP notice and LEGAL.md link`;
    - `[RELEASE-003] an empty CHANGELOG section still fails the release`.
  - `tests/log-escape.test.ts`:
    - "checks the six notices" becomes nine;
    - the three new strings are the trade-dress sentence (`"is an unofficial, free, non-commercial community project. It is not affiliated with Paizo Inc. It does not use Paizo's trade dress, logos, or artwork."`), `"**Free.** Access to this project is and will remain free of charge"` and `"Game mechanics in this repository, whether reproduced, paraphrased or summarized"`;
    - the `it.each` for "notice %i missing alone" covers all nine.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement.**
  - `repo-guard.mjs`: add the three strings.
  - `publish.yml`:
    - add `env.CUP_NOTICE`;
    - delta passes `--notes "$(printf '%s\n\n%s\n\nLegal notices: %s' "$text" "$CUP_NOTICE" "$url")"`;
    - semver appends to `notes/notes.md` after the guard at :521 and before `release create`.
- [ ] **Step 5: Update the specs.**
  - RELEASE-003: release notes are the CHANGELOG section (semver), then the CUP notice and a link to LEGAL.md at the built commit, then the generated notes. Delta's fixed text is followed by the same notice and link. The notice is LEGAL.md's CUP paragraph verbatim. sf2e-schema and sf2e-data follow this.
  - REPO-002: list the nine notice texts.
- [ ] **Step 6: Verify.** Run `bun run test && bun run lint && bun scripts/repo-guard.mjs`. Expected: PASS.
- [ ] **Step 7: Commit.** Message: `ci: CUP notice in release notes; full legal guard (RELEASE-003, REPO-002)`.

### Task 4: Update living specs and run spec-gap-audit

- [ ] Run `bun run spec:check`, the `spec-gap-audit` skill, `bun scripts/repo-guard.mjs` and `legal-check`. Fix any gaps by amending the commit each belongs to.
