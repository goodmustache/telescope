# Player Core Data (S7c) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Where we are

| Part                                        | Status      |
| ------------------------------------------- | ----------- |
| Design (#319), decisions 1–12               | Approved    |
| This plan, with RULING-085 to 087           | Approved    |
| **Wave 1: S1, T0 steps 1–2, D0**            | **→ Next**  |
| PR 1–3: fields, builder, tools              | Not started |
| PR 4–11: data                               | Not started |
| Closing pull request (telescope, docs only) | Not started |

**Goal:** All of Starfinder Player Core, its errata and its FAQ are published as data, and a legal 1st-level character of each class builds from it.

**Architecture:** One schema release adds the missing fields, the builder reads them, and two local tools draft entries from the corpus and compare stored text with it. Then about 2,000 entries are written in parallel against a frozen list of ids and merged in the order of their references.

**Tech Stack:** Protobuf Editions 2023 and buf; TypeScript checked by tsrs, Bun, vitest, Oxlint; YAML in the proto3 JSON mapping.

**Spec:** [the design](../specs/2026-12-30-s7c-player-core-design.md). It holds the rules, pages, decisions and authoring rules; this plan holds names, files, order and tests. Read both. Process: [docs/workflow.md](../../workflow.md).

S is sf2e-schema, T telescope, D sf2e-data. PC is Player Core.

## Global Constraints

- S is released as v0.13.0, additive only. T and D pin it in their own pull requests.
- Requirement first, then a failing test that cites its ID, then the code. New tests are mutation-checked (`bun run wf mutate --changed`).
- Nothing is pushed or merged without the maintainer's OK. Each pull request has both stops.
- Book text stays in `raw/` and `sources/`. Reports, issues, pull requests, tests and fixtures have ids and counts only; fixtures use made-up names and text.
- Pathfinder Player Core is read only for what `tools/extract/books.yaml` lists. `Supplement/` is never read.
- `LEGAL.md`, `LICENSE`, `NOTICE`, `tools/LICENSE` and `guard-git/` don't change.
- `aon-check` runs only on hand-written lists, within AON-002, never in a loop.
- Every agent writes only in its own worktree and the session's scratch folder, never in `/tmp`, and commits unsigned. Tests run only through `bun run wf t` and `bun run wf gate`, which share one machine-wide lock with two places.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Requirement and ruling IDs

| IDs                                                                                                          | Task         |
| ------------------------------------------------------------------------------------------------------------ | ------------ |
| new MODEL-068 to MODEL-077; MODEL-001, 018, 031, 067                                                         | S1           |
| BUILD-009, 013, 014, 016, 017, 019, 020, 026, 029, 033; RULESET-001; new BUILD-058 to BUILD-060, RULESET-013 | T0, T1 to T3 |
| RULING-012, 021, 072, 074; new RULING-081 to RULING-087                                                      | T0           |
| DATA-002, 004, 011, 015, 016, 042; new DATA-044 to DATA-046; EXTRACT-045                                     | D0 to D3     |

New rulings: 081 which languages are common (decisions 4, 10); 082 the lashunta bar covers both free boosts (7); 083 when boost ends (8a); 084 All Hands on Deck of the skittermander (8b); 085 to 087 below. RULING-021 loses its list of exceptions without a field, and records two defaults: a null space chamber wins over an aeon weapon inside it (PC p. 284 against p. 255), and Cloud Storage (p. 123) stops every benefit, as the chamber does.

**Three rulings, decided by the maintainer on 2026-12-30.** Neither the books, the errata nor the FAQ settles them.

- **RULING-085, temporary gains whose text gives no limit** (PC pp. 87, 168, 172, 375, and such entries of later books). Where a book gives a limit, it is always as a consequence of the gain being temporary (PC pp. 44, 56, 106; GA p. 62 for the same gain as PC p. 168). Ruling: a temporary gain never supports anything permanent. A skill increase is a permanent option, as PC p. 56 says; p. 44 names the two side by side, and p. 106 names only permanent options. So the field needs two limits, not the three of the gear follow-ups design. The increases that a temporary Additional Lore brings itself (PC p. 215) are temporary too, so they stay, as GA p. 66 says. Core Memories (p. 168) prints no duration; its Assurance lasts until the next daily preparations, as on GA p. 62. In Another Life (p. 172) lasts as long, Intuitive Talent (p. 87) until the start of the next turn, and _akashic fount_ (p. 375) 1 minute.
- **RULING-086, a temporary gain and a permanent one of the same thing.** PC p. 183 gives another skill each time "after the first" that a character would become trained, and Assurance can be taken again only for "a different skill" (p. 216). Ruling: a temporary training or feat never stands in the way of a permanent one. The permanent one stays, opens no replacement, and may be picked while the temporary one lasts. A feat held both ways applies once, as the permanent one. Known limit: In Another Life gives only feats the character doesn't "already have" (p. 172), and the builder doesn't refuse one it has. Otherwise a permanent choice would be lost when the temporary one changes the next day.
- **RULING-087, "a skill feat for" a skill** (PC pp. 128–129; the same question on pp. 130 and 177). Ruling: a feat whose prerequisites name that skill, also as one of several. This leaves out Assurance and Dubious Knowledge, whose prerequisites name no skill ("at least one skill", p. 216). Against it: a leadership perk gives "Assurance (Stealth)" (p. 105).

## Review Focus

1. **A lashunta takes the two free boosts instead of the ancestry's own** and puts one in the barred attribute: refused, as with the single free boost. _(T1)_
2. **A temporary feat is the prerequisite of another temporary feat, and of a permanent one:** the first is kept, the second dropped. _(T3)_
3. **An item, not a feat, offers an open language pick:** languages with `printed_in` are neither offered nor accepted there. _(T1)_
4. **An aeon weapon lies in a null space chamber:** its stone does nothing. In a plain backpack the stone works. _(T2)_
5. **A stored paragraph leaves out the middle of a sentence, or takes a sentence from another entry:** `text:check` fails and names the entry. _(D2)_

---

## Waves

A task starts when what it depends on is committed, not merged. Merging follows the order in the [pull request table](#pull-requests).

| Wave | Tasks in parallel                                  | Depends on                                                        |
| ---- | -------------------------------------------------- | ----------------------------------------------------------------- |
| 1    | S1 ‖ T0 steps 1–2 ‖ D0                             | plan approval                                                     |
| 2    | T0 steps 3–4 ‖ D1 ‖ D2 ‖ D3; pre-PR review of PR 1 | T0 and D3: S1; D: D0                                              |
| 3    | T1 ‖ T2 ‖ T3 ‖ D4                                  | T: T0 step 4; D4 steps 1–2: D1's frame, step 3: all of D1         |
| 4    | A1 ‖ A2 ‖ A3; pre-PR reviews of PR 2 and PR 3      | D2, D3, D4 and its frozen ids, the source files                   |
| 5    | B1 to B4 ‖ F1 ‖ F2 ‖ G1 to G5                      | the frozen ids; A1 to A3                                          |
| 6    | C1 to C6 ‖ N1 to N7 ‖ E2                           | the frozen ids; C6: C5's casting features; N1: B3; E2: A, B, F, G |
| 7    | R1 ‖ E1 ‖ P1 steps 1–2                             | R1 and E1: C1 to C6; P1 step 2: N1 to N7                          |
| 8    | E3 ‖ P1 step 3                                     | E3: N1, N3, N5, R1; P1 step 3: E1 to E3                           |
| 9    | Z1                                                 | PR 11 merged                                                      |

At most eight writing agents run at once; a finished stream's place goes to the next task on the list, from any wave whose needs are met. A stream's review runs beside the next stream.

**One-stream stretches**

- **S1.** Its fields share `effect.proto`, the generated `gen/` and one version. T0's texts and D0 run beside it, so only the schema repo has one stream.
- **PR 10.** Its 54 feats refer to all six classes. E1 and the test characters run beside it. Only E3 (15 of the 74 errata items) waits for it, because it patches entries of PR 9 and 10.
- **Z1.** It checks the merged result.

The longest streams are the gear upgrades (G3) and the Mystic (C5), so both start first in their wave. C5 commits its casting features first, and C6 starts its other entries meanwhile.

## Pull requests

| PR  | Repo | Tasks              | Issue title                                              | Type    | Merges after |
| --- | ---- | ------------------ | -------------------------------------------------------- | ------- | ------------ |
| 1   | S    | S1                 | Schema v0.13.0: fields for Player Core                   | Feature | –            |
| 2   | T    | T0, T1, T2, T3     | Builder: read the Player Core fields                     | Feature | 1            |
| 3   | D    | D0, D1, D2, D3, D4 | Tools and rules for entering a book                      | Feature | 2            |
| 4   | D    | A1, A2, A3         | Player Core: source and shared entries                   | Feature | 3            |
| 5   | D    | B1 to B4           | Player Core: spells                                      | Feature | 4            |
| 6   | D    | G1 to G5           | Player Core: gear                                        | Feature | 5            |
| 7   | D    | F1, F2             | Player Core: general and skill feats                     | Feature | 5            |
| 8   | D    | C1 to C6           | Player Core: classes                                     | Feature | 6, 7         |
| 9   | D    | N1 to N7           | Player Core: ancestries, backgrounds, languages, deities | Feature | 8            |
| 10  | D    | R1                 | Player Core: archetypes                                  | Feature | 8            |
| 11  | D    | E1, E2, E3         | Player Core: errata and FAQ                              | Feature | 9, 10        |
| 12  | T    | P1, Z1             | Player Core: test characters and closing the card        | Chore   | 11           |

- PR 12 isn't in the design's list. A card's last pull request deletes its plan, and the plan is in telescope, while PR 11 is in sf2e-data.
- Each is a sub-issue of #319 (`bun run board tree 319 <table>`), blocked by the ones it merges after.
- The issue for rituals, standalone actions and precious materials (Feature, Backlog) has no parent, because S8 is only a draft card. The S8 card links it.
- The builder doesn't read `remade_daily` yet. The Rest button and its prompts are a sub-issue of S9 (Play aid), outside #319.
- #303 has rows of later books, so it can't close with #319. At Z1 it leaves #319 and stays open. #422 is decided then too.
- The design and this plan reach `main` with PR 2.

---

## PR 1: schema

### Task S1: fields and version

**Files (S):** `proto/sf2e/v1/{effect,match,predicate,item,bodies,common,entity,source,override,bundle}.proto`, `gen/` (generated), `docs/model.md`, `docs/specs/data-model.md`, `test/{model,required}.test.ts`, `test/fixtures/{valid,invalid}/**`, `package.json`, `CHANGELOG.md`, `README.md`, `docs/versioning.md`

**Produces**, used by every later task (each field number is the next free one):

| ID        | Declaration                                                                                                                                                                                                   | Constraint (CEL)                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| MODEL-068 | `enum TemporaryLimit { TEMPORARY_LIMIT_UNSPECIFIED = 0; …_PERMANENT_OPTIONS = 1; …_ANY_OPTION = 2; }`; the first includes skill increases; `Effect.temporary = 6`                                             | only on `grant_entity`, `grant_proficiency`, `choice_set`, `grant_feat_slot`                |
| MODEL-069 | `message GrantAccess { repeated ItemMatch items = 1; }`; `Effect.grant_access = 37`                                                                                                                           | `items` has at least one                                                                    |
| MODEL-070 | `bool Effect.while_stowed = 7`; `enum SlotContents { SLOT_CONTENTS_UNSPECIFIED = 0; …_NOTHING = 1; …_CONSTANT_EFFECTS = 2; …_EVERYTHING = 3; }`; `SlotContents Slot.contents_work = 12`                       | defined values only                                                                         |
| MODEL-071 | `message ArmorGroupBody {}`; `Entity.armor_group = 42`; `ENTITY_KIND_ARMOR_GROUP = 23`; `string ArmorStats.group_id = 11`                                                                                     | entity-id pattern; the body lists in `override.proto` and `bundle.proto` get the new member |
| MODEL-072 | `message Reprint { string id = 1; string title = 2; string printing = 3; string attribution = 4; string trademark_notice = 5; }`; `repeated Reprint Source.reprints = 15`; `string Provenance.printed_in = 4` | all five fields required; `id` unique in the list, pattern of `Source.id`                   |
| MODEL-073 | `string ChoiceFilter.prerequisite_skill_id = 15`                                                                                                                                                              | only when `kind` is `ENTITY_KIND_FEAT`; also allowed inside `any_of`                        |
| MODEL-074 | `repeated Attribute AttributeBoosts.barred_ancestry_boosts = 5`                                                                                                                                               | defined values, unique                                                                      |
| MODEL-075 | `string Term.lore_topic = 10`                                                                                                                                                                                 | only on `TERM_KIND_PROFICIENCY_AT_LEAST` with a `SELECTOR_TARGET_SKILL` selector            |
| MODEL-076 | `bool Effect.remade_daily = 8`: the player makes this choice again during each daily preparations                                                                                                             | only on `choice_set`, `grant_feat_slot`, `grant_language`                                   |
| MODEL-077 | `uint32 FeatBody.max_times`: how often a character can have the feat, where the book prints a number                                                                                                          | only with `repeatable`, 2 or more; unset means no printed limit                             |

- [ ] **Step 1:** Write MODEL-068 to MODEL-077 in `docs/specs/data-model.md` from the design's [Model changes](../specs/2026-12-30-s7c-player-core-design.md#model-changes) and section 5 of the gear follow-ups design. MODEL-075 says that a term on the Lore template without `lore_topic` means any topic. MODEL-076 says that the field is independent of `temporary`: a choice can be remade daily without its gain being temporary (Convergent Evolution, PC p. 49). It doesn't cover what other fields already say: prepared spells, invested items, and resources that return daily.
- [ ] **Step 2:** Add one valid fixture for each ID (`test/fixtures/valid/{effect,gear,entity,common}/…`) and one invalid fixture for each constraint, with tests in `test/model.test.ts` that cite the ID. Run `bun run wf t test/model.test.ts`. Expected: fails, unknown fields.
- [ ] **Step 3:** Add the declarations with `Rules` or `modelling_choice` annotations (MODEL-033; `corpus cite` prints the headings), then `bun run generate`. Run the tests again. Expected: pass.
- [ ] **Step 4:** Change the comments the decisions touch: `Source.homepage_url` (also a document's own page), `SpellBody.traditions` (the Pathfinder-only spells of decision 11, RULING-074), MODEL-067, and the RULING-072 text in `effect.proto`, `bodies.proto` and `docs/model.md`. Add `groupId` of armor and `prerequisiteSkillId` to the closure keys in `docs/model.md` (MODEL-018), and `prerequisiteSkillId` to the list of MODEL-001. The RULING-012 text in `effect.proto` and `docs/model.md` ("access isn't checked") gets the exception of `GrantAccess`. Add the five fields of `Reprint` to MODEL-031 and the table in `test/required.test.ts`.
- [ ] **Step 5:** Set version 0.13.0, the `CHANGELOG.md` section (MINOR, additive) and the documented pins. `bun run checks`, `bun run breaking` and `bun run wf gate` pass. Commit `gen/` with the protos.

Until v0.13.0 is tagged, T and D test against it by copying S1's `package.json`, `gen/`, `docs/model.md` and `CHANGELOG.md` over the installed `@goodmustache/sf2e-schema` in `node_modules`, which is ignored by git. The pin and lockfile are committed after the tag.

---

## PR 2: builder

### Task T0: specs, rulings, shared code, pin

**Produces:** `isActive(effect: Pick<Effect, "activation"> & Partial<Pick<Effect, "whileStowed">>, item)` in `place.ts`; `hasGear`, moved to `gear-term.ts` with its signature; `Named`, exported from `slots.ts`; `temporary?: TemporaryLimit` on `Training` (`state.ts`), `GearTraining` (`training.ts`) and `Instance` (`graph.ts`); `State.onlyTemporary: ReadonlyMap<string, TemporaryLimit>`, the entities that the character holds through temporary grants alone.

**Files (T):** `docs/specs/{builder,ruleset}.md`, `docs/rulings.md`, `packages/ruleset/src/schema-lines.ts` with its test, `packages/builder/test/fixtures/**`, `packages/builder/src/{effect-steps,problems,graph,slots,predicate,place,activate,assemble,effective,state,training}.ts` (step 4, before T1 to T3 start), create `packages/builder/src/gear-term.ts`, every `package.json` with the pin, `bun.lock`, `tests/schema-order.test.ts` if it reads the pin

- [ ] **Step 1:** Write the requirements that T1 to T3 implement, so that no stream edits a spec: BUILD-009 (barred boosts, for the free boost and the alternate boosts), BUILD-016 (`prerequisiteSkillId`, `printed_in` languages), BUILD-026 (the same for open language picks), BUILD-013, 014, 016 and 017 (RULING-086), BUILD-019 and 020 (`lore_topic`), BUILD-029 (a stone in an aeon weapon, `while_stowed`), BUILD-033 (a bought uncommon item with access), BUILD-058 (temporary grants), BUILD-059 (access), BUILD-060 (`while_stowed`, `contents_work`), RULESET-013 (citation).
- [ ] **Step 2:** Write RULING-081 to RULING-087 and the changes to 012, 021, 072 and 074.
- [ ] **Step 3, after S1:** Copy the schema (above). Set `PREVIOUS_LINE` to `[0, 12]` and RULESET-001's example lines; the test of `schema-lines.ts` fails before and passes after. Add made-up fixtures for each new field to the builder's fixture modules. Export names are listed in the task's report for T1 to T3.
- [ ] **Step 4:** Add `grantAccess` to the lists of every effect kind (`effect-steps.ts`, `problems.ts`, the switch in `graph.ts`) and `armorGroup` to `KINDS` in `slots.ts`. Change `isActive` and its callers, move `hasGear` and export `Named` as declared above, with no change of behavior. Then, test first (`[BUILD-058]`), set `temporary` from the effect on the instances and trainings it gives, and on all that those give, and fill `onlyTemporary`. `bun run checks` and the existing tests pass. Commit; T1 to T3 branch from here.
- [ ] **Step 5, after the tag:** move the pin to v0.13.0 with the lockfile.

### Task T1: choices

**Files:** `packages/builder/src/{attributes,slots,slots-choice}.ts` and their tests

- [ ] **Step 1:** Failing tests:
  - `[BUILD-009]` with a heritage whose `barredAncestryBoosts` is `[INTELLIGENCE]`, an Intelligence pick is `illegal-pick` in the ancestry's free boost and in `character/alternate-ancestry-boosts`, and isn't in either's `options`; the same pick in `character/free-boosts` and the background is legal.
  - `[BUILD-016]` a `ChoiceSet` with a filter of kind feat and `prerequisiteSkillId: skill.a` offers a feat whose prerequisites need `skill.a`, and one that needs `skill.a` or `skill.b`; not one that only needs `skill.b`, has none (RULING-087), or names `skill.a` only under `not`.
  - `[BUILD-026]` and `[BUILD-016]` a language with `provenance.printedIn` is neither in `options` nor accepted, in a feat's open pick, an item's open pick, a `ChoiceSet` with `kind` language, and one without a kind; a gated `GrantLanguage.fixed` still grants it.
  - `[BUILD-013]` `[BUILD-014]` a temporary training in a skill that a later grant trains for good opens no replacement, and `character/additional-skills` accepts the skill; two permanent ones still open it.
- [ ] **Step 2:** Implement. `languageDef` and `filterAccepts` share one predicate, `isReprintedLanguage(e: Entity): boolean`, in `slots.ts`. Run `bun run wf t packages/builder`. Expected: pass.

### Task T2: gear places and citation

**Files:** `packages/builder/src/{place,activate,effective,gear-term}.ts` and their tests; create `packages/ruleset/src/citation.ts` and `citation.test.ts`; `packages/ruleset/src/index.ts`

**Produces:** `citationOf(entity: Entity, source: Source): { title: string; page?: number } | undefined`. It gives the title of the `reprints` entry that `printedIn` names, else the source's; `undefined` when `printedIn` names none. The app shows no citations yet, so S9 is its first user.

- [ ] **Step 1:** Failing tests `[BUILD-060]`:
  - an effect with `whileStowed` applies while its item is stowed in a backpack and while it is only carried, not in an extradimensional slot, and with `WHILE_INVESTED` only when invested;
  - `contentsWork: NOTHING` turns off everything in the slot, also what is inside an item in it, and wins over `EVERYTHING` deeper down;
  - `EVERYTHING` keeps an invested stone in a stowed or carried weapon working, and its effect meets a `GEAR` term for its own usage;
  - `CONSTANT_EFFECTS` keeps an invested item's or an augmentation's effects and no other's;
  - `contentsWork` works the same on a slot of the body (Cloud Storage);
  - an unset field gives the results of the existing tests.
- [ ] **Step 2:** Failing tests `[RULESET-013]` for the three results of `citationOf`.
- [ ] **Step 3:** Implement in `isActive`, `stowedIn`, their callers in these files, and `hasGear`. An item effect that changes other items (`effective.ts`) follows `whileStowed` too, with a test. Run both packages' tests. Expected: pass.

### Task T3: terms, temporary grants, access

**Files:** `packages/builder/src/{predicate,prerequisites,training,graph,graph-second,state,legality,owned,item-choices,assemble,spellcasting}.ts` and their tests; create `packages/builder/src/access.ts` and `access.test.ts`

**Produces**, in `access.ts`:

- `verifiedAccess(run: GraphRun, unverified: readonly boolean[]): readonly AccessGrant[]`, called once, on the first run: each `GrantAccess` that applies, with its owner, unless its instance or one above it (`Instance.parent`) is an uncommon pick or unverified. `unverified` has one value per instance of the first run, worked out from the first walk's placements. It isn't the list that `settleGear` gets, which `unverifiedAfter` makes after the second walk. A placement alone doesn't tell, because only feats have one and it says nothing of uncommon picks.
- `isUnverifiedPick(at: Named, access: readonly AccessGrant[], pick: Pick): boolean`: `isUncommon` minus uncommon items that `access` matches. It replaces `isUncommon` at every call site outside `slots.ts`. `verifiedRun` in `graph-second.ts` takes that list, since its `GraphInput` has no grants.
- A bought item is judged by its rarity in `owned.ts` (`doubted`), without `isUncommon`. That check takes the same list from the first run, through the options that already carry `unverifiedOwners`.

- [ ] **Step 1:** Failing tests:
  - `[BUILD-020]` a Lore-template term holds with any trained topic; with `loreTopic` only with that one, compared by `loreTopicKey`.
  - `[BUILD-058]` a temporary training or feat doesn't meet a permanent feat's prerequisite, does meet that of another temporary pick unless its limit is `ANY_OPTION`, and counts on the sheet; what a temporarily granted feat grants is temporary too. The builder has no skill increases yet; S8 reads the same limit for them.
  - `[BUILD-016]` `[BUILD-017]` a permanent pick of a feat, or of its choice where that must differ between copies, is legal while a temporary copy has the same; the temporary copy gives no problem either. Two permanent ones still do. With an untyped bonus on the feat, the number on the sheet rises once, not twice. A fixed permanent grant of a feat that a temporary grant gave first is kept, in either order (`repeatsFixedFeat`).
  - `[BUILD-058]` a character with only a temporary training in a skill who takes a permanent "trained, or expert if already trained" gets trained, permanently, not expert; with a permanent training they get expert. The same entry held temporarily gives expert, temporarily.
  - `[BUILD-058]` `[BUILD-017]` a `GrantFeatPool` of a temporary feat doesn't let an ancestry slot take a permanent feat of its pool, and lets a temporary pick take one unless its limit is `ANY_OPTION`; the same feat held permanently, or both ways, opens the slot.
  - `[BUILD-058]` with a temporary and a permanent copy of a feat or training together, a permanent option's prerequisite on it is met.
  - `[BUILD-059]` an uncommon weapon that a `GrantAccess` matches is verified when bought and when picked; a rare one, one it doesn't match, and one whose granting feat is uncommon, unverified or granted by an unverified feat stay unverified.
  - `[BUILD-017]` a repeatable feat with `maxTimes: 2` is legal twice; a third pick is `duplicate-feat`, and a third fixed grant is one `data` warning and gives nothing. Temporary copies don't count against permanent ones. Without `maxTimes` there is no limit. The spec sentence in BUILD-017 and the addition to RULING-013 come first.
- [ ] **Step 2:** Implement. The limit is read from the instance or training that T0 marks. Run `bun run wf t packages/builder`. Expected: pass.
- [ ] **Step 3:** `bun run bench --base origin/main` shows no slowdown beyond its own spread.

**Closing PR 2:** the main session merges the three patches, then `bun run wf gate`, `spec-gap-audit`, the pre-PR review and a `rules-reviewer` on the rulings.

---

## PR 3: tools and authoring rules

### Task D0: scaffold

**Files (D):** `docs/specs/{data-pipeline,extraction}.md`, `sources/README.md`, `CLAUDE.md`, create `tools/corpus-text.ts` with `tools/test/corpus-text.test.ts`, `package.json` (scripts)

**Produces:** in `tools/corpus-text.ts`

- `readBook(root: string, book: string): Block[]`, from `raw/corpus`; throws when the book isn't built.
- `entriesOf(blocks: Block[]): CorpusEntry[]`, with `CorpusEntry = { id: string; name: string; type?: string; level?: string; page: string; blocks: Block[] }`.
- `sentencesOf(markdown: string): string[]`, whitespace and emphasis normalized, action icons kept as tokens.

- [ ] **Step 1:** Write DATA-044 (`text:check`), DATA-045 (`draft`), DATA-046 (`reprints` and `printed_in`), and the changes to DATA-004, DATA-042 and EXTRACT-045, from the design's Tools, Sources and "Entries that only Pathfinder prints".
- [ ] **Step 2:** Put the design's authoring rules in `sources/README.md`, replacing the paragraph that compares every block (decision 5) and the sentence that calls the folder empty. Add that a choice the text has the player make during daily preparations sets `remadeDaily`. Change the Pathfinder rule of `CLAUDE.md`.
- [ ] **Step 3:** Test `corpus-text.ts` first on made-up blocks: an entry over two pages, two entries of one name, a sentence that ends in an abbreviation, an action icon inside a sentence. Implement.

### Task D1: `draft`

**Files:** create `tools/draft/{cli,record,feat,spell,trait,condition,feature}.ts` and `tools/test/draft/*.test.ts`. The frame (`cli.ts`, `record.ts`, `feat.ts`) is committed first, for D4

**Consumes:** `tools/corpus-text.ts`; `guardOut` of `tools/extract/outdir.ts`.

**Produces:** `bun run draft <book> <type> [--out <dir>]`, one YAML record for each entry in `raw/draft/<book>/<type>/`; `bun run draft <book> --ids`, which writes `raw/draft/<book>/ids.tsv` (`id`, printed name, type, page).

- [ ] **Step 1:** Failing tests `[DATA-045]`: a made-up feat, spell (cast, traditions, rank), trait, condition and class feature come out with every field of the design's list; an unknown label, an unknown block kind and an output folder outside `raw/` each fail with the entry's id and no text; two entries of one id fail with both pages.
- [ ] **Step 2:** Implement. Run `bun run wf t tools/test/draft`. Expected: pass.

### Task D4: `draft` for items and character options

**Files:** create `tools/draft/{item,ancestry,heritage,background,deity,skill}.ts` and their tests

**Consumes:** D1's frame. Each module exports what `feat.ts` does and is registered in `cli.ts`. The frame already registers D1's own modules, so from then on the file is D4's.

- [ ] **Step 1:** Failing tests `[DATA-045]`: a made-up stat-block item with two grades, table weapon, ancestry (Hit Points, size, Speed, boosts), heritage, background, deity, philosophy (drafted by `deity.ts`) and skill come out with every field the design lists.
- [ ] **Step 2:** Implement. Run `bun run wf t tools/test/draft`. Expected: pass.
- [ ] **Step 3:** Draft Player Core. The counts of the drafted types equal the design's table, and the spells match the printed spell lists by name, rank, tradition and rarity (810 of 812 rows; the survey explains the other two). By hand, and not in this count: languages, groups, damage types, senses, movements, traditions, progression, classes, subclasses and the traits without a glossary entry.
- [ ] **Step 4:** The main session adds the ids that no heading gives (owner names, table rows, languages, items that feats define) to `ids.tsv` and freezes it. Writing agents refer only to ids in it; a change goes through the main session.

### Task D2: `text:check`

**Files:** create `tools/text-check/{cli,compare,patch}.ts` and `tools/test/text-check/*.test.ts`

**Produces:** `bun run text:check [<sourceId>] [--id <entity id>…]`. The terminal and `raw/text-check/` get the details; the last lines are a summary of counts and ids only. It exits 1 on a mismatch.

- [ ] **Step 1:** Failing tests `[DATA-044]`, with made-up text. Pass: a whole entry; an entry without its first two sentences (listed as not stored); one that runs on to the next page; a printed traditions line in a `printed_in` entry. Fail: a sentence cut in the middle; two sentences swapped; a sentence of another entry; a wrong page; a prerequisites text that differs from its label's line; a verbatim block whose entry isn't in the corpus. A patch lists its changed sentences and exits 0. The summary holds no word of the text.
- [ ] **Step 2:** Implement. Run `bun run wf t tools/test/text-check`. Expected: pass.

### Task D3: Pathfinder list, credits, checks, pin

**Files:** `tools/extract/{books.yaml,config.ts,types.ts}`, `tools/{attribution,validate,refs,presence,reserved}.ts`, their tests, `README.md`, `sources/README.md` (after D0), `package.json`, `bun.lock`

- [ ] **Step 1:** Failing tests:
  - `[EXTRACT-045]` an excerpt book may have `names`, a list of `{ kind: language, page, names, namedIn }`; an unknown key, an empty list and `names` on another profile are errors; `entriesSha` doesn't change, so the corpus needs no rebuild.
  - `[DATA-042]` an entity with `printedIn` is refused unless its name is among the listed entries or names of that book.
  - `[DATA-046]` `printedIn` must name one of the source's `reprints`; an unused `reprints` entry is an error.
  - `[DATA-004]` two sources with one attribution print it once, with each errata and FAQ beneath by title, date and link; `reprints` credits and notices are printed.
  - `[DATA-011]` `armor.groupId` and `prerequisiteSkillId` are in the closure; `[DATA-015]` `groupId` of armor needs the prefix `armor-group`.
  - `[DATA-016]` the nine new string fields are each in one of the two lists of `reserved.ts`.
- [ ] **Step 2:** Implement, and list the nine languages of p. 34 in `books.yaml`.
- [ ] **Step 3, after PR 2 is merged:** move the pin to v0.13.0, also where `README.md` and `sources/README.md` name it. `bun run checks` and `bun run wf gate` pass.

**Closing PR 3:** `spec-gap-audit`, the pre-PR review, `legal-check` on the credits and the Pathfinder list.

---

## PR 4 to 11: data

### How every data task works

Paths are below `sources/player-core/2025-07-31/entities/` unless a table says otherwise. One entity is one file, so tasks share no file. Each task has its own worktree (`bun run wf wt new s7c-<task> sf2e-data`) and brings it to the newest data branch it needs with `git merge --ff-only <branch>`, because `wt new` always starts at `origin/main`. After each merge the main session first rebases the open data branches onto `origin/main`.

Before A1 to A3 start, the main session commits `source.yaml`, `release.yaml` and `ATTRIBUTION.md` of `player-core`; before E2 starts, those of `player-core-errata` and `player-core-faq`. `validate` checks nothing across files without them.

- [ ] **1.** Draft the task's entries (`bun run draft`), then finish each one: trim the text by the authoring rules, enter the effects (with `remadeDaily` on a choice made during daily preparations), set `automation`. Text with a possibly Reserved word is paraphrased without it until the maintainer has decided.
- [ ] **2.** Run `bun run validate`. The only errors allowed are unresolved references to ids in `ids.tsv` that belong to an unmerged pull request.
- [ ] **3.** Run `bun run text:check --id …` for the task's entries. Expected: exit 0. Read the list of sentences not stored: each is lore or has a field.
- [ ] **4.** Report ids and counts only: entries written against the table, notes instead of effects with the reason, entries for `aon-check`, possibly Reserved words.
- [ ] **5.** `data-reviewer` and `rules-reviewer` check the task's commit range while the agent starts its next task. The rules review reads the PDF for tables and for the boxes of #422.

**Closing each data pull request** (main session):

- [ ] Merge the tasks' branches.
- [ ] Ask the maintainer about the possibly Reserved words, before any push. Enter each answer in `reserved-terms.yaml` as `pinned`, run `bun run reserved:sweep`, then `bun run reserved:sweep --check`. An unpinned word that rules text uses would be allowed by the sweep itself. Restore the printed text where a word is allowed.
- [ ] Compare the entries that set `remadeDaily` with `bun run corpus grep 'daily preparations' player-core`: each choice found there has it, or the report says why not.
- [ ] `aon-check` from a hand-written list of the questionable entries (decision 5). Table numbers it can't compare are checked against the PDF.
- [ ] `validate`, `text:check player-core`, `coverage` and `bun run wf gate` pass, with no unresolved reference.
- [ ] `legal-check`, then the pre-PR review of the whole branch.
- [ ] The description names each text that Archives of Nethys lacks and each possibly Reserved word.

Agents get the scratch survey of their area as input, with its patterns and its list of faults.

### Tasks

| Task | PR  | Entries                                                                                                                      | About | Folders and names it owns                                                                                      |
| ---- | --- | ---------------------------------------------------------------------------------------------------------------------------- | ----: | -------------------------------------------------------------------------------------------------------------- |
| A1   | 4   | Traits the glossary defines                                                                                                  |   126 | `trait/`, the ids listed for A1                                                                                |
| A2   | 4   | Traits defined elsewhere or missing, weapon and armor groups, damage types, senses, movements, traditions                    |   145 | `trait/` (the other ids), `weapon-group/`, `armor-group/`, `damage-type/`, `sense/`, `movement/`, `tradition/` |
| A3   | 4   | Conditions, skills, progression, the fist                                                                                    |    64 | `condition/`, `skill/`, `progression/`, `item/item.fist.yaml`                                                  |
| B1   | 5   | Ranked spells and cantrips A to C, all focus spells                                                                          |    86 | `spell/`                                                                                                       |
| B2   | 5   | D to L                                                                                                                       |   123 | `spell/`                                                                                                       |
| B3   | 5   | M to R, and the four that only Pathfinder prints, with the `reprints` entry of `source.yaml` and `ATTRIBUTION.md`            |    76 | `spell/`, `../../source.yaml`                                                                                  |
| B4   | 5   | S to Z                                                                                                                       |   118 | `spell/`                                                                                                       |
| G1   | 6   | Weapons, ammunition, the solarian's three items                                                                              |    77 | `item/`                                                                                                        |
| G2   | 6   | Armor, shields, adventuring and medical gear                                                                                 |    73 | `item/`                                                                                                        |
| G3   | 6   | Armor and weapon upgrades, crystals, grenades, launcher                                                                      |    51 | `item/`                                                                                                        |
| G4   | 6   | Magic items                                                                                                                  |    43 | `item/`                                                                                                        |
| G5   | 6   | Augmentations                                                                                                                |    33 | `item/`                                                                                                        |
| F1   | 7   | Feats Additional Lore to Legendary                                                                                           |    80 | `feat/`                                                                                                        |
| F2   | 7   | Feats Lengthy to Without                                                                                                     |    78 | `feat/`                                                                                                        |
| C1   | 8   | Envoy                                                                                                                        |    75 | `class/`, `class-feature/`, `subclass/`, `feat/` of the class                                                  |
| C2   | 8   | Operative                                                                                                                    |    82 | the same                                                                                                       |
| C3   | 8   | Solarian                                                                                                                     |    60 | the same                                                                                                       |
| C4   | 8   | Soldier                                                                                                                      |    72 | the same                                                                                                       |
| C5   | 8   | Mystic; casting features first                                                                                               |    64 | the same                                                                                                       |
| C6   | 8   | Witchwarper, on C5's casting features as the model                                                                           |    65 | the same                                                                                                       |
| N1   | 9   | Languages (37), deities and philosophies (25), backgrounds (39)                                                              |   101 | `language/`, `deity/`, `philosophy/`, `background/`                                                            |
| N2   | 9   | Android, barathu                                                                                                             |    44 | `ancestry/`, `heritage/`, `feat/`, `item/` of the ancestries                                                   |
| N3   | 9   | Kasatha, skittermander                                                                                                       |    45 | the same                                                                                                       |
| N4   | 9   | Lashunta, shirren                                                                                                            |    43 | the same                                                                                                       |
| N5   | 9   | Pahtra, vesk                                                                                                                 |    42 | the same                                                                                                       |
| N6   | 9   | Human, ysoki                                                                                                                 |    44 | the same                                                                                                       |
| N7   | 9   | Borai, prismeni                                                                                                              |    40 | the same                                                                                                       |
| R1   | 10  | Archetype feats                                                                                                              |    54 | `feat/` of the archetypes                                                                                      |
| E1   | 11  | Items 12 to 42 of the errata; _ghostly weapon_ and _goblin pox_, with the errata's own `reprints` entry and `ATTRIBUTION.md` |    30 | `sources/player-core-errata/`: overrides of class targets, the two spells, `source.yaml`                       |
| E2   | 11  | Items 47 to 74; four change nothing stored (59, 72, 73, 74)                                                                  |    30 | overrides of `spell.`, `item.`, `trait.` and Skills-chapter `feat.` targets                                    |
| E3   | 11  | Items 1 to 11 (deities, skittermander, vesk) and 43 to 46 (archetypes)                                                       |    15 | overrides of those targets                                                                                     |

The counts of C1 to C6 leave out the 25 actions printed on their own, and those of N2 to N7 the ten items that ancestries define. The design's table includes both.

### Checks of single areas

- **PR 4.** `trait.disease` is there. The Lore skill's lists of setting names are left out. No condition has an effect.
- **PR 5.** _Akashic fount_ (p. 375) trains another creature, so it has no effect. The statistics block of _phantasmal minion_ is stored, because errata item 65 changes it. Only _wrathful storm_ of the four Pathfinder spells has `traditions` (primal). Rank, traditions and rarity equal the printed lists.
- **PR 6.** The Reserved-word candidates of pp. 242, 285 and 289 are decided first. Every weapon and shield sets `hands`; every invested benefit is `WHILE_INVESTED`; the plushie, the null space chamber and the aeon weapons use the new fields. All 139 table entries are checked against the PDF.
- **PR 7.** Each skill training sets `ON_REDUNDANT_CHOOSE_SKILL`. The choice ids inside Additional Lore, Assurance, Automatic Knowledge and Terrain Expertise are frozen with the ids, because PR 8, 9 and 10 preset them.
- **PR 8.** The operative's five specializations use `prerequisiteSkillId`. Adaptive Talent, Endlessly Adaptive (p. 113), Core Memories and In Another Life are temporary. Cloud Storage's slot sets `contents_work: NOTHING`.
- **PR 9.** `reserved-terms.yaml` allows the exact phrases "Mwangi language" and "Varisian language", pinned (decision 12). `legal-check` reads all 25 deities and philosophies and the nine regional names. Memory Recovery and Stellar Nomad are temporary. Intuitive Talent (p. 87) lasts less than a round, so it is text only. The entries of RULING-066 set `ignorePrerequisites`.
- **PR 10.** The Adaptive Talent feat (p. 175) gives temporary feats, also on each further selection.
- **PR 11.** `text:check` lists every changed sentence, and a person compares each with its errata item. All 74 items are accounted for: an override, or one of the four that change nothing stored. Item 8 goes to the skittermander feat. `spec-gap-audit` for the whole card runs in S and D before the push: D's spec changes go into this pull request, and one that S needs gets its own, with its own stops.

---

## PR 12: test characters and closing

### Task P1: test characters

- [ ] **Step 1:** For each of the six classes, one agent works out a 1st-level sheet by hand from the book, with page references, before it sees a build: attributes, Hit Points, AC, saves, Perception, skills, class DC, Speed, Strikes, spells, Bulk and credits. Between them the six cover a lashunta, a vesk, a kasatha, an android, a versatile heritage, and a deity's spells. Player Core has no uncommon weapon, so only fixtures test access (BUILD-059). One character also gets a life-giving aeon stone in an aeon weapon, entered as found, because it costs more than a 1st-level character has.
- [ ] **Step 2:** Build each with `bun run probe` from the bundles of PR 9's branch (`bun run bundle`). Expected: no `data` problem and every number equal; the stone's bonus against inhaled poisons is listed, which shows that it works inside the weapon. Expected difference: the stone's resonant power, an innate spell with its DC (PC pp. 283, 297), which S8 adds. A difference is a finding against the data, the builder or the sheet, and is settled from the book.
- [ ] **Step 3, after E1 to E3:** Build them again from PR 11's branch with the errata chosen. Only the numbers that the errata changes differ.

Step 1 needs only the book. Step 2 starts when PR 9's branch is complete, before its review ends, so its findings reach the open pull requests. The sheets stay in the scratch folder; the pull request says which characters were built and the result.

### Task Z1: update living specs and run spec-gap-audit

- [ ] Tick each Player Core row of #303 or move it to its S8 list, add the design's lists for S8 and the later books, and take #303 out of #319. Ask the maintainer whether #422 stays open on its own.
- [ ] Update `docs/rulings.md` ("Implemented in") and telescope's living specs where the data showed something else; run `spec-gap-audit`. Those of S and D were done with PR 11.
- [ ] Delete this plan. The pre-PR review is the last step.
- [ ] After the merge: `bun run board done` for the sub-issues and #319, remove the worktrees with `bun run wf wt rm`, and suggest `/clear`.
