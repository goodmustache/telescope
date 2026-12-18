# S5: Level-1 builder engine — design

## Context

Card S5: "Builder engine for level 1: ancestry, heritage, background, class and subclass, boosts, skills, feats, 150 credits of gear. Modifier pipeline with stacking rules." S3 resolves a ruleset (`@telescope/ruleset`); S4 stores decisions (`@telescope/character`, format 1, never items or derived numbers). Nothing yet turns decisions plus a ruleset into a character. S6 (builder UI) needs an engine that says what to choose next, whether choices are legal, and every number with its breakdown. Real Player Core data arrives in S7c, so S5 must make every Player Core level-1 choice expressible in the schema and computable by the engine.

## Decisions (user)

1. **Gear** → sibling card "S5g: Level-1 gear and inventory" (format 2 `inventory`, buying within `ProgressionBody.startingWealth`, armor AC, Strikes, plus: feats/backgrounds granting items or augmentations (Augmented Body, PC p. 96), natural/unarmed attacks from heritages and feats (Pahtra p. 65, Shirren p. 68, Vesk), per-weapon proficiency (Unconventional Weaponry, p. 52), Bulk capacity (Walking Armory, p. 151); ABP potency stacks with item bonuses except armor's (GM Core p. 83)), against the equipment hook below.
2. **Spells** → sibling card "S5s: Level-1 spellcasting" (`GrantSpellcasting`, repertoire/spellbook, `{spell, rank}` options, spell attack/DC).
3. **Engine:** new pure-TS package `@telescope/builder`, whole-sheet compute, spec `docs/specs/builder.md` (BUILD-NNN).
4. **Schema first:** sf2e-schema v0.5.0 adds what Player Core level 1 needs; telescope pins it.
5. **Coverage:** every Player Core level-1 choice (except spells and gear) is expressible and computed; Galactic Ancestries / Tech Core creation rules that need more (heritages replacing ancestry boosts/HP, size-driven boosts, cyborg feat pools) go to the "Later: more books" card.
6. **Rulings:** redundant training is **mandatory** wherever data marks the grant `CHOOSE_SKILL`: PC p. 183 "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice—though if the skill is a Lore skill, the new skill must also be a Lore skill" governs over the softer "you can select another skill" (pp. 21, 100). Applying it only to `CHOOSE_SKILL` grants is a Modelling choice (the schema's published `onRedundant` meaning); S7c sets `CHOOSE_SKILL` on every skill-training grant and the builder warns where it is missing; check modifiers reach the DC derived from that check (PC p. 393); defaults accepted: untyped bonuses add; alternate boosts combine with voluntary flaws; additional skills ≥ 0 and may include Lore; level-1 prerequisites are checked on the final level-1 state; Ancestry Paragon's extra feat has normal level-1 limits. Each default is a `Modelling choice:` in code and spec.
7. **Open rulings (no official answer found):** Skill Paragon's "another skill" has no stated chooser (variant stays not automated); "1 + Int (if it's positive)" (Android, Human, PC pp. 42, 50) means 1 + max(0, Int), written in S7c data as an `Expr` (only the additional-skills count is engine-built; language counts are data, and spec and fixtures treat them so); Disciple and Raised by Belief require a deity with divine attributes (philosophies list none, PC p. 39); a character may worship several deities and philosophies, and "your deity" reads one named patron deity (RULING-024); a deity with two divine skills gives one, picked by the character (RULING-023); access to uncommon ancestries and languages is not modelled: such picks stand, flagged unverified.

## Goals

- From a valid character file at level 1, a resolved `Ruleset` and its variants: list open choices with legal options, report problems, compute the sheet with a breakdown for every value.
- One modifier pipeline with Player Core stacking; S5g, S5s, S8–S10 add sources, never fork it.
- Every implemented rule cites its source (`Rules:` line); rule-shaped code with no source says `Modelling choice:`.

## Non-goals

Items, armor AC, Strikes (S5g); spells (S5s); levels 0 and 2–20 (S8; GM Core pp. 84–85); conditions, toggles, play state (S9, S10); UI (S6); real data (S7c); non-Player-Core creation rules (Later card).

## Anti-goals

- No adjudication.
- The engine never writes derived values into the file and never silently repairs or drops picks; problems are reported.
- No per-ancestry/class/feat code. Engine-built-in rules are only general rules (listed below); everything entity-specific is data.

## Approaches (considered)

| Approach | Trade-off | Chosen |
|---|---|---|
| New `@telescope/builder`, whole-sheet compute | own spec and growth path; one more workspace in the release checks | ✔ |
| Inside `@telescope/character` | fewer packages; file format and rules share a spec | |
| Lazy per-stat queries | cheaper per call; S6 needs the whole sheet and open choices need the whole graph | |

## Design

### Package and wiring

- `packages/builder` (`@telescope/builder`): runtime deps `@bufbuild/protobuf` and `@goodmustache/sf2e-schema` at the shared pin; `@telescope/character` and `@telescope/ruleset` dev deps only (types structural, as CHAR-002 does). No I/O. ARCH-001 already covers `packages/*`.
- Release checks that name workspaces change: RELEASE-014 checks 2–3 (`docs/specs/release.md`) and `LOCK_WORKSPACES` in `scripts/upstream.mjs` / `upstream.d.mts` / `tests/upstream.test.ts` gain `packages/builder`; RELEASE-007's workspace list in `tests/toolchain.test.ts`; the release.md sentence naming character's pin; CLAUDE.md layout table.
- RULESET-001 / `SUPPORTED_SCHEMA` (`packages/ruleset/src/catalog.ts:19`, today `0.2.x` only) accept `schemaVersion` from `0.2.0` up to the minor of the installed `@goodmustache/sf2e-schema` (read from its version, not a constant, so a fork at an older `SF2E_SCHEMA_VERSION` rejects newer bundles with the `schemaVersion` problem; RELEASE-011/012). 0.3.0 and 0.4.0 changed no wire or JSON format. Bundles that use v0.5 fields declare `0.5.x`.
- RULESET-009 (`packages/ruleset/src/refs.ts`, `refs.test.ts`): new entity-id fields (`divineSkillIds`, typed preset entity picks, `GrantFeatPool` ids) join `FIELDS` (`redundantGrant` is a nested `GrantEntity`, whose `entityId` is already listed); `trait.holy`/`trait.unholy` join `conventionRefs` when a `GrantSanctification` is present; trait-name fields (`featTraits`, `GrantFeatPool.traits`, `ProgressionBody.lineageTrait`) join `conventionRefs` as `trait.<name>`; the philosophy kind adds no entity-id field; new local-slug fields (`GrantProficiency.choiceId`, `ChoicePreset.choiceId`, `fromChoice`) join the non-reference list; `TERM_KIND_CHOICE_OPTION` and `TERM_KIND_HAS_KIND` stay out of `ENTITY_VALUE_TERMS`.

### API

```ts
build(file: CharacterFile, ruleset: Ruleset, options?: BuildOptions): Build
interface Build {
  readonly choices: readonly OpenChoice[];    // every slot the graph opens: key, grantor, kind, count/budget, legal options, picks, complete?
  readonly problems: readonly BuildProblem[];
  readonly sheet: Sheet;                       // computed from legal picks only
}
```

### Grant graph and application order

1. Roots: the `character/*` slots, active variants (`file.ruleset.variants`), and the single `progression.*` entity (none or several → data problem).
2. A pick naming an entity grants it; `ACTIVATION_PASSIVE` effects apply; `GrantEntity` grants fixed ids, a local choice's picks, with `presets` (below) and optional `ignorePrerequisites`; class `advancement` at level ≤ 1 grants `featureIds`; `subclassSlots` at level ≤ 1 open slots.
3. **Application order** (fixed, so slot identity and "already trained" never depend on file order; Modelling choice following PC p. 23's step order), in two phases:
   - **Phase A, attributes:** ancestry (or alternate) boosts and flaws, voluntary flaws, `attributeBoosts` of the heritage, background, class and patron deity (the worshipped deity, or the one chosen in `character/patron-deity`), class key boost, free boosts. Their slot pools depend only on those entity picks, never on attribute values. An `attributeBoosts` effect on any other entity (feat, class feature, subclass) at level 1 → `data` problem, not applied (Player Core has none; S8 revisits).
   - **Phase B, everything else**, reading final attributes: progression and variant slots → ancestry → heritage → background → patron deity (as in phase A; other worshipped deities and philosophies apply no effects and contribute only their edicts and anathema to the sheet, RULING-024) → class (its effects, then subclass, then class features in advancement order) → feats in slot order (ancestry, background-granted, class, skill, general, variant), each feat's own slots and grants right after it → `character/additional-skills`.
   Within an entity, effects in list order; granted entities right after their grantor. Whether a feat stays is decided by step 8's drop-out, not by its position in the order; a dropped feat opens and grants nothing (still listed, with the problem).
4. Slot key: `<grantor id>/<id>`, id = `ChoiceSet.id`, `SubclassSlot.id`, or `Effect.id` for the other choice-making effects. Missing id, or two slots of one entity with the same id (the three id spaces are unique only separately, model.md) → data problem; neither slot opens.
5. **`via`**: the key of the choice whose pick granted the slot's grantor; omitted when that pick is in a root slot (`character/ancestry|heritage|background|class|deity`) or a subclass slot (S4 example: `class.mystic/repertoire` has none; `feat.terrain-expertise/terrain` has `via: character/skill-feat@1`-style).
6. Every level-1 slot records `level: 1`.
7. A stored choice the graph doesn't open → `orphaned-pick` problem, never applied. A grant cycle → data problem.
8. Prerequisites are evaluated against the final level-1 state without the feat itself (default 4; PC p. 52 Natural Ambition, General Training); each pass evaluates every feat's **monotone** prerequisites (built only from positive terms `HAS_ENTITY`, `HAS_KIND`, `SELF_TRAIT`, `PROFICIENCY_AT_LEAST`, `CHOICE_EQUALS`, `CHOICE_OPTION` and from `Compare`s whose refs are only level and attributes, which phase A fixes, under `all`/`any`; any `not`, or a `Compare` reading a choice ref, makes it non-monotone) against the current state, starting with every picked feat included (so a mutually dependent pair survives), drops all that are false at once (with the option picks whose monotone `when` is false, below), and re-runs phase B over the whole graph (a dropped feat's training changes redundancy outcomes and the `character/additional-skills` pool), until a pass drops nothing; a dropped feat is never re-admitted. Monotone predicates only lose truth as feats drop, so this reaches the unique greatest fixed point, independent of feat order. A non-monotone prerequisite is evaluated once on that final state: if false → `prerequisite-not-met`, but the feat is not dropped (no oscillation). (Modelling choice: the books give no evaluation order.) `ignorePrerequisites` grants skip the check (Disciple, PC p. 94). An option's `when` is evaluated on the final level-1 state without that choice's own picks and what they grant (as prerequisites exclude the feat itself), not on the grantor's state, so a feat later in the order can make options of an earlier choice legal (Twin Weapons adds agile and twin to the solar weapon's traits, PC p. 143; RULING-007). A monotone `when` (the same definition as for prerequisites) is checked in the same pass loop as feats: picks whose `when` is false are dropped at once with the failing feats, never re-admitted, apply nothing and report `illegal-pick`. A non-monotone `when` is evaluated once on the final state: if false → `illegal-pick`, but the pick is not dropped (no oscillation). Feat level ≤ 1 applies to picks only; granted feats are exempt (Disciple grants the level 7 Religious Talisman, p. 227).

### Slots at level 1

| Slot | Opened by | Picks |
|---|---|---|
| `character/ancestry`, `character/heritage`, `character/background`, `character/class` | engine (PC pp. 19–22) | one entity of the kind; heritage `ancestryId` must match or be unset (versatile, PC pp. 41, 82) |
| `character/deity` (worship) | engine (PC p. 25 Step 10: "the deity your character worships, if any"; "several deities as part of a personal pantheon" or "a philosophy"); optional; required (incomplete without a deity) when a granted effect reads the deity (RULING-011, RULING-024) | any number of distinct deities and philosophies; a philosophy never satisfies a deity read (PC p. 39) |
| `character/patron-deity` | engine, when two or more deities are worshipped (RULING-024); with one deity, that deity is the patron | one of the worshipped deities; every "your deity" read (divine attributes, divine skill, sanctification) uses it; required when a granted effect reads the deity |
| `character/divine-skill` | engine, when a read of the patron deity's divine skill meets a deity with several (Zon-Shelyn, PC p. 39; RULING-023) | one of the deity's `divineSkillIds` |
| `<grantor>/<effect id>` (sanctification) | a `GrantSanctification` effect (PC p. 39; Divine Bond p. 121 is S5s data) | `{option: holy\|unholy\|none}` bounded by the patron deity's `sanctification`; grants the trait; never both |
| `<ancestry>/<effect id>` | ancestry `attributeBoosts` | `chooseOneOf` picks (positional), then `freeCount` free picks |
| `character/alternate-ancestry-boosts` | engine (PC p. 24) | `progression.alternateAncestryFreeBoosts` distinct attributes; when it has picks, the ancestry's whole `attributeBoosts` effect (fixed, choose, free, flaws) is dropped and its slot's picks are orphaned |
| `character/voluntary-flaws` | engine (PC p. 25) | optional attributes; ≤ 1 flaw per attribute counting the ancestry's; combines with alternate boosts (default 2) |
| `<background>/<effect id>`, `<class>/<effect id>` | their `attributeBoosts` (a key-attribute choice is the class's boost effect, PC p. 99) | as above; `chooseOneOf` may read the deity's divine attributes (schema) |
| `character/free-boosts` | engine, `progression.level1FreeBoosts` (PC p. 21) | distinct attributes |
| `<class>/<subclassSlot.id>` | `ClassBody.subclassSlots` level ≤ 1 | one subclass with that `classId` and `subclassKind` |
| `character/additional-skills` | engine; count max(0, `ClassBody.additionalSkills` + Int) (PC class entries; default 3) | skills or `{lore}` not already trained |
| `<grantor>/<effect id>` (redundant) | a skill-training grant with `ON_REDUNDANT_CHOOSE_SKILL` whose skill is already trained earlier in the order (PC pp. 21, 100, 183; mandatory: incomplete until filled). `NONE` or unset: no substitute, as the schema defines (MODEL-031); the builder reports a `data` warning for a level-1 skill grant without `onRedundant`. `ON_REDUNDANT_GRANT_ENTITY` (new) grants its entity instead (Harmonic Sensitivity, PC p. 64) | one skill not already trained; a Lore must be replaced by `{lore}`; the pool excludes trained skills, so a replacement is never itself redundant |
| `character/<category>-feat-<n>` | progression `featSlots` at level 1 (n = index among same-category slots) | a feat fitting the category (model.md "Feat slots") |
| `<grantor>/<effect id>` | `grantFeatSlot` at level ≤ 1 (classes with 1st-level class feats, PC p. 100; Ancestry Paragon, GM Core p. 86) | as above |
| `<grantor>/<choiceSet.id>` | any `ChoiceSet` | per `count` or `budget`, `explicit`, `filter`, `optionList`, `loreTopics` |

Pick legality: kind, filter (traits, rarity, `maxLevel`, `matchesChoice`, kind), option `when` (on the final level-1 state without the choice's own picks and what they grant, inside the step-8 fixed point: a false monotone `when` drops the pick, a false non-monotone one leaves it applied; both report `illegal-pick`, RULING-007), feat level ≤ 1 (picks only), ancestry feats from the character's **feat-pool traits** (ancestry's plus a versatile heritage's, PC p. 82, plus `GrantFeatPool` effects such as Adopted Ancestry, p. 215; evaluated on the final level-1 state inside the step-8 fixed point, like prerequisites, so a general feat's pool also covers an earlier ancestry slot), at most one feat with `progression.lineageTrait` and only at level 1 (PC p. 83), a feat without `repeatable` at most once per character (Modelling choice inferred from PC p. 16 "Special": that section "appears in feats you can select more than once"; no explicit rule), `distinctAcrossInstances` choices differ across instances of one feat ("select the other attack", PC p. 65), count or budget met, prerequisites. Fewer picks than required → choice incomplete (not a problem). Excess or illegal picks → problem; legal picks apply in pick order up to the count (Modelling choice; PC p. 97 only says language counts follow Intelligence).

### Engine-built-in rules (general only)

Attribute boosts (+1, flaw −1, start +0; distinct within one source; flaws aren't boosts for distinctness; a boost at +4 or higher sets a partial-boost bit instead, and a boost on a partial raises by 1 and clears it; level-1 range −1…+4, so the second case at level 1 is `attribute-over-cap` while the first is legal and keeps +4: PC pp. 21, 23), alternate boosts (p. 24), voluntary flaws (p. 25), additional skills, redundant training (p. 183), lineage feats (p. 83), non-repeatable feats, feat-pool traits for ancestry slots (p. 82; model.md "Feat slots"), and the formulas below.

### Predicates and activation

Three-valued (true / false / situational):

- Known at build (the before-state reads below apply to effect activation predicates; option `when` and prerequisites read the final state, step 8): `HAS_ENTITY` (any granted entity, or granted sense, language or movement id, as of the state before the effect's own grantor in application order, so a heritage's "darkvision if your ancestry already has low-light vision" reads the ancestry's senses: PC pp. 85, 89, Borai/Prismeni), `HAS_KIND` (new; any granted entity of an `EntityKind`, e.g. "you worship a deity", PC p. 121), `SELF_TRAIT` (traits of granted ancestry, heritage, class entities and sanctification), `PROFICIENCY_AT_LEAST` (same before-state rule, so Armor/Weapon Proficiency's "if already trained" works, PC pp. 216, 231), `CHOICE_EQUALS`, `CHOICE_OPTION` (new), `Compare` over level, attribute and choice refs.
- Situational: `SELF_CONDITION`, `TOGGLE_ACTIVE`, `EFFECT/ACTION/ITEM/TARGET_TRAIT`, `WEAPON_GROUP/CATEGORY`, `ARMOR_CATEGORY`; refs `CONDITION_VALUE`, `ITEM_GRADE`, `ITEM_LEVEL`. Kleene logic for `all`/`any`/`not`.
- Situational or `ACTIVATION_TOGGLED` effects are listed as **situational** on their stat and never summed (PC pp. 24–25: only modifiers "that always apply"; situational ones noted next to the total). `WHILE_*` effects only through the equipment hook.
- A prerequisite that is situational, or only `prerequisitesText`, → pick stands, flagged **unverified**.

### Modifier pipeline

- **Stats:** attribute modifiers, max HP, Perception, Fortitude/Reflex/Will, each skill (Lore per topic), class DC, AC, each speed; derived DCs (Perception DC, save DCs, skill DCs). Initiative is not a stat: it is a Perception or chosen skill check (PC p. 397); `INITIATIVE` modifiers are listed as notes on Perception and skills (Modelling choice).
- **Breakdown:** base parts (attribute with each boost/flaw source; proficiency rank with granting source and bonus; fixed 10), then modifiers (value, bonus type, source entity, effect id, status **applied** / **suppressed** / **situational**).
- **Fan-out:** `ALL_SAVES` → each save; `ALL_SKILLS` → each skill; `ALL_CHECKS` → Perception, saves, skills, attribute checks (and Strike/spell attacks for S5g/S5s), never class DC or AC (own formulas, PC pp. 25, 395) and never flat checks (PC p. 397); `ALL_CHECKS_AND_DCS` (new) → everything `ALL_CHECKS` reaches plus class DC, AC and spell DC ("all your checks and DCs", Frightened/Sickened, PC Conditions Appendix; AC is "a special DC", p. 395). A DC derived from a check is 10 + that check's applied total (PC p. 393; ruling 6; carrying an always-on bonus worded only for "checks" to its DC is a Modelling choice). `ATTRIBUTE_CHECK` → attribute modifier + modifiers, no proficiency (Modelling choice: no printed attribute-check statistic).
- **Stacking** (PC pp. 10, 392–393): proficiency is a base part, never stacked; situational modifiers are filtered out first; per typed bonus type the highest bonus and worst penalty apply, both of one type apply together; untyped penalties add; untyped bonuses add (Modelling choice, default 1); ties → first by (source entity id, effect id) applies, the rest suppressed (display only).
- **Proficiency:** highest granted rank per selector; 0 untrained, else level + 2/4/6/8 (PC p. 392). The untrained bonus is one pipeline function, so S8 can add Untrained Improvisation (a level 3 feat, PC p. 230) for skill checks without changing callers.
- **Formulas** (PC pp. 21, 24–25, 99, 392–395): max HP = ancestry `hp` + class `hpPerLevel` + final Con + `HP_MAX` modifiers; check = attribute + proficiency + modifiers; class DC = 10 + key attribute + `CLASS_DC` proficiency + modifiers; AC without equipment = 10 + Dex + `UNARMORED` proficiency + modifiers.
- **Other effects** (collected with sources): `setSpeed` (highest per movement), `grantSense`, `grantLanguage` (count from data; pool common languages plus uncommon flagged unverified, PC pp. 42, 97), `resistance`/`weakness` (highest per type), `immunity`, `resource`, `note`; size, traits; the edicts and anathema of every worshipped deity and philosophy (RULING-024); `grantSpellcasting` collected for S5s.
- **Expr:** constants, refs (level, attribute, key attribute, choice count), integer ops, level tables. A situational ref makes the effect situational. Division by zero or a cycle → data problem.

### Variants

Active variants apply generically (passive effects, `grantFeatSlot`). A variant entity whose `automation` is not `AUTOMATION_FULL` (unset counts as not FULL) → `variant-not-automated` problem and `sheet.reliable = false`, so S6 shows the numbers as unreliable, never as right (GM Core p. 85 Proficiency without Level, p. 87 Skill Paragon). Free Archetype and ABP have no level-1 effect (GM Core pp. 83–84).

### Equipment hook (contract with S5g)

`BuildOptions.equipment?: readonly { entityId: string; state: "worn" | "held" | "carried" | "invested" | "wielded" }[]`. Activation mapping: `WHILE_EQUIPPED` ← worn, held, carried, invested, wielded (it merges worn/held/carried, effect.proto annotation); `WHILE_INVESTED` ← invested; `WHILE_WIELDED` ← wielded. S5 applies matching effects as modifier sources; S5g adds armor AC, Strikes, format 2. Tested with a fixture item.

### Problems

`BuildProblem { kind, severity: "error" | "warning", slot?, pick?, entityId?, message }`; kinds `illegal-pick`, `too-many-picks`, `orphaned-pick`, `bad-via`, `prerequisite-not-met`, `attribute-over-cap`, `lineage-limit`, `duplicate-feat`, `unsupported-level` (level ≠ 1), `variant-not-automated`, `data`. Sorted by choice key (which tells instances of one slot apart), then pick index.

### Schema change (sf2e-schema v0.5.0, additive)

| Addition | For (PC level 1) |
|---|---|
| `ChoiceSet.option_list` (`OptionList { repeated ChoiceOption options }`, option `{ id: slug, label, cost?, when?: Predicate }`; `when` is read on the character's final level-1 state without the choice's own picks and what they grant, RULING-007) + `TERM_KIND_CHOICE_OPTION` (`choiceId`, `value` = option slug) | non-entity options: solar weapon traits/damage type, terrain; Twin Weapons adds agile and twin (PC p. 143) |
| `ChoiceSet.budget: Expr` (picks' `cost` sum ≤ budget; with `count` unset), `ChoiceSet.optional` (legal only with `budget`), `ChoiceSet.distinct_across_instances` | Solarian "up to two traits, Reach counts as two"; "select the other attack" (PC p. 65) |
| `ChoiceSet.lore_topics: repeated string` (restricts `{lore}` picks; empty = free text) | backgrounds offering one of two named Lores |
| `GrantProficiency` `oneof skill_source { string choice_id (the skill(s) picked in a local choice); bool deity_divine_skill }`; when set, the required `selector` is `SKILL_*` target with no key (MODEL-031 unchanged) | Envoy "one of Deception, Diplomacy, Intimidation"; Erudite Warrior; Disciple, Raised by Belief "deity's listed divine skill" |
| `ON_REDUNDANT_GRANT_ENTITY` + `GrantProficiency.redundant_grant: GrantEntity` (reuses `GrantEntity`, so its `presets` name the skill, e.g. Assurance with Performance) | Harmonic Sensitivity (PC p. 64) |
| `GrantEntity.presets: repeated ChoicePreset { choice_id; oneof value { PresetPicks picks (CHAR-004-shaped typed picks: entity id, lore, option) ; string from_choice ; bool deity_divine_skill } }` and `GrantEntity.ignore_prerequisites` | Assurance "with that Lore" / "with that skill" (PC pp. 72, 95), Terrain Expertise "underground"; Disciple's Religious Talisman (p. 94) |
| `DeityBody` (`ENTITY_KIND_DEITY`, body member `deity`): `divine_attributes` (two), `divine_skill_ids` (one or two; the character picks one, RULING-023), `sanctification` enum (none, can holy, can unholy, can either, must holy, must unholy), `anathema` and `edicts` as `repeated TextBlock` (each declares its `TextOrigin`; mechanics per PC p. 24 "violating the anathema can cause you to lose related abilities"). Not modelled: the deity's title, description and Areas of Concern (lore). MODEL-NNN: proper nouns inside edict/anathema text are flagged for human review (legal-check rule 3) | deity choice (PC pp. 35–39) |
| `PhilosophyBody` (`ENTITY_KIND_PHILOSOPHY`, body member `philosophy`): `edicts` and `anathema` as `repeated TextBlock`, nothing else; not a deity (`TERM_KIND_HAS_KIND` deity is false for it). MODEL-048 | worshipping a philosophy instead of or beside deities (PC pp. 25, 39; RULING-024) |
| `AttributeChoice.from_deity` (the deity's divine attributes) | Disciple "an attribute specified in your deity's Divine Attribute entry" (p. 94) |
| `GrantSanctification` effect kind; its traits are the convention ids `trait.holy` / `trait.unholy`, added to `conventionRefs` (RULESET-009) so stage 3 pulls in their release | sanctification choice (p. 39) |
| `TERM_KIND_HAS_KIND` + `Term.entity_kind: EntityKind` (typed, so a misspelling fails validation) | "you worship a deity" (p. 121) |
| `AncestryBody.feat_traits`, `HeritageBody.feat_traits`, `GrantFeatPool` effect kind (`traits`, or `from_choice` = a picked ancestry's feat traits) | ancestry-feat pools: versatile heritages (p. 82), Adopted Ancestry (p. 215) |
| `ProgressionBody.lineage_trait` | lineage limit (p. 83) |
| `SELECTOR_TARGET_ALL_CHECKS_AND_DCS` | "all your checks and DCs" |

Each with `sf2e.v1.Annotation` citations (MODEL-033), MODEL-NNN spec text, model.md sections ("Reference conventions", "Reference closure", `Term.value` table), MODEL-001's entity-id field list, the MODEL-018 closure test, fixture and tests. Wire- and JSON-additive (`buf breaking` passes); no existing field's meaning changes. Release v0.5.0; telescope pins it in all three workspaces. `{spell, rank}` options are S5s's.

### Tests and data

Hand-authored fixture bundles in `packages/builder/test/fixtures/` (made-up names and text, deities included, never copied book entries; `TEXT_ORIGIN_ORIGINAL`, `schemaVersion` 0.5.x), modelled on sf2e-schema `l1-caster`, one per mechanic: each slot kind, effect kind, stacking case, situational predicate, partial boost at +4 and over-cap, alternate boosts + voluntary flaws, redundant training incl. Lore, `NONE`, and grant-entity outcome, deity-bound boosts/skill incl. two divine skills, worship of several deities and philosophies with the patron-deity slot, a philosophy never satisfying a deity read, the sheet's edicts and anathema from every worshipped entry, sanctification, budget choice with conditional options (an option `when` met only by a later feat on the final state), repeat-instance distinctness, presets (fixed, from choice, from deity), prerequisite bypass and prerequisite drop-out, lineage limit, duplicate feat, versatile-heritage and Adopted-Ancestry feat pools, before-state predicates (sense, proficiency), variant feat slot, not-automated and unset-automation variant, equipment hook, and counts reading final Intelligence. Tests cite BUILD-NNN.

### Requirement IDs

New `docs/specs/builder.md` BUILD-001…; new `docs/rulings.md` RULING-001… (not a spec; checked by `tests/rulings.test.ts` under a new REPO-NNN in telescope's repo spec); changed RELEASE-007, RELEASE-014, RULESET-001, RULESET-009; sf2e-schema new MODEL-NNN per addition, changed MODEL-001 (entity-id fields) and the closure in model.md.

## Rules claims

| # | Claim | Source |
|---|---|---|
| R1 | Boost order: ancestry, background, class key, four free | PC pp. 21, 23 |
| R2 | +1/−1 from +0; −1…+4 at level 1; partial boosts at +4 | PC pp. 21, 23 |
| R3 | Boosts at the same time go to different attributes | PC pp. 21, 23 |
| R4 | Alternate boosts replace all listed boosts and flaws with two free | PC p. 24 |
| R5 | Voluntary flaws: optional, ≤ 1 per attribute | PC p. 25 |
| R6 | Max HP = ancestry HP + class HP + Con | PC pp. 41, 99 |
| R7 | Proficiency 0 untrained, else level + 2/4/6/8 | PC p. 392 |
| R8 | Totals include only always-on modifiers | PC pp. 24–25 |
| R9 | Class DC = 10 + prof + key | PC p. 25 |
| R10 | AC formula; unarmored defense when no armor | PC p. 395 |
| R11 | Additional skills = class N + Int | PC pp. 103, 115, 127, 139, 151, 163 |
| R12 | Redundant training → another skill, mandatory; Lore → Lore | PC p. 183 (general rule); pp. 21, 100 ("can select") |
| R13 | Stacking | PC pp. 10, 392–393 |
| R14 | DC = 10 + total modifier | PC p. 393 |
| R15 | Language count per ancestry entry; Int rule; pool | PC pp. 42–78, 97 |
| R16 | Background: two boosts, two trainings (one Lore), usually a skill feat | PC pp. 20–21, 92–96 |
| R17 | Ancestry feat at 1; class feat at 1 (envoy, operative, solarian, soldier) or 2 | PC pp. 41, 100 |
| R18 | Key attribute; witchwarper chooses | PC p. 99 |
| R19 | One heritage; versatile instead of standard; feat pool | PC pp. 41, 82 |
| R21 | Size, Speed from ancestry | PC p. 41 |
| R22 | Initiative is a Perception or skill check | PC p. 397 |
| R23 | Ancestry Paragon: two ancestry feats at 1 | GM Core p. 86 |
| R24 | Lineage feats: one, only at 1st | PC p. 83 |
| R25 | Untrained Improvisation is level 3 (out of S5) | PC p. 230 |
| R26 | Flat checks take no modifiers | PC p. 397 |
| R27 | Disciple: deity's divine attribute and skill, Religious Talisman regardless of prerequisites; Raised by Belief: divine skill + Assurance with it | PC pp. 94, 95 |
| R28 | Deity: optional; several deities or a philosophy allowed; divine attributes, divine skill(s), sanctification, anathema; devotee benefits only when a rule grants them; philosophies have edicts and anathema only | PC pp. 25, 35–39 |
| R29 | "Checks and DCs" penalties reach AC and class DC; AC is a special DC | PC Conditions Appendix; p. 395 |
| R30 | Feats can't be taken twice unless they say so (inference; Modelling choice) | PC p. 16 |
| R31 | Redundancy that grants a feat instead (Harmonic Sensitivity) | PC p. 64 |
| R32 | Adopted Ancestry pool | PC p. 215 |

Errata in the PDF folder (Player Core Errata and FAQ 2026-01-14, Galaxy Guide Errata 2025-12-29, Winter 2025 Errata blog 2026-01-05) change entity data only, none of these engine rules.

Open rulings, checked against those errata, Paizo errata/FAQ pages, Archives of Nethys, Paizo forums and PF2e Remaster equivalents (same text): none has an official ruling.

| Ruling | Evidence found | Design |
|---|---|---|
| Alternate boosts + voluntary flaws | identical PF2e text; no conflict stated (PC pp. 24–25) | combine |
| Additional skills with negative Int | no minimum stated; level-1 Int ≥ −1 and class N ≥ 2, so never below 1 | max(0, …) kept as a guard |
| "1 + Int (if positive)" | ambiguous; no ruling | 1 + max(0, Int) (data) |
| Feat taken twice | inferred from PC p. 16 "Special"; forum consensus | once unless `repeatable` |
| Level-1 prerequisites met by other level-1 choices | only feat text ("later in the process", PC p. 52) | final level-1 state |
| Ancestry Paragon extra feat | no exception in GM Core p. 86 | normal limits |
| Skill Paragon chooser | none (GM Core p. 87) | not automated |
| Deity backgrounds without a deity | GM adjudication | deity required |
| Several deities, philosophies | PC p. 25 allows a personal pantheon or a philosophy; no pantheon stat blocks (GM Core p. 144 defines pantheons) | worship slot takes any number; patron deity for deity reads |
| Deity with two divine skills | PC p. 39 prints "Crafting or Intimidation"; no ruling | character picks one |
| Uncommon access | criteria-based (Access entries, home world) or GM | flagged unverified |
| Untyped bonuses | rules cover penalties only; forum consensus they stack | add (Modelling choice) |
| "Checks" bonus on the matching DC | "DC = 10 + total modifier" (PC p. 393) only | carried (Modelling choice) |
| Mystic sanctification without Divine Bond | no: Divine Bond grants it (PC p. 121) | S5s data |

## Decision log

The project records every ruling it makes against the official rules in one living log, so a reader can tell what the books say from what we chose.

- **File:** `telescope/docs/rulings.md` (the hub repo, beside the roadmap). Its entries cover all three repos. Telescope's CLAUDE.md "How work is done" section says to add the entry with the spec change, before code, and its README and `docs/specs/README.md` link it.
- **Pointers in the other repos** (each states that the log is the project's single record of rulings against the official rules, links `https://github.com/goodmustache/telescope/blob/main/docs/rulings.md`, and says to add or update an entry there, in a telescope PR, when the repo's work makes or depends on a ruling):
  - sf2e-schema: `CLAUDE.md` (beside "Cite rules": a `modelling_choice` with a rules effect ends with `(RULING-NNN)`), `README.md`, `docs/model.md` (intro), `docs/specs/README.md` (SDD loop), `docs/specs/data-model.md` MODEL-033 text (the suffix).
  - sf2e-data: `CLAUDE.md` (beside the `Rules:` citation rule: data authored under a ruling, e.g. "1 + Int (if positive)", links its heading), `README.md`, `docs/specs/README.md`, `docs/specs/data-pipeline.md` (authoring rules).
  - These land in the same S5 work as the log (sf2e-schema in its v0.5.0 PR; sf2e-data in a small docs PR), so no repo points at a missing file: the telescope PR creating the log merges first.
- **What gets an entry:** a question where the books are silent, ambiguous or conflicting, or where we deviate from them on purpose. Pure representation choices with no rules effect (field shapes, enum groupings) stay as `modelling_choice` annotations only.
- **Entry fields** (one `### RULING-NNN` heading each, ID only, so its anchor `#ruling-nnn` never changes; the title is the first line below it): Question; Official text (quoted mechanics, book and page; errata/FAQ checked, with dates); Status: `rules-silent` | `ambiguous` | `sources-conflict` | `deviation`; Ruling; Decided by (user or a recorded default) and date; Evidence searched (errata, FAQ, Paizo, AoN, forums, PF2e equivalents); Implemented in (requirement IDs, e.g. BUILD-NNN, MODEL-NNN); Revisit when (e.g. new errata).
- **Links:** a `Modelling choice:` line or `modelling_choice` annotation that implements a ruling ends with `(RULING-NNN)`; specs cite the ID next to the requirement. Superseded entries stay, marked superseded by the new ID.
- **Check (REPO-012, `docs/specs/repo-hygiene.md`):** `tests/rulings.test.ts` (telescope) fails when an entry lacks a field, an ID repeats, or a `RULING-NNN` cited in telescope code or specs has no entry. It also checks the pinned schema's `modelling_choice` annotations, loading `@goodmustache/sf2e-schema` relative to `packages/ruleset/package.json` with `createRequire` (Bun's isolated linker installs it only per workspace; adding a root dependency would break RELEASE-014 check 2). sf2e-schema's MODEL-033 test accepts the suffix unchanged (`test/model.test.ts:1120` checks only non-empty text).
- **Where IDs may be cited:** telescope code and specs, and sf2e-schema `modelling_choice` annotations; all checked. sf2e-schema docs/specs and sf2e-data cite a ruling by link to its heading in `rulings.md`, not by bare ID, so nothing unchecked carries an ID.
- **Order:** the log entries a schema release cites merge in telescope before (or with) the pin bump to that release.
- **Seed entries (S5):** redundant training mandatory and Lore→Lore (p. 183 over pp. 21, 100; sources-conflict, user); redundancy only on `CHOOSE_SKILL` grants; check bonuses carried to derived DCs (p. 393); untyped bonuses add (with the existing `BONUS_TYPE_UNTYPED` annotation); alternate boosts with voluntary flaws; additional skills ≥ 0 and Lore allowed; level-1 prerequisites on the final state and the drop-out fixed point; Ancestry Paragon's normal limits; Skill Paragon not automated; "1 + Int (if positive)"; deity backgrounds need a deity; uncommon access flagged unverified; feat once unless repeatable (p. 16); application order from p. 23's steps; feat-granted level-1 boosts rejected; excess picks applied in pick order; `INITIATIVE` modifiers as notes; attribute-check statistic. Plus an audit of the existing `modelling_choice` annotations: those with a rules effect (`ON_REDUNDANT_NONE`, versatile heritage's empty `ancestry_id`, `WHILE_EQUIPPED` merging worn/held/carried, Dying's maximum generalised) get entries and the suffix.
- **Rules review** step 4 conflicts and open rulings land in the log, not only in a design doc.

## Left to the builder

File layout in `packages/builder/src`; type names beyond the API; message text; fixture contents; BUILD-NNN numbering; exact proto field numbers and message names.

## Board

Convert S5 to an issue, In progress, Repos `sf2e-schema + telescope + sf2e-data` (sf2e-data: pointer docs only); create draft cards S5g (telescope; body lists the items in Decision 1) and S5s (sf2e-schema + telescope; includes Divine Bond and connections' spell parts), Status Ready; split S5 into sub-issues with the plan. Notes for S7c's card: Golarion Survivor's bonus language list is in another book (PC p. 51); the errata PDFs are not in LEGAL.md's attribution list, so errata text reproduced in data needs a legal check then.
