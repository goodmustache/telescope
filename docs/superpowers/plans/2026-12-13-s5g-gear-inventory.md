# S5g: Gear and Inventory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Where we are

| Part                                                     | Status               |
| -------------------------------------------------------- | -------------------- |
| Design (#141 with #142)                                  | Approved             |
| This plan                                                | Approved             |
| PR 0: rulings, design, plan (telescope)                  | Merged               |
| PR A: sf2e-schema v0.10.0                                | Merged               |
| PR B: telescope pin · PR C: sf2e-data pin                | Merged               |
| **PR D: character format 3 and the builder (telescope)** | **→ In review prep** |

**Goal:** A character owns gear from any book: the file records it, and the builder computes its cost, hands, limits, AC, Strikes, area attacks and Bulk with breakdowns.

**Architecture:** sf2e-schema v0.10.0 adds matches, slots, item fields, `ModifyItem` and loadout terms. The character file goes to format 3. `@telescope/builder` replaces its equipment hook with the design's five stages: collect, place, effective item, activate, compute.

**Tech Stack:** Protobuf Editions 2023, buf, protobuf-es v2; TypeScript engines checked by tsrs, Bun 1.4.5, vitest, Oxlint.

**Spec:** [the design](../specs/2026-12-13-s5g-gear-inventory-design.md). `§n` below is a section of it. It holds every rule, number and book page; this plan holds names, files, order and tests. Read both. Process: [docs/workflow.md](../../workflow.md).

## Global Constraints

- Order: PR 0 → PR A → release v0.10.0 → PR B and PR C at once → PR D. Each PR stops for the user's OK on its description and again on its merge.
- Schema: additive only (`bun run breaking` passes against v0.9.0). Field presence stays explicit. Enum zero values are `<ENUM>_UNSPECIFIED`. Every declaration, field or enum value with a rule carries `rules`, the rest `modelling_choice`, ending `(RULING-NNN)` when a ruling covers it (MODEL-033). `gen/` is committed with the proto change.
- Engines: runtime dependencies stay `@bufbuild/protobuf` and `@goodmustache/sf2e-schema`; no Svelte, DOM, Node or app imports (ARCH-001).
- No per-item, per-feat or per-ancestry code. Fixtures carry what is specific.
- Rules are read from the corpus (`bun run corpus` in the sf2e-data checkout); a PDF page only where the corpus lacks or garbles it, recorded in the task report. `Rules:` lines come from `corpus cite`.
- Fixtures use made-up names and text, every `TextBlock` with `TEXT_ORIGIN_ORIGINAL`.
- `build` never throws on a readable file and a resolved ruleset. Messages interpolate through `show` and stay within 1,000 characters. Strings compare with `compareStrings`. One fault gives one problem.
- Each task writes its requirement text first, then failing tests that cite the ID, then the code. A task is done when its tests, the package's suite, `bun run typecheck`, `bun run lint` and `bun run spec:check` pass.
- Schema invalid cases that only protovalidate sees (two fields that exclude each other, a target with the wrong match) are inline tests through `expectOneViolation`, as in MODEL-045. Files under `test/fixtures/invalid/` are for what the JSON Schema or `fromJson` rejects (MODEL-004).
- From wave 4 on, a builder task puts its fixtures in its own test files or in `packages/builder/test/fixtures/<its source file>.ts`.
- `legal-check` runs before every PR's pre-PR review.
- Commits follow the workflow: unsigned, one per theme, after `bun scripts/repo-guard.mjs`, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `DO_NOT_TRACK=1` is set. Full suites run under the workflow's lock.

## Requirement IDs

| IDs                                                         | Covers                                                                                                    | Task                         |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------- |
| MODEL-051, 052                                              | matches; `Selector.weapon`/`armor` and the new targets                                                    | S1                           |
| MODEL-053, 054, 055, 056                                    | weapon modes and areas; variants, armor, shields, price; item fields, built-in parts, trait values; slots | S1, S2                       |
| MODEL-057, 058, 059                                         | item grants and choice filters; `GrantSlot`; `ModifyItem`                                                 | S3                           |
| MODEL-060, 061, 062                                         | character effects; ancestry, progression and variant fields; loadout terms                                | S3                           |
| MODEL-063                                                   | the `l1-gear` example bundle                                                                              | S4                           |
| MODEL-001, 016, 018, 020, 022, 031 (amend)                  | closure, required fields, changed bodies and terms                                                        | S1–S4                        |
| RULESET-001, 009 (amend)                                    | schema range, references                                                                                  | T1                           |
| DATA-003, 011, 013, 015, 020 (amend)                        | pin, presence, closure, choice references                                                                 | D1                           |
| CHAR-013, 014, 015; amend 001, 003, 004, 009, 010, 011, 012 | `inventory`; `grantedGear`; `credits` and `hands`                                                         | T2                           |
| BUILD-031, 032; amend 013, 014, 020, 024, 026, 027          | familiarity and mirrors; match-keyed training; size and hands totals                                      | T3, T4                       |
| BUILD-002 and 014 (amend); RULING-014 (amend)               | the effects of one entity in dependency order                                                             | after T9, no task of its own |
| BUILD-033, 034; amend 002, 003                              | owned items and `grantedGear`; placement                                                                  | T5, T6                       |
| BUILD-035; amend 016, 017                                   | item options, owned picks, per-item choices                                                               | T7                           |
| BUILD-036, 037, 038; amend 001, 020, 029, 030               | effective items; activation and loadout; `items` output                                                   | T8, T9                       |
| BUILD-039, 040; amend 028                                   | credits; implant and invested limit totals and limits, hands problems                                     | T10                          |
| BUILD-041; amend 021, 022, 025; RULING-061                  | AC, penalties, shields                                                                                    | T11                          |
| BUILD-042, 043                                              | Strikes; area attacks                                                                                     | T12, T13                     |
| BUILD-044                                                   | Bulk and size                                                                                             | T14                          |

## Review Focus

1. **Deleting gear other things point at** (a host, an owned pick's entry, a granted item's source feat): one `bad-placement` or `orphaned-pick` per dangling reference, and every other number unchanged. _(T5, T6, T7)_
2. **A format 2 file without gear:** the same stats as before the change, wealth spent 0, Bulk 0, only the Strikes the progression grants, no new problem. _(T9)_
3. **Placement that can't settle** (A in B in A, 50-deep nesting, two items wanting one slot a third grants): ends, is the same for any file order of unrelated entries, and gives one problem per unplaced entry. _(T6)_
4. **A granted item whose feat pick is refused or dropped:** its `grantedGear` entry and everything stowed in it are reported once each, and nothing crashes. _(T5)_
5. **Large stacks and inventories** (500 entries, 10,000 light items): exact totals with no float drift, built inside vitest's default timeout. _(T14)_

---

## Waves

| Wave | Tasks in parallel (repo; files each owns)                                                                                                                                                               | Depends on    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 0    | T0 (telescope; `docs/rulings.md`) → PR 0                                                                                                                                                                | plan approval |
| 1    | S1 → S2 → S3 → S4, serial on one sf2e-schema checkout, since all touch `gen/` → PR A                                                                                                                    | PR 0          |
| 2    | T1 (telescope; pins, `packages/ruleset/**`) → PR B ‖ D1 (sf2e-data; pin, `tools/**`) → PR C                                                                                                             | v0.10.0       |
| 3    | T2 (`packages/character/**`, `apps/web/src/lib/character-*`, `packages/builder/{src/slots.ts,test/fixtures/index.ts}`) ‖ T3 (`packages/builder/src/{match,training,graph,keys,predicate,stats,state}*`) | T1            |
| 4    | T4 (`body.ts`, `graph.ts`, `slots.ts`, `state.ts`, `predicate.ts`, `expr.ts`, `pipeline.ts`)                                                                                                            | T3            |
| 5    | T5 (`owned*`, `graph.ts`, `slots.ts`, `types.ts`, `problems.ts`)                                                                                                                                        | T2, T4        |
| 6    | T6 (`place*`, `bulk-size*`) ‖ T7 (`slots-choice*`, `legality*`, `item-choices*`, `graph.ts`)                                                                                                            | T5            |
| 7    | T8 (`effective*`, `loadout*`, `predicate.ts`, `expr.ts`, `pipeline.ts`)                                                                                                                                 | T6, T7        |
| 8    | T9 (`activate*`, `build.ts`, `pipeline.ts`, `stats.ts`, `types.ts`, `index.ts`, `problems.ts`, the stage 5 stubs; deletes `equipment*`)                                                                 | T8            |
| 9    | T10 (`credits*`, `limits*`, `variants*`) ‖ T11 (`armor*`) ‖ T12 (`attacks*`, `strikes*`) ‖ T14 (`bulk.ts`, `bulk.test.ts`)                                                                              | T9            |
| 10   | T13 (`area*`)                                                                                                                                                                                           | T12           |
| 11   | T15 (`packages/builder/src/gear.test.ts`, its fixtures)                                                                                                                                                 | T10–T14       |
| 12   | T16 living specs, audit, compaction, pre-PR review → PR D                                                                                                                                               | all           |

- Wave 3 and later tasks that run in parallel each get their own worktree from one base commit; the main session merges them with `git apply -3`, in table order, and runs the full suite after each. `docs/specs/builder.md` is the one file they share; each task adds only its own requirements.
- Wave 9 tasks fill functions T9 leaves as typed stubs already called by `build`, so none of them edits `build.ts`, `types.ts` or `pipeline.ts`.
- Each task is one `implementer`, then one `task-reviewer` with the task text, the design, the diff range and the corpus path.

**Board** (after approval): one sub-issue per task, Status Ready, Step `S5g`, Repos set, blocked-by as above. S3, T4, T8 and D1 go under #142, the rest under #141.

---

### Task T0: Rulings (telescope, PR 0)

**Files:** `docs/rulings.md`; the design and this plan are on the branch already.

- [ ] Add one entry per line of §5, in its order, in the log's format:

  | IDs            | §5 lines                                                       |
  | -------------- | -------------------------------------------------------------- |
  | RULING-028–036 | "Attacks and proficiency", first to last                       |
  | RULING-037–043 | "Armor and hands", first to last                               |
  | RULING-044–056 | "Bulk and cost", first to last                                 |
  | RULING-057–060 | "Gear and the build", its four lines that don't amend an entry |

  `Status` is the one §5 names, else `rules-silent` when no page answers the question and `ambiguous` when one can be read two ways. `Decided by` is the user for what §"Context" or §6 lists as the user's decision, else `recorded default`. `Evidence searched` names the online check, whose URLs and access date the log's header gives, only where §6 records that the question was looked up there; a recorded default without it says "no answer in the errata or FAQ". It also says what the Pathfinder Remaster check found and whether that supports, contradicts or doesn't settle the ruling, paraphrased; the header names the entries with no result and the Starfinder-only ones that weren't searched. `Implemented in` names the IDs in the table above.

- [ ] Amend RULING-012 (covers buying; filters that name a rarity still limit picks) and RULING-021 (`WHILE_HELD` added; `WHILE_EQUIPPED` covers implanted items and is narrowed to any other state by a `GEAR` term in `when`; what `elsewhere` does).
- [ ] `bun run test tests/rulings.test.ts && bun run lint && bun scripts/repo-guard.mjs` pass; run `legal-check` on the entries. Commit `docs: rulings for gear and inventory`. Show the user PR 0's description.

### Task S1: Schema — matches, selectors, slots and areas

**Files:** Create `proto/sf2e/v1/match.proto` (imports only `validate`, `annotation`, `common`). Modify `selector.proto`, `docs/specs/data-model.md`, `docs/model.md`, `test/model.test.ts`, `test/fixtures/{valid,invalid}/match/`, `gen/`.

**Produces** (numbers in the order listed, from 1, unless given):

- `enum WeaponRange { MELEE, RANGED }`; `enum TraitMode { ANY, ALL }` (unset = ANY; `TraitsMatch` can't move here, because `buf breaking` checks files); `enum ItemKind { WEAPON, ARMOR, SHIELD, AUGMENTATION, UPGRADE, CONTAINER, OTHER }`; `enum SlotKind { UPGRADE, CHARM, WEAPON_MOUNT, SHIELD_MOUNT, STORAGE, POTENCY_CRYSTAL, STRIKING_CRYSTAL, ORBITAL_CRYSTAL, STONE }`; `enum AreaShape { BURST, CONE, LINE }`; `enum AreaSave { REFLEX, FORTITUDE, WILL, NONE }` (unset = Reflex).
- `WeaponMatch { categories, include_unarmed, traits (Trait), traits_match (TraitMode), range, hands, group_ids, damage_type_ids, item_ids, from_choice, host (bool) }`.
- `ArmorMatch { categories, traits, traits_match, item_ids, removable (bool) }`.
- `ItemMatch { kinds, installs_on (ItemKind), weapon (repeated WeaponMatch), armor (repeated ArmorMatch), traits, traits_match, item_ids, grades, max_level (int32), min_bulk, max_bulk, max_price (int32 credits), level_at_most_character, level_at_most_host, grade_at_most_host, has_installed_ids, host }`.
- `Slot { id, kind, count, accepts (repeated ItemMatch), capacity_bulk, ignored_bulk, max_items, bulk_included, wield_hands, occupant_traits (Trait), stands_for (ItemKind) }`; `id` and `kind` required; unset `count` = 1.
- `AreaStats { shape, size, size_from_reach, save, actions }`; `shape` required; a burst sets `size` or `size_from_reach`.
- `Selector.weapon = 3`, `Selector.armor = 4`; `SelectorTarget` 22 `STARTING_WEALTH`, 23 `BULK_LIMIT`, 24 `CONTAINER_IGNORED_BULK`, 25 `AUGMENTATION_LIMIT`, 26 `AREA_DC`.

- [ ] Requirements: MODEL-051, 052, 056 and the area half of 053, from §2.1, §2.2 and §2.3. `docs/model.md` says which kinds an item has: each its stats imply, `AUGMENTATION` by its flag, `UPGRADE` when `installs_into` names any kind but storage or a mount, `CONTAINER` with a `STORAGE` slot, else `OTHER`.
- [ ] Failing tests. Valid: a ranged analog simple-or-martial proficiency; an armor match by item; `BULK_LIMIT` with key `encumbered`; `AREA_DC` with a weapon match; every `SlotKind`. Invalid, exactly one violation each: `key` with `weapon`; `weapon` with `armor`; `weapon` on `SKILL`; `armor` on `WEAPON_PROFICIENCY`; `include_unarmed` with `categories`; `BULK_LIMIT` key `heavy`; a slot without `kind`; a burst with neither `size` nor `size_from_reach`.
- [ ] Implement; `selectorProblems` in `test/model.test.ts` accepts `weapon` or `armor` for `key`. Run `bun run generate && bun run lint && bun run breaking && bun run typecheck && bun run test && bun run spec:check`. Commit `feat: weapon, armor and item matches, slots and areas`.

### Task S2: Schema — items

**Files:** `item.proto` (now imports `effect`, `match`, `predicate`), `common.proto`, specs, `docs/model.md`, tests, fixtures, `gen/`.

**Produces:**

- `WeaponStats`: `modes = 9` (`WeaponMode { id, label, damage, group_id, range, traits, area, when, magazine, expend }`), `area = 10`, `launches = 11` (`Launches { items (ItemMatch), actions }`).
- `ItemVariant`: `weapon = 4`, `armor = 5`, `shield = 6`, `bulk = 7`, `effects = 8`, `slots = 9`, `built_in = 10`, `traits = 11` (`Trait`); the last four are repeated, and each replaces the item's whole list.
- `ArmorStats`: `allowed_beside = 9` (`ArmorMatch`), `exclusive = 10`. `ShieldStats`: `speed_penalty = 5`, `cover_ac_bonus = 6`. `Price.not_for_sale = 3`.
- `ItemBody`: `slots = 10`, `installs_into = 11` (`SlotKind`), `install_host = 12` (`ItemMatch`), `exclusive_groups = 13`, `upgrades_apply_to = 14` (repeated `WeaponMatch`; any match counts), `built_in = 15` (`BuiltIn { id, item_id, grade, presets }`), `augmentation = 16`, `implant_exemption = 17` (`ImplantExemption { when, copies, grades }`), `light_when_not_worn = 18`, `unit_size = 19`, `base_item_id = 20`, `base_grade = 21`, `strike_when = 22`. All lists are repeated.

- [ ] Requirements: the rest of MODEL-053, then 054 and 055, from §2.2, with the trait value forms table in `docs/model.md`.
- [ ] Failing tests. Valid: a two-mode weapon; a weapon with one area mode, gated by `when`, and one Strike mode with its own range; a grenade with `area` and grades that replace its damage; a launcher; natural armor with `allowed_beside`; a container of capacity 4 that ignores 2; a briefcase mount with `wield_hands` 1; a shield with a built-in weapon; a shield without `hp`, implanted or not; grades with their own slots, built-in parts and traits. Invalid, one violation each: two slots with one id, in an item or a grade; two modes with one id; `not_for_sale` with credits; `allowed_beside` without `exclusive`; a built-in part without `item_id`; a shield with an `UPGRADE` slot, its own or a grade's; `upgrade_slots` 1 in the weapon or armor stats of an item with a shield, its own or a grade's; two variants of one grade.
- [ ] Implement and run S1's checks. Commit `feat: weapon modes, graded stats, slots and built-in parts on items`.

### Task S3: Schema — grants, `ModifyItem`, character effects, loadout terms

**Files:** `effect.proto`, `bodies.proto`, `predicate.proto`, `expr.proto`, specs, `docs/model.md`, tests, fixtures, `gen/`.

**Produces:**

- `enum ItemState { WORN, HELD, WIELDED, CARRIED, IMPLANTED, ELSEWHERE }` in `match.proto`; `enum ItemCharge { FREE, FREE_FIRST_INSTANCE }`.
- `GrantEntity`: `state = 5`, `grade = 6`, `invested = 7`, `place = 8` (`GrantPlace { oneof host { bool body = 1; string item_id = 2 } string slot = 3 }`; `item_id` names any item the character is granted; beside `place`, `state` is unset, `WIELDED` or `CARRIED`), `separate = 9`, `implant_exempt = 10`, `charge = 11`, `weapon_config = 12` (`WeaponConfig { damage_type_choice, group_choice, traits_choice }`).
- `ChoiceFilter`: `item = 9`, `owned = 10`, `min_rank = 11`. `ChoiceOption.trait = 5`.
- `Effect.kind`: `grant_slot = 27` (`GrantSlot { slot, oneof target { bool body, bool worn_armor, ItemMatch items } }`), `modify_item = 28`, `weapon_familiarity = 29`, `armor_familiarity = 30`, `mirror_proficiency = 31` (`{ from, to, min_rank, class_features_only }`), `grant_hands = 32` (`{ oneof amount { int32 add, int32 set } Bulk max_bulk, bool hold_only }`), `set_size = 33` (`{ oneof to { Size size, int32 steps } Size limit }`), `armor_strength = 34` (`{ penalty_alternatives, bonus, reduce_worn_bulk }`).
- `ModifyItem { items (required), remove_traits, add_traits, traits_choice, die, die_steps, dice, damage_type_id, group_id, range_bonus, extra_damage (ExtraDamage { dice, die, value (Expr), damage_type_id, persistent }), armor (ArmorChange { category, ac_bonus_increase, dex_cap, check_penalty, speed_penalty, strength_requirement }), shield (ShieldChange { cover_ac_bonus }), bulk, grade, ignore_kickback_penalty, allow_area_strike, full_range_auto_fire, area, strike_when }`.
- `AncestryBody.hands = 7`; `ProgressionBody`: `implant_limit = 10`, `invested_limit = 11`, `unarmed_attack_ids = 12`; `VariantBody.removes_item_bonuses = 1`.
- `ACTIVATION_WHILE_HELD = 6`; the annotation of `ACTIVATION_WHILE_EQUIPPED` lists `implanted`; `TermKind`: `GEAR = 16`, `SIZE = 17`; `Term.items = 7`, `Term.states = 8`, `Term.size = 9` with `choice_id` reused; `Ref.choice_id` names the weapon a `TRACKING` ref reads outside an attack; `RefKind`: `FREE_HANDS = 8`, `HANDS = 9`, `WEAPON_DICE = 10`, `TRACKING = 11`, `RESILIENCE = 12`.

- [ ] Requirements MODEL-057 to 062 from §2.4–2.7, with an authoring example in `docs/model.md` per row of §2.5's table and for a configured solar-style weapon.
- [ ] Failing tests. Valid: one fixture per row of §2.5's table and per bullet of §2.6 and §2.7. Invalid, one violation each: `ModifyItem` without `items`; `ModifyItem` with `grade` whose match sets `host`, `level_at_most_host`, `grade_at_most_host` or `has_installed_ids` (four cases); `die` with `die_steps`; `GrantSlot` without a target; `GrantEntity` with `place` and `state` worn; `owned` with a kind other than item; `from_choice` inside `ChoiceFilter.item`; a `GEAR` term without `items`.
- [ ] Implement and run S1's checks. Commit `feat: item grants, ModifyItem, character gear effects and loadout terms`.

### Task S4: Schema — closure, bundle, release (PR A)

**Files:** `test/model.test.ts`, `docs/model.md`, `docs/specs/data-model.md`, `test/fixtures/valid/l1-gear/bundle.yaml`, `CHANGELOG.md`, `package.json`, `README.md`, `docs/versioning.md`.

- [ ] Closure (MODEL-001, 018): published keys gain `groupIds`, `damageTypeIds`, `itemIds`, `itemId`, `hasInstalledIds`, `baseItemId`, `unarmedAttackIds`; local ids gain `fromChoice`, `damageTypeChoice`, `groupChoice`, `traitsChoice`. Trait lists of the new messages are in the closure through `Trait.name`. Test: each new key with a dangling id gives one closure error naming it.
- [ ] `l1-gear` bundle (MODEL-063): a fist, a pistol, light armor with one upgrade slot, a container, an armor upgrade with two grades whose effects each need it `worn` at that grade, a shield, a grenade, a launcher, a configured granted weapon, natural armor. Every reference resolves inside it.
- [ ] Version 0.10.0, the changelog entry and the pin examples in `README.md` and `docs/versioning.md`. All of S1's checks and `bun run release:check` pass. Run the `spec-gap-audit` skill, compact the touched specs, then the pre-PR review loop. Show the user PR A's description. After the merge, confirm the release and its tag.

### Task T1: Telescope pin (PR B)

**Files:** `packages/{ruleset,character,builder}/package.json`, `bun.lock`, `packages/ruleset/src/{catalog,refs,testing}.ts` and tests, `docs/specs/ruleset.md`, `tests/upstream.test.ts` if its lock case needs the new pin.

- [ ] Failing tests. RULESET-001: accepts `0.9.0`, `0.9.7`, `0.10.0`, `0.10.3`; rejects `0.8.12` and `0.11.0` with ``is not `0.9.0` to `0.10.x` ``; the installed schema matches `^0\.10\.\d+$`. RULESET-009: `referenceFields()`, the local-id list and the trait-field list equal the schema's new sets; an item whose `WeaponMatch.item_ids` names a missing item is one `reference` gap.
- [ ] Pin `#v0.10.0` in the three files, `bun install`, set the newest schema in `catalog.ts`, extend `conventionRefs` only where a new field has no entity-id pattern. Full checks. Commit `build: pin sf2e-schema v0.10.0`. Audit, compaction, pre-PR review, then show the user PR B's description.

### Task D1: sf2e-data pin (PR C)

**Files:** `package.json`, `bun.lock`, `tools/{presence,refs,validate}.ts`, `tools/test/{presence,refs,validate}.test.ts`, `docs/specs/data-pipeline.md`, the v0.9.0 mentions in `CLAUDE.md`, `README.md`, `sources/README.md`.

- [ ] Failing tests. DATA-020: the table matches v0.10.0. DATA-011: one unknown-id error for each key S4 adds, and for `GrantEntity.place.itemId`; a `trait` message (`ChoiceOption.trait`) is read as `trait.<name>`. DATA-013: each `*_choice` field, `WeaponMatch.fromChoice` and a `GEAR` term's `choiceId` must name a `ChoiceSet` of the same entity. DATA-003 and DATA-015: `weapon` or `armor` stands in for `key`; item-only grant fields on an entity that isn't an item are one error; a slot id twice in the item's list, or twice in one variant's, is one error, and one slot id in two grades passes; an item that goes into any slot but `STORAGE`, `WEAPON_MOUNT` or `SHIELD_MOUNT` without `installs_into` is one error; a `GrantSlot` that adds an `UPGRADE` slot to a shield is one error. Both check each variant's `effects` as its own scope, so one choice id in two variants passes and twice in one variant fails.
- [ ] Implement; `bun run typecheck && bun run test && bun run validate && bun run validate:fixtures && bun run attribution:check && bun run spec:check && bun run lint`. Commit `build: pin sf2e-schema v0.10.0`. Audit, compaction, pre-PR review, then show the user PR C's description.

### Task T2: Character format 3

**Files:** `packages/character/src/{types,schema,validate,read,canonical,history,create,index}.ts` and tests, `docs/specs/character.md`, `apps/web/src/lib/{character-fixtures,character-yaml.test,character-store.test}.ts`. In `packages/builder`, only what the new types need to compile: `test/fixtures/index.ts` (the four keys) and `pickKey` in `src/slots.ts` (`owned:<id>`).

**Produces:**

```ts
export const CURRENT_FORMAT = 3;
export type ItemState =
  "worn" | "held" | "wielded" | "carried" | "implanted" | "elsewhere";
export type Acquired = "bought" | "found";
export interface Material {
  readonly id: string;
  readonly grade: "low" | "standard" | "high";
}
export interface CustomItem {
  readonly name: string;
  readonly bulk?: number | "L";
  readonly price?: number;
  readonly installsInto?: readonly string[];
  readonly note?: string;
}
export interface InventoryEntry {
  readonly id: string;
  readonly item?: string;
  readonly custom?: CustomItem;
  readonly quantity?: number;
  readonly state?: ItemState; // required without `in` and with `in: none`
  readonly invested?: boolean;
  readonly in?: string;
  readonly slot?: string;
  readonly grade?: string;
  readonly size?: string;
  readonly material?: Material;
  readonly shoddy?: boolean;
  readonly acquired?: Acquired;
  readonly choices?: readonly Choice[];
}
export interface GrantedGearEntry {
  readonly of: string;
  readonly state?: ItemState;
  readonly invested?: boolean;
  readonly in?: string;
  readonly slot?: string;
  readonly item?: string;
  readonly grade?: string;
  readonly material?: Material;
  readonly acquired?: Acquired;
  readonly choices?: readonly Choice[];
}
export interface CreditEntry {
  readonly amount: number;
  readonly note: string;
}
// CharacterFile gains: inventory, grantedGear, credits (readonly lists) and hands: number | undefined, all required keys.
// Pick gains: { readonly owned: string }
export function validateV3(doc: unknown): {
  file?: CharacterFile;
  problems: Problem[];
};
```

Bounds the design leaves open: `custom.name` and `credits.note` 1–200 characters, `custom.note` up to 5,000 (multi-line), `custom.bulk` an integer 0–100, `custom.price` 0–10,000,000, `credits.amount` ±10,000,000. An address is an inventory id, `granted:<entity id>` with an optional `@<via>`, or either followed by `+<part id>`.

- [ ] Requirements CHAR-013 to 015 and the amendments §3 lists.
- [ ] Failing tests. A document with every key round-trips byte for byte; `recordChanges` and `trimHistory` keep all four keys; format 1 and 2 documents read as format 3 with empty gear. One problem each, with exact path and message: a repeated `id`; ids `body`, `none`, `granted`, `companion`; both `item` and `custom`; neither; quantity 0 and 10,001; `state: invested`; no `state` without `in`, and beside `in: none`; `in: "granted:"`; `slot: "Bad"`; unknown `grade`, `size`, material grade; `acquired: stolen`; unknown custom key; `bulk: 1.5`; a repeated `of`; `of` naming an inventory id; `amount: 1.5`; `hands: 21`; `{ owned: "x", option: "y" }`; `{ owned }` in formats 1 and 2. `in: body` without `state`, `in: ghost`, `in: companion:rex` and an unknown `installsInto` slug read without a problem.
- [ ] Implement with `PICK_KINDS` per format and a 2 → 3 step that changes only `format`. Move the web fixtures to format 3; the store's newer-format test uses 4. Commit `feat: character format 3 with inventory, granted gear, credits and hands`.

### Task T3: Match-keyed proficiency

**Files:** Create `packages/builder/src/{match,training}.ts` and tests. Modify `graph.ts`, `keys.ts`, `predicate.ts`, `state.ts`, `stats.ts`, `docs/specs/builder.md`.

**Produces:**

```ts
// match.ts — pure, on base or effective stats alike
export interface ItemView {
  readonly itemId: string;
  readonly baseItemId?: string;
  readonly body: ItemBody;
  readonly traits: readonly Trait[];
  readonly level: number;
  readonly grade?: ItemGrade; // unset: the item has no grade
  readonly installedIds: readonly string[];
}
export interface AttackView {
  readonly item: ItemView;
  readonly category: WeaponCategory;
  readonly groupId: string;
  readonly damageTypeId: string;
  readonly traits: readonly Trait[];
  readonly range: "melee" | "ranged";
  readonly hands: number;
}
export interface MatchContext {
  readonly characterLevel: number;
  readonly host?: ItemView;
  readonly self?: boolean;
  readonly picks?: (choiceId: string) => readonly string[];
}
export function weaponMatches(
  m: WeaponMatch,
  a: AttackView,
  ctx: MatchContext,
): boolean;
export function armorMatches(m: ArmorMatch, i: ItemView): boolean;
export function itemMatches(
  m: ItemMatch,
  i: ItemView,
  ctx: MatchContext,
): boolean;
export function itemKinds(body: ItemBody): ReadonlySet<ItemKind>;
// training.ts
export interface GearTraining {
  readonly target: "weapon" | "armor";
  readonly match: WeaponMatch | ArmorMatch;
  readonly rank: number;
  readonly source: string;
  readonly order: number;
}
export function weaponRank(
  state: State,
  a: AttackView,
  before?: number,
): { rank: number; source?: string };
export function armorRank(
  state: State,
  armor: ItemView | undefined,
  before?: number,
): { rank: number; source?: string };
export function covers(
  t: GearTraining,
  term: WeaponMatch | ArmorMatch,
): boolean;
// State gains optional gearTrainings, weaponFamiliarity, armorFamiliarity, mirrors, each entry with source and order.
```

- [ ] BUILD-031 (familiarity, professional, mirrors) and BUILD-024, 020 amended, from §4 "Proficiency" and §2.1.
- [ ] Failing tests. A `key` grant and the same `{ categories }` grant give one rank. A ranged-analog martial training covers an analog martial pistol and a thrown analog weapon's thrown Strike, not its melee one, nor a tech pistol. Empty `categories` leaves out unarmed unless `include_unarmed`. `item_ids` matches through `base_item_id`. An advanced weapon with familiarity uses the martial rank; with `professional` too, still one step. Armor familiarity lowers medium to light the same way. `professional` never exceeds the skill's rank. A mirror lifts `to` once `from` reaches `min_rank`, ignores feats with `class_features_only`, and never chains. `PROFICIENCY_AT_LEAST { categories: [MARTIAL] }` is met by a training on categories alone and not by one that also sets traits; a term that sets traits is one `data` problem and false. `{ item_ids }` naming an advanced tech gun is met by a training in advanced guns, and `{ categories: [ADVANCED] }` isn't. Training granted after the reader's `order` isn't seen. Unarmored AC is unchanged.
- [ ] Implement; `stats.ts` reads AC proficiency through `armorRank(state, undefined)`. Commit `feat(builder): match-keyed weapon and armor proficiency`.

### Task T4: Size and hands totals

**Files:** Create `body.ts` and test. Modify `graph.ts`, `slots.ts`, `state.ts`, `predicate.ts`, `expr.ts`, `pipeline.ts` (`size` from the state), `docs/specs/builder.md`.

**Produces:**

```ts
export interface HandPart {
  readonly value: number;
  readonly source: string;
  readonly order: number;
  readonly maxBulk?: Bulk;
  readonly holdOnly: boolean;
}
export function sizeAt(state: State, before?: number): Size;
export function handsAt(
  state: State,
  before?: number,
): { total: number; parts: readonly HandPart[] };
// State gains optional `sizes` ({ size, source, order }) and `hands` (HandPart). REF_KIND_HANDS and TERM_KIND_SIZE read these.
```

- [ ] BUILD-032 and BUILD-020, 026, 027 amended, from §2.6 and §2.7.
- [ ] Failing tests. No `hands` on the ancestry = 2; explicit 0 = 0; `add` 2 = 4; `add` −1 = 1; `set` 6 replaces what came before it. Size: the last `SetSize` wins; `steps` −1 from Medium = Small; a Tiny ancestry with `steps` −1 and limit Small stays Tiny. A "three or more hands" prerequisite passes with 4 and fails with 2. A passive effect reads size from before its own order.
- [ ] Implement. Commit `feat(builder): size and hands from the graph`.

### Task T5: Collect owned items

**Files:** Create `owned.ts` and test. Modify `graph.ts` and `slots.ts` (progression attacks; skipped originals), `types.ts` (problem kinds, `BuildProblem.item`), `problems.ts` (sorting), `docs/specs/builder.md`.

**Produces:**

```ts
export type Address = string;
export interface OwnedItem {
  readonly address: Address;
  readonly origin: "inventory" | "granted" | "built-in";
  readonly entity?: Entity;
  readonly custom?: CustomItem;
  readonly body?: ItemBody; // its grade's replacements applied; on a granted item `ModifyItem.grade` replaces statistics only (design §1)
  readonly effects: readonly Effect[];
  readonly viaGraph: boolean; // true: the graph applied its passive effects
  readonly state?: ItemState; // unset: the place gives it (T6)
  readonly invested: boolean;
  readonly quantity: number;
  readonly shoddy: boolean;
  readonly grade?: ItemGrade; // unset: the item has no grade
  readonly size: Size;
  readonly notComputed: boolean;
  readonly in?: string;
  readonly slot?: string;
  readonly grantor?: Owner;
  readonly charge: ItemCharge;
  readonly implantExempt: boolean;
  readonly original?: { readonly entity: Entity; readonly grade?: ItemGrade }; // before a grantedGear upgrade
  readonly weaponConfig?: WeaponConfig;
  readonly acquired: Acquired;
  readonly presets: readonly ChoicePreset[]; // from the grant or the built-in part; empty once the item is replaced
  readonly choices: readonly Choice[];
}
export function collectOwned(
  file: CharacterFile,
  state: State,
): { items: readonly OwnedItem[]; problems: readonly BuildProblem[] };
export function skippedOriginals(
  file: CharacterFile,
): (itemId: string, owner: Owner) => boolean; // §1, last paragraph
```

`ProblemKind` gains the thirteen kinds of §4. `BuildProblem` gains `readonly item?: Address`, part of the key `sortProblems` removes repeats by; ties keep inventory order.

- [ ] BUILD-033 and BUILD-002 amended, from §1.
- [ ] Failing tests. The progression's fist is owned as `granted:<id>`, in state `wielded` with no hand taken. An item with no grade set has the lowest grade its `variants` lists, also when `base_grade` is set; without `variants`, a tactical `base_grade` makes it tactical; without either, a weapon, an armor and a shield are each commercial, and anything else has no grade. One claw from two grants is one item; with `separate`, two, the second `granted:<id>@<via>`; two configurations, two. A built-in part is `<host>+<id>`. A missing item entity is one `data` problem, and the rest still computes. `grantedGear.of` naming nothing is one `orphaned-pick`, also when its feat was refused. `grantedGear.item` keeps the address, takes the new item's effects, and drops the old one's from the graph; a tactical grade with its own `effects` does the same; one without keeps the original's. A feat's `ModifyItem.grade` is settled here, before placement: a bought item takes the new grade's statistics, `effects`, `slots`, `built_in` and `traits`; a granted item takes only its statistics and keeps the four lists of the grade in the grant or the file. The file's `grantedGear` grade wins over it. A granted item with neither a place nor a `state` that is no augmentation, armor or unarmed attack is `carried`. A grant's and a built-in part's presets are carried, and dropped when `grantedGear.item` replaces the item. `companion:rex` gives `not-computed`, once for each entry placed on it. A grade with its own `built_in` gives its part, and the item's isn't collected. A grade without printed stats, and a `material`, give one `not-computed` each and the base numbers.
- [ ] Implement. Commit `feat(builder): collect owned items`.

### Task T6: Placement

**Files:** Create `place.ts`, `bulk-size.ts` and tests; `docs/specs/builder.md`.

**Produces:**

```ts
export interface PlacedItem extends OwnedItem {
  readonly effectiveState: ItemState;
  readonly placed: boolean; // false: bad-placement
  readonly host?: Address | "body";
  readonly hostSlot?: Slot;
  readonly slots: readonly {
    readonly slot: Slot;
    readonly occupants: readonly Address[];
  }[];
}
export function placeOwned(
  items: readonly OwnedItem[],
  state: State,
  sources: readonly ModifierSource[],
): {
  items: readonly PlacedItem[];
  hands: readonly HandPart[]; // those stage 2 adds to handsAt(state)
  problems: readonly BuildProblem[];
};
export function wornArmor(items: readonly PlacedItem[]): {
  armor?: PlacedItem;
  beside: readonly PlacedItem[];
  problems: readonly BuildProblem[];
};
// bulk-size.ts — integers in tenths of a Bulk: light 1, ½ is 5
export type BulkClass =
  | { readonly kind: "value"; readonly tenths: number }
  | { readonly kind: "light" }
  | { readonly kind: "negligible" };
export function bulkMadeFor(bulk: Bulk | undefined, size: Size): BulkClass; // §4 Bulk, step 1
export function countedBy(bulk: BulkClass, creature: Size): BulkClass; // step 2; a light item for Tiny is a value of 5 tenths
export function limitFactor(size: Size): number; // 0.5, 1, 1, 2, 4, 8
export function partOfBody(item: OwnedItem): boolean; // negligible unarmed attack, implant or unremovable armor: no Bulk
```

- [ ] BUILD-034 from §1 stage 2, §2.3 and §4 "Placement", with the state each place gives: in a body slot other than `STORAGE`, an augmentation is `implanted`, a weapon `wielded` and anything else `worn`.
- [ ] Failing tests for size: every cell of both tables in §4, and a 3-Bulk item made for Tiny = 1. Capacity: a backpack of 4 made for Large takes 89 one-Bulk items made for Medium and refuses the 90th; a Tiny character's body slot of 2 Bulk takes a 2-Bulk item.
- [ ] Failing tests for placement; each refusal is one `bad-placement`. Kind not in `installs_into`; host failing `install_host`; item failing `accepts`; count full; capacity full, also through an inner container; a second charm; a second item of an exclusive group; two slots that fit and no `slot` named; a missing host; A in B in A (two problems); an upgrade in a shield. These are placed: a 50-deep chain; an item in a slot that a later entry grants; an armor upgrade in a body slot that stands for armor; a crystal in an orbital slot of a placed potency crystal; a handwrap upgrade checked as a melee weapon of the brawling group with light Bulk, also one that asks for `hands` 1, which the fist's entry gives; contents of an extradimensional slot that would overfill the outer container. Two full backpacks (4 Bulk, ignoring 2) don't fit in a third, for a Large character or with `CONTAINER_IGNORED_BULK` +2 either. A mount that accepts ranged weapons refuses a thrown melee weapon. Handwraps refuse an upgrade for ranged weapons, also when the unarmed attack is ranged. An upgrade whose `install_host` asks for a trait that only a `ModifyItem` adds is refused. `grade_at_most_host` takes an item of the host's grade and refuses one of a higher grade, an item with no grade, and any item when the host has no grade. A modular fire-or-cold weapon takes both a fire-only and a cold-only upgrade. Reversing unrelated entries changes nothing. `in` with `worn` or `implanted` is one `bad-state`; so are `implanted` on a non-augmentation, a Medium character wearing Large armor, and a Tiny character wielding a Medium weapon. A deployed briefcase weapon is `wielded` when its host is held and `carried` when the host is carried. A weapon in a body weapon mount is `wielded` when its entry says `carried`. An armor upgrade in a body slot that stands for armor is `worn`. An augmentation with `in: body` and no `state` is `implanted` without a problem. A grant with `place`, and a `grantedGear` entry with `in`, take the place's state when they give none; `GrantPlace.item_id` with two such granted items takes the first. A grade's slots replace the item's: a tactical null space chamber takes 50 Bulk. After a grade change an item whose slot id the new grade has stays, and one whose slot it lacks is one `bad-placement`; so is one whose host `grantedGear.item` replaces with an item that lacks the slot. `elsewhere` covers everything inside.
- [ ] Failing tests for `wornArmor`: granted natural armor wins; a second is one `two-armors`; one that `allowed_beside` matches is in `beside` without a problem.
- [ ] Implement rounds as §1 says. Commit `feat(builder): place owned items`.

### Task T7: Item options, owned picks, per-item choices

**Files:** Create `item-choices.ts` and test. Modify `slots-choice.ts`, `legality.ts`, `graph.ts` and tests, `docs/specs/builder.md`.

**Produces:**

```ts
export function itemChoices(
  item: OwnedItem,
  state: State,
): {
  choices: readonly OpenChoice[];
  picks: ReadonlyMap<string, readonly Pick[]>;
  problems: readonly BuildProblem[];
};
// Picks are keyed by ownerChoiceKey({ entityId: item.entity.id, via: item.address }, choiceId), so evalExpr and evaluate read them.
```

- [ ] BUILD-035 and BUILD-016, 017 amended, from §1, §2.4 and §4 "Choices with no legal option".
- [ ] Failing tests. An `item: { weapon: [{ categories: [MARTIAL] }] }` filter lists martial items only, and one with a second match lists the items that either fits. `min_rank` trained lists only weapons the character is trained in. An `owned` filter lists matching entries as `{ owned }`; a deleted entry's pick is one `orphaned-pick`, a non-matching one an `illegal-pick`, and one in a choice without `owned` an `illegal-pick`. Trait options round-trip. A choice with no legal option is complete; one waiting on `matchesChoice` is not. Two copies of one item keep separate picks. A preset answers its choice, and a pick for that choice is one `illegal-pick`. A pick for an item choice that doesn't exist is one `orphaned-pick`. `from_choice` reads an item pick by item and an owned pick by address.
- [ ] Implement. Commit `feat(builder): item and owned choices`.

### Task T8: Effective items

**Files:** Create `effective.ts`, `loadout.ts` and tests. Modify `predicate.ts`, `expr.ts`, `pipeline.ts` and tests, `docs/specs/builder.md`.

**Produces:**

```ts
// loadout.ts
export interface Loadout {
  readonly items: readonly PlacedItem[];
  readonly hands: number; // the total: the file's `hands`, else the sum of the parts
  readonly handParts: readonly HandPart[]; // the graph's and stage 2's
  readonly freeHands: number;
  readonly armor?: PlacedItem;
}
export function loadoutOf(
  items: readonly PlacedItem[],
  handParts: readonly HandPart[],
  fileHands?: number,
): Loadout;
export interface EvalContext {
  readonly loadout?: Loadout;
  readonly attack?: AttackView;
  readonly weaponDice?: number;
}
// evaluate(p, state, before, owner, ctx?: EvalContext); evalExpr(e, state, owner, counting?: string, ctx?: EvalContext)
// ModifierSource gains `when?: Predicate`, `order?: number` and `item?: Address`, so an attack can evaluate it again.
// effective.ts
export interface EffectiveMode {
  readonly id?: string; // one entry per mode and kind of Strike
  readonly kind: "melee" | "ranged" | "thrown";
  readonly area?: AreaStats; // the mode's own area attack, without a Strike unless allowsAreaStrike
  readonly areas: readonly AddedArea[]; // from ModifyItem
  readonly truth: Truth; // of the mode's `when`; a false one is left out
  readonly label: string;
  readonly extraDamage: readonly (ExtraDamage & {
    readonly source: string;
    readonly effectId: string;
    readonly truth: Truth;
  })[];
  readonly ignoresKickback: boolean;
  readonly allowsAreaStrike: boolean;
  readonly fullRangeAutoFire: boolean;
  readonly damage?: WeaponDamage;
  readonly groupId: string;
  readonly range?: number;
  readonly traits: readonly Trait[];
}
export interface AddedArea {
  readonly area: AreaStats;
  readonly from: string;
}
export interface EffectiveItem {
  readonly placed: PlacedItem;
  readonly body: ItemBody;
  readonly traits: readonly Trait[];
  readonly modes: readonly EffectiveMode[]; // at least one for a weapon
  readonly strikeWhen: readonly Predicate[];
  readonly notes: readonly string[];
  readonly view: ItemView;
}
export function effectiveItems(
  items: readonly PlacedItem[],
  modifiers: readonly ModifierSource[],
  state: State,
  loadout: Loadout,
): {
  items: ReadonlyMap<Address, EffectiveItem>;
  problems: readonly BuildProblem[];
};
```

- [ ] BUILD-036, and BUILD-020 amended, from §1 stage 3, §2.5 and §2.7.
- [ ] Failing tests for the loadout. Free hands: 2 hands and a wielded one-handed weapon = 1; a fist alone, with `hands` 1 in its entry, leaves 2, and with two wielded one-handed weapons 0; with a bought item that grants 2 hands, 3. A `GEAR` term is true with a matching item in a listed state and false without one; as a prerequisite it is situational. `TRACKING` and `RESILIENCE` are 0 at the lowest grade; a `TRACKING` ref with `choice_id` reads the weapon picked there, outside an attack too; `WEAPON_DICE` reads the attack's dice.
- [ ] Failing tests for items: one per row of §2.5's table except `grade` (T5), with its numbers. A `ModifyItem` behind a `GEAR` term applies when the term is true and not when it is false. A trait for ranged analog weapons reaches a thrown weapon's thrown entry only; one for electricity reaches only that mode. Extra damage for ranged Strikes is on a thrown weapon's thrown entry and not its melee one. Two effects with `die_steps` 1 turn d6 into d8; `die` 8 turns d4 into d8. With every mode's `when` false, the base statistics give one entry. Order: a second `ModifyItem` matches the trait a first added; granted entities come before owned items. `die_steps` 1 turns d6 into d8 and stops at d12. `add_traits` keeps a present trait's value; the two armor-ace-style effects give bulwark armor the value 4 and other light, medium or heavy armor plain bulwark, and leave a flight suit and granted scales alone. A play-state `when` leaves the numbers, with a situational `extraDamage` and a note. A configured weapon takes its damage type, group and traits from its picks. Upgrades in an item with two `upgrades_apply_to` matches reach the items that either fits. A grade's traits replace the item's. `ac_bonus_increase` on armor of a higher grade adds to that grade's bonus, and two add up; two `range_bonus` add up; of two effects that set `dex_cap`, `dice` or `cover_ac_bonus`, the last in application order wins. An upgrade with `host` changes only its host.
- [ ] Implement. Commit `feat(builder): effective items`.

### Task T9: Activation, loadout terms and wiring

**Files:** Create `activate.ts` and tests, and the stage 5 stub files. Modify `build.ts`, `pipeline.ts`, `stats.ts`, `types.ts`, `index.ts`, `problems.ts` and tests, `docs/specs/builder.md`. Delete `equipment.ts` and its test.

**Produces:**

```ts
export const build: (file: CharacterFile, ruleset: Ruleset) => Build; // BuildOptions and EquipState are gone
export function activate(
  items: ReadonlyMap<Address, EffectiveItem>,
  state: State,
  loadout: Loadout,
): {
  sources: readonly ModifierSource[];
  itemTrainings: readonly Training[];
  gearTrainings: readonly GearTraining[];
  problems: readonly BuildProblem[];
};
export function computeStat(
  id: string,
  base: readonly Part[],
  sources: readonly ModifierSource[],
  state: State,
  reaches: (s: Selector) => boolean,
  own?: readonly ModifierLine[],
): Stat; // the one stacking path
export interface Gear {
  readonly file: CharacterFile;
  readonly items: ReadonlyMap<Address, EffectiveItem>;
  readonly state: State;
  readonly sources: readonly ModifierSource[];
  readonly loadout: Loadout;
} // what every stage 5 function takes
// types.ts declares ItemSummary, Wealth, HandsSheet, Limits, Strike, AreaAttack, BulkSheet as T10–T14 use them;
// Build gains items: readonly ItemSummary[]; Sheet gains wealth, hands, limits, strikes, areaAttacks, bulk.
```

Stage 5 stubs, each returning a neutral value and already called by `build`: `wealth(gear)`, `hands(gear)`, `limits(gear)`, `armorClass(gear)`, `strikes(gear)`, `areaAttacks(gear)`, `carriedBulk(gear)`. Each returns `{ value, problems }`; `armorClass` also returns synthetic `ModifierSource`s for penalties and the speed penalty, which `computeSheet` takes through `SheetExtras.armor`. The `armorClass` stub is today's unarmored AC, moved out of `stats.ts` with its `UNARMORED` case, and `computeSheet` takes `ac` from it. `UNARMORED` modifiers always apply in the stub, since no armor counts yet; T11 makes them depend on the armor's category. Once the sheet is complete, `build` calls `removedItemBonuses(sheet, state): { reliable: boolean; problems }` in `variants.ts`, a stub that returns true, and `sheet.reliable` needs both it and the existing check.

- [ ] BUILD-037, 038 and BUILD-001, 020, 029, 030 amended, from §1 stages 4 and 5, §2.7 and §4 "Output".
- [ ] Failing tests. `WHILE_HELD` applies held and wielded, `WHILE_WIELDED` only wielded, `WHILE_INVESTED` only invested, `WHILE_EQUIPPED` in every state but `elsewhere`, implanted included. An armor upgrade's effect behind a `GEAR` term with its own id, its grade and the state `worn` applies while its armor is worn and not while the armor is carried, and applies for an upgrade in a body slot that stands for armor. A bought item's skill training raises the sheet's rank, and a feat that needs it still fails. So does a granted, implanted augmentation's `WHILE_EQUIPPED` training in a Lore its choice names: the rank rises, and a feat that needs that Lore still fails. A granted item's passive effect counts once; removing the graph's skip makes the test fail. A feat's effect behind a `GEAR` term applies from stage 4 and leaves the graph. A prerequisite that reads a `GEAR` term, the armor category or free hands stands, flagged unverified (RULING-060). An expression error in an effect of an inventory item that is worn, such as a division by zero, is one `data` problem (BUILD-027). A grant on an inventory item is one `data` warning. A custom entry is one `custom-item` warning. `Build.items` lists each owned item with state, grade, slots with occupants, and open choices.
- [ ] Failing test for old files: for the starter character of `build.test.ts`, its format 1 document and a new format 2 copy of it, every stat of the new sheet equals the one recorded from `origin/main`, with no new problem.
- [ ] Implement; route `computeSheet` through `computeStat`; delete the hook. Every `ModifierSource` sets `order`, which becomes required here. Commit `feat(builder): owned-item stages replace the equipment hook`.

### Task T10: Credits, hands and limits

**Files:** `credits.ts`, `limits.ts`, `variants.ts` and tests; `docs/specs/builder.md`.

**Types:** `Wealth { budget, spent, left, upb, budgetParts: Part[], lines: { item: Address; credits: number }[] }`; `HandsSheet { total, used, parts: (Part & { maxBulk?: Bulk; holdOnly?: boolean })[] }`; `Limits { implants: { used, max: Stat }, invested: { used, max: number } }`.

- [ ] BUILD-039, 040 and BUILD-028 amended, from §4 "Credits", "Hands", "Limits" and "Variants".
- [ ] Failing tests for credits, budget 150 (a `STARTING_WEALTH` modifier of +50 makes it 200). A 30-credit pistol and 5 × 2-credit ammo: spent 40, left 110. `credits` +100 and −20: budget 230. Found: 0. A grade variant's price wins. Made for Huge ×4, Gargantuan ×8, Large ×1. Shoddy 25 → 12. A granted 100-credit item upgraded to a 180-credit one: 80; to a cheaper one: 0; `acquired: found`: 0. `FREE_FIRST_INSTANCE`: the first level-1 item free, the second charged. 151 spent is one `over-budget`; a `not_for_sale` price is one `not-for-sale`. `elsewhere` and `companion:` entries still cost.
- [ ] Failing tests for hands. Two one-handed wielded: 2 used, no problem; a third held: one `too-many-hands`; with four hands, none. Three wielded with four hands: one, since two wield. A fist and two wielded one-handed weapons: 0 free hands and no `too-many-hands`; a fist alone, with `hands` 1 in its entry: 2 free. A two-handed weapon wielded uses 2 and held uses 1. Free-hand weapons, compact shields and installed items use 0. A solar-style weapon uses 1, and 0 when `carried`. A briefcase held with its weapon deployed uses 2. `hands: 4` in the file replaces the computed 2. Hands granted by a bought item are a part of the breakdown, with their restriction. A hold-only hand takes the held light item first.
- [ ] Failing tests for limits and variants. Five non-exempt implants against 4: one `too-many-implants`; with `AUGMENTATION_LIMIT` +1, none; with `implant_exempt`, or an exemption whose `when`, `copies` and `grades` hold, none. Eleven invested against 10: one `too-many-invested`. An active variant with `removes_item_bonuses`: one `item-bonus-removed` and `reliable: false` with an item bonus on any stat or Strike of the sheet, nothing with armor's AC alone.
- [ ] Implement. Commit `feat(builder): credits, hands and gear limits`.

### Task T11: AC, penalties and shields

**Files:** `armor.ts` and test; `docs/specs/builder.md`.

- [ ] BUILD-041 and BUILD-021, 022, 025 amended, from §4 "AC".
- [ ] Failing tests. Light armor +1 with cap 3 and Dexterity +4, trained: 10 + 3 + 3 + 1 = 17. With an `UNARMORED` modifier of +1, Dexterity +3 and training in unarmored defense: 17 without armor, and 17 in a flight suit (unarmored category, +0, cap 5); in light armor the modifier doesn't apply. A flight suit over a Plated Vesk's scales (medium, +3, cap 1), trained in medium armor: 10 + 1 + 3 + 3 = 17, without the modifier. A suit of the unarmored category keeps its own penalties, with the rescue suit's numbers (TC p. 90: check −2, Speed −10, Strength +0, ponderous): at Strength −1, −2 on Athletics, 10 feet less Speed and −2 initiative, and the `UNARMORED` modifier still applies; at Strength +0, no check penalty, 5 feet less Speed and −1 initiative. An upgrade in the slot of a worn suit of the unarmored category (as on a Drifter's jacket, TC p. 90) works: its effect behind a `GEAR` term with the state `worn` applies, and not while the suit is carried. An `ac_bonus_increase` of 1 makes light armor +1 count as +2. A `shield` change raises the Take Cover line to +4. An item bonus to AC doesn't add to armor's. Strength below the threshold: check penalty on Athletics, none on Strikes or Perception; met: none, and the Speed penalty is 5 less. Speed never below 5. Flexible exempts Acrobatics and Athletics; noisy keeps Stealth when the threshold is met. A Constitution alternative meets the threshold for both penalties and ponderous; `bonus` 2 counts as Strength. Ponderous: −1 initiative; with an unmet −2 check penalty, −2. Bulwark with Dexterity +1: a situational +2 Reflex line; value 4: +3. Shoddy: −2 AC and a check penalty 2 worse. A shield held, implanted or installed in worn armor gives a situational line; a worn retractable one doesn't. A shield's Speed penalty applies while held and ignores Strength. The Take Cover line appears only with `cover_ac_bonus`. Breakdown lines use `item:<statistic>`.
- [ ] Implement `armorClass(gear)`. Commit `feat(builder): armor, penalties and shields`.

### Task T12: Strikes

**Files:** `attacks.ts`, `strikes.ts` and tests; `docs/specs/builder.md`.

**Produces:** `readyAttacks(gear: Gear): readonly ReadyAttack[]`, where `ReadyAttack { item: EffectiveItem; mode: EffectiveMode; view: AttackView; kind: "melee" | "ranged" | "thrown" }`; `Strike` as §4 defines it.

- [ ] BUILD-042 from §4 "Attacks" and "Predicates".
- [ ] Failing tests, Strength +3, Dexterity +2, trained, unless stated. Fist: attack 3 + 3 = 6, damage +3, MAP −4/−8. Finesse shows Dexterity only when higher. A ranged pistol: attack 5, no damage bonus. A thrown dagger gives a melee and a thrown Strike, both +3 damage; a ranged weapon with thrown gives one. Ranged unarmed adds no Strength; brutal attacks with Strength. Kickback: +1 damage; at Strength +1, −2 circumstance unless ignored. Volley: situational −2. Two-hand d10 sets `twoHandDie`. Shoddy −2. A two-mode weapon gives two Strikes with their own type and group; a mode with `area` gives none without `allow_area_strike`, and none with it when another mode already gives a Strike with the same damage. Extra dice keep their own type; a play-state one is situational. No Strike: a carried weapon, one in a `STORAGE` slot, one in a briefcase that isn't deployed, an unarmed attack whose `strike_when` is false, a weapon installed in an item that is only held. A Strike: a weapon installed in worn armor, a deployed briefcase weapon whose host is only held, a shield bash, a body-mounted weapon, a wielded shield's built-in weapon. `STRIKE_DAMAGE` on unarmed reaches only unarmed. A `when` on weapon group is true for that weapon and situational on Perception. Two copies of a pistol give two Strikes. A Large weapon wielded by a Medium character gives its Strike with the clumsy note.
- [ ] Implement. Commit `feat(builder): Strikes`.

### Task T13: Area attacks

**Files:** `area.ts` and test; `docs/specs/builder.md`.

- [ ] BUILD-043 from §4 "Attacks". `AreaAttack` as §4 defines it.
- [ ] Failing tests, class DC 17. A cone weapon: DC 17, Reflex, no Strike; with `allow_area_strike`, a Strike too. An unset size is the range increment for a cone or line. An automatic weapon with range 60: a Strike and a 30-foot cone, or 60 with `full_range_auto_fire`. A melee weapon with an added burst: no Strength in its damage, size its reach, 10 when reach has no value, 5 without reach. A weapon with an area mode and a Strike mode gives one area attack and one Strike, each with its own range. A melee weapon with a piercing thrown mode and a sonic mode, and an added burst: one piercing burst and one sonic, none for the thrown Strike and without its extra damage. Kickback adds 1 to area damage; a `STRIKE_DAMAGE` modifier adds nothing; an upgrade's extra dice count. `AREA_DC` +1 matching sweep: 18. A launcher with two owned grenades: two attacks with the grenade's save, shape, size and damage and the launcher's range and actions; with an added area, four, the added two with its shape and size, the grenade's save and damage and the launcher's actions; an added cone has its size and no launcher range, an added burst keeps the launcher's range; with no grenade, only a note. A grenade that is `elsewhere` gives none. A smoke grenade has no save and no damage. A tactical grenade uses its variant's damage. Shoddy: DC −2.
- [ ] Implement. Commit `feat(builder): area attacks`.

### Task T14: Bulk

**Files:** `bulk.ts` and test; `docs/specs/builder.md`.

**Types:** `BulkSheet { carried: number; encumbered: Stat; maximum: Stat; lines: { item: Address; bulk: number }[] }`. `carried` is a whole number; a line keeps its tenths. A slot's contents count as their sum in tenths less what it ignores, at least 0.

- [ ] BUILD-044 from §4 "Bulk".
- [ ] Failing tests, Medium, Strength +2, limits 7 and 12. 9 light = 0; 10 = 1; 19 = 1. A 2-Bulk item in a container that ignores 2 = 0; a third Bulk counts. `bulk_included` contents = 0. A 2-Bulk item in a slot with neither `ignored_bulk` nor `bulk_included`, on a host with no Bulk = 2. Armor carried +1, light armor carried = 1. `reduce_worn_bulk` with the threshold met: 2 → 1, 1 → 1, light stays light; met only through `bonus`: 2 → 1; met only by a Constitution alternative: 2 stays 2. A `CONTAINER_IGNORED_BULK` +1 makes it ignore 3. A container with `light_when_not_worn`: 0 worn, light carried. `unit_size` 10 × quantity 3 of a light item = 3. `elsewhere` = 0. Exactly 7 gives no problem, 8 one `encumbered`, 13 also one `over-maximum`.
- [ ] Failing tests for size. Large: limits 14 and 24, and with `BULK_LIMIT` +2, 18 and 28. Large with ten light items made for it: 1; with one 1-Bulk item made for it: 2. Tiny: limits 3 and 6; one 1-Bulk item made for it = 0, two = 1; two 3-Bulk items made for it = 2; one ½ and five negligible items = 1; a container that ignores 3, with 2 Bulk inside, = 1; with `CONTAINER_IGNORED_BULK` +1 on one that ignores 2, it ignores 1; ten negligible items made for it = 1. Large armor of 1 Bulk carried: (1 + 1) × 2 = 4. A Tiny character's fist and nine negligible items = 0; two 1-Bulk items and two light ones, all made for Medium = 3. A Medium character's backpack made for Large ignores 2 Bulk, a Large character's ignores 4, and 6 with `CONTAINER_IGNORED_BULK` +1. A 2-Bulk armor made for Tiny, carried by a Large character = 0.
- [ ] Failing test for load: 10,000 light items = 1,000 exactly; 500 entries nested 50 deep build within vitest's default timeout.
- [ ] Implement in integer tenths. Commit `feat(builder): Bulk and size`.

### Task T15: Whole characters and cross-book fixtures

**Files:** `packages/builder/src/gear.test.ts`, `gear.testing.ts`.

- [ ] Through `build()`, with values worked out by hand from the corpus and `Rules:` lines for their sources: the two characters of §"Verification" and its comparison of format 1 and 2 files with format 3; a four-armed character with natural armor and a shield; a Large character; a file with every format 3 key.
- [ ] One made-up fixture per row of §2's tables and per bullet of §2.6 and §2.7, each checked for the number it changes. One that no test reaches is a gap to fix in the task that owns it.
- [ ] Permute unrelated inventory entries: the sheet is equal. Commit `test(builder): whole characters with gear`.

### Task T16: Update living specs and run spec-gap-audit (PR D)

- [ ] `docs/specs/{builder,character,ruleset}.md` describe the final behaviour; `Implemented in` of every ruling names the final IDs; `CLAUDE.md`'s layout row for `builder` still fits. File §7's follow-ups as sub-issues on their cards, and the three corpus ones for sf2e-data.
- [ ] Run the `spec-gap-audit` skill and fix every gap.
- [ ] Compact the touched specs.
- [ ] `bun run guard && bun run spec:check && bun run lint && bun run typecheck && bun run test && bun run release:check && BASE_PATH=/telescope bun run build && bun run test:e2e` pass.
- [ ] Pre-PR review loop, with a rules review of the code's citations and values against every book cited. Then show the user PR D's description; after the merge, close the sub-issues and set #141 and #142 to Done.
