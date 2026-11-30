# S3: Ruleset Resolution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement `@telescope/ruleset`: resolve published release bundles and pinned releases into entities with provenance.

**Architecture:** `createCatalog` parses, checks and orders all bundles. `fold` applies selected releases and reports what is missing. `select` uses `fold` to complete selections to a fixpoint, and `resolveRuleset` completes, folds and adds gaps.

**Tech Stack:** TypeScript 7, vitest 5, `@bufbuild/protobuf` 2.17, `@goodmustache/sf2e-schema` v0.2.0.

**Spec:** `docs/superpowers/specs/2026-11-30-s3-ruleset-resolution-design.md` and `docs/specs/ruleset.md` (normative wording). Semantics: `../sf2e-schema/docs/model.md`. Complete-data reference implementation: `../sf2e-data/tools/{order,state,refs}.ts`.

## Global Constraints

- Runtime dependencies: only `"@bufbuild/protobuf": "^2.17.0"` and `"@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.2.0"`.
- `src` compiles with `lib: ["ES2024"]`, `types: []`: no DOM, no `node:*`, no `structuredClone`, no ES2025 `Set` methods. Use protobuf `clone`.
- Relative imports use `.ts`. Schema imports: `@goodmustache/sf2e-schema/ts/sf2e/v1/<file>_pb.js`.
- Test data is invented ORIGINAL content. No Paizo text or names.
- Compare strings with `<`/`>`, never `localeCompare`.
- Tests cite `[RULESET-NNN]`.

## Review Focus

1. **A release that supersedes a later-dated release** still applies after it, and completion adds it. *(Tasks 2, 6)*
2. **An entity removed, then redefined, then patched:** one history, not in `removed`. *(Task 5)*
3. **An override in the bundle that defines its target:** applies, and needs nothing added. *(Task 5)*
4. **An empty pin list or a catalog of no bundles** resolves to an empty ruleset; an empty `sourceIds` gives an empty selection. *(Task 6)*
5. **A reference or override cycle across two sources** (each needs the other) terminates with both selected. *(Task 6)*

---

### Task 1: Dependencies, ARCH-001, types and test builders

**Files:** Modify `packages/ruleset/package.json`, `pnpm-lock.yaml`, `tests/architecture.test.ts`. Create `packages/ruleset/src/{types,testing}.ts`, `packages/ruleset/src/testing.test.ts`.

**Interfaces (produces):**

```ts
// types.ts: ReleasePin, AddedRelease, AddReason, Selection, Contribution, ResolvedEntity,
// RemovedEntity, Gap, Ruleset exactly as in the design's API block, with readonly fields and arrays, plus:
interface CatalogRelease { readonly pin: ReleasePin; readonly key: string; readonly index: number; // catalog order
                           readonly bundle: ReleaseBundle }
interface Catalog { readonly releases: readonly CatalogRelease[];              // catalog order
                    readonly byKey: ReadonlyMap<string, CatalogRelease>;
                    readonly definers: ReadonlyMap<string, readonly CatalogRelease[]> } // entity id -> catalog order
function pinKey(pin: ReleasePin): string                                        // `${sourceId}@${releaseDate}`
class CatalogError extends Error { readonly problems: readonly string[] }
class SelectionError extends Error { readonly problems: readonly string[] }
// testing.ts (test support; not exported from index.ts)
function entity(id: string, extra?: JsonObject): JsonObject   // whole, body from the id prefix, provenance filled by bundle()
function bundle(opts: { source: string; date: string; kind?: string; supersedes?: string[]; // "src@date"
                        entities?: JsonObject[]; overrides?: JsonObject[] }): JsonObject
function replace(id: string, extra?: JsonObject): JsonObject
function patch(id: string, fieldMask: string, partial: JsonObject): JsonObject
function remove(id: string): JsonObject
```

- [ ] Write failing `[ARCH-001]` tests: each engine's `dependencies` keys are within the two allowed names and the schema spec is an exact `#vX.Y.Z` tag; a helper check rejects a manifest with another dependency (`left-pad`) and one with a branch ref (`#main`).
- [ ] Add the dependencies, run `pnpm install`, and implement the types. Test that `bundle()` output passes `fromJson(ReleaseBundleSchema, …)` for every body kind.
- [ ] Run `pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm guard`: all pass.
- [ ] Commit: `feat(ruleset): depend on sf2e-schema and define the resolution types (ARCH-001)`.

### Task 2: Order and catalog

**Files:** Create `packages/ruleset/src/{order,catalog}.ts` and their `.test.ts`.

**Interfaces:** Consumes Task 1. Produces `orderReleases(bundles: readonly ReleaseBundle[]): { order: ReleaseBundle[]; problems: string[] }` (cycles; assumes unique keys) and `createCatalog(bundles: Iterable<JsonValue>): Catalog`.

- [ ] `[RULESET-002]` tests: date order; same-date order of all six kinds; same date and kind by source id (`"a-b"` before `"aa"`); a 2026-01-01 release superseding a 2026-06-01 release applies after it; a transitive chain; a same-date rulebook superseding a FAQ; shuffled input gives the same order.
- [ ] `[RULESET-001]` tests: one failing case per rejection in the requirement, each asserting the problem names the bundle; several bad bundles are all reported; masks `feat,,traits`, `Feat`, `id`, `nope`, `feat.nope`, `feat.level.x`, `item.level` on a feat target, and `constructor` are rejected; `feat.level,traits` and `classFeature.level` on a `class-feature.` target are accepted.
- [ ] Implement and run `pnpm --filter @telescope/ruleset test` and `pnpm typecheck`. Map proto field names with descriptors; derive the body member from the id prefix with `-` as `_`.
- [ ] Commit: `feat(ruleset): parse, check and order release bundles (RULESET-001, RULESET-002)`.

### Task 3: Patch

**Files:** Create `packages/ruleset/src/{patch,patch.test}.ts`.

**Interfaces:** Produces `applyPatch(target: Entity, partial: Entity, paths: readonly string[]): Entity` (snake_case paths, already checked), `toJsonPath(path: string): string` (descriptor-based), and `pathsOverlap(a: string, b: string): boolean` (equal, ancestor or descendant by segment, or different members of one oneof at the point they diverge; lowerCamelCase paths; `feat.level` and `feat.levels` do not overlap).

- [ ] `[RULESET-008]` tests: scalar, list and message paths; nested `feat.action_cost.actions` with and without an existing parent; clear; clear under an absent parent creates nothing; `class_feature.level`; oneof sibling replacement; mask `all` then `term` of `feat.prerequisites` with only `term` set. Compare each result with sf2e-data's `applyPatch` semantics written as expected JSON.
- [ ] `[RULESET-011]` tests: target and partial unchanged (`toJson` before and after); mutating a list or nested message of the result changes neither.
- [ ] `[RULESET-010]` tests for `toJsonPath` and `pathsOverlap`.
- [ ] Implement with `reflect`, cloning the partial first and writing detached parents back. Run tests and typecheck.
- [ ] Commit: `feat(ruleset): apply PATCH overrides by reflection (RULESET-008)`.

### Task 4: References

**Files:** Create `packages/ruleset/src/{refs,refs.test}.ts`.

**Interfaces:** Produces `entityRefs(entity: Entity): ReadonlySet<string>` and `referenceFields(): readonly string[]` (`Message.jsonName` of every pattern-derived field reachable from `Entity`, sorted).

- [ ] `[RULESET-009]` tests: `referenceFields()` equals a literal list that maps to `model.md`'s closure keys minus `targetId`; a case per `Entity.body` kind with a reference field, per `Effect` kind and per convention; non-reference selectors, terms, `choiceId`, `toggleId`, `sourceId` and empty strings yield nothing; nested predicates and exprs are walked.
- [ ] Implement with `getOption(field, validate_pb.field)`, reading both `string.pattern` and `repeated.items.string.pattern`; cache per message descriptor. Run tests and typecheck.
- [ ] Commit: `feat(ruleset): derive entity references from the schema (RULESET-009)`.

### Task 5: Fold and value origin

**Files:** Create `packages/ruleset/src/{fold,origin}.ts` and their `.test.ts`.

**Interfaces:** Consumes Tasks 1–3. Produces:

```ts
interface PatchRecord { release: CatalogRelease; targetId: string; paths: readonly string[]; base: readonly Contribution[] }
interface FoldResult { entities: Map<string, ResolvedEntity>; removed: Map<string, RemovedEntity>;
                       missingTargets: { release: CatalogRelease; targetId: string }[];  // REPLACE and PATCH only
                       patches: PatchRecord[] }                                         // base: history before the patch
function foldReleases(releases: readonly CatalogRelease[]): FoldResult                  // in catalog order
function valueOrigin(entry: ResolvedEntity, path: string): Contribution
```

- [ ] `[RULESET-007]` tests: redefinition, REPLACE, REMOVE, PATCH then redefinition, entity and override in one bundle, override order by target id, missing targets recorded and not applied, REMOVE of an absent target records nothing.
- [ ] `[RULESET-010]` tests: history contents for each op; removed, then redefined, then patched; `valueOrigin` for define, replace, equal, ancestor, descendant and sibling oneof paths, an unpatched path, and each `RangeError`.
- [ ] `[RULESET-011]` test: catalog messages unchanged after a fold (`toJson` before and after).
- [ ] Implement, run tests and typecheck. Commit: `feat(ruleset): fold releases with provenance (RULESET-007, RULESET-010)`.

### Task 6: Selection, resolution and public API

**Files:** Create `packages/ruleset/src/{select,resolve}.ts` and their `.test.ts`. Modify `packages/ruleset/src/index.ts`; `index.test.ts` tests the exported names.

**Interfaces:** Consumes all earlier tasks. Produces the design's `chooseReleases`, `completeSelection`, `resolveRuleset`; `index.ts` exports those, `createCatalog`, `valueOrigin`, the errors, `pinKey` and the public types.

- [ ] `[RULESET-003]`–`[RULESET-006]` and `[RULESET-011]` tests: the Completion cases in the design's scope (transitive chain; latest definer before the override when a reprint exists; dependency after `asOf`; supersedes chain across sources; `as-of`; `earlier-release` only for added releases; each tie-break; a referrer replaced so its reference is gone adds no book; a removed definer gives a gap; `patch-base` for an unselected reprint, for an unselected overlapping patch, and none for a non-overlapping patch; REMOVE of an absent target), every `SelectionError`, the five Review Focus cases, shuffled bundles and pins, and `resolveRuleset(choose(...).pins).selection.added` being `[]`.
- [ ] A seeded property test over generated multi-source catalogs: completion is idempotent, its result is closed under `supersedes`, order is independent of input order, and selecting every release gives no additions.
- [ ] Implement. `patch-base` compares each `PatchRecord.base` with the same patch's base in a fold of the whole catalog. Run `pnpm lint && pnpm typecheck && pnpm test`.
- [ ] Commit: `feat(ruleset): choose, complete and resolve releases (RULESET-003 to RULESET-006, RULESET-011)`.

### Task 7: Cross-check, living specs and spec-gap-audit

- [ ] Cross-check (not committed): resolve sf2e-data's bundled fixtures, sf2e-schema's `l1-caster` bundle (copy with `schemaVersion: 0.2.0`) and generated multi-source catalogs; final entities equal sf2e-data's `foldReleases`.
- [ ] Run `pnpm guard && pnpm spec:check && pnpm lint && pnpm typecheck && pnpm test && BASE_PATH=/telescope pnpm build && pnpm test:e2e` and the `legal-check` skill.
- [ ] Set `docs/specs/ruleset.md` to `status: implemented`, rerun `pnpm spec:check`, run `spec-gap-audit`, and fix gaps. Commit: `docs(spec): mark ruleset resolution implemented`.
