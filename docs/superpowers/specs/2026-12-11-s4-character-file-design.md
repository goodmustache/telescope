# S4: Character file format: design

Card: #64.

## Context

The card says "Character file format: YAML read and write, validation, migrations". Earlier designs assigned S4 these obligations:

- Save the ruleset selection: the pins and S3's `added` list, so that S6 can explain each added release after a reload (`packages/ruleset/src/types.ts` `Selection`).
- List the variant rules the character uses, such as `variant.free-archetype` (S1 design, `VariantBody`).
- Keep each channel's saved data separate (delta and semver share an origin), and make the app load data from its own channel, with a semver build that fails unless the data is semver (telescope release-automation design, ruling 1 and Consequences).

**Intent.** A character is a portable YAML file holding the player's _decisions_, never derived numbers. The engine (S5, S8) recomputes everything from the decisions plus the pinned ruleset. Upgrade mode (S12) re-runs the saved request against newer releases and re-checks the decisions.

## Decisions

| Topic                  | Decision                                                                                                                                                                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content                | An envelope plus a generic choice log. Picks are entity ids, lore topics, attributes, options or ranked spells. Gear and inventory come later through the migration chain                                                                           |
| Selection              | Save the request (sources plus as-of date, or explicit pins) as well as the completed pins and `added`                                                                                                                                              |
| YAML                   | `apps/web` converts YAML to and from plain objects; `packages/character` validates, migrates and builds plain objects. ARCH-001 is unchanged                                                                                                        |
| Scope                  | The format, plus per-channel storage, plus matching the data channel (build constant and semver data check)                                                                                                                                         |
| Format home            | TypeScript types and a hand-written validator in `packages/character`; builds on sf2e-schema's field rules and enum; no sf2e-schema change                                                                                                          |
| Licence notice         | The build generates a third-party licences file, and `/legal` links to it                                                                                                                                                                           |
| Changes to a character | `choices` hold the current state: retraining, spell swaps and reconfiguration edit the entry in place and keep its level (Player Core pp. 433–434). A dated `history` records every change, so a later step can show a "character changes" timeline |
| Details                | A `details` section of fixed, optional, length-capped fields from the character sheet                                                                                                                                                               |

## Approaches considered

- **Format home.** Hand-written TS (chosen: errors with paths like `createCatalog`'s); a `Character` Protobuf message in sf2e-schema (gives JSON Schema, but needs a cross-repo release first); JSON Schema plus ajv (needs an ARCH-001 change, and its errors are generic).
- **Content.** Envelope plus choice log (chosen); envelope only (S5 would need format v2 straight away); a typed level-1 model (designed before S5's engine exists, so likely rework).
- **YAML location.** App (chosen: ARCH-001 stays strict); engine with `yaml` allowed.

## Goals / non-goals / anti-goals

- **Goals:** a versioned file format (v1); a strict validator that lists every problem; a migration chain; a canonical writer; per-channel `localStorage`; the data base URL as a build constant on the app's channel; the semver data check; the licence notice for bundled code.
- **Non-goals:** any UI (S6: create, import, export, list); fetching bundles (S6); checking choices or pins against a catalog (S5, S12); gear, inventory, toggles, HP, conditions and other play state (S5, S9, S10); Society chronicles (S11).
- **Anti-goals:** derived values in the file; silent loss or rewriting of a file that fails to read; any new network origin; analytics.

## Design

### File format v1 (`packages/character`)

```yaml
telescope: character # constant marker
format: 1 # positive integer
id: 3f1c… # lowercase UUID v4
name: Kira
level: 3 # integer 0–20 (0: GM Core's level-0 variant, pp. 84–85)
details: # optional; every key optional
  player: Sam
  pronouns: she/her
  notes: |-
    Owes a favour to the dockmaster.
    Paid in full on Absalom Station.
ruleset:
  request: # exactly one of the two forms
    pins: [player-core-errata@2025-10-01] # explicit pins, each also in ruleset.pins
  # request: { sources: [player-core], asOf: "2025-12-31" }   # chooseReleases input; sources non-empty, unique; asOf optional, quoted
  pins: [player-core@2025-07-30, player-core-errata@2025-10-01] # completed selection; non-empty, unique
  added:
    - pin: player-core@2025-07-30 # added because the errata release supersedes it
      from: player-core-errata@2025-10-01
      reason: supersedes # S3 AddReason: supersedes | override-target | reference | earlier-release | as-of
      # entityId, referrerId: optional entity ids, present for override-target and reference (RULESET-005)
  variants: [variant.free-archetype] # entity ids starting `variant.`; unique
choices: # sorted by (level, key)
  - slot: ancestry.android/free-boost # "<grantor>/<choiceId>"; a name S5 assigns; the fixed Dex and Int boosts are derived (Player Core p. 27)
    level: 1
    picks: [{ attribute: strength }]
  - slot: background.x/lore
    level: 1
    picks: [{ lore: Spacefaring }]
  - slot: character/ancestry
    level: 1
    picks: [ancestry.android]
  - slot: class.mystic/repertoire
    level: 1
    picks: [{ spell: spell.x, rank: 1 }, { spell: spell.y, rank: 1 }]
  - slot: character/skill-feat
    level: 2
    picks: [feat.terrain-expertise]
  - slot: feat.terrain-expertise/terrain
    level: 2 # made with the feat that granted it
    via: character/skill-feat@2
    picks: [{ option: underground }]
history: # append-only, oldest first
  - at: "2026-12-11T18:04:05Z"
    key: class.mystic/repertoire@1
    before: null # null: the entry was added
    after: [{ spell: spell.x, rank: 1 }, { spell: spell.z, rank: 1 }]
  - at: "2026-12-20T09:00:00Z"
    key: class.mystic/repertoire@1 # a swap at level-up edits the entry in place
    before: [{ spell: spell.x, rank: 1 }, { spell: spell.z, rank: 1 }]
    after: [{ spell: spell.x, rank: 1 }, { spell: spell.y, rank: 1 }]
  - at: "2026-12-20T09:00:00Z"
    field: level # non-choice change: level, name, ruleset
    before: 2
    after: 3
```

The example is illustrative: it uses flow style for brevity, and its slot names are placeholders for S5's. The canonical-form fixture lives in the tests, in the writer's block style.

**Field rules**

| Field                   | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pin                     | `sourceId@releaseDate`, split at the last `@`. A pin is valid exactly when the catalog would accept it, so every selection S3 returns can be saved: sourceId non-empty (RULESET-001), date of the form `YYYY-MM-DD` (ruleset's `isReleaseDate`, form only). The date never contains `@`, so splitting at the last `@` is unambiguous                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Entity id               | MODEL-001: `^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$`, everywhere (picks, variants, grantors, `added`). RULESET-001 doesn't re-check this pattern, but published data is validated against the strict JSON Schema, which enforces it. The pattern also keeps slot keys unambiguous, because ids can't contain `/`, `@` or `>`. So a fork whose data breaks MODEL-001 gets a clear error when saving, rather than a looser format. Pins, by contrast, follow the catalog's own rules, since the catalog checks them                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Slot                    | grantor is `character` (root picks) or an entity id; choiceId `^[a-z][a-z0-9-]*$`: a `ChoiceSet.id`, or a name S5's spec assigns to a choice with no id (root picks, `AttributeBoosts`). S4 only checks the form                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Character `level`       | required integer, 0–20. Every choice's `level` is ≤ it. Stored, not derived, because levels can pass with no choice and level 0 exists                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Choice `level`          | required integer, 0–20: the character level at which the choice was made. A retrained or swapped pick keeps the entry's level (retraining: Player Core pp. 433–434; a mystic's spell swap at level-up: p. 117). A choice granted by a pick is made at that pick's level                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Pick                    | an entity id; `{ lore: <topic> }`; `{ attribute: strength…charisma }` (the `Attribute` enum names, lowercased, without the prefix); `{ option: <slug> }` for a fixed-list option or setting that is not an entity (terrain, crafting specialty, ancestry boost mode, solar weapon trait; Player Core pp. 24, 140, 228–229), slug `^[a-z][a-z0-9-]*$`; or `{ spell: <entity id>, rank: 1–10 }` for a spell learned at a rank (spontaneous repertoires hold one spell at several ranks, Player Core p. 296). sf2e-schema's `ChoiceSet.options` lists only entity ids today, so S5 decides how the data offers option slugs and ranks (a schema change, or lists fixed in the engine); S4 checks the form only                                                                                                                                                                                                                                    |
| Picks                   | non-empty; order is significant (it is the order chosen, and the priority S5 drops from when a count falls, Player Core p. 97). No pick repeats within an entry: attribute boosts in one entry must be different attributes (Player Core p. 23); attributes may repeat across entries. Lore topics compare case-insensitively after NFC; spell picks compare by (spell, rank)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Choice order            | not significant: choices gained at one level are gained together, and S5 resolves within-level rules (such as the dedication gate, Player Core p. 174) from the rules, not from file order. `readCharacter` returns choices sorted by (level, key), and `toDocument` sorts the same way, so an order change is never a change to record. Keys compare by UTF-16 code unit (`compareStrings`, `packages/ruleset/src/order.ts`, copied since ruleset is a devDependency only), never by locale                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `details`               | optional object; every key optional; unknown keys are errors; values are strings (a hand-written `age: 25` is a number and is rejected with "quote it"; the writer quotes it). Single-line keys, at most 200 code points each, with `name`'s character rules: `player`, `pronouns`, `gender`, `age`, `height`, `weight`, `homeWorld`, `portOfCall`, `deity` (free text until the data models deities), `faction`. Multi-line keys, at most 5,000 code points each, with the same rules plus LF line breaks inside the text (no leading or trailing whitespace or line break; the writer uses `\|-`): `appearance`, `personality`, `attitude`, `likes`, `dislikes`, `catchphrases`, `edicts`, `anathema`, `allies`, `enemies`, `backgroundNotes`, `classNotes`, `campaignNotes`, `notes` (Player Core p. 25; character sheet pages 1 and 3)                                                                                                     |
| `history`               | optional list, oldest first. Each record has:<br>• `at`: a real UTC date and time, `YYYY-MM-DDTHH:MM:SSZ`, with seconds 00–59. Times are fixed-width, so they are compared only as strings, never through `Date`, and are non-decreasing along the list.<br>• `before` and `after`.<br>• Exactly one of `key` or `field`. `key` is a choice key: `before: null` means added, `after: null` means removed, and otherwise both are full, non-empty picks lists; both null is invalid. `field` is `level`, `name` or `ruleset`; neither value is null, and each passes that field's own rules; a `ruleset` value is `{request, pins, variants}`, without `added`, which is derived.<br>`details` edits are not recorded, because they are descriptive and can be large. History is a record, not a source of truth: it is validated for form only and never replayed against `choices`. Its size is bounded by bytes at save time (App → Storage) |
| Never stored            | items and inventory (a later format adds an `inventory` section with per-instance ids; `choices` never holds items); daily-preparation and per-use choices (familiar abilities, robot companion customizations chosen each day, Adaptive Talent; Tech Core pp. 76, 78; Player Core p. 106); play state (HP, conditions, charges)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `via`                   | optional: the key of the choice whose pick granted this slot's grantor, so two grants of one repeatable feat at one level stay apart. A choice's key is `<via>>` (when present) + `<slot>@<level>`. `via` must be the key of another entry; no cycles. The grantor may come from that entry's pick directly or through grants (a feat granting a feature with a `ChoiceSet`), so whether the pick really grants it needs the catalog and is S5's check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Choices                 | one entry per key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `name`                  | 1–200 code points; no Cc, Cs (lone surrogates), Zl or Zp (U+2028/U+2029, which YAML 1.1 reads as line breaks), and no Cf (from a fixed table of Unicode 16.0's Cf code points in the code, not the engine's `\p{Cf}`, so every browser agrees) except ZWNJ U+200C, ZWJ U+200D and the tag characters U+E0020–U+E007F (emoji sequences, Persian and Indic names); no noncharacters (U+FDD0–U+FDEF and each plane's U+xFFFE/U+xFFFF, outside YAML's printable set). Other unassigned code points are allowed, since each JS engine has its own Unicode version; not padded with whitespace (rejected, not trimmed, so the round trip stays exact)                                                                                                                                                                                                                                                                                                |
| Lore topic              | 1–100 code points, same character rules as `name`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Within-file consistency | every `added[].pin` and `added[].from` is in `pins`; `added` is unique by pin; `request.pins` is non-empty, unique and ⊆ `pins`; order is kept as given, since only a catalog knows catalog order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Strictness              | unknown keys are errors; keys are checked against own-property allowlists (`__proto__` and `constructor` fail); numbers are finite integers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

**Types.** In memory, `CharacterFile` uses `ReleasePin` and `AddedRelease` objects that are structurally identical to `@telescope/ruleset`'s; a type test checks that they are assignable both ways. `@telescope/ruleset` is a devDependency only, because ARCH-001 limits runtime dependencies. Only the document form writes pins as strings.

### Engine API (`@telescope/character`; pure; plain objects in and out)

```ts
CURRENT_FORMAT = 1
readCharacter(doc: unknown): CharacterFile          // marker, format, migrate, validate; throws CharacterFileError
toDocument(file: CharacterFile): JsonObject         // canonical key order and pin strings, for the writer
newCharacter(init: { id; name; level; request; selection; variants }): CharacterFile   // validated; choices and history empty. An empty selection (chooseReleases with asOf before every release) is an error: a character needs data, and S6 tells the player
recordChanges(before: CharacterFile, after: CharacterFile, at: Date): CharacterFile  // the app calls it before each save
```

`recordChanges` rules:

- It returns `after` with history records appended for every changed choice key and field, all stamped with the same time.
- **Record order:** changed or added keys in `after`'s (sorted) order, then removed keys in `before`'s sorted order, then fields in the order `level`, `name`, `ruleset`.
- **Timestamp:** `at` is formatted to whole seconds. If it sorts before the last record's time as a string (a device clock that is behind), the last record's time is used instead, so the list stays non-decreasing and saving is never blocked. An invalid `Date`, or a year outside 0000–9999, is a `CharacterFileError`.
- **Rejected inputs:** a different `id`, or an `after.history` that is not exactly `before.history`. The latter means a stale copy would drop records.
- `trimHistory(file)` returns `file` without its oldest save, meaning every record that shares the oldest `at`, so a change is never half-shown. The store uses it.

- `CharacterFileError.problems` lists every problem, each with a path (`choices[2].picks[0]`) and a message. Messages are capped like RULESET-001's (the first 1,000 problems, 1,000 characters each), and values in them are escaped.
- **Migrations:** `migrations[n]` is `{ validate, migrate }` for format `n+1`: `validate` is that format's own validator (kept when the format is superseded), and `migrate` takes a valid `n+1` document to `n+2`. `readCharacter` checks the marker, then `format`: an integer from 1 to `CURRENT_FORMAT`, and above it fails with "made by a newer Telescope". It then validates each old format before its step, so a malformed old file gives a `CharacterFileError` with paths, never a `TypeError`, and validates the result. Steps are pure and never mutate their input. v1 ships with no steps; tests inject a step list to prove ordering, purity and the newer-format error.
- `readCharacter(toDocument(f))` deep-equals `f`.
- Migrations rewrite `history` records as well as `choices`, so old records stay in the current pick forms.

### Rulebook validation

The model was checked against Player Core (character creation, ancestries, backgrounds, skills, all six classes, archetypes, feats, spells, equipment), Tech Core (mechanic, technomancer, companions), GM Core variant rules, Galactic Ancestries, Alien Core, Galaxy Guide, Absalom Station and six Society chronicles.

**Fits as designed (no new field):**

- subclasses and class options (leadership style, connection, specialization, fighting style, paradox, programming language);
- feats that ask for a further choice (a `ChoiceSet` on the feat, with `via`);
- repeatable feats (`via` keeps instances apart);
- sub-objects: a drone's chassis, a turret's arrays, a familiar. The drone or chassis entity is the grantor and `via` points to the pick that granted it. Their statistics derive from the owner (Tech Core pp. 37–38, 74–75). A robot companion's customizations and a familiar's abilities are chosen each day, so they are play state and are never stored (Tech Core pp. 76, 78).
- variant rules: each is on or off, and GM table policy changes validation, not storage (GM Core pp. 82–87);
- parameterised options (Skill Module, Creature Speech): a `ChoiceSet` on the option's entity (Galactic Ancestries p. 6).

**Added after checking the rulebooks:** the pick kinds `{option}` and `{spell, rank}`; distinct attributes within an entry; the stored character level, with 0 allowed; picks ordered; the current-state model plus `history`; `details`; the "never stored" list.

**Deferred:** inventory, its upgrade hosts, augmentations and nanocyte registration (Player Core pp. 232–293; Tech Core pp. 54, 64–65); Society chronicles, which get a top-level list in a later format (header, XP, credits, boons, story checkboxes, items made available, notes; scenarios 1-01 to 1-08); GM-made mixed heritages (Galactic Ancestries p. 5).

**Notes for S5's spec** (rules over the log, not format):

- **Slot naming.**
  - Use one `character/heritage` slot, because a versatile heritage replaces the ancestry heritage (Player Core pp. 82–83).
  - Give voluntary and optional flaws their own slot (Player Core p. 25; Galactic Ancestries pp. 34–37, 56–59).
  - Record the alternate ancestry boosts as `{option}` on an ancestry-boost-mode slot (Player Core p. 24).
  - Variant slots never reuse a base choice id: an ancestry paragon slot at level 1 or 5 would otherwise collide with the base slot (GM Core p. 86).
  - A substitute training slot is named after its redundant grant (Player Core pp. 22, 92).
  - The witchwarper's key-attribute choice is its own slot (Player Core pp. 99, 163).
- **Slot kinds.**
  - Archetype feats occupy class-feat slots (Player Core p. 174).
  - Free-archetype slots have their own choice id (GM Core p. 84).
- **Dependent pools and counts.** These are derived by replay, never stored:
  - the deity's influence on background options;
  - Convergent Evolution;
  - "already trained, choose another skill";
  - pick counts that depend on the Intelligence modifier;
  - partial boosts;
  - skill-rank progression.
- **Grants that fix a feat's parameter**, such as Scientist's Assurance, record nothing in the file.

### App (`apps/web`; depends on `@telescope/character` and `yaml@2.9.1`)

- **YAML** (`#lib/character-yaml.ts`):
  - `parseCharacterYaml(text)` rejects text over 1 MiB (UTF-8 bytes), then calls `parseDocument` with the YAML 1.2 core schema and unique keys. Before converting to JS it walks the AST and rejects every alias and every node with an explicit tag (the library has no option that rejects tags; `!!binary` would become a `Uint8Array`). Parse errors and warnings, alias and tag rejections all become `CharacterFileError` problems with `line:column` paths, never a raw `YAMLParseError` or `ReferenceError`. Then it calls `readCharacter`.
  - `stringifyCharacterYaml(file)` writes `toDocument(file)` in block style, with no line wrapping, LF line endings and one trailing newline. A string is quoted when its plain form would resolve to a non-string under the `core` or the `yaml-1.1` schema, or is `=` or `<<`, so the output parses the same under YAML 1.1 and 1.2. Tests use fixtures for each case (`yes`, `NO`, `~`, `1:30`, `0x1`, `0o17`, `2025-12-31`, `=`, `<<`), not only the library's own 1.1 mode.
  - Round trips: `parse(stringify(f))` deep-equals `f`, and `stringify(parse(t))` equals `t` for canonical `t`.
- **Storage** (`#lib/character-store.ts`, over an injected `Storage`, `localStorage` by default):
  - Keys are `telescope:<channel>:character:<id>`, and each value is the YAML text. The `telescope:` prefix matters because the origin is shared with the other goodmustache Pages sites.
  - `list()` and `load(id)` return each entry either read or failed (with its problems). They never delete or rewrite. A stored file whose `id` differs from its key is a failed entry.
  - `save(file)` writes the current format. It refuses to replace an entry that fails to read unless given `{ replaceUnreadable: true }`.
  - **Validation:** `save` writes `stringifyCharacterYaml(readCharacter(toDocument(file)))`, so it validates and sorts first and never writes text that `load` would reject; an invalid file is refused with its problems and nothing is written.
  - **Size budget:** if the YAML text is over 896 KiB of UTF-8, `save` drops the oldest saves from history (`trimHistory`) until it fits, and reports how many records were dropped. It refuses only when the text is still over the budget with no history left. So history never makes a file unreadable or too big to save. A browser storage quota error is still returned as an error; S6 tells the player to export or remove characters.
  - The default `localStorage` is looked up lazily inside the error handling, because reading the global itself can throw `SecurityError`.
  - `remove(id)`.
  - Blocked storage (`SecurityError`) and quota errors are returned as errors. Across tabs, the last write wins, including its history; records only another tab saved are lost (accepted: one player, one tab at a time).
  - A downgrade to an older build reports "newer Telescope" and never rewrites the file.
- **Channel build input:** `TELESCOPE_CHANNEL` takes `delta` or `semver`; unset or empty means `local`.
  - It is read only in `vite.config.ts` and validated in `buildSettings`, which exposes it as `__TELESCOPE_CHANNEL__`.
  - `build-site.mjs` passes its `--channel`. CI's `e2e-delta` job sets `TELESCOPE_CHANNEL: delta` on both its Build step and its End-to-end tests step, because Playwright's `webServer` rebuilds; `tests/workflow.test.ts`'s exact pin of those steps changes with it.
- **Data base URL:** a new `dataBaseUrl(value, channel)` in `csp.ts` (erasable TypeScript, RELEASE-008) builds the URL.
  - It starts from the validated `SF2E_DATA_URL` (default `DEFAULT_DATA_URL`), keeps the path, removes every trailing `/`, and adds `/delta` on `delta` and `local`.
  - `buildSettings` returns it as `__SF2E_DATA_BASE__`.
  - A fork's data site must mirror sf2e-data's layout (README). The CSP origin is unchanged.
- **Semver data check** (`build-site.mjs`; child-env doc comment in `build-site.d.mts` updated): on `--channel semver`, after every local check and before building, it fetches `<data base>/version.json`.
  - The fetch runs as a synchronous `spawnSync` `curl` child, so `buildSite` stays synchronous (no change to `build-site.d.mts`'s signature or the existing `toThrow` tests). `-q` is its first argument, so `~/.curlrc` is never read (the stub asserts it), like Bun's empty `--config`. Flags: `-q --silent --show-error --proto =https --max-time 30 --max-filesize 65536 --write-out '\n%{http_code}'`. Redirects aren't followed, and any status other than 200 (a 301 included) fails with that status. The child runs with its environment built by name (RELEASE-010). It gets `PATH`, `HOME` and the network variables from a new `curl` entry in `scripts/network-env.mjs`'s `NETWORK_NAMES` (the proxy names, `ALL_PROXY`/`all_proxy`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `CURL_CA_BUNDLE`), with `curlEnv` and the `processNetworkEnv` entry, so `network-env.mjs` stays the only reader (RELEASE-017; `tests/network-env.test.ts`'s key list, RELEASE-016's table, `tests/env.test.ts` and `tests/helpers/env-scan.ts` rows), so tests stub `curl` on `PATH` exactly as they stub `bun` and `gh`. The output is parsed as strict JSON. This keeps scripts' network access in child processes, and lets `tests/release-workflow.test.ts`'s semver `build-semver` rows (which run the real `build-site.mjs`) supply a stub `version.json` and assert the call.
  - It fails unless the fetched data `version.json`'s `channel` is `semver`. The data's schema version is not checked here; RULESET-001 rejects an unsupported one at runtime.
  - Failures give their reason, escaped (RELEASE-009).
  - Tests: every test that runs `build-site.mjs` on semver (in-process, CLI and the workflow rows) puts a stub `curl` on `PATH`; cases cover a semver, delta, unreadable, oversized and failing response. No test reaches the network.
  - So telescope's first semver release waits for sf2e-data's first one; `docs/versioning.md` states that order.
- **Constants and env bookkeeping:** `src/app.d.ts`, `eslint.config.js` and `.oxlintrc.json` (its `apps/web/src/**` override, beside `__TELESCOPE_ISSUES_URL__`) globals; REPO-005; RELEASE-011 (`TELESCOPE_CHANNEL` read only in `vite.config.ts`; reword "the app makes no request to check the data", since the semver build now does, and "only the origin is used" / "sets only the data origin", since the path now feeds `__SF2E_DATA_BASE__` while the CSP still uses only the origin); `tests/helpers/env-scan.ts` (`ALLOWED_ENV` vite.config row, `SHELL_ENV` playwright row); `apps/web/build-settings.test.ts` (exact keys of `buildSettings`); `packages/character/src/index.test.ts` (replaces the `PACKAGE` placeholder test); `apps/web/vite-config.test.ts` (stub `TELESCOPE_CHANNEL`, a rejection row, assertions on both new defines); `tests/site.test.ts` (`expectCleanBuild`'s exact child-env key lists gain `TELESCOPE_CHANNEL`; `options()` defaults to semver, so a shared stub `curl` goes on `PATH` for in-process tests); `tests/lint.test.ts` (ESLint web globals). RELEASE-016's row for `vite.config.ts`, its "only the five `webServer` names" rule for `playwright.config.ts` (now six) and `tests/env.test.ts` and `apps/web/playwright-config.test.ts`; RELEASE-017's rows for the build-site child and Playwright's `webServer`; the child-env doc comment in `build-site.d.mts`.
- **Licence notices:** `build.license: { fileName: "third-party-licenses.md" }` in `vite.config.ts` emits the file into the client output, and so into the site.
  - The `/legal` page links to it through a build constant `__TELESCOPE_LICENSES_URL__` = `` `${base}/third-party-licenses.md` ``, defined in `vite.config.ts` from `buildSettings().base`. Kit 3.4.1's public `$app/paths` exports only `asset`, `resolve` and `match`: `resolve()` would produce a `#/` app route in hash mode, and `asset()` only types `static/` files. The file exists only in builds, so the link 404s under `bun run dev`; that is accepted. The e2e asserts the href has no `#` and the response body starts with Vite's licence heading.
  - It also closes the existing notice gap for the bundled Svelte and Kit runtime (MIT).
  - Vite lists only packages in emitted chunks. S4 has no UI that imports the YAML or storage modules, so `yaml` is tree-shaken out until S6. Vite derives the package list. Tests check that the built site has the file, that it starts with Vite's licence heading and that it names `svelte`, without asserting the exact set, so dependency bumps don't break the test. S6's spec adds the `yaml` assertion. The SSR build's copy stays in `.svelte-kit/output/server`, and only the client copy ships.
  - `LEGAL.md` stays untouched.

### Specs

- New `docs/specs/character.md` (CHAR-001…): format, field rules, consistency, migrations, canonical writing, API.
- New `docs/specs/storage.md` (STORE-001…): YAML limits, storage keys, failure handling.
- `release.md`: RELEASE-008 (channel passed, semver data check and its order), RELEASE-011, RELEASE-016, RELEASE-017.
- `legal-notices.md`: a new LEGAL requirement for the licences file and the link from `/legal`.
- `repo-hygiene.md`: REPO-005 globals. `architecture.md`: unchanged unless the devDependency-only rule needs its own ID.
- `privacy.md`: unchanged (no new origin; storage stays local). Run `legal-check`.

## Left to the builder

Requirement wording and numbering; file layout inside `packages/character/src`; error message text beyond what is fixed above; test fixtures.

## Verification

`bun run lint`, `typecheck`, `test`, `spec:check`, `guard` (runs `bun scripts/repo-guard.mjs`), `test:e2e`. Store tests use an in-memory `Storage`; semver-check tests stub `curl` on `PATH`; e2e checks that `/legal` links to the licences file and that the file is served.
