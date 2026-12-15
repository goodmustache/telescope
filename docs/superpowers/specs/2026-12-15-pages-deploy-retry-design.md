# Pages deploy retry design

Card: [telescope#184](https://github.com/goodmustache/telescope/issues/184). Repos: telescope (T), sf2e-schema (S), sf2e-data (D). Requirements changed: RELEASE-004, RELEASE-005, RELEASE-007 (T, which S and D follow), REPO-004 (T).

## Cause

The `deploy` job of each repository's `publish.yml` assembles the Pages site, uploads it with `actions/upload-pages-artifact@v5` and deploys it with `actions/deploy-pages@v5`. The failed first attempts listed on the card fall into two classes:

- **Artifact listing lag.** The upload finalizes `github-pages-<attempt>`. About 0.3 s later, deploy-pages lists the run's artifacts (`getArtifactMetadata` in deploy-pages' `src/internal/api-client.js`), and the new artifact isn't in the list yet. The log shows "Found 1 artifact(s)" (only the channel's build artifact) or "Found 0", then "No artifacts named github-pages-1 were found". deploy-pages doesn't retry the lookup. A re-run passes because by then the artifact is listed. Runs 48135942048, 48212796297, 48634056707, 49306157965 and 49477244619 show this. The card's other "Fetching artifact metadata" and "deploy job failed" runs have the same symptom; 47573006025's log wasn't read.
- **Pages failures.** In 47568708395 the deployment was created, then Pages answered "Deployment failed, try again later". In 49156807711 the deployment stayed `deployment_queued`, then `syncing_files`, until deploy-pages' 10-minute timeout cancelled it.

The artifact name, its attempt suffix and the concurrency are correct. A deploy-pages step that passes takes about 6 s.

## Design

The deploy job deploys at most twice:

1. `Deploy` (`id: deploy`) runs deploy-pages with `continue-on-error: true`.
2. If that step failed (`steps.deploy.outcome == 'failure'`), `Wait before retrying` runs `sleep 30`, then `Retry the deploy` (`id: redeploy`) runs deploy-pages again with the same artifact. If the retry fails, the job fails.

The environment URL is `steps.redeploy.outputs.page_url || steps.deploy.outputs.page_url`.

Each attempt keeps deploy-pages' default 10-minute timeout, so a slow deploy that passes today still passes. deploy-pages starts that clock after it creates the deployment and checks it only after a status poll, which waits up to 30 s (poll cap) plus 16.4 s (error backoff), with ±20% jitter. So an attempt can run about 56 s over. The job's timeout is 25 minutes: about 1 minute of setup, plus 2 × 10.93, plus the 0.5-minute wait, comes to about 23.4. deploy-pages cancels its own deployment when it times out or the job is cancelled, so a retry never races a stalled deployment. Each attempt requests its own OIDC token.

Pruning spares assets uploaded within twice the deploy job's timeout (RELEASE-004), so the grace becomes 50 minutes (3000 s). REPO-004 allows `continue-on-error` on the `Deploy` step as well as on `Prune old assets`.

### Why not two jobs

GitHub's starter workflow uploads in one job and deploys in another. Here the `pages` concurrency group sits on the one `deploy` job and covers both the assembly, which reads the releases, and the deploy. With two jobs, run A could assemble, run B could assemble and deploy, and then A could deploy an older site over B's.

### Limits

The retry is proven only against the listing lag. During a long Pages outage the second attempt can fail too, and the run fails as it does without the retry. A green run whose first attempt failed keeps that attempt's error annotations.

## Action and tool versions

Every action is on its latest major release: `checkout@v7`, `cache@v6`, `configure-pages@v6`, `upload-artifact@v7`, `download-artifact@v8`, `upload-pages-artifact@v5`, `deploy-pages@v5` (v5.0.1), `setup-bun@v2` and `bufbuild/buf-action@v1`. Bun 1.4.5 is the latest. S moves buf from 1.75.0 to 1.76.0.

## Tests

In each repository:

- The deploy job's steps after the upload are exactly `Deploy`, `Wait before retrying` and `Retry the deploy`, with the conditions above. Neither deploy-pages step sets `timeout`, and two attempts plus the wait fit in the job's timeout.
- Both deploy-pages steps use the uploaded artifact's name. The environment URL reads both steps' `page_url`.
- The deploy job's timeout is 25 minutes, and the prune cutoff is twice that.
- Pruning spares an asset 49 minutes old and deletes one 51 minutes old.
- `continue-on-error` appears only on `Prune old assets` and `Deploy`.
