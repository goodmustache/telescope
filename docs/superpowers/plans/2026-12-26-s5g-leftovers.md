# S5g leftovers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the six sub-issues of telescope#320 (#321–#326) in four repos.

**Architecture:** Eight streams, each with its own branch, worktree, task reviews, spec audit, pre-PR review and pull request. No stream waits for another to start, and only the merges of C and F wait for another.

**Tech Stack:** Bun, TypeScript (tsrs), vitest, Oxlint, protobuf (buf).

**Spec:** [design](../specs/2026-12-26-s5g-leftovers-design.md)

## Where we are

| Part                                          | Status            |
| --------------------------------------------- | ----------------- |
| Design                                        | Approved          |
| This plan                                     | Approved          |
| **Streams A–G and R**                         | **→ In progress** |
| Closing: comparison, board, corpus, worktrees | Not started       |

## Streams

T = telescope, S = sf2e-schema, D = sf2e-data, G = guard-git. In T, `src/` is `packages/builder/src/`. A stream edits a shared spec file only in the requirements listed for it.

| Stream        | Repo, branch                  | Issues     | Files it owns                                                                                                                                                                  | Requirements                                 |
| ------------- | ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| A Captions    | D `s5g-leftovers`             | #323       | `tools/extract/{paths,stages}.ts`, `tools/extract/overrides/`, `tools/extract/verify.yaml`, `tools/test/extract/`, `docs/specs/extraction.md`                                  | EXTRACT-039                                  |
| B Data checks | D `s5g-leftovers-refs`        | #324       | `tools/refs.ts`, `tools/test/refs.test.ts`, `docs/specs/data-pipeline.md`                                                                                                      | DATA-013, 014                                |
| C Schema text | S `s5g-leftovers`             | #325       | `proto/`, `gen/`, `docs/model.md`, `test/model.test.ts`                                                                                                                        | none                                         |
| D Headings    | G `s5g-leftovers`             | #326       | `spec-check.mjs`, `test/spec-check.test.ts`, `docs/spec.md`                                                                                                                    | GUARD-013                                    |
| R Ruling      | T `s5g-leftovers`             | none       | `docs/rulings.md`, this plan and the design                                                                                                                                    | new RULING-066                               |
| E Items       | T `s5g-leftovers-items`       | #322, #326 | `src/{place,owned,types,pipeline}.ts` and their tests, the tests that cite BUILD-050                                                                                           | BUILD-036, 041, 043, 047, 049; new BUILD-050 |
| F Grant walk  | T `s5g-leftovers-grants`      | #321       | `src/{graph,build,prerequisites,graph-placements}.ts`, `verifiedRun` in `src/graph-second.ts`, their tests, `src/graph.test.ts`, `src/speed.test.ts`, `test/fixtures/speed.ts` | BUILD-003, 019, 046                          |
| G Second walk | T `s5g-leftovers-second-walk` | #321, #326 | `unverifiedAfter` in `src/graph-second.ts`, `src/graph-second.test.ts`                                                                                                         | BUILD-045                                    |

F puts its tests in `build.test.ts`, `prerequisites.test.ts` and `graph.test.ts`, never in `graph-second.test.ts`.

## Waves

Everything in a wave runs at the same time. A stream goes to its next step as soon as its own step is done; a wave isn't a gate.

| Wave | Runs in parallel                                                   | Depends on                                             |
| ---- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| 1    | A1 ‖ A2 ‖ B1 ‖ C1 ‖ D1 ‖ E1 ‖ F1 ‖ G1 ‖ H1 ‖ R1                    | Approval of this plan                                  |
| 2    | A3 ‖ E2 ‖ F2, F3 ‖ stream close and pull requests of B, C, D, G, R | A3: A1, A2. The rest: the task before it in its stream |
| 3    | Stream close and pull requests of A, E, F ‖ H2                     | H2: G for its own comparison, F for the full one       |
| 4    | X1                                                                 | The last branches are ready                            |

**Merge order:** R before C and before F, which cite RULING-066: R is one small documentation change, so it merges first. A before C, which cites a heading path that only A's corpus has. B, D, E and G merge at any time. Of two streams in one repo, the later one rebases on the new `main` and reruns its checks.

**What could still leave one stream alone:** A (extraction of every book) and F (the largest change) are the long ones. They are in different repos, start in wave 1 and need nothing from each other. Your approvals don't hold up other streams either: each description comes to you when its stream is ready.

## Global Constraints

- Every change is test-first, and each new test is mutation-checked: remove the guard or argument it covers and see it fail.
- Test runs share two slots, `lockf -k <tmp>/test-1.lock` and `test-2.lock`. A targeted run takes one; telescope's full `bun run test` takes both.
- Within a stream one agent edits at a time. Reviews of a finished task run while the stream's next task is written.
- Commit unsigned while working, one commit per theme; run `bun scripts/repo-guard.mjs` before each commit. Fixes amend the commit they belong to.
- Subagents get an explicit model, use the LSP for `.ts` and `.proto` and `rg` elsewhere, and get the prototype of their task, where there is one, as a reference without tests.
- No corpus text in repos, issues or pull requests; corpus output goes to a folder outside the repos (`--out`).
- Docs, code and commits state the current behaviour only.
- If a fix needs more than its design section says, stop and report; it becomes a sub-issue or goes to the user.

## Stream close (the same for every stream)

- [ ] Living specs match the code; run `spec-gap-audit`, then compaction of the requirements the stream touched, then `bun run spec:check`.
- [ ] Full checks: `bun run checks` and `bun run test`; in D also `bun run validate`.
- [ ] Pre-PR review of the branch by a fresh `reviewer`; for A, C, E, F and R also a `rules-reviewer`; `legal-check` for A, C and R. Fix waves until no Critical or Important finding is left.
- [ ] Description to the user. After the OK: sign the branch, `repo-guard --commits`, push, open the pull request, wait for CI and CodeQL. Merge after the user's OK.
- [ ] Tick the issue's checkboxes with the pull request that closes them.

## Review Focus

- A saved character with one pick stored for two grants that shared a key: the first grant keeps the pick, the second opens an empty choice, and nothing is an `orphaned-pick` (F3).
- The same toggle id in two variants of one item is valid (B1).
- A heading at the foot of a page whose text starts overleaf stays a heading (A1, exceptions; A3, page review).
- An unverified armor that placement found, with an irremovable one placed late: the second build may choose another armor, and the mark says so (E1).
- A heading of closing marks only (`## ##`), and one that ends in an escaped or unspaced `#` (D1).

---

## Stream R: ruling (telescope)

### Task R1: RULING-066

- [ ] Add RULING-066 to `docs/rulings.md` in the log's form. **Status:** `ambiguous`. **Ruling:** a grant of a named feat is enough, also when its prerequisite isn't met and the entry prints no waiver; the data sets `ignorePrerequisites`. A feat picked from a granted choice needs its prerequisite unless the entry waives it (Adorable Face, GA p. 43). A feat gained through an archetype feat needs its prerequisite too, unless the entry waives it (Pharmacologist Dedication, TC p. 69). **Official text:** for, PC pp. 16 and 41; against, PC p. 174 ("You must always meet any prerequisites of the feat you gain in this way"), PC p. 452, and the entries that waive in words. **Decided by:** user (2026-12-26). **Implemented in:** BUILD-019 and the data of each book.
- [ ] It lists the 14 level-1 entries: PC Early Stage Barathu (p. 47), Metabolic Manipulation (p. 48), Akitonian Kasatha and Kasath Survivalist (p. 55), Skitter Raised and Hug Master (p. 72), Tech Support (p. 96); GA Generic Dictionary (p. 20), Bloodfilter Orocoran (p. 164), Nonthreatening Visage (p. 190), Hylaxian Diplomat Trox (p. 194); GG Xenobiologist (p. 97); TC Getaway Driver and Maker (p. 31).
- [ ] A `rules-reviewer` checks quotes and pages. Commit `docs: rule that a granted feat needs no prerequisite`.

## Stream A: captions (sf2e-data)

### Task A1: Captions by position

**Files:** modify `tools/extract/paths.ts` (`isCaption`), `docs/specs/extraction.md`; test `tools/test/extract/paths.test.ts`.

**Produces:** no new export. `isCaption(u)` returns false for the four exceptions of the design, in their order.

- [ ] **Spec:** in EXTRACT-039 replace conditions (b) and (c) of "Art caption" with the rule and its four exceptions, and remove the "Hellknight" known limit from "Names on art".
- [ ] **Tests** `[EXTRACT-039]`, one `it` per row; each page has a line of body text first unless the row says otherwise. Rows 1, 2, 5 and 7 fail today; the others guard the exceptions, so mutation-check them once the rule is in:

  | Page, in tag order                                                                            | Result                                                        |
  | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
  | text, styled "MEDKIT", styled "MAGBOOTS"; no outline node for either                          | both `caption`; next page's rules stay under the open section |
  | styled "HELLKNIGHT" (outline node here), text, styled "HELLKNIGHT"                            | first heading, second caption                                 |
  | text, styled "ESCAPE", styled "POD"; outline node "Escape Pod" on this page, then on the next | headings in both cases                                        |
  | only styled "AMMUNITION"                                                                      | heading                                                       |
  | two styled lines and nothing else                                                             | both captions                                                 |
  | text, styled "GRENADES"; a chapter table has a row with only "Grenades" filled                | heading                                                       |
  | text, styled "PLASMA PIKE", styled "LASER"; the next entry heading is "PLASMA PIKE"           | "PLASMA PIKE" is a caption                                    |
  | text, styled "LASER"; the next entry heading is "LASER"                                       | heading                                                       |
  | styled "MEDKIT", text                                                                         | heading                                                       |

- [ ] Reverse the five declared tests (3692, 3756, 3766, 3785, 4988), adding text to a page that holds only the name; give the three accidental fixtures (2310, 2331, 2369) a line of text after their last heading. Run `bun --bun vitest run tools/test/extract`: only the four new rows above and the reversed tests fail.
- [ ] Implement; group titles are the rows of a chapter's tables whose other cells are all empty. Rerun: all pass. Any other failing test means the rule is wrong: stop.
- [ ] Set `paths: 16` in `tools/extract/stages.ts`. Commit `fix: read styled names at the foot of a page as captions`.

### Task A2: Corpus before the change (`corpus-runner`, no edits)

- [ ] From a scratch checkout of `origin/main`, extract every book and web page with `--out <tmp>/before`. Write the comparison script in `<tmp>`: per block, page, kind, heading path, entry and `textSha`, reporting kind changes, path changes, and blocks lost or gained.
- [ ] Check the script on `before` against itself: no difference.

### Task A3: Weapon tables, proof

**Files:** create `tools/extract/overrides/{player-core,tech-core}.yaml`; modify `tools/extract/verify.yaml`.

- [ ] Extract with A1 into `<tmp>/after`. Write the 22 `headings` overrides (PC PDF 265–268; TC PDF 96, 100, 101) and those of the captions on TC PDF 97. The unarmed attack table (PDF 265) gets `[Equipment, Weapons, Weapon Descriptions, Unarmed Attacks]`, and the other Player Core tables the same parent, with "Weapon Improvements" (PDF 268) directly under it, since it isn't only about ranged weapons. Tech Core has no "Weapon Descriptions": its tables go under `[Tech Gear, Weapons, Melee Weapons]` or `[Tech Gear, Weapons, Ranged Weapons]`. All nine captions of TC PDF 97 (Plasma Pike and the three under "Monowhip" among them) get `[Tech Gear, Weapons]`, since four of them are ranged weapons.
- [ ] `verify.yaml`: one check for each page listed in #323, with the block that was misplaced (Holoskin or Magboots, PC PDF 241; an appendix block of AC PDF 214 and 215; the unarmed attack table), or the name as a `caption`.
- [ ] Extract again and compare. A `rules-reviewer` checks each heading that became a caption and each moved block against its page. Expected: about 130 names become captions in the six core books, none the other way; `staleOverrides` is empty; `bun run extract:verify` passes. A lost heading goes back to A1.
- [ ] New path levels pass `reserved-terms.yaml` (EXTRACT-012). `corpus check-citations` over T, S (branch C) and D: no failure.
- [ ] Commit `fix: file the weapon tables beside the weapon descriptions`.

## Stream B: data checks (sf2e-data)

### Task B1: Toggle ids and blamed files

**Files:** modify `tools/refs.ts` (`scopeOf`, `spellcastingErrors`, reference closure), `docs/specs/data-pipeline.md`; test `tools/test/refs.test.ts`.

- [ ] **Spec:** DATA-013 lists `Effect.toggleId` among the ids unique in one list, and says that one id in two lists is one toggle. DATA-014's selector key error, and an unknown reference or key, go to the latest file that holds it or that brings the fault about.
- [ ] **Failing tests:**

  | Test                                                                                                                                  | Expected                                                                 |
  | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
  | `[DATA-013]` two effects of one list with `toggleId: "glow"`                                                                          | one error, `` duplicate toggle id `glow` `` with the list's usual suffix |
  | `[DATA-013]` the same id in two variants, and in the entity and a variant                                                             | no error                                                                 |
  | `[DATA-014]` file 1 has the selector's key under a target that takes any key; a PATCH in file 2 changes only the target to `SPELL_DC` | the error is on file 2                                                   |
  | `[DATA-014]` a later PATCH that touches neither                                                                                       | the error stays on file 2                                                |
  | Closure: file 1 sets one of the two fields that make a string an id, file 2 the other                                                 | the error is on file 2                                                   |

- [ ] Run `bun --bun vitest run tools/test/refs.test.ts`: the first, third and last fail. For the closure use a Selector's `target` and `key`, and a Term's `kind` and `value`.
- [ ] Implement: check `toggleIds.has` before adding; call `latestCause(resolved, faulty)` at the key error, and in the closure with the test for that key or id. The closure's `Written` type (134–137) and its fixtures (`refs.test.ts` 128–149) get the `after` that `latestCause` reads.
- [ ] Tests, `bun run validate` and `bun run validate:fixtures` pass. Two commits: `fix: report a toggle id used twice in one list`, `fix: blame the file that causes a reference error`.

## Stream C: schema text (sf2e-schema)

### Task C1: Wording and citations

**Files:** modify `docs/model.md`, `proto/sf2e/v1/{item,bodies,effect}.proto`, `gen/`, `test/model.test.ts`.

- [ ] Change the expected citation in `test/model.test.ts` (~3975) to `Player Core › Equipment › Weapons › Weapon Descriptions › Unarmed Attacks`; run the test: it fails. Remove the level "Advanced Ranged Weapons" from `unarmed_attack_ids` in `bodies.proto` (~665); it passes after `gen/` is rebuilt.
- [ ] Apply the four bullets of the design's "Schema wording": `ModifyItem.grade` passive or toggled, with Duo-Enhancers as the limit; no gear in the `when` of `GrantEntity`, `SetSize`, `WeaponFamiliarity`, `ArmorFamiliarity`; `upgrades_apply_to` of an item with the invested trait, in `docs/model.md` and `item.proto` (~849); `ignore_prerequisites` in `effect.proto` (~587) and `docs/model.md`: also for a grant of a named feat that prints no waiver, but for a feat gained through an archetype feat only when the entry waives it (RULING-066).
- [ ] Rebuild `gen/` in the same commit. No version change. `bun run checks` and `bun run test` pass. Commit `docs: say when grades, familiarities and lent upgrades apply`.

## Stream D: headings (guard-git)

### Task D1: Closing marks

**Files:** modify `spec-check.mjs` (`HEADING_RE`, line 267), `docs/spec.md`; test `test/spec-check.test.ts`.

- [ ] **Spec:** GUARD-013 says that a closing run of `#` after a space or tab isn't part of a heading's text, for its ID and its anchor.
- [ ] **Failing tests** `[GUARD-013]`: a reference to `#area-one` resolves for `## Area one ##`, `## Area one #` and `## Area one ##` with trailing spaces; an ID defined by `### AREA-001 ###` is found as `AREA-001`; `### C#` keeps the text `C#`; `## Area one \#` keeps its `#`; `## ##` is an empty heading and gives no anchor.
- [ ] Implement, run the file's tests and all checks. The pattern must stay linear: add a heading of 50,000 spaces and marks to the test and expect it to finish within the default timeout. Commit `fix: leave the closing marks out of a heading`.

## Stream E: items (telescope)

### Task E1: The armor that counts

**Files:** modify `src/place.ts` (`wornArmor`, `placement()`), `docs/specs/builder.md` (BUILD-041, 049); test `src/place.test.ts`, `src/verified-build.test.ts`.

**Produces:** `wornArmor(items: readonly PlacedItem[], first?: FirstChoices, found?: Address): WornArmor`. `found` goes before `exclusive` and before order.

- [ ] **Spec:** the two bullets of the design's "Armor that counts", with the modelling choice. BUILD-041 has 761 words and `spec-check` warns above 800, so tighten it in the same commit.
- [ ] **Failing tests** `[BUILD-041]`, on the case of #322 (`early-1` worn, AC 14; an effect gives slots to the worn armor; `late-1`, AC 16, fits only in one of them): in both file orders, with `late-1` ordinary and `exclusive`, AC is 14 from `early-1` and `late-1` has one `two-armors` problem; with `allowedBeside` matching it, no problem. `[BUILD-049]`: the same with `late-1` uncommon gives AC 14, not unverified; with `early-1` uncommon, AC is 14 and unverified.
- [ ] Implement; `placement()` passes the address of the armor it found. The JSDoc of `wornArmor` says what `found` is and why. Tests pass. Commit `fix: keep the armor that placement chose`.

### Task E2: Built-in parts and the BUILD-036 split

**Files:** modify `src/types.ts`, `src/owned.ts` (`addParts`), `src/pipeline.ts` (comment, line 51), `docs/specs/builder.md`; tests `src/{owned,verified-build,attacks,area,strikes,effective}.test.ts`.

**Produces:** `BuildProblem.part?: "value" | "when" | "strikeWhen" | "area" | "part-id" | "part-item"`, the last two set without `effectId`; the field's comment says so.

- [ ] **Failing tests:** `[BUILD-030]` an item with two built-in parts of one id has a problem with `part: "part-id"`, one whose part isn't an item of the ruleset `part: "part-item"`. `[BUILD-049]` a verified host has one of the faults, and an uncommon variant or replacement gives the same host the other: the problem that only the first build has is unverified, the other isn't.
- [ ] Implement. `problems.ts:34` already compares `part`.
- [ ] **Split:** move the "Problems" bullet of BUILD-036 to a new `- **[BUILD-050]** Effects that can't be computed.`, text unchanged. The citations that mean it change: `builder.md` 135 (BUILD-043), `types.ts`, `pipeline.ts:51`, and the tests at `attacks` 541; `area` 1756, 1822, 1858; `strikes` 2302, 2323, 2358, 2377, 2471, 2486, 2521, 2562, 2578, 2606, 2637, 2687, 2703; `effective` 1112, 1816, 1894. Read each; one that also tests another bullet of BUILD-036 cites both. The citation in BUILD-046 (line 170) belongs to F's requirement: whichever of E and F rebases last changes it.
- [ ] Add the known limit to BUILD-047: a held or wielded item that its host refuses, or that is in a replaced mount of a carried or worn host, can still count as a possible giver of a slot.
- [ ] `bun run spec:check` and the builder tests pass. Two commits: `fix: tell the faults of built-in parts apart`, `docs: give effects that can't be computed their own requirement`.

## Stream F: grant walk (telescope)

### Task F1: Judging a feat without itself

**Files:** modify `src/graph.ts`, `src/build.ts`, `src/prerequisites.ts`, `src/graph-placements.ts`, `src/graph-second.ts` (`verifiedRun`), `docs/specs/builder.md` (BUILD-019); test `src/{build,prerequisites}.test.ts`.

**Interfaces:**

- `GraphInput.withoutFeat?: string`; `GraphInput.failed?: { feats: ReadonlySet<string>; reached: ReadonlyMap<Placement, PlacementInfo> }`.
- `pickPlacement(choiceKey: string, index: number, preset?: Pick): Placement` gives `<key>#<index>`, and with `preset` `<key>#<index>=<JSON of the pick>`.
- `fixedPoint`: `run(kept, p, judged)`, `keep(p, state, judged)` and `nonMonotone(p, state, judged)`; `judged` is what is kept in the pass that judges.

- [ ] **Spec:** BUILD-019 gets the design's rules "Judged without the feat", "A drop follows the feat" with its known limit, "An unreached placement is judged", "Placements of presets", and cites RULING-066 for grants with `ignorePrerequisites`.
- [ ] **Failing tests** `[BUILD-019]`. "False" is a prerequisite in a skill that nobody trains, "text" one given only as text.

  | Character                                                                                                                             | Today                                  | Expected                                                                           |
  | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------- |
  | `feat.a` needs alpha and trains alpha; granted and picked, picked twice, granted twice                                                | applies                                | no `feat.a`, alpha untrained, `prerequisite-not-met`                               |
  | `feat.a` needs "not `feat.x`" and grants `feat.x`; granted twice                                                                      | false `prerequisite-not-met`           | both apply, no `prerequisite-not-met`; the repeated grant keeps its `data` warning |
  | Lineage, #321: background grants `feat.e` (repeatable, text), `feat.d` (text), `feat.e`                                               | marks of the two `feat.e`: true, false | true, true                                                                         |
  | Picks `feat.b` and, in the general slot, `feat.a` (text); each grants the other                                                       | `feat.a` unmarked                      | `feat.a` unverified                                                                |
  | Picks `feat.a`, `feat.c`, which both grant `feat.b` (false), which grants `feat.a`                                                    | `feat.b` applies                       | `feat.b` doesn't apply, `prerequisite-not-met`                                     |
  | Background grants `feat.b` (text), which grants `feat.gift` (repeatable), and `feat.gift` with preset `feat.b`                        | the preset's `feat.b` unmarked         | unverified                                                                         |
  | Background grants `feat.once`, whose choice copies the choice with picks `feat.a`, `feat.b` (false)                                   | a problem for `feat.a` too             | `feat.a` applies; one problem, for `feat.b`, with `pick: 1`                        |
  | `feat.z` (false) grants `feat.gift` with preset `feat.other` (false); the background then grants `feat.gift` with preset `feat.extra` | `feat.extra` dropped                   | `feat.extra` applies, no problem for it                                            |
  | `feat.a` grants `feat.once` with preset `feat.b`; `feat.b` (false) grants `feat.once` with preset `feat.a`; picks `feat.b`, `feat.a`  | `feat.b` applies                       | `feat.a` and `feat.once` only                                                      |

- [ ] **Guard tests** `[BUILD-019]`, right today, in both orders of the grants; mutation-check each once the rules are in: `feat.a` (needs alpha and trains alpha) granted twice, once with `ignorePrerequisites`, stands once with only the `data` warning; background preset `feat.b` and picks `feat.a` (false, grants `feat.b`) and `feat.b` (needs `feat.a`, grants it), both in one choice with room for them, gives neither (the only case here that needs "A drop follows the feat").
- [ ] Implement in this order, running the builder tests after each: placement names; `withoutFeat` (a grant with `ignorePrerequisites` stays in only when it gives nothing in the run being judged); unreached placements; `failed`. All existing tests pass unchanged, `graph-second.test.ts` 1176, 1194 and 1212 included. A row that doesn't fail before its rule is in needs another input, from the generators of H1.
- [ ] Commit `fix: judge a feat's prerequisite without any copy of it`.

### Task F2: Fewer reruns

**Files:** `src/prerequisites.ts`, `src/build.ts`, `docs/specs/builder.md` (BUILD-046); test `src/{prerequisites,speed}.test.ts`, `test/fixtures/speed.ts`.

**Produces:** `verdictWithoutState(check: PlacementCheck): true | "situational" | undefined`; `fixedPoint` gets a last argument `known(p, judged)` with the same result, by default undefined.

- [ ] **Failing tests:** `[BUILD-019]` `verdictWithoutState` is undefined for an ancestry slot and for a predicate, true for `ignorePrerequisites` and for no prerequisite, `"situational"` for text only; `fixedPoint` doesn't call `run` for a settled placement. `[BUILD-046]` a chain of grants without prerequisites, 500 against 2,000, grows less than `BOUND` (`grantChain(n)` in the speed fixtures). The prototype's ratio is 7.7–8.2 there and passes 10 from 800 against 3,200: first find what still grows faster than the chain, and fix it if the fix stays in this task's files. The smaller size must take the 5 ms that `speed.test.ts` asks for, and the larger must not overflow the stack on CI; report the margin to the overflow depth.
- [ ] **Spec:** BUILD-046 "Covered" gets the chain; "Not covered" gets chains of feats with prerequisites and the depth at which the walk overflows the stack.
- [ ] Implement, tests pass. Commit `perf: skip reruns that can't change a verdict`.

### Task F3: Owners of picked feats

Last in F: with separate keys alone, a feat whose copy was dropped can come back through the other copy, which F1 prevents.

**Files:** `src/graph.ts` (`grantPicks`, `collisionTag`), `docs/specs/builder.md` (BUILD-003); test `src/graph.test.ts`.

- [ ] **Spec:** BUILD-003: the rule for two instances under one nearest choice also holds when a pick gives one of them.
- [ ] **Failing tests** `[BUILD-003]`: the two `feat.extra` of #321 have the `via`s `feat.gift/pick@1` and `feat.gift/pick@1>feat.gift/give@1`; one repeatable feat twice in a preset gives two different `via`s; a stored pick under the shared key stays with the first, the second opens an empty choice, and no problem is an `orphaned-pick`; a character without shared keys has the keys it had.
- [ ] Implement: `collisionTag` for picks of every kind, not only items. Commit `fix: give two copies of a picked feat their own keys`.

## Stream G: second walk (telescope)

### Task G1: Loops, sources and the lineage test

**Files:** `src/graph-second.ts` (`unverifiedAfter`), `docs/specs/builder.md` (BUILD-045); test `src/graph-second.test.ts`.

- [ ] **Spec:** BUILD-045 gets the loop rule (one pick vouches for one fixed grant and for what that feat grants in turn), its known limit (what comes through a choice of that feat stays marked), and the sentence that a grant is its source for a repeatable feat and a separate copy of an item. BUILD-045 has 741 words and `spec-check` warns above 800, so tighten it in the same commit.
- [ ] **Failing tests** `[BUILD-045]`: a fixed grant of the first walk that meets the same feat above it as a pick only the second walk has isn't unverified, and neither is what it grants; with two such fixed grants and one pick, one stays unverified; a feat from a choice of the loop's feat stays unverified.
- [ ] **Guard tests**, which pass today: a repeatable feat that stood only through something unverified stays marked when another source grants it in the second walk; a character in which the first lineage feat in application order must stand in the second walk. Check the second by a mutation that always puts another lineage feat first: it must fail.
- [ ] Implement in `unverifiedAfter` only. Commit `fix: don't mark a feat that a pick takes in as a loop`, and `test: cover the order of lineage feats in the second walk`.

## Comparison (scratch, nothing committed)

### Task H1: Baseline

- [ ] With seeded generators (kept in a scratch folder, not in the repo; seeds from 1), record on `origin/main` for 40,000 grant graphs (plain, with lineage feats, with stored picks): instances, `via`s, problems and marks. Include the reference that judges a feat apart from the build. Check that a second run gives the same output.

### Task H2: After G, then after F

- [ ] **G alone**, once G1 is done: compare with H1. Expected: only marks of loops change. A cause goes back to G. G doesn't wait for F.
- [ ] **F on top of G:** merge both branches in a scratch worktree, run the builder tests, and compare with H1. Expected: newly wrong results within the design's rate (22 of 16,356), and every remaining suspicious mark sorted by cause. A cause outside the design's known limits goes back to F before its merge; one in the second walk that F doesn't cause becomes a sub-issue.
- [ ] Write both results into #326: this one, and the 40,000 attack-effect cases with no unexplained difference.

## Closing

### Task X1: Contracts and board

- [ ] When the last branch of a repo is ready, a fresh `reviewer` checks the contracts between repos: citations, RULING-066 in S and T, `ignore_prerequisites`. This needs the branches, not the merges.
- [ ] #321: close the order checkbox as specified behaviour. #303: add Duo-Enhancers, Martial Vocational Training, Izalguun Posture, Peacekeeper Adornments, Supercharged Dynafan, Cannonball, irremovable armors by choice, lineage retraining, Skill Paragon's substitute feat, Eyeswide Detective Dedication and Exclusively Quadrupedal. #319: RULING-066 for the Player Core entries; the cards of the other books get theirs.
- [ ] Move the sub-issues to Done as they merge. #320 stays open while #332 is.
- [ ] With the user's OK, rebuild the corpus in the main checkout of sf2e-data. Remove this card's worktrees and branches.
