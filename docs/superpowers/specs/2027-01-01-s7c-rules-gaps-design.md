# Player Core rules gaps: design

Issue: telescope#303, under #319. Printed pages: PC = Player Core, TC = Tech Core, GA = Galactic Ancestries. Builder paths are in `packages/builder/src/`. Data is sf2e-data `b539ec51`, schema v0.13.0.

Scope: what a 1st-level character can show, including higher-level gear they could own. Rows marked * were read in the code; builds with the released data showed the others. Errata and FAQ matter only where named.

## Where we are

| Row                                           | Today                                                 | Result                 |
| --------------------------------------------- | ----------------------------------------------------- | ---------------------- |
| 1. Aim on Strikes only                        | Auto-Fire lists Aim's extra 1d4                       | Fix, no field          |
| 2. Assurance's skill                          | An untrained skill is accepted                        | Fix, relax one check   |
| 3. Languages already known                    | Vesk twice, Common offered again                      | Fix, builder only      |
| 4. Multilingual's uncommon pick               | Marked unverified                                     | Fix, one field         |
| 5. Two copies of one item                     | Two load lifters add up: +1 and +2 give 8, not 7      | Fix, builder only      |
| 6. Mobility enhancer                          | A note; the armor's penalty stays                     | Fix, data only         |
| 7. Resonant aeon stones                       | Text or a note, no number or spell                    | Fix, data only         |
| 8. Printed magazine and expend *              | Not on the sheet                                      | Fix, builder only (D1) |
| 9. Duo-Enhancers *                            | Three notes, no number                                | Move to S9 (D2)        |
| 10. Diehard *                                 | A note on maximum Hit Points                          | Move to S9             |
| 11. Battery and chem tank capacity *          | Text only                                             | Move to S9             |
| 12. Two Multilingual and Linguistic Prodigy * | One language short                                    | Move to S8             |
| 13. Access of temporary copies *              | What a replaced temporary copy grants gives no access | Move to S8             |
| 14. Illegal picks that count (`RULING-007`) * | Such a pick stays applied                             | Move to S8             |

## Decisions by the user (2027-01-01)

The user approved this design and these decisions.

| #   | Decision                                                                                                                                | Example                                                                                   | Sources and reason                                                                                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | An attack lists its printed magazine and expend, labeled "printed". Tracking ammunition waits for S9.                                   | A tactical laser with a tactical battery holds 20 charges; the sheet says "printed" 10.   | PC p. 254 (magazine), p. 255 (expend), p. 267 (batteries), p. 410 (Auto-Fire: twice the targets). Right with a commercial battery.                                                                                                                         |
| D2  | Duo-Enhancers keep their notes; numbers wait for S9.                                                                                    | A tactical pistol in the display hand would give a commercial one in the other +1 to hit. | PC p. 284: extra damage dice and tracking only, both wielded, not thrown. The file doesn't say which hand holds what.                                                                                                                                      |
| D4  | An uncommon pick of Linguistic Prodigy stays flagged for the GM, and so does the extra language it adds to each Multilingual.           | A shirren picks Diabolic.                                                                 | PC p. 68: common and uncommon languages "available to you"; no list for the extra one.                                                                                                                                                                     |
| D5  | The resonant power of a stone in an aeon weapon works while you possess the weapon, in a backpack too, but not in a null space chamber. | An aeon rifle with an uplifting stone in your backpack keeps its +1 to Acrobatics.        | For: PC p. 255, you get the stone's benefits while you possess the weapon; p. 283, the resonant power needs only the slot; `RULING-021` treats the other benefits so. Against: p. 255 doesn't name the resonant power, while TC p. 88 does for aeon armor. |
| D6  | A mobility enhancer in a Mod Fanatic android's own upgrade slot reduces the worn armor's Speed penalty.                                 | In heavy armor the penalty is 5 instead of 10.                                            | For: PC p. 43, the body's slot takes armor upgrades; p. 270, the enhancer reduces "your armor's" penalty. Against: p. 268, armor upgrades work only in armor you wear.                                                                                     |

Prior art (Paizo forum and Pathfinder Second Edition, 2027-01-01; read from search summaries only): no official answer on D4 or D5.

- **D4:** Nomadic Halfling (Pathfinder Player Core p. 59) has the same words. On Multilingual, most [forum posters](https://paizo.com/threads/rzs436va) (before the Remaster) read uncommon languages as open.
- **D5:** Pathfinder's wayfinder is worn, which speaks against D5 by analogy.

## Fixes

### 1. Aim on Strikes only

- **Rule:** PC p. 128, as replaced by errata item 23: the benefit is for ranged Strikes. Auto-Fire and Area Fire are actions with the area trait, not Strikes (PC p. 410).
- **Cause:** `area.ts:469` uses the Strikes' `extraPart` (`strikes.ts:689`).
- **Builder:** decide `TERM_KIND_ACTION_TRAIT`, now always situational (`predicate.ts:266`). A Strike and an Auto-Fire share one `ReadyAttack`. `EvalContext` (`loadout.ts:42`) and `ReadyAttack` get optional action traits, passed on by `attackContext` (`attacks.ts:29`). `strikes.ts` passes a known, empty list; `area.ts` sets `area` on its own copy before reading it, launched grenades included. Other traits, or an unset list (unknown action), stay situational.
- **Data:** add "not action trait `area`" to the extra damage of `class-feature.aim`, `feat.sharpshooter` and `feat.operative-exploit`. The weapon's own damage stays (`RULING-033`).
- **Tests:** `item.machine-gun` with Aim: the Strike lists 1d4, Auto-Fire doesn't; a module's damage stays on both; a launched grenade; separately, an unknown action.

### 2. Assurance's trained skill

- **Rule:** PC p. 216: a skill you're trained in. `subclass.core-memories` (PC p. 168) picks a skill for the same feat.
- **Schema:** no new field. Relax `choice_filter.item_fields_need_item_kind` (`effect.proto:1563`) to allow `min_rank` for `ENTITY_KIND_SKILL` (additive).
- **Builder:** `reachesRank` (`slots-choice.ts:284`) also judges skills and Lore topics (`slots-choice.ts:844`). A failing pick is `illegal-pick`. A skill the book sets (Effortless Influencer, PC p. 112, errata item 17) is not judged.
- **Data:** `minRank: PROFICIENCY_RANK_TRAINED` on `feat.assurance` and `subclass.core-memories`.
- **Tests:** untrained refused; trained accepted; trained by a later choice; Lore topics; a fixed skill; temporary training (PC pp. 44, 56) supports Core Memories' daily pick but not a permanent Assurance (`RULING-085`).

### 3. Languages already known

- **Rule:** new or additional languages (PC pp. 68, 97, 224).
- **Case:** `background.emissary`: Vesk for Intelligence and again for Multilingual.
- **Builder:** `languageDef` (`slots.ts:915`) refuses only what the same effect grants. Offer no language that another source holds, and make a stored repeat `illegal-pick`.
  - A fixed grant wins over a pick, also a later grant: `graph.ts` and `state.ts` keep fixed languages as they do `fixedFeats` (`graph.ts:578`).
  - Of two picks the later in choice order is the repeat: `judgePicks` in `legality.ts`, with `comesBefore` (`:73`).
  - Temporary and permanent languages never block each other (`RULING-086`), and an owned item's language blocks no pick: some only let you understand it (TC p. 115). The item's own choice refuses one held for good.
- **Tests:** Common after the ancestry's grant; a fixed grant after the pick; one language in two slots, in both file orders; temporary and permanent; an item's language.

### 4. Multilingual's uncommon pick

- **Rule:** PC pp. 97 and 224 let the feat pick common and uncommon languages.
- **Schema:** `GrantLanguage.allows_uncommon`, `bool`, field 3 (additive).
- **Builder:** `pipeline.ts` (`languages`), `access.ts:147` and `slots.ts` (`languageDef`).
- **Data:** the field on `languages`, `master-language` and `legendary-language` of `feat.multilingual`. Its fourth effect, `linguistic-prodigy-language`, and both of `feat.linguistic-prodigy` follow D4.
- **Rulings:** `RULING-012` and `RULING-081` call this a known limit; both change. Languages open to you in another way (home world, PC p. 97) stay flagged.
- **Tests:** Diabolic is verified in those three slots and flagged for Intelligence and both Linguistic Prodigy cases.

### 5. Two copies of one item

- **Rule:** PC p. 391, Duplicate Effects: only one instance of the same thing applies, the higher level one.
- **Case:** `item.abadarcorp-travel-suit` has two upgrade slots. A commercial plus a tactical `item.load-lifter` (PC p. 270) give Strength +0 a limit of 8 Bulk; the book's is 7.
- **Builder:** in `stack` (`stacking.ts:31`), of several applied untyped bonuses with the same item as source and the same effect id, only the highest counts, and of such penalties only the worst; the others are `suppressed`. Of the bonuses it reaches only the load lifter, and of the penalties the Speed penalty of two copies of one shield: the untyped bonuses of `item.cardiac-accelerator` are situational, only listed.
- **Ruling:** an exception to `RULING-004`; different items and feats keep adding up.
- **Tests:** two grades, in both orders; two of one grade; two different items; two penalties; two situational lines.

### 6. Mobility enhancer

- **Rule:** the armor's Speed penalty is 5 feet less (PC p. 270), 10 at tactical (p. 271), while the enhancer is in worn armor (p. 268). `heritage.mod-fanatic-android` (p. 43) lets the body hold it instead (D6).
- **Data only:** replace the note with `modifyItem` on armor by category, not on the host, while the enhancer itself is worn. Commercial, if no tactical one is worn: light and medium 0, heavy 5. Tactical: all 0. This sets a value; every Player Core armor fits (medium 5 or none, heavy 10, light none).
- **Trial builds**, in both file orders:

| Enhancer                                                            | Speed       |
| ------------------------------------------------------------------- | ----------- |
| Commercial, in defiance series or an android's body, or one in each | 20          |
| Tactical in either place, also beside a commercial one              | 25          |
| Commercial with `item.defrex-hide`, in the armor or the body        | 25          |
| Loose, or in armor that isn't worn                                  | 15 (as now) |

- **Limit:** armor whose penalty isn't its category's usual one (rescue suit, TC p. 90; Hellforged plates, GA p. 15) needs a field that subtracts.
- **Tests:** the table as data probes; a check of every armor's penalty, unarmored included.

### 7. Resonant aeon stones

- **Rule:** PC p. 283: a resonant power works while the stone is slotted in a weapon with the aeon trait, such as `item.aeon-rifle` (level 0), or a wayfinder. D5 covers a weapon that isn't wielded.
- **Data only:** effects `WHILE_INVESTED`, with a `GEAR` term for the host (`host: true`), a weapon with the aeon trait whose `hasInstalledIds` names the stone. Trial builds gave these as D5 says, and nothing for a worn stone.

| Entity                        | Effect                                                      |
| ----------------------------- | ----------------------------------------------------------- |
| `item.aeon-stone-uplifting`   | +1 item bonus to Acrobatics; replaces the note `acrobatics` |
| `item.aeon-stone-guiding`     | `spell.guidance`, occult innate cantrip                     |
| `item.aeon-stone-navigating`  | `spell.seek-the-stars`, divine innate cantrip               |
| `item.aeon-stone-life-giving` | `spell.life-seal`, divine innate, one slot of rank 3        |
| `item.aeon-stone-projecting`  | `spell.mind-skewer`, occult innate, one slot of rank 1      |

- **Limits:** aeon armor needs its own condition.
- **Tests:** a data probe for each stone: installed with and without investment, only worn, one copy installed and one worn; the rifle in a backpack (stays) and in a null space chamber (stops).

### 8. Printed magazine and expend (D1)

- **Builder:** the data has both numbers. An optional `printedAmmunition` on `Strike` and `AreaAttack` (`types.ts:320`, `:351`): `magazine` and `expend`, from the mode, else the weapon. A launched grenade shows the launcher's (`RULING-035`). Auto-Fire gives `expendPerTarget: 2` instead of `expend`.
  - The Strike of an area weapon exists only through Primary Target (`allowAreaStrike`; PC pp. 152, 255). It shows the magazine and no expend: it uses no additional ammunition (Player Core FAQ, 2026-01-14). An automatic weapon's Strike does, so it shows its expend.
- **Limits:** a spell gem (PC p. 255) also gives more charges. Ammo Hoarder (soldier, 8th level, PC p. 158) makes Auto-Fire cost one per target; that waits for S8.
- **Tests:** a gun, a weapon without a magazine, a fixture mode with its own expend, Area Fire, Auto-Fire, both launchers, `item.zero-pistol` with and without the errata, and a soldier's Strikes with `item.flamethrower` (no expend) and with an automatic weapon (its expend).

## Rows that move

- **9. Duo-Enhancers** to S9 (D2), with whether a better second weapon worsens.
- **10. Diehard** to S9 with condition tracking (`RULING-022`). Its note gives the rule (PC p. 218).
- **11. Battery and chem tank capacity** to S9. The file can't say which battery is in which weapon.
- **12. Two Multilingual and Linguistic Prodigy** to S8. With both copies first, Linguistic Prodigy adds one language, not two (PC p. 68). No 1st-level Player Core character can have all three; Galactic Ancestries' data needs the fix first (GA pp. 8, 23).
- **13. Access of temporary copies** to S8: temporary ancestry feats come only from `feat.in-another-life` (12th level, PC p. 172).
- **14. Illegal picks that count** to S8. Only feats from 2nd level have prerequisites that a later gain can make false.

## Files per row

| Stream    | Rows | telescope                                                                       | Schema         | Data                                                               |
| --------- | ---- | ------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------ |
| Attacks   | 1, 8 | `predicate.ts`, `loadout.ts`, `attacks.ts`, `strikes.ts`, `area.ts`, `types.ts` | none           | `class-feature.aim`, `feat.sharpshooter`, `feat.operative-exploit` |
| Skills    | 2    | `slots-choice.ts`                                                               | `effect.proto` | `feat.assurance`, `subclass.core-memories`                         |
| Languages | 3, 4 | `slots.ts`, `legality.ts`, `graph.ts`, `state.ts`, `pipeline.ts`, `access.ts`   | `effect.proto` | `feat.multilingual`                                                |
| Stacking  | 5    | `stacking.ts`                                                                   | none           | none                                                               |
| Gear data | 6, 7 | none                                                                            | none           | `item.mobility-enhancer`, five `item.aeon-stone-*`                 |

- One schema change carries both edits of `effect.proto`; rows 2 and 4 start on a local copy and merge as schema, builder, data.
- `area.ts`, `pipeline.ts` and `slots-choice.ts` start from earlier plan tasks' commits.
- Spec text: BUILD-016 and BUILD-017 (rows 2, 3), BUILD-020 (row 1), BUILD-042 and BUILD-043 (rows 1, 8), BUILD-023 (row 5), BUILD-026 (rows 3, 4).
- Rulings: 004, 012, 035 and 081 change; new ones: row 3's order, D1, D4, D5 (beside `RULING-021`) and D6.
