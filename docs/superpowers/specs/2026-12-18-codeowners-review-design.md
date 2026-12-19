# Code owners and Dependabot assignee design

Repos: telescope (T), sf2e-schema (S), sf2e-data (D), guard-git (G). Requirements added: REPO-015 (T), SCHEMA-014 (S), DATA-033 (D), GUARD-033 (G). Requirements changed: REPO-013 (T), SCHEMA-011 (S, through REPO-013), DATA-028 (D, through REPO-013), GUARD-030 (G).

## Goal

XenoPhex is asked to review every new pull request in the four repositories, and every Dependabot PR is assigned to XenoPhex.

## Design

- Each repository gets `.github/CODEOWNERS` with the single rule `* @XenoPhex`. GitHub then requests XenoPhex's review on each pull request opened by anyone else (Dependabot included); it never requests a review from the author, so XenoPhex's own PRs are unchanged. GitHub reads the first of `.github/CODEOWNERS`, `CODEOWNERS` and `docs/CODEOWNERS`, so the other two must not exist.
- The `main` rulesets keep `require_code_owner_review: false` and `required_approving_review_count: 0`, so the file requests a review and blocks no merge.
- Each `.github/dependabot.yml` entry (`bun` and `github-actions`) gets `assignees: [XenoPhex]`. Dependabot's `reviewers` option is retired in favour of CODEOWNERS, so the review request comes from CODEOWNERS alone.
- G: like its `dependabot.yml`, its `.github/CODEOWNERS` does nothing inside a host's `guard-git/` subtree, since GitHub reads only a repository's top-level locations. Hosts pick it up with their next subtree pull; nothing in a host depends on it.

## Tests

Per repository: a test that the CODEOWNERS file's only rule is `* @XenoPhex`, that no root or `docs/` CODEOWNERS exists, and that it is printable ASCII; a test that both Dependabot entries assign XenoPhex. Each fails before the change.
