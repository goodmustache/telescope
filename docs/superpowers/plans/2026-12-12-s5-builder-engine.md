# S5: Level-1 Builder Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a level-1 character file plus a resolved ruleset into open choices, problems and a fully computed sheet with breakdowns; add the schema fields Player Core level 1 needs; keep a project-wide log of rulings against the official rules.

**Architecture:** sf2e-schema v0.5.0 adds additive fields (choices, grants, deity, pools, selector). Telescope gains `@telescope/builder`, a pure-TS engine: phase A settles attributes, phase B walks the grant graph in a fixed order, a prerequisite fixed point drops failing feats, and one modifier pipeline computes every stat. `telescope/docs/rulings.md` records each ruling; sf2e-schema and sf2e-data docs point to it.

**Tech Stack:** Protobuf Editions 2023 with buf and protobuf-es v2 (sf2e-schema); TypeScript 7 engines, Bun 1.4.5, vitest 5.1.2, Oxlint (telescope).

**Spec:** `docs/superpowers/specs/2026-12-12-s5-builder-engine-design.md` (the design; executors read it with this plan). Card: #87.

## Global Constraints

- Repos and order: telescope PR A (design, plan, rulings log) → sf2e-schema PR B (v0.5.0) and sf2e-data PR C (pointer docs) in parallel → telescope PR D (pin v0.5.0, wiring, builder). PR A merges before B and C; B is released (tag `v0.5.0`) before D's pin.
- `packages/builder` runtime dependencies: exactly `@bufbuild/protobuf` `^2.17.0` and `@goodmustache/sf2e-schema` `github:goodmustache/sf2e-schema#v0.5.0`; `@telescope/character` and `@telescope/ruleset` are `workspace:*` devDependencies, imported with `import type` only (ARCH-001). `src` compiles with `lib: ["ES2024"]`, `types: []`.
- No per-ancestry, class or feat code; only the engine-built-in general rules listed in the design.
- Code implementing a rule carries `Rules: <book title> › <chapter or appendix> › <section> › <entry>` (headings as printed, no page); rule-shaped code with no source says `Modelling choice: <why>`, ending `(RULING-NNN)` when a ruling covers it. In protos these are `sf2e.v1.Annotation` options (MODEL-033).
- Fixtures are invented: made-up names, text and deities, `TEXT_ORIGIN_ORIGINAL`; never copied book entries. YAML fixtures in telescope are string constants in `.ts` files (tracked `.yaml` is pinned by `tests/workflow.test.ts`). sf2e-schema fixtures follow `test/fixtures/valid/l1-caster/`.
- Strings compare by UTF-16 code unit (`compareStrings`), never `localeCompare`. Output is deterministic: same input, same `Build`, including problem order (choice key, then pick index).
- The engine never throws on a valid character file and resolved ruleset: data faults are `data` problems. Every interpolated value in a message is escaped; messages ≤ 1,000 characters.
- `LEGAL.md` and `guard-git/` are never edited.
- Commits are unsigned (`git -c commit.gpgsign=false commit`), end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, and are preceded by `node scripts/repo-guard.mjs`. Fixes amend the commit they belong to (fixup + autosquash).
- Use the LSP for `.ts`/`.proto` (definitions, references, symbols), `rg` elsewhere. Docs and comments state the current design and why, with no history.
- `DO_NOT_TRACK=1`. Full-suite runs are serialised across parallel agents: `lockf -k /private/tmp/claude-501/s/680747471681/scratchpad/test.lock bun run test`. In sf2e-schema, `SKIP_BUF_GENERATE=1` may skip only the rate-limited SCHEMA-004 regeneration test locally; CI runs it.

## Requirement IDs

| ID                                         | Repo        | Covers                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| REPO-012 (new)                             | telescope   | `docs/rulings.md` format, ID uniqueness, citation existence (telescope code/specs and pinned schema annotations)                                                                                                                                                                                                                           |
| MODEL-034 … (new, one per addition)        | sf2e-schema | option lists + `TERM_KIND_CHOICE_OPTION`; budget/optional/distinct; lore topics; `skill_source`; `ON_REDUNDANT_GRANT_ENTITY`; presets + `ignore_prerequisites`; `DeityBody`; `from_deity`; `GrantSanctification`; `TERM_KIND_HAS_KIND`; `PhilosophyBody` (MODEL-048); feat traits + `GrantFeatPool`; `lineage_trait`; `ALL_CHECKS_AND_DCS` |
| MODEL-001, MODEL-033 (amend)               | sf2e-schema | new entity-id fields; the `(RULING-NNN)` suffix                                                                                                                                                                                                                                                                                            |
| RULESET-001, RULESET-009 (amend)           | telescope   | schema range up to the installed minor; new reference fields                                                                                                                                                                                                                                                                               |
| RELEASE-007, RELEASE-014 (amend)           | telescope   | `packages/builder` in the workspace lists and lock checks                                                                                                                                                                                                                                                                                  |
| BUILD-001 … (new, `docs/specs/builder.md`) | telescope   | API; roots and order; slot keys and `via`; each slot kind; pick legality; attributes; prerequisites fixed point; predicates; pipeline (stats, fan-out, stacking, formulas, other effects, Expr); variants; equipment hook; problems                                                                                                        |

Numbering beyond these is the implementer's (design: "Left to the builder"); each task writes its requirement text before its tests.

## Review

- Per task: a fresh, non-fork Opus reviewer gets the task text, the design, base and head commits, spec paths, the PDF path and a findings file in `.superpowers/sdd/s5-builder-engine/` (gitignored). It also checks that rules-implementing code carries a citation matching the book. Findings need evidence (`file:line`, failing test, book page), a failure scenario and a severity. The main session verifies each, fixes or waives (reason in the findings file; in the spec if a fresh reader would raise it again). Fixes go back to the same reviewer via `SendMessage` until every finding is fixed or waived. Mechanical checks stay in CI.
- The lessons from S3/S4 apply (`.superpowers/sdd/s4-character-file/lessons.md`): exact rejection assertions (`{kind, slot, message}` and count), no cascades, bounded cost, allowlists pinned by exact-list tests.

## Review Focus

1. **A file whose ancestry changed after other picks were made** (heritage, ancestry feat and boosts for the old ancestry stored): those picks are `orphaned-pick` or `illegal-pick`, never applied, and every other stat still computes. _(Task 7)_
2. **A new character with only a ruleset:** every root slot open and incomplete, sheet computed (attributes +0, max HP 0), no exception and no problems. _(Tasks 7, 9)_
3. **Faulty data:** a grant cycle, an `Expr` that references itself or divides by zero, a referenced entity missing from the ruleset (a `Gap`): each one `data` problem, no throw, no unbounded loop. _(Tasks 7, 9)_
4. **A large ruleset** (10,000 entities, 200 feats) builds inside the default vitest timeout; the fixed point runs at most (feat count + 1) passes. _(Task 8)_
5. **Same input twice in a different file order** (choices listed in another order, entities in another catalog order): identical `Build`, deep-equal. _(Tasks 7, 10)_

---

## Waves

| Wave | Tasks (repo; owned files)                                                                                                                                                                                                                  | Depends on    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| 0    | T1 rulings log (telescope `docs/rulings.md`, `tests/rulings.test.ts`, `docs/specs/repo-hygiene.md`, CLAUDE.md, README.md, `docs/specs/README.md`) → PR A                                                                                   | design        |
| 1    | T2 schema: choices · T3 schema: grants and presets · T4 schema: deity · T5 schema: pools, lineage, selector, rulings suffixes, pointer docs, release 0.5.0 (sf2e-schema, serial on one checkout) → PR B · T6 sf2e-data pointer docs → PR C | T1 merged     |
| 2    | T7 builder scaffold, pin, wiring, types contract, spec draft (telescope, main session)                                                                                                                                                     | v0.5.0 tagged |
| 3    | T8 attributes and prerequisites engine (`packages/builder/src/{attributes,predicate,prerequisites}*`) · T9 pipeline (`src/{expr,stacking,pipeline,stats}*`) · T10 slots and legality (`src/{slots,legality,pools}*`)                       | T7            |
| 4    | T11 build assembly: graph, order, variants, equipment, problems (`src/{graph,build,variants,equipment,problems,index}*`)                                                                                                                   | T8–T10        |
| 5    | T12 living specs, spec-gap-audit, legal-check, spec compaction, pre-PR review loop → PR D                                                                                                                                                  | all           |

T2–T5 share `effect.proto`/`bodies.proto` and `gen/`, so they run one after another on one checkout. T8–T10 own disjoint files and run in parallel against T7's contract stubs; the main session lands them in order T8, T9, T10 and runs the full suite after each. Sub-issues of #87: one per task, Status Ready, Step `S5`, Repos per task, blocked-by following this table.

---

### Board (main session, after plan approval)

S5 is issue #87 (In progress); S5g and S5s cards exist (Ready); S7c carries the S5 notes. Create one sub-issue of #87 per task below (`gh issue create -R goodmustache/telescope --parent 87 -p Telescope`), then set Status Ready, Step `S5`, Repos per task (T1, T7–T12 telescope; T2–T5 sf2e-schema; T6 sf2e-data), and blocked-by links per the Waves table. Each moves through In progress, In review and Done with its task.

### Task 1: Rulings log (telescope, PR A)

**Files:** Create `docs/rulings.md`, `tests/rulings.test.ts`. Modify `docs/specs/repo-hygiene.md` (REPO-012), `CLAUDE.md` ("How work is done": add the entry with the spec change, before code; link), `README.md` (link), `docs/specs/README.md` (SDD loop step). The design and this plan are already on branch `s5-design-rulings`.

**Interfaces (produces):** the log format other repos link to: `### RULING-NNN` headings (ID only; anchor `#ruling-nnn`), then a title line and the fields `Question`, `Official text`, `Status` (`rules-silent` | `ambiguous` | `sources-conflict` | `deviation`), `Ruling`, `Decided by`, `Evidence searched`, `Implemented in`, `Revisit when`, each as `- **Field:** text`. Superseded entries keep their heading and add `- **Superseded by:** RULING-NNN`.

- [ ] Write REPO-012 in `repo-hygiene.md`: the format above; IDs unique and ascending; every `RULING-NNN` in telescope `packages/**/src/**`, `apps/web/src/**`, `scripts/**`, `docs/specs/**` and in the pinned schema's `modelling_choice` annotations has an entry.
- [ ] Write `tests/rulings.test.ts` `[REPO-012]`: parses `docs/rulings.md`; asserts each entry has all eight fields and a `Status` from the four values; IDs unique and ascending; every cited ID exists. Schema annotations: `createRequire(join(root, "packages/ruleset/package.json"))` resolves `@goodmustache/sf2e-schema`, walk the `gen/ts` file descriptors (`file_sf2e_v1_*` exports) and collect `modelling_choice` texts via `getOption`. Plus fixture tests on in-memory text: a missing field, a bad status, a duplicate ID, an out-of-order ID and a dangling citation each give exactly one problem naming it.
- [ ] Run `bun run test -- tests/rulings.test.ts`: fails (no log).
- [ ] Write `docs/rulings.md`: an intro (what gets an entry, and that representation-only choices stay annotations), then the seed entries from the design's "Decision log › Seed entries", one per item, in that order (RULING-001 is redundant training mandatory and Lore→Lore). Each quotes the official mechanics text with book and page from the design's Rules claims and open-rulings table, `Decided by` = user (2026-12-12) for Decision 6 items and "default, no official answer found" for Decision 7 items, `Evidence searched` from the design's open-rulings table, `Implemented in` naming the planned IDs (BUILD, MODEL) or existing ones (`ON_REDUNDANT_NONE` → MODEL-031). `Official text` quotes only Starfinder books attributed in LEGAL.md, trimmed to the mechanics: no deity or other proper nouns (cut examples such as PC p. 94's parenthetical; summarise PC p. 39's faith names). Other sources (Pathfinder 2e books, Archives of Nethys, Paizo forums and blog, errata and FAQ PDFs) are cited by title, date and URL and summarised, never quoted. Add the four existing-annotation entries (`ON_REDUNDANT_NONE`, versatile heritage's empty `ancestry_id`, `WHILE_EQUIPPED` merging worn/held/carried, Dying's maximum).
- [ ] Run the test, `bun run lint`, `bun run spec:check`, `node scripts/repo-guard.mjs`: pass.
- [ ] Commit: `docs: rulings log of decisions against the official rules (REPO-012)`.
- [ ] Run the `legal-check` skill on the branch (quoted mechanics from LEGAL.md-attributed books only, no proper nouns, other sources cited not quoted). Show the user the PR A description; push and open only after their OK.

### Task 2: Schema — choices (sf2e-schema, branch `schema-v0.5.0`)

**Files:** Modify `proto/sf2e/v1/effect.proto` (`ChoiceSet`, new `OptionList`, `ChoiceOption`), `proto/sf2e/v1/predicate.proto` (`TERM_KIND_CHOICE_OPTION`), `docs/specs/data-model.md`, `docs/model.md`, `test/model.test.ts`, `test/schema.test.ts`, fixtures under `test/fixtures/{valid,invalid}/effect/`, `gen/`.

**Interfaces (produces):** `ChoiceSet.option_list: OptionList` (a new member of the existing options oneof beside `explicit` and `filter`); `ChoiceOption { string id (slug, required); string label (required); int32 cost (optional, ≥ 1); Predicate when (optional) }`; `ChoiceSet.budget: Expr` (with `count` unset; picks' cost sum ≤ budget); `bool optional`; `bool distinct_across_instances`; `repeated string lore_topics`; `TERM_KIND_CHOICE_OPTION` with `choiceId` and `value` = option slug.

- [ ] Write MODEL-NNN text for each field (data-model.md) and the model.md "Choice scope" additions (budget semantics, option `when` evaluated as of the slot's grantor state, `lore_topics` empty = free text).
- [ ] Tests `[MODEL-NNN]`: valid fixture with a budget option list (Reach-style option of cost 2) passes the strict JSON Schema; invalid fixtures each fail with one error: option without `id`, bad slug, `cost: 0`, both `count` and `budget`, `option_list` with `explicit`. MODEL-033 annotation test passes for every new declaration.
- [ ] `bun run generate`, then `bun run lint && bun run breaking && bun run typecheck && SKIP_BUF_GENERATE=1 bun run test && bun run spec:check && bun run guard`: pass.
- [ ] Commit (with `gen/`): `feat: option lists, budgets and lore topics on choices`.

### Task 3: Schema — grants and presets

**Files:** `proto/sf2e/v1/effect.proto` (`GrantProficiency`, `OnRedundant`, `GrantEntity`, new `ChoicePreset`, `PresetPicks`), `docs/specs/data-model.md` (new IDs; MODEL-001 field list), `docs/model.md` ("Reference conventions", "Reference closure", `Term.value` table), `test/model.test.ts` (MODEL-018 closure test lists), fixtures, `gen/`.

**Interfaces (produces):** `GrantProficiency.oneof skill_source { string choice_id; bool deity_divine_skill }` (when set, `selector` is a `SKILL_*` target with empty key; MODEL-031 unchanged); `ON_REDUNDANT_GRANT_ENTITY` + `GrantEntity redundant_grant`; `GrantEntity.repeated ChoicePreset presets`, `bool ignore_prerequisites`; `ChoicePreset { string choice_id (slug, required); oneof value { PresetPicks picks; string from_choice; bool deity_divine_skill } }`; `PresetPicks { repeated PresetPick picks }`, `PresetPick { oneof kind { string entity_id; string lore; string option } }` (CHAR-004 shapes).

- [ ] MODEL text; tests: a valid Assurance-with-Lore preset, Disciple-style `deity_divine_skill` grant and `redundant_grant` with a preset; invalid: `skill_source` set with a keyed selector, preset without `choice_id`, `entity_id` not matching the entity-id pattern. MODEL-018 closure picks up `PresetPick.entity_id` and `redundant_grant` ids; `choice_id`/`from_choice` stay local slugs.
- [ ] Generate and run the checks as in Task 2. Commit: `feat: choice-keyed proficiency, redundancy grants and presets`.

### Task 4: Schema — deity

**Files:** `proto/sf2e/v1/bodies.proto` (`DeityBody`, `Sanctification` enum), `entity.proto` (`ENTITY_KIND_DEITY`, body member `deity` with the next free number in 20–39), `effect.proto` (`AttributeChoice.from_deity`, `GrantSanctification`), `predicate.proto` (`TERM_KIND_HAS_KIND`, `Term.entity_kind: EntityKind`), `PhilosophyBody` and `ENTITY_KIND_PHILOSOPHY` (body member `philosophy`, next free number), specs, model.md, tests, fixtures, `gen/`.

**Interfaces (produces):** `DeityBody { repeated Attribute divine_attributes (exactly 2); repeated string divine_skill_ids (1–2, entity ids); Sanctification sanctification; repeated TextBlock anathema; repeated TextBlock edicts }`; `Sanctification` values `NONE`, `CAN_HOLY`, `CAN_UNHOLY`, `CAN_EITHER`, `MUST_HOLY`, `MUST_UNHOLY` (prefixed, zero `UNSPECIFIED`); `GrantSanctification { string id (slug, required) }`, granting `trait.holy` or `trait.unholy`; `TERM_KIND_HAS_KIND` reads `entity_kind`; `PhilosophyBody { repeated TextBlock edicts; repeated TextBlock anathema }` (MODEL-048; not a deity, so `TERM_KIND_HAS_KIND` deity is false for it); annotations on `DeityBody.divine_skill_ids` (RULING-023) and `PhilosophyBody` (RULING-024).

- [ ] MODEL text, including: title, description and Areas of Concern are not modelled; proper nouns inside edict/anathema text are flagged for review (legal-check rule 3). Annotations cite `Starfinder Player Core › … › Deities` headings as printed (check the book).
- [ ] Tests: a valid invented deity with two divine skills; a valid invented philosophy and an invalid one (`TextBlock` without origin), citing MODEL-048; invalid: three divine attributes, zero or three divine skills, `TERM_KIND_HAS_KIND` without `entity_kind`, `TextBlock` without origin. MODEL-001 gains `divineSkillIds`.
- [ ] Generate, run checks, commit: `feat: deities, sanctification and has-kind terms`.

### Task 5: Schema — pools, lineage, selector, rulings suffixes, release 0.5.0

**Files:** `bodies.proto` (`AncestryBody.feat_traits`, `HeritageBody.feat_traits`, `ProgressionBody.lineage_trait`), `effect.proto` (`GrantFeatPool { repeated string traits; string from_choice }`), `selector.proto` (`SELECTOR_TARGET_ALL_CHECKS_AND_DCS`), the existing `modelling_choice` annotations with a rules effect, `CLAUDE.md`, `README.md`, `docs/model.md`, `docs/specs/README.md`, `docs/specs/data-model.md`, `package.json`, `CHANGELOG.md`, `docs/versioning.md` and every `sf2e-schema#v` pin, tests, fixtures, `gen/`.

- [ ] MODEL text for the fields; MODEL-033 amended: a `modelling_choice` covered by a ruling ends with `(RULING-NNN)`.
- [ ] Tests: valid `GrantFeatPool` with `from_choice`; `ALL_CHECKS_AND_DCS` in a modifier selector; `lineage_trait` slug. Annotation suffixes added to `ON_REDUNDANT_NONE`, `HeritageBody` (empty `ancestry_id`), `ACTIVATION_WHILE_EQUIPPED`, `max_value` (Dying) and the new S5 choices (untyped bonuses on `BONUS_TYPE_UNTYPED`, `SELECTOR_TARGET_ATTRIBUTE_CHECK`, `INITIATIVE`), with IDs from T1's log.
- [ ] Pointer docs: each states the log is the project's single record of rulings against the official rules, links `https://github.com/goodmustache/telescope/blob/main/docs/rulings.md`, and says to add or update an entry in a telescope PR when work makes or depends on a ruling (CLAUDE.md beside "Cite rules"; README; model.md intro; specs README SDD loop).
- [ ] Release: `version` 0.5.0, `## 0.5.0` CHANGELOG section (additive; lists each addition), pins `#v0.5.0`. Generate; run `bun run lint && bun run breaking && bun run typecheck && bun run test && bun run spec:check && bun run guard && bun run release:check` (full test, with regeneration, once before the PR).
- [ ] Commit: `feat: feat pools, lineage trait and the checks-and-DCs selector`; `docs: point to the rulings log`; `Release 0.5.0`.
- [ ] Pre-PR review loop for PR B (as Task 12, steps 2–4, sf2e-schema only, with a Rules and a legal-check pass). Show the PR B description; push after OK. After merge, confirm the `v0.5.0` tag and release exist.

### Task 6: sf2e-data pointer docs (PR C)

**Files:** sf2e-data `CLAUDE.md` (beside the `Rules:` rule: data authored under a ruling links its heading), `README.md`, `docs/specs/README.md`, `docs/specs/data-pipeline.md` (authoring rules).

- [ ] Write the pointers (same text as Task 5's). Run `bun run lint`, `bun run spec:check`, `node scripts/repo-guard.mjs` (or `bun run guard`). Commit `docs: point to the rulings log`. Show the PR C description; push after OK.

### Task 7: Builder scaffold, pin, wiring, contract and spec draft (telescope, branch `s5-builder-engine` from main after PR A; main session)

**Files:** Create `packages/builder/{package.json,tsconfig.json,vitest.config.ts,bunfig.toml}`, `packages/builder/src/{types,index}.ts`, `types.test.ts`, `packages/builder/test/fixtures/` (helpers building bundles with `packages/ruleset/src/testing.ts`'s `bundle`/`entity`, imported by relative path since `@telescope/ruleset` exports only `.`; the builder tsconfig includes `test/**` so fixtures typecheck). Modify `packages/ruleset/src/testing.ts` (`bundle` takes an optional `schemaVersion`, default `0.2.0`; fixtures pass `0.5.0`), `tests/architecture.test.ts` (`ENGINES` list gains `builder`), `packages/{ruleset,character}/package.json` and `bun.lock` (pin `#v0.5.0`), `packages/ruleset/src/catalog.ts` (+test), `packages/ruleset/src/refs.ts` (+test), `scripts/upstream.mjs`, `scripts/upstream.d.mts`, `tests/upstream.test.ts`, `tests/toolchain.test.ts`, `docs/specs/{release,ruleset}.md` (release.md's sentence naming character's pin names builder's too), CLAUDE.md layout table. Create `docs/specs/builder.md` (`status: draft`).

**Interfaces (produces), `packages/builder/src/types.ts`:**

```ts
import type { CharacterFile, Pick, Attribute } from "@telescope/character";
import type { Ruleset } from "@telescope/ruleset";
export type EquipState = "worn" | "held" | "carried" | "invested" | "wielded";
export interface BuildOptions {
  readonly equipment?: readonly {
    readonly entityId: string;
    readonly state: EquipState;
  }[];
}
export type ProblemKind =
  | "illegal-pick"
  | "too-many-picks"
  | "orphaned-pick"
  | "bad-via"
  | "prerequisite-not-met"
  | "attribute-over-cap"
  | "lineage-limit"
  | "duplicate-feat"
  | "unsupported-level"
  | "variant-not-automated"
  | "data";
export interface BuildProblem {
  readonly kind: ProblemKind;
  readonly severity: "error" | "warning";
  readonly slot?: string;
  readonly pick?: number;
  readonly entityId?: string;
  readonly message: string;
}
export type ChoiceKind = "entity" | "attribute" | "skill" | "option" | "lore";
export interface OpenChoice {
  readonly key: string;
  readonly slot: string;
  readonly level: 1;
  readonly via?: string;
  readonly grantor: string;
  readonly kind: ChoiceKind;
  readonly count?: number;
  readonly budget?: number;
  readonly optional: boolean;
  readonly options: readonly Pick[];
  readonly freeLore: boolean;
  readonly loreTopics: readonly string[];
  readonly picks: readonly Pick[];
  readonly complete: boolean;
}
export type Status = "applied" | "suppressed" | "situational";
export interface Part {
  readonly label: string;
  readonly value: number;
  readonly source?: string;
}
export interface ModifierLine {
  readonly value: number;
  readonly bonusType: string;
  readonly source: string;
  readonly effectId: string;
  readonly status: Status;
}
export interface Stat {
  readonly id: string;
  readonly total: number;
  readonly base: readonly Part[];
  readonly modifiers: readonly ModifierLine[];
  readonly notes: readonly string[];
  readonly unverified: boolean;
}
export interface AttributeValue {
  readonly modifier: number;
  readonly partial: boolean;
  readonly parts: readonly Part[];
}
export interface Sheet {
  readonly reliable: boolean;
  readonly attributes: Readonly<Record<Attribute, AttributeValue>>;
  readonly stats: ReadonlyMap<string, Stat>; // ids below
  readonly speeds: ReadonlyMap<string, Stat>;
  readonly senses: readonly Granted[];
  readonly languages: readonly Granted[];
  readonly resistances: readonly Granted[];
  readonly weaknesses: readonly Granted[];
  readonly immunities: readonly Granted[];
  readonly resources: readonly Granted[];
  readonly traits: readonly string[];
  readonly size?: string;
  readonly notes: readonly Granted[];
  readonly spellcasting: readonly Granted[];
}
export interface Granted {
  readonly id: string;
  readonly value?: number;
  readonly source: string;
  readonly unverified: boolean;
}
export interface Build {
  readonly choices: readonly OpenChoice[];
  readonly problems: readonly BuildProblem[];
  readonly sheet: Sheet;
}
export function build(
  file: CharacterFile,
  ruleset: Ruleset,
  options?: BuildOptions,
): Build; // stub in T7, real in T11
```

Stat ids: `hp.max`, `perception`, `save.fortitude|reflex|will`, `skill.<entity id>`, `lore.<topic>`, `class-dc`, `ac`, `attribute-check.<attribute>`, `dc.perception`, `dc.save.<save>`, `dc.skill.<entity id>`, `dc.lore.<topic>`; speeds keyed by movement id.

Contract stubs for T8–T10 (each file exports its signature, body throws "not implemented"):

```ts
// state.ts — shared engine state built by T11, read by T8–T10
export interface Training {
  readonly selector: string;
  readonly rank: number;
  readonly source: string;
  readonly order: number;
}
export interface State {
  readonly level: 1;
  readonly attributes: Readonly<Record<Attribute, number>>;
  readonly keyAttribute?: Attribute;
  readonly granted: ReadonlyMap<
    string,
    {
      readonly entity: Entity;
      readonly grantor?: string;
      readonly order: number;
    }
  >;
  readonly trainings: readonly Training[];
  readonly choicePicks: ReadonlyMap<string, readonly Pick[]>; // by "<grantor>/<id>"
  readonly grantedIds: ReadonlyMap<string, number>; // sense, language and movement ids → application-order index of the first grant
  readonly selfTraits: ReadonlySet<string>;
  readonly featPoolTraits: ReadonlySet<string>;
}
// `order` fields are application-order indices; before-state terms see only entries with order < `before`.
// attributes.ts (T8)
export function settleAttributes(input: AttributeInput): {
  values: Record<Attribute, AttributeValue>;
  choices: OpenChoice[];
  problems: BuildProblem[];
};
// predicate.ts (T8)
export type Truth = true | false | "situational";
export function evaluate(p: Predicate, state: State, before: number): Truth; // before = application-order index for before-state terms
export function isMonotone(p: Predicate): boolean;
// prerequisites.ts (T8)
// The fixed point runs over feat placements, keyed "<choice key>#<pick index>" (a granted feat: "<grantor's placement, or grantor id for a non-feat>/<effect id>#<n>", n = its index in that effect's granted ids), so one repeatable
// feat in an ancestry slot and a general slot is judged per placement. keep: the placement's monotone checks; it returns "pool" when T10's
// inFeatPool fails for an ancestry-slot placement (checked first), "prerequisite" when a monotone prerequisite is false, else the Truth.
// Prerequisites are evaluated without every placement of the same feat id (design step 8, "without the feat itself").
// nonMonotone: evaluated once on the final state. T11 owns reporting: a "pool" drop → one `illegal-pick` on its slot and pick;
// a "prerequisite" drop → one `prerequisite-not-met`. checkPicks never checks pools.
export type Placement = string;
export type DropReason = "pool" | "prerequisite";
export function fixedPoint(
  placements: readonly Placement[],
  run: (kept: ReadonlySet<Placement>) => State,
  keep: (p: Placement, state: State) => true | "situational" | DropReason,
  nonMonotone: (p: Placement, state: State) => Truth,
): {
  kept: Set<Placement>;
  dropped: Map<Placement, DropReason>;
  unverified: Set<Placement>;
  failedOnce: Set<Placement>;
  passes: number;
};
// expr.ts (T9)
export function evalExpr(
  e: Expr,
  state: State,
): { value: number } | { situational: true } | { error: string };
// pipeline.ts (T9)
export interface ModifierSource {
  readonly effect: Effect;
  readonly source: string;
  readonly truth: Truth;
}
export function computeSheet(
  state: State,
  sources: readonly ModifierSource[],
  extras: SheetExtras,
): Sheet;
// slots.ts / legality.ts (T10)
export function openSlotsFor(
  entityId: string,
  state: State,
  parentKey?: string,
): OpenChoice[];
export function checkPicks(
  choice: OpenChoice,
  picks: readonly Pick[],
  state: State,
): { legal: Pick[]; problems: BuildProblem[] };
export function inFeatPool(featId: string, state: State): boolean; // feat traits ∩ state.featPoolTraits ≠ ∅
```

(`Entity`, `Effect`, `Predicate`, `Expr` from `@goodmustache/sf2e-schema/ts/sf2e/v1/*_pb.js`; `AttributeInput`, `SheetExtras` defined in T7 from the design's phase-A inputs and "Other effects".)

- [ ] Pin bump to `#v0.5.0` in ruleset and character; `bun install`.
- [ ] `catalog.test.ts` `[RULESET-001]`: with the installed schema at 0.5.x, bundles declaring `0.2.0`, `0.4.3`, `0.5.0` load; `0.6.0`, `1.0.0`, `0.1.9` are rejected with one `schemaVersion` problem whose message names the accepted range (`0.2.0` to `0.5.x`). Implement: replace `SUPPORTED_SCHEMA` with a check derived from the installed version, read by a JSON import of `@goodmustache/sf2e-schema/package.json` (exported by the schema; `resolveJsonModule` is on; no `node:` import, since the ruleset runs in the browser).
- [ ] `refs.test.ts` `[RULESET-009]`: the `FIELDS`, `conventionRefs` and non-reference lists gain the design's fields (`divineSkillIds`, `PresetPick.entityId`, `GrantFeatPool` traits, `featTraits` and `ProgressionBody.lineageTrait` as `trait.<name>`, `trait.holy`/`trait.unholy` when a `GrantSanctification` exists, `choiceId`/`fromChoice` local); the exhaustive-field test and the "a case per body/effect kind" tests gain cases for `deity`, `philosophy` (no entity-id fields: its edicts and anathema are text only, so it yields no reference), `grantSanctification` and `grantFeatPool`; `entityRefs` on a predicate with a `TERM_KIND_CHOICE_OPTION` or `TERM_KIND_HAS_KIND` term yields no reference.
- [ ] `[RELEASE-014]`, `[RELEASE-007]`: `LOCK_WORKSPACES` = `["packages/builder","packages/character","packages/ruleset"]`; `tests/upstream.test.ts` and `tests/toolchain.test.ts` lists updated; release.md text names three workspaces.
- [ ] `types.test.ts`: export list of `index.ts` (`build` and the types); `Pick`/`Attribute` assignability with `@telescope/character`.
- [ ] Write `docs/specs/builder.md` (draft) with one BUILD requirement per design subsection (API, roots/order, slot key and `via`, each slot row, pick legality, attributes, prerequisites, predicates, stats, fan-out, stacking, proficiency, formulas, other effects, Expr, variants, equipment, problems), MUST wording, values and book pages, each modelling choice naming its RULING.
- [ ] `bun run lint && bun run typecheck && bun run test && bun run spec:check && node scripts/repo-guard.mjs`: pass. Commit: `feat(builder): scaffold, contract and pin sf2e-schema v0.5.0 (RULESET-001, RULESET-009, RELEASE-007, RELEASE-014)`.

### Task 8: Attributes, predicates and the prerequisite fixed point

**Files:** `packages/builder/src/{attributes,predicate,prerequisites}.ts` and tests.

- [ ] `attributes.test.ts` `[BUILD-attr]`: four free boosts on distinct attributes; a fixed ancestry boost plus a free pick on the same attribute in that ancestry effect → `illegal-pick`; flaw −1 and boost on the same attribute from different sources nets 0; alternate boosts with picks drop the ancestry's whole effect (its fixed boosts, flaw and slot picks → `orphaned-pick`); voluntary flaw on an attribute already flawed by the ancestry → `illegal-pick`; alternate boosts + voluntary flaws together; first boost at +4 → modifier 4, `partial: true`, no problem; second boost at that partial → `attribute-over-cap`; deity-bound `chooseOneOf` (`from_deity`) offers exactly the deity's two attributes; parts list every source in application order.
- [ ] `predicate.test.ts` `[BUILD-pred]`: each known term true/false; a training with `order` ≥ `before` is invisible to `PROFICIENCY_AT_LEAST`; a `grantedIds` sense likewise to `HAS_ENTITY`; each situational term → `"situational"`; Kleene `all`/`any`/`not` truth table (9 rows each); `HAS_KIND` with `ENTITY_KIND_DEITY`; `isMonotone` true for positive terms and level/attribute `Compare`, false for `not` and for a `Compare` with a choice ref.
- [ ] `prerequisites.test.ts` `[BUILD-prereq]`: a chain (B needs A, A needs X absent) drops A then B in two passes; a mutually dependent pair both survive; order of `placements` permuted gives the same result; a non-monotone prerequisite false at the end → in `failedOnce`, not dropped; situational → `unverified`; a prerequisite given only as `prerequisitesText` → `unverified`; a placement whose pool trait came from a dropped feat (Adopted Ancestry-style) drops in the next pass with reason `pool`; an option pick whose monotone `when` reads a feat that drops is dropped in the following pass and never re-admitted; an option's `when` is not met by its own pick or that pick's grants; a non-monotone `when` false on the final state → `illegal-pick`, the pick stays applied; one failing both checks drops with `pool`; a repeatable feat whose prerequisite names its own id is not met by its twin placement; two placements of a repeatable feat each granting a feat get distinct granted keys; a repeatable feat placed in an ancestry slot (out of pool) and a general slot keeps the general placement; passes ≤ placements + 1 (`passes`); 200 feats chain finishes under 1 s.
- [ ] Run (fail), implement per the design's "Engine-built-in rules", "Predicates" and step 8, run (pass), typecheck, lint. Commit: `feat(builder): attributes, predicates and prerequisites (BUILD-…)`.

### Task 9: Expressions and the modifier pipeline

**Files:** `packages/builder/src/{expr,stacking,pipeline,stats}.ts` and tests.

- [ ] `expr.test.ts`: constants, attribute and key-attribute refs, choice count, `OPERATOR_MAX` (1 + max(0, Int) with Int −1 → 1, +2 → 3), level table at level 1, division by zero → error, a self-referencing choice count (cycle) → error, a situational ref → situational, an unknown ref kind → error.
- [ ] `stacking.test.ts` `[BUILD-stack]`: two status bonuses +1/+2 → +2 applied, +1 suppressed; status bonus and status penalty both apply; two untyped penalties add; two untyped bonuses add (RULING); tie → first by (source id, effect id) applied; situational excluded from total and listed.
- [ ] `pipeline.test.ts` `[BUILD-stats]`: HP = ancestry 8 + class 10 + Con 2 = 20; Perception trained at level 1 = Wis + 3; untrained skill = attribute + 0; class DC = 10 + key + proficiency; unarmored AC = 10 + Dex + proficiency; `ALL_SAVES`, `ALL_SKILLS`, `ALL_CHECKS` (not AC, not class DC), `ALL_CHECKS_AND_DCS` fan-out (a −1 status penalty reaches AC and class DC directly, and Perception, save and skill DCs exactly once, through their checks, PC p. 437); derived DC = 10 + check total including a checks-only bonus (RULING); attribute check has no proficiency; `INITIATIVE` modifier appears as a note on Perception and skills, not in totals; flat checks get nothing; highest granted rank per selector wins; speeds take the highest `setSpeed` per movement; resistances and weaknesses highest per type; immunities, resources, notes, size and traits collected with sources; languages from data counts, uncommon ones `unverified`; `grantSpellcasting` collected untouched; breakdown parts sum to the total for every stat.
- [ ] Run (fail), implement, run (pass), typecheck, lint. Commit: `feat(builder): expressions, stacking and stats (BUILD-…)`.

### Task 10: Slots and pick legality

**Files:** `packages/builder/src/{slots,legality,pools}.ts` and tests.

- [ ] `slots.test.ts` `[BUILD-slots]`: one test per slot row of the design (root slots; `character/deity` (worship) optional unless read, takes several deities and philosophies, a duplicate entry → `illegal-pick`, a deity read with only philosophies worshipped leaves it incomplete (a philosophy never satisfies a deity read, RULING-024); `character/patron-deity` opens only with two or more worshipped deities, offers exactly them, and every deity read (divine attribute, divine skill, sanctification) follows it; with one deity no patron slot and that deity is read; the sheet lists the edicts and anathema of every worshipped deity and philosophy; `character/divine-skill` only for a two-skill patron deity (RULING-023); sanctification bounded by the patron deity (`MUST_HOLY` offers only holy, no `none`, incomplete until filled; `CAN_UNHOLY` offers unholy and `none`; deity `NONE` opens no slot, PC p. 39); ancestry boosts positional; subclass slot filtered by `classId` and kind; `character/additional-skills` count = max(0, N + Int) and offers Lore; redundant slot opens only for `CHOOSE_SKILL` with an earlier training, Lore replaced only by `{lore}`, mandatory (incomplete until filled), its options exclude every already-trained skill (an already-trained pick → `illegal-pick`, PC p. 183); `NONE`/unset → no slot and a `data` warning for a level-1 skill grant without `onRedundant`; `GRANT_ENTITY` grants with presets; feat slots `character/<category>-feat-<n>`; `grantFeatSlot`; ChoiceSet with `count`, `budget` (Reach cost 2 + one cost-1 over budget 2 → `too-many-picks`; Reach alone fills it, PC p. 141), `option_list` `when` hidden/shown, evaluated on the final level-1 state without the choice's own picks (an option whose `when` is met only by a feat later in the order, Twin Weapons-style, PC p. 143, is legal; a monotone `when` false at the end → the pick is dropped, applies nothing, `illegal-pick`; a `PROFICIENCY_AT_LEAST` `when` met only by the option's own grant → `illegal-pick`; an effect predicate with the same term still reads the before-state, RULING-007), `optional` with `budget`, `lore_topics`); slot key collision between a `ChoiceSet.id` and a `SubclassSlot.id` of one entity → `data`, neither opens.
- [ ] `legality.test.ts` `[BUILD-legal]`: wrong kind, filter miss, feat level 2 pick → `illegal-pick`, granted level-7 feat accepted; `inFeatPool`: an ancestry feat outside the pool → false, inside a versatile heritage's or an Adopted-Ancestry `GrantFeatPool` pool → true; `checkPicks` accepts an out-of-pool ancestry feat (pools are the fixed point's); second lineage feat → `lineage-limit`; same non-repeatable feat twice → `duplicate-feat`; repeatable twice → legal; `distinct_across_instances` repeated pick → `illegal-pick`; excess picks apply in pick order up to count, the rest `too-many-picks`.
- [ ] Run (fail), implement, run (pass), typecheck, lint. Commit: `feat(builder): slots and pick legality (BUILD-…)`.

### Task 11: Build assembly

**Files:** `packages/builder/src/{graph,build,variants,equipment,problems,index}.ts` and tests; `packages/builder/test/fixtures/*.ts` (one invented bundle per mechanic, list in the design's "Tests and data").

- [ ] `graph.test.ts` `[BUILD-order]`: application order (phase A then phase B as the design lists); a feat's own slots right after it; `via` set from the granting choice, omitted for root and subclass slots; every slot `level: 1`; orphaned pick reported and not applied; a `via` that doesn't match the granting choice → `bad-via`; problems sorted by slot key then pick index; grant cycle → `data`; an ancestry feat whose pool came from a dropped Adopted Ancestry-style feat → exactly one problem (`illegal-pick`, its slot and pick); a dropped feat's grants vanish and a training it gave no longer makes a later grant redundant (re-run); a gap entity → `data`.
- [ ] `build.test.ts` `[BUILD-api]`: end-to-end on each fixture (expected `choices`, `problems`, key stats); `level ≠ 1` → `unsupported-level` and an otherwise computed sheet; empty character (Review Focus 2); changed ancestry (Review Focus 1); permuted choice order deep-equal (Review Focus 5); 10,000-entity ruleset in time (Review Focus 4).
- [ ] `variants.test.ts` `[BUILD-variant]`: a FULL variant's `grantFeatSlot` opens a slot; unset or partial `automation` → `variant-not-automated` and `sheet.reliable === false`.
- [ ] `equipment.test.ts` `[BUILD-equip]`: `WHILE_EQUIPPED` applies for worn/held/carried/invested/wielded; `WHILE_INVESTED` only invested; `WHILE_WIELDED` only wielded; unequipped item contributes nothing.
- [ ] Run (fail), implement `build` composing T8–T10, run (pass), full suite under the lock, typecheck, lint. Commit: `feat(builder): build the level-1 character (BUILD-…)`.

### Task 12: Specs, audits and the pre-PR review loop (PR D)

- [ ] Living specs against the merged code; drift fixes amend the owning commit. Set `docs/specs/builder.md` `status: implemented` once every BUILD ID is cited; update the RULING entries' `Implemented in` with the final BUILD IDs, replacing every `planned BUILD requirement` placeholder (RULING-023 and RULING-024 included).
- [ ] Run `spec-gap-audit` and `legal-check`; fix findings by cause.
- [ ] Spec compaction: one Sonnet agent per touched repo (telescope; sf2e-schema already compacted before PR B), base = branch base, spec files from `git diff --name-only <base>..HEAD -- docs/specs`; then `bun run spec:check`.
- [ ] Pre-PR review loop:
  1. `bun run lint && bun run typecheck && bun run test && bun run spec:check && bun run guard`: pass.
  2. Fresh non-fork Opus reviewers in parallel: one for the telescope branch (correctness, citations against the PDFs, rules the design's Rules review didn't cover), one for the cross-repo contract (schema v0.5.0 fields vs builder use, RULING citations); findings files in `.superpowers/sdd/s5-builder-engine/`.
  3. If findings: plan mode, verify, group by cause, waive the rest; after approval one `fix-wave` agent per group, one at a time; fixes amend their commits. Rerun step 1.
  4. Resume each reviewer with `SendMessage` on its findings and the fix commits; repeat 3–4 until every finding is fixed or waived. A separate list of unrelated problems opens a new cycle with a fresh reviewer. List waived and style-only findings for the user.
- [ ] Show the PR D description (Extended merge description block); sign, push and open only after the user's OK. Move sub-issues through In review and Done; card #87 to Done when all are.
