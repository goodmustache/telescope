# S5g: Gear and inventory — design

Rules are read from the sf2e-data corpus (`bun run corpus`); a PDF page is opened only where the corpus lacks or garbles the text. Pages are printed pages. PC = Player Core, GMC = GM Core, TC = Tech Core, GA = Galactic Ancestries, GG = Galaxy Guide, AS = Absalom Station, AC = Alien Core, SFS = Society scenarios (Chronicle Sheet pages only).

## Context

Two cards, one delivery:

- **#141 (S5g)**: level-1 gear on the S5 builder: character file inventory; buying within `ProgressionBody.startingWealth` (150 credits); armor AC; Strikes; feats and backgrounds granting items or augmentations; natural and unarmed attacks; per-weapon proficiency; weapon familiarity; weapon proficiency by trait; Bulk.
- **#142**: the gear effects other books need: item-modifying effects, size, armor familiarity and proficiency mirroring, hands, the implant limit, inventory predicates, upgrades of granted items, and the smaller items on the card.

Why: S6 (builder UI) needs a complete sheet: what the character owns, what it cost, AC, every attack with its breakdown, and Bulk. Several Player Core level-1 options already need #142's effects (Clinging Bite p. 72, Armor Ace p. 76, Sniper p. 129, Grasping Tendrils p. 48, Merged Barathu p. 48), so one model serves both.

User decisions:

- One card, schema first, and #142 with it.
- **Structure now:** the file format and builder stages absorb gear from every book in the PDF folder without a format 4 or a builder restructure.
- ABP: an active variant that removes item bonuses gives a warning and an unreliable sheet; computing it is S8.
- Walking Armory: Constitution counts for the check and Speed penalties and for ponderous; the Bulk cut needs the Strength modifier, with any bonus that itself counts toward armor's Strength requirements.
- A solar weapon uses one hand unless it has the free-hand trait. The player can mark it dormant, which frees the hand and hides its Strike.
- Bulk for other sizes follows the tables on PC p. 235, not its text.
- A melee weapon's Area Fire adds no Strength to damage.
- Shields take no upgrades, and Striker follows the printed text.
- Armor Ace gives no bulwark to armor that can't be removed, nor to a flight suit (the flight suit is a recorded default, §5).
- A character in armor of the unarmored category, such as a flight suit, is unarmored, so `UNARMORED` modifiers apply. "Wearing armor" means light, medium or heavy. That decides only what other effects and rules ask for: a worn suit's own statistics, traits and upgrades always apply (a recorded default, §5).
- The hands an installed weapon uses come from its slot: 0 for the weapon mount, 1 for the assault briefcase besides the hand that holds it.
- A light item counts ½ for a Tiny character.
- A container's capacity follows the size it is made for, and the Bulk it ignores follows the character's size.
- A Bulk threshold in a rule compares the printed Bulk.
- Body parts of negligible Bulk count nothing, even for a Tiny character.
- The file's `hands`, `shoddy`, `material` and `companion:` keys, the invested limit and area attacks stay in this cycle.
- sf2e-data gets its own pull request in this cycle: the v0.10.0 pin, presence table, closure and checks (§2.8).

Starting state:

- Character format 2; inventory is **format 3**. CHAR-001 checks every object against a list of its own keys, so any key added later is another format.
- Equipment hook: `BuildOptions.equipment` → `equipmentSources` (`packages/builder/src/equipment.ts`, BUILD-029, RULING-021), on the sheet path after the graph (`build.ts`). AC is built in `baseStats` (`stats.ts`, BUILD-025). Ranks are stored per string key (`state.ts` `Training`, BUILD-024). The graph applies only `PASSIVE` effects whose `when` holds (`graph.ts`, `slots.ts` `effectApplies`); `WHILE_*` effects of granted items reach nothing today.
- sf2e-schema v0.9.0: book text is a `TextBlock` (MODEL-050); author-written UI text is a plain string. `ItemBody` holds level, price, Bulk, hands, usage, weapon, armor and shield stats, and grade `variants`.
- Access is not checked (RULING-012); picks stand, flagged unverified. Kept for inventory.
- No item data until S7c. Tests use hand-authored fixtures with made-up names, every `TextBlock` with `TEXT_ORIGIN_ORIGINAL`.
- Items resolve through the ruleset like every entity, so errata to item data (PC Errata #49–#58) and excluded sources need no gear work. Errata and FAQ the rules here follow: the solar flare (PC Errata #28), any number of solar manifestations, solar weapons can be dropped, inactive hands can't wield, Shielding Skin doesn't stack with armor (FAQ), an augmentation's price includes installing it (PC Errata #59), and Hellknight Dedication's armor training (Galaxy Guide errata, replacing GG p. 114).

Repos: `sf2e-schema`, `telescope` and `sf2e-data` (schema pin, presence table, reference closure and checks; no game data).

## Goals, non-goals, anti-goals

- Goals: every Player Core level-1 gear decision expressible and computed, including any grade that prints its own statistics (a tactical grenade, PC p. 280); the gear effects of the other books expressible and computed at level 1; credits, AC and penalties, Strikes, area attacks, Bulk and hands with breakdowns.
- Non-goals: stats that come from the grade tables or a material, runes, specialization, ABP (S8; such a grade or a material gives `not-computed`, with base stats shown); play state (ammo, charges, broken, attunement, modular mode, set-up bipods, postures, conditions such as encumbered's clumsy: S9/S10); dice (S14); UI (S6); data (S7c); spells (S5s); companions, drones and vehicles (later cards; the format leaves room, §3); access checks.
- Anti-goals: a second modifier pipeline; blocking the player (problems, never refusals); a format that needs a migration to hold another book's gear; per-entity code in the engine.

## Approaches

- **A (chosen): both cards, schema first, one model for all books.**
- B: Player Core now, #142 later. Rejected by the user; Player Core's own level-1 options need most of #142.
- C: today's schema with notes for the rest. Rejected: wrong numbers meanwhile, and the file format and Strike code are touched twice.
- Natural attacks as a `GrantStrike` effect. Rejected: item entities with `WEAPON_CATEGORY_UNARMED` reuse `WeaponStats`, `GrantEntity` and `ChoiceSet`.
- A `suppress` operation for replaced granted items (named on #142). Not needed: each printed replacement changes an item the character already has (a grade, die, trait or armor value), which `ModifyItem` expresses, so the item keeps its address.

## 1. Owned items: the core model

Everything the character has is an **owned item** with an **address**:

| Origin                                                                                                                                   | Address                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Inventory entry                                                                                                                          | its `id`                                                                                                                                      |
| Granted item: an item entity granted by `GrantEntity` (by `entity_id` or `choice_id`), or listed in `ProgressionBody.unarmed_attack_ids` | `granted:<item id>`; further copies `granted:<item id>@<via>` (the grant's `via`, BUILD-003, or the granting entity's id when `via` is unset) |
| Built-in part of an owned item (`ItemBody.built_in`)                                                                                     | `<host address>+<part id>`                                                                                                                    |

- Granted copies merge when item id, the grant's own grade and configured choices are equal, before `grantedGear` applies, so one claw from two grants is one item and an upgrade never splits it. `GrantEntity.separate` prevents it (Twin Weapons, PC p. 143). `granted:<item id>` is always the first copy in application order. Waived: a choice edit that reorders two different copies can move entries placed in them to the other copy.
- Each owned item has a **state** (`worn`, `held`, `wielded`, `carried`, `implanted`, `elsewhere`), an **invested** flag, an optional **placement**, a **grade**, and optional per-item **choices**. Granted items take theirs from the `GrantEntity`, then from the file's `grantedGear` (§3). Defaults: for an item with a place (a grant's `place`, the file's `in`), the state that place gives (stage 2); else `implanted` for augmentations, `worn` for armor, `wielded` for unarmed attacks, which take no hand, and `carried` for anything else, so the grant of a weapon that starts in hand says `wielded`. An item with no grade set has the lowest grade its entry's `variants` lists. Without `variants`, it has the entry's `base_grade` when that is set (TC p. 94; AS pp. 133–134). Without either, a weapon, armor or shield is commercial, because their entries usually show the lowest grade they come in, which is mostly commercial (PC p. 236), and anything else has no grade.
- `carried` on a granted weapon means it isn't out: a dormant solar weapon takes no hand and gives no Strike. `elsewhere` is owned and paid for but not on the character (a bellbot that walks beside its owner, TC p. 127; a mounted weapon taken out and left, TC p. 18): no Bulk, hands, slot, effects or Strikes, for it and everything in it.

Builder stages, in order. A later book adds data or effects to a stage, never a stage:

1. **Collect** owned items; merge granted copies; apply `grantedGear`; resolve each grade (`grantedGear`, else `ModifyItem.grade`, else the grant or entry, else the default above); add built-in parts. Stages 1 to 3 read `slots`, `built_in` and `traits` from the owned grade's lists where it has them, else from the item's (§2.2). For these lists a granted item's grade comes from the file or the grant, never from `ModifyItem.grade`; a bought item takes everything from the new grade.
2. **Place**, in rounds. Each round tries every unplaced item, granted ones first and then in file order. One whose host is placed and whose slot exists, accepts it and has room is placed and gets its **effective state** (one installed in another item takes its host's state, except that in a slot with `wield_hands` it is `wielded` when the file or the grant says it is deployed and its host is `held` or `wielded`, and `carried` otherwise; a stowed one counts as `carried`; one in a slot of the body other than `STORAGE` is always active: an augmentation `implanted`, a weapon `wielded` (TC p. 18), anything else `worn`). The slots and hands it grants then count; a `PASSIVE` `GrantSlot` counts in every state except `elsewhere`. An item refused in one round is tried again in the next, and the rounds stop when one places nothing. What is left is `bad-placement`: it counts as `carried`, with its Bulk but no effects, slots or Strikes. A container counts everything inside it, at any depth: an item has room only when every container above it still has room. This check uses each item's base Bulk as stowed (armor's +1, a container's light Bulk and the size it is made for included), before any `ModifyItem`, and each slot's capacity as §4 (Bulk) scales and counts it. It leaves out what an inner slot's `bulk_included` covers, and the contents of an inner slot whose printed `ignored_bulk` is its whole printed capacity (an extradimensional space), before size and `CONTAINER_IGNORED_BULK`; any other `ignored_bulk` only helps the character's own limits (PC p. 238). An entry on a `companion:` address, and everything in it, is `not-computed`: it gives the character no effects, Strikes or grenades and is left out of Bulk, hands and limits, but its price still counts as spent. Slots are the owned grade's list, else the item's, plus those that the grade tables and material add (S8), plus `GrantSlot`. Filters read **base** items. Then the loadout terms (§2.7) are evaluated, from states and base items.
3. **Effective item**: base stats and traits, with the owned grade's printed ones in their place → grade tables and material (S8) → `ModifyItem` effects in application order (granted entities first, then owned items by address), each matching the item as changed so far → configured weapon choices. Stages 4 and 5 read effective items.
4. **Activate**: the other effects. `PASSIVE` effects of bought and found items, and the `WHILE_*` effects of every owned item by state, feed the sheet's collectors (modifiers, notes, senses, languages, resistances, weaknesses, immunities, resources, speeds, and an item-training collector). Effects of granted entities whose `when` holds a loadout term apply here too, not in the graph. Nothing from this stage meets a prerequisite, predicate, "already trained" (BUILD-013) or redundancy (BUILD-014): "can't use it as a prerequisite" (TC p. 115). A shown rank is the higher of its training and item training. Grant, feat-slot and training effects that can't work here (a grant on an inventory item, a grant or choice behind a loadout term) are skipped with a `data` warning.
5. **Compute**: credits, hands, limits, AC, Strikes and area attacks, Bulk.

What an effect does decides its stage, whoever carries it:

| Effect                                                            | Stage     | Its `when` may read                            |
| ----------------------------------------------------------------- | --------- | ---------------------------------------------- |
| Other `PASSIVE` effects of granted entities, with no loadout term | the graph | the graph, as today                            |
| `ModifyItem.grade`                                                | 1         | the graph                                      |
| `SetSize`, and `PASSIVE` `GrantHands` of granted entities         | the graph | the graph; `SetSize` is never on a bought item |
| `GrantSlot`, and every other `GrantHands`                         | 2         | the graph, size included                       |
| Other `ModifyItem`                                                | 3         | the graph and every loadout term               |
| Everything else                                                   | 4         | the graph and every loadout term               |

A `when` that reads a loadout term its stage doesn't know yet is a `data` problem and the effect is skipped. Play-state and attack terms are allowed: in stages 3 and 4 they make the effect situational (BUILD-020), and in stages 1 and 2 the effect doesn't apply and leaves a note. A `ModifyItem` with `grade` can't match on a host (`host`, `level_at_most_host`, `grade_at_most_host`, `has_installed_ids`). Free hands are the total less the hands used by each item's base `hands` and traits, its `weapon_config` traits and its slot's `occupant_traits`, where an unarmed attack uses none whatever its `hands`; a `ModifyItem` can't add or remove free-hand, compact or retractable. So the count in stage 2 and the one shown in stage 5 are the same.

Granted items stay graph entities: `PASSIVE` effects and choice sets go through the graph and `choices` as today. The exception is an owned item that the file replaces (`grantedGear.item`), whose grade in the file or the grant selects a variant with its own `effects`, or that is `elsewhere` or on a `companion:` address, itself or through the items it is placed in. The graph reads all of that from the file and the grants alone. `ModifyItem.grade` changes a granted item's statistics, never which `effects`, `slots`, `built_in` or `traits` it has: those come from the grade in the file or the grant. For an item of the exception the graph skips the original's effects and choice sets, and the replacement's or variant's effects apply in stage 4 like a bought item's. A choice of theirs is answered by the grant's or part's preset when the item is still the same one (a pick for it is `illegal-pick`, as in BUILD-017), else by the `grantedGear` entry, else by the pick stored in the file's `choices` for the same choice id of the same item. For these items a stored pick nothing uses is kept without a problem. The progression's `unarmed_attack_ids` are granted by the graph with the progression. An inventory entry's `ChoiceSet`s are answered by the entry's `choices` under the BUILD-016/017 filters; each entry has its own owner key (its address as `via`), so two copies never share picks. Graph-time reads of owned entries (`ChoiceFilter.owned` and picks of it) use the file and base items only, so the graph never waits on a stage.

## 2. sf2e-schema v0.10.0 (additive, minor)

Requirements are MODEL-051 onward. No new field holds book text, so none is a `TextBlock`. Every addition carries `rules` annotations or a `modelling_choice` (MODEL-033; one with a rules effect ends `(RULING-NNN)`). `docs/model.md` tables and the closure requirements (MODEL-001, MODEL-018) are updated, including the trait lists and local ids below.

### 2.1 Matching

Lists inside a match are any-of; the fields of one match combine as "and"; an unset field matches anything. A repeated match field is any-of, which is how armor of any kind or a weapon with parry is written. A trait matches by name, or by name and value as printed (the skill in `professional`, GA pp. 24, 67).

- **`WeaponMatch`**: `categories`, `include_unarmed` (valid only with `categories` empty), `traits` + `traits_match`, `range` (melee/ranged, judged per Strike: a thrown Strike is ranged), `hands` (0 = any), `group_ids`, `damage_type_ids` (GG p. 157; TC p. 108), `item_ids`, `from_choice` (a choice of the entity holding the effect; item picks match by item, owned picks by address; not inside `ChoiceFilter`). Empty `categories` means every weapon but not unarmed attacks (PC p. 253). Unarmed attacks are recognised by category, not trait (PC pp. 68, 78 print none).
- **`ArmorMatch`**: `categories`, `traits` + `traits_match`, `item_ids`, `removable` (bool: true matches only armor without `exclusive`, §2.2). A match without categories also matches a flight suit, so an effect that needs armor worn lists light, medium and heavy, and its `GEAR` term also names the worn state (RULING-042).
- **`ItemMatch`**: `kinds` (weapon, armor, shield, augmentation, upgrade, container, other), `installs_on` (the kinds of host an upgrade's `install_host` names, so an armor upgrade can be told from a weapon upgrade, PC p. 43), `weapon`, `armor` (both repeated: any one match is enough, and only an item with those stats can match), `traits` + `traits_match`, `item_ids`, `grades`, `max_level`, `min_bulk`, `max_bulk`, `max_price` (GA p. 179), `level_at_most_character` (GG p. 156), `level_at_most_host` (TC p. 88), `grade_at_most_host` (AS p. 121; no match when the item or its host has no grade), `has_installed_ids` (upgrades that need another upgrade), and `host`: the item this effect's own item is installed in (PC pp. 272, 276).
- `Selector.weapon` for `WEAPON_PROFICIENCY`, `STRIKE_ATTACK` and `STRIKE_DAMAGE` (with a `host` flag on `WeaponMatch`, as on `ItemMatch`), and `Selector.armor` for `ARMOR_PROFICIENCY`; each excludes `key`, and existing `key` meanings stay. "Trained in your shell" (GA p. 19; likewise pp. 15, 101, 194, 200) is an `ArmorMatch` by item.
- `SELECTOR_TARGET_UNARMED` with a modifier means both attack and damage of unarmed Strikes.
- Matching by `item_ids` also matches an item whose `base_item_id` is listed (§2.2).
- Every Bulk threshold (`min_bulk`, `max_bulk`, and a hand's `max_bulk`) compares the Bulk an item has at Small or Medium size, whatever size it is made for and without armor's +1 (§5).
- Where an item as a whole is matched (slots, hosts and picks), `ItemMatch.weapon` reads `range` from the weapon's printed type, so a mount for ranged weapons (AS p. 121) refuses a thrown melee weapon. Damage types, groups and traits match the base statistics or any mode, so a weapon that deals fire or cold takes upgrades for either (TC pp. 95, 108). A `ModifyItem` is matched for each Strike and mode: a trait for guns reaches a thrown analog weapon only when thrown (PC p. 132), and one for electricity only that mode (GG p. 157).

### 2.2 Items

- **`WeaponStats`**: `modes` (repeated `WeaponMode { id, label, damage, group_id, range, traits, area, when, magazine, expend }`, each field but the id and label optional and replacing the base value; modular weapons PC pp. 256, 264, TC p. 95; the solar flare's two attunements PC p. 140; turret arrays TC p. 38; a mode with `area` makes only that area attack unless `allow_area_strike` adds the Strike, which it doesn't when another mode already gives a Strike with the same damage (the frostmaw's, with its own range, TC p. 101); one whose `when` is false isn't there, and when none is left the base statistics apply, TC pp. 99–101), `area` (`AreaStats`), and `launches` (`{ items (ItemMatch), actions }`: the grenades a launcher fires, PC pp. 275, 281).
- **`AreaStats { shape: burst|cone|line, size, size_from_reach, save, actions }`**: for a cone or line, an unset size is the range increment (PC p. 255), and a burst must give `size` or `size_from_reach`; `save` is Reflex unless set to another save or none (flash and smoke grenades, PC pp. 280–281); damage is the weapon's and may be absent (AS p. 140); other effects of the save are a `Note`. A grenade is a simple weapon with `area`, range 70 and one action.
- **`ItemVariant`** (each grade at most once in `variants`) gains `weapon`, `armor`, `shield`, `bulk`, `effects`, `slots`, `built_in` and `traits`, each replacing the item's own when set, for equipment whose grades print their own statistics (PC p. 236: grenades p. 280, filtered rebreather p. 268, bipod p. 273, flashlight p. 240; SFS 1-08). Each `effects` list, the item's or a variant's, is its own scope for choice, toggle and effect ids. A choice id means the same choice in every variant of an item, so a preset or pick carries over when the grade changes (energy shielding's damage type, TC pp. 88, 90; a memory expansion's Lore, TC p. 115). A new pick replaces only the player's own, never a preset. `slots`, `built_in` and `traits` each replace the item's whole list: the null space chamber's capacity and the hardlight handwraps' upgrade slots (PC pp. 284–285), the undermounted launcher (PC p. 275) and the bellbot (TC p. 127). The same slot or part id in two grades is the same slot or part, so what is installed stays when the grade changes; an item whose slot the new grade lacks is `bad-placement`.
- **`ArmorStats.exclusive`** (bool) with `allowed_beside` (`ArmorMatch`, optional): `exclusive` is true for every armor that can't be removed, such as natural armor. It allows nothing beside it, or only what the match names, by item id ("You can wear a flight suit, but you can't wear other armor", PC p. 75; GA pp. 19, 101, 194, 197, 200; none: GA p. 15, AS p. 146).
- **`ShieldStats`**: `speed_penalty`, `cover_ac_bonus` (PC pp. 250–251). `hp` is unset when the entry prints no Hit Points, so there are none to track; being implanted doesn't decide it (PC p. 290 prints none, GA p. 39 prints 12).
- **`ItemBody`**: `slots`, `installs_into`, `install_host` (repeated `ItemMatch`), `exclusive_groups`, `upgrades_apply_to` (§2.3); `built_in`; `augmentation` (bool, PC p. 288); `implant_exemption` (§2.6); `light_when_not_worn` (PC p. 238); `unit_size` (items per purchase, PC p. 238); `base_item_id` and `base_grade` (a variant weapon is "always considered to have the same name" as its base, TC p. 94; see also AS pp. 128, 133–134, and p. 141 for `base_grade`); `strike_when` (`Predicate`: an unarmed attack usable only with a free hand or in some form, GG p. 164).
- **`BuiltIn { id, item_id, grade, presets }`**: a part that can't be removed and uses no slot: preinstalled upgrades (TC p. 88; with a preset choice, TC p. 90) and a battlement shield's weapon (TC p. 92). Parts can be improved through `grantedGear` (§3).
- `Price.not_for_sale` ("—", PC p. 234; 0 is free).
- **Trait values** the builder reads have a fixed form in `docs/model.md`: whole feet for thrown, volley and reach; `dN` for two-hand, deadly and fatal; a number for bulwark and hefty; a skill name for professional. Anything else a trait prints stays display text.

### 2.3 Slots

`ItemBody.slots`: repeated `Slot { id, kind, count, accepts (repeated ItemMatch), capacity_bulk, ignored_bulk, max_items, bulk_included, wield_hands, occupant_traits, stands_for }`. Ids are unique within the item's list and within each variant's; the same id in two of these lists is the same slot (§2.2).

| `SlotKind`                                               | Use                                                                                                                                                                                      |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UPGRADE`                                                | Armor and weapon upgrades (PC pp. 268, 272), installed shields (PC p. 251), installed weapons (TC p. 111). `upgrade_slots` on weapon and armor stats stays and means a slot of this kind |
| `CHARM`                                                  | One per host, no upgrade slot (SFS 1-01)                                                                                                                                                 |
| `WEAPON_MOUNT`                                           | A mounted weapon (TC pp. 18, 88; AS p. 121; GA p. 125)                                                                                                                                   |
| `SHIELD_MOUNT`                                           | A shield brace on armor (TC p. 88)                                                                                                                                                       |
| `STORAGE`                                                | Containers (PC p. 238), body compartments (PC pp. 44, 80–81; GA pp. 77, 89, 95), custom rigs (TC p. 36)                                                                                  |
| `POTENCY_CRYSTAL`, `STRIKING_CRYSTAL`, `ORBITAL_CRYSTAL` | Solarian crystals (PC p. 276); the orbital slots belong to the potency crystal                                                                                                           |
| `STONE`                                                  | An aeon stone or spell gem (TC p. 88)                                                                                                                                                    |

- An item has one `CHARM` slot when the charm's `install_host` matches it, so no data lists charm slots. An item without `install_host` (a `custom` charm) fits any host.
- `stands_for` (an item kind): a body slot that takes what that kind of host takes ("Your body has one armor upgrade slot", PC p. 43). `install_host` is then checked against that kind alone, and a match that asks for more than a kind fails.
- `installs_into` (repeated `SlotKind`) is required of an item going into any kind except `STORAGE`, `WEAPON_MOUNT` and `SHIELD_MOUNT`, where only the slot's `accepts` decides; sf2e-data checks this (DATA-015), not the schema. `install_host` limits the host from the installed side (PC pp. 250, 268, 272; TC pp. 107–111; "a weapon or solarian weapon potency crystal", SFS 1-01 p. 15). It is checked against the host itself. Only a host that has `upgrades_apply_to` and no weapon, armor or shield stats is checked by the items that names instead: a turret's custom rig checks the turret (TC p. 38). For this check an unarmed attack, as with handwraps, counts as a melee weapon of the brawling group with light Bulk (PC p. 284), so a `WeaponMatch` in `install_host` needs neither a category nor `include_unarmed`, and one for ranged weapons never matches it, even when the attack is ranged. Its damage types and traits are its own, and `hands` reads the hands its entry prints (1 for a fist, PC p. 264), although wielding it takes none. Any other item is checked as itself. `install_host` and `accepts` read the base item, before any `ModifyItem`.
- `exclusive_groups` (strings): a host holds one item per group (a sight or a grip, PC p. 272; a silencer or a loudener, PC pp. 273–274; one installed weapon, TC p. 111).
- `wield_hands` (default 0): hands the mounted weapon needs while the host is held, when deployed (briefcase 1, AS p. 121; SRO mount and weaponized armor 0). It is for slots in items: a body slot leaves it unset, since its weapon is always wielded (TC p. 18).
- `occupant_traits`: what the slot adds (free-hand, installed; TC p. 88).
- **`upgrades_apply_to`** (repeated `WeaponMatch`): upgrades in this item also affect each item that any of the matches fits: handwraps and every unarmed attack (PC p. 284), twin fans sharing slots (TC p. 97), a turret whose slots are on the custom rig (TC p. 38).
- Shields take no armor or weapon upgrades (PC p. 250; §6 conflict 1). The schema rejects a shield with an `UPGRADE` slot, its own or a variant's, and `upgrade_slots` above 0 in the weapon or armor stats of an item with a shield or of its variants; sf2e-data rejects a `GrantSlot` that adds one to a shield (DATA-015).

### 2.4 Grants

- **`GrantEntity`** of an item gains `state`, `grade`, `invested`, `place` (`body` or the id of any item the character is granted, the first in application order when several have it, with an optional slot id; beside it, an unset `state` is the place's, and a set one may only be `wielded` or `carried`, which says whether an item in a slot with `wield_hands` is deployed: the schema rejects the others), `separate`, `implant_exempt`, `charge` (`FREE` by default; `FREE_FIRST_INSTANCE`: only the first instance is free, up to item level 1, Augmented Body PC p. 216), and `weapon_config`. A feat that makes an item of its own (a scrap shield, AS pp. 147–148) grants its own entity with `base_item_id`, so a later feat changes that one and not a bought copy.
- **`WeaponConfig`**: `damage_type_choice`, `group_choice`, `traits_choice` (choice ids local to the granting entity). Solar weapon (PC p. 141): damage type and group are choices, traits an option list with budget 2 (reach and two-hand d10 cost 2). Solar flare (PC p. 140): one item with two modes, `hands` 0, Strength to damage through a `Modifier`.
- **`ChoiceFilter`**: `item` (`ItemMatch`), `owned` (the choice picks owned inventory entries: GG p. 156; a rule that picks a kind of weapon is an item pick, read by `from_choice`, GA pp. 58, 182), `min_rank` (weapons or armor the character already has at that rank, AS p. 139). **`ChoiceOption.trait`** (`Trait`) for trait lists.
- **`GrantSlot`**: a `Slot` and a target: `BODY`, `WORN_ARMOR` (the armor that counts for AC; GG p. 114), or `items` (`ItemMatch`: "your armor and weapons each gain an additional upgrade slot", GMC p. 83; a granted rig or shell, TC p. 40, GA p. 102). A slot with the id of an earlier one on the same target replaces it, so a feat can enlarge a compartment (PC p. 81; GA pp. 53, 160–161).

### 2.5 `ModifyItem`

One effect for every rule that changes another item. `items` (`ItemMatch`) picks the targets. Operations:

| Field                                                                                                          | Examples                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `remove_traits`, then `add_traits` (a present trait keeps its value), `traits_choice`                          | PC pp. 72, 76, 129, 268; GA pp. 40, 58, 102, 124, 166, 182; GG pp. 114, 142, 143, 172; AS pp. 139, 153                                                  |
| `die` or `die_steps`, `dice`, `damage_type_id`, `group_id`, `range_bonus`                                      | GA pp. 40, 51, 124, 160; GG p. 172; one step, TC p. 69                                                                                                  |
| `extra_damage` (repeated `{ dice, die, value (Expr), damage_type_id, persistent }`)                            | Photon solar weapon PC p. 141; upgrade dice PC pp. 272–274; GG p. 158; AS p. 155; persistent, GA pp. 118, 130                                           |
| `armor` (`category`, `ac_bonus_increase`, `dex_cap`, `check_penalty`, `speed_penalty`, `strength_requirement`) | GA pp. 16, 102, 197; Plated Vesk from 5th level, gated by `when`, PC p. 75                                                                              |
| `shield` (`cover_ac_bonus`)                                                                                    | GA p. 171                                                                                                                                               |
| `bulk`, `grade`                                                                                                | GA p. 197; AS p. 148                                                                                                                                    |
| `ignore_kickback_penalty`                                                                                      | Bipod PC p. 272; AS p. 154                                                                                                                              |
| `allow_area_strike`, `full_range_auto_fire`                                                                    | Primary Target; Action Hero, PC p. 152                                                                                                                  |
| `area` (`AreaStats`): one area attack beside the Strike of each mode it matches, named by the effect           | Whirling Swipe, Close Quarters, PC pp. 153, 155. On a launcher, each grenade gets a second attack with this shape and size: fireburst chamber PC p. 273 |
| `strike_when`                                                                                                  | An attack granted for one form only, GG p. 131                                                                                                          |

On a launcher only the `shape` and `size` of `area` are read: the save and damage stay the grenade's and the actions the launcher's (RULING-035). A cone or line starts from the character and has its `size` in place of the launcher's range; a burst is placed within that range.

`ac_bonus_increase` is added to the armor's item bonus after the grade's increase, and several add up; `range_bonus` adds up too. The other members of `armor`, `dice` and `cover_ac_bonus` replace, and the last in application order wins. However many `die_steps` apply to a weapon, its die goes up one step at most, and never past d12 (PC p. 254); `die` replaces the die and isn't limited (GA p. 51). Armor Ace (PC p. 76) is two effects: bulwark armor has its value set to 4, then `removable` armor gains bulwark. Both matches list light, medium and heavy. So neither Plated Vesk scales nor a flight suit gains it (§5). Data note for S7c: Close Quarters grants Whirling Swipe, and only Whirling Swipe carries `area`, since it is the level-1 feat that makes the attack and the one that uses reach (PC pp. 153, 155, FAQ). A `ModifyItem` whose `when` reads play state is situational: its extra damage shows as a situational line, and its other numbers and its traits as a note that names the effect and gives the amounts (the solar weapon's fire damage applies only while photon-attuned, PC p. 141).

### 2.6 Character effects

- **`WeaponFamiliarity`** (`repeated WeaponMatch`) and **`ArmorFamiliarity`** (`repeated ArmorMatch`): for proficiency only, one category lower (PC pp. 51, 52, 56, 69, 76, 89; armor AS p. 139).
- **`MirrorProficiency`** (`from`, `to` selectors, `min_rank`, `class_features_only`): `to` is at least the rank of `from` once `from` reaches `min_rank` (GA pp. 197, 208; Galaxy Guide errata to p. 114; TC pp. 53–54). Mirrors read direct trainings only, never each other.
- **`GrantHands`** (`add`, which may be negative, or `set`; `max_bulk`; `hold_only`) and **`AncestryBody.hands`** (optional, unset = 2, 0 allowed): PC pp. 48, 70, 72; GA pp. 10, 47, 51, 69, 90, 102, 111, 133, 135, 159, 193 (hold light items only), 204, 217; GG pp. 132, 141 (wield 1 Bulk or less), 143; TC pp. 13, 18, 28, 114.
- **`SetSize`** (an absolute `size`, or `steps` with a `limit`): PC pp. 47, 48, 64; GA pp. 35, 43, 77, 79, 95, 105, 122, 158, 206, 217 (relative); GG p. 146; AS p. 152; TC pp. 12–13. The last in application order wins; a relative step counts from the ancestry's size, and a `limit` already passed by that size changes nothing (§5).
- **`ArmorStrength`**: `penalty_alternatives` (attributes that also meet the threshold for penalties and ponderous), `bonus` ("treat your Strength modifier as 2 higher", TC p. 27), `reduce_worn_bulk` with its condition that Strength itself (with `bonus`) meets the threshold (PC p. 153).
- **Implant limit**: `ProgressionBody.implant_limit` (4, PC p. 288), `AUGMENTATION_LIMIT` modifiers (GA pp. 30, 124; GG p. 149; TC pp. 18, 23, 25, 27, 64), and exemptions: on the grant (`implant_exempt`: PC pp. 52, 216; GA pp. 51, 52, 170, 175–176; GG p. 156; TC pp. 27, 28), or on the item as `implant_exemption { when, copies, grades }` (apex, moodskin, prosthetic limb and hearing aid PC pp. 288, 290, 292; cosmetic TC p. 114; one memory expansion with a datajack TC p. 115; the commercial necrolung only, TC p. 121). `ProgressionBody.invested_limit` (10, PC p. 282).
- **`ProgressionBody.unarmed_attack_ids`**: the fist (PC p. 264).
- **`VariantBody.removes_item_bonuses`** (GMC p. 83).
- **Selector targets**: `STARTING_WEALTH` (PC p. 216), `BULK_LIMIT` with keys `encumbered` and `maximum` (PC pp. 153, 221, 270; GA pp. 116, 124, 196; GG p. 137; AS p. 154), `CONTAINER_IGNORED_BULK` (TC p. 85), `AUGMENTATION_LIMIT`, and `AREA_DC` with a `weapon` match (+1 with a backswing or sweep weapon, PC p. 155).

### 2.7 Loadout terms

- **`TERM_KIND_GEAR`** (`Term.items` `ItemMatch`, `Term.states`, `choice_id` for an owned pick): some owned item matches in one of the states. Wielding the decorated weapon (GG p. 156), wielding something of 2 Bulk or more (GG p. 137), having a datajack (TC p. 115).
- **`REF_KIND_FREE_HANDS`** (GA p. 166) and **`REF_KIND_HANDS`** (prerequisite "three or more hands", GA pp. 9–10). Hands from the graph are known to prerequisites; free hands are a loadout value.
- `ARMOR_CATEGORY` outside an attack reads the category of the armor that counts for AC, and unarmored when none does (GG p. 132).
- **`TERM_KIND_SIZE`** (storage that scales with size, GG p. 132). Size comes from the graph alone, so this is a graph term: prerequisites and passive effects can read it (GA pp. 9–10). As in BUILD-020, a passive effect reads the size and hands from before its own place in the order; prerequisites and later stages read the final ones.
- **`ACTIVATION_WHILE_HELD`**: held or wielded (GA p. 96).
- **`WHILE_EQUIPPED` narrowed by `when`** (RULING-021): for any other state, a `GEAR` term names the item itself in `item_ids`, the effect's grade in `grades` if the item has grades, and the state. An armor upgrade's effect needs the upgrade `worn`: it takes its armor's state, and one in a body slot that stands for armor is `worn` with no host (PC pp. 43, 268).
- `REF_KIND_WEAPON_DICE` (per attack; GA pp. 59, 218), `REF_KIND_TRACKING` (GG p. 156) and `REF_KIND_RESILIENCE` (AS p. 139); the last two are 0 at the lowest grade and come with S8 otherwise. `Ref.choice_id` names a `ChoiceSet` of the same entity, and a `TRACKING` ref reads the weapon picked there; unset, it reads the attack's weapon, so a tracking ref outside an attack needs it.
- In a prerequisite, the GEAR, ARMOR_CATEGORY and free-hands reads are situational: the pick stands, flagged unverified (RULING-060; GA p. 74).

`WeaponMatch.rarity`, named on #142, is not added: the only rule cited for it (GA p. 8) grants access, which is not modelled, and rarity-limited picks (GA p. 9) use `ChoiceFilter.rarity`. Structured trait values, also named there, are covered by `built_in`, `modes` and the value forms of §2.2.

### 2.8 Release

Matches, slots and area stats go in a file that imports neither `effect.proto` nor `item.proto`, since each of those now needs them and an item variant holds effects.

Fixtures (an item bundle beside `l1-caster`), `buf lint`, `buf breaking` against v0.9.0, release v0.10.0. The schema test `selectorProblems` accepts `weapon` or `armor` in place of `key`.

**sf2e-data** follows: pin v0.10.0; `tools/presence.ts` lists the new required fields (DATA-020); `tools/refs.ts` collects the new entity-id keys (DATA-011), reads `trait` as a message as well as a string, and reads the item id in `GrantEntity.place`; DATA-013 covers the new choice references (`from_choice`, the `*_choice` fields, `Term.choice_id`, `Ref.choice_id`); DATA-003 accepts `weapon` or `armor` for `key`; DATA-015 checks slot and grant conventions, `installs_into` and that no `GrantSlot` gives a shield an upgrade slot (§2.3); both check each variant's `effects` as a scope of its own, which `entityLocalErrors` doesn't visit today.

Both schema steps land in one PR. From its merge until each pin PR lands, the delta builds of both telescope (its schema-range and closure tests) and sf2e-data fail and their delta sites stay as they were; the semver channels are unaffected. Both pin PRs land straight after the release.

## 3. Character file format 3 (`@telescope/character`)

New optional keys `inventory`, `grantedGear`, `credits` and `hands`. In memory all four keys are always present: the lists empty when the document has none (as `details` and `history`, CHAR-010), `hands` as `number | undefined`. So `recordChanges` and `trimHistory`, which rebuild the file key by key (`history.ts` `fields()`), can't drop one without a type error; a round-trip test with every format 3 key set covers both.

**`inventory`** entries, keys in this order: `id`, `item` or `custom`, `quantity`, `state`, `invested`, `in`, `slot`, `grade`, `size`, `material`, `shoddy`, `acquired`, `choices`.

- `id`: a slug, unique, never `body`, `none`, `granted` or `companion`.
- `item`: an entity id; or `custom: { name, bulk?, price?, installsInto?, note? }` for things not in the data (chronicle items, vehicles). `bulk` is a number or `L`; `price` is credits, absent = 0; `installsInto` lists slot kinds as slugs (`weapon-mount`); the reader checks the form and the builder judges the kind, so a kind added later is no format change.
- `quantity` 1–10,000 (default 1), in purchase units.
- `state`: one of the six of §1, the loadout the sheet shows. It is required without `in` and optional beside it, where an absent one means the state the place gives, so an augmentation in the body is `implanted`. Beside `in` it may only be `wielded` or `carried`, which says whether an item in a slot with `wield_hands` is deployed (AS p. 121); in any other slot the place gives the state, as for a grant (§1, §2.4). Another state beside `in` is the builder's `bad-state`. `in: none` counts as no `in`, so it needs a `state`.
- `invested`: independent of state (a held, invested item, SFS 1-06).
- `in`: an inventory id, a granted or built-in address, `body`, or `companion:<id>`. `slot`: required when the owner has more than one slot that accepts the entry.
- `grade`: an `ItemGrade` name in lower case. `size`: `tiny` … `gargantuan`, the creature size it is made for (PC p. 235), default the character's. A granted item is made for the character, and a built-in part for the size of its host.
- `material`: `{ id, grade }`, an entity id and `low`, `standard` or `high` (PC p. 278; GMC p. 61). `shoddy`: bool (PC p. 237).
- `acquired`: `bought` (default) or `found`.
- `choices`: install-time picks, a list in exactly the form, checks and order of the file's own `choices` (CHAR-003, CHAR-004, CHAR-010). For the item's own choices, `slot` is `<item id>/<choice id>` and `level` is 0. A choice opened by something the item grants (a feat from an augmentation, TC p. 118) is a further entry whose `via` is the key of the entry that opened it, or absent when a fixed grant did. Until the builder supports such grants, those entries are `orphaned-pick`.

**`grantedGear`** entries: what the player did to an item a rule gives them: `{ of, state?, invested?, in?, slot?, item?, grade?, material?, acquired?, choices? }`.

- `of`: a granted or built-in address, unique in the list. Values follow `inventory`'s rules; an absent key keeps the grant's value. `in: none` takes the item out of its slot, so a starting weapon can leave its mount and be wielded while another takes its place (TC p. 18). Without a `state`, an item taken out is `carried`, and one that the file puts in a slot takes its place's state.
- `choices`: the picks of the replacement named by `item`, or of the variant named by `grade` (PC pp. 216, 288; GG p. 156; TC pp. 114–115), as in `inventory`.
- `item` or `grade` records an upgrade: "paying the difference in credits" (TC p. 27; likewise PC p. 216; TC pp. 38, 54, 88, 92; GA pp. 39, 170; AS p. 146). It costs the new price minus the granted item's, at least 0; `acquired: found` makes it free (Body Art, GG p. 156). The item keeps its address, so what is installed in it stays when the new item or grade has a slot with the same id, and is `bad-placement` otherwise.
- `state` records loadout: a clan weapon put away (GA pp. 57, 81), a trinket held (GA p. 96), a scrap shield set down (AS p. 147), a custom rig worn or held (TC p. 36), a dormant solar weapon.

**`credits`**: a list of `{ amount, note }` (integers, negative allowed) for credits earned, spent or gained by selling (PC p. 234; GMC p. 61) outside the inventory. **`hands`**: an integer 0–20 that replaces the computed count for a character who differs from their ancestry (GMC p. 22).

Other rules:

- New pick form `{ owned: <inventory id> }`. Formats 1 and 2 still reject it: `PICK_KINDS` becomes per format.
- The reader checks shape only. A reference to a missing entry or address is a builder problem (`orphaned-pick`, `bad-placement`), so deleting gear never makes a file unreadable. `companion:` addresses are read now and reported as not computed until companions exist.
- The 2 → 3 step adds nothing. `toDocument` writes `inventory`, `grantedGear`, `credits`, `hands` after `choices` and before `history`. `newCharacter` creates empty lists; `recordChanges` records no gear changes.
- Saving never trims gear: `trimHistory` still drops only history, and a file over 896 KiB without history fails with STORE-004's existing error. An entry is about 100 bytes, so the limits allow thousands.
- Amended: CHAR-001, 003, 004, 009, 010, 011, 012; new rules from CHAR-013. `character.md`'s "never stores items" text is replaced, and its rule against per-day choices gets one exception: a pick that decides which gear the character has now, or which gear an effect applies to (a scrap shield's kind, AS p. 147; the weapon for Nonlethal Force, AS p. 139), is stored, as the loadout is. `apps/web` fixtures and tests (`character-fixtures.ts`, `character-yaml.test.ts`, `character-store.test.ts`) move in the same PR.

Waived, with the workaround: archaic gear converted under an optional rule (GMC p. 252) is a `custom` entry, which gives no Strike, AC or slots until a later card models the conversion as an item placed in the weapon, armor or shield, for gear that is in the data; a pick in an owned choice can't single out one of a stack, so the player splits the entry.

## 4. Builder (`@telescope/builder`)

`build(file, ruleset)` reads the gear from the file. `BuildOptions` and `EquipState` go, and `equipmentSources` becomes §1's stages.

New problem kinds (warnings): `over-budget`, `not-for-sale`, `bad-placement`, `bad-state`, `too-many-hands`, `too-many-implants`, `too-many-invested`, `two-armors`, `not-computed`, `item-bonus-removed`, `encumbered`, `over-maximum`, `custom-item`. `orphaned-pick` also covers a `grantedGear.of` that names nothing.

**Output.** `Build` gains `items`: for each owned item its address, entity or custom name, origin, effective state, grade, slots with occupants, and open item choices with options. A breakdown line from an item's own statistics, with no effect behind it (an armor's item bonus, a check penalty, shoddy, kickback, volley), has the item's entity id as `source` and `item:<statistic>` as `effectId`; effect ids never contain a colon. The sheet gains `wealth`, `bulk`, `hands`, `limits`, `strikes` and `areaAttacks`.

**Placement.** Kind, `accepts`, `install_host`, count, capacity, `max_items`, `exclusive_groups`, no cycles; else `bad-placement`. When S8's grade or material stats could change the host's slot count, an item too many is `not-computed` instead. `implanted` on a non-augmentation is `bad-state`; so is wearing Large or larger armor, or wielding a Huge or larger weapon, as a Small or Medium character, and so is a Tiny, Huge or Gargantuan character wearing or wielding gear made for another size (PC p. 235). `bad-state` is a warning: the item keeps its Strike or AC. A Large weapon wielded by a Small or Medium character gets its Strike and a note that it makes the wielder clumsy 1.

**Hands.** Total = `hands` in the file, else the ancestry's and `GrantHands`. Used = each wielded item's hands, plus one for each held item ("Most items that require two hands can be carried in only one hand", PC p. 238). Unarmed attacks (whatever `hands` their entry gives), items with `hands` 0, free-hand weapons, shields with compact or retractable (PC p. 251) and installed items use none; a solar weapon without free-hand uses one; a mounted weapon whose state is `wielded` uses its slot's `wield_hands`. Restricted hands are filled first with what they can take. `too-many-hands`: used > total, or wielded > 2, the active pair (PC p. 254 and FAQ); unarmed attacks don't count as wielded here. A free-hand weapon has a note that its hand must be empty and takes only one such weapon (PC p. 256).

**Credits** (PC pp. 23, 233–237). Budget = starting wealth + `STARTING_WEALTH` modifiers + Σ `credits`. Spent = Σ bought entries × price × quantity + charged grants + upgrades of granted gear. The price is the grade variant's when set; Huge ×4, Gargantuan ×8; shoddy half, rounded down. `wealth { budget, spent, left }`; UPB listed, not budgeted.

**AC** (PC pp. 25, 245, 395–396). One armor counts: a granted one that can't be removed, else the first worn. A second is `two-armors` unless `allowed_beside` matches it, and then it adds only its traits and effects. AC = 10 + min(Dexterity, cap) + the best armor training matching the armor (unarmored defense when none) + the armor's item bonus, with every `ac_bonus_increase`, + modifiers. Worn armor in the unarmored category, such as a flight suit, uses unarmored defense training (PC p. 245) and its own statistics. `UNARMORED` modifiers apply when no armor counts for AC, or when the one that counts is in the unarmored category (§5); a flight suit over a Plated Vesk's scales leaves the character armored.

- Threshold met (Strength with `bonus`, or a `penalty_alternatives` attribute): no check penalty, and the Speed penalty is 5 feet less.
- Worn armor's own check penalty, Speed penalty, traits such as ponderous and installed upgrades always apply, whatever its category (rescue suit and Drifter's jacket, TC p. 90; RULING-042).
- Check penalty: untyped, on Strength and Dexterity skills, with a note for attack-trait actions; flexible exempts Acrobatics and Athletics, noisy keeps Stealth. Speed penalty: every Speed, minimum 5 feet.
- Ponderous: −1 item penalty to initiative, or the check penalty if worse while the threshold isn't met (RULING-017). Bulwark: a situational Reflex line worth the trait's value (3 when unset) minus Dexterity.
- Shields: a situational AC line for a shield held, wielded, implanted (dermal plating, PC p. 290), granted with `hands` 0, or installed in worn armor or in a body slot that stands for armor (PC p. 43), and the Take Cover line. Its Speed penalty applies while it is held or wielded, raised or not (PC p. 250); Strength doesn't reduce it, since shields print no threshold (PC pp. 245, 251). A retractable shield that is itself `worn`, not installed, is retracted and gives no line. One installed in a parry weapon has the line with the note that only the parry action raises it (PC p. 250). Hefty and compact conditions are notes.
- Shoddy armor: −2 item penalty to AC, and a check penalty worse by 2 (PC p. 237).

**Proficiency.** `WEAPON_PROFICIENCY` and `ARMOR_PROFICIENCY` grants become match-keyed trainings `{ match, rank, source, order }` (a `key` is converted); skills, saves, Perception and class DC keep string keys. A rank is the highest training that matches at the effective category: one step lower under familiarity, or under `professional` capped at that skill's rank, never both; then mirrors. `PROFICIENCY_AT_LEAST` on weapons or armor: a term sets only categories or item ids (else `data`, false). A term with categories is covered by a training that sets nothing else and covers every value. A term with item ids ("if you're trained with this weapon", TC p. 101) reads the character's rank with each item, worked out as for its Strike, so training in guns counts for a gun. Activation predicates read only trainings before their `order` (BUILD-020).

**Attacks.** An item can attack when it is wielded; a ready unarmed attack (including implanted ones) whose `strike_when` isn't false; a granted weapon that is out; a mounted or installed weapon whose host is the body (TC p. 18; GA p. 125), worn or wielded but not only held (TC p. 111), except that one in a slot with `wield_hands` attacks only when its own state is `wielded` (AS p. 121); or a built-in weapon whose host is wielded. Something in a `STORAGE` slot never can. A shield's own `weapon` stats are its bash (PC pp. 250, 264). Each mode gives its own attacks.

- `Strike { item, itemId, modeId?, name, kind: melee|ranged|thrown, attack: Stat, damage: { dice, die, twoHandDie?, typeId, bonus: Stat, extra[] }, map, traits, rangeIncrement?, situational, notes }`. A melee weapon or mode with thrown also gives a thrown Strike; a ranged weapon with thrown gives only that one, with its own range increment and Strength to damage (PC p. 258).
- Attack = attribute + proficiency + `STRIKE_ATTACK`, `UNARMED` and fan-out modifiers. Melee uses Strength, or Dexterity with finesse when higher; ranged uses Dexterity, or Strength with brutal (AC p. 214). Shoddy −2.
- Damage = Strength for melee and thrown, plus `STRIKE_DAMAGE` and `UNARMED` modifiers, plus `extra` parts of their own types. Kickback: +1 damage, and −2 circumstance to attack below Strength +2 unless ignored. Volley: a situational −2. Agile: −4/−8.
- `AreaAttack { item, itemId, with?, from?, modeId?, name, action: area|auto, actions, save?, dc?: Stat, shape, size, range?, damage?, traits, notes }`: the save of `AreaStats` (a basic Reflex save by default) against class DC + tracking + `AREA_DC` modifiers, no attack roll (PC pp. 255, 410); shoddy −2 (PC p. 237). Weapons whose own stats have `area`, grenades included, have only this, unless `allow_area_strike` adds the Strike (§2.2 has the one exception). An `area` from `ModifyItem` comes beside the Strike of each matched mode, with that mode's damage, and a thrown Strike gives none beside its melee one; `from` is the entity that gives it, and with `size_from_reach` its burst is the weapon's reach when it has the trait, 10 feet when the trait has no value, and 5 feet without the trait (PC pp. 155, 258). Automatic weapons have both, with a cone of half the range increment, or all of it with `full_range_auto_fire`.
- A launcher gives one `AreaAttack` for each owned grenade that its `launches` matches and that isn't `elsewhere`: save, shape, size, damage and traits from the grenade (`with`), range, tracking and actions from the launcher (PC pp. 275, 281). An `area` from `ModifyItem` adds a second one per grenade, beside the normal one, with its own shape and size and with `from` (PC p. 273); everything else is as in the normal one, except that a cone or line starts from the character and has its `size` in place of the launcher's range. A burst is placed within that range. A weapon with `launches` gives no Strike or area attack without a grenade, only a note.
- Area damage adds no attribute, for a melee weapon either (PC p. 410; §5); kickback's +1 applies.
- Predicates: an attack evaluates each source's `when` again with its item and mode in context, so item, group and category terms are true or false there. Everywhere else they stay situational (BUILD-020).

**Bulk** (PC pp. 234–235, 238, 245). Carried = Σ owned items, less what each slot's `ignored_bulk` and `bulk_included` cover; quantity × `unit_size`; ten light items make 1, and every fraction rounds down (PC p. 391). Armor not worn is +1 (light becomes 1). An item or `custom` entry with no Bulk set is negligible. An unarmed attack, an implanted augmentation or armor that can't be removed is part of the body, so when its Bulk is negligible it counts nothing for any size (§5). `reduce_worn_bulk`, when the Strength modifier with `bonus` meets the threshold (another attribute doesn't count, §5), takes 1 off armor of more than 1 Bulk, before its Bulk changes for size, and leaves lighter armor alone. Limits: encumbered 5 + Strength, maximum 10 + Strength, plus `BULK_LIMIT`.

Size follows the two tables on PC p. 235, in three steps:

1. **The item, by the size it is made for** (after armor's +1). A result of 1 or more is rounded down, for each item before quantity, so 3 Bulk made for Tiny is 1:

   | Made for        | Numeric Bulk              | Light becomes | Negligible becomes |
   | --------------- | ------------------------- | ------------- | ------------------ |
   | Tiny            | × ½; below 1, it is light | negligible    | negligible         |
   | Small or Medium | as printed                | light         | negligible         |
   | Large           | × 2                       | 1             | light              |
   | Huge            | × 4                       | 2             | 1                  |
   | Gargantuan      | × 8                       | 4             | 2                  |

2. **How the character counts it, by their own size:**

   | Character       | Both limits | Counts as light  | Counts as negligible |
   | --------------- | ----------- | ---------------- | -------------------- |
   | Tiny            | × ½         | negligible items | nothing              |
   | Small or Medium | × 1         | light items      | negligible items     |
   | Large           | × 2         | up to 1          | light or less        |
   | Huge            | × 4         | over 1, up to 2  | up to 1              |
   | Gargantuan      | × 8         | over 2, up to 4  | up to 2              |

   Anything heavier counts in full. The table gives no class for a light item a Tiny character carries: it counts ½ (§5).

3. **Compare.** The limits are multiplied with `BULK_LIMIT` included, then rounded down. Everything carried is added up exactly, a light item as a tenth and a Tiny character's halves as halves, and then the total is rounded down.

A container's `capacity_bulk` is multiplied like the limits, by the size the container is made for, and its contents count toward it as a creature of that size counts them, rounded down in the same way. Its `ignored_bulk` is against the character's limits (PC p. 238), so `CONTAINER_IGNORED_BULK` is added, the character's size multiplies the sum, and the result is rounded down. A slot whose printed `ignored_bulk` is its whole printed capacity ignores everything in it. A slot in the body keeps its printed values, and its contents count as the character counts them.

**Limits.** Implanted augmentations not exempt against `implant_limit` + `AUGMENTATION_LIMIT`; invested items against `invested_limit`.

**Variants.** With an active `removes_item_bonuses` variant, any applied or situational item bonus other than armor's AC gives one `item-bonus-removed` warning and an unreliable sheet.

**Choices with no legal option** (Golarion Survivor PC p. 51 and Unconventional Weaponry PC pp. 52, 69 need archaic or uncommon weapons the data may lack) are listed with no options and count as complete, so they never hold a character open. A choice with no options because it waits on another choice (`matches_choice`) stays incomplete.

**Not computed, by decision:** an improvised weapon (a `custom` entry with a note, PC p. 253); thought's option to ignore a weapon's traits and breakdown's light Bulk (notes, PC pp. 255, 258); the 2 Bulk of tools that can be worn (PC p. 238); an action that a feat or item only makes faster or cheaper.

Amended: BUILD-001 (signature, `items`), 002 (progression attacks), 016 and 017 (item filters, owned picks, empty choices), 020 (attack context, loadout terms), 021, 022 (Strikes, `UNARMORED`), 024, 025, 026 (size, senses and speeds from items), 027 (the new references), 028 (ABP), 029 (rewritten), 030. New rules from BUILD-031.

## 5. Rulings (`docs/rulings.md`, RULING-028 onward)

Attacks and proficiency:

- Finesse shows the better attribute (PC p. 394 "optionally").
- Unarmed attacks are matched by category and left out of weapon effects unless stated (PC p. 253 over p. 255).
- A thrown Strike is ranged, so a thrown analog or tech weapon is a gun (PC pp. 132, 258).
- Ranged unarmed attacks add no Strength (PC p. 398 "typically", and the ranged damage formula there and on p. 253 has none).
- Familiarity and professional don't stack.
- Modifiers to Strike damage don't reach area attacks; the damage the weapon itself gives does: its extra dice and kickback's 1 (PC p. 256 "with all attacks"). Damage effects worded for weapons rather than Strikes, such as weapon specialization (PC p. 107) and Undead Slayer (GG p. 165), aren't decided here; they are all left to S8. `ambiguous`.
- A melee weapon's Area Fire adds no Strength to damage. PC p. 410: an attack other than a Strike calculates damage "differently (or not at all)"; PC p. 398 gives Strength to damage rolls for melee weapons only "typically". The project's reading, which no page prints: the attack turns into a ranged one, where Strength takes no part. It concerns damage only; a `WeaponMatch` still sees a melee weapon. `ambiguous`; decided by the user, 2026-12-19.
- A launched grenade uses the launcher's range, tracking and actions and the grenade's everything else (PC pp. 275, 280, 281).
- Striker follows the printed text: expert in simple guns, trained in martial guns (PC p. 129; §6 conflict 2). Data note for S7c: the expert grant in martial guns goes on a level-1 class feature, with a `when` that excludes Striker; on the class itself it would apply before the subclass is known (BUILD-002, BUILD-020).

Armor and hands:

- Armor check and Speed penalties are untyped.
- Walking Armory's Constitution meets the threshold for penalties and ponderous; the Bulk cut needs Strength (PC p. 153 "already meet"; PC p. 245). A bonus that itself says it counts toward armor's Strength requirements counts for the cut too (Thresher frame, TC p. 27; recorded default).
- A solar weapon uses a hand unless it has free-hand (PC pp. 140–141, FAQ); `carried` means dormant.
- Plated Vesk scales have no Speed penalty and negligible Bulk (PC p. 75 lists neither). With a flight suit, AC comes from the scales.
- Armor Ace gives no bulwark to armor that can't be removed, such as Plated Vesk scales: it works "When donning armor" (PC p. 76), such armor is never donned, and PC p. 77 names "your own plate scales or worn armor" apart. Against: the scales "count as medium armor" (PC p. 75). Armor Ace needs light, medium or heavy armor, so armor of the unarmored category, such as a flight suit, doesn't gain it either, worn alone or over the scales. For: the times to don armor cover only those three categories (PC p. 244). Against: the rescue suit's standardized trait speaks of "Donning this armor" (TC pp. 88, 90). `ambiguous`; decided by the user, 2026-12-19, except armor of the unarmored category, a recorded default.
- A character in armor of the unarmored category is unarmored, so `UNARMORED` modifiers apply, and "wearing armor" means light, medium or heavy: PC p. 245 opens by saying the Armor table covers "the various forms of protection without wearing armor" and suits of armor, and the table's unarmored section has two rows, No armor and Flight Suit (PC p. 248); PC p. 396 lists the categories of worn armor as "(light, medium, or heavy)"; PC pp. 107 and 131 pair "light or no armor" with unarmored defense; and Pathfinder treats a wearer of explorer's clothing, its match for the flight suit, as unarmored (RULING-042 has the sources). Against: PC p. 245 makes unarmored a category of armor you wear, and the flight suit's entry doesn't say it isn't armor (PC p. 246). Not decisive: natural armor lets its owner wear a flight suit but no "other armor" (PC p. 75; GA pp. 19, 101, 194, 197, 200), which can count the suit as armor, or mean armor other than the owner's own plates. An `ARMOR_CATEGORY` term reads such a suit as unarmored (GG p. 132). Worn armor's own statistics, such as its check and Speed penalties, its traits and its installed upgrades always apply, whatever its category (TC p. 90); "wearing armor" decides only what other effects and rules ask for. Against: the Speed penalty applies "While wearing armor" (PC p. 245), and upgrades work only in armor you wear (PC p. 268). `ambiguous`; decided by the user, 2026-12-19, except the armor's own statistics, traits and upgrades, a recorded default.
- Hands for an installed weapon come from its slot (TC p. 18: "You're always wielding" it, 0; AS p. 121 "wield it in one hand while holding the briefcase", 1, besides the hand on the briefcase). AS p. 121 can also be read as one hand for both. `ambiguous`; decided by the user, 2026-12-19.

Bulk and cost:

- Bulk for other sizes follows the tables on PC p. 235. Its text says such creatures usually carry "about the same amount of gear as a Medium creature", which the tables don't give for light items. `sources-conflict`; decided by the user, 2026-12-19.
- A light item counts ½ for a Tiny character: the tables give it no class, and ½ is what PC p. 235's example gives a 1-Bulk weapon made for Tiny before rounding. `rules-silent`; decided by the user, 2026-12-19.
- A container made for another size holds what a creature of that size would count as its capacity, so a Large backpack holds 8 Bulk, or 89 ordinary 1-Bulk items, since a Large creature counts each as light and ten make 1 Bulk. The Bulk a container ignores follows the character's size, because PC p. 238 states it against "your Bulk limits". A slot in the body isn't made for a size and keeps its printed values. PC p. 235 covers only creatures and items. `rules-silent`; decided by the user, 2026-12-19.
- A Bulk threshold in a rule (wielding 2 Bulk or more, GG p. 137; a hand for 1 Bulk or less, GG p. 141) compares the printed Bulk, whatever size the item is made for, so a Large character's own knife still counts as light. Against: PC p. 254 says a weapon's Bulk changes when it is sized for another creature. `ambiguous`; decided by the user, 2026-12-19.
- Negligible unarmed attacks, implanted augmentations and armor that can't be removed count nothing even for a Tiny character, who counts other negligible items as light: they are part of the body (PC pp. 258, 288). `rules-silent`; decided by the user, 2026-12-19.
- Armor's +1 for being carried and Walking Armory's cut apply before the change for size. PC p. 245 can also be read as resizing first. `ambiguous`.
- A container inside another counts toward the outer one's capacity with everything in it, since the 2 Bulk a container ignores is only for the character's limits (PC p. 238). What is in an extradimensional space counts only there: TC p. 9 says so for a living hologram's core, and PC p. 284 doesn't say for the null space chamber. A space in the body follows the same rule (GA pp. 53, 161). Against: the null-space pocket's Bulk is "(bulk of weapon)" (AS p. 122). An item whose own entry gives its Bulk by its contents follows that entry, so what is in the pocket counts for the wearer. Data note: the pocket has no Bulk of its own, and its slot sets neither `ignored_bulk` nor `bulk_included`. `ambiguous`.
- Bulk follows the general rule to round down (PC p. 391): each item's changed Bulk, the Bulk a container ignores, the two limits and the total. An item with a numeric Bulk whose changed Bulk is below 1 is light, and a light item made for Tiny is negligible (PC p. 235). Fractions of light items are added up before the total is rounded. PC pp. 234–235 state rounding only for light items. `ambiguous`.
- A size limit the ancestry has already passed changes nothing: a Tiny ancestry with "no smaller than Small" stays Tiny (GA p. 217). `ambiguous`.
- `reduce_worn_bulk` never raises light armor to 1 Bulk (PC p. 153 "reduce").
- Installed items count toward Bulk unless the slot includes them (PC pp. 268, 272 print an installed item's Bulk; AS p. 121 "including installed weapon").
- A Huge or Gargantuan item always costs 4 or 8 times its price, except for a material's own price (PC p. 235).
- Granted items are free unless the rule charges; an upgrade costs the difference.

Gear and the build:

- RULING-012 covers buying: access to uncommon gear (PC p. 233) is not checked; filters that name a rarity still limit picks.
- Bought and found items never meet prerequisites. A granted item can, except for (a) the effects §1 applies in stage 4 because they depend on gear (an item the file replaces, a grade variant with its own effects, an item that is `elsewhere` or on a companion, an effect behind a loadout term), which the graph can't read without waiting for a later stage; and (b) an effect whose own text says it can't be a prerequisite, because it is temporary (TC p. 115 memory expansion, TC p. 118 forceful evolution). Data note for S7c: an effect under (b) is entered as `WHILE_EQUIPPED`, not `PASSIVE`, which puts it in stage 4; forceful evolution's feat is granted there only once S8 adds that (§7). `ambiguous`.
- Clumsy from an oversized weapon is a note until S9.
- Shields take no armor or weapon upgrades (PC p. 250 over p. 236; §6 conflict 1). A weapon built into a shield has its own upgrade slots (TC p. 92, battlement). `sources-conflict`; decided by the user, 2026-12-19.
- A prerequisite that reads gear, the armor category or free hands isn't checked: the pick stands, flagged unverified (§2.7). `deviation`.
- RULING-021 is amended: `WHILE_EQUIPPED` applies in every state but `elsewhere`, implanted included; `WHILE_HELD` or a `GEAR` term in `when` narrows it (§2.6); and the entry says what `elsewhere` does (§1). All are recorded defaults.

## 6. Source conflicts and open points

Decided by the user, 2026-12-19:

1. **Shield upgrades.** PC p. 236 says armor, shields and weapons gain upgrade slots; PC p. 250 says a shield can't have armor or weapon upgrades. GMC p. 137 says the Player Core's upgrades are only for armor and weapons and only those can get additional upgrade slots, but allows bespoke upgrades on other items; GMC p. 252's optional conversion adds upgrade slots to archaic shields. Decision: p. 250, the specific rule.
2. **Striker.** The Winter 2025 errata says Striker was buffed; the PC Errata has no Striker text. Decision: the printed text.
3. **Light items and size.** PC p. 235's tables and text disagree. Decision: the tables.
4. **Strength on a melee Area Fire.** For: PC p. 398, "Damage rolls for melee weapons and unarmed attacks typically add your Strength attribute modifier." Against: PC p. 410, an attack other than a Strike calculates damage "differently (or not at all)". The errata and FAQ don't settle it. Decision: not added (§5).

Checked online on 2026-12-19 (Paizo's FAQ and errata page, the Paizo forums, Archives of Nethys):

- Paizo's page has Second Edition entries only for the Player Core and the Galaxy Guide. Players were still asking for Tech Core errata on the forums in November 2026.
- No official answer was found on the briefcase's second hand, Armor Ace on Plated Vesk scales, GA pp. 197 and 217, or the armor bonus ABP keeps. The first two are rulings in §5. For ABP, GMC p. 83 keeps "the base item bonus to AC from armor"; the likely reading, for S8 to decide, is the commercial bonus without the grade's increase.
- Archives of Nethys fills two gaps in the printed tables: the mass-distributed hammer is in the hammer group (TC p. 95) and the injection shotgun uses two hands (TC p. 99). It prices the bledstick in credits (AS p. 122). It repeats the odd laser group of the pneumatic basher and the grapnel pick (TC p. 95). It isn't an official source, so S7c decides whether to follow it.
- Not found there: the Lissalan barrier (TC p. 93), the reality-splicing table (TC p. 103), the linguistic coprocessor (TC p. 115) and the despoiler maw (TC p. 117).

The Pathfinder Remaster rules (Archives of Nethys and Paizo's Pathfinder FAQ and errata page) were also checked on 2026-12-19 for the rulings that aren't Starfinder-only. No official answer there settles one. The log's entries say what was found.

Not needed until later, and not decided here: data-entry questions for S7c and later books: Armored Shell has no armor category, which `ArmorStats` requires (GA p. 101); whether Flexible Augmentations is free (GA p. 179); gear size for a Tiny raxilite (GA p. 175; until then only gear entered with another `size` is flagged); Prehensile Limbs' level (GA p. 35 against pp. 7, 10); weapon groups named poison, acid and sling (GA pp. 78, 90, 164); inactive hands for worlanisi (GA p. 204 against the FAQ); a deflecting field in a briefcase (AS p. 122); a loaded bellbot stowed in another container, whose ignored 2 Bulk comes off the bellbot itself (TC p. 127); whether a trox untrained in medium armor loses training in its exoskeleton (GA p. 197); and misprints in AS p. 122 and TC pp. 93, 95, 99, 103, 115, 117.

## 7. Follow-ups

- **S8:** ABP; stats, prices and slot counts from the grade tables and materials, with a material a rule gives (GA p. 82); a feat granted by a bought item (TC p. 118); potency and resilience; level-scaled shield stats (PC p. 143); weapon specialization (PC p. 107), and whether it and every other damage effect worded for weapons rather than Strikes, such as Undead Slayer (GG p. 165), applies to area attacks; wealth above level 1 (GMC p. 61; `credits` is the ledger until then and must not be counted twice) and at level 0 (50 credits, GMC p. 84; level 0 is `unsupported-level` today).
- **S9/S10:** conditions, set-up and deployed states not in the file, postures (GA pp. 133, 135) and grips (GG p. 165; AS p. 154), gravity's effect on Bulk (GMC p. 99).
- **Additive schema fields with a card:** the grade cap on a weapon installed in an upgrade slot, which can't be improved past "the grade of the installed weapon" (TC p. 111), read here as the grade of the weapon it is installed in; `grade_at_most_host` can say this only in a slot's `accepts` (S7c: level-1 items need it); a launcher that uses the grenade's range, for the Reusable Grenade Shell (PC p. 285; S7c, a level-1 item); "never has upgrade slots" apart from "none at this grade", both `upgrade_slots` 0 today (PC pp. 75, 255; TC pp. 92, 111; S8, since it matters once the grade rises).
- **A creature's own reach** in `size_from_reach`: a reach weapon adds 5 feet to it (PC pp. 155, 258). This changes the builder, not the data (S8).
- **Additive schema fields, when a book with the rule is entered** (none needs another file format or stage): hosts by ammunition (TC pp. 108–109); a mount whose weapon can't have upgrades, and the battleglove (TC pp. 88, 94); a bonus for weapons the character isn't proficient with (GA p. 118); values read from another Speed or a count of augmentations (AS pp. 129, 148); traits given to stowed items (AS p. 129); `base_grade` for each grade (AS pp. 133–134); what is attached to a built-in part, by grade (TC p. 93); an armor group; splash damage, and persistent damage on a critical hit, as numbers.
- **Nested extradimensional spaces:** an extradimensional effect inside another extradimensional space stops working (PC p. 447). The builder doesn't check it (RULING-050).
- **Later cards:** companions, drones, turrets in play and vehicles, on the reserved `companion:` address; runes and archaic conversion.
- **sf2e-data corpus:** the Talon (PC p. 264) and Artillery laser (PC p. 266) rows are cut short; the PC p. 260 weapon descriptions sit under the wrong heading.

## Delivery (sub-issues, dependency order)

1. telescope: rulings, with this design and the plan.
2. sf2e-schema: matching, items and slots (§2.1–2.3).
3. sf2e-schema: grants, `ModifyItem`, character effects and loadout terms (§2.4–2.7); fixtures; v0.10.0.
4. telescope: pin v0.10.0 in three `package.json` files; RULESET-001 accepts `0.9.0` to `0.10.x` and rejects `0.11.0` (`catalog.test.ts`); RULESET-009, `refs.ts` and `refs.test.ts` take the new references, trait lists and local ids. Straight after the release.
5. sf2e-data: pin v0.10.0, presence table, closure and checks. ‖ 4.
6. telescope character + apps/web: format 3.
7. telescope builder: size and hands totals from the graph, familiarity, mirrors and match-keyed training in the graph, and the effects of one entity in dependency order (RULING-014).
8. telescope builder: stages 1–4, `ModifyItem`, loadout terms, item choices, `items` output.
9. telescope builder: credits, the implant and invested limits and the items counted against them, variants.
10. telescope builder: AC, penalties, shields. ‖ 9, 11, 12.
11. telescope builder: Strikes and area attacks.
12. telescope builder: Bulk.
13. Living specs, spec-gap-audit, compaction and pre-PR review, as in [docs/workflow.md](../../workflow.md), in each repo.

## Left to the builder

File layout within packages; proto field numbers; problem message wording; fixture contents; requirement IDs from MODEL-051, RULING-028, CHAR-013 and BUILD-031 onward.

## Verification

- sf2e-schema: `buf lint`, `buf breaking` against v0.9.0, generated TypeScript and JSON Schema, fixture and closure tests.
- telescope: `bun run guard`, `spec:check`, `lint`, `typecheck`, `test` (a failing-first fixture test per mechanic, citing its ID), `test:e2e`; `bun scripts/repo-guard.mjs` before commits.
- sf2e-data: `bun run typecheck`, `test`, `validate`, `validate:fixtures`, `attribution:check`, against the v0.10.0 pin.
- Through `build()`, with values worked out by hand from the corpus, two level-1 characters: one with armor, weapon, shield and container; one with an area weapon, an automatic weapon, a launcher with a tactical grenade and a melee weapon with an added area. Besides them, format 1 and 2 files give the same sheet as format 3.
- A cross-book fixture set of made-up items, one per row of §2's tables, and a file that uses every format 3 key, to show the format and stages hold them.
