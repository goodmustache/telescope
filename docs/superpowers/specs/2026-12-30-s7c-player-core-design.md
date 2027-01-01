# Design: Player Core data (S7c, telescope#319)

Enters all of Starfinder Player Core into sf2e-data as entities of the sf2e-schema model, then its errata and FAQ. It covers sf2e-data (D), sf2e-schema (S) and telescope (T). PC is Player Core, GG Galaxy Guide, GA Galactic Ancestries, TC Tech Core, AS Absalom Station; pages are printed pages.

## Where we are

| Part                                        | Status                                                      |
| ------------------------------------------- | ----------------------------------------------------------- |
| Corpus (telescope#344)                      | Done                                                        |
| Survey of the book, entry by entry          | Done; its counts and gaps are below                         |
| Fields in the schema and the builder        | Done                                                        |
| The book's entries, then its errata and FAQ | Done: 2,040 entries, and two spells that the errata add     |
| Comparison with Archives of Nethys          | A sample of each pull request; the rest is in telescope#440 |

## Goal

A player can build a legal 1st-level character of any Player Core class from published data, and read the book's mechanics text for everything the sheet names, up to 20th level.

**Not in scope**

- Computing levels 2 to 20 (S8). Their entries are stored in full.
- Every other book, except the few Pathfinder entries that Player Core names.
- What the model has no entity for, on purpose: rituals (19) and standalone actions (104) by the S1 design, precious materials (10) by the S5g design. No number on the sheet depends on them. They become one sub-issue of S8 (decision 3).

## Decisions

**Made by the maintainer (2026-12-30)**

| #   | Question                                                                                                                                                                                                                                                                  | Decision                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | How is the wording of the errata and FAQ stored? The saved pages print no ORC notice.                                                                                                                                                                                     | Verbatim, as ORC material: they are taken to follow the license of the book they correct                                                                                                |
| 2   | How are spells recorded that Player Core names and only Pathfinder Player Core prints?                                                                                                                                                                                    | As any other spell, with a citation of the Pathfinder book; see [below](#entries-that-only-pathfinder-prints)                                                                           |
| 3   | Rituals, standalone actions and precious materials have no entity type.                                                                                                                                                                                                   | A follow-up issue                                                                                                                                                                       |
| 4   | Are the nine regional languages (PC p. 97) common, as their table's title says, or uncommon, as the text says?                                                                                                                                                            | The table titles decide: ancestry and regional languages are common, extraplanar ones uncommon. A new ruling records it                                                                 |
| 5   | When is text compared with Archives of Nethys?                                                                                                                                                                                                                            | When it is questionable, or holds a name that may not be allowed. `sources/README.md` asks for every block and is changed                                                               |
| 6   | Are the edicts and anathema of the 25 deities and philosophies (PC pp. 35–39) stored verbatim?                                                                                                                                                                            | Yes, with a legal check of all 25                                                                                                                                                       |
| 7   | Damaya and Korasha Lashunta bar an attribute from "the free ancestry boost" (PC pp. 59–60). Does that cover the two free boosts a player may take instead (PC p. 24)?                                                                                                     | Yes, by a new ruling, unless prior art says otherwise. None was found on 2026-12-30: Archives of Nethys and Demiplane repeat the book, and forum and issue threads don't cover the case |
| 8   | Two sources disagree. (a) A boosted weapon keeps its charge "until the end of your next turn" (errata) or "until your next turn" (winter 2025 post). (b) The errata makes the _skittermander_ All Hands on Deck once per day but cites p. 57, which has the kasatha feat. | (a) The errata. (b) The skittermander feat, p. 73. One ruling each                                                                                                                      |
| 9   | How are the errata and FAQ credited? They print no credit line.                                                                                                                                                                                                           | As Archives of Nethys does; see [Sources](#sources)                                                                                                                                     |
| 10  | Are Shirren, Ysoki and Morandomandranan common? They are in no table of PC p. 97.                                                                                                                                                                                         | Yes, as the other ancestry languages                                                                                                                                                    |
| 11  | Are the Pathfinder spells that are on no Starfinder spell list offered to every caster of their printed traditions?                                                                                                                                                       | Yes, unless Starfinder gives a spell only through entries of one ancestry, class or the like                                                                                            |

**Decided with the plan (2026-12-30): the recommendation**

| #   | Question                                                                                                                                                                                                     | Recommendation                                                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 12  | Two of Golarion Survivor's nine languages, Mwangi and Varisian, are words that `reserved-terms.yaml` allows nowhere in text. `validate` accepts them as an entity's name, but not as the label of an option. | Keep both words blocked and allow only the phrases "Mwangi language" and "Varisian language", which are the labels, as pinned entries. The alternatives are to allow the words everywhere, which weakens the check for every book, or to leave the two languages out |

### Entries that only Pathfinder prints

- Six spells: _blessed boundary_ and _divine decree_ (PC pp. 77, 81), _unfathomable song_ (p. 120), _wrathful storm_ (p. 312), and in the errata _ghostly weapon_ and _goblin pox_.
- They are `spell.` entities of the source that names them, `player-core` or `player-core-errata`, and are referred to by id. A separate Pathfinder source can't work, because every source depends on the core source and the core source can't depend on another. A later book can use the two errata spells only if it requires the errata; none names them today.
- Their printed traditions are entered only when Starfinder makes the spell generally available (decision 11), because the builder offers every spell of a tradition to all its casters. _Wrathful storm_ is, on the primal list. The other five aren't: Battle Saint (vesk) and Grandmother's Favorite (ysoki) give _blessed boundary_ and _divine decree_, the rhythm connection (mystic) gives _unfathomable song_, and Pharasma and Urgathoa give _ghostly weapon_ and _goblin pox_, also through general feats such as Deific Obedience (p. 218). Counting a deity as "or the like" is this design's reading. The errata replaces both spells of Battle Saint, so after it nothing refers to _blessed boundary_, which stays an entry. Their printed line stays in the entry's text, which `text:check` allows for these entries. RULING-074, MODEL-067 and the comment of `SpellBody.traditions` get the exception.
- _Goblin pox_ has the disease trait, which `player-core` gets with the shared entries. _Ghostly weapon_ cites a page of Pathfinder's GM Core, so a note says which book is meant.
- `Source.reprints` lists each other book that a source takes entries from, with its title, printing, credit line and trademark notice. `Provenance.printed_in` names that book on the entry, and the entry's pages are then that book's. The sheet and the compendium cite it. `ATTRIBUTION.md` prints the credit, which `LEGAL.md` already has, and the notice. The corpus has the second printing (2026).
- The Pathfinder book may be read for what a Starfinder book names and only Pathfinder prints (maintainer, 2026-12-30). `tools/extract/books.yaml` stays the list of what that is, and only what is on it may be entered. The language table is listed there under a key of its own, with its page and its nine names, and is read by hand, because the extractor refuses tables. The config loader, EXTRACT-045, DATA-042 (which now speaks of a separate source, and only of feats and spells) and D's `CLAUDE.md` are changed to say this.
- Golarion Survivor (PC p. 51) takes its bonus language from the nine regional languages on p. 34 of Pathfinder Player Core. They are `language.` entities of `player-core` with `printed_in`, uncommon as printed there, and the heritage has an option list that gates one fixed language for each. An open language pick, or a choice filtered to languages, neither offers nor accepts a language with `printed_in`, or every character could pick them; BUILD-026 and BUILD-016 get this rule. Only the names are used, with an original sentence each, and `legal-check` looks at the names before pull request 9.
- RULING-072 is amended to say this for any named entry, not only spells. A name that no Starfinder book prints, and that isn't on the Pathfinder list, stays a note (GG p. 98 has two such feats). The schema repeats the ruling in `effect.proto`, `bodies.proto` and `docs/model.md`, and those change with it.

## What the book holds

| Area                       | Entities | Main content                                                                                                                                          |
| -------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared                     | 341      | traits 210, conditions 45, weapon groups 24, armor groups 7, skills 19, damage types 16, senses 9, movements 5, traditions 4, progression 1, the fist |
| General and skill feats    | 157      | 79 with effects, 23 of them more than a note                                                                                                          |
| Spells                     | 403      | 330 ranked, 36 cantrips, 33 focus, and 4 that Pathfinder prints                                                                                       |
| Gear                       | 266      | weapons and armor from tables, the rest from stat blocks                                                                                              |
| Ancestries and backgrounds | 369      | 10 ancestries, 45 heritages, 203 feats, 39 backgrounds, 37 languages (9 from Pathfinder), 25 deities and philosophies, and 10 items they define       |
| Classes                    | 450      | 6 classes, 119 features, 28 subclasses, 265 feats, 22 printed actions, 10 items                                                                       |
| Archetypes                 | 54       | 54 feats                                                                                                                                              |

2,040 in all, and two spells that the errata brings. Incredible Initiative is counted with the classes, because it refers to class features, and so are the seven upgrades that only the solarian's weapon takes.

## Sources

| `id`                 | Kind     | Relation             | Release                        |
| -------------------- | -------- | -------------------- | ------------------------------ |
| `player-core`        | rulebook | `core: true`         | `2025-07-31`, "First printing" |
| `player-core-errata` | errata   | amends `player-core` | `2026-01-14`                   |
| `player-core-faq`    | FAQ      | amends `player-core` | `2026-01-14`, no overrides     |

- 2025-07-31 is the street date that Archives of Nethys and distributors give; the book prints none. The text is an uncorrected printing: none of the errata sampled is in it. "First printing" is inferred from that.
- The errata and FAQ have the date their pages print. Their first publication isn't known.
- The FAQ changes no field. Its answers stay in the rulings log, and the source records that it was read.
- The winter 2025 post gets no source. It summarizes the errata and gives no rules text of its own. Where it differs, a ruling decides: RULING-036 for the Striker, decision 8 for boost.
- `attribution` and `trademarkNotice` of `player-core` are the lines of PC p. 461.
- The base release keeps the book's misprints, and the errata release fixes them. A patch replaces `text` whole (RULESET-008), so it restates the entry's unchanged sentences too.

**Credit of the errata and FAQ** (decision 9). Archives of Nethys credits only the books, and names the errata by title and date with a link to Paizo's page. The data does the same:

- `attribution` and `trademarkNotice` of both sources are Player Core's printed lines, so they stay verbatim (DATA-004).
- `title`, the release date and `homepageUrl` (paizo.com/starfinder/faq) name the document. The comment of `Source.homepage_url` is widened from "product page" to allow this.
- `ATTRIBUTION.md` prints a credit that several sources share once, and under it each errata and FAQ with its title, date and link. The app shows no sources yet, so nothing changes there.
- `LEGAL.md` already has Player Core's credit and doesn't change in any repo.

That the errata and FAQ are ORC material is the maintainer's assumption (decision 1), not something the documents say. Paizo's copyright page (paizo.com/paizo/copyright, read 2026-12-30) lists trademarks, its footer reserves all rights, and it says nothing about errata. If Paizo states another license, the errata's text is paraphrased and its fields stay.

## Authoring rules

They go into `sources/README.md`, so that every later book follows them. The paragraph there that asks for a comparison of every block is replaced (decision 5).

**Ids**

- The slug is the printed name.
- When one book prints a name for several entities of a type, each gets the name of what owns it: `feat.psychic-talent-lashunta`, `class-feature.weapon-specialization-envoy`. This covers six ancestry feat names, 18 class feature names and five feats that Mystic and Witchwarper both print.
- When a book entered later prints a different entity with a name already used, the first keeps its slug. The later one gets its owner's name, or the book's when it has no owner: `background.gambler-galaxy-guide`. This is how the six feats of RULING-027 get ids of their own. A feat that a book prints once for all ancestries is one entity.
- Traits resolve by name, so a name stays one entity. Two traits with one name and different rules (aeon and arc, PC p. 255 against TC pp. 88, 191) are a limit that Tech Core's card has to solve; it goes on #303.
- An action printed on its own inside a class feature is a `class-feature` that its parent grants, because archetypes grant some of them. When it has its parent's name (Improvised Mastery, p. 106; Silver Tongue, p. 108; Isolated Spell Matrix, p. 165), one entity holds both texts.

**Text**

1. Mechanics text is verbatim, in the book's order. A line that has a field (traits, prerequisites, frequency, trigger, requirements, traditions) isn't repeated in `text`.
2. Whole sentences that carry no rule are left out, usually the first one or two. So are deity titles, Areas of Concern, and the setting's names in the Lore skill's lists. A sentence is never cut. One that mixes a rule with Reserved Material is paraphrased, in a block of its own.
3. One text block for each entry and origin, with the page where it starts. A table or statistics block that the book prints apart from its entry is a further block with its own page.
4. Action icons are written as the corpus writes them, `[one-action]`.
5. An entry whose description is only flavor, such as most weapons, armor and shields, gets one original sentence. It is written from the name and the statistics, not from the description. Traits that the book uses and never defines get one too.
6. The corpus's `orc` class is a hint, not a clearance. Names that the survey found in rules text and that aren't in `reserved-terms.yaml` (pp. 242, 285, 289) are added as candidates before the pull request that needs them.
7. "Mystic Luminary" (table, PC p. 121) has no entry in the book and isn't entered.

**Effects**

- Every effect that a field can express is entered, at every level. Text that only changes play gets no effect. A bonus that depends on the situation is a note on its statistic.
- `automation` is full when the fields hold all that the sheet shows, partial when a note holds some of it, none when the entry is text only.
- A frequency is text. `resource` is for pools.
- Conditions get their value, maximum and overrides, and no effects until something applies conditions.
- "One regional language of your choice" (kasatha, shirren, skittermander, vesk) is an option list of the nine, each option gating a fixed language. Skittermander and vesk know Vesk already, so theirs has the other eight. That limits the pick, with no new field.
- Scrabbler Skittermander's climb Speed is its "base land Speed" (PC p. 72), so it is the constant 25.
- The notes in #319 on hands, grenades, invested items, `ignorePrerequisites` and `onRedundant` hold, with three additions from the survey. Tunnel Ysoki (PC p. 80) and Disciple (p. 94) print a waiver and set `ignorePrerequisites`. Akitonian Ysoki (p. 79) and Harmonic Sensitivity (p. 64) replace a redundant training with a feat.
- #319 asks whether any gear replaces a slot on its host (BUILD-047). The survey found none in the Equipment chapter.

## Tools

Both are in D and serve the later books too.

**`bun run draft <book> <type>`** writes draft records from the corpus to `raw/draft/`: name, id, level, traits, rarity, actions, prerequisites text, page and text. It never writes into `sources/`, and the output guard of EXTRACT-002 applies. It fails on a label or block it doesn't know. A person trims the text and writes the effects.

**`bun run text:check`** compares every verbatim block in `sources/` with the corpus, so that reviewers judge whether a cut is right instead of comparing letters:

- Each paragraph must be whole sentences of its entry, in order, starting on the stated page of the book it is printed in (`printed_in`, else the source's own). An entry may run on to later pages.
- A field with a printed label (Prerequisites, Trigger) must equal what follows the label.
- A patch's text is compared with the target's text and the errata item. Many items are instructions ("insert", "replace"), so changed sentences are listed for a person and don't fail the check.
- Each sentence of the entry that isn't stored is listed.

Its details are book text, much of it lore. They go only to the terminal and `raw/`; a pull request quotes only the summary, which has counts and ids. The check isn't part of `bun run checks`, because CI has no corpus.

Tests of both tools use invented text without Paizo names, and no committed expectation holds book text, as EXTRACT-028 and EXTRACT-029 ask of the extractor.

## Model changes

One S release, v0.13.0, all additive, then builder support and the pin in T, then the pin in D. The rule for including a field: without it a 1st-level sheet is wrong, or a Player Core row of #303 or a decision above needs it.

| Need                                                         | Field                                                                                             | First entry                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| A heritage bars an attribute from the ancestry's free boosts | `AttributeBoosts.barred_ancestry_boosts`                                                          | Damaya and Korasha Lashunta, pp. 59–60           |
| "A skill feat for" a given skill                             | `ChoiceFilter.prerequisite_skill_id`: the feat's prerequisites name that skill and no other skill | Operative specializations, pp. 128–130           |
| Trained in any Lore, or in a named one                       | a proficiency term on the Lore template means any topic; `Term.lore_topic` names one              | Experienced Professional, p. 220                 |
| Temporary training or feats                                  | `Effect.temporary`                                                                                | Memory Recovery, p. 44; Stellar Nomad, p. 56     |
| Access to uncommon options                                   | `GrantAccess`; revises RULING-012                                                                 | Kasathan Weapon Familiarity, p. 56               |
| Works while stowed                                           | `Effect.while_stowed`                                                                             | Programmer's Plushie, p. 285                     |
| What works in a slot                                         | `Slot.contents_work`                                                                              | null space chamber, p. 284; aeon weapons, p. 255 |
| Armor group                                                  | `ArmorStats.group_id`, with an entity kind `armor-group`                                          | all armor, pp. 246–248                           |
| An entry printed in another game's book                      | `Source.reprints`, `Provenance.printed_in`                                                        | _blessed boundary_, named on p. 77               |

- `temporary`, `GrantAccess`, `while_stowed` and `contents_work` follow [section 5 of the gear follow-ups design](2026-12-24-s5g-follow-ups-design.md#5-model-gaps-303-designed-now-and-added-with-the-data), with two additions. `temporary` on an effect that grants an entity carries over to everything that entity gives, so a temporary Additional Lore feat gives a temporary Lore. `GrantAccess` verifies uncommon options only; a rare match stays unverified.
- Armor groups are entities, as weapon groups are, because PC p. 246 prints a specialization effect for six of the seven (Cloth has none).

**Left for S8**, listed on #303 with their entries, because nothing at 1st level needs them. Each entry is stored with its text and a note.

- A Speed equal to another Speed (Climbing Claws, p. 65, from 5th level). Tech Core (p. 11) and Galactic Ancestries need it at 1st level, so it comes with whichever is first. Its design has to say which value it reads: the armor penalty already applies to every Speed (BUILD-041) and mustn't count twice.
- Diehard's higher dying maximum (p. 218). It waits for condition tracking (RULING-022), although the feat is 1st level; the sheet has no dying value.
- The mobility enhancer (p. 270) and resonant powers of aeon stones (p. 283).
- More active hands, a second class DC, the Envoy's skill increases, Hit Points by the number of archetype feats, which archetype a feat belongs to, the attribute choice of Witchwarper Dedication, level as the bonus of an untrained check, a choice made in another feat, apex attribute boosts, the grade that Duo-Enhancers lends, the choice between two armors that can't be removed (p. 83), and lineage feats gained by retraining (pp. 46, 83).

**Left for later books**, also on #303. Each can be added without changing Player Core's data.

- A heritage that replaces its ancestry's boost or flaw (ten in GA, six of them on Player Core ancestries) or takes away one of its senses (GA p. 31).
- A Speed that depends on itself (Hook Claws, AS p. 129).
- "A skill feat for" a skill the player picks (GA pp. 82–83), a Lore prerequisite that names a category (GG p. 173), and "counts as" for prerequisites (GA pp. 30, 57).
- Access to feats behind a membership (AS p. 132), and an entity for Society boons.

## Delivery

A reference must resolve in every merge (DATA-011), and that sets the merge order. Entries are written in parallel against the agreed ids.

| #   | Pull request                                                                                                                                                    | Repo | Streams          | Merges after |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------- | ------------ |
| 1   | Fields, with the comments that decisions 2, 9 and 11 change                                                                                                     | S    | 1                | –            |
| 2   | Builder support, the printed-in citation, rulings, pin                                                                                                          | T    | 2                | 1            |
| 3   | `draft`, `text:check`, authoring rules, DATA-042, the Pathfinder list with its loader, EXTRACT-045 and `CLAUDE.md`, shared credits and those of `reprints`, pin | D    | 2                | 2            |
| 4   | Source record and shared entries, with the fist                                                                                                                 | D    | 3                | 3            |
| 5   | Spells                                                                                                                                                          | D    | 4                | 4            |
| 6   | Gear, with the solarian's items                                                                                                                                 | D    | 5                | 5            |
| 7   | General and skill feats                                                                                                                                         | D    | 2                | 5            |
| 8   | Classes                                                                                                                                                         | D    | 6, one per class | 6, 7         |
| 9   | Ancestries, backgrounds, deities                                                                                                                                | D    | 7                | 8            |
| 10  | Archetypes                                                                                                                                                      | D    | 1                | 8            |
| 11  | Errata and FAQ                                                                                                                                                  | D    | 2                | 9, 10        |

Pull request 3 merges after 2 because T can't load data of a newer schema than its own pin. It is written beside 2.

Each is a sub-issue of #319. Every merge to `main` publishes the delta channel, so partial data is public from pull request 4. No numbered release is cut before 11, unless you ask for one.

**Checks on each data pull request:** `validate`, `text:check`, `reserved:sweep --check`, `coverage`; the `data-reviewer`, `rules-reviewer` and `legal-check` reviews; and `aon-check` on the entries of decision 5, from a hand-written list. The numbers that the tool can't compare are checked against the PDF. The description names text that Archives of Nethys lacks and every possibly Reserved word.

**Done when** a level-1 character of each class builds with `bun run probe` without a `data` problem and its numbers match a sheet worked out by hand from the book, and every Player Core row of #303 is ticked or moved to S8.

## Approaches considered

- **Order.** By dependency (chosen), against a slice for one class at a time. Slices would show a playable class sooner, but every class needs most traits, feats and gear, so the first slice is nearly the whole book.
- **Entry.** Drafts from a script, finished by a person (chosen), against writing by hand, which puts copying errors into 2,000 files, and against full generation, which can't tell lore from rules or write effects.
- **Model gaps.** One schema release before the data (chosen), against a release for each gap as it is met, which would hold up the data each time.

## Risks

- The survey was read once, by area. The rules review of each data pull request checks it again.
- Boxes that break over a page are still misfiled in the corpus (telescope#422). `text:check` can't see that, so the affected entries are read in the PDF.
