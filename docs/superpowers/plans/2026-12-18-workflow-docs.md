# Workflow docs plan

Design: [2026-12-18-workflow-docs-design.md](../specs/2026-12-18-workflow-docs-design.md).

| Wave | Tasks                                                                                                                                                                                                                                                                                                                                                 | Depends on          |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| 1    | **T:** `docs/workflow.md`, links, force-push rule, pull request template, versioning and REPO-014 notes. **D:** links, force-push rule, corpus, reserved-names and first-release notes. **S:** links, force-push rule, Buf rate limit, annotation number. **G:** agents, GUARD-034 with its tests first, `-S` in the subtree commands, version 0.1.10 |                     |
| 2    | The maintainer tags G v0.1.10 and pulls it into T, S and D. In each host: six symbolic links, one `ask` rule per link, the specs and tests that list them                                                                                                                                                                                             | G merged and tagged |

In both waves, run `guard`, `spec:check`, `lint`, `typecheck` and `test` in each repo, update living specs and run `spec-gap-audit`, then the pre-PR review. It includes a cold-start check: an agent with only the repos answers questions about the workflow.
