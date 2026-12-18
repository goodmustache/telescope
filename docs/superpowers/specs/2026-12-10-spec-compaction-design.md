# Spec compaction and shared spec tooling: design

Issue: goodmustache/telescope#13 (sub-issues #56, #57, #58).

## Intent

Agents, not people, are the main readers of the specs. The living specs of telescope, sf2e-schema, sf2e-data and guard-git hold about 47.7k words, and much of that is repeated:

- The release rules appear in all three hosts.
- The guard-git behaviour is restated in each host.
- The CLAUDE.md sections are near-identical.
- The `versioning.md` sections overlap.

Every agent session pays for that repetition. The copies also drift, because the spec tooling is copied too: `spec-check.mjs`, the Stop hook, the spec-auditor agent and the spec-gap-audit skill exist once per host and already differ.

**Goals**

- About a third fewer words in the living specs, with every requirement ID, MUST/SHOULD, value, edge case, citation and cross-reference kept.
- Each fact stated once, by its owner, and referenced from everywhere else:
  - guard-git owns guard behaviour and the shared spec tooling.
  - telescope owns the release, versioning, project-family and spec-convention text that the hosts share.
- One copy of the spec tooling, in guard-git, used by every host.
- Broken references fail the check instead of misleading agents.
- No requirement over 800 words.

**Non-goals**

- LEGAL.md, which changes only with maintainer approval and is pinned by repo-guard.
- README files.
- `docs/superpowers/**`, which are dated records.
- The `legal-check` skill and the PR template. Both stay per host: the skill differs per host, and GitHub reads the template only from `.github/`.
- Citations in code comments.

**Anti-goals**

- A cut that silently drops a requirement or changes its meaning.
- A reference that points at an ID that doesn't state the cited fact.
- Tests that break whenever prose is reworded.

## Design

### Compaction

- **Readers:** agents. Use lists and tables over prose, and no filler or restated context.
- **References:** a host bullet that repeats an owner's rule keeps its ID and states only its delta: "Per [owner ID](url); here: <delta>". Cross-repo IDs are always links: `https://github.com/goodmustache/<repo>/blob/main/<path>`.
- **CLAUDE.md:** it is loaded in every session, so it is cut hardest. Repo-specific sections and the safety rules stay inline, and the rest links to its owner.
- **Records:** each CLAUDE.md and `docs/specs/README.md` gain one line: `docs/superpowers/**` are dated cycle records, and `docs/specs` wins on conflict. Hiding the records from search (`.rgignore`) was rejected, because Glob and Grep would then also hide the plans that agents must open.

### Shared spec tooling in guard-git (GUARD-011 to GUARD-016)

- **`spec-check.mjs`** (root; GUARD-011, GUARD-012):
  - Based on telescope's copy.
  - Options: `--specs`, `--refs`, `--skip`, `--guard-spec`, `--sibling` and `--quiet`.
  - guard-git runs it on its own `docs/spec.md` as a test.
- **Reference checking** (GUARD-013):
  - Fails on links to missing `.md` files or anchors.
  - Fails on link text that names an ID the target doesn't define.
  - Fails on bare IDs defined neither locally nor in the guard spec.
  - Bare IDs in code spans and fences are ignored.
  - Cross-repo URLs resolve against `--sibling` checkouts, and only warn without one (the CI case).
  - The ID pattern has a trailing boundary, so `ISO-8601` is not an ID.
- **Size budget** (GUARD-014): a warning above 800 words. Longer requirements are split into a one-line parent and sub-IDs, and at least one test keeps citing the parent.
- **Stop hook** (`stop-spec-check.mjs`, root; GUARD-015): honours `stop_hook_active`. A host's settings keep their hardened command prefix and change only the path.
- **Skill and agent** (GUARD-016): `skills/spec-gap-audit/SKILL.md` and `agents/spec-auditor.md`.
  - Hosts commit symlinks to them under `.claude/`, so names stay the same and nothing needs installing.
  - If agent symlinks don't load, the fallback is a local Claude Code plugin.

`.mjs` files sit at the guard-git root because guard-git's scans allow `.mjs` files only at the root, in `githooks/` and in `test/`.

### Tests that pin prose

sf2e-schema's model tests check sections and tokens instead of sentences. They keep each requirement citation and the negative check, so the docs can be reworded without breaking them.

## Requirements

| Change                               | IDs                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Added in guard-git                   | GUARD-011 to GUARD-016, and the GUARD sub-IDs GUARD-017 to GUARD-028 split from GUARD-005, GUARD-007 and GUARD-008 |
| Changed in guard-git                 | GUARD-009 (entry points), GUARD-010 (env allowlist; traceability now cites GUARD-011)                              |
| Added in telescope                   | RELEASE-011 to RELEASE-017 (split from RELEASE-006 and RELEASE-010), REPO-007 to REPO-009 (split from REPO-003)    |
| Added in sf2e-data                   | RELEASE-011 to RELEASE-014                                                                                         |
| Changed to a summary of its children | telescope RELEASE-006, RELEASE-010                                                                                 |
| Changed to cite GUARD IDs            | telescope RELEASE-009, REPO-001, REPO-003; sf2e-schema SCHEMA-007; sf2e-data DATA-022                              |
| Changed without a GUARD citation     | telescope REPO-006 (spec-check from guard-git)                                                                     |
| Compacted without changing meaning   | every other requirement in the in-scope files; hosts split any requirement still over 800 words into sub-IDs       |
| Removed                              | none                                                                                                               |

## Delivery

1. **guard-git:** spec, compaction, tooling, then tag v0.1.6.
2. **Each host, PR A:** the subtree pull plus the adoption wiring. A pull goes in its own PR, so this PR carries only the host changes the pull needs.
3. **Each host, PR B:** the design doc (telescope), the sf2e-schema test pins, and the compaction. PR B is rebased onto main after PR A merges, so its GUARD citations resolve against v0.1.6.
