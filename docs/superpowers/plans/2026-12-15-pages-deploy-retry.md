# Pages deploy retry plan (telescope#184)

## Context

Publish's `deploy` job fails intermittently in telescope, sf2e-schema and sf2e-data (card table: 15 failed attempts, 2026-12-05 → 12-15). Attempt-1 logs  show two causes:

1. **Artifact listing lag (12 of 15; run 47573006025's log wasn't fetched, so it is unverified and counted here only by its symptom).** `upload-pages-artifact@v5` finalizes `github-pages-1`; ~0.3 s later `deploy-pages@v5` calls the run's artifact list (`ListArtifacts`, `deploy-pages/src/internal/api-client.js` `getArtifactMetadata`). The new artifact isn't listed yet: "Found 1 artifact(s)" (only the delta/semver one) or "Found 0", then "No artifacts named github-pages-1". deploy-pages has no retry for this. On a re-run the artifact is old enough to show up, so it passes. Name, attempt suffix and concurrency are fine: the name matches, and the `pages` group serializes deploys.
2. **Pages-side transient (2 of 15).** 47568708395: deployment created, then "Deployment failed, try again later". 49156807711: `deployment_queued` 3 min → `syncing_files` until the 10-min deploy-pages timeout.

A normal deploy-pages step takes ~6 s (8 recent green runs across the three repos).

**Why not split assemble and deploy into two jobs (GitHub's starter pattern)?** The `pages` concurrency group sits on the single `deploy` job and covers both `scripts/pages.mjs` (reads releases) and the deploy. Split jobs would let run A assemble, run B assemble and deploy, then A deploy a stale site.

## Approach: bounded in-job retry (same in all three repos)

`deploy` job tail, after `upload-pages-artifact`:

```yaml
      # The run's artifact list can lag an upload by a few seconds, and Pages sometimes fails or stalls a deployment,
      # so a failed first attempt is retried once.
      - name: Deploy
        id: deploy
        uses: actions/deploy-pages@v5
        continue-on-error: true
        with:
          artifact_name: github-pages-${{ github.run_attempt }}
      - name: Wait before retrying
        if: steps.deploy.outcome == 'failure'
        run: sleep 30
      - name: Retry the deploy
        id: redeploy
        if: steps.deploy.outcome == 'failure'
        uses: actions/deploy-pages@v5
        with:
          artifact_name: github-pages-${{ github.run_attempt }}
```

`environment.url`: `${{ steps.redeploy.outputs.page_url || steps.deploy.outputs.page_url }}`.

- Each attempt keeps deploy-pages' default 10-min timeout, so a slow deploy that passes today still passes. The job timeout goes **15 → 25 min**. deploy-pages starts its clock after it creates the deployment and checks it only after a status poll (backoff up to 30 s plus a 16.4 s error backoff, ±20%), so an attempt can run up to ~56 s over. Worst case ≈ 1 min setup + 10.93 + 0.5 + 10.93 ≈ 23.4 min.
- RELEASE-004 prune cutoff follows: `2 × 25 min` = 3000 s (`$now - 1800` → `$now - 3000`; the "30 minutes" comment → "50 minutes"). The existing "prune grace" test derives the cutoff from the job timeout, so it enforces this.
- deploy-pages cancels its own deployment on timeout and on SIGINT (`deployment.js` `cancel()`, `cancelHandler`), so the retry doesn't race a stalled one. Each attempt fetches a fresh OIDC token.
- The retry is proven only against the artifact lag. A second attempt may also fail against a long Pages outage, as 49156807711 might have; the run then fails as it does today.
- A job that fails both attempts fails the run, as now. A green run whose first attempt failed keeps that attempt's error annotations: accepted.

## Action and tool versions

All action majors are current: checkout@v7, cache@v6, configure-pages@v6, upload-artifact@v7, download-artifact@v8, upload-pages-artifact@v5, deploy-pages@v5 (= v5.0.1), setup-bun@v2, buf-action@v1. Bun 1.4.5 is the latest. Only update: **buf 1.75.0 → 1.76.0** in sf2e-schema (`ci.yml`, `publish.yml`, `test/workflow.test.ts:364`, spec text if it names the version).

## Specs (SDD)

- telescope `docs/specs/release.md` RELEASE-007 (deploy job): 25-minute timeout (was 15). deploy-pages runs at most twice, the second time only after the first fails and a 30-s wait. Both attempts deploy the job's own artifact (RELEASE-005).
- telescope `docs/specs/repo-hygiene.md` REPO-004: the "Deploy" step of `deploy` (the first attempt) may also have `continue-on-error`.
- RELEASE-004 prune grace: twice the deploy job's timeout, which is now 50 min. Update any spec text that names 30 minutes.
- sf2e-schema and sf2e-data `docs/specs/release.md` RELEASE-007 say "Per T"; sf2e-schema line 31 restates the deploy job, so align it.
- Design doc: `telescope/docs/superpowers/specs/2026-12-15-pages-deploy-retry-design.md` (the context and approach above). Plan: `telescope/docs/superpowers/plans/2026-12-15-pages-deploy-retry.md`.
- No rules claims, so no Rules review and no RULING.

## Tests (each repo, TDD: fail first)

Telescope `tests/release-workflow.test.ts`; sf2e-schema/sf2e-data `test/workflow.test.ts` (same assertions, different lines):

- RELEASE-005 "deploy publishes the artifact it uploaded": every deploy-pages step's `artifact_name` equals the uploaded name; exactly two deploy-pages steps.
- New RELEASE-007 test: first deploy has `continue-on-error: true`. The wait and `redeploy` steps have `if: steps.deploy.outcome == 'failure'`, in order after it. Neither attempt sets `timeout`, so the 10-min default applies. `1 + 2 × (10 + 0.6) + 0.5` ≤ job `timeout-minutes` (25). `environment.url` reads both page_urls.
- REPO-004 continue-on-error tests: telescope `tests/workflow.test.ts:77-87`, sf2e-schema `test/workflow.test.ts:134-142`, sf2e-data `test/workflow.test.ts:165-173`. Expect `[["publish-delta","Prune old assets",true],["deploy","Deploy",true]]`; rename the sf2e titles ("only pruning and the first deploy attempt…").
- Prune grace test (all three): passes once the cutoff is 3000. Fails while it is 1800 with timeout 25.
- "[RELEASE-007] %s has a timeout" (telescope `tests/release-workflow.test.ts:270-272`, sf2e-schema `test/workflow.test.ts:266`, sf2e-data `test/workflow.test.ts:302`): deploy expects 25.
- "[RELEASE-004] pruning spares an asset uploaded within the last 30 minutes" (telescope `tests/publish.test.ts:172-179`, sf2e-schema `test/publish.test.ts:160`, sf2e-data `test/publish.test.ts:161`): retitle to "50 minutes"; ages 31, 29, 31 → 51, 49, 51.
- Docs: telescope `docs/specs/release.md:25` "30 minutes (1800 s)" → "50 minutes (3000 s)"; `README.md` "30 minutes" → "50 minutes" (telescope :63, sf2e-schema :86, sf2e-data :77).
- Update "deploy assembles the site without installing dependencies": the run steps list gains `sleep 30`. The `id === "deployment"` lookup becomes `deploy`/`redeploy`.
- "refers only to outputs that exist": still passes (page_url allowed on deploy-pages). Confirm `.outcome` isn't mis-parsed.
- sf2e-schema: buf version assertion → 1.76.0.

## Execution

0. Board: move #184 to In progress. Create sub-issues (`gh issue create -R goodmustache/telescope --parent https://github.com/goodmustache/telescope/issues/184 -p Telescope`, Status Ready, Repos as below): (a) telescope deploy retry + spec, (b) sf2e-schema deploy retry + buf 1.76.0, (c) sf2e-data deploy retry. Move each through In progress → In review → Done.
1. Worktrees off `origin/main` in each repo (telescope's checkout is on `s5g-gear-inventory`; leave it alone). Branch `ci/pages-deploy-retry`.
2. telescope first (owns RELEASE-007): design doc, spec, failing tests, workflow, plan doc. Then sf2e-schema and sf2e-data in parallel (one Sonnet implementer per repo, separate checkouts), same pattern. Commit unsigned, one commit per repo for the retry (+ one for buf in sf2e-schema). `node scripts/repo-guard.mjs` before each commit.
3. Living-spec update, spec-gap-audit, spec compaction (Sonnet per repo, in parallel).
4. Pre-PR review loop: full checks per repo (`bun run guard`, `spec:check`, `lint`, `typecheck`, `test`), one fresh Opus reviewer per repo branch plus one cross-repo-contracts reviewer, then the fix-wave cycle as specified.
5. Show PR descriptions; on OK, sign (`git rebase --force-rebase --gpg-sign origin/main`), repo-guard, push, open 3 PRs, check CI + CodeQL. Merge telescope first: the sf2e specs say "Per T" and link to telescope `main`, so the sf2e PRs state that dependency.

Out of scope: Dependabot (the card asks for updates now; none of the repos has a config).

## Verification

- `bun run test` in each repo: new tests fail before the workflow edit, pass after.
- `actionlint`-equivalent coverage via existing "valid bash" and output-reference tests.
- After merge: watch the next push and scheduled Publish runs in all three repos (`gh run list -w Publish`). A first-attempt artifact miss should show "Wait before retrying" ran and `redeploy` passed in the same attempt.
