# Source policy Implementation Plan (telescope#107)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Context

Today the engine resolves overlaps with "the later release wins, per entity id". It also pulls in any book that defines something referenced, and it lets a selection drop Player Core. The approved design `telescope/docs/superpowers/specs/2026-12-13-source-policy-design.md` (commit ed335fc on `source-policy-107`) replaces this with a declared source policy. It adds relation fields on `Source` (`core`, `requires`, `amends`, `revises`), release order by those relations, completion by core, requires, amend-target and errata, and a fold that reports `collision` and `scope` gaps. It also adds `excludeSources`, `dependents` for the picker, character format 2, builder messages, RULING-026 and RULING-027.

After approval, this plan is copied verbatim to `telescope/docs/superpowers/plans/2026-12-13-source-policy.md` and committed unsigned on `source-policy-107`. A fresh Opus plan reviewer then reviews it. The sub-issues are filed after that.

**Goal:** Sources compose by declared relations only, across sf2e-schema (v0.8.0), sf2e-data and the telescope engines.

**Architecture:** Each bundle's `Source` carries its relations. The ruleset catalog derives per-source facts and relation problems from them, and the problems become gaps rather than errors. Order, completion and fold read those facts. sf2e-data rejects every relation problem, collision and out-of-scope override at publish. The character file records the request and the reasons.

**Tech Stack:** Bun 1.4.5, TypeScript 7, vitest, protobuf-es with protovalidate (sf2e-schema), YAML (sf2e-data).

**Spec:** `telescope/docs/superpowers/specs/2026-12-13-source-policy-design.md`

## Global Constraints

- Engines import only `@bufbuild/protobuf` and `@goodmustache/sf2e-schema`; no DOM or Svelte (ARCH-001).
- `packages/ruleset`, `packages/character` and `packages/builder` move to `github:goodmustache/sf2e-schema#v0.8.0` in one commit (RELEASE-014).
- Tests are named `[ID] …`. The telescope specs (ruleset, character, builder) are set to `status: draft` in Task 1 and back to `implemented` in Task 11 (`spec-check.mjs` fails untested IDs only in implemented specs). sf2e-schema and sf2e-data specs stay implemented: their new IDs land with their tests.
- Code that implements a policy rule ends its comment `Modelling choice: <why> (RULING-026)`. Book rules carry `Rules: <book> › … › <entry>` lines, with no page.
- Commit unsigned (`git -c commit.gpgsign=false commit`). Run `node scripts/repo-guard.mjs` before each commit. Review fixes amend their commit with `--fixup` and autosquash.
- No doc, spec or code keeps "A later entity with the same id replaces the earlier one" as the general rule. Check with `rg -i "same id replaces"` across the three repos.
- New IDs: RULESET-012 (`dependents`); MODEL-049 (`Source` relations); DATA-025 (relation checks), DATA-026 (collision), DATA-027 (override scope).

## Review Focus

1. **Catalogs built from bundles under schema 0.2–0.7.** Such a catalog has no relation fields and must resolve as before, with no throw: no core source, nothing auto-added, only relation gaps. Task 4 tests the catalog; Task 7 tests `resolveRuleset`.
2. **Errata with a later printing that incorporates it.** E@2025 amends A@2024; A@2027 supersedes E@2025. The order must be A@2024, E, A@2027, with no cycle, and A@2027's text wins. Task 5.
3. **A saved format-1 file whose `added` used `reference`.** It must read, migrate and resolve. A collision is a builder problem, not a throw. Task 8.
4. **Excluding an errata that another selected errata requires.** `SelectionError`, and `dependents` lists the requirer. Task 6.
5. **Two releases of one source with different relation fields.** One `relation` gap per source (`mismatch`). The facts come from the latest release, and resolution doesn't fail. Task 4 (catalog) and Task 7 (`resolveRuleset`).

---

## Waves

| Wave | Tasks                                                                                                                                                                     | Repo | Blocked by |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------- |
| 1    | 1 Specs and rulings (T) · 2 Schema v0.8.0, reviewed, PR, merged, released (S)                                                                                             | T, S | —          |
| 2    | 3 Data checks (D) · 4 Catalog facts, then 5 Order, 6 Selection, 7 Fold in parallel, then 9 Character after 6, then 10 apps/web after 9, then 8 Builder after 7 and 10 (T) | D, T | v0.8.0 tag |
| 3    | 11 Audits, compaction, review loop, PRs (T, D)                                                                                                                            | T, D | all        |

Task 2 ends with its own pre-PR review, signing and PR. The user merges it and the release workflow tags v0.8.0. Tasks 3–10 need the generated fields, so they wait for the tag; only Task 1 proceeds meanwhile. Within wave 2 each task runs its own package's tests. Tasks 6 and 7 change types that character and builder consume, so the full `bun run test typecheck` goes green only once Tasks 8, 9 and 10 land (the root `typecheck` includes apps/web's `svelte-check`); that is the wave-2 gate. Tasks 5, 6 and 7 touch different files, so they run in parallel, with their suites run serially.

---

### Task 1: Rulings and living specs (telescope)

**Files:** Modify `docs/rulings.md`, `docs/specs/ruleset.md`, `docs/specs/character.md`, `docs/specs/builder.md`.

- [ ] Add RULING-026 and RULING-027 to `docs/rulings.md`, as drafted in the design ("RULING-026 (draft)" and "RULING-027 (draft)" sections).
- [ ] Update `ruleset.md`:
  - rewrite RULESET-001 to RULESET-007 and RULESET-010 per the design sections "Release facts and catalog", "Release order", "Selection and completion" and "Fold";
  - add RULESET-012 per "Deselecting";
  - set `status: draft`.
- [ ] Update `character.md`: CHAR-001 (`CURRENT_FORMAT` 2), CHAR-002 (`excludeSources`, the new reasons), CHAR-009 (the format 1→2 step), CHAR-010 (key order: `sources`, `excludeSources`, `asOf`) and CHAR-011. Set `status: draft`.
- [ ] Update `builder.md` BUILD-030: the `ruleset` kind, the gap messages, the suppression set and the missing-core warning. Set `status: draft`.
- [ ] Run `bun run spec:check`. Expect no errors (warnings for untested draft IDs only).
- [ ] Commit: `docs(specs): source policy`.

### Task 2: `Source` relations, v0.8.0 (sf2e-schema)

**Files:**

- Modify: `proto/sf2e/v1/source.proto`, `docs/model.md`, `docs/specs/data-model.md`, `CHANGELOG.md`, `package.json` (version), and every documented pin (`README.md:14`, `docs/versioning.md:81`; RELEASE-008).
- Test: `test/model.test.ts` (with `test/helpers/model.ts` and `test/fixtures`; the MODEL-024 doc test is near line 1572), `test/breaking.test.ts` (if it lists allowed changes).

**Produces:** `Source.core` (bool, field 11), `Source.requires` (repeated string, 12), `Source.amends` (string, 13), `Source.revises` (repeated string, 14), and generated TS `Source.core/requires/amends/revises`.

- [ ] Write failing tests in `test/model.test.ts`:
  - `[MODEL-049] errata and FAQ need amends`: a Source with kind ERRATA and no `amends` is invalid; the same with `amends: "player-core"` is valid; a RULEBOOK with `amends` set is invalid.
  - `[MODEL-049] relation ids follow the source-id pattern and are unique`: `requires: ["a","a"]` is invalid, and so is `revises: ["Bad Id"]`.
- [ ] Run `bun run test test/model.test.ts`. Expect FAIL (unknown fields).
- [ ] Add the fields with protovalidate rules. Use a message-level CEL rule for kind and `amends`, `repeated.unique`, and the pattern `^[a-z0-9][a-z0-9-]*$` (sf2e-data's `SOURCE_ID_RE`) for the ids. `SourceRelease.supersedes` stays unvalidated per message: its scope depends on other sources' `amends`, so sf2e-data (Task 3) and the engine (Task 4) check it. The design lists it as a schema tightening; the schema can't express it.
- [ ] Run `bun run generate` (or the repo's codegen script), then `bun run test`. Expect PASS.
- [ ] Update `docs/model.md` "Release order": drop "A later entity with the same id replaces the earlier one" and the cross-source reprint example, and state the composition rules, citing RULING-026 in telescope. Rewrite MODEL-024, change MODEL-009 (override scope is a convention the consumers check), and add MODEL-049 in `data-model.md`. Write the CHANGELOG entry naming the tightened rule (ERRATA and FAQ need `amends`) and noting that the narrower `supersedes` scope is enforced by sf2e-data and the engine.
- [ ] Run `bun run lint typecheck test spec:check release:check` and `node scripts/repo-guard.mjs`. Bump the version to 0.8.0 and the documented pins per `docs/versioning.md`. Commit: `feat(source): source relations`.
- [ ] Pre-PR review loop for this repo (a fresh Opus reviewer, fix waves). Show the PR description, and after the user's OK sign the branch, push and open the PR. Check CI and CodeQL. After the user merges it, confirm that the release workflow tags v0.8.0.

### Task 3: Relation, collision and scope checks (sf2e-data)

**Files:**

- Create: `tools/relations.ts`.
- Modify: `tools/order.ts`, `tools/refs.ts` (`closureErrors`), `tools/state.ts` (`foldReleases`), `tools/validate.ts`, `tools/presence.ts`, `tools/reserved.ts`, `package.json` (pin v0.8.0), `docs/specs/data-pipeline.md`.
- Create fixtures under `fixtures/sources/`: `fixture-errata` (amends fixture-core), `fixture-book` (requires nothing), `fixture-remaster` (revises fixture-book), and a new fixture-core release `fixtures/sources/fixture-core/<date>/` that supersedes a fixture-errata release. Set `core: true` in `fixture-core/source.yaml`. Test-only bad cases go in temp trees, as the existing tests build them.
- Test: `tools/test/relations.test.ts`, `tools/test/order.test.ts`, `tools/test/refs.test.ts`, `tools/test/state.test.ts`.

**Produces:**

- `relationErrors(sources: LoadedSource[]): ValidationError[]`
- `sourceRelations(source: LoadedSource): { core: boolean; requires: string[]; amends?: string; revises: string[] }`

- [ ] Pin `#v0.8.0` and run `bun install`. Add the four fields to the DATA-016 and DATA-020 tables: ids are skipped, and `amends` is required for errata and FAQ. Run `bun run test`, then fix the exhaustive-table failures and give `amends` to the ERRATA and FAQ sources the existing tests build (`tools/test/{schema,order,validate}.test.ts`).
- [ ] Write failing tests `[DATA-025]`, one per relation problem: two core sources; a dangling `requires`/`amends`/`revises`; a source naming itself; the core source declaring a relation; a cycle across relations; an errata without `amends`; `supersedes` naming another source that isn't an errata or FAQ amending it.
- [ ] Implement `relationErrors` and wire it into `validate.ts`'s cross-file pass.
- [ ] Write failing `[DATA-010]` tests:
  - E@2025 amends A, and A@2027 supersedes E: the order is A@2024, E, A@2027;
  - a same-date relation edge that conflicts with `supersedes`: `supersedes` wins.
- [ ] Implement the relation edges in `orderReleases`: they point only to target releases dated on or before the dependent release, and the implied core edge counts. Their effect on date order mirrors telescope Task 5.
- [ ] Write failing `[DATA-026]` (a cross-source same-id define without `revises` is an error; one with `revises` is not) and `[DATA-027]` tests (an override of an entity owned by a source outside own, amended or revised (transitively) is an error; FAQ then errata on one Player Core entity is fine).
- [ ] Implement both in `foldReleases`, using the owner, which is the source of the latest define.
- [ ] Write failing `[DATA-011]` tests:
  - book B refers to an entity defined only in an unrelated book C: error;
  - B requires C: OK;
  - an errata's reference resolved by its amended source: OK.
- [ ] Rewrite `closureErrors` to check each release against the fold of the selection its own source implies: the core source, `requires` (transitive), the `amends` target, and earlier releases of each, dated on or before the release.
- [ ] Add the fixtures. Run `bun run lint typecheck test validate validate:fixtures spec:check` and repo-guard. `sources/` has no published releases yet, so nothing needs republishing. Commit: `feat(validate): source policy checks`.

### Task 4: Catalog relation facts and the schema pin (telescope ruleset)

**Files:**

- Create: `packages/ruleset/src/relations.ts`.
- Modify: `packages/ruleset/src/types.ts`, `catalog.ts`, `index.ts`, `testing.ts` (a `source` helper accepting relations); `package.json` in ruleset, character and builder (pin v0.8.0); `bun.lock`.
- Test: `packages/ruleset/src/relations.test.ts`, `catalog.test.ts`.

**Produces (types.ts):**

```ts
export interface SourceFacts {
  readonly kind: SourceKind;
  readonly core: boolean;
  readonly requires: readonly string[];
  readonly amends?: string;
  readonly revises: readonly string[];
}
export type Relation = "core" | "requires" | "amends" | "revises" | "supersedes" | "cycle" | "mismatch";
export interface RelationProblem { readonly sourceId: string; readonly relation: Relation; readonly message: string }
// Catalog gains:
readonly sources: ReadonlyMap<string, SourceFacts>;   // from each source's latest release
readonly coreSourceId?: string;                       // absent when there is no core source, or more than one
readonly relationProblems: readonly RelationProblem[]; // sorted by sourceId, relation
```

`relations.ts` exports `sourceFacts(bundles: readonly ReleaseBundle[]): { sources; coreSourceId?; problems: RelationProblem[] }`, unordered (the latest release is the one with the greatest `releaseDate`, unique per source), and `allowedSupersedes(release, target, sources): boolean`. `allowedSupersedes` returns true for the same source, or for a target whose source is an errata or FAQ that amends the release's source.

- [ ] Write failing tests:
  - `[RULESET-001] relation facts come from the latest release`;
  - `[RULESET-001] differing facts across releases are one mismatch problem`;
  - `[RULESET-001] two core sources: no coreSourceId, a core problem each`;
  - `[RULESET-001] a cross-source supersedes outside the allowed set is a problem, not a CatalogError`;
  - `[RULESET-001] a relation cycle is a cycle problem`;
  - `[RULESET-001] an errata without amends is an amends problem`;
  - `[RULESET-001] bundles without relation fields build a catalog with no core source` (Review Focus 1).
- [ ] Run `bun run --filter @telescope/ruleset test`. Expect FAIL.
- [ ] Implement it in `relations.ts` and `catalog.ts`; leave `order.ts` to Task 5. `createCatalog` throws for exactly what it throws today, including a supersedes cycle (otherwise its releases would silently vanish from the order). A `supersedes` reference outside the allowed set is reported as a `supersedes` problem instead of a throw; Task 5 drops the edge from ordering. Add `[RULESET-001] a supersedes cycle still throws CatalogError`. Move all three pins to v0.8.0 and run `bun install`.
- [ ] Run the ruleset tests and `bun run typecheck`. Expect PASS. Commit: `feat(ruleset): source relation facts`.

### Task 5: Release order (telescope ruleset)

**Files:** Modify `packages/ruleset/src/order.ts` and `catalog.ts`. Test: `order.test.ts`.

**Consumes:** `SourceFacts`, `coreSourceId` (Task 4).
**Produces:** `orderReleases(bundles: readonly ReleaseBundle[], facts: { sources: ReadonlyMap<string, SourceFacts>; coreSourceId?: string }): { order: ReleaseBundle[]; problems: RelationProblem[] }`.

- [ ] Write failing tests:
  - `[RULESET-002] a release applies after the releases dated on or before it of each source it requires, amends or revises`;
  - `[RULESET-002] every non-core release applies after core releases dated on or before it`;
  - `[RULESET-002] errata then incorporating printing: A@2024, E@2025, A@2027` (Review Focus 2);
  - `[RULESET-002] on a same date, supersedes wins over a relation edge`;
  - `[RULESET-002] a cycle within relation edges drops those edges and is reported`;
  - `[RULESET-002] ties break by date, kind rank, source id`.
- [ ] Run the tests. Expect FAIL.
- [ ] Implement it. A node's `before` set is its `supersedes`, plus the releases its relation edges reach (transitively through requires, amends and revises, and the implied core) dated on or before it. Drop a relation edge when the reverse path exists through `supersedes`. When relation edges alone form a cycle, drop them and push a `cycle` problem. Keep `KIND_ORDER`.
- [ ] Run the tests. Expect PASS. Commit: `feat(ruleset): order by source relations`.

### Task 6: Selection, completion and `dependents` (telescope ruleset)

**Files:** Modify `packages/ruleset/src/select.ts`, `types.ts` and `index.ts`. Test: `select.test.ts`, `resolve.test.ts` (it drops the cross-source `supersedes` add at line 85). The character package's copies of `AddReason` and `AddedRelease` must equal these (`packages/character/src/types.test.ts:16-20`); Task 9 changes them, and until it lands the character suite is red.

**Produces:**

```ts
export type AddReason = "core" | "requires" | "amend-target" | "errata" | "earlier-release" | "as-of";
export interface AddedRelease { readonly pin; readonly from; readonly reason: AddReason } // entityId/referrerId removed
chooseReleases(catalog, { sourceIds, asOf?, excludeSources?: readonly string[] }): Selection
completePins(catalog, pins): Completed   // unchanged signature; Unmet stays for override-target/reference gaps
dependents(catalog: Catalog, sourceIds: readonly string[]): ReadonlyMap<string, readonly string[]>
// key: a selected source; value: the selected sources that need it (require transitively, amend it, or all others when key is the core source), sorted
```

- [ ] Write failing tests, one per rule:
  - `[RULESET-004] core is added with its releases up to asOf, else its earliest`;
  - `[RULESET-004] requires is transitive with the same date rule`;
  - `[RULESET-004] a selected errata adds its amend target`;
  - `[RULESET-004] errata of selected sources are added up to asOf unless excluded`;
  - `[RULESET-004] supersedes adds nothing`;
  - `[RULESET-004] completePins adds only unpinned sources, dated on or before the latest needing pin`;
  - `[RULESET-004] completePins does not add errata`;
  - `[RULESET-005] resolving chooseReleases output adds nothing`;
  - `[RULESET-005] from tie-break: reason order core, requires, amend-target, errata, earlier-release, as-of, then catalog order`;
  - `[RULESET-003] excludeSources naming a rulebook, a named source or a required errata throws SelectionError` (Review Focus 4);
  - `[RULESET-012] dependents lists requirers, amenders, errata requiring errata, and everyone for core`.
- [ ] Run the tests. Expect FAIL.
- [ ] Implement it. Replace `releaseCandidates` with rule stages 1–4 (core, requires, amend-target, errata). Keep `earlier-release`. Remove the `definers` stages 2 and 3, so `unmetTargets` and `unmetReferences` only report. Rules 1–3 skip sources already pinned. The date bound for a dependency is the latest date among the pins that need it, falling back to its earliest release. In `chooseReleases`, rule 4 runs inside the loop with `as-of`.
- [ ] Run the tests. Expect PASS. Commit: `feat(ruleset): complete selections by source relations`.

### Task 7: Fold, gaps and resolution (telescope ruleset)

**Files:** Modify `packages/ruleset/src/fold.ts`, `resolve.ts` and `types.ts`. Test: `fold.test.ts`, `resolve.test.ts`.

**Consumes:** `SourceFacts`, `relationProblems` (Task 4).
**Produces:**

```ts
export interface EntityGap {
  readonly kind: "override-target" | "patch-base" | "reference" | "collision" | "scope";
  readonly pin: ReleasePin; readonly entityId: string;
  readonly referrerId?: string; readonly otherPin?: ReleasePin; // otherPin: collision only
}
export interface RelationGap { readonly kind: "relation"; readonly sourceId: string; readonly relation: Relation; readonly message: string }
export type Gap = EntityGap | RelationGap;
foldReleases(releases, sources: ReadonlyMap<string, SourceFacts>): FoldResult   // FoldResult gains collisions: { release; entityId; other: CatalogRelease }[] and outOfScope: { release; targetId }[]
```

- [ ] Write failing tests:
  - `[RULESET-007] a same-source later define replaces, and a later define from an unrelated source does not`;
  - `[RULESET-007] a revising define replaces transitively`;
  - `[RULESET-007] an unrelated define is a collision; the entity stays; otherPin is the owner's latest defining pin`;
  - `[RULESET-007] a printing of a revised book after the remaster collides`;
  - `[RULESET-007] a removed entity keeps its owner`;
  - `[RULESET-007] override scope: own, amended, revised transitively apply; FAQ then errata both apply; errata of a revised source is a scope gap`;
  - `[RULESET-010] a revising define continues history, and a colliding define adds nothing to it`;
  - `[RULESET-006] relation gaps only for selected sources, after release gaps, by source id`;
  - `[RULESET-006] resolveRuleset on bundles without relation fields doesn't throw and reports only relation gaps` (Review Focus 1);
  - `[RULESET-006] resolveRuleset with differing facts across releases reports one mismatch gap` (Review Focus 5).
- [ ] Run the tests. Expect FAIL.
- [ ] Implement it. Track an `owner: Map<string, string>` of entity id to source id, which `define` sets and REMOVE keeps. `define` replaces when the owner is the same source or one it revises transitively; otherwise it records a collision and keeps the entity. `apply` checks the owner is in scope before applying, or records `outOfScope`. `resolveRuleset` maps collisions and `outOfScope` to `EntityGap`s, and the catalog's `relationProblems` for the selected sources to `RelationGap`s after the sorted release gaps.
- [ ] Run the ruleset tests. Expect PASS (builder stays red until Task 8). Commit: `feat(ruleset): fold by source relations`.

### Task 8: Builder problems (telescope builder)

**Files:** Modify `packages/builder/src/types.ts` (`ProblemKind`), `problems.ts` (`gapProblems`), `build.ts` (the gaps set at line 82). Test: `problems.test.ts`, `build.test.ts`.

**Consumes:** `Gap` union (Task 7), `AddReason` `core` (Task 6), format 2 (Task 9).

- [ ] Write failing tests:
  - `[BUILD-030] a collision gap says "X is defined by both A and B; B's definition is ignored"`;
  - `[BUILD-030] a scope gap says "A's override of X is outside its sources and was not applied"`;
  - `[BUILD-030] a relation gap names the source and relation, deduped by both`;
  - `[BUILD-030] collision and scope gaps don't suppress problems`;
  - `[BUILD-030] a core entry in selection.added gives a ruleset warning`;
  - `[CHAR-009] a format-1 file using reference reads, migrates and builds` (Review Focus 3), beside `packages/builder/test/fixtures/index.ts`: builder depends on character, not the other way.
- [ ] Run the tests. Expect FAIL.
- [ ] Implement it: add `"ruleset"` to `ProblemKind`. `gapProblems` switches on `kind`. Only `override-target`, `patch-base` and `reference` ids go into the suppression set.
- [ ] Run `bun run test typecheck` and `bun run test:e2e` (the wave-2 gate). Expect PASS. Commit: `feat(builder): source policy problems`.

### Task 9: Character format 2 (telescope character)

**Files:** Modify `packages/character/src/types.ts`, `validate.ts` (`REASONS`, the request parse), `read.ts` (`MIGRATIONS`), `canonical.ts` (`requestDocument` key order), `create.ts`, `schema.ts` (the JSON Schema, if it lists reasons). Test: `validate.test.ts`, `read.test.ts`, `canonical.test.ts`.

**Produces:** `CURRENT_FORMAT = 2`; `AddReason` as in Task 6; `RulesetRequest` sources form `{ sources: readonly string[]; excludeSources?: readonly string[]; asOf?: string }`; `AddedRelease` without `entityId`/`referrerId`.

- [ ] Write failing tests:
  - `[CHAR-002] excludeSources: unique, non-empty, disjoint from sources and pins`;
  - `[CHAR-002] the new reasons are accepted; supersedes, override-target and reference are rejected in format 2`;
  - `[CHAR-009] a format-1 file migrates: retired added entries dropped, pins and request kept`;
  - `[CHAR-010] key order sources, excludeSources, asOf`;
  - `[CHAR-001] new files are format 2`.
- [ ] Run the tests. Expect FAIL.
- [ ] Implement it. Add one `MIGRATIONS` step that drops the `added` entries whose reason is retired.
- [ ] Run the character tests, including `types.test.ts`. Expect PASS. Commit: `feat(character): format 2`.

### Task 10: apps/web fixtures and store (telescope apps/web)

**Files:** Modify `apps/web/src/lib/character-fixtures.ts` (lines 23–24 and 103–106 use the reasons `supersedes` and `reference`). Test: the existing `character-store` tests.

- [ ] Run `bun run --filter @telescope/web typecheck` and confirm it fails on the retired reasons.
- [ ] Change the fixtures to format 2 with the reasons `core` and `errata`. If it helps, add a format-1 YAML fixture to prove the store reads and migrates it: `[CHAR-009] the store reads a format-1 file`.
- [ ] Run `bun run --filter @telescope/web typecheck test`. Expect PASS (builder stays red until Task 8). Commit: `test(web): format 2 fixtures`.

### Task 11: Audits, compaction and PRs (all repos)

- [ ] Set `status: implemented` in ruleset.md, character.md and builder.md. Run `bun run spec:check` in telescope and sf2e-data. Expect no errors.
- [ ] Run `rg -i "same id replaces|later entity with the same id"` across the three repos. Expect no hits outside dated records.
- [ ] Run the `spec-gap-audit` skill per repo, with the design and this plan as input, and fix the gaps.
- [ ] Compact the specs per the standard prompt.
- [ ] Pre-PR review loop for telescope and sf2e-data: a fresh Opus reviewer per repo, fix waves, then a Rules review of the code citations.
- [ ] Run `legal-check`: the data fixtures and UI text change.
- [ ] Show the PR descriptions and get the user's OK. Then sign each branch, push, open the PRs, and check CI and CodeQL. Move the sub-issues and #107 to Done when merged.

## Verification

- Per repo: `bun run lint typecheck test spec:check` and `node scripts/repo-guard.mjs`. In sf2e-data, also `validate validate:fixtures release:check`. In telescope, also `bun run test:e2e`.
- An end-to-end check in `packages/ruleset/src/resolve.test.ts`: a catalog of fixture-core (core), fixture-errata (amends core), fixture-book and fixture-remaster. With `chooseReleases({ sourceIds: ["fixture-book"] })`:
  - the selection adds core with reason `core` and the errata with reason `errata`;
  - `resolveRuleset` has no gaps;
  - adding an unrelated colliding book yields one `collision` gap.
- sf2e-data's delta-schema CI job goes green after v0.8.0 ships and the pin moves.
