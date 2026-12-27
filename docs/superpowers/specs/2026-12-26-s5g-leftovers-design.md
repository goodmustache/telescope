# S5g leftovers: design

Card: telescope#320, sub-issues #321–#326. PC = Starfinder Player Core, TC = Tech Core, AC = Alien Core, GG = Galaxy Guide, GA = Galactic Ancestries. Pages are PDF pages where marked "PDF", else printed pages.

## Intent

Some headings in the rules corpus are names printed on art, so rules text sits under the wrong item. Player Core ingestion (#319) reads that text next. In rare characters the builder marks, refuses or counts the wrong thing. This design fixes both, with the small leftovers of #309.

**Goals:** rules text sits under its printed heading in every book; a duplicate toggle id is an error; a data error names the file that causes it; a prerequisite is judged the same however many grants give the feat and in whatever order; AC and the slots for worn armor come from one armor.

**Non-goals:** a different winner between two lineage feats or duplicate picks; new schema fields; book data; support for grant chains of any depth.

**Anti-goals:** a real heading lost from the corpus; a saved pick that stops applying because its key changed, where no two instances shared the key. **Known limit:** when a preset or choice gives the same feat twice, whatever the second copy grants gets new keys too, so a pick saved below that copy stops applying and has to be made again. The feat picks themselves stay.

## Decisions by the user (2026-12-26)

| Topic               | Decision                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order (#321)        | The first in application order still wins (BUILD-017, RULING-014)                                                                                             |
| Grant chains (#321) | Skip reruns that can't change a verdict. A stack overflow on a very deep chain is a stated limit                                                              |
| Late armor (#322)   | The armor that placement found counts, also before one that can't be removed                                                                                  |
| Art names (#323)    | One rule by position, for every book                                                                                                                          |
| Granted feats       | A grant of a named feat is enough, also when its prerequisite isn't met. Feats gained through an archetype feat still need theirs, unless the entry waives it |

## Approaches

**Grant walk (#321).**

- _Targeted fixes (chosen)._ Record every placement, leave a feat out whole while judging it, and name placements by what they pick. Keys of saved files stay, except where two instances share one today.
- _Identity by grant path everywhere._ Cleaner, but every `via` changes, so saved picks need a migration.
- _A canonical grant order._ Removes the dependence on list order, but changes who wins and doesn't fix the wrong marks.

**Late armor (#322).**

- _The found armor counts (chosen)._ Slots and AC agree, in any file order.
- _The unremovable one counts._ Slots and AC can still come from two armors.
- _Place again with the late armor._ It loses the slot that made room for it, so the choice undoes itself.

**Art names (#323).**

- _Position, face and outline (chosen)._ Needs no list of names, and covers creature, ship and place names too.
- _More name lists._ Each kind of name needs its own table or entry to match, and matching any table row turns too many real headings into captions.
- _Overrides per page._ Safe, but every new book needs its own.

## Corpus (#323, sf2e-data)

**Art captions (EXTRACT-039).** A styled P that isn't a struct heading is a caption when its face is in the book's `styledHeadingFonts` and it is in the run of such lines that ends its page in tag order, with no other text after it. It stays a heading when it is one of these:

- the first line on its page that names an outline node there. A later line of the same name in the run is a caption (GG PDF 114, "Hellknight"; PDF 123, "Xenodruid"). This alone decides for a line that names a node by itself;
- a title that joins with the lines beside it into the name of an outline node of its page or the next, or that is the only line of its page;
- the title of a group of rows in a table of its chapter, whose text can start overleaf;
- the last line of the run, when the next entry heading is its own entry.

This replaces conditions (b) and (c) of the requirement. Condition (a), a stat block's name on a facing page, stays, because those captions can have text after them. A name with text under it on its page stays a heading.

It reverses these tested cases on purpose: a lone name at the foot of a page that is a row of a table other than a weapon table, or of rows above a weapon table's header, or a weapon of another chapter; the name of an entry of the chapter on a page without a weapon's name; and the "Hellknight" known limit (GG PDF 115). Three more tests, of glyph tokens, a wrapped title and headings that aren't merged, end a page with a styled line only by accident; their fixtures get a line of text after it. Where a reversed test's page holds only the name, its fixture gets text on the page first. Any other EXTRACT test that the rule breaks means the rule is wrong, not the test.

**Weapon tables (EXTRACT-021).** `headings` overrides put the tables of PC PDF 265–268 and TC PDF 96, 100 and 101 beside the last section of the descriptions, not in it, with the captions of TC PDF 97 that follow them. So the unarmed attack table is under `Weapons › Weapon Descriptions › Unarmed Attacks`. A block's `entry` id keeps the old path. A general rule for pages of only tables would also move the armor, skill and hazard tables (PC PDF 186 and 249, TC PDF 92, GM Core PDF 116), which sit in the right section today.

**Proof.** Every book and web page is extracted before and after. Each heading that becomes a caption and each block whose path changes is reviewed against the page. The pages in #323 become `verify.yaml` checks. A new level that names a proper noun is checked against `reserved-terms.yaml` (EXTRACT-012). `corpus check-citations` then runs over telescope, sf2e-schema and sf2e-data. The `paths` stage number goes up by one.

## Data checks (#324, sf2e-data)

- **DATA-013:** `Effect.toggleId` joins the ids that are unique within one `effects` list. The same id in two lists of an item is the same toggle and passes.
- **DATA-014:** an error on a selector key goes to the latest file that holds the key or that brings the fault about (`latestCause`), as for `hands` and the `grenade` trait.
- **Reference closure:** `collectRefs` recognises some ids only from two fields together, so two PATCHes can hide the cause there too. The same rule applies.

## Grant walk (#321, telescope)

- **Judged without the feat (BUILD-019).** The run without a feat leaves out every fixed grant and every pick of it, also those that give nothing because the feat is already there or is a second lineage feat. Today such a repeat takes the feat's place in that run. So a feat whose own effects break its prerequisite fails when two sources grant it, and one that alone meets its own prerequisite applies when it is granted and picked. One kind stays in: a grant with `ignorePrerequisites` that gives nothing in the run being judged, because with it the feat applies whatever the others say. Such a grant that stands there is left out like any other, so it can't meet the prerequisite of a pick of the same feat. A repeat isn't judged and gets no new problem: a repeated grant keeps its one `data` warning, a repeated pick its `duplicate-feat`, and BUILD-045 still judges repeats for the second walk.
- **A drop follows the feat (BUILD-019).** In a rerun, a grant or pick of a feat whose prerequisite has failed, and that the run being judged doesn't have, is left out too, except a grant with `ignorePrerequisites`. Otherwise a feat that was dropped comes back under another key and meets a prerequisite. No key changes. **Known limit:** leaving out one of two instances that share a choice can hand its key, and its stored picks, to the other while judging, so a repeatable feat, or a feat in a loop of grants, can still be misjudged. So can a feat beside a second lineage feat, for causes not all traced. In about 16,000 generated graphs, dense with such loops, today's code misjudges 2,924; with these rules 22 become wrong and 2,545 become right. Keeping the keys stable as well doesn't remove the rest.
- **An unreached placement is judged (BUILD-019).** A placement that the run being judged has, but the run without its feat lacks, is judged on the state of that run by the check recorded in the first. Today it counts as met and verified, so a feat with a false prerequisite can apply, and one with a prerequisite in text can stand unmarked (two feats that grant each other). A placement that the run being judged lacks too has lost its grantor or slot, and is still not judged, so a drop doesn't cascade.
- **Placements of presets (BUILD-019).** The placement of a pick that a preset fills holds the picked value beside the index. Today a dropped pick moves the later ones up, and two grants can fill one choice with different presets in different runs, so a name can mean another feat: one without a prerequisite is dropped, or one with a false prerequisite applies. `BuildProblem.pick` stays the index in the list.
- **Owners of picked feats (BUILD-003).** Two instances under one nearest choice get different `via`s when a pick gives one of them too, not only when two fixed grants do. The first in application order keeps the plain key.
- **Fewer reruns (BUILD-046).** A placement is judged without a rerun when its verdict reads nothing of the state: no prerequisite, one given only as text, or `ignorePrerequisites`, outside an ancestry slot. A chain of 800 such grants becomes a covered case. Not covered: chains of feats with prerequisites, and the depth at which the walk overflows the stack.
- **A loop that opens in the second walk (BUILD-045).** When a fixed grant that the first walk has meets the same feat above it as a pick that the first walk lacks, the fixed grant counts as standing, so the feat isn't marked. One pick vouches for one fixed grant, and also for what the feat grants in turn. What comes through a choice of that feat stays marked, as its key differs: a known limit.
- **A grant is its source (BUILD-045).** For a repeatable feat and a separate copy of an item, whose grants never merge, one that stood in the first walk only through something unverified is marked, also when another source grants it in the second walk. The requirement gets a sentence that says so, since marks pair grants by source (BUILD-049).
- **Granted feats (new RULING-066, BUILD-019):** when an entry gives a named feat, the character has it, also when they don't meet its prerequisite and the entry doesn't waive it. Prerequisites limit what a player selects (PC pp. 16, 41). Other entries do waive them in words, and PC p. 452 says that such feats "can be taken only if you meet their prerequisites", so the ruling's status is `ambiguous`. It covers archetype feats only where the entry waives the prerequisite: of a feat that one lets you select, PC p. 174 says "You must always meet any prerequisites of the feat you gain in this way", and the ruling quotes that as evidence against it. The builder's code doesn't change: the data sets `ignorePrerequisites` on such a grant. BUILD-019 cites the ruling and still judges a grant without the field. A feat that the player picks from a granted choice is a selection, so its prerequisite counts unless the entry waives it, as Adorable Face does (GA p. 43); the data sets the field there too. The ruling lists the 14 level-1 entries found, by book (PC 7, GA 4, TC 2, GG 1), since the data gives no error when the field is missing. #319 gets a note for the Player Core ones, and the cards for the other books get theirs.
- **As specified:** which of two lineage feats applies, which duplicate pick is refused, and the order in which `when` conditions are read all follow the application order.

## Armor that counts (#322, telescope)

- **BUILD-041:** when an effect gives slots to the worn armor, placement chooses the armor that counts before those slots exist, and it stays chosen. A worn armor that only those slots make room for never counts, also when it can't be removed, and is a `two-armors` problem unless `allowedBeside` matches it. Modelling choice: with the late armor chosen, the slots that hold it would go. No book states a rule for this, and no printed armor goes into a slot of another.
- **BUILD-049:** its order for the second build gets the same exception.

## Problems, limits and tests (#326)

- **BUILD-036** is split: its Problems clause becomes BUILD-050, "Effects that can't be computed", with the text and tests it has now.
- **Built-in parts:** two parts with one id, and a part that isn't an item of the ruleset, get different `BuildProblem.part` values, so the comparison of the two builds (BUILD-049) keeps them apart.
- **Stated limits:** in BUILD-047, a held or wielded item that its host refuses, or that is in a replaced mount of a carried or worn host, can still count as a possible giver of a slot. The four Bulk lines are already stated in BUILD-049.
- **Tests:** a case that fails when another lineage feat always goes first in the second walk.
- **Random comparison:** rerun with a seeded generator against the code before the rewrite, 40,000 cases, no unexplained difference. The result goes in #326, with no permanent test.
- **Generated grant graphs:** the old seeds can't be reproduced without their generator. In 40,000 new graphs, the marks examined come from the causes above or are allowed by BUILD-045. After the fixes the comparison runs again, and every remaining mark is sorted by cause.
- **Not fixed:** the fault in the lookup for grade changes affects only speed, and `speed.test.ts` bounds the growth.
- **guard-git (GUARD-013):** the closing marks of a heading aren't part of its text, for its ID and its anchor. `### C#` keeps its mark, which no space precedes.

## Schema wording (#325, sf2e-schema)

- `docs/model.md`: a `ModifyItem.grade` effect is passive or toggled, since one that applies only while its item is in some state is a data problem (BUILD-048). This too is a limit of the model: Duo-Enhancers (PC p. 284) copy a wielded weapon's grade, for damage dice and tracking only. They go on #303's list.
- `docs/model.md`: the `when` of a `GrantEntity`, a `SetSize`, a `WeaponFamiliarity` and an `ArmorFamiliarity` can't read gear (BUILD-037). This is a limit of the model, not of the rules: Martial Vocational Training (Galactic Ancestries p. 24) gives a feat while a weapon is wielded. It goes on #303's list.
- `docs/model.md` and `upgrades_apply_to`: an item with the invested trait lends its upgrades only while it is invested and worn, held, wielded or implanted (RULING-021).
- `GrantEntity.ignore_prerequisites` and `docs/model.md`: the field is also for a grant of a named feat that prints no waiver, but for a feat gained through an archetype feat only when the entry waives the prerequisite (RULING-066).
- The citation of `unarmed_attack_ids` follows the new heading path. No version change: neither the wire format nor validation changes.

## Order

RULING-066 merges before the schema text and the grant walk, which cite it, and the captions before the schema text, whose citation follows the new corpus. Nothing else depends on another repo. The hosts get the guard-git fix with their next pull.

## Legal

No data, network origin or dependency is added, and no book text beyond the short rule quotes of RULING-066. The corpus stays untracked. `verify.yaml` and the overrides hold only what EXTRACT-028 and EXTRACT-021 allow: ids, names, heading paths, pages, kinds and hash prefixes.

## Left to the plan

Function-level steps, file ownership, test names and the generators' seeds.
