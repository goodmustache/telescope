# S5g follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Where we are

| Part                                        | Status            |
| ------------------------------------------- | ----------------- |
| Design (#309)                               | Approved          |
| This plan                                   | Approved          |
| **PR G: guard-git 0.1.11 (#305)**           | Merged            |
| **PR S: sf2e-schema v0.10.1 (#306)**        | **→ In progress** |
| **PR D: sf2e-data (#307, #308)**            | **→ In progress** |
| **PR T: telescope (#298–#301, #304, #312)** | **→ In progress** |
| Board: #302 to S6, #303 to the backlog      | Not started       |

**Goal:** Close the S5g follow-ups: marks and problems that can be trusted, builds that grow close to linearly, checks and a corpus without the known gaps.

**Architecture:** The builder walks the grant graph a second time without what is unverified, builds a second sheet from it with the same code, and marks what differs. Placement restarts with a replacing slot in force from the start, and knows which items are stowed. Everything else is a local fix in its repo.

**Tech Stack:** TypeScript checked by tsrs, Bun 1.4.5, vitest, Oxlint; Protobuf Editions 2023 and buf; the sf2e-data extraction tools.

**Spec:** [the design](../specs/2026-12-24-s5g-follow-ups-design.md). `§n` below is a section of it. It holds the rules, book pages and decisions; this plan holds names, files, order and tests. Read both. Process: [docs/workflow.md](../../workflow.md).

## Decision: invested items that are only carried

**The user chose Off (2026-12-24).** The question and both options:

Does an invested item that is only `carried`, with no container, keep its `WHILE_INVESTED` effects? BUILD-029 says yes; the design doesn't cover it.

For an item that must be worn, the book is clear that it then gives nothing: such items work "only when worn and invested", a benefit applies "as long as you meet its other requirements (for most invested items, the only other requirement is that you must be wearing the item)", and an invested item you remove "loses its investiture" (PC p. 282). A stowed or removed aeon stone stays invested with its effects suppressed (PC p. 283). The question is what the builder does by default, since three items in Player Core aren't worn: Diva's Microphone (p. 283) and Pain Journal (p. 285) are held, and Programmer's Plushie works "held, stowed, or within arm's reach" (p. 285).

Under both answers, an item's data carries a `GEAR` term for its printed usage (T4), so a worn item with the term is right either way.

- **Off (chosen).** The effects need the item worn, held, wielded or implanted. An entry that lacks the term is still right when the item is only carried. A plushie carried without a container is wrongly off until `Effect.while_stowed` exists.
- **On.** A plushie carried without a container is right without a new field. A worn or held item whose entry lacks the term wrongly keeps working when it is only carried.

Under both answers, a stowed plushie and the stone in an aeon weapon (PC p. 255; its usage is "worn") stay wrongly off until section 5's fields exist. No data has these items yet.

The decision goes into S1's annotation, RULING-021, BUILD-029 and T4's table.

## Global Constraints

- No new schema field, no data in `sources/`, no sheet UI, nothing from §5.
- A mark or problem never depends on file order. 30 worn items build as fast as before (1.7 ms on the design's machine).
- Each task writes its requirement text first, then a failing test that cites the ID (`[BUILD-029]`), then the code. A symptom that doesn't reproduce goes back to the user; its code isn't changed.
- A task is done when its tests, the package's suite, `bun run typecheck`, `bun run lint` and `bun run spec:check` pass. Full suites run under `lockf -k <tmp>/test.lock`, at most two test processes at once.
- Engines keep their dependencies (`@bufbuild/protobuf`, `@goodmustache/sf2e-schema`) and import no Svelte, DOM, Node or app code (ARCH-001). No per-item or per-feat code.
- `build` never throws on a readable file. Messages go through `show`, stay within 1,000 characters, and one fault gives one problem.
- Fixtures use made-up names and text with `TEXT_ORIGIN_ORIGINAL`. `Rules:` lines come from `bun run corpus cite`. No corpus text in repos, issues or PRs.
- A requirement stays under 800 words; one that would pass it is split.
- No history language ("now", "no longer", "was") in code, docs, specs or commits.
- `DO_NOT_TRACK=1` is set. Commits are unsigned while working, one per theme, after `bun scripts/repo-guard.mjs` (guard-git has none), ending `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Nothing is pushed before the user's OK. `guard-git/` in the host repos is never edited.

## Requirement IDs

| IDs                                                                   | Task             |
| --------------------------------------------------------------------- | ---------------- |
| GUARD-013                                                             | G1               |
| MODEL-054, 062                                                        | S1               |
| DATA-002, 013, 015                                                    | D1               |
| EXTRACT-013, 018, 039                                                 | D2               |
| REPO-005                                                              | T1               |
| BUILD-027, 036, 042, 043                                              | T2               |
| BUILD-014, 017, 034; new 047                                          | T3               |
| BUILD-029, 033, 034, 040; RULING-021; new 048                         | T4               |
| BUILD-014, 033, 034; new BUILD-046                                    | T5, T6, T7       |
| new BUILD-049                                                         | T9               |
| BUILD-029, 034, 040; RULING-021, 050; new RULING-065                  | T10              |
| BUILD-023, 024, 026, 030, 031, 033, 036, 038, 041, 044; new BUILD-045 | T2 (030), T8, T9 |

## Review Focus

1. **Everything rests on an unverified root pick** (an uncommon ancestry, heritage, background or class): the second build has no ancestry or class, doesn't throw, and the sheet still shows every number of the first build. _(T9)_
2. **The item that a replacing slot comes from sits in that slot**, or two items replace the same slot: placement ends, gives the same result for any file order, and one problem. _(T3)_
3. **A stowed item that itself changes grades or adds slots**, and the bag whose slot only that change gives: ends, with each item either placed or one problem. _(T4)_
4. **A second copy of an item that only the second walk makes**, while the file's `grantedGear`, `in` and `via` name `granted:<id>`: every reference stays with its first-walk copy. _(T8)_
5. **A real character with nothing unverified:** one walk and one sheet, so no added time. _(T9)_

---

## Waves

| Wave | Tasks in parallel (repo; files each owns)                                                                                                                                                                                                                                    | Depends on    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1    | G1 (guard-git) ‖ S1 (sf2e-schema) ‖ D1 (sf2e-data; `tools/refs.ts`, `docs/specs/data-pipeline.md`, `sources/README.md`) ‖ T1 → T2 → T3 (telescope; T1 `docs/specs/repo-hygiene.md`; T2 `attacks`, `strikes`, `area`, `effective`, `problems`; T3 `place`, `graph`)           | plan approval |
| 2    | D2 (sf2e-data; `tools/extract/**`, `docs/specs/extraction.md`) ‖ T4 → T5 → T6 → T7 (telescope; T4 `place`, `activate`, `effective`, `build`, `docs/rulings.md`; T5 `place`, `owned`; T6 `owned`; T7 `graph`, `slots`, `legality`, `state`, `predicate`, `stats`, `training`) | D1; T3        |
| 3    | T8 → T9 (telescope; T8 `graph`, `graph-second`; T9 the files it lists)                                                                                                                                                                                                       | T7            |
| 4    | T10 (telescope) ‖ C1 citations (all three repos) → PR S and its release → P1 pins (sf2e-data ‖ telescope)                                                                                                                                                                    | D2, S1, T9    |
| 5    | F1 living specs, audit, compaction, pre-PR reviews                                                                                                                                                                                                                           | all           |

- One checkout per repo, one editor at a time in each, so the telescope tasks are serial. PR G can merge as soon as G1 is reviewed.
- Each task is one `implementer`, then one `task-reviewer` with the task text, the design, the diff range and the corpus path. T3, T4, T8 and T9 use the most capable model.
- The board already has one sub-issue per topic. Move each to In progress with its first task, and to Done after its PR merges.

---

### Task G1: IDs defined by a heading (guard-git, #305)

**Files:** Modify `spec-check.mjs` (`definesIn`, and what `read` returns), `docs/spec.md` (GUARD-013), `package.json` (`0.1.11`). Test `test/spec-check.test.ts`.

- [ ] Write GUARD-013's sentence (§4), then tests under `references [GUARD-013]`, each with a link `[RULING-021](rulings.md#ruling-021)`:
  - target has `### RULING-021`: no error;
  - target has `### Notes on RULING-021` and the link's anchor matches that heading: one error containing `does not define`;
  - target has `### RULING-021` inside a code fence: one error;
  - `### RULING-021` in a file under `--specs` adds nothing to the IDs that need a test.
- [ ] Run `bun run test`. Expected: the first test fails.
- [ ] `read(file)` also returns `headingIds: ReadonlySet<string>`, the headings whose whole trimmed text is one ID. `definesIn` accepts a definition or a heading ID; `defs` is untouched.
- [ ] Run `bun run test && bun run lint && bun run typecheck && bun run spec:check`. Then run the changed `spec-check.mjs` on the sf2e-schema worktree with `--sibling telescope=<telescope worktree>`. Expected: no `RULING-NNN` error.
- [ ] Commit `spec-check: accept an ID that is a whole heading`.

### Task S1: Comments and annotations (sf2e-schema, #306)

**Files:** Modify `proto/sf2e/v1/item.proto`, `proto/sf2e/v1/effect.proto`, `docs/specs/data-model.md` (MODEL-054, 062), `docs/model.md`, `gen/**`. Test: the test files that cite MODEL-054 and MODEL-062.

- [ ] `item.proto`: the comments of `ArmorStats.check_penalty`, `ArmorStats.speed_penalty` and `ShieldStats.speed_penalty` say what §2 says.
- [ ] MODEL-054 and `docs/model.md` state the toggle id rule of §2 (`Effect.toggle_id`, set exactly with `ACTIVATION_TOGGLED`, unique within one `effects` list, one toggle across an item's and its variants' lists).
- [ ] `effect.proto`: the `modelling_choice` of `ACTIVATION_PASSIVE`, `ACTIVATION_TOGGLED`, `ACTIVATION_WHILE_EQUIPPED` and `ACTIVATION_WHILE_INVESTED` follow §1.4 and end `(RULING-021)`; the `rules` headings come from `corpus cite` (stowed: PC p. 234; aeon stones: PC p. 283; null space chamber, for `PASSIVE`: PC p. 284; foot orb, for `TOGGLED`: GA p. 89). The RULING-057 choice of `ACTIVATION_PASSIVE` stays beside the new one. MODEL-062 and `docs/model.md` agree.
- [ ] Add a [MODEL-062] test that reads the four annotations from the descriptors and expects, on each, a `modelling_choice` that ends `(RULING-021)` and says what holds for a stowed item. Run it before the proto edit: it fails.
- [ ] `bun run generate`, then `bun run lint && bun run breaking && bun run typecheck && bun run test && bun run spec:check`. Expected: `breaking` reports nothing.
- [ ] Commit the proto, docs and `gen/` together: `docs: say what penalties, toggles and stowed items mean`. The version stays 0.10.0 until C1.

### Task D1: Checks on item data (sf2e-data, #307)

**Files:** Modify `tools/refs.ts` (`itemSlotErrors` and new checks; the presence table equals the schema's required fields, so it stays), `docs/specs/data-pipeline.md`, `sources/README.md`. Test: the files in `tools/test/` that cite DATA-002, 013 and 015; `fixtures/sources/**` where the new checks need it.

- [ ] Requirement text and failing tests for these cases:

  | Rule                                  | Accepted                                                                                                                             | One error                                                                                                                                                              |
  | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | An `UPGRADE` `GrantSlot` and a shield | `itemIds: [a shield]` with `kinds: [ITEM_KIND_ARMOR]`; no ids and only `weapon`, `armor` or `traits`, or `kinds: [ITEM_KIND_WEAPON]` | the same ids with `kinds: [ITEM_KIND_SHIELD]`, without kinds, or with `ITEM_KIND_WEAPON` when the shield has weapon statistics; no ids and `kinds: [ITEM_KIND_SHIELD]` |
  | `hands` on a weapon or shield         | `0`, `1`, `2`                                                                                                                        | unset                                                                                                                                                                  |
  | `hands` on an unarmed attack          | unset, `1`                                                                                                                           | `0`                                                                                                                                                                    |
  | Weapon in `weapon-group.grenade`      | with trait `grenade`; a launcher with no group                                                                                       | without the trait                                                                                                                                                      |

- [ ] Extract `matchesItem(match: Json, item: Json): boolean` from `mayAddTo`. With `itemIds`, it is an error when one of the named items is a shield and `matchesItem` holds for it; without them, only when `kinds` lists `ITEM_KIND_SHIELD`. Ids that the ruleset lacks give no error here (DATA-011). DATA-015's sentence (2) says the same.
- [ ] The `hands` and grenade checks run on the final entity and on each variant's resolved body, and are reported on the latest file that holds the field, as the other final-state rules are.
- [ ] `sources/README.md`: the Hands of shields that are held and not held, of the fist and the solar strike, of installed weapons and of the injection shotgun, and the grenade launcher's unset group, each with its page and whether it is printed, inferred or a default (§3.1).
- [ ] `bun run validate:fixtures && bun run test && bun run typecheck && bun run lint && bun run spec:check`; commit `validate: check hands, grenades and slots on shields`.

### Task D2: Extraction (sf2e-data, #308)

**Files:** Modify `tools/extract/{geometry,paths}.ts`, `tools/extract/profiles/web.ts`, `tools/extract/verify.yaml`, `docs/specs/extraction.md`. Test `tools/test/extract/{geometry,paths,web,errata}.test.ts`.

- [ ] **Footer band [EXTRACT-013].** Failing tests on `dropGeometry`: an item at `y` below `footerY` whose MCID belongs to a `TD` or `TH` is kept; the same item under `P`, or without an MCID, is dropped; the printed page number is still read as `footer`; a page number tagged inside a table cell is still `footer`. Then `dropGeometry` keeps an in-footer item whose MCID is in `cellMcids(page.struct)`, a new `(struct: StructNode | undefined) => ReadonlySet<number>` in `geometry.ts` (every MCID below a `TD` or `TH`, nested nodes included).
- [ ] **FAQ [EXTRACT-018].** Failing test on `webUnits` with `kind: "faq"`: a question and two answer paragraphs give a heading unit (role `H3`, or one level below the nearest heading above, the question's text) and one `FaqItem` with the answer's text only; a question with no answer gives the heading alone; EXTRACT-023 linking still finds an entry that only the question names, so `errata.ts` reads the item with its heading.
- [ ] **Art names [EXTRACT-039].** Failing test through `buildPaths` (`isCaption` is local to it): a styled line with a weapon's name, on a page where no body text follows it before the next such line or the page's end, is a caption when that weapon is a table row or entry of the chapter; the same name above its description stays a heading; the traits after such a page keep `Weapon Traits` as their parent.
- [ ] Copy `sf2e-data/raw/corpus` of the main checkout to the scratchpad, then `bun run extract` and `bun run extract:verify`. Compare the two corpora: list every block that appears, disappears or changes its path, by book. Expected: only §3.2's spots, FAQ blocks and PC pp. 257–263. Anything else is a defect of this task.
- [ ] Check these four spots against the PDFs by eye: PC pp. 264 and 266, GMC PDF p. 116, TC PDF p. 34. Add one `verify.yaml` expectation for each, one FAQ question, and one trait of PC p. 258. Its texts are hashes, never book text.
- [ ] `bun run reserved:sweep --check`; `bun run test && bun run typecheck && bun run lint && bun run spec:check && bun run guard`; one commit per bullet above.

### Task T1: REPO-005 (telescope, #304)

**Files:** Modify `docs/specs/repo-hygiene.md`.

- [ ] List every rule REPO-005 states, rewrite it in at most 760 words, and check the list against the new text: none dropped, none added. `bun run spec:check` gives no size warning. Commit `docs: shorten REPO-005`.

### Task T2: Conditions that can't be computed (telescope, #300; §1.2)

**Files:** Modify `packages/builder/src/{attacks,strikes,area,effective,problems}.ts`, `docs/specs/builder.md`. Test `attacks.test.ts`, `strikes.test.ts`, `area.test.ts`, `effective.test.ts`.

**Produces:**

```ts
// problems.ts: the message, or undefined when `p` can be computed
export function predicateError(
  p: Predicate | undefined,
  state: State,
  owner: Owner,
  before: number,
  ctx?: EvalContext,
): string | undefined;
// attacks.ts
export interface AttackCondition {
  readonly truth: Truth;
  readonly problems: readonly BuildProblem[];
}
export function attackCondition(
  gear: Gear,
  attack: ReadyAttack,
): AttackCondition; // replaces attackTruth
```

`BuildProblem` gets `readonly effectId?: string` and `readonly mode?: string` here; T9 adds `unverified`.

- [ ] Failing tests. `bad` is a `compare` whose left side divides 10 by (weapon dice − 1), so it fails for a gun with one die and works for one with two:
  - [BUILD-042] `strikeWhen: bad` on the gun: one Strike, `situational`, and `problems` equal to one `data` problem with `item: "gun-1"`; two attack modes still give one problem; a mode's own `when: bad` adds `mode`.
  - [BUILD-036] `change("c", { strikeWhen: bad })` from the background: one problem with `entityId: "background.fixture"`, `effectId: "c"`, also with three guns.
  - [BUILD-036] `change("c", { addTraits: [{ name: "agile" }], extraDamage: [1d4 cold] }, undefined, { when: bad })`: the Strike has no `agile`, no cold dice, no note from `c`, and there is one problem. With a second gun of two dice, that gun has all three.
  - [BUILD-043] an area attack with `strikeWhen: bad`: listed, notes contain `Whether you can make this attack couldn't be worked out.` and not `Only play decides whether you can make this attack.`
  - [BUILD-043] an area attack of a `free-hand` weapon has the `This free-hand weapon can attack only while …` note; a weapon with `hands: 0` has neither free-hand note, as a Strike and as an area attack.
- [ ] Export `freeHandNotes(attack: ReadyAttack): string[]` from `strikes.ts` and call it in `area.ts`. Problems are kept in the existing `Map` keyed by owner and effect, or item and mode, so each fault is listed once across Strikes and area attacks. An effect whose `when` fails for an attack is left out before its traits, numbers and notes are read.
- [ ] Suite, checks, commit `builder: report conditions that can't be computed`.

### Task T3: Replaced slots and refused picks (telescope, #301; §1.3)

**Files:** Modify `packages/builder/src/{place,graph}.ts`, `docs/specs/builder.md`. Test `place.test.ts`, `graph.test.ts`.

**Produces** (inside `place.ts`; `placeOwned(items, state, sources): Placement` keeps its signature and owns the restart loop):

```ts
/** Names one grant of one slot: the owner's `instanceKey`, the effect id, the host's address or `body`, the slot id. */
type Replacement = string;
interface ForcedSlot {
  readonly by: Replacement;
  readonly slot: Slot;
  readonly picks: Picks;
}
interface Restart {
  /** By host and slot id: the slot the host has from the start. */
  readonly forced: ReadonlyMap<string, ForcedSlot>;
  /** Replacements that don't count any more. */
  readonly undone: ReadonlySet<Replacement>;
}
```

- [ ] Failing tests in `place.test.ts` [BUILD-034]:
  - a storage slot holding a 2-Bulk brick, replaced by one with capacity 1 that a worn item grants: the brick is `placed: false`, one `bad-placement` on it, `sheet.bulk` counts it as an unplaced item;
  - replaced by a slot of another kind that still takes the occupant: `effectiveState`, hands and Bulk follow the new slot;
  - `bag-1` with slot `s`, and `maker-1` in it granting a replacement of `s` that doesn't accept `maker-1`: `maker-1` stays placed in the printed slot, and one `bad-placement` on `maker-1`;
  - a feat's `GrantSlot` whose target matches by `hasInstalledIds` an item that sits in the slot it replaces and doesn't fit the new one: one `bad-placement` with the feat's `entityId`, no `item`;
  - `maker-a` and `maker-b` replace one slot, empty or filled: `maker-b`'s counts in every file order; when `maker-b` has no place with it, `maker-a`'s counts and only `maker-b` has a problem;
  - `maker-a` in slot `t` replaces `s`, and `maker-b` in slot `s` replaces `t`, neither new slot taking the other maker: `maker-b`'s counts, `maker-a` has the one `bad-placement`, and `s` stays as printed;
  - an undone grant whose maker has no place in the final run either: one `bad-placement` on the maker;
  - every case above, with the inventory in both orders: equal `items` and `problems`.
- [ ] Failing test in `graph.test.ts` [BUILD-014, BUILD-017], reproduced on this branch: `character/ancestry-feat-1` holds `feat.gift`; `feat.late` in the general slot trains `skill.x0` twice (the second `ON_REDUNDANT_CHOOSE_SKILL`, with the pick `skill.x1`) and then `skill.x1` with `ON_REDUNDANT_GRANT_ENTITY` giving `feat.gift`. Expected: one problem, the `illegal-pick` for `skill.x1`, and `feat.gift` stays in the ancestry slot.
- [ ] Rank. Of the grants for one slot id of one host, the highest-ranked counts: the printed slot, then graph instances in application order, then inventory items by address (`compareStrings`). One that ranks below the slot in place does nothing, also when the slot is empty.
- [ ] Placement restart. A round collects every higher-ranked grant that would replace a room with occupants. If there are any, the run stops, only the highest-ranked enters `forced`, and placement starts again. Across hosts the same rank decides, then the host's address, the slot id and the effect id. When a run ends and forced grants never applied in it, only the lowest-ranked of them moves to `undone`, and placement starts again, so a lower-ranked grant for that slot can count. An undone grant gives one `bad-placement`; if its item has a placement problem of its own in the final run, only that one is reported. `undone` only grows, and between two such moves the ranks in `forced` only rise, so this ends. `grown`, `spread` and `Change.replaced` go if nothing uses them any more.
- [ ] Refused picks. In `runGraph`, when `recheck` refuses a pick of a skill slot, the next walk starts with the exclusions of skill picks only, so every other refused pick is judged again. Skill exclusions only grow, so the limit is (stored picks + 1)² walks.
- [ ] Suite, checks; two commits, one per theme.

### Task T4: Stowed items (telescope, #301; §1.4)

**Files:** Modify `packages/builder/src/{place,activate,effective,build}.ts`, `docs/specs/builder.md` (BUILD-029, 033, and BUILD-034's sentence on passive `GrantSlot`s), `docs/rulings.md` (RULING-021). Test `place.test.ts`, `activate.test.ts`, `effective.test.ts`, `owned.test.ts`, `limits.test.ts`.

**Produces:**

```ts
// place.ts
/** `sealed`: in an extradimensional slot of an item, at any depth, where nothing works. */
export type Stowed = "stowed" | "sealed";
export interface PlacedItem {
  readonly stowed?: Stowed; /* and the fields it has */
}
export const isActive: (
  activation: Activation,
  item: Pick<PlacedItem, "effectiveState" | "invested" | "stowed">,
) => boolean;
export const isExtradimensional: (slot: Slot) => boolean; // the printed values; also used by roomsAround
```

- [ ] RULING-021 first: the ruling, sources, printed exceptions, defaults and "Revisit when" of §1.4; the full trinket quote moves to `WHILE_HELD`. Read each quoted page in the corpus. Decided by: user (2026-12-24), with cheek pouches, Hideaway Limb, other extradimensional items and toggled effects as recorded defaults. It says that the row for body slots doesn't settle Cloud Storage (PC p. 123). It also says that an invested item carries a `GEAR` term for its printed usage in its data, `worn` or held, since the other state would otherwise keep it on (PC p. 282); that an item its slot keeps working (an aeon weapon's stone, virtual storage) meets that term; and that the exceptions for Programmer's Plushie and an aeon weapon's stone cover a carried item as well as a stowed one.
- [ ] Failing table test [BUILD-029]: one item with one +1 modifier per activation, in each place.

  | Place of the item                                                                                         | PASSIVE | TOGGLED | WHILE_EQUIPPED | WHILE_INVESTED |
  | --------------------------------------------------------------------------------------------------------- | ------- | ------- | -------------- | -------------- |
  | `carried`, no container                                                                                   | on      | on      | on             | off            |
  | worn, held, wielded, implanted                                                                            | on      | on      | on             | on             |
  | `STORAGE` slot of a worn item, and of the body                                                            | on      | off     | off            | off            |
  | in a box in a worn pack; upgrade installed in a stowed gun; built-in part of a stowed item                | on      | off     | off            | off            |
  | item slot with `capacityBulk` equal to `ignoredBulk`, of a worn item and of an implanted one; a box in it | off     | off     | off            | off            |
  | ordinary slot whose ignored Bulk an effect raises to its capacity                                         | on      | off     | off            | off            |
  | body slot with the two equal                                                                              | on      | off     | off            | off            |

  `TOGGLED` "on" is a `situational` line.

- [ ] More failing tests: a stowed invested item still counts in `limits.invested.used` [BUILD-040]; a `GEAR` term reads a stowed item as `carried` [BUILD-029]; a granted item's training from the graph stays when it is stowed [BUILD-029]; a stowed item's `WHILE_EQUIPPED` `ModifyItem`, `GrantSlot` and `GrantHands` do nothing [BUILD-036, 034]; its `PASSIVE` change of grade counts (a change of grade is `PASSIVE` or `TOGGLED`, else a `data` problem); a sealed item's `PASSIVE` change of grade, `ModifyItem`, `GrantSlot` and `GrantHands` do nothing and give no problem (the `GrantHands` case uses a bought item, since a granted one keeps the graph's hands) [BUILD-033, 034, 036]; a stowed item's `TOGGLED` change of grade gives no note [BUILD-033]; an item in a chamber whose extradimensional slot exists only through that item's own change of grade ends with one `bad-placement`, in both file orders [BUILD-033].
- [ ] `settle` in `place.ts` sets `stowed` from the room and the host's own `stowed` (`sealed` wins). `settleItems` in `build.ts` treats a sealed regrader as one without a place: its address joins `without`, which only grows, and everything is worked out again. `misgraded` leaves out an item that is sealed in the final placement; one that ends up placed and not sealed gets its `bad-placement`.
- [ ] `isActive` is the only place that decides this; the callers in `activate.ts`, `effective.ts` and `place.ts` pass the item. The note that `gradeChanges` gives for a `TOGGLED` change of grade is dropped by the final placement when the item is stowed or sealed.
- [ ] Suite, checks, commit `builder: stop most effects of stowed items`.

### Task T5: Placement speed (telescope, #312; §1.5)

**Files:** Modify `packages/builder/src/place.ts`, `packages/builder/src/owned.ts` (`ownedEntries`), `docs/specs/builder.md` (BUILD-034, BUILD-046). Create `packages/builder/src/speed.test.ts`, `packages/builder/test/fixtures/speed.ts`.

**Produces** (`test/fixtures/speed.ts`), used by T6 and T7:

```ts
export type Sized = (n: number) => ReturnType<typeof character>;
/** The best build time of `runs` at `n` and at `4 * n`, in ms, after one warm-up each. */
export function growth(
  make: Sized,
  n: number,
  runs?: number,
): { small: number; large: number };
/** The inventory in a fixed pseudo-random order. */
export function shuffled<T>(items: readonly T[], seed: number): T[];
/** `n` packs of negligible Bulk, each in the one before; with a capacity, or without one and of 1 Bulk each. */
export const nestedPacks: (kind: "negligible" | "no-capacity") => Sized;
```

- [ ] BUILD-046 text (§1.5, with the chain it doesn't cover), then the tests `[BUILD-046] nested packs`, one per kind: `large / small < 10`. The rule for `n` in T5–T7: the finished code takes about 20 ms at `n`; the test asserts, and the requirement states, at least 5 ms, so that a faster machine passes. Show the failure first on the old code at a size it can finish, by ratio alone, and put both timings in the task report.
- [ ] A results test `[BUILD-034]`: for 200 generated inventories (seeds 1–200; hosts of Tiny, Medium and Large size, negligible, light and 1–3 Bulk items, capacities, an extradimensional and a `bulkIncluded` slot), `items`, `problems` and `sheet.bulk` equal a snapshot hash taken before the change, and are the same after `shuffled`.
- [ ] `ownedEntries` groups `file.inventory` by `in` once.
- [ ] `Room` gets `outer?: Room`, the next slot outwards that its contents count in and that has a `capacityBulk` (`roomsAround`'s rules decide where the chain ends), and `sizes: ReadonlySet<Size>`, the host sizes from there outwards, shared with the outer room when equal. `loadsWith` follows `outer`, and returns nothing when the item adds 0 tenths for every size in `sizes`.
- [ ] Suite, checks, the build of 30 worn items no slower than before (best of 5, both timings in the report); commit `builder: place nested items faster`.

### Task T6: Owned items and grade changes (telescope, #298; §1.5)

**Files:** Modify `packages/builder/src/owned.ts`, `docs/specs/builder.md` (BUILD-033). Test `owned.test.ts`, `speed.test.ts`, `test/fixtures/speed.ts`.

- [ ] Failing test `[BUILD-046] grade changers`: `growth(gradeChangers, n)`, where `gradeChangers(n)` has `n` worn items that each raise their own gun's grade (`PASSIVE`). T5's bound and rule for `n`; the old code fails from 64 to 128 already.
- [ ] Results test `[BUILD-033]`: the snapshot method of T5 for generated grade changers that chain (one raises the next), overlap (two reach one item), reach built-in parts and change what parts there are.
- [ ] `Collection` gets `regrade(changes: readonly GradeChange[]): readonly Address[]`, which rebuilds only the items the changes match, with their built-in parts, in place, and returns their addresses; `collectOwned` reads unread changers from an address-ordered queue fed by these, and checks each again when it takes it, since its part or effect may be gone. A rebuilt item's problems replace its earlier ones. Changes that name `itemIds` find their items through an index by item and base item id.
- [ ] Suite, checks, commit `builder: update only the items whose grade changes`.

### Task T7: Replacement slots (telescope, #298; §1.5)

**Files:** Modify `packages/builder/src/{graph,slots,legality,state,predicate,stats,training}.ts`, `docs/specs/builder.md` (BUILD-014). Test `graph.test.ts`, `speed.test.ts`, `test/fixtures/speed.ts`.

- [ ] Failing test `[BUILD-046] replacement slots`: `growth(replacements, n)`, where `replacements(n)` trains `n` skills twice and fills each replacement slot with a skill of its own. T5's bound and rule for `n`.
- [ ] Results tests `[BUILD-014]`, each compared with what the full rerun gives: a held pick whose skill is read by a later redundancy check, by a `PROFICIENCY_AT_LEAST` term, by another slot's pick, by a mirror, and by the skill cap of professional weapons; and one read only through its own slot. Snapshot test over the existing fixtures' characters.
- [ ] `State` gets `asked?: (skill: string, by?: string) => void`, set by the walk and called wherever a reader asks whether or how one skill or Lore is trained, with the slot key when a slot's own judgement asks. `Walk.withoutSkillPick(key, training)` returns `undefined` (the caller then leaves out that one training) unless something other than `key` asked for `training`; else it reruns. Recording stops when the walk is finished, so `recheck` and the option lists ask for nothing.
- [ ] A reader that looks at all trainings at once during the walk counts as asking for each.
- [ ] Without any rerun, 32 → 128 slots still take 14.9 times as long (plan review). So: `keyedTrainings` is worked out once per state of the walk and extended as trainings are added; `instanceOrder` reads an index; `entitySlots` for one key (`train`, `updateSlot`) computes that slot alone; `checkPicks` judges a pick without the slot's full option list; effects are found by id through an index, not by a scan; `untrainedIn` reads a count per skill instead of building a set of all trained skills for each slot; `redundantSkills` reads an index of the highest rank per skill instead of building a set of all earlier trainings for each grant; the option lists of filled slots share one list of untrained skills, to which each adds those of its own picks that nothing else trains. Profile after each and stop when the test passes; report what was left out. A prototype without reruns, mirrors or the recording of `asked`, and without the `instanceOrder` and `checkPicks` steps, took 7.2 to 7.7 times as long for 128 → 512 slots and 8.0 to 9.5 times for 256 → 1,024, so the margin is small.
- [ ] If the bound isn't met after these steps, go on from what the profile shows. If it still isn't met, stop and bring the measurements to the user; don't raise the bound.
- [ ] Suite, checks, commit `builder: rerun the graph only for picks that something read`.

### Task T8: The second walk (telescope, #299; §1.1)

**Files:** Create `packages/builder/src/graph-second.ts`, `graph-second.test.ts`. Modify `packages/builder/src/graph.ts`, `docs/specs/builder.md` (BUILD-045).

**Produces:**

```ts
// graph.ts
/** A grant, by its grantor's name and by what in it grants: the same in both walks. */
export type GrantName = string;
export interface Instance {
  readonly name: GrantName; /* and the fields it has */
}
export interface GraphRun {
  /** What each merged grant was merged into, by their names. */
  readonly merged: ReadonlyMap<GrantName, GrantName>;
  /** The names of the placements the run reached, dropped ones included. */
  readonly placementNames: ReadonlyMap<Placement, GrantName>;
  /** The prerequisite checks of merged feat grants. */
  readonly mergedChecks: ReadonlyMap<GrantName, PlacementInfo["check"]>;
  /** The prerequisite checks of refused second lineage feats. */
  readonly refusedChecks: ReadonlyMap<GrantName, PlacementInfo["check"]>;
  /** The picks that apply, by choice key, in stored order. */
  readonly applying: ReadonlyMap<string, readonly Pick[]>;
  /* and the fields it has */
}
// graph-second.ts
/** The run without unverified grants and uncommon picks; undefined when there are none. */
export function verifiedRun(
  input: GraphInput,
  first: GraphRun,
  settled: {
    readonly dropped: ReadonlySet<Placement>;
    readonly unverified: ReadonlySet<Placement>;
  },
): GraphRun | undefined;
/** By index in `first.instances`: whether the instance stands unverified. */
export function unverifiedAfter(
  first: GraphRun,
  second: GraphRun | undefined,
): readonly boolean[];
```

- [ ] Failing tests [BUILD-045], each with the background's grants in both orders, on `instances`, addresses and `unverifiedAfter`. `feat.doubt` has a text-only prerequisite, so it stands unverified:

  | Case                                                                                                     | Expected                                                                             |
  | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
  | `feat.doubt` and the background both grant `item.orb`                                                    | one copy, `granted:item.orb`, verified                                               |
  | The same with `separate: true` on both                                                                   | two copies, the doubted one unverified; both keep their first-walk addresses         |
  | `feat.doubt` and the background both grant `feat.gift`, which trains a skill                             | `feat.gift` verified                                                                 |
  | `feat.doubt` and `feat.sure` both grant `feat.a`, which grants `feat.c`, whose prerequisite is text only | `feat.a` verified, `feat.c` unverified                                               |
  | The same with a prerequisite of `feat.c` that fails                                                      | `feat.c` isn't in the second run                                                     |
  | `feat.doubt` grants lineage feat A, `feat.sure` another lineage feat B                                   | A unverified; B, which only the second walk makes, has a name and address of its own |
  | The same with a prerequisite of B that fails                                                             | B isn't in the second run                                                            |
  | An uncommon language picked, nothing else unverified                                                     | there is a second run, without the language                                          |
  | An uncommon class with additional skills; an uncommon deity with a divine skill                          | those trainings aren't in the second run                                             |
  | Two verified feats grant `feat.doubt`                                                                    | `feat.doubt` and what it gives unverified                                            |
  | `feat.sure` trains a skill `when` another is trained, which only `feat.doubt` does                       | the training isn't in the second run                                                 |
  | A replacement pick for training that only `feat.doubt` made redundant                                    | the pick isn't in the second run                                                     |
  | Two replacement picks, of which one slot place is left                                                   | the first stored pick applies                                                        |
  | A second copy that only the second walk makes, with `grantedGear` for `granted:item.orb`                 | its address isn't one of the first walk's; the entry stays with its copy             |
  | An item in a host that only `feat.doubt` grants                                                          | the host is absent                                                                   |

- [ ] Names. A picked root's name is its choice key and pick index; the progression, a variant and the patron deity have `root` and their entity id. Any other's is its grantor's name with the effect id, choice key and pick index, `advancement` and index, `subclass`, or the unarmed attack's id. When the first walk merges a grant into one of the **same** entity (`repeatsFixedFeat`, `copyKeys`), it records `merged` and, for a feat, `mergedChecks`; these checks give no problem. A refused second lineage feat is another entity, so it isn't a merge, but its prerequisite check is recorded in `refusedChecks` in the same way.
- [ ] The second walk is `Walk` with a `plan`: the grants to leave out by their own name (uncommon picks, placements in `unverified` or `dropped` through `placementNames`, and merged or refused feats whose check on the first run's final state isn't true), `merged` to translate a grant's name into the one it had in the first walk before its children are named, the `Owner` and address of each first-walk name, the addresses in use, and `applying` instead of judging. A grant's own name is tested before it is translated, and `rootPicks` lose the uncommon root picks. `applying` loses every pick of an uncommon entity, also one that grants nothing, such as a language; one such pick is enough for a second walk. A slot takes its applying picks in stored order up to its count or budget, a skill slot's skills and Lore apart. It runs through `settledWalk` once, without `recheck`.
- [ ] Suite, checks, commit `builder: walk the graph again without unverified grants`.

### Task T9: Marks from the second build (telescope, #299; §1.1)

**Files:** Create `packages/builder/src/assemble.ts`. Modify `packages/builder/src/{build,effective,owned,loadout,bulk,pipeline,verified,training,graph,state,types,problems}.ts`, `docs/specs/builder.md` (BUILD-024, 026, 030, 031, 033, 036, 041, 044, 045). Test `verified.test.ts`, `build-gear.test.ts`, `build.test.ts`, `training.test.ts`, `speed.test.ts`.

**Produces:**

```ts
// types.ts: BuildProblem, ModifierLine and Part each get
readonly unverified?: true;
// state.ts: Training, and training.ts: GearTraining, each get
readonly unverified?: boolean;
// owned.ts, CollectOptions
/** Leave out bought and replacement items that are unverified, with their parts and changes of grade, and every uncommon pick in an owned item's choices. */
readonly onlyVerified?: boolean;
// assemble.ts: one graph run's items, then its sheet
export function settleGear(run: GraphRun, how: { readonly file: CharacterFile; readonly unverified: readonly boolean[]; readonly onlyVerified: boolean }): SettledItems;
/** The addresses at which `sure` has no item or another entity; none without `sure`. */
export function doubtedItems(now: SettledItems, sure: SettledItems | undefined): ReadonlySet<Address>;
export function sheetOf(run: GraphRun, items: SettledItems, unverified: ReadonlySet<Address>, how: SheetInput): {
  readonly sheet: Sheet;
  readonly problems: readonly BuildProblem[];
}; // SheetInput: what `build` works out before (attributes, variants, entities, root entities)
// problems.ts
/** `now` with each problem that `sure` lacks flagged. */
export function markProblems(now: readonly BuildProblem[], sure: readonly BuildProblem[]): BuildProblem[];
```

- [ ] First commit, no change in behaviour: move the item, loadout and sheet stages of `build.ts` into `settleGear` and `sheetOf`, with the suite unchanged and green.
- [ ] Failing tests, each in both file orders:
  - [BUILD-026] a common and an uncommon worn item both train `skill.spare`: rank and total verified, and the rank's part names the common item; an uncommon one alone: unverified;
  - [BUILD-031] the same for weapon and armor training;
  - [BUILD-045] an uncommon language, picked in the graph or in a common owned item's choice, with nothing else unverified: the language is unverified, and everything else is verified (the existing tests in `build.test.ts`, `build-gear.test.ts` and `pipeline.test.ts` that expect the mark stay green);
  - [BUILD-026] an uncommon ancestry and a common class train one skill: verified; a modifier whose `when` only an uncommon item meets: its number unverified;
  - [BUILD-034, 044] an uncommon item swaps a container's slot for an equal one: capacity and Bulk verified; two changes of an armor's Strength threshold, one unverified, that end at the same number: verified; two tenths that round to one Bulk: `carried` verified, the item's own line unverified;
  - [BUILD-033] a verified and an unverified copy of one item: only the second is marked; a built-in part that is there only through an unverified change of grade is marked, and so is what is built into it;
  - [BUILD-024, 036, 041] a line from an unverified source has `unverified: true` when the total is equal; what counts only without the unverified source is an unverified line of 0;
  - [BUILD-030] a problem that only the first build has is flagged, one that both have isn't, one that only the second has isn't listed, and a graph problem is never flagged; two problems that differ only in `message` are the same.
- [ ] Failing robustness tests [BUILD-045]: every root pick uncommon (Review Focus 1); one uncommon bought item and a graph with nothing unverified still give a second sheet; nothing unverified at all gives one walk and one `sheetOf` (a spy or counter); a feat with a text-only prerequisite leaves final attribute modifiers alone.
- [ ] `build` settles the first run's items. A second build is needed when `verifiedRun` returns a run or the first run's items have an unverified one (`unverifiedAddresses`) or an uncommon pick in their choices; it uses that run, or the first when there is none, with `onlyVerified: true`. Then `doubtedItems`, both `sheetOf`, `markDifferences` and `markProblems`. `Build.items` takes its marks from `doubtedItems`, and `unverifiedAfter` replaces `unverifiedInstances`. `best()` prefers a verified training at equal rank, then the earlier one.
- [ ] In `verified.ts`, a total, rank, limit or entry is unverified exactly when `sure` lacks it or differs, whatever mark it came with (`mark`, `stat`, `bulk`). `ModifierLine`, `Part` and Bulk lines keep their mark by source as well. The marks by source on totals (`pipeline.ts`, `bulk.ts` and wherever else a total gets one) go.
- [ ] Delete what this replaces: `Owned.isDoubtful`, `withDoubtedParts`, `effectiveItems`' `sure` argument and `verified` result, `doubtsSheet`, `Loadout.judged` where only the partial build used it, and the parts of `loadout.ts` and `bulk.ts` that compute a second value beside the first (`Amount.sure`). `rg` finds none of these names afterwards.
- [ ] `[BUILD-045]` in `speed.test.ts`: the build of the gear character with one uncommon item takes less than three times that with the item common. Suite, checks; commits: the move, the marks, the problems, the removals.

### Task T10: Invested items and the rules texts (telescope, #301)

**Files:** Modify `packages/builder/src/{place,limits}.ts` and each caller of `isActive`, `docs/rulings.md` (RULING-021, RULING-050), `docs/specs/builder.md` (BUILD-029, 034, 040). Test `place.test.ts`, `limits.test.ts`, `build-gear.test.ts`.

**Decided by the user (2026-12-25):**

1. An item still marked `invested` counts toward the invested limit in every state, `elsewhere` included (PC p. 282).
2. A toggled effect of an item with the invested trait applies only while the item is invested and worn, held, wielded or implanted. Toggled effects of other items are unchanged.

**Produces:** `isActive(activation, place)` stays the only judge of both. Its second argument also says whether the item has the invested trait (`needsInvesting: boolean`), read from the entity's printed traits, not from a `ModifyItem`.

- [ ] Specs first: BUILD-029 and BUILD-040 state decisions 1 and 2.
- [ ] Failing tests:
  - [BUILD-040] an invested item `elsewhere`, and one in an `elsewhere` container, count in `invested.used`; one past the limit gives `too-many-invested`; one without a place or on a companion still doesn't count;
  - [BUILD-029] a toggled effect, toggle on, of an item with the invested trait: applies when invested and worn, held, wielded or implanted (one test each); adds nothing, not even a note, when not invested, when only carried, when stowed and when `elsewhere`; the same effect on an item without the trait applies while carried and not invested;
  - [BUILD-029] the same for a toggled `ModifyItem`, a toggled `GrantHands` and a toggled effect of a granted item, since each has its own caller of `isActive`;
  - [BUILD-049] an uncommon item past the limit while `elsewhere`: `invested` is unverified.
- [ ] Implement in `isActive` and `limits.ts`. No caller keeps a copy of the rule.
- [ ] RULING-021:
  - "Elsewhere": such an item counts toward the limit while marked invested. "No general rules", not "no rules", for an item left behind.
  - `TOGGLED`: decision 2, citing PC p. 282 (Activating Invested Items). An activation with the manipulate trait needs the item held or touched with a free hand; the player judges that.
  - "In use" for held, wielded or implanted is the project's reading of "worn" (PC p. 282).
  - Removal ends investiture by the book (PC p. 282), unless the item's own rule says otherwise, as an aeon stone's does (p. 283). Here the flag stays until the player clears it, for items in virtual storage too (TC p. 9). Quote the removal sentence.
  - `PASSIVE`: the null space chamber (PC p. 284), the null-space holster (TC p. 133) and the extradimensional cavity (TC p. 117) print the rule; for others it is an inference. The holster is the exception to "holsters are worn" and has a `STORAGE` slot; the cavity is an item's slot, not the body's.
  - Quote PC p. 447 on an extradimensional item in an extradimensional space. A space of the body departs from it: such an item keeps its passive effects there. Point to RULING-050, which covers Bulk and capacity, and have RULING-050 point back.
  - "Carried with no container" is a modelling choice: PC p. 234 knows only held, worn and stowed.
  - An aeon weapon in an extradimensional space gives nothing: "nothing works" wins over PC p. 255.
  - Mention the tactical smuggler's grip (PC p. 274), whose space no slot shows, and aeon armor, which gives the stone's benefits only while worn (TC p. 88).
  - The gear term for a printed usage applies to toggled as well as `WHILE_INVESTED` effects.
  - "Decided by": the user, 2026-12-25, for decisions 1 and 2. "Implemented in" also lists BUILD-034 and `ITEM_STATE_CARRIED`.
- [ ] BUILD-029 cites PC p. 235 and GA p. 96 in place of p. 219. BUILD-034 cites RULING-021 for the stowed and `elsewhere` states, and PC p. 272 for `exclusiveGroups`.
- [ ] Wording agrees with sf2e-schema's final `docs/model.md` and the `ACTIVATION_*` annotations: read them at the head of the `s5g-follow-ups` branch there. Each requirement stays under 800 words. No text from the corpus beyond short mechanics quotes in the ruling.
- [ ] `Rules:` lines above the changed code from `bun run corpus cite`; `check-citations` over telescope.
- [ ] Mutation-check the new tests. Suite and checks; commits: the limit, the toggles, the rulings.
- [ ] New RULING-065, hands where no book prints a number (approved with the design, §3.1, 2026-12-24; status rules-silent): a held shield is 1, a compact, irising or phase shield too, since raising it needs the hand (PC pp. 250–251); a shield that isn't held is 0: `installed` ones (PC p. 250), the independent obstructobot (TC p. 93), the Chitinous Shield (GA p. 39); the solar strike is 1 (GG p. 164); installed weapons are 0 (TC p. 111; RULING-043 for the slot's number); the injection shotgun's cell is blank (TC p. 100), and 2 is a default taken from Archives of Nethys: confirm the value there and give the page in "Evidence searched". Revisit when errata fill in a value. Implemented in: sf2e-data DATA-002 and `sources/README.md`.
- [ ] Design doc: DATA-013 goes from the two lists of changed requirements (lines 135 and 225); nothing in §3.1 changes it.

### Task C1: Citations and the schema release

- [ ] In the sf2e-data worktree, with the rebuilt corpus: `bun run corpus check-citations` over the three worktrees. Correct each changed `Rules:` line or annotation in its repo with `corpus cite`; in sf2e-schema also `bun run generate`.
- [ ] sf2e-schema: `version` 0.10.1, `## 0.10.1` in `CHANGELOG.md` starting `PATCH:`, and the pins in `README.md` and `docs/versioning.md`. `bun run release:check && bun run breaking && bun run test`.
- [ ] Pre-PR review of S1 with C1 (F1's steps), then PR S: the user approves the description, then the merge. Wait for the tag `v0.10.1`.

### Task P1: Pins (sf2e-data ‖ telescope)

- [ ] sf2e-data `package.json`, and telescope `packages/{builder,ruleset,character}/package.json`: `#v0.10.1`, then `bun install`, and what else names the pin: RULESET-001, sf2e-data's `README.md` and `sources/README.md`, found with `rg 'v?0\.10\.0'`. Full checks in both; commit `Pin sf2e-schema v0.10.1`.

### Task F1: Living specs, audit, reviews, pull requests

- [ ] Update living specs and run `spec-gap-audit` in each repo. Close each gap.
- [ ] Spec compaction of what the branch touched; the requirements stay whole.
- [ ] Mutation-check the new tests: undo each fix in turn and see its test fail.
- [ ] `legal-check` in sf2e-schema, sf2e-data and telescope.
- [ ] Compare the builds of the existing test characters on `origin/main` and on the branch. Explain each difference by a requirement above.
- [ ] Pre-PR: full checks, one fresh `reviewer` per repo and one across repos, a `rules-reviewer` on RULING-021 and the annotations, then fix waves until nothing Critical or Important is open.
- [ ] PRs in the order G, S, D, T: description approved, commits signed, pushed, CI and CodeQL green, merge approved. After PR G, the user pulls guard-git 0.1.11 into the three host repos.
- [ ] Board: #302 to S6; #303 linked to §5 with the backlog as parent; finished sub-issues closed, then #309.
