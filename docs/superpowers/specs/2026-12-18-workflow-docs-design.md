# Workflow docs design

Repos: telescope (T), sf2e-schema (S), sf2e-data (D), guard-git (G). Requirement added: GUARD-034 (G). Requirements changed: REPO-014 (T, a settings note only); REPO-008 and REPO-009 (T), SCHEMA-006 and SCHEMA-007 (S) and their D equivalents when the hosts link the agents.

## Goal

A fresh clone, a cloud session or a contributor has everything needed to work on the project. Nothing the work depends on is kept only on one machine.

## Design

- `docs/workflow.md` in T is the one description of how work runs across the four repos: workspace, board, rulebooks, plans, rules reviews, subagents, reviews, commits, pull requests and testing traps. T's `CLAUDE.md` and `README.md` and the `CLAUDE.md` of S and D link to it. It links to the spec conventions, the rulings log and the versioning docs instead of restating them.
- It isn't a living spec: it has no requirement IDs, because no test can check how people and agents work. A rule that can be checked belongs in a spec.
- The six workflow agents ship in G's `agents/` (GUARD-034) and reach each host through the subtree and symbolic links, like `spec-auditor`.
- Facts about one repo go to that repo: the corpus and first-release notes to D, the annotation extension number to S, the signed subtree pull to G.
- The repos are public, so the docs name no home directory and no signing setup.
- A pull request branch may be force-pushed with `--force-with-lease` to amend commits already pushed. The permission rules deny `--force` and `-f`, and the rulesets block a force-push to `main`.

## Approaches

| Approach                                               | Trade-off                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| One workflow doc in T, linked from the others (chosen) | One copy to maintain; a reader of S or D follows a link                                          |
| A private repo for workflow rules                      | Nothing about process is public, but contributors and cloud sessions need access to a fifth repo |
| A copy in each repo                                    | No links to follow, but four copies drift apart                                                  |

## Tests

G: tests for GUARD-034 that fail without the agent files. Hosts: the existing symbolic link and `ask` rule tests, extended to the six agents. `docs/workflow.md` is checked by `bun fmt --check` and review; `spec:check` doesn't read it.
