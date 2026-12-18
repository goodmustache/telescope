# S4: Character File Format Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A versioned, validated, migratable YAML character file; per-channel local storage; the app's data URL on its own channel with a semver data check; a bundled-code licence notice.

**Architecture:** `@telescope/character` validates, migrates, sorts and records history on plain objects (no runtime dependency). `apps/web` turns YAML into plain objects and back, and stores YAML text in `localStorage`. The build passes its channel into Vite, which defines the channel and the data base URL; the semver build fetches the data's `version.json` through a `curl` child first.

**Tech Stack:** TypeScript 7 (engines) and 6 (web), Bun 1.4.5, vitest 5.1.2, SvelteKit 3.4.1, Vite 8.4.0, `yaml` 2.9.1, Playwright 1.65.1.

**Spec:** `docs/superpowers/specs/2026-12-11-s4-character-file-design.md` (the design). Normative wording goes into `docs/specs/{character,storage,release,legal-notices,repo-hygiene}.md` in Task 0. Card: #64.

## Global Constraints

- `packages/character` has no `dependencies`; `@telescope/ruleset` (`workspace:*`) is a devDependency only (ARCH-001). Its `src` compiles with `lib: ["ES2024"]`, `types: []`.
- Relative imports name their `.ts`/`.mjs` extension. Files imported by `build-site.mjs` (`apps/web/csp.ts` and its local imports) stay erasable TypeScript (RELEASE-008).
- Strings compare by UTF-16 code unit (`<`/`>`), never `localeCompare`. `packages/character` has its own `compareStrings` in `types.ts` (T0), copied from `packages/ruleset/src/order.ts:50`.
- Every value placed in an error message is escaped (RULESET-001 style for the engine; `escapeForLog` in `scripts/`). Problems: first 1,000, each at most 1,000 characters.
- No new network origin, no analytics. Tests never reach the network: `curl` is stubbed on `PATH`.
- Test fixtures are invented: no Paizo text or names beyond generic ids like `ancestry.android` used in the design.
- Tests cite `[CHAR-NNN]`, `[STORE-NNN]`, `[RELEASE-NNN]`, `[LEGAL-NNN]`, `[REPO-NNN]`.
- `LEGAL.md` is never edited. `guard-git/` is never edited.
- Commits are unsigned (`git -c commit.gpgsign=false commit`), end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, and are preceded by `bun run guard`.
- Use the LSP for `.ts` (definitions, references, symbols), `rg` elsewhere. Docs and comments state the current design and why, with no history.
- Full suite runs are serialised across parallel agents: `lockf -k /private/tmp/claude-501/s/988318257237/scratchpad/test.lock bun run test`.

## Requirement IDs (written in Task 0, cited by every later task)

| ID                                            | Covers (design section)                                                                                                                         |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| CHAR-001                                      | Envelope: `telescope`, `format`, `id` (lowercase UUID v4), `name`, `level` 0–20; strictness (own-key allowlists, finite integers, unknown keys) |
| CHAR-002                                      | `ruleset`: request (one of two forms), pins, `added`, variants; pin form; within-file consistency                                               |
| CHAR-003                                      | Entity id (MODEL-001), slot, choice `level`, `via`, choice key, one entry per key, no cycles, choice levels ≤ character level                   |
| CHAR-004                                      | Pick kinds and picks rules (non-empty, ordered, no repeat; lore NFC case-insensitive; spell by (spell, rank))                                   |
| CHAR-005                                      | Text rules: `name`, lore topic, `details` single- and multi-line (code points, Cf table, noncharacters, padding)                                |
| CHAR-006                                      | `details` keys and limits                                                                                                                       |
| CHAR-007                                      | `history` record form, `at`, null rules, field values                                                                                           |
| CHAR-008                                      | `CharacterFileError`: paths, caps, escaping                                                                                                     |
| CHAR-009                                      | `readCharacter`: marker, format range, "newer Telescope", migration chain with per-format validate, purity, history migrated                    |
| CHAR-010                                      | Canonical order: choices sorted by (level, key); `toDocument` key order; round trip                                                             |
| CHAR-011                                      | `newCharacter` (empty selection is an error)                                                                                                    |
| CHAR-012                                      | `recordChanges` and `trimHistory`                                                                                                               |
| STORE-001                                     | `parseCharacterYaml`: 1 MiB UTF-8, core schema, unique keys, aliases and tags rejected, `line:column` problems                                  |
| STORE-002                                     | `stringifyCharacterYaml`: block style, no wrap, LF, one trailing newline, YAML 1.1/1.2 quoting, `\|-` multi-line                                |
| STORE-003                                     | Keys `telescope:<channel>:character:<id>`; `list`, `load`, `remove`; id/key mismatch fails                                                      |
| STORE-004                                     | `save`: validate and sort, `replaceUnreadable`, 896 KiB UTF-8 budget with `trimHistory`                                                         |
| STORE-005                                     | Errors: lazy `localStorage`, `SecurityError`, quota, downgrade never rewrites, last write wins                                                  |
| RELEASE-008 (amend)                           | `--channel` passed as `TELESCOPE_CHANNEL`; semver data check order and `curl` child                                                             |
| RELEASE-011 (amend)                           | `TELESCOPE_CHANNEL`; `dataBaseUrl`; `__TELESCOPE_CHANNEL__`, `__SF2E_DATA_BASE__`                                                               |
| RELEASE-016, RELEASE-017 (amend)              | env allowlist rows; `curl` network names                                                                                                        |
| LEGAL-005 (new, written in T3 with its tests) | Third-party licences file emitted by the build and linked from `/legal`                                                                         |
| REPO-005 (amend)                              | New globals `__TELESCOPE_CHANNEL__`, `__SF2E_DATA_BASE__`, `__TELESCOPE_LICENSES_URL__`                                                         |

## Lessons from earlier reviews

The full table (33 rows, with sources) is `.superpowers/sdd/s4-character-file/lessons.md` (gitignored); task implementers and reviewers get it. Rules every task follows:

- **Rejection tests are exact:** each row asserts the whole `{ path, message }` and `problems.length === 1`; no `toThrow()` without a message, no `length > 0`.
- **Problem paths have one syntax** (CHAR-008): `a.b[2].c`; a key that is not `^[A-Za-z_][A-Za-z0-9_]*$` is written `["…"]` with JSON escaping. Tests cover `__proto__`, `constructor`, a key containing `.`, `/`, a newline and U+2028.
- **No cascades:** cross-checks (`via`, keys, levels, `added ⊆ pins`) run only over entries that passed their own structural checks, so one malformed choice gives exactly its own problems.
- **Bounded cost:** a document with 100,000 choices and one nested 10,000 deep finishes inside the default vitest timeout; `problems` lists every problem, and only the error's `message` is capped (first 1,000 problems, 1,000 characters each, as RULESET-001).
- **Edge values:** `level` and `rank` tests include `0`, `-0`, `0.5`, `"0"`, `null`, `false`, `NaN`, `Infinity`, `2**53`.
- **Objects from input:** output objects are built from allowlisted keys only, never by spreading or indexing with an input key.
- **Every interpolated value is escaped**, including `yaml` library error text and curl's stderr; `String()` before escaping.
- **Allowlists and tables are pinned:** the 24 detail keys, the Cf table, own-key allowlists and env rows each have an exact-list test, so a dropped row fails.
- **`spec:check`, `bun run lint` (Prettier included) and `bun run guard` pass before every commit.**
- **Child processes:** `spawnSync` with `encoding: "utf8"`, a `timeout`, and `r.error`, `r.signal` and non-zero `r.status` each a failure; stubs on `PATH` follow `tests/helpers/bun-stub.ts` and record argv and env names.
- **No tracked `.yaml` fixtures** (`tests/workflow.test.ts:96-103` pins the tracked YAML files to the two workflows and printable ASCII, and Prettier would reformat them): YAML fixtures are string constants in `.ts` test files.

## Review

Every per-task review and T6's pre-PR loop follow these rules.

- **First round:** a fresh, non-fork Opus `Agent` reviewer that never saw the authoring conversation. It gets only the task text (the whole plan for T6), the lessons file, base and head commits, spec paths and a findings file in `.superpowers/sdd/s4-character-file/`.
- **Evidence only:** each finding has its evidence (`file:line`, a failing test), a concrete failure scenario and a severity. Few sure findings over many doubtful ones.
- **Not every finding is fixed:** a reviewer always finds something. The main session verifies each finding and fixes or waives it; a waiver carries its reason in the findings file, and in the spec when a fresh reader would raise it again. Mechanical checks (lint, typecheck, `spec:check`, guard, tests) stay in CI and the task commands, not in reviews.
- **One reviewer per cycle:** each fix goes back to the reviewer that raised the findings, resumed with `SendMessage`, never a new agent. In later rounds it checks each finding it raised and flags problems the fix introduced. It lists unrelated new problems separately for the next cycle, except security, data-loss or correctness problems, which it may raise in any round. The cycle ends when every finding is fixed or waived.

## Review Focus

1. **A file hand-edited in a text editor** (tabs, CRLF, BOM, a `|` block with a trailing newline, `age: 25`): read fails with a `line:column` or path problem that names the fix, never a raw exception. _(Tasks 1, 4)_
2. **Two grants of one repeatable feat at the same level**, each with its own child choice: both entries valid, distinct keys, sorted deterministically, `via` resolves. _(Tasks 1, 2)_
3. **A save after the device clock went backwards, or after the history filled the budget:** the save succeeds, history stays non-decreasing, whole saves are trimmed. _(Tasks 2, 4)_
4. **An old build opening a newer file**, and **a corrupt stored entry**: reported, never rewritten unless `replaceUnreadable`. _(Task 4)_
5. **A semver build whose data site answers with a redirect, HTML, an oversize body or `channel: "delta"`:** the build fails before `bun` runs, with an escaped reason. _(Task 5)_

---

## Waves

| Wave | Tasks (owned files)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Depends on             |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| 0    | T0 scaffold, types contract and specs (main session)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | design                 |
| 1    | T1 validator (`packages/character/src/{text,validate}*`) · T2 engine API (`packages/character/src/{read,canonical,history,create,index}*`) · T3 build config: channel, data URL and licence notice (`apps/web/{csp,build-settings,vite.config,playwright.config}*`, `apps/web/src/app.d.ts`, `apps/web/src/routes/legal/+page.svelte`, `apps/web/e2e/legal.test.ts`, `eslint.config.js`, `.oxlintrc.json`, `tests/{env,lint,workflow}.test.ts`, `tests/helpers/env-scan.ts`, `.github/workflows/ci.yml`, `docs/specs/{legal-notices,repo-hygiene}.md`) | T0                     |
| 2    | T4 YAML and store (`apps/web/src/lib/character-{yaml,store}*`) · T5 semver data check (`scripts/{build-site,network-env}.*`, `tests/{site,network-env,release-workflow,env}.test.ts`, `tests/helpers/env-scan.ts`, `docs/versioning.md`)                                                                                                                                                                                                                                                                                                               | T1+T2+T3 (T4); T3 (T5) |
| 3    | T6 living-spec check, spec-gap-audit, legal-check, spec compaction, pre-PR review loop                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | all                    |

Wave 1 tasks own disjoint files and run in parallel. T2 works against the T0 contract stub; its tests that need real validation (round trip, `newCharacter` rejections) are listed in T2 as failing until T1 lands. The main session lands T1's commit before T2's and runs T2's full tests on the result before landing it, so every commit on the branch passes. Wave 2 starts from the merged wave-1 commit; T4 and T5 own disjoint files. Each task's review follows [Review](#review).

Sub-issues of #64: one per task T0–T6, Status Ready, Step and Repos as the card, with blocked-by links following the table.

---

### Task 0: Scaffold, types contract and specs (main session)

**Files:**

- Modify: `packages/character/package.json` (devDependency `"@telescope/ruleset": "workspace:*"`), `apps/web/package.json` (devDependencies `"@telescope/character": "workspace:*"`, `"yaml": "2.9.1"`), `bun.lock`.
- Create: `packages/character/src/types.ts`, `packages/character/src/validate.ts` (stub), `packages/character/src/types.test.ts`.
- Modify: `packages/character/src/index.ts`, `packages/character/src/index.test.ts`.
- Create: `docs/specs/character.md`, `docs/specs/storage.md`, with front matter `status: draft` (T6 sets `implemented`: `spec-check.mjs` fails on an uncited ID only in an implemented spec). Modify: `docs/specs/release.md`.

**Interfaces (produces):**

```ts
// types.ts
export const CURRENT_FORMAT = 1;
export type Attribute =
  | "strength"
  | "dexterity"
  | "constitution"
  | "intelligence"
  | "wisdom"
  | "charisma";
export type Pick =
  | string
  | { readonly lore: string }
  | { readonly attribute: Attribute }
  | { readonly option: string }
  | { readonly spell: string; readonly rank: number };
export interface Choice {
  readonly slot: string;
  readonly level: number;
  readonly via?: string;
  readonly picks: readonly Pick[];
}
export interface ReleasePin {
  readonly sourceId: string;
  readonly releaseDate: string;
} // = @telescope/ruleset
export type AddReason =
  "supersedes" | "override-target" | "reference" | "earlier-release" | "as-of";
export interface AddedRelease {
  readonly pin: ReleasePin;
  readonly from: ReleasePin;
  readonly reason: AddReason;
  readonly entityId?: string;
  readonly referrerId?: string;
}
export type RulesetRequest =
  | { readonly sources: readonly string[]; readonly asOf?: string }
  | { readonly pins: readonly ReleasePin[] };
export interface CharacterRuleset {
  readonly request: RulesetRequest;
  readonly pins: readonly ReleasePin[];
  readonly added: readonly AddedRelease[];
  readonly variants: readonly string[];
}
export type Details = Readonly<Partial<Record<DetailKey, string>>>; // DetailKey: the 24 keys in the design
export type HistoryRecord =
  | {
      readonly at: string;
      readonly key: string;
      readonly before: readonly Pick[] | null;
      readonly after: readonly Pick[] | null;
    }
  | {
      readonly at: string;
      readonly field: "level";
      readonly before: number;
      readonly after: number;
    }
  | {
      readonly at: string;
      readonly field: "name";
      readonly before: string;
      readonly after: string;
    }
  | {
      readonly at: string;
      readonly field: "ruleset";
      readonly before: RulesetSnapshot;
      readonly after: RulesetSnapshot;
    };
export type RulesetSnapshot = Omit<CharacterRuleset, "added">;
export interface CharacterFile {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly details: Details;
  readonly ruleset: CharacterRuleset;
  readonly choices: readonly Choice[];
  readonly history: readonly HistoryRecord[];
}
export interface Problem {
  readonly path: string;
  readonly message: string;
}
export class CharacterFileError extends Error {
  readonly problems: readonly Problem[];
}
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [k: string]: JsonValue };
export type JsonObject = { readonly [k: string]: JsonValue };
export function choiceKey(c: Choice): string; // `${via}>` (if any) + `${slot}@${level}`
export function compareStrings(a: string, b: string): number; // UTF-16 code-unit order
// validate.ts (contract; T1 replaces the body)
export function validateV1(doc: unknown): {
  file?: CharacterFile;
  problems: Problem[];
}; // problems empty ⇔ file set; choices sorted
```

In memory, `details` and `history` are always present (empty `{}`/`[]` when absent from the document); `toDocument` omits them when empty, and omits `ruleset.request.asOf` when absent.

- [ ] Write `types.test.ts`: `[CHAR-002]` type-level assignability both ways between this `ReleasePin`/`AddedRelease`/`AddReason` and `@telescope/ruleset`'s (`expectTypeOf`); `[CHAR-003]` `choiceKey` for `{slot:"a.b/c",level:0}` is `"a.b/c@0"` and with `via:"character/x@2"` is `"character/x@2>a.b/c@0"`; `[CHAR-008]` `CharacterFileError.problems` keeps all 1,001 of 1,001 problems while its `message` holds the first 1,000, each cut to 1,000 characters, and a value containing a newline, U+2028 and `\u001b` appears escaped in the message.
- [ ] Delete the `PACKAGE` placeholder and the file `index.test.ts` (an empty test file fails vitest); `index.ts` re-exports `types.ts` and `validate.ts`. T2 recreates `index.test.ts` with the exports test.
- [ ] Write the specs from the design, one requirement per CHAR/STORE row of the ID table above, with MUST wording and every value. `storage.md` and `character.md` get `ruleset.md`'s front matter (`status: draft`, `owner: goodmustache`), its section layout, and a scope note on what is never stored (no ID). Requirements use the plain declarative wording the existing specs use. Amend the RELEASE-008/011/016/017 text (IDs already cited). LEGAL-005 and REPO-005 are written in T3 with their tests.
- [ ] Run `bun install && bun run lint && bun run typecheck && bun run test && bun run spec:check && bun run guard`. Expected: pass.
- [ ] Commit: `feat(character): types contract and S4 specs (CHAR, STORE)`.

### Task 1: Validator (`validateV1`) and text rules

**Files:** Create `packages/character/src/text.ts`, `text.test.ts`; replace `validate.ts` body; create `validate.test.ts`.

**Interfaces:** Consumes T0 types. Produces `validateV1` (contract above) and:

```ts
// text.ts
export function checkText(
  value: unknown,
  opts: { max: number; multiline: boolean },
): string | undefined; // problem message or undefined
export const ENTITY_ID: RegExp; // /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/
export const SLUG: RegExp; // /^[a-z][a-z0-9-]*$/
export function parsePin(s: unknown): ReleasePin | undefined; // split at last "@"; sourceId non-empty; date /^\d{4}-\d{2}-\d{2}$/
```

`text.ts` holds a fixed table of Unicode 16.0 `Cf` ranges (generate it once from `UnicodeData.txt` 16.0.0 and paste it with that source named in a comment; do not use `\p{Cf}`).

- [ ] `text.test.ts` `[CHAR-005]`: accepts `"Kira"`, an emoji ZWJ sequence, a flag tag sequence (U+1F3F4 + U+E0067…U+E007F), Persian text with ZWNJ; rejects `""`, `" Kira"`, `"Kira "`, U+0007, a lone surrogate, U+2028, U+2029, U+200B, U+FEFF, U+FDD0, U+1FFFE, U+13430 (Cf in 16.0); 200 vs 201 code points for `name` and 100 vs 101 for a lore topic (astral characters count once); multiline: `"a\nb"` accepted, `"a\n"`, `"\na"`, `"a\r\nb"` rejected; single-line rejects `"a\nb"`.
- [ ] `text.test.ts` `[CHAR-002]` `parsePin`: `"player-core@2025-07-30"`, `"a@b@2025-07-30"` → sourceId `"a@b"`; rejects `"@2025-07-30"`, `"x@2025-7-30"`, `"x"`, non-strings.
- [ ] `validate.test.ts`, one `describe` per ID, each listing every rejection in the design's field-rules row with the asserted problem path:
  - `[CHAR-001]` missing/extra keys, `__proto__` and `constructor` keys (via `JSON.parse`), `format: 1.5`, `level: 21`/`-1`/`NaN`, uppercase or v1 UUID, `telescope: "Character"`.
  - `[CHAR-002]` both request forms, both together, neither, `asOf` non-date, empty/duplicate `sources`, `request.pins` ⊄ `pins`, `added[].pin`/`from` ∉ `pins`, duplicate `added` pin, bad `reason`, bad `entityId`, variant not starting `variant.`, duplicate variant.
  - `[CHAR-003]` slot forms (`character/ancestry`, `feat.x/terrain` ok; `Feat.x/a`, `feat.x/`, `feat/x`, `feat.x/a/b` bad), choice level > character level, duplicate key, `via` to a missing key, `via` cycle of two, two entries same slot and level with different `via` both valid.
  - `[CHAR-004]` each pick kind valid; `{lore:""}`, `{attribute:"Strength"}`, `{option:"Under-ground"}`, `{spell:"spell.x",rank:0}`/`11`/`1.5`, two-key pick, empty picks, repeated entity id, `{lore:"Spacefaring"}` + `{lore:"spacefaring"}` repeat, NFC-equal lore repeat, same attribute twice in one entry, same spell at two ranks ok.
  - `[CHAR-006]` every detail key accepted; unknown key; `age: 25` (number) gives message containing `quote it`; 5,000 vs 5,001 multi-line.
  - `[CHAR-007]` `at` `2026-02-30T00:00:00Z`, `2026-12-11T24:00:00Z`, `…T23:59:60Z`, missing `Z`, decreasing `at`; key record both null; `after: []`; field record with null; `field: "details"`; `ruleset` snapshot with `added`; bad level 21 in a field record.
  - `[CHAR-010]` an input with choices out of order returns them sorted by (level, `choiceKey` via `compareStrings`).
  - Every problem collected, not first-only: a document with 3 independent faults yields 3 problems.
- [ ] Run `bun --filter @telescope/character test`: the new tests fail against the stub.
- [ ] Implement `validateV1(doc)` in `validate.ts` (pure; reads only own enumerable keys via `Object.hasOwn`; never throws on any JSON-shaped input; no input mutation).
- [ ] Run the package tests and `bun run typecheck`: pass. Run the full suite under the lock.
- [ ] Commit: `feat(character): validate format 1 (CHAR-001..007, CHAR-010)`.

### Task 2: Engine API

**Files:** Create `packages/character/src/{read,canonical,history,create}.ts` and their `.test.ts`; modify `index.ts`, `index.test.ts`.

**Interfaces:** Consumes `validateV1` (T0 stub; real after T1) and T0 types. Produces:

```ts
export interface FormatStep {
  readonly validate: (doc: unknown) => { problems: Problem[] };
  readonly migrate: (doc: JsonObject) => JsonObject;
}
export interface FormatChain {
  readonly steps: readonly FormatStep[];
  readonly current: (doc: unknown) => {
    file?: CharacterFile;
    problems: Problem[];
  };
}
export function readCharacter(doc: unknown, chain?: FormatChain): CharacterFile; // default { steps: MIGRATIONS (= []), current: validateV1 }
export function toDocument(file: CharacterFile): JsonObject;
export function newCharacter(init: {
  id: string;
  name: string;
  level: number;
  request: RulesetRequest;
  selection: { pins: readonly ReleasePin[]; added: readonly AddedRelease[] };
  variants: readonly string[];
}): CharacterFile;
export function recordChanges(
  before: CharacterFile,
  after: CharacterFile,
  at: Date,
): CharacterFile;
export function trimHistory(file: CharacterFile): CharacterFile;
```

`readCharacter(doc, chain)`: marker check; `format` integer 1…`chain.steps.length + 1` (CURRENT_FORMAT is `MIGRATIONS.length + 1`); greater → one problem `format: made by a newer Telescope (format N); this build reads up to M`; for each old format `f`, `steps[f-1].validate` then `migrate`; finally `chain.current`. Throws `CharacterFileError` with all problems. Never mutates `doc` (test with a deep-frozen input).

`toDocument` key order: `telescope, format, id, name, level, details, ruleset{request{sources,asOf | pins}, pins, added{pin,from,reason,entityId,referrerId}, variants}, choices{slot,level,via,picks}, history{at, key|field, before, after}`; details keys in the design's listed order; pins as strings.

- [ ] `read.test.ts` `[CHAR-009]`: missing marker; `format: 0`, `"1"`, `2` with no steps (newer-Telescope message); an injected chain of two steps `[v1→v2, v2→v3]` and a test `current` validator for format 3: a v1 doc runs both in order (record calls), a malformed v1 doc fails with v1's problems and `migrate` is never called, a frozen input is untouched; a step that rewrites a pick form also rewrites `history` records (test step does both; assert the result).
- [ ] `canonical.test.ts` `[CHAR-010]`: `readCharacter(toDocument(f))` deep-equals `f` for a full fixture (every pick kind, `via`, details, history); `Object.keys` order at each level equals the list above; empty `details`/`history` are omitted.
- [ ] `create.test.ts` `[CHAR-011]`: valid init gives empty choices and history; empty `selection.pins` throws `CharacterFileError`; invalid name throws with path `name`.
- [ ] `history.test.ts` `[CHAR-012]`:
  - added, removed, changed key records; unchanged key gives none; level/name/ruleset field records; `details` change gives none; record order (changed/added in sorted `after` order, removed in `before` order, then `level`, `name`, `ruleset`); all share one `at`.
  - `at` `new Date("2026-12-11T18:04:05.999Z")` → `"2026-12-11T18:04:05Z"`; an `at` earlier than the last record → last record's `at`; `new Date(NaN)` and `new Date("+010000-01-01T00:00:00Z")` throw `CharacterFileError`.
  - different `id` throws; `after.history` ≠ `before.history` throws.
  - `trimHistory` removes every record sharing the oldest `at` and nothing else; on empty history returns the file unchanged.
- [ ] Run `bun --filter @telescope/character test`: fail. Implement. Run again: all pass except the round-trip and `newCharacter` rejection tests, which need T1's validator; those pass once the main session lands T1 first. Add `index.test.ts` asserting the export list `CURRENT_FORMAT`, `CharacterFileError`, `readCharacter`, `toDocument`, `newCharacter`, `recordChanges`, `trimHistory`, `choiceKey`, `validateV1`.
- [ ] Commit: `feat(character): read, migrate, write and record changes (CHAR-008..012)`.

### Task 3: Build config: channel, data base URL and licence notice

**Files:** Modify `apps/web/{csp,build-settings,vite.config,playwright.config}.ts` and `apps/web/{csp,build-settings,vite-config,playwright-config}.test.ts`, `apps/web/src/app.d.ts`, `apps/web/src/routes/legal/+page.svelte`, `apps/web/e2e/legal.test.ts`, `eslint.config.js`, `.oxlintrc.json`, `tests/{env,lint,workflow}.test.ts`, `tests/helpers/env-scan.ts`, `.github/workflows/ci.yml`, `docs/specs/{legal-notices,repo-hygiene}.md`.

**Interfaces:** Produces `dataBaseUrl(value: string | undefined, channel: "delta" | "semver" | "local"): string` and `parseChannel(value: string | undefined): "delta" | "semver" | "local"` in `csp.ts`; `BuildEnv` gains `TELESCOPE_CHANNEL?`; `buildSettings` returns `{ base, directives, issuesUrl, channel, dataBase }`. Vite `define` gains `__TELESCOPE_CHANNEL__`, `__SF2E_DATA_BASE__` and `__TELESCOPE_LICENSES_URL__` (`` `${base}/third-party-licenses.md` ``), all JSON strings; `build.license: { fileName: "third-party-licenses.md" }`. Playwright's `ISOLATED` command (`apps/web/playwright.config.ts:20`) gains `TELESCOPE_CHANNEL="$TELESCOPE_CHANNEL"`; the config reads no new variable.

Kit 3.4.1's public `$app/paths` exports only `asset`, `resolve` and `match`, so the licence link uses the define, not `$app/paths`; its `<a>` has `rel="external"`, so the hash router never intercepts it; `svelte/no-navigation-without-resolve` already skips `rel="external"` links, so no disable comment (an unused one is a lint error).

- [ ] `csp.test.ts` `[RELEASE-011]`: `dataBaseUrl(undefined,"semver")` = `"https://goodmustache.github.io/sf2e-data"`; `"local"` and `"delta"` append `/delta`; `"https://x.example/a/b///"` → `"https://x.example/a/b"` (+`/delta`); invalid URL fails with `parseDataUrl`'s message; `parseChannel("")`/`undefined` = `"local"`, `"Delta"` and `"prod"` fail with an escaped message.
- [ ] `build-settings.test.ts`: exact key set now includes `channel` and `dataBase`; an invalid channel fails before any value is returned.
- [ ] `vite-config.test.ts`: stub `TELESCOPE_CHANNEL`; all three defines and `build.license.fileName` asserted; a rejection row for `TELESCOPE_CHANNEL=prod`.
- [ ] `[RELEASE-016]`, `[RELEASE-017]`: `vite.config.ts`'s `ALLOWED_ENV` row in `tests/helpers/env-scan.ts` and its pin in `tests/env.test.ts` gain `TELESCOPE_CHANNEL`; the Playwright `SHELL_ENV` row and `playwright-config.test.ts`'s `ISOLATED` pin gain it; RELEASE-016's and RELEASE-017's Playwright rows name it.
- [ ] `[REPO-005]` (spec text in `repo-hygiene.md`): the three globals declared in `src/app.d.ts`, `eslint.config.js` and `.oxlintrc.json`'s `apps/web/src/**` override (beside `__TELESCOPE_ISSUES_URL__`); `tests/lint.test.ts` pins all four in both configs.
- [ ] `[LEGAL-005]` (new requirement text in `legal-notices.md`): `apps/web/e2e/legal.test.ts` asserts `/legal` has a link with `rel="external"` whose `href` equals `` `${base}/third-party-licenses.md` `` (no `#`), and that fetching it returns 200 with a body starting `# Licenses` (Vite 8.4.0's heading) and containing `svelte`. This lives only in e2e: no vitest test runs Vite, and CI's `check` job runs `bun run test` before its build.
- [ ] `ci.yml` and `tests/workflow.test.ts`: `e2e-delta` sets `TELESCOPE_CHANNEL: delta` on its Build and End-to-end tests steps. The pin at `tests/workflow.test.ts:1303-1345` is one `it.each` over e2e-root and e2e-delta with one env; give each row its own expected env, so e2e-root is pinned without the variable.
- [ ] Run the touched tests (fail first, then pass), `bun run lint`, `bun run typecheck`, `bun run spec:check`, full suite under the lock, `bun run test:e2e`. Run the `legal-check` skill: no finding.
- [ ] Commit: `feat(web): channel, data base URL and licence notice (RELEASE-011, RELEASE-016, REPO-005, LEGAL-005)`.

### Task 4: YAML reader/writer and character store

**Files:** Create `apps/web/src/lib/character-yaml.ts`, `character-yaml.test.ts`, `character-store.ts`, `character-store.test.ts`, `apps/web/src/lib/character-fixtures.ts` (test-only YAML string constants).

**Interfaces:** Consumes T2's API and `__TELESCOPE_CHANNEL__`. Produces:

```ts
export const MAX_FILE_BYTES = 1_048_576;
export function parseCharacterYaml(text: string): CharacterFile; // throws CharacterFileError
export function stringifyCharacterYaml(file: CharacterFile): string;
export const SAVE_BUDGET_BYTES = 917_504;
export type Entry =
  | { id: string; file: CharacterFile }
  | { id: string; problems: readonly Problem[] };
export interface CharacterStore {
  list(): { entries: Entry[] } | { error: string };
  load(id: string): Entry | { error: string } | undefined;
  save(
    file: CharacterFile,
    opts?: { replaceUnreadable?: boolean },
  ): { trimmed: number } | { error: string } | { problems: readonly Problem[] };
  remove(id: string): { error?: string };
}
export function createCharacterStore(opts?: {
  channel?: string;
  storage?: () => Storage;
}): CharacterStore;
```

- [ ] `character-yaml.test.ts` `[STORE-001]`: 1 MiB + 1 byte (multi-byte text) rejected before parsing; duplicate key, alias `*a`, anchor+alias, `!!binary`, `!foo`, a YAML syntax error each give a problem whose path is `line:column`; a BOM, CRLF and tabs in plain text behave as `yaml` 1.2 core does and never throw a non-`CharacterFileError`.
- [ ] `[STORE-001]` a document that parses with a `yaml` warning (an unknown `%FOO` directive) gives a problem, not a file.
- [ ] `[STORE-002]`: `parse(stringify(f))` deep-equals `f` for the full in-memory fixture; `stringify(parse(t)) === t` for the `CANONICAL` constant in `character-fixtures.ts` (block style, every pick kind, multi-line detail as `|-`, history); for each of `yes`, `NO`, `~`, `1:30`, `0x1`, `0o17`, `2025-12-31`, `=`, `<<`, `null`, `1e3`, `.inf`, `25` as a name, lore topic or `details.age`, the output quotes it and parses back equal under both `yaml` 1.2 core and `{ version: "1.1" }`; `at` and `asOf` values are quoted; output ends in exactly one `\n` and has no `\r`; a 5,000-code-point line is not wrapped.
- [ ] `character-store.test.ts` (in-memory `Storage` fake):
  - `[STORE-003]` key `telescope:delta:character:<id>`; `list` ignores other prefixes and other channels; a stored file whose `id` differs from its key is a failed entry; `remove` removes only that key.
  - `[STORE-004]` `save` of an invalid file returns `problems` and writes nothing; save over an unreadable entry refused, then succeeds with `replaceUnreadable`; a history that makes the text exceed 896 KiB UTF-8 is trimmed by whole saves until it fits and `trimmed` counts records; over budget with empty history → error; the written text always passes `parseCharacterYaml`.
  - `[STORE-005]` a `storage` factory that throws `SecurityError` → `{ error }` from every method; `setItem` throwing `QuotaExceededError` → `{ error }`; a stored format-2 file loads as a failed entry with the newer-Telescope message and `save` without `replaceUnreadable` refuses to overwrite it.
- [ ] Run (fail, implement, pass), `bun run typecheck`, `bun run lint`, full suite under the lock.
- [ ] Commit: `feat(web): character YAML and per-channel storage (STORE-001..005)`.

### Task 5: Semver data check

**Files:** Modify `scripts/build-site.mjs`, `scripts/build-site.d.mts` (child-env comment), `scripts/network-env.mjs`, `scripts/network-env.d.mts`, `tests/site.test.ts`, `tests/network-env.test.ts`, `tests/release-workflow.test.ts`, `tests/env.test.ts`, `tests/helpers/env-scan.ts`, `tests/helpers/env.ts`, `docs/versioning.md`. Start from the merged wave-1 commit.

**Interfaces:** Consumes `dataBaseUrl`, `parseChannel` from `apps/web/csp.ts` (T3). Produces `NETWORK_NAMES.curl` (`[...PROXY, "ALL_PROXY", "all_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE"]`), `curlEnv(env)`, and `processNetworkEnv` reading `CURL_CA_BUNDLE`.

`buildSite` order (RELEASE-008): existing checks through `--out`; then, on semver only, `spawnSync("curl", ["-q","--silent","--show-error","--proto","=https","--max-time","30","--max-filesize","65536","--write-out","\n%{http_code}", `${dataBase}/version.json`], { env: { PATH, HOME, ...curlEnv(env) } })`; split off the last line as status; status must be `200`; body parsed with `parseJson`; `channel` must be `"semver"`; then bun runs with `TELESCOPE_CHANNEL: channel` added to its env. `main` passes `...processNetworkEnv()` into the `env` it builds, so a CLI semver build gives `curl` the proxy and CA variables.

- [ ] `tests/network-env.test.ts` `[RELEASE-017]`: the `Object.keys(NETWORK_NAMES)` pin (line 18) becomes `["bun","curl","gh","git"]`; `networkNames()` and `NETWORK_TEST_ENV` in `tests/helpers/env.ts` gain `CURL_CA_BUNDLE`; `curlEnv` picks only the curl names; `processNetworkEnv` covers every name.
- [ ] `tests/site.test.ts` `[RELEASE-008]`: a shared stub `curl` on `PATH` (writes its argv to a file, prints a configured body and status); semver build asserts argv exactly (first arg `-q`, URL `<dataBase>/version.json`) and env keys exactly; failures with escaped reasons for status 301, 404, curl exit 28 (timeout), curl exit 63 (body over 65,536 bytes), non-JSON body, `channel: "delta"`, and a missing `channel`; on every failure bun's stub is never called and `--out` is not created; delta build never calls `curl`; `expectCleanBuild`'s child-env key lists and the exact bun-env pin at `tests/site.test.ts:215` (and its title) gain `TELESCOPE_CHANNEL`, with the stub `curl` on its `PATH`; a CLI semver build with `HTTPS_PROXY` and `CURL_CA_BUNDLE` set passes both to `curl`.
- [ ] `tests/release-workflow.test.ts`: the `build-semver` rows put the stub `curl` on `PATH` with a semver `version.json` and assert the call.
- [ ] `[RELEASE-016]`: `scripts/network-env.mjs`'s `ALLOWED_ENV` row (`tests/helpers/env-scan.ts:296`), its pin in `tests/env.test.ts:395` and RELEASE-016's table gain `CURL_CA_BUNDLE`. `build-site.mjs` reads no new variable (the channel comes from `--channel`); RELEASE-017's build-site rows name the curl child's env and bun's `TELESCOPE_CHANNEL`.
- [ ] `docs/versioning.md`: telescope's first semver release follows sf2e-data's first semver release.
- [ ] Run (fail, implement, pass), `bun run lint`, `bun run typecheck`, full suite under the lock, `bun run release:check`.
- [ ] Commit: `feat(release): check the data channel before a semver build (RELEASE-008, RELEASE-017)`.

### Task 6: Specs, audits and the pre-PR review loop

- [ ] Living specs: check `docs/specs/*` against the merged code; fix wording drift in the commit of the task it belongs to (fixup + autosquash).
- [ ] Run the `spec-gap-audit` skill and the `legal-check` skill; fix findings by cause.
- [ ] Set `status: implemented` in `docs/specs/character.md` and `storage.md` once every CHAR/STORE ID is cited; `bun run spec:check` passes.
- [ ] Spec compaction: one Sonnet agent, given the repo path, base `b9f495f` and the spec files from `git diff --name-only b9f495f..HEAD -- docs/specs`, per the standing compaction rules; then `bun run spec:check`.
- [ ] Pre-PR review loop:
  1. `bun run lint && bun run typecheck && bun run test && bun run spec:check && bun run guard && bun run test:e2e`: all pass.
  2. Cycle N, first round: a fresh, non-fork Opus `Agent` reviews the whole branch (`b9f495f..HEAD`) for correctness per [Review](#review), with the spec paths and the design, writing findings to `.superpowers/sdd/s4-character-file/review-N.md` (gitignored).
  3. If findings: plan mode, verify each, group by cause, plan fixes or waivers; after approval, one `fix-wave` agent per group, one at a time; fixes amend the commit they belong to. Rerun step 1.
  4. Resume the same reviewer with `SendMessage` to check each finding it raised and the fixes; repeat 3–4 until every finding is fixed or waived. Its separate list of unrelated problems, if any, opens cycle N+1 with a fresh reviewer (step 2). The loop ends when a cycle closes with no such list. List waived and style-only findings for the user.
- [ ] Show the PR description (with the Extended merge description block) and wait for approval before signing, pushing or opening the PR.
