# S5g follow-ups: design

Card: telescope#309 (umbrella), sub-issues #298–#308 and #312. Pages are printed pages: PC = Player Core, GMC = GM Core, TC = Tech Core, GA = Galactic Ancestries, GG = Galaxy Guide, AS = Absalom Station, SFS = Society scenarios (Chronicle Sheet pages only).

## Intent

The gear work of #141 left wrong or missing results in the builder, slow builds for contrived files, gaps in specs and checks, and errors in the rules corpus. This design closes them, so S6 can show a sheet whose marks and problems can be trusted, and the book data cards start from a correct corpus.

**Goals:** a value is marked unverified exactly when something unverified changes it; no data fault passes silently; build time grows close to linearly; the corpus holds the full table rows and correct heading paths; the model gaps have a recorded design.

**Non-goals:** new schema fields, a sheet UI, curated book data, levels above 1.

**Anti-goals:** a slower build for ordinary characters; a mark or problem that depends on file order.

## Decisions by the user (2026-12-24)

| Topic            | Decision                                                           |
| ---------------- | ------------------------------------------------------------------ |
| #302             | Moves to card S6: the web app has no sheet to show the field on    |
| #299             | Compare with a second build that leaves the unverified sources out |
| #298, #312       | Fix the growth in every measured slow case                         |
| #301, RULING-021 | An item in a container gives no "while equipped" effect            |
| #303             | Design now; a field is added when its book's data is entered       |

## Approaches

**Unverified marks (#299).**

- _Second build (chosen)._ Build again without what is unverified and mark what differs. One definition covers numbers, ranks, lines and problems. It costs up to about twice the build time, only for characters with something unverified.
- _Track the source of each value._ This is what most of the builder does today. Each symptom needs its own patch, and every new kind of value needs its own tracking.

**Speed (#298, #312).**

- _Better algorithms (chosen)._ Results stay the same, tested by growth ratio.
- _Limits on depth and count._ Simple, but a legal file could be refused.
- _Leave as is._ Real characters are fast, but a contrived file can stall a phone.

**Model gaps (#303).**

- _Fields with their data (chosen)._ Each field is checked against real entries when it is added.
- _All fields now._ Fields without data would be guesses that a release then has to keep.

## 1. Builder (telescope)

### 1.1 Unverified marks: BUILD-023, 024, 026, 030, 031, 036, 038, 041, 044, new BUILD-045 (walk) and BUILD-049 (marks) (#299)

Reproduced: a common and an uncommon item both train a skill. The rank is marked unverified when the uncommon item comes first in the file, and isn't when it comes second.

- **Second build.** When anything is unverified, the builder walks the grant graph again without every unverified grant (an uncommon root pick included) and what it would have given, then works out items and sheet from that. Unverified bought or replacement items and their effects are left out too.
- **Same names in both.** A grant is known by its grantor and by what in it grants (an effect, a pick, a class advancement, a subclass or an unarmed attack), and keeps the address and `via` it got in the first walk. A grant that the first walk merged into an earlier one keeps that one's address and `via`. One that only the second walk makes gets an address the first didn't use. Unverified marks are matched by these names too, so what a merged feat grants in turn keeps its own mark. So `granted:<id>` names the same copy in both, a reference in the file (`of`, `in`, `via`) can't move to another copy, and an item or feat that a verified and an unverified source both give is verified in either order.
- **Grants the first walk didn't judge are judged too.** A feat grant that the first walk merged (in a loop of grants too) or refused as a second lineage feat, or that only the second walk makes, is judged on the first walk's final state, as a standing one is. It is left out when its monotone prerequisite isn't true or another can't be settled, and stands when a non-monotone one is false (BUILD-019). That state holds what the feat itself gives there, an accepted limit.
- **Same choices in both.** Final attribute modifiers stay, and picks aren't judged again: one that applies in the first walk applies in the second wherever its slot opens. Where a slot has fewer places in the second walk, its picks apply in stored order up to its count or budget, skills and Lore apart. A preset pick that the first walk dropped stays out.
- **A feat stands once.** A fixed grant that only the second walk makes gives nothing, without a problem, where a pick of the same feat stands, or a picked lineage feat beside a granted one. A pick that is itself left out doesn't stop the grant, and a repeatable feat can stand more than once. What the first walk has goes before what only the second makes.
- **Same patron or none.** When the first walk's patron deity is left out, no other worshipped deity becomes the patron; the others stay worshipped.
- **Conditions and replacements** follow from the walk. An effect whose `when` only an unverified source meets, or a pick or entity that replaces training which only an unverified source made redundant, isn't in the second build, so what it gives is marked. This revises BUILD-026's "a condition marks nothing".
- An item whose host is left out is unplaced in the second build.
- **Values.** A number, rank, total, limit or entry of the sheet is unverified when the second build lacks it or differs there. An equal one is verified, whatever its sources. Entries pair by address, mode, area and effect id, never by label or position.
- **Lines.** A line from an unverified source is always marked, so `ModifierLine` and `Part` get `unverified?: true`. When a verified and an unverified source give the same rank or value, the line names the verified one, whatever the file order.
- **What a mark never hides.** What would count only without the unverified source is an unverified line of 0, as BUILD-036 and BUILD-041 say now.
- **Problems.** `BuildProblem` gets `effectId?`, `mode?` and `unverified?: true`. Problems pair by kind, key, pick, entity, item, effect, mode and the part of the effect that failed; the message isn't compared. One the second build lacks is flagged. One that only the second build has is dropped. Problems of the grant graph come from the first walk alone and are never flagged; BUILD-045 records this as a modelling choice, since picks aren't judged again.
- **The three equal-number symptoms** (a container slot swapped for an equal one, an armor Strength threshold changed in two ways, a Bulk whose tenths round to the same number) each get a test. So do, in both orders: a verified copy beside an unverified one of the same item, a verified grant merged with an unverified one (item and feat), an uncommon ancestry that trains the same skill as a common class, a condition only an unverified source meets, a merged feat with a text-only prerequisite, and replacement picks (also two of which only one is still open).

`markDifferences` in `verified.ts` stays as the comparison. The separate verified collection, loadout and statistics in `build.ts` and `effective.ts` go where the second build replaces them.

### 1.2 Conditions that can't be computed: BUILD-027, 030, 036, 042, 043 (#300)

Reproduced with an expression that divides by zero for a weapon with one die. Two kinds of condition fail differently:

| Condition                                                                              | Today                                                                              | Design                                                                     |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Of the attack: the item's `strikeWhen`, a mode's `when`, a `ModifyItem`'s `strikeWhen` | No problem; the Strike is situational                                              | One problem; the attack stays listed, since it may be available            |
| Of an effect: the `when` of a `ModifyItem` that adds a trait and dice                  | One problem; the dice are left out, but a note about the trait stays on the attack | One problem; the effect adds no dice, trait, number or note to that attack |

- Each failing condition is one `data` problem for its entity and effect, or its item and mode, however many attacks it fails for.
- A Strike that stays listed is situational. An area attack has no such field, so it carries the note that its condition couldn't be worked out, not the one that only play decides.

### 1.3 Slots, picks and notes: BUILD-014, 017, 034, 043, new BUILD-047 (#301)

- **Replaced slot.** When a `GrantSlot` replaces a slot that already holds something, placement runs again with the replacement in force from the start. Everything is then judged against the final slot in the usual way: what fits takes its state and Bulk from it, and what doesn't is one `bad-placement`.
- **A replacement that undoes itself.** If the item that grants the replacement has no place in that run, or the granting effect no longer holds, the replacement stops counting for good. If it is missing only because of another replacement, that one is judged first. The other is taken to be the one that refuses the item that grants it, or an installed item that its target names, or the one around an item whose effect doesn't hold there. If an item has no place because its host lacks the slot that the item names, it is what holds back each grant that would give that slot, and so on through further missing slots. When several hold one back, the highest in rank is taken. Where replacements hold each other back in a circle, the lowest in rank of the circle is dropped, and those that depend on it are judged again without it. Without a circle, those are dropped that nothing holds back, or only a replacement that something grants. The item goes back to its old place, and one `bad-placement` says that it can't replace the slot, on that item, or on the feat or other entity when no item grants the replacement, as BUILD-048 does for grade changes. When several replace one slot, the later in graph order wins, then the higher item address, whatever the file order; if it is dropped, the next one counts. Each replacement is dropped at most once, so this always ends. Known limit: where replacements depend on each other in ways these rules don't find, for example through an item that is stored instead of installed, several possible givers or an item that names no slot, one may be dropped although it could stand. It is then reported as one that can't replace the slot, like any other that is dropped.
- **Refused skill pick.** A pick that is refused holds nothing, so it can't make another pick a `duplicate-feat`.
- **Area attacks** of a `free-hand` weapon carry the note that Strikes carry (PC p. 256). A weapon with 0 hands, as the tailblade (PC p. 264), gets neither note, because it is on no hand.

### 1.4 Stowed items: BUILD-029, 033, 034, 040, new BUILD-048, RULING-021, 050, new RULING-065 (#301)

Sources: items are carried "held, worn, and stowed", and stowed ones "are in a backpack or a similar container" (PC p. 234). What a foot orb in the body holds is "considered stowed and must be drawn in order to be used" (GA p. 89). A stowed aeon stone "remains invested, but its effects are suppressed" (PC p. 283). "An item inside the null space chamber provides no benefits unless it's retrieved first" (PC p. 284).

- **Stowed** means in a slot of kind `STORAGE`, of an item or of the body, or in or installed in something stowed, but only when it isn't `elsewhere`. What is in or installed in an item that is `elsewhere` is `elsewhere` too, at any depth, and none of its effects apply.
- **Off while stowed:** `WHILE_EQUIPPED`, `WHILE_INVESTED` and `ACTIVATION_TOGGLED` effects. `WHILE_HELD` and `WHILE_WIELDED` already are.
- **Still on:** `PASSIVE` effects, except in an extradimensional slot of an item (its printed `ignoredBulk` equals its `capacityBulk`) at any depth, where nothing works. The null space chamber prints this; for other such items it is an inference. Storage in the body doesn't say it (GA pp. 53, 160, 161), so `PASSIVE` stays on there, with the exceptions below. What the grant graph applied before placement stays, as BUILD-029 says of a misplaced item.
- **Changes of grade.** One by a stowed item counts, as a `PASSIVE` effect, but one by an item in an extradimensional slot doesn't, like one by an item without a place. A change of grade can itself give or take places, so everything is worked out again without the changes of the items that lose their place. When several lose theirs in one go, only those are left out that still have none, or don't exist, with none of these changes counting; if there are no such items, all are left out. Only the first 8 rounds with lost items make this distinction; from the 9th on, all are left out at once. So, outside the known limit below, a change that never counts can't cost another item its own. Without such a loss nothing is worked out twice, and an item left out once stays out, so this always ends. An item left out that ends in a working place has one `bad-placement`. An item whose changes of grade are all toggled or situational is never left out. The grade rules move from BUILD-033 to BUILD-048. Known limit: an item lost in the same go as another, whose place needs a change by one of them, its own included, or was taken by an item placed by such a change, stays left out with its problem. The bound of 8 rounds is part of this limit: it keeps a long chain of items that take away each other's places, which only a contrived file has, from costing a run over all items per link. Letting a lost item back in would work everything out once more per item, and the order of addresses would decide.
- An item still marked `invested` counts toward the limit of 10 invested items in every state, stowed and `elsewhere` included (user, 2026-12-25; PC p. 282). Effects of a feat or heritage that read stowed items aren't touched.
- An item that is `carried` with no container keeps its `WHILE_EQUIPPED` effects, but not its `WHILE_INVESTED` ones (user, 2026-12-24): invested items "convey their benefits only when worn and invested" (PC p. 282). So `WHILE_INVESTED` needs the item worn, held, wielded or implanted. An `ACTIVATION_TOGGLED` effect of an item with the invested trait needs the item invested and in one of these states too (user, 2026-12-25); one of any other item is off only while the item is stowed or `elsewhere`. An item whose printed usage is only one of these has a `GEAR` term for it in its data.
- Stowed is a fact of the placement (`PlacedItem`), not a new state: `effectiveState` stays `carried`, and `GEAR` terms read it as before.
- **Worn pouches.** PC p. 234 counts items in pockets, belt pouches, bandoliers and sheaths as worn, so data gives those no `STORAGE` slot (GA p. 25 lists a pouch among containers, which speaks against it). Where an entry says its items are stored or stowed, as cheek pouches (PC p. 80) and the armpit pocket (GA p. 95), the slot is storage and its items are stowed. Hideaway Limb (PC p. 290), which "holds" an item, is treated alike. No source settles cheek pouches and Hideaway Limb; both are recorded defaults.
- **Printed exceptions** are named in RULING-021 and handled as section 5 says when their data is entered: Programmer's Plushie (PC p. 285, "held, stowed, or within arm's reach"), an aeon stone in an aeon weapon the character possesses (PC p. 255), and a serum in the foot orb with Serum Sponge (GA p. 91). So are two slots that differ from this rule: virtual storage, where only the constant effects of invested items and augmentations work (TC p. 9), and the null-space pocket (AS p. 122), an extradimensional space that the Bulk test misses (the same inference as for other items).
- Turning toggled effects off is a modelling choice: GA p. 89 says it of the foot orb, and no general rule does.
- RULING-021 gets this text, its sources and a new "revisit when". Its trinket quote (GA p. 96) needs the item held, so it moves to `WHILE_HELD` and is quoted in full.

### 1.5 Speed: BUILD-014, 033, 034 and new BUILD-046 (#298, #312)

Measured on this machine:

| Case                     | Size → time   | Size → time    |
| ------------------------ | ------------- | -------------- |
| Nested packs             | 1,000 → 93 ms | 2,000 → 320 ms |
| Items that change grades | 64 → 44 ms    | 128 → 149 ms   |
| Filled replacement slots | 16 → 37 ms    | 32 → 176 ms    |
| Worn items               | 30 → 1.7 ms   | 480 → 14 ms    |

Rounds already retry only what a change could help, and `Sheet.bulk` already totals from the inside out. The cost is elsewhere:

- **Capacity checks.** Placing an item walks every slot around it (`loadsWith`, `roomsAround`). An item that adds no Bulk to any slot around it, judged for each size of host there (negligible Bulk is light to a Tiny host), skips the walk. Each slot links to the next outer one that has a capacity. In hosts of one size, capacity then bounds the work, since each item adds at least a tenth of a Bulk. Items refused deep in a chain of negligible containers, and nested hosts of mixed sizes, can still be slower.
- **Owned items.** `ownedEntries` searches the whole inventory once per entry for what is installed in it. One pass groups the entries by host first.
- **Grade changes.** The collection is updated for the items whose grade changes, not rebuilt for each changer.
- **Replacement slots.** Judging a held pick reruns the graph without it. The walk records each skill it asks about, in every reader (redundancy, proficiency terms, other slots' picks, mirrors, the skill cap of professional weapons), other than through the pick's own slot. When it never read the pick's skill, leaving out that one training gives the same answer without a rerun. A pick whose skill was read still gets its own rerun, so a contrived chain of picks that depend on each other stays slow.
- **BUILD-046.** Four times the items MUST take less than ten times as long, for nested packs that add no Bulk or have no capacity, grade changers that each name an item of their own by its own id with no other match term, makers of slots that each name one host by its own id, or by `host`, with no other match term, and independent replacement slots. Any other way for many changers or makers to find their items isn't covered, nor is a deep chain of packs that add Bulk within a huge capacity; the requirement lists the rest. The test takes the median of several rounds, each of which times both sizes for equally long, at sizes where one build takes at least 5 ms. One unverified item MUST make a build take less than three times as long.

### 1.6 Specs (#304)

REPO-005 in `docs/specs/repo-hygiene.md` goes from 807 words to at most 760, with every rule kept.

## 2. Schema (sf2e-schema, PATCH v0.10.1)

Comments, annotations and docs only (#306):

- `ArmorStats.check_penalty`, `ArmorStats.speed_penalty` and `ShieldStats.speed_penalty` say that they hold the printed penalty as a positive number, before the Strength threshold and other changes.
- MODEL-054 and `docs/model.md`: a toggle's id is `Effect.toggle_id`. It is set exactly when `activation` is `ACTIVATION_TOGGLED` and unique within one `effects` list. An item's list and each variant's are separate scopes, and the same toggle id in two of them is the same toggle.
- The annotations of `ACTIVATION_PASSIVE`, `ACTIVATION_TOGGLED`, `ACTIVATION_WHILE_EQUIPPED` and `ACTIVATION_WHILE_INVESTED`, MODEL-062 and `docs/model.md` follow the revised RULING-021.

telescope and sf2e-data then move their pins to v0.10.1.

## 3. Data tooling (sf2e-data)

### 3.1 Checks: DATA-002, DATA-015 (#307)

- A slot grant or change that sets both `itemIds` and `kinds` reaches a shield only when the id names a shield and `kinds` allows shields.
- Every weapon and shield sets `hands`, 0 included. An unarmed attack may leave it unset, and the check rejects 0 there. Whether an unarmed attack needs a hand, as the fist and the solar strike (GG p. 164) do, is left to the data review. Installed weapons print no Hands (TC p. 111) and are 0, an inference; the injection shotgun's cell is blank (TC p. 100) and gets AoN's 2, a recorded default.
- The books print no Hands value for shields (PC p. 251), so it comes from the text of PC p. 250: 1, also for compact, irising and phase shields, which need that hand to raise them although they don't occupy it (PC pp. 250–251, BUILD-036). A shield that isn't held is 0: a deflecting field and any other `installed` shield (PC p. 250), the independent obstructobot (TC p. 93) and the Chitinous Shield (GA p. 39).
- A weapon in the grenade group carries the grenade trait. The grenade launcher has neither a printed group nor the trait (PC p. 281), so data leaves its group unset.

`sources/` holds no items yet, so fixtures cover these. The hands and launcher rules go in the data-entry docs.

### 3.2 Extraction (#308)

- **EXTRACT-013, footer band.** The band drops lines of tables that reach the foot of the page. Text tagged inside a table cell is kept. Affected: PC pp. 264 and 266, GMC PDF p. 116, TC PDF p. 34. Everything else the band drops today stays dropped.
- **EXTRACT-018, FAQ.** Each question is a heading, and its answer stays a `faq-item` block under it, so EXTRACT-023 links it as before. `verify.yaml` uses the new ids.
- **Errata items keep their path.** They have no printed heading, and a citation holds only printed levels. Each is already a block of its own, cited by its document.
- **EXTRACT-039, art names.** On a page of weapon art, a weapon name with no text under it is a caption (PC pp. 257, 260, 263). The traits on PC p. 258 then sit under Weapon Traits.
- `verify.yaml` gets a check for each of these. After the rebuild, `corpus check-citations` runs over all three repos and changed `Rules:` lines are corrected.

## 4. Spec checker (guard-git 0.1.11, #305)

GUARD-013: a link whose text names an ID also resolves when the target file has a heading whose whole text is that ID. A heading that only contains the ID doesn't count. IDs a repo must cover with tests still come only from the `- **[ID]**` bullets.

Each host repo takes the release in its own subtree pull, run by the maintainer.

## 5. Model gaps (#303), designed now and added with the data

Nothing in this section is implemented by this card. Names are proposals; the card that enters the data confirms them.

### Fields and builder changes

| Gap                                    | Rule                                                                                                                                                                                                                                   | Design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Added with                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Works while stowed                     | Programmer's Plushie (PC p. 285)                                                                                                                                                                                                       | `Effect.while_stowed`: the effect also applies while its item is stowed or only carried, but not in an extradimensional slot (PC p. 284); investiture is still needed where the activation asks for it                                                                                                                                                                                                                                                                                                                                | That item                                                   |
| More active hands                      | Animated Limb, tactical (TC p. 114): a hand or a pair. All Hands on Deck: one pair (PC p. 57; GA p. 10), two pairs (PC p. 73)                                                                                                          | `GrantHands.active`: hands added to the two active ones, never more than the character has. Situational; `too-many-hands` warns only above the most that could be active                                                                                                                                                                                                                                                                                                                                                              | Tech Core gear, or the first of those feats                 |
| A feat from a bought augmentation      | Forceful Evolution (TC p. 118): a 1st-level ancestry feat of another ancestry, whose other prerequisites must be met                                                                                                                   | The item opens a feat slot judged after the graph. The slot's filter needs "any ancestry but your own", waiving only the ancestry. The feat meets no prerequisite (RULING-057)                                                                                                                                                                                                                                                                                                                                                        | Tech Core gear                                              |
| Temporary proficiencies and feats      | See the list below                                                                                                                                                                                                                     | `Effect.temporary`, set per effect beside its activation, which stays. It says what the gain can't support: permanent options, skill increases, or any option                                                                                                                                                                                                                                                                                                                                                                         | The first of those entries                                  |
| What works in a slot                   | Null space chamber (PC p. 284): nothing. Virtual storage (TC p. 9): only "the constant effects of invested items and augmentations". Aeon weapon (PC p. 255): "all the benefits" of the stone while the character possesses the weapon | `Slot.contents_work`: nothing, constant effects only (all of an invested item or an augmentation), or everything. It replaces 1.4's rule for what is in that slot, and an effect it keeps on also meets a `GEAR` term for its item's own usage, such as `worn`. So an aeon weapon's stone also works while the weapon is in a backpack or only carried. Inside a null space chamber nothing works, that stone included (a default; the books pull both ways). Unset follows 1.4, so a loose stone in a backpack stays off (PC p. 283) | Living hologram, the first aeon weapon or null-space pocket |
| Grades past the printed starting grade | Armor (TC p. 88) and shields (TC p. 92): take the table's adjustments for the starting grade off those for the new one. Weapons (TC p. 94) show it only by example                                                                     | Builder only. The start is the lowest printed grade, a printed grade wins over a computed one (so the superior Lissalan barrier is 5/66/33 as TC p. 93 prints, not the 6/70/35 that TC p. 92 gives), and an entry that names a base item without statistics of its own takes the table in full (AS pp. 128, 133–134). Preinstalled upgrades take no slot and can be improved (TC p. 88). Upgrading a weapon into a named variant (TC p. 94) is a replacement item                                                                     | Tech Core gear                                              |
| Replacing a Speed                      | Winged Bantrid (GA p. 88): 20 feet instead of 25. Living Capsule and Submersible (GA p. 19): 0. Ambidextrous Shifter (GG p. 132): 5 feet with more than four of its arms in use                                                        | `SetSpeed.replace`: the value replaces the Speed, then modifiers apply (an inference); a Speed of 0 stays 0. The Shifter's `when` needs the hands in use of this one source, not of all                                                                                                                                                                                                                                                                                                                                               | Galactic Ancestries                                         |
| Hands for one kind of item             | Warmount Shell (GA p. 125): arms for one two-handed weapon, which is implanted, is outside the implant limit and comes off with one Interact                                                                                           | `GrantHands.items` (an `ItemMatch`) and `max_items`, or a weapon-mount slot in the body, by the answer to the open question below                                                                                                                                                                                                                                                                                                                                                                                                     | Galactic Ancestries                                         |
| Hands taken away by a posture          | Izalguun and Galloping Grip (GA pp. 133, 135); Consistently Quadrupedal (GA p. 135) always                                                                                                                                             | A `GrantHands` with a negative `add` and a hold-only part, toggled and listed as situational except where it always holds                                                                                                                                                                                                                                                                                                                                                                                                             | Galactic Ancestries                                         |
| Access to uncommon options             | Society boons (SFS 1-01, 1-04, 1-05, 1-06, 1-07, 1-08; 1-04 depends on the character's placing) and feats (PC pp. 52–53, 56, 69, 76; GG pp. 147, 164; GA pp. 8, 9, 146; TC p. 69)                                                      | `GrantAccess` with several `ItemMatch`es or a picked item: what matches is verified. Languages (GG p. 120) and feats behind a membership (AS p. 132) need their own target. RULING-012 is revised with it                                                                                                                                                                                                                                                                                                                             | The first of those feats or boons                           |
| A shield that isn't in armor           | Assault briefcase (AS pp. 121–122): a deflecting field in it works "as though it were armor"                                                                                                                                           | Builder and schema: the raise line of BUILD-041 also for a shield in an item's slot that `standsFor` armor, which the schema now allows only in the body. It counts while the briefcase is held or wielded (a default; its usage is "carried or wielded"). Lowering the shield by using its weapon stays a note                                                                                                                                                                                                                       | Absalom Station gear                                        |

### Data or a note is enough

- **Atrophied** (GG p. 137): `ItemMatch.min_bulk` exists, so a `GEAR` term can show the clumsy note only when it applies; it must leave out weapons in mounts. The Bulk limits, 1 lower, are a `SELECTOR_TARGET_BULK_LIMIT` modifier.
- **Talon Transporter** (GG p. 150): the feet's 4 Bulk comes on top of the maximum and depends on moving, so it is a note. Its Hefty Hauler, or 2 more Bulk, is ordinary data.
- **Mind Over Matter** (GG p. 141): the gap "hands that limit only wielding" is no gap. RULING-064 decided that its cap covers holding too, and `GrantHands.max_bulk` does that.
- **Telekinetic Titan** (GG p. 142): replaces the Bulk limits for 1 minute; a note.
- **Serum Sponge** (GA p. 91): the feat, not the serum, lets a stored serum be used; a note on the feat.

### Temporary grants

**The text bars its use as a prerequisite:** PC pp. 44, 56 (a heritage that holds only under a condition), 106 and 113 (adaptive talent's feats, which can support each other); GG pp. 140, 165, 167; GA pp. 62, 66, 78, 123, 165, 218; TC pp. 28, 115, 118. Most bar only a permanent option, so one temporary grant can support another. Ivairan Elf (GA p. 62) bars any option, and some entries don't name skill increases.

**Temporary, but the text doesn't say:** PC pp. 87, 168, 172, 375; GA pp. 49, 74.

A choice that can be changed or retrained daily isn't always temporary (PC p. 49; GA p. 173).

### Questions left for the card that enters the data

None affects this card, and the books don't settle them:

- Must the Warmount Shell's arms be the active pair to wield the weapon? They can't be active with another pair unless an effect allows it (GA p. 220). Does the weapon count as implanted or wielded, and does its Bulk count?
- Does "while carrying" include stowed (Holy Module PC p. 273, designer container PC p. 239, limscanner AS p. 128)? PC p. 234 calls stowing a way of carrying; PC p. 238 separates the two.
- Does Ambidextrous Shifter always give six arms, or only in the natural form and forms with several arms?
- Do temporary grants without the prerequisite sentence follow the same bar, does temporary training make a permanent one redundant, and do Additional Lore's own increases count for a temporary Lore (GA p. 66 keeps them)?
- Do two effects that add active hands add up?
- Does an augmentation that isn't installed work in virtual storage, and does an aeon stone there (TC p. 9 against PC p. 283)?
- Does Cloud Storage (PC p. 123), "as if it were a null space chamber", stop every benefit, or does the phrase cover only how items go in and out?
- All Hands on Deck of the skittermander: the errata say once per day but name p. 57, the kasatha feat; PC p. 73 prints every 10 minutes. AoN reads it as p. 73.

Sources searched for these: the errata, the FAQ, AoN and Pathfinder's Remaster rules. Paizo's forums couldn't be searched reliably, so a developer's answer may exist.

## 6. Delivery

One pull request per repo, plus one subtree pull per host repo by the maintainer. Order: guard-git first; the extraction work, then `check-citations` over the branches of all three repos, so a corrected citation in sf2e-schema is in v0.10.1; then the sf2e-schema release; then sf2e-data and telescope with the new pins.

After the merge, #302 moves to S6. #303 stays open, links to section 5 and gets a new parent (the backlog), so #309 can close.

## 7. Testing

Each fix starts with a failing test that cites its requirement. Results before and after the speed work are compared on the existing test characters and on generated inventories in shuffled order. The four restored table spots are checked against the PDFs by hand.

## Requirements

| Repo        | Added                                     | Changed                                                                                                                             |
| ----------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| telescope   | BUILD-045, 046, 047, 048, 049; RULING-065 | BUILD-014, 017, 023, 024, 026, 027, 029, 030, 031, 033, 034, 036, 038, 040, 041, 042, 043, 044; REPO-005 (wording); RULING-021, 050 |
| sf2e-schema | –                                         | MODEL-054, MODEL-062                                                                                                                |
| sf2e-data   | –                                         | DATA-002, 015; EXTRACT-013, 018, 039                                                                                                |
| guard-git   | –                                         | GUARD-013                                                                                                                           |
