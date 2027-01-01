# Design: rituals, actions and precious materials (S7c)

Entity types and text for Player Core's rituals, standalone actions and precious materials. S is sf2e-schema, T telescope, D sf2e-data. PC is Player Core, TC Tech Core, AC Alien Core; pages are printed pages. Each field was checked against every printed entry and later books.

## Where we are

| Part                                                  | Status                                  |
| ----------------------------------------------------- | --------------------------------------- |
| Survey; plan, rules and legal review                  | Done; this version has their fixes      |
| **Your approval and decisions**                       | **Next**                                |
| Schema 0.14.0; T's pin; D's pin and tools             | After the approval; merged back to back |
| Entries: 19 rituals, 104 or 107 actions, 10 materials | Written beside the tools; merged last   |

## Decisions for the maintainer

| #   | Question                                                                                                                                                                                          | Options                                                                                  | Recommendation                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The count of 104 leaves out three actions that PC prints on their own: Refocus (p. 296), Invest an Item (p. 282) and Reactive Strike (p. 414). Add them?                                          | (a) Add them: 107. (b) Keep 104                                                          | (a). The rule is then: every action that the book prints as an entry outside a class, feat, ancestry or item. Cast a Spell and Activate an Item are general rules |
| 2   | How are a ritual's checks and casters stored?                                                                                                                                                     | (a) As the printed line. (b) As skills and ranks that a program can read                 | (a). Many lines print alternatives, conditions or no rank. Nothing reads them yet, and (b) can be added later                                                     |
| 3   | High-grade orichalcum's weapon price adds 2,250 credits per Bulk (p. 279). The other nine materials' pattern and its own craft line point to 22,500. No errata or FAQ covers it. Which is stored? | (a) As printed; S8 rules on it before it computes a price. (b) 22,500 now, with a ruling | (a). No sheet uses it yet, and an errata may come first                                                                                                           |
| 4   | Names: which setting words may stand in the entries?                                                                                                                                              | (a) The [table of names](#names). (b) Another outcome for single words                   | (a). It follows the decisions made for the rest of PC                                                                                                             |

### Names

| Words                                                 | Where                                                                       | What happens                                                                                                                                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "xenowarden", "necrovites"                            | Atone, Create Undead (pp. 382, 385)                                         | Paraphrased without the word. Only "Xenowardens" and "Necrovite" are blocked today; the other forms are added: singular and plural, lower case and capitalized |
| "Embri", "the Vast"                                   | Sample tasks of Earn Income and Recall Knowledge (pp. 187, 191)             | Added as blocked. Paraphrased without the name, so the rank keeps its example                                                                                  |
| "Ghost Levels", "Chk Chk"                             | Boxes of Recall Knowledge (p. 190) and Craft (p. 237)                       | Blocked already. Paraphrased without them                                                                                                                      |
| "Castrovel", "Absalom Station", "Near Space", "Drift" | Sample tasks of Subsist, Recall Knowledge and Operate Device (pp. 191, 196) | Allowed already. Stay verbatim                                                                                                                                 |
| "Abysium", "Djezet", "Noqual", "Siccatite"            | The materials (pp. 278–279)                                                 | Added as allowed: names of game elements                                                                                                                       |
| "corpsefolk", "nihili", "civusdaemons"                | Create Undead, Binding Circle (pp. 385, 383)                                | Added as allowed: kinds of creature                                                                                                                            |

All other names in these entries are allowed already and stay where a rule needs the sentence; see [Entries with names](#entries-with-names).

## Schema 0.14.0

New numbers: `Entity.body` has `ritual = 43`, `action = 44`, `material = 45`; `EntityKind` has `ENTITY_KIND_RITUAL = 24`, `ENTITY_KIND_ACTION = 25`, `ENTITY_KIND_MATERIAL = 26`.

Rules annotations are omitted. `ID` is the entity id pattern.

```proto
message RitualBody {
  int32 rank = 1 [(buf.validate.field).int32 = {gte: 1, lte: 10}];
  ActionCost cast = 2;                // ACTION_KIND_ACTIVITY, "1 day"
  // The lines below are the base version's; what heightening changes is text.
  TextBlock cost = 3;
  TextBlock requirements = 4;
  TextBlock secondary_casters = 5;
  TextBlock primary_check = 6;
  TextBlock secondary_checks = 7;
}

message ActionBody {
  // Unset: the entry prints no icon; its text may say how long it takes.
  ActionCost action_cost = 1;
  // The skills that the heading or the "Skills" line names; the text says when
  // each applies. Empty: none is named there, though the text may ask for a check.
  repeated string skill_ids = 2 [(buf.validate.field).repeated = {
    unique: true
    items: {string: {pattern: ID}}
  }];
  bool trained_only = 3;
  TextBlock prerequisites_text = 4;
  TextBlock trigger = 5;
  TextBlock requirements = 6;
  // action_body.trained_only_needs_skill:
  //   !this.trained_only || size(this.skill_ids) > 0
}

enum MaterialGrade {
  MATERIAL_GRADE_UNSPECIFIED = 0;
  MATERIAL_GRADE_LOW = 1;
  MATERIAL_GRADE_STANDARD = 2;
  MATERIAL_GRADE_HIGH = 3;
}

message MaterialStats {
  MaterialGrade grade = 1 [
    (buf.validate.field).required = true,
    (buf.validate.field).enum = {defined_only: true, not_in: [0]}
  ];
  int32 level = 2 [(buf.validate.field).int32 = {gte: 1}];
  // As printed. By PC p. 278 it is the price of one projectile; TC p. 110 reads
  // the same prices as being for 10.
  Price ammunition_price = 3;
  Price weapon_price = 4;             // without the part for Bulk
  Price weapon_price_per_bulk = 5;    // added for each Bulk of the weapon
}

message MaterialBody {
  repeated MaterialStats grades = 1;
  // material_body.grades_unique: this.grades.map(g, g.grade).unique()
}
```

**Required on a whole entity** (MODEL-032; a PATCH may omit them): `ritual.rank`, `ritual.primaryCheck`, `material.grades` (at least one).

### Why these fields

| Point                        | What the books print                                                                                                                           | Result                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Ritual lines                 | PC: 16 of 19 print a Cost, one Requirements. AC's three (p. 214) print no cost, secondary casters or secondary checks                          | Only rank and primary check are required                                                            |
| Ritual traditions            | None. The primary check's skill decides (PC p. 381), which says nothing for Computers (Awaken Computer, Forge Drift Beacon, Commune)           | No field. Open for S9: the save DC needs a tradition (p. 382)                                       |
| Action cost                  | An icon, or a range (Drive, PC p. 204). Most exploration and downtime activities, Lie (p. 198) and Invest an Item print none                   | The existing `ActionCost`                                                                           |
| Exploration, downtime        | A trait. Implant Augmentation swaps them in downtime (p. 431); Cover Tracks and Track lose exploration in an encounter, as one action (p. 208) | No field; the text says it                                                                          |
| Skill                        | The heading, or a "Skills" line. A vehicle can add skills to Piloting (GM Core p. 236)                                                         | `skill_ids`, never a complete list                                                                  |
| Trained only                 | The heading over the action                                                                                                                    | `trained_only`. The heading decides where the glossary omits it (Hack, Track, the piloting actions) |
| Prerequisites                | Implant Augmentation (PC p. 431), and three TC actions (pp. 183, 193)                                                                          | `prerequisites_text`                                                                                |
| Frequency, Cost of an action | None in PC; a few in TC and GM Core                                                                                                            | Left out. Adding them later breaks nothing                                                          |
| Material grades              | Low, standard, high (PC p. 278), not `ItemGrade`'s scale. No Hardness or Hit Points                                                            | A separate enum                                                                                     |

Two limits remain. Two TC actions (pp. 38, 193) cost one action _or_ a reaction, which needs a later field. Siccatite is hot or cold, which needs a key in the character file (S8).

### What later cards read

| Card                            | Reads                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| S8, leveling                    | A material's grades, levels and prices. Rank and skill don't limit learning a ritual (PC p. 381)                          |
| S9 and S10, play and combat aid | Text and labelled lines; an action's cost, traits and skills; a ritual's rank and primary check, which limit _casting_ it |

**Open points for S8 and S9.** No number uses these, so each text is stored as printed:

- **Ammunition price:** for one projectile (PC p. 278) or for 10 (TC p. 110). Grenades and missiles depend on it too.
- **Implant Augmentation:** 1 hour per two item levels (PC p. 288 and errata item 59) or 1 hour per level, less in some places (p. 431).
- Two FAQ answers change how Area Fire and Auto-Fire play.

## Ids and sources of text

- **Id.** `ritual.`, `action.` or `material.` and the name's slug. A material is named without "Ammunition": `material.cold-iron`.
- **Same name, other type.** The prefix separates them, such as `spell.fly`, `movement.fly` and `action.fly`. No feat, class feature or item shares a slug.
- **Same name again.** A later book's reprint of the same action isn't entered (GM Core p. 236). A different action takes its owner's name in the slug (DATA-045). When one book prints two of one name, as TC does with Scan for Magic (pp. 175, 181), both do.
- **Printed twice.** One entity. Its fields come from the main lists (PC pp. 408–411, 430–432), and the other printing is a further block: Leap (p. 195), Switch Hands (p. 254), Install Upgrade (p. 268, whose Requirements differ).
- **Already elsewhere.** The second printings of Push Off (p. 441), Area Fire and Auto-Fire (p. 255) are in `condition.untethered`, `trait.area` and `trait.automatic`, and stay there only.
- **Invest an Item** (p. 282) is printed once, and `trait.invested` holds it now. With decision 1 (a) that block moves to the action. The trait keeps its other three: purpose and limit of 10, activating (p. 282), and wearing (p. 284).
- **Section and entry of one name**, such as Decipher Writing (p. 186): one entity. The section's introduction and its unboxed subsections are further blocks: the three ways to Earn Income (pp. 187–188) and Learned Spells (p. 190, Learn a Spell).
- **Not repeated.** An action printed inside a class, such as Aim, is already a `class-feature`. Those of feats, ancestries and items stay with their owner.
- **Skills.** Disable a Device lists Thievery and Computers (p. 196: computerized devices only).
- **Reactive Strike** gets an original sentence: only a creature that has it can use it.
- **Materials.** Numbers go in the fields. The grade lines also stay in `text`, because only they hold the craft requirements. Two of those look misprinted (cold iron, high; shimmerstone, standard); they stay.

### Boxes and tables

One rule, in this order:

1. What an entity already holds stays only there. That covers the skill chapter's other boxes, such as falling (p. 194) or formulas (p. 197).
2. Else, a box or table with a rule for named actions or rituals is a further block, with its page, on **each** of them.
3. Else it isn't entered: lists, story, advice and general rules.

The [appendix](#boxes-and-tables-by-page) places the boxes by page. For any other box, an entry stream applies the rule and reports it.

### Errata

Each of two entries gets a PATCH in `player-core-errata/2026-01-14/overrides/`: item 72 `ritual.forge-drift-beacon` (mask `ritual.secondaryCasters`, PC p. 385) and item 74 `action.recharge` (mask `action.requirements`, p. 432). The override of `item.battery` for item 74 stays. The comment in `release.yaml` lists items 19, 59 and 73 as without an override.

## Builder and character files

- **Nothing is computed.** No entry has an effect.
- **Choices.** `KINDS` in `slots.ts` must name every kind, so it gets the three. A filter may leave its kind out, and then offers every entity. So `filterAccepts` in `slots-choice.ts` refuses the three, as it does reprinted languages (BUILD-016). A test in `slots.test.ts` checks that a filter without a kind neither offers nor accepts one of each.
- **Material ids.** A character file's `material.id` is the entity id. Until S8, only its form is checked, and the material is reported as not computed (BUILD-033). S8 makes an unknown id or grade a `data` problem.
- **Schema lines.** The pin moves to v0.14.0 and `PREVIOUS_LINE` to `[0, 13]`, so the app drops 0.12.

## Tools in sf2e-data

|                     | Ritual                                  | Action                                                                                     | Material                                                                             |
| ------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `draft` selects     | Printed type RITUAL                     | Entries with an icon, trait line or results in the named sections, plus decision 1's three | Type ITEM under "Precious Ammunition & Weapons"                                      |
| `draft` reads       | Rank, cast, labelled lines              | Icon, skills and training, labelled lines, sample tasks                                    | Each "Type" line, which ends in "ammunition" or "weapon": grade, level, three prices |
| `text:check` labels | Cost, Requirements, casters, checks     | Prerequisites, Trigger, Requirements                                                       | None                                                                                 |
| `text:check` finds  | By name                                 | By name, in any section                                                                    | By name with "Ammunition"                                                            |
| TODO for a person   | Casters with conditions; the cost table | "others"; no icon; second printing; a box of the [appendix](#boxes-and-tables-by-page)     | A price off the pattern of decision 3                                                |

`validate` checks that `skill_ids` name skills. `reserved` scans the new text fields and skips `skill_ids`.

## Legal

- Each entry follows `sources/README.md`: an allowed name may stay beside a rule, and a rule with a blocked name is paraphrased in its own block.
- **Lore only, left out:** the openings of Abysium, Adamantine, Aucturnite, Djezet, Noqual, Shimmerstone and Siccatite. That removes the blocked "Veskarium".
- `legal-check` runs on each whole pull request. The materials and the [entries with names](#entries-with-names) are read closely.
- The words of decision 4 enter `reserved-terms.yaml`, pinned, in H's pull request, which explains each pin.
- **To compare with Archives of Nethys:** Atone, Create Undead, Earn Income, Recall Knowledge and Shimmerstone for their names; Blight, Command an Animal and Operate Device for text that reads wrong. Where no address is known, the text is checked against the PDF, and you accept each missing comparison in the pull request, which names each word.

## Publishing

D's and T's delta builds use the schema's newest delta, so they fail from its merge until H and the pin merge. The last builds stay up.

CI can't test T and H before the release, because the pin must be a released `vX.Y.Z`. Locally the schema branch's package is copied into `node_modules`, as for 0.13.0.

1. This design and the #303 design are approved. S holds both designs' fields and is green in CI. T, with both parts, and H pass their gates on its final commit. All are reviewed, and you approve descriptions and merges.
2. Just after a scheduled sf2e-data run, S merges. Its whole Publish run must finish, `delta` and v0.14.0, because T and D publish with the schema's delta.
3. T and H get the pin and lockfile, and their CI must turn green.
4. T merges. H merges only when <https://goodmustache.github.io/telescope/delta/version.json> names T's merge commit and the 0.14.0 schema commit: an app that reads 0.12 and 0.13 rejects every 0.14 bundle, even without a new entry. No workflow checks this.
5. Other work in D and T merges before step 2 or after step 4. The entries follow.

## Streams

The [appendix](#files-per-stream) gives each file one owner. All streams start against the schema branch.

- H1 to H3 report changes to shared files to H, and entry streams new terms to the main session.
- **One stream at a time:** only the merges of steps 2 to 4.

## Appendix: ids and printed pages

Ids are written without their prefix. "†" means trained only.

### R: rituals (19, `ritual.`)

Rank in parentheses. All are uncommon, except `wish`, which is rare.

- 382: `animate-object` (2), `atone` (4)
- 383: `awaken-animal` (6), `awaken-computer` (6), `binding-circle` (6), `blight` (4)
- 384: `call-spirit` (5), `collective-memories` (7), `commune` (6)
- 385: `consecrate` (2), `control-weather` (8), `create-undead` (2), `forge-drift-beacon` (9)
- 386: `planar-displacement` (7), `planar-servitor` (5), `plant-growth` (4)
- 387: `primal-call` (6), `resurrect` (5), `wish` (10)

### A1: actions, general skill actions to Diplomacy (33, `action.`)

- General: `decipher-writing`† 186, `earn-income`† 186, `identify-magic`† 188, `learn-a-spell`† 189, `recall-knowledge` 191, `subsist` 191
- Acrobatics: `balance` 192, `tumble-through` 192, `maneuver-in-flight`† 192, `squeeze`† 192
- Arcana: `borrow-an-arcane-spell`† 193
- Athletics: `climb` 193, `force-open` 193, `grapple` 194, `high-jump` 194, `long-jump` 194, `reposition` 194, `shove` 194, `swim` 195, `trip` 195, `disarm`† 195
- Computers: `access-infosphere` 195, `operate-device` 196, `hack`† 196
- Crafting: `repair` 196, `craft`† 197
- Deception: `create-a-diversion` 198, `impersonate` 198, `lie` 198, `feint`† 198
- Diplomacy: `gather-information` 199, `make-an-impression` 199, `request` 199

### A2: actions, Intimidation to Thievery (26, `action.`)

- Intimidation: `coerce` 200, `demoralize` 200
- Medicine: `administer-first-aid` 201, `treat-disease`† 201, `treat-poison`† 202, `treat-wounds`† 202
- Nature: `command-an-animal` 202
- Performance: `perform` 204
- Piloting: `drive`† 204, `navigate`† 204, `plot-course`† 204, `run-over`† 205, `stop`† 205, `stunt`† 205, `take-control`† 205
- Society: `create-forgery`† 206
- Stealth: `conceal-an-object` 207, `hide` 207, `sneak` 207
- Survival: `sense-direction` 208, `cover-tracks`† 208, `track`† 208
- Thievery: `palm-an-object` 209, `steal` 209, `disable-a-device`† 209, `pick-a-lock`† 209

### A3: actions, basic, specialty basic and exploration (45, `action.`)

- Basic: `aid` 408, `crawl` 408, `delay` 408, `drop-prone` 408, `escape` 408, `interact` 408, `leap` 409, `ready` 409, `release` 409, `seek` 409, `sense-motive` 409, `stand` 410, `step` 410, `stride` 410, `strike` 410, `take-cover` 410
- Specialty basic: `area-fire` 410, `arrest-a-fall` 410, `auto-fire` 410, `avert-gaze` 411, `burrow` 411, `dismiss` 411, `fly` 411, `grab-an-edge` 411, `mount` 411, `point-out` 411, `push-off` 411, `raise-a-shield` 411, `sustain` 411, `switch-hands` 411
- Exploration: `analyze-environment` 430, `avoid-notice` 430, `defend` 430, `detect-magic` 430, `follow-the-expert` 431, `hustle` 431, `implant-augmentation` 431, `install-upgrade` 431, `investigate` 431, `livestream` 431, `recharge` 432, `repeat-a-spell` 432, `scout` 432, `search` 432, `sustain-an-effect` 432
- With decision 1 (3 more): `invest-an-item` 282, `refocus` 296, `reactive-strike` 414

### M: precious materials (10, `material.`)

Levels by grade: low / standard / high.

| Id             | Page | Rarity   | Levels      |
| -------------- | ---- | -------- | ----------- |
| `abysium`      | 278  | Uncommon | – / 11 / 17 |
| `adamantine`   | 278  | Uncommon | – / 11 / 17 |
| `aucturnite`   | 278  | Rare     | – / 11 / 17 |
| `cold-iron`    | 278  | Common   | 2 / 10 / 16 |
| `djezet`       | 279  | Rare     | – / 12 / 18 |
| `noqual`       | 279  | Rare     | – / 12 / 18 |
| `orichalcum`   | 279  | Rare     | – / – / 18  |
| `shimmerstone` | 279  | Rare     | – / 12 / 18 |
| `siccatite`    | 279  | Rare     | – / 11 / 17 |
| `silver`       | 279  | Common   | 2 / 10 / 16 |

### Boxes and tables by page

"Rule" is the number of the [rule](#boxes-and-tables) that applies.

| Rule | PC page                                   | What                                                                                                                                                                               | Entry                                                         |
| ---- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 2    | 186–204                                   | "Sample … Tasks"; also "Recall Knowledge Tasks" (p. 191)                                                                                                                           | The action named                                              |
| 2    | 187, 189                                  | Income Earned; Extra Preparation; Ending or Interrupting Tasks                                                                                                                     | Earn Income                                                   |
| 2    | 189                                       | Learn a Spell table                                                                                                                                                                | Learn a Spell                                                 |
| 2    | 189                                       | Magical Traditions and Skills                                                                                                                                                      | Identify Magic, Learn a Spell                                 |
| 2    | 190                                       | Recall Knowledge Skills; Questions, without its first paragraph's sample dialogue                                                                                                  | Recall Knowledge                                              |
| 2    | 205                                       | Stunt table                                                                                                                                                                        | Stunt                                                         |
| 2    | 208                                       | Sense Direction Tasks                                                                                                                                                              | Sense Direction                                               |
| 2    | 237                                       | Skipping Grades in Crafting, without its example; the last paragraph's rule is paraphrased without the character                                                                   | Craft                                                         |
| 2    | 382                                       | Creature Creation Rituals, the cost table                                                                                                                                          | Animate Object, Awaken Animal, Awaken Computer, Create Undead |
| 2    | 409, 410                                  | Aid Details; Strike Statistics                                                                                                                                                     | Aid; Strike                                                   |
| 2    | 414                                       | Reactions to Movement                                                                                                                                                              | Reactive Strike, with decision 1 (a); else rule 3             |
| 2    | 425                                       | Using Stealth with Other Senses                                                                                                                                                    | Hide, Sneak, Avoid Notice                                     |
| 2    | 428                                       | Changing the Initiative Order: the sentence on Ready                                                                                                                               | Ready                                                         |
| 2    | 433                                       | Cost of Living: the sentences on avoiding it                                                                                                                                       | Subsist                                                       |
| 3    | 185, 186, 381, 431, 433                   | Lists of actions and rituals                                                                                                                                                       | –                                                             |
| 3    | 188, 197–198, 204, 209                    | Income and crafting examples; Online Presence; the Neon Jungle                                                                                                                     | –                                                             |
| 3    | 184, 278, 381–382, 407, 410, 413, 428–430 | General rules: skill increases, materials, rituals, simultaneous and subordinate actions, Speaking, size and reach, the rest of initiative, three-dimensional combat, Travel Speed | –                                                             |

### Entries with names

Besides all materials:

- `ritual.` `atone`, `binding-circle`, `commune`, `consecrate`, `create-undead`, `forge-drift-beacon`, `planar-displacement`, `resurrect`
- `action.` `command-an-animal`, `craft`, `earn-income`, `learn-a-spell`, `operate-device`, `plot-course`, `recall-knowledge`, `subsist`

### Files per stream

| Stream                             | Repo | Files and what changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema                             | S    | `proto/` (also the body lists and the comment on `oneof body`; for #303, in `effect.proto`, `GrantLanguage.allows_uncommon` and `choice_filter.item_fields_need_item_kind`, relaxed so that `min_rank` works for skills), `gen/`, `CHANGELOG.md`, `package.json`, `README.md` and `docs/versioning.md` (pin). `docs/model.md`: three sections, closure keys, required fields. `data-model.md`: new MODEL-078 (ritual), 079 (action), 080 (material); MODEL-001, 018, 031, 032, 050. `test/model.test.ts` (tables, `CLOSURE_KEYS`), `test/required.test.ts`, fixtures |
| Pin                                | T    | Three `package.json` and the lockfile; `schema-lines.ts` and its test, `refs.test.ts`, `catalog.test.ts`; `ruleset.md` (RULESET-001), `release.md` (RELEASE-018), `character.md` (CHAR-013)                                                                                                                                                                                                                                                                                                                                                                          |
| Picks, shared with the #303 design | T    | `slots.ts`, `slots-choice.ts`, `slots.test.ts`. In the same pull request as Pin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| H1, H2, H3                         | D    | `tools/draft/ritual.ts`, `action.ts`, `material.ts`, each with its test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| H, shared                          | D    | `package.json` and the lockfile, `README.md` (pin); `tools/draft/cli.ts`, `tools/corpus-text.ts`, `tools/entity-text.ts` (material grades), `tools/text-check/`, `refs.ts`, `reserved.ts`, `presence.ts`, `validate.ts`, their tests, `tools/test/schema.test.ts` (26 bodies); `data-pipeline.md`: DATA-045, 048, 049, 050, 051                                                                                                                                                                                                                                      |
| R                                  | D    | `entities/ritual/`; `overrides/ritual.forge-drift-beacon.yaml`; the errata's `release.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A1, A2                             | D    | Their own files in `entities/action/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| A3                                 | D    | Its own files in `entities/action/`; `overrides/action.recharge.yaml`; with decision 1 (a), `trait.invested.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| M                                  | D    | `entities/material/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Main session                       | D, T | `sources/README.md` (id rules, boxes, pin) and `reserved-terms.yaml`, both in H's pull request; `builder.md` (BUILD-016), in Pin's                                                                                                                                                                                                                                                                                                                                                                                                                                   |
