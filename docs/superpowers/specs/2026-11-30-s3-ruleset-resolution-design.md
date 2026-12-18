# S3: Ruleset resolution (`packages/ruleset`)

## Context

`packages/ruleset` turns published `ReleaseBundle`s plus a selection of releases into one resolved ruleset with provenance. S4 saves the selection, S5 reads the entities, S6 drives the source picker, and S12 diffs two rulesets.

sf2e-data already orders and folds (`tools/order.ts`, `tools/state.ts`), but only over the complete, validated data set. This package also handles a subset of sources.

## Approaches

| Decision     | Chosen                                                                                | Rejected                                                                                             |
| ------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Selection    | Explicit `sourceId@releaseDate` pins; a helper expands sources + as-of date into pins | Saving sources + date, or one release per source: back-filled releases would change saved characters |
| Gaps         | Auto-include the releases a selection depends on                                      | Skip and report; fail                                                                                |
| Entity types | protobuf-es messages from sf2e-schema v0.2.0                                          | Hand-written JSON types (drift); a schema release for JSON types (extra step, no discriminated body) |

## Goals, non-goals, anti-goals

- **Goals:** choose, order, fold and track provenance; deterministic; pure (no I/O).
- **Non-goals:** fetching, sha256 checks and UI (S6); saving pins (S4); evaluating effects (S5); diffing (S12); changes to sf2e-schema or sf2e-data.
- **Anti-goals:** repeating sf2e-data's validation; a second hand-kept list of reference fields.

## Design

Public API of `@telescope/ruleset`:

```ts
interface ReleasePin { sourceId: string; releaseDate: string }
createCatalog(bundles: Iterable<JsonValue>): Catalog            // parse, check, index, order; throws CatalogError
chooseReleases(catalog, { sourceIds, asOf? }): Selection        // expand, then complete
completeSelection(catalog, pins): Selection                     // add dependencies
resolveRuleset(catalog, pins): Ruleset                          // complete, then fold
valueOrigin(entry: ResolvedEntity, path: string): Contribution  // which contribution last set a field

interface Selection { pins: ReleasePin[]; added: AddedRelease[] }  // pins in release order
interface AddedRelease { pin: ReleasePin; from: ReleasePin;        // the release that needed it
                         reason: "supersedes" | "override-target" | "reference" | "earlier-release" | "as-of";
                         entityId?: string; referrerId?: string }  // entityId: the required entity
interface Ruleset { selection: Selection; releases: ReleaseBundle[];
                    entities: ReadonlyMap<string, ResolvedEntity>;
                    removed: ReadonlyMap<string, RemovedEntity>; gaps: Gap[] }
interface ResolvedEntity { entity: Entity; history: Contribution[] }   // history oldest first
interface RemovedEntity { last: Entity; history: Contribution[] }      // history ends with the "remove"
interface Contribution { pin: ReleasePin; op: "define" | "replace" | "patch" | "remove";
                         paths?: string[]; reason?: string; errataRef?: string; provenance?: Provenance }
type Gap = { kind: "override-target" | "patch-base" | "reference"; pin: ReleasePin;
             entityId: string; referrerId?: string }               // entityId: the missing or patched entity
```

**Catalog.**

- Each bundle goes through strict `fromJson(ReleaseBundleSchema)`. It accepts missing required fields, so the catalog checks every value it relies on.
- `CatalogError` (a list of problems) covers: a parse failure, a schema version outside `0.2.x`, a missing source, release or entity id, a source kind that is not a defined, specified value, a malformed `releaseDate`, an entity without a body, an id prefix that differs from the entity's body member, two overrides of one target in a release, `release.sourceId` differing from `source.id`, a duplicate `sourceId@releaseDate`, a `supersedes` reference that is malformed or that no bundle names, a `supersedes` cycle, duplicate entity ids within a release, and an invalid override.
- The override checks cover shape per op, `entity.id == targetId`, and a non-empty mask whose paths exist on `Entity`, never name `id`, and name only the target's body member (known from its id prefix).
- The catalog must hold **every** published bundle: the manifest has no dependency index, so auto-include can't find a definer it hasn't loaded.

**Order** (schema `docs/model.md` "Release order"): topological by `supersedes`, then `releaseDate`, kind rank (rulebook, adventure, scenario, guide, errata, FAQ), then `source.id`, by plain string comparison. A selection closed under `supersedes` keeps the catalog order.

**Completion** runs to a fixpoint in three stages. Each stage runs only when the earlier ones add nothing, and any addition restarts from stage 1, so references are read from a settled fold.

1. Add every release that a selected release supersedes (`supersedes`). For each added release, `as-of` ones included (not the caller's pins, nor the first pins `chooseReleases` makes), add the same source's releases that come earlier in catalog order (`earlier-release`), because releases are deltas.
2. For a REPLACE or PATCH whose target is not in the state, add the latest release ordered before it that defines that id as an entity (`override-target`). A REMOVE of an absent target is a no-op with no dependency and no gap.
3. For a reference with no entity in the final state, add the latest release that defines it, ordered at or before the last release that contributed to the referring entity (`reference`, needed by that last release).

Additions are never withdrawn, so completion terminates, and completing a completed selection changes nothing. A run of a stage finds every addition that the selection at its start calls for, and then adds them together. A release that qualifies several ways in one run is recorded once: by reason in the order above, then by `from` in catalog order, then by `entityId` and `referrerId`. Duplicate input pins collapse. Caller pins are exempt from `earlier-release`: leaving out an earlier release is allowed.

Gaps are reported, never thrown:

- `override-target` and `reference`: no release qualifies, or the one that does is already selected (its entity was removed later). A gapped override isn't applied.
- `patch-base`: the PATCH applies, but to a different base than in the whole catalog. The target's latest define or replace is a different contribution, the PATCH does not apply there because the target is absent, or the catalog has a patch of the target, between that contribution and this PATCH, that overlaps the mask and is not selected. The result may be incomplete, because S2 validated the patch against the full order. Adding the other base automatically would let a back-filled release change saved pins.

Gaps are listed by release in catalog order, then kind, entity id and referring entity id.

An unknown pin or source id, or a malformed `asOf`, throws `SelectionError`.

**`chooseReleases`** pins every release of the named sources dated on or before `asOf` (default: all). It then repeats two steps until nothing changes: complete, and add every release on or before `asOf` of each source completion added (`as-of`, needed by the earliest release already added from that source), so the user doesn't get an outdated book. A dependency dated after `asOf` is still added. `resolveRuleset` completes its pins too and lists what it added; `resolveRuleset(chooseReleases(…).pins).selection.added` is always empty. S4 must save `added` with the pins if S6 should still explain them after a reload.

**Fold.** Within a release, entities apply in id order, then overrides in `targetId` order.

- A later entity with the same id replaces the earlier one. Its history keeps the earlier contributions, and removal then redefinition keeps one continuous history; redefinition takes the id out of `removed`.
- REPLACE swaps the entity. REMOVE moves it to `removed`.
- PATCH clones the target and copies each masked path wholesale, lists included. A masked path that is unset in the partial (an empty list is unset) is cleared, without creating empty parents. It walks `reflect(EntitySchema, …)` by proto field name, because `FieldMask.paths` holds snake_case after `fromJson`.
- `reflect.get` on an unset message returns a detached one and `reflect.set` aliases lists and messages. So clone the partial first, and write each parent back.
- Catalog bundles are never mutated or aliased by a patched entity.

**References** are derived, not listed. Walk each entity by reflection and take every string field (or list item) whose `buf.validate` pattern is the entity-id pattern, except `Entity.id`; `Override.targetId` is not reachable from an entity. Add the three conventions the schema can't express (`model.md` "Reference closure"): `Selector.key` for SKILL, SPEED, STRIKE_ATTACK and STRIKE_DAMAGE; `Term.value` for SELF_CONDITION, HAS_ENTITY, WEAPON_GROUP and CHOICE_EQUALS; and trait names as `trait.<name>` (`Entity.traits[].name`, `ChoiceFilter.traits`, `Immunity.trait`, `*_TRAIT` terms).

**`valueOrigin`** walks history from newest to oldest. It returns the first contribution that is whole (define or replace) or whose patch path, compared by segment, equals the requested path, is its ancestor or descendant, or names, or passes through, a sibling member of a oneof anywhere along it (a patch on `feat.prerequisites.term` clears `.all`). Paths are lowerCamelCase `jsonName` paths, in `Contribution.paths` too. A path that doesn't exist on `Entity`, names another body member, or goes below a list throws `RangeError`. `Entity.provenance` stays the book citation; history says which errata changed what.

## Consequences

- References, including `HAS_ENTITY` predicates, count as dependencies. **Consequence:** choosing one book can pull in another because a single feat names an entity there. `added` shows why, so S6 can display it.
- While the schema is `0.x`, a different minor version is rejected. **Consequence:** when sf2e-data moves to v0.3, Telescope can't load data until its own pin is bumped. Accepting it could silently misread characters.
- All catalog overrides are checked up front, so one malformed published bundle fails the whole catalog. S2 already blocks publishing these.
- Auto-include has no size limit. **Consequence:** choosing one errata document that covers several books pulls in every book whose entities it replaces or patches, with all their releases up to `asOf`. A REMOVE alone pulls in nothing.
- A patch on a different base is applied and reported, not dropped.

## Requirement changes

- New `docs/specs/ruleset.md`:
  - **RULESET-001** catalog parsing and errors
  - **RULESET-002** release order
  - **RULESET-003** pins and `chooseReleases`
  - **RULESET-004** completion by `supersedes`, override target and reference, with earlier releases
  - **RULESET-005** completion is deterministic and idempotent, and `added` reasons
  - **RULESET-006** gaps and `SelectionError`
  - **RULESET-007** fold order, redefinition, REPLACE, REMOVE
  - **RULESET-008** PATCH
  - **RULESET-009** reference derivation
  - **RULESET-010** history, removed entities, `valueOrigin`
  - **RULESET-011** purity: inputs not mutated; bundle input order doesn't matter
- **ARCH-001** (changed): engine runtime dependencies may only be `@bufbuild/protobuf` (a version from the registry) and `@goodmustache/sf2e-schema` (pinned to an exact tag).
- The example in `docs/specs/README.md` uses `EXAMPLE-00N` ids, which no spec uses (`spec-check` skips the README).
