# S5s: Level-1 spellcasting — design

Pages are printed pages, read from the sf2e-data corpus. PC = Player Core, GA = Galactic Ancestries, GG = Galaxy Guide, TC = Tech Core, AS = Absalom Station, GMC = GM Core.

## Context

Card: telescope#376. The builder collects `GrantSpellcasting` but computes nothing from it: a caster has no known spells, spell attack or spell DC. The schema can't say that a subclass, feat or deity adds spells to an entry another entity grants, and no choice offers a spell at a rank. S6 (builder UI) and S7c (Player Core data) need both.

User decisions:

- sf2e-data is in scope: its schema pin and the checks for the new references.
- Coverage is every level-1 spell option in all the books, not only Player Core.

## Goals, non-goals, anti-goals

- **Goal:** every level-1 option that grants, changes or lets the player choose a spell can be authored and is computed, with sources.
- **Goal:** additive schema; no new character file format.
- **Non-goals:** daily preparation, spell swaps and spent slots (S9); levels 2–20 (S8); authoring real spells (S7c); spell effects in combat (S10).
- **Anti-goals:** a schema field for one printed option that existing constructs can express; checking fixed grants against tradition lists.

## Approaches

| Approach                                                                 | Trade-off                                                                                                                                                       |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Entries plus effects that add to them** (chosen)                    | One place holds each entry. Subclasses, feats and deities add to it by reference. Needs a second pass, because additions arrive after picks are judged          |
| B. Each subclass grants the whole entry                                  | No references. Repeats slots and choices in every connection, breaks the bundle-wide unique entry id (MODEL-028), and leaves Divine Bond with nothing to add to |
| C. Spell lists on bodies (`SubclassBody.spells`, ancestry cantrip pools) | Easy to read. A new field for every kind of grantor, and none for feats                                                                                         |

## 1. Model

A **spellcasting entry** is one `GrantSpellcasting`: an id, a kind, a tradition, an attribute, slots and known spells. A class feature grants the class's entry and its focus entry. Subclasses, feats and the deity add spells to them. Each innate grant is its own entry.

- **Class entry:** the prepared or spontaneous entry granted by the character's class or one of its class features. A character has at most one at level 1.
- **Tradition belongs to the entry, never to the spell.** Fixed grants are not checked against tradition lists: eight of Player Core's cantrip and 1st-rank subclass spells and nearly every deity spell are off-list (PC p. 297, "the spell uses your magic tradition, not the list the spell normally comes from").
- **Known spells and slots are separate** (PC pp. 117, 165). For a prepared caster, known spells are the spell database and slots are what is prepared daily, cantrips included (TC pp. 50–51).
- **Repeated grants:** when several instances of one entity grant the same entry (Death-Touched Caster taken twice, PC p. 86), they are one entry holding every instance's spells.
- **Cantrips have rank 1**, as printed ("Cantrip 1"), also when no rank is printed. `SpellSlots.rank` 0 means cantrips prepared daily. A choice asks for cantrips with `spell.cantrip`, not with `maxLevel: 0`.
- **Class proficiency carries no key:** the book has one pair of spell proficiencies (PC pp. 115, 297), so a class's grant reaches its innate spells too.

## 2. sf2e-schema v0.11.0 (additive, minor)

### 2.1 `SpellcastingRef` and `SpellGrant`

`SpellcastingRef`: exactly one of `entry_id` (a `GrantSpellcasting.id`) or `class_entry: true`. The second serves options any class can take, such as Adapted Cantrip (PC p. 52).

`SpellGrant`: `spell_id`, `rank`, `remove_traits`, `TextBlock note`.

- `rank` unset means the spell's own rank. Set on a cantrip, it fixes the rank, so the cantrip doesn't heighten by itself (Arcane Sense, PC p. 216).
- `spell_id` is unset, and `note` and `rank` required, when no published source has the spell's entry (RULING-072).

### 2.2 `GrantSpellcasting`

| Change                                                                                                                         | Why                                                         |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `string tradition_choice = 8`: a `ChoiceSet` in the same entity that picks the tradition. At most one of it and `tradition_id` | Jeweled Orb Bantrid (GA p. 88), Ancient Elebrian (GG p. 99) |
| Both unset: a `ModifySpellcasting` supplies the tradition                                                                      | connections and paradoxes (PC pp. 119, 167)                 |
| `Recharge recharge = 9`: when slots return. Unset means daily                                                                  | Thoughtseeker, once per 10 minutes (GG p. 140, errata)      |
| `attribute` unset means Charisma on an innate entry, and the key attribute otherwise                                           | PC pp. 297, 395. A change of documented meaning             |

### 2.3 `GrantSpells` effect (35)

Adds to an entry, wherever it was granted. At least one of `spells`, `choice_ids`, `deity_spells` and `slots` is set.

| Field                        | Meaning                                                                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SpellcastingRef entry`      | required                                                                                                                                             |
| `repeated SpellGrant spells` | fixed spells                                                                                                                                         |
| `repeated string choice_ids` | `ChoiceSet`s in the same entity whose picks are added                                                                                                |
| `bool deity_spells`          | adds the spells of the deity the character worships                                                                                                  |
| `repeated SpellSlots slots`  | extra slots: Cantrip Connection's prepared cantrip (TC p. 79; authored with familiars), and a technomancer's Cantrip Expansion at level 2 (TC p. 55) |
| `bool signature`             | the added spells are signature spells (Divine Bond, PC p. 121)                                                                                       |
| `bool on_spell_list`         | the added spells also join the character's spell list, which decides usable spell gems (PC pp. 121, 286)                                             |
| `bool cached`                | the added spells are in the spell cache (Technomancer, TC p. 51)                                                                                     |
| `string replaces_choice`     | a `ChoiceSet` in the same entity whose picks leave the entry (Adapted Cantrip)                                                                       |

### 2.4 `ModifySpellcasting` effect (36)

| Field                                                         | Meaning                                                                                     |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `SpellcastingMatch match`                                     | `entry_ids`, or `kind` with an optional grantor `feat_category` and `feat_traits`. Required |
| one of `tradition_id`, `tradition_choice`, `class_statistics` | the change                                                                                  |

- A connection sets the tradition of the class entry and the focus entry by `entry_ids`.
- Jeweled Orb Bantrid matches innate entries from ancestry feats with the bantrid trait, and sets its chosen tradition (GA p. 88).
- `class_statistics: true` gives the matched entries the class entry's tradition, attribute, spell attack and spell DC. Without a class entry it does nothing. Ascendant Psychic Lashunta matches the ancestry category and no trait, so adopted feats count (GA p. 30).

### 2.5 `ChoiceFilter`

| Field                                   | Meaning                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SpellFilter spell = 12`                | valid only when `kind` is spell                                                                                                                                                            |
| `repeated ChoiceFilter any_of = 13`     | the candidate also matches at least one of these. They can't hold `any_of`, `max_level`, `matches_choice` or `spell.pick_rank`. Psychic Fungus: a trait **or** the occult list (GA p. 106) |
| `SpellcastingRef not_tradition_of = 14` | valid only when `kind` is tradition: any tradition but that entry's                                                                                                                        |

`SpellFilter`:

- `optional bool cantrip`: only cantrips, or only spells that aren't.
- `SpellcastingRef tradition_of`: on the list of that entry's tradition.
- `string tradition_choice`: on the list of the tradition picked in that `ChoiceSet`.
- `SpellcastingRef picked_in`: a spell the player picked for that entry, when it is spontaneous.
- `bool pick_rank`: the pick is `{spell, rank}`, offered at every rank from the spell's own through `max_level`. Otherwise the pick is the spell's id.

Adapted Cantrip is then two choices: a tradition with `not_tradition_of`, and a cantrip with `tradition_choice`. The character file records the tradition, which Adaptive Adept needs at level 5 (PC p. 53); how an effect in another feat reads it is left to S8.

### 2.6 `DeityBody.spells` (6)

`repeated SpellGrant`, each with a `rank`. The note carries "rodents only" (PC p. 37).

### 2.7 `SpellBody`

No new field. `cantrip` follows the printed heading, not the trait (RULING-073). Starship station spells have no `traditions` (RULING-074).

### 2.8 What needs no schema

| Case                                                                     | How it is authored                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ancestral Cantrip (GA p. 7)                                              | one feat entity per ancestry or versatile heritage that prints the entry (24), repeatable where it lists more than one cantrip, each with its own innate entry and no ancestry prerequisite, because Adopted Ancestry and similar options reach other ancestries' feats |
| Skittermander's "shiny heritage only" (GA p. 43)                         | that feat's prerequisite                                                                                                                                                                                                                                                |
| Umber-Blooded Madrosarai (GA p. 140)                                     | the madrosarai feats' choices and entries come in two versions under `when`: arcane, or occult with the heritage                                                                                                                                                        |
| Urog (GA pp. 199–201)                                                    | the ancestry holds the approach as an option choice, and two `ModifySpellcasting` effects under `when` that set the urog feat's tradition. Magic Dabbler Urog grants that feat                                                                                          |
| Mutant Goblin (GA p. 69)                                                 | grants the goblin feat with _caustic blast_ preset, and a `GrantSpells` to that entry removes the manipulate trait                                                                                                                                                      |
| Teachings of the Forgefather (GA p. 58)                                  | one divine innate entry with both cantrips, standing in for the two Ancestral Cantrip feats it grants                                                                                                                                                                   |
| Magitech Core (GA pp. 217–218)                                           | an `OptionList` with one option per ancestry under `when`, plus the android one, and a `GrantEntity` for each                                                                                                                                                           |
| Stellar Sarcesian (GG p. 163)                                            | `traits` with any-match, `spell.cantrip`; the printed "dark" and "vital" are the darkness and vitality traits (RULING-075)                                                                                                                                              |
| Xenodruid Bond (PC pp. 121–122)                                          | an order choice, and one `GrantSpells` per order under `when`                                                                                                                                                                                                           |
| Emoticon Slinger, Shielded Projection, Charging Port (TC pp. 11, 12, 17) | an innate entry with its printed spells                                                                                                                                                                                                                                 |
| Xenoresponsive Gnarefuroid (AS p. 146)                                   | an innate primal entry with a choice of one primal cantrip                                                                                                                                                                                                              |
| Tech Priest (GG p. 99)                                                   | an innate entry with one 4th-rank slot                                                                                                                                                                                                                                  |
| Focus pool                                                               | derived; no `Resource`. A "focus pool" prerequisite (Partitioned Focus, GG p. 140) lists the classes that give one                                                                                                                                                      |

### 2.9 Release

Requirements MODEL-064 (`SpellcastingRef`, `SpellGrant`, `GrantSpells`), MODEL-065 (`ModifySpellcasting`), MODEL-066 (spell and tradition filters, `any_of`), MODEL-067 (deity spells); changes to MODEL-001, 018, 023, 028 and 031. `spellId` joins the closure keys; `entryId`, `entryIds` and the choice slugs join the local keys.

The caster fixture gains a spontaneous class, a connection, a deity and an innate entry; its cantrips move to rank 1 and its cantrip choices to `spell.cantrip`; its `focus-points` resource goes. MODEL-023's rule that an entry has choices and keyed proficiency narrows to the class entry, whose proficiency has no key. The release notes state the changed meaning of an unset `attribute`.

## 3. Builder

### 3.1 Resolving entries

`packages/builder/src/spellcasting.ts` is a pure function of the build state and the applying effect sources, items included, as today (BUILD-037). In order:

1. Collect the `GrantSpellcasting` effects; merge instances of one entity.
2. Apply `ModifySpellcasting`: traditions first, then `class_statistics`. A modification replaces the entry's own tradition. Two modifications that set different traditions are a `data` problem, and the first in application order stands.
3. Add spells and slots: `spell_ids`, the entry's `choice_ids`, then `GrantSpells` in application order. Then take out the picks `replaces_choice` names.
4. Merge duplicates: one known spell per spell and rank, with every source, note and removed trait, and any mark that one of them has.
5. Compute slots, the attribute and the focus pool.

A `GrantSpells` or `ModifySpellcasting` whose entry the character doesn't have does nothing: a level-2 dedication takes a connection without its class entry. sf2e-data checks that the id exists.

### 3.2 Sheet

`sheet.spellcasting` becomes the resolved entries, and `sheet.focusPool` is new.

```ts
interface SpellcastingEntry {
  id: string;
  kind: SpellcastingKind;
  tradition?: string;
  attribute?: Attribute;
  attack: string;
  dc: string; // keys into sheet.stats
  slots: readonly { rank: number; count: number; unverified: boolean }[];
  recharge: Recharge;
  spells: readonly EntrySpell[];
  sources: readonly SpellSource[];
  unverified: boolean;
}
interface EntrySpell {
  spell?: string;
  rank: number;
  cantrip: boolean;
  castable: boolean;
  signature: boolean;
  onSpellList: boolean;
  cached: boolean;
  removedTraits: readonly string[];
  notes: readonly TextBlock[];
  sources: readonly SpellSource[];
  unverified: boolean;
}
interface SpellSource {
  source: string;
  via?: string;
  picked: boolean;
} // source as in Granted, via as in OpenChoice
interface FocusPool {
  max: number;
  spells: readonly string[];
  unverified: boolean;
}
```

- **Rank:** a cantrip or focus spell is at half the level rounded up, so 1 (PC p. 296), unless a `SpellGrant` fixes it.
- **Castable:** a cantrip; a focus spell whose own rank is at most half the level rounded up; any other spell when the entry has a slot of its rank or higher (PC pp. 296–298). On a spontaneous entry, a spell that isn't castable is listed but isn't in the repertoire yet (RULING-067), so the repertoire is the entry's castable spells. It joins the spell list at once when `on_spell_list` is set.
- **`spell` is unset** for a spell without an entry; its note names it.
- **Focus pool:** the number of different focus spells that cost a point, at most 3 (PC pp. 296–297). Cantrips in a focus entry don't count. No focus spell, no pool.
- **Unverified:** the comparison with the second build (BUILD-049) matches entries by id, slots by rank, and known spells by spell and rank. A spell without an id matches by its source and rank.

### 3.3 Statistics

- `spell-attack.<entry>`: attribute modifier + proficiency. `spell-dc.<entry>`: 10 + the same (PC pp. 394–395). Neither gets a derived `dc.*` stat.
- Proficiency is the best of the rank with no key, the rank keyed to the entry, and trained for an innate entry (PC p. 297).
- `SPELL_ATTACK` and `SPELL_DC` reach the entry they name, or every entry. `ALL_CHECKS` reaches spell attacks; `ALL_CHECKS_AND_DCS` reaches both. A bonus to all attack rolls is authored on Strikes and spell attacks (PC p. 300).
- A modifier to spell attacks doesn't change the DC, because the DC is its own statistic (PC p. 395).

### 3.4 Choices

- `filterAccepts` gains the new filters. A `pick_rank` slot accepts only `{spell, rank}`; every other slot only an id.
- **Repeats:** a slot whose picks join an entry refuses a spell the entry has at that rank from its own fixed spells, from a fixed grant of the class, a class feature or the subclass, from a preset pick, or from an earlier pick. Those fixed spells and presets always come first, whatever the keys of the choices, because the subclass's spells are in addition to the player's picks (PC pp. 117, 165). Between two picks of the player, the order of choices decides, as for `distinct_across_instances`, where presets now come first too: a Mutant Goblin's second Ancestral Cantrip can't be _caustic blast_ again (GA pp. 7, 69). A preset is never refused: two equal presets merge in an entry, and elsewhere both stand. Choices of owned items keep today's order, because items are settled one at a time. Any other fixed grant, such as a feat's or Divine Bond's deity spells, merges with the pick (RULING-068).
- **No tradition yet:** a filter that reads an unset tradition keeps the stored picks, offers no options and leaves the choice incomplete, waiting for the subclass. Clearing a connection therefore loses no picks.
- **Late grants:** the graph walk opens a class's choices before its subclass and later feats arrive. While it runs, a tradition not yet known and a repeat are accepted; the recheck after the walk judges them. This extends `ranksPending`.
- `picked_in` is complete when the class entry is prepared or absent. For a spontaneous one it waits for that entry's choices.
- An uncommon pick under a filter without a rarity stands and is unverified (RULING-012). The mystic's and technomancer's choices name no rarity, because the text admits spells they have access to (PC p. 117, TC p. 50); the witchwarper's say common (PC p. 165).
- `deityReads` counts `deity_spells`, so Divine Bond makes the deity choice required.

### 3.5 Requirements and pin

BUILD-052 (entries), 053 (known spells), 054 (focus pool), 055 (statistics), 056 (spell choices); changes to BUILD-005, 016, 017, 021, 022, 026 and 049. The three packages pin v0.11.0, and the exact lists in `packages/ruleset/src/refs.test.ts` gain the new reference fields.

## 4. sf2e-data

Pin v0.11.0. DATA-041: `entryId` and `entryIds` name an entry granted somewhere in the bundle; `tradition_choice`, `replaces_choice` and `choice_ids` name a `ChoiceSet` in the same entity; a `SpellGrant` without `spellId` has a note and a rank. `spellId` joins the closure list, and every new string field is scanned for Reserved terms or listed as skipped. No game data is added.

## 5. Rulings (`docs/rulings.md`)

No errata, FAQ or Archives of Nethys text answers these. On 2026-12-28 paizo.com refused most requests and forum threads were seen only as search excerpts, and the entries say so. Pathfinder Second Edition shares the rules engine, so its text is cited as an analogy, never as the rule; no Paizo answer to any of these was found there either.

| ID  | Question                                                                                                                                                                                    | Proposed ruling                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 067 | Divine Bond and Xenodruid Bond list spells of ranks the character can't cast (PC pp. 121–122)                                                                                               | All join the spell list at once, and each joins the repertoire once the character can cast its rank. The sheet lists the others, marked not castable. A repertoire is "the collection of spells you can cast" (PC pp. 117, 165), and every comparable Pathfinder list found (Divine Access, mysteries, bloodlines, apparitions) works this way. Against: these feats add the spells to the "spell list and spell repertoire" and print no such limit. The castable spells are the same either way, but a spell in the repertoire is also recognized automatically when someone casts it (PC p. 301) |
| 068 | Can a pick repeat a spell the entry has at that rank?                                                                                                                                       | No, when the class, the subclass, a preset or an earlier pick gives it. A duplicate from a feat's fixed grant merges and gives no replacement; the same feats replace a repeated skill but say nothing of a spell. Ancestral Cantrip and Death-Touched Caster each need different cantrips within themselves, not across the two                                                                                                                                                                                                                                                                    |
| 069 | Adapted Cantrip (PC p. 52): what can it replace, and what is "a magical tradition other than your own"?                                                                                     | It replaces only a cantrip the player picked, by analogy with level-up swaps (PC pp. 117, 165); the literal text, "one of your cantrips known", is wider. A cantrip on your list and another's qualifies. A prepared caster replaces nothing and can prepare it as well                                                                                                                                                                                                                                                                                                                             |
| 070 | Are Ancestral Cantrip's cantrips innate? (GA p. 7 doesn't say)                                                                                                                              | Yes: Charisma, trained. GA pp. 88 and 140 speak of innate spells from bantrid and madrosarai feats, and at level 1 this feat is the only one                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 071 | What tradition has an urog's Ancestral Cantrip? (GA p. 201 prints none)                                                                                                                     | The Magic Dabbler rule: primal with an empirical approach, otherwise arcane (GA p. 200)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 072 | The errata names _goblin pox_ (Urgathoa, 1st) and _ghostly weapon_ (Pharasma, 3rd), and PC p. 120 _unfathomable song_ (rhythm, 9th), which no Starfinder book has an entry for              | Keep the names the errata and the book give. Data leaves out the spell id and names the spell in the note, which the builder shows. The spells printed before the errata, _grim tendrils_ and _ghost killer weapon_, do have entries                                                                                                                                                                                                                                                                                                                                                                |
| 073 | Is a spell headed "Cantrip" without the cantrip trait a cantrip? (_reorient_, PC p. 355; _cosmic cannon_, TC p. 181)                                                                        | Yes, though PC p. 296 says a cantrip has both. The spell lists and two ancestries count _reorient_ as a cantrip, and Pathfinder errata, seen in secondary copies, added the trait to two spells printed the same way                                                                                                                                                                                                                                                                                                                                                                                |
| 074 | Are starship station spells on the tradition lists? (TC p. 181 prints four traditions; no list has them; TC p. 180 ties casting from the ship's repository to spells of the same tradition) | No. They are cast from the ship's own repository, so a character doesn't learn them and no choice offers them; that they can't be learned is inferred. They have the station trait, which needs a battle station (TC p. 179), and Learn a Spell needs a spell on your tradition's list (PC p. 189). Against: a spell's Tradition entry lists the traditions it belongs to (PC p. 301)                                                                                                                                                                                                               |
| 075 | Stellar Sarcesian names the traits "dark" and "vital", which no spell has (GG p. 163)                                                                                                       | They mean darkness and vitality                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 076 | Can Ancient Elebrian's "2nd-rank or lower spell", cast once per day, be a cantrip? (GG p. 99)                                                                                               | No. A cantrip is cast at will, and the background grants one casting a day. Adaptive Adept says "a cantrip or 1st-rank spell" when it means both (PC p. 53). Against: innate cantrips are at will only "unless otherwise specified" (PC p. 297), and a cantrip is "a special type of spell" (PC p. 296)                                                                                                                                                                                                                                                                                             |

## 6. Limits

Each is described in a comment where it arises.

- Daily or downtime re-choosing (Dreamer Barathu PC p. 47, Scion of the Fonqon Trees GA p. 112) is an ordinary change of pick.
- Riders on one spell (Electron Sprinkles GA p. 201, Magical Guardian GG p. 148, Living Battery PC p. 90, Efficient Analysis AS p. 153) are notes.
- Two Ancestral Cantrip entities can give the same cantrip. It takes a second level-1 ancestry feat, so the Ancestry Paragon variant (GMC p. 86), for example a Gap-Touched android.
- A prerequisite for "Ancestral Cantrip" with a named spell lists the ancestry feats that offer it.
- An effect can't read a choice made in another entity. Magic Collate Ball's skill (GA p. 89) is therefore authored on the heritage, and Magitech Core's skill for an urog-shaped android is not computed.
- The urog's approach and its attribute boost are two picks, and a mismatch isn't reported.
- Umber-Blooded's change of a feat's own traits is not modelled; no level-1 number reads it.
- "The higher of your class DC or spell DC" (Baleful Gaze, PC p. 86) is not computed. With several entries, the text doesn't say which spell DC counts.
- Choosing signature spells, a rank limit on deity spells (Deific Obedience, PC p. 218) and spells outside your tradition's list (Multiverse Magic, PC p. 172) need additive fields in S8. So do a dedication's own entry, which isn't a class entry (PC p. 176), and the witchwarper archetype's choice of attribute (PC p. 180, errata).
- GMC p. 145 and PC p. 380 disagree on domain spells. No option found grants one, so nothing depends on it.
- Temporary Focus Points (Partitioned Focus), familiars, spell gems and GM-side effects are play state or other cards.

## 7. Verification

Tests and fixtures use invented entities shaped like the options below, never the books' own spell lists.

Whole characters through `build()`, one shaped like each of:

- a mystic per connection; a witchwarper with each key attribute; a technomancer whose cache spell is off the arcane list (FORTRUN, TC p. 54);
- a mystic who picks a cantrip and a spell their connection grants: both picks are refused;
- a prepared caster with an extra cantrip slot from `GrantSpells.slots`;
- a healing mystic with Divine Bond through Natural Ambition: with a noted spell, with a missing spell, and with a deity spell already picked, which merges. The deity's higher-rank spells have `castable: false` and `onSpellList: true`;
- Xenodruid Bond for each order, with the same marks on its 2nd- and 5th-rank spells; Adapted Cantrip on a mystic, on a technomancer, and with a cantrip the class choice already has, where the first pick stands;
- the lashunta healing mystic of PC p. 395: Charisma for Psychic Talent, Wisdom for _infusion_; the same character as an Ascendant Psychic;
- a Jeweled Orb Bantrid with Ancestral Cantrip; an urog of each approach; a Mutant Goblin who takes Ancestral Cantrip again, where the preset cantrip is refused and the other accepted; Ancient Elebrian; Tech Priest; Thoughtseeker; Psychic Fungus; Death-Touched Caster twice.

Also:

- a −1 to all checks and DCs lowers each entry's attack and DC once;
- a mystic without a connection keeps the stored picks and shows the choices as incomplete;
- an uncommon pick marks only that spell as unverified;
- results don't depend on file order, with a tradition set by a later subclass and a feat that modifies an earlier entry;
- `buf breaking` passes; `bun run bench --base origin/main` shows no slowdown without spells.
