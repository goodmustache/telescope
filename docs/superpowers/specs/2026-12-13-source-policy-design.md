# Source policy design

Card: [telescope#107](https://github.com/goodmustache/telescope/issues/107). Repos: telescope (T), sf2e-schema (S), sf2e-data (D).

## Intent

Players pick the books their character uses. How the books combine must match how Starfinder is played: newer books add options and don't rewrite what came before. Errata correct the text, remasters replace what they revise, and variants sit beside the original. Player Core is always in play. Today the engine uses "the later release wins, per entity id". It pulls in any book that defines something referenced, and it lets a player drop Player Core. This design replaces that rule with a declared source policy, recorded as RULING-026.

## Goals

- Sources are additive. A same-id clash that no relation explains is a data error, never resolved silently.
- An errata or FAQ names the one source it amends. Picking a source brings in its errata and FAQ, and the player may opt out of them. Picking an errata brings in the source it amends.
- A remaster wins over the source it revises, entity by entity. The original's other content stays when both are selected.
- The core source (Player Core) is always resolved. A source depends only on the core source and the sources it declares.
- A new character starts with every available source selected. The player deselects what they don't want, and can't deselect a source that a selected source depends on.
- Every add reason and gap is recorded, so the UI can explain the selection.

## Non-goals

- Modelling "the more specific rule wins" in data. The rule is Player Core p. 391, "Specific Overrides General". Telescope is a companion, not a game engine: specific-vs-general conflicts are settled in data by rulings and errata, recorded in `docs/rulings.md`.
- Choosing between an option and an alternative to it: Galactic Ancestries' standardized ancestry feats (p. 6), Tech Core's variant weapons (p. 94), or a versatile heritage's conflicting ability (Player Core p. 83). Each carries its own id and is additive. Offering it as an alternative is builder work.
- Rarity and access (Player Core p. 11, GM Core pp. 22–23). Selecting a book doesn't grant its uncommon or rare options. That gating is builder work, not source policy.
- Pathfinder Second Edition sources. The books declare them compatible (GM Core p. 5, pp. 243–245), and the engine stays source-agnostic, so a Pathfinder source could later join the catalog with `requires`. This card adds no Pathfinder data or rules. Player Core Errata item 2 points the void domain at the nothingness domain of Pathfinder Lost Omens: Divine Mysteries; the data records that as text, not as an entity reference, so nothing dangles.
- The web source picker. This design gives it the request shape, the deselect rule and the add reasons. The UI is a later card.
- Real Player Core data. It lands in S7a, and fixtures stand in for it until then.

## Anti-goals

- A later book silently replacing an earlier book's entity. This is the failure the policy exists to prevent.
- A character resolving without the core source.
- The app refusing a whole published catalog over one data mistake. Relation mistakes are gaps at runtime and failures in sf2e-data's publish checks, not catalog errors.

## Approaches

1. **Relation fields on `Source`** (chosen). `core`, `requires`, `amends` and `revises` sit in sf2e-schema's `Source`, so every bundle carries its own facts. The engine and sf2e-data's checks read them from the data they already parse. The cost is a schema minor release that tightens validation.
2. **A policy manifest in sf2e-data.** One YAML file lists the core source, dependencies, errata targets and revisions. The schema stays as it is, but each source's facts live in two places, and the engine needs a second input beside `ReleaseBundle`.
3. **Infer from overrides**, as today, with a well-known `player-core` id. This can't express declared dependencies, revising, or a core source in fixtures.

The user chose 1.

## Decisions

### Schema (S)

`Source` gains:

| Field                      | Meaning                                                    | S validation (protovalidate, per message)                                       |
| -------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `bool core`                | The source every selection includes.                       | —                                                                               |
| `repeated string requires` | Source ids this source depends on, beyond the core source. | Ids follow the source-id pattern, unique.                                       |
| `string amends`            | The one source this errata or FAQ corrects.                | Set for `SOURCE_KIND_ERRATA` and `SOURCE_KIND_FAQ`, empty for every other kind. |
| `repeated string revises`  | Source ids this remaster replaces, entity by entity.       | Ids follow the source-id pattern, unique.                                       |

`amends` is a single id because each Paizo errata and FAQ document corrects exactly one book: the Player Core Errata, the Player Core FAQ and the Galaxy Guide Errata. The Winter 2025 Errata blog post (2026-01-05) summarises the errata and points readers to the FAQ, and is not a source. An errata that assumes another book's errata, lists that errata in `requires`. Reading Galaxy Guide Errata items 7 and 17 as assuming the corrected Player Core is a project choice; the document doesn't say so.

`SourceRelease.supersedes` may name releases of the same source, or of the errata and FAQs that amend it. This is a Telescope mechanism, not a Paizo one: no errata or FAQ mentions printings. A later printing that incorporates errata names those errata releases, so it applies after them.

The cross-catalog checks are below (sf2e-data's publish checks and the engine's catalog). They cover: at most one core source; `requires`, `amends` and `revises` naming catalog sources other than the source itself; the core source declaring no `requires`, `amends` or `revises`; no cycle across those relations; every release of a source carrying the same relation fields; an errata or FAQ source naming the source it amends; and `supersedes` naming only the allowed releases.

Wire compatibility: every new field is additive. The kind/`amends` rule and the narrower `supersedes` rule tighten validation, which is a 0.x MINOR release under sf2e-schema `docs/versioning.md` ("Tightening validation"). The release notes name each tightened rule. Ship as v0.8.0. `docs/model.md` "Release order" drops "A later entity with the same id replaces the earlier one" and its cross-source reprint example, and states the composition rules below. MODEL-024 changes with it, and a new MODEL requirement covers the four fields.

### Release facts and catalog (T RULESET-001)

- A source's relation fields are those of its latest release in the catalog. They describe the source, not a printing, so the check above requires every release to carry the same values. A bundle under schema 0.2–0.7 has none, so an old errata bundle has no `amends`.
- `createCatalog` throws only for what it throws today. Every relation problem in the list above becomes a catalog `problem` that resolution reports as a `relation` gap. A `relation` gap carries the source id and the relation instead of an entity id (`Gap` becomes a union), and the builder dedupes it by source and relation. Resolution reports relation gaps only for selected sources, after the release gaps, ordered by source id. The fixed point never fails: an edge outside the allowed set or closing a cycle is ignored for ordering, a dangling id adds nothing, and an errata without `amends` attaches to nothing.
- sf2e-data's publish checks reject every relation problem (D wave).

### Release order (T RULESET-002, S MODEL-024, D DATA-010)

A release applies after every release it supersedes. It also applies after the releases dated on or before it of each source it requires, amends or revises, directly or transitively. The implied requirement on the core source counts the same way. So an errata dated 2025 applies after its book's 2024 printing, and a 2027 printing that supersedes the errata applies after it, with no cycle. Ties break as today: date, then kind rank (KIND_ORDER), then source id. When a same-date relation edge and a `supersedes` path disagree, `supersedes` wins and the relation edge is dropped. A cycle within the relation edges alone drops those edges from ordering and is a `relation` gap.

### Selection and completion (T RULESET-003, -004, -005)

`chooseReleases(catalog, { sourceIds, asOf?, excludeSources? })` pins every release of the named sources up to `asOf`, then repeats until nothing changes:

1. **Core** (reason `core`). It adds the core source's releases up to `asOf`, or its earliest release when it has none up to `asOf`.
2. **Requires** (reason `requires`). For each selected source, it adds every source it requires, transitively, with the same date rule.
3. **Amend target** (reason `amend-target`). For each selected errata or FAQ, it adds the source it amends, with the same date rule.
4. **Errata** (reason `errata`). For each selected source, it adds the releases up to `asOf` of every errata and FAQ that amends it, unless the errata or FAQ is in `excludeSources`.
5. **Earlier release** and **as-of**, as today.

`completePins(catalog, pins)` handles an explicit-pins request and resolving a saved file. It applies 1–3 and `earlier-release`. Rules 1–3 add only sources that have no pin: a pinned source keeps exactly its pins, apart from `earlier-release`. A source added for a pin P gets its releases dated on or before P's date, or its earliest release when none is. When several pins need the same source, the latest of their dates counts. Rule 4 doesn't apply: explicit pins are exact. These rules give the same releases as `chooseReleases` for its own output, so RULESET-005's "resolving the pins `chooseReleases` returned adds nothing" holds.

- **Recorded `from`:** each added release records the release that needed it. RULESET-005's tie-break picks among several: first by reason in the order `core`, `requires`, `amend-target`, `errata`, `earlier-release`, `as-of`, then by needing release in catalog order.
- **`excludeSources`:** it may name only errata and FAQ sources. `SelectionError` is thrown for any other kind, for a source that `sourceIds` also names, and for a source that a selected source requires, directly or transitively (an errata may require another errata), so a request never contradicts itself.
- `supersedes` no longer adds releases. Same-source earlier releases come from `earlier-release`.
- Stage 2 (`override-target`) and stage 3 (`reference`) are removed. A missing override target or reference is still an `override-target` or `reference` gap, as today. sf2e-data's closure check (DATA-011) is rewritten so each release's references resolve within the selection that its own source's relations imply. That way a published reference never depends on an undeclared book.

### Deselecting (T, new RULESET requirement)

`dependents(catalog, sourceIds)` returns, for each selected source, the selected sources that need it: they require it (transitively, including an errata requiring another errata), amend it, or it is the core source. The picker starts a new character with every source in the catalog, and refuses to deselect a source while `dependents` lists any selected source for it. Completion adds such a dependency back regardless (rules 1–3), so the engine is the backstop. Errata stay deselectable unless something requires them, and deselecting one adds it to `excludeSources`.

### Fold (T RULESET-006, -007, -010)

- **Owner:** an entity's owner is the source of its latest define. A removed entity keeps its owner, so a later define of that id follows the same rules.
- **Same source:** a define by the owner's later release replaces the entity.
- **Revising source:** a define replaces the entity when its source revises the owner's source, directly or transitively.
- **Collision:** any other same-id define is a `collision` gap (`kind: "collision"`, the pin, the entity id, and the owner's latest defining pin as `otherPin`). The entity stays as it was. So a 2031 printing of a book that a 2030 remaster revised can't overwrite the remaster.
- **Override scope:** overrides don't change the owner. A REPLACE, PATCH or REMOVE may target an entity owned by:
  - its own source;
  - the source it amends;
  - a source it revises, directly or transitively.

  So a FAQ's and an errata's overrides of the same Player Core entity both apply. An override outside this scope doesn't apply and is reported as a `scope` gap. In particular, an errata of a revised source doesn't overwrite the remaster's entity. sf2e-data rejects an out-of-scope override before publishing.

- **History:** a revising define continues the entity's history, so it shows both the original and the remaster.

### Character file (T CHAR-001, -002, -009, -010, -011)

- `format` 2. The sources form of `RulesetRequest` gains optional `excludeSources`: unique non-empty strings, disjoint from `sources` and from `pins`' source ids. `AddReason` becomes `core`, `requires`, `amend-target`, `errata`, `earlier-release` and `as-of`.
- **Migration from format 1 to 2:** it keeps `request` and `pins`, and drops the `added` entries whose reason is retired (`supersedes`, `override-target`, `reference`). Their pins stay pinned but unexplained. A migrated file whose pins now raise `collision` gaps shows them as builder problems, and the player re-picks sources.
- **Core source:** the character package has no catalog, so it can't know the core source. The guarantee comes from resolution: `completePins` always adds the core source, so a file whose pins lack it still resolves with it.

### Builder (T BUILD-030 and the problem list)

- `ProblemKind` gains `ruleset`.
- **Gap messages (`gapProblems`):** a `collision` gap says "`X` is defined by both `A` and `B`; `B`'s definition is ignored". A `scope` gap says "`A`'s override of `X` is outside its sources and was not applied". A `relation` gap names the source and the relation.
- **Problem suppression:** only `override-target`, `patch-base` and `reference` gaps put ids in the set that `graph.ts` uses to suppress follow-on problems. A collided entity is present and stays checked.
- **Missing core source:** when `ruleset.selection.added` has a `core` entry, the builder reports a `ruleset` warning asking the player to update the selection.

### RULING-026 (draft)

> ### RULING-026
>
> Sources compose additively; errata, remasters and declared dependencies are the only ways one source changes or needs another.
>
> - **Question:** When several books are selected, how do they combine, and which source's text applies when they overlap?
> - **Official text:** "A core principle of Starfinder is that specific rules override general ones. If two rules conflict, the more specific one takes precedence. If there's still ambiguity, the GM determines which rule to use." (Starfinder Player Core p. 391). "Work with the players to determine which rule options are available. The safest options are the common choices from Galaxy Guide and Player Core." (Starfinder GM Core p. 9). Alien Core p. 5 says it needs Player Core and GM Core. No book or errata says how sources combine or whether newer books replace older ones.
> - **Status:** deviation
> - **Ruling:** Sources are additive. An errata corrects, and a FAQ rules on, the one source it amends; either is added with that source unless the player opts out. A remaster replaces the entities of the source it revises, entity by entity; the original's other content stays. An alternative option sits beside the original. Player Core is always selected. A book's only prerequisite is Player Core unless it declares others, as Alien Core does. Errata require the source they amend. A new character starts with every available source, and the player deselects what the table doesn't use; GM approval (GM Core p. 9) stays at the table. A conflict between unrelated sources is settled by official errata or rulings, applying "Specific Overrides General" by analogy, and is never inferred from release order.
> - **Decided by:** user (2026-12-13)
> - **Evidence searched:** standard sources (searched 2026-12-13): the Player Core Errata and FAQ, the Galaxy Guide Errata and the Winter 2025 Errata post say nothing on how sources combine, on printings, or on precedence; nor do the introductions of Player Core, GM Core, Galaxy Guide, Alien Core, Tech Core and Galactic Ancestries.
> - **Implemented in:** RULESET-001 to RULESET-007, RULESET-012, CHAR-002; sf2e-schema MODEL-024 and MODEL-049; sf2e-data DATA-010, DATA-011, DATA-025, DATA-026 and DATA-027.
> - **Revisit when:** Paizo publishes a Starfinder remaster, or an errata or FAQ says how sources combine.

### RULING-027 (draft)

> ### RULING-027
>
> Galactic Ancestries' versions of six Player Core feats are separate feats.
>
> - **Question:** Galactic Ancestries reprints six Player Core feats as standardized ancestry feats. Which text applies when both books are selected?
> - **Official text:** "The following feats share names with feats from Starfinder Player Core. They have been directly incorporated into this book as standardized ancestry feats: All Hands on Deck, Distant Telepath, Double Draw, Internal Compartment, Linguistic Prodigy, Unconventional Weaponry." (Starfinder Galactic Ancestries p. 9). The texts differ: Double Draw is a kasatha feat with no prerequisite in Player Core, and needs three or more hands in Galactic Ancestries; Galactic Ancestries' Unconventional Weaponry adds a deity's favored weapon and gun training.
> - **Status:** rules-silent
> - **Ruling:** Each book's version is its own entity with its own id and text. A character can take whichever version their ancestry qualifies for, and both appear when both books are selected. Neither replaces the other, so there is no collision.
> - **Decided by:** user (2026-12-13)
> - **Evidence searched:** standard sources (searched 2026-12-13).
> - **Implemented in:** sf2e-data (ids of the Galactic Ancestries feats); the collision check (DATA) confirms no shared id.
> - **Revisit when:** errata to either book changes one of the six feats.

## Requirement changes

| Repo                 | Changed                                                                                                                                                                                 | New                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| T `ruleset.md`       | RULESET-001 (relation problems, latest-release facts, `supersedes` scope), -002, -003, -004, -005, -006 (`collision`, `scope` and `relation` gaps, `excludeSources` errors), -007, -010 | RULESET-012 `dependents`                                                    |
| T `character.md`     | CHAR-001 (`CURRENT_FORMAT` 2), -002, -009 (format 1→2 step), -010 (`excludeSources` key order), -011                                                                                    | —                                                                           |
| T `builder.md`       | BUILD-030 (`ruleset` kind, gap messages, suppression set)                                                                                                                               | —                                                                           |
| T `rulings.md`       | —                                                                                                                                                                                       | RULING-026, RULING-027                                                      |
| S `data-model.md`    | MODEL-024, MODEL-009 (override scope as convention)                                                                                                                                     | MODEL-0NN `Source` relations                                                |
| D `data-pipeline.md` | DATA-010 (order, cycles), DATA-011 (closure per implied selection; a rewrite)                                                                                                           | DATA-0NN relation checks, DATA-0NN collision check, DATA-0NN override scope |

No spec, doc or code may keep "A later entity with the same id replaces the earlier one" as the general rule. The check is `rg -i "same id replaces"` across the three repos.

## Rules claims (for Rules review)

1. "Specific Overrides General": Player Core p. 391 (confirmed). It governs rule conflicts. RULING-026 applies it to sources by analogy.
2. No book says how sources compose or whether newer books replace older ones. Alien Core p. 5 names Player Core and GM Core as its prerequisites. Tech Core p. 4 expands Player Core. GM Core p. 9 makes GM approval the gate, with Galaxy Guide and Player Core as the safest options.
3. Each errata and FAQ document corrects one book. The Winter 2025 post (2026-01-05) is a digest, not a separate errata.
4. The FAQ (2026-01-14) gives rulings rather than replacement text. Modelling it like errata is a project choice (RULING-026).
5. GM Core's Variant Rules (pp. 82–87) are table-wide toggles, as is the "Variant Rule: Concierge Upgrade" sidebar in Tech Core (p. 209). Option alternatives (Galactic Ancestries p. 6, Tech Core p. 94, Player Core p. 83) sit beside the original.
6. Galactic Ancestries p. 9 incorporates six Player Core feats by name; at least Double Draw and Unconventional Weaponry differ in text and prerequisites (RULING-027).
7. Starfinder has no remaster today, so `revises` has no real data yet.

## Waivers

- **Errata pages are living documents** (one date doesn't fix their text). Each `SourceRelease` already carries `releaseDate` and `retrievedOn`, so an updated errata page is a new release of the same errata source. No change.
- **Errata quoting pre-fix text against an already-corrected printing.** Handled by the printing's `supersedes` naming the errata release it incorporates. No other rule.

## Waves (filed as sub-issues after approval)

| Wave | Sub-issue                                                                                                                                                                                                                                                                    | Repo    | Blocked by |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------- |
| 1    | RULING-026, RULING-027 and the living specs (ruleset, character, builder)                                                                                                                                                                                                    | T       | —          |
| 1    | Schema: `Source` relations, tightened checks, `docs/model.md`; v0.8.0                                                                                                                                                                                                        | S       | —          |
| 2    | Data: pin v0.8.0; republish every release of each source with its relation fields, so releases never disagree; DATA-010 order; DATA-011 rewrite; relation, collision and scope checks; fixtures (errata, FAQ, remaster, dependency, collision, scope, printing after errata) | D       | S          |
| 2    | Ruleset: catalog relation problems, order, completion, `dependents`, fold, new gaps. The schema pin moves to v0.8.0 in `packages/ruleset`, `packages/character` and `packages/builder` together (RELEASE-014).                                                               | T       | S, T specs |
| 3    | Character and builder: format 2, `excludeSources`, reasons, migration; builder `ruleset` kind and gap messages; `apps/web` fixtures and store tests (`character-fixtures.ts`, `character-store.ts`)                                                                          | T       | Ruleset    |
| 4    | Spec-gap audit, compaction, cross-repo `same id replaces` scan, pre-PR review loop                                                                                                                                                                                           | T, S, D | 3          |

## Left to the builder (plan)

- Exact wording of new requirements and error messages.
- Fixture names and contents.
