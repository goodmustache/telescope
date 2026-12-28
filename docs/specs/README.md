# Living Specs

This folder describes how the system behaves **today**. Its files are the source of truth for behavior, and every feature and bug fix keeps them current. `docs/superpowers/**` are dated cycle records, not current behaviour; `docs/specs` wins on conflict.

| Kind        | Where                                                 | Describes                                                                |
| ----------- | ----------------------------------------------------- | ------------------------------------------------------------------------ |
| Living spec | `docs/specs/<capability>.md`                          | Current behavior, written as numbered requirements                       |
| Design doc  | `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` | A proposed **change** (Superpowers brainstorming output)                 |
| Plan        | `docs/superpowers/plans/YYYY-MM-DD-<feature>.md`      | The implementation steps for a change (Superpowers writing-plans output) |

A plan is deleted in its card's last pull request; design docs stay.

## File format

```markdown
---
status: draft | implemented
owner: <github handle or team>
---

# <Capability name>

<One paragraph: what this capability is and why it exists.>

## Requirements

- **[EXAMPLE-001]** Releases are applied in ascending `release_date` order.
- **[EXAMPLE-002]** When two releases define the same entity id, the later release wins.
```

- A **requirement ID** is `<AREA>-<NNN>`; GUARD-011 (in `guard-git/docs/spec.md`) states its format and the definition, citation and uniqueness rules, and GUARD-012 states `spec-check`'s options and output, GUARD-013 its reference rules and GUARD-014 the requirement size budget. IDs are never reused or renumbered. A removed requirement keeps a strikethrough line with `(removed YYYY-MM-DD: reason)` and no bold-bracket ID markup.
- A requirement that encodes a game rule names its source with book and page; the code implementing it carries the `Rules:` line (format in CLAUDE.md's citation rule).
- `status: implemented` means every requirement in the file has at least one test. `guard-git/spec-check.mjs` enforces this in CI.
- **Tests** cite requirements by putting the ID in brackets in the test name, e.g. `it("[EXAMPLE-002] later release wins", …)`.
- A requirement stays under 800 words (definition line to the next definition or heading); `spec-check` fails above that. To split one, keep the parent as a one-line summary and move the rules into new sub-IDs, each cited by a test.
- Text another repo owns is referenced by its ID, not restated. Cross-repo references are links.

## Workflow

1. Brainstorm with Superpowers. The design doc lists the requirement IDs it adds, changes or removes.
2. Update the living spec **first**, before writing code. When the change makes or depends on a ruling against the official rules (the books are silent, ambiguous or in conflict, or we deviate on purpose), add or update its entry in the [rulings log](../rulings.md) in the same change and cite its `RULING-NNN` ID next to the requirement (REPO-012).
3. Write tests that cite the IDs, then implement (TDD).
4. Finish with `bun run spec:check` and the `spec-gap-audit` skill.

### Bug fixes

Classify the bug before you fix it:

- **Spec missing.** Add the requirement it reveals.
- **Spec wrong.** Correct the requirement and note the change in the PR.
- **Code violates spec.** No spec change is needed.

In every case, add a regression test that cites the requirement ID.
