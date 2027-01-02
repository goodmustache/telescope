# Rulings

This log is the project's single record of rulings against the official rules, for telescope, [sf2e-schema](https://github.com/goodmustache/sf2e-schema) and [sf2e-data](https://github.com/goodmustache/sf2e-data). Each entry sets what the books say beside what the project chose, so a reader can tell the two apart and a new errata can be checked against every choice it touches.

**What gets an entry:** a question where the books are silent, ambiguous or in conflict, or where the project deviates from them on purpose. A representation choice with no rules effect (a field's shape, an enum grouping) stays a `modelling_choice` annotation or a `Modelling choice:` line and gets no entry.

**How entries are used:** a `Modelling choice:` line in code, or a sf2e-schema `modelling_choice` annotation, that implements a ruling ends with `(RULING-NNN)`, and a spec cites the ID next to the requirement. sf2e-schema and sf2e-data docs link to the entry's heading (`rulings.md#ruling-nnn`) instead of citing the bare ID. Add or update the entry with the spec change, before code, in a telescope pull request; the entries a schema release cites merge before or with telescope's pin bump to that release. An entry is never deleted or renumbered: a superseded one keeps its heading and gains `Superseded by`. `tests/rulings.test.ts` checks the format and that every cited ID has an entry (REPO-012).

**Entry format:** a `### RULING-NNN` heading holding only the ID, a title line, then `Question`, `Official text` (quoted mechanics from the Starfinder books attributed in [LEGAL.md](../LEGAL.md), with book and page; other sources are cited and summarised, never quoted), `Status` (`rules-silent`, `ambiguous`, `sources-conflict` or `deviation`), `Ruling`, `Decided by` (the user, or a recorded default, with the date), `Evidence searched`, `Implemented in` (requirement IDs) and `Revisit when`.

**Standard sources**, searched for RULING-001 to RULING-027 on 2026-12-12 unless an entry says otherwise:

- Starfinder Player Core Errata and Starfinder Player Core FAQ, Paizo, updated 2026-01-14, <https://paizo.com/starfinder/faq>
- Starfinder Galaxy Guide Errata, Paizo, updated 2025-12-29, <https://paizo.com/starfinder/faq>
- Starfinder Winter Errata Updates 2025, Paizo blog, 2026-01-05, <https://paizo.com/blog/starfinder-winter-errata-updates-2025>
- Archives of Nethys, Starfinder Second Edition rules reference, accessed 2026-12-12, <https://2e.aonsrd.com>
- Paizo community forums, accessed 2026-12-12, <https://paizo.com/community/forums>
- Pathfinder Player Core and Pathfinder GM Core (Paizo, 2023), the Pathfinder Second Edition Remaster rules, where the Starfinder text is the same, through Archives of Nethys, Pathfinder Second Edition rules reference, accessed 2026-12-12, <https://2e.aonprd.com>

**Gear sources**, for RULING-028 to RULING-060 and for buying gear in RULING-012, searched on 2026-12-19:

- For every entry: the Player Core errata and FAQ, the Galaxy Guide errata and the Winter 2025 errata post listed above
- Only for an entry that names it, the online check: Paizo's FAQ and errata page, accessed 2026-12-19, <https://paizo.com/starfinder/faq>, which has Second Edition entries only for Player Core and Galaxy Guide; the Paizo community forums, accessed 2026-12-19, <https://paizo.com/community/forums>; and Archives of Nethys, accessed 2026-12-19, <https://2e.aonsrd.com>
- For RULING-028 to RULING-060, the Pathfinder Remaster rules, except on the Starfinder-only questions below: Archives of Nethys, accessed 2026-12-19, <https://2e.aonprd.com>, read through page summaries and not checked word for word; and Paizo's Pathfinder FAQ and errata page, accessed 2026-12-19, <https://paizo.com/pathfinder/faq>, searched for unarmored, explorer's clothing, Bulk, bulwark, familiarity, prerequisite, items made for Tiny or Large, and the reinforcing rune. Paizo's page settles none of these questions. An entry says what was found. Nothing that answers RULING-032, 041, 046, 047, 048 or 054 was found
- No Pathfinder text was searched for the Starfinder-only questions: RULING-033 to 036, 038 to 040, 043, 052, 053 and 056. For RULING-056, that leaves out any general Pathfinder rule on the cost of granted items

**Spellcasting sources**, for RULING-067 to RULING-080, searched on 2026-12-28, and for RULING-001 (a Lore for another skill) and RULING-080 on 2026-12-29:

- For every entry: the Player Core errata and FAQ, the Galaxy Guide errata and the Winter 2025 errata post listed above, and Archives of Nethys for both games, <https://2e.aonsrd.com> and <https://2e.aonprd.com>. Paizo's FAQ page has Second Edition entries only for Player Core and Galaxy Guide.
- Not read: the Paizo forums (search was unavailable, and threads were seen only as search excerpts), the Pathfinder Remaster FAQ page and the Society character options pages (refused), and Reddit (blocked). A developer's answer may exist there. None was found for any of these entries.

- Pathfinder shares the rules engine, so its text counts as an analogy, never as the rule. Its errata were read in secondary copies. RULING-072 is the exception: Pathfinder Player Core (second printing, 2026) is a source for the entries that a Starfinder book names but doesn't print.

**Player Core sources**, for RULING-081 to RULING-100, and for what they add to RULING-004, RULING-012, RULING-021, RULING-035, RULING-072 and RULING-074, searched on 2026-12-30 (RULING-088 to RULING-100, RULING-004 and RULING-035: 2027-01-01): the corpus of every Starfinder book, the Player Core errata and FAQ, the Galaxy Guide errata and the Winter 2025 errata post listed above. An entry names any other source it used; without one, no website or forum was searched for it.

### RULING-001

Redundant skill training is mandatory; a Lore replaces a redundant Lore, and nothing else.

- **Question:** When a character would become trained in a skill they are already trained in, must they pick another skill, and what may it be?
- **Official text:** "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice—though if the skill is a Lore skill, the new skill must also be a Lore skill." (Starfinder Player Core p. 183). "If your class would make you trained in a skill you're already trained in (typically due to your background), you can select another skill to become trained in." (Starfinder Player Core pp. 21, 100). For a skill, Lores included, that both the background and the class give, "you instead become trained in another skill of your choice" (Starfinder Player Core p. 92). On Lore: "Each subcategory counts as its own skill" (Starfinder Player Core p. 200). "If two rules conflict, the more specific one takes precedence." (Starfinder Player Core p. 391).
- **Status:** sources-conflict
- **Ruling:** The general rule on p. 183 governs over the softer "can select" of pp. 21 and 100, and its Lore limit completes the shorter text of p. 92: the replacement is mandatory, so the redundant-training choice is incomplete until filled. The replacement for a Lore is a Lore the character isn't trained in, and for any other skill an untrained skill that isn't a Lore. Against the second half: p. 183 limits only a redundant Lore, and p. 200 counts each Lore as a skill, so the text can be read to let a Lore replace any skill. An option that prints its own replacement keeps it, as the more specific rule. Natural Born Speedster and Retrotech train other skills and name a Lore in their place, and Magic Collate Ball names a list of skills (all Starfinder Galactic Ancestries p. 89); how the data records them is left to their authoring. RULING-078 lists the options that allow any skill or Lore, also in place of a skill trained beside the Lore, such as Nature in Izalraan Gatherer's Lore (p. 135). A bare "a skill of your choice" or "another skill" for a skill that isn't a Lore names no Lore, so this ruling applies.
- **Decided by:** user (2026-12-12; no Lore for another skill, 2026-12-29)
- **Evidence searched:** Standard sources, and for a Lore in place of another skill the Spellcasting sources: no errata, FAQ or developer answer reconciles the wordings; the Pathfinder Remaster text has the same split.
- **Implemented in:** BUILD-014; sf2e-schema MODEL-038 (`ON_REDUNDANT_CHOOSE_SKILL`).
- **Revisit when:** errata or a FAQ changes Player Core p. 21, 92, 100, 183 or 200.

### RULING-002

The redundant-training substitute applies only to grants that data marks `ON_REDUNDANT_CHOOSE_SKILL` or `ON_REDUNDANT_CHOOSE_ANY_SKILL`.

- **Question:** Which skill-training grants open a redundant-training choice?
- **Official text:** "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice" (Starfinder Player Core p. 183).
- **Status:** deviation
- **Ruling:** The engine opens the substitute choice only for a grant whose `onRedundant` is `ON_REDUNDANT_CHOOSE_SKILL` or `ON_REDUNDANT_CHOOSE_ANY_SKILL`, the meaning the schema publishes; `ON_REDUNDANT_NONE` or unset gives no substitute (RULING-019). Data sets `ON_REDUNDANT_CHOOSE_SKILL` on every skill-training grant, or `ON_REDUNDANT_CHOOSE_ANY_SKILL` where RULING-078 applies, and the builder reports a `data` warning for a level-1 skill-training grant without `onRedundant`, so the deviation shows only in faulty data.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: no ruling (this is a choice of representation with a rules effect, not a reading of the text).
- **Implemented in:** BUILD-014; MODEL-031 (unset means `ON_REDUNDANT_NONE`).
- **Revisit when:** a rule grants skill training that must not be substituted, or sf2e-data cannot mark every skill-training grant.

### RULING-003

A bonus or penalty to a check also applies to the DC derived from that check.

- **Question:** Does an always-on modifier worded only for a check (for example "to Perception checks") change the DC computed from that statistic?
- **Official text:** "Your DC for a given statistic is 10 + the total modifier for that statistic." (Starfinder Player Core p. 393).
- **Status:** ambiguous
- **Ruling:** Yes. A derived DC (Perception DC, save DCs, skill DCs) is 10 plus the applied total of its check, so every always-on modifier of the check carries to the DC. Situational modifiers are not in the total and stay notes.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: only the p. 393 formula; no ruling on modifiers worded for checks alone.
- **Implemented in:** BUILD-022.
- **Revisit when:** errata or a FAQ addresses check-only modifiers on DCs.

### RULING-004

Untyped bonuses add together.

- **Question:** How do several untyped bonuses to one statistic combine?
- **Official text:** "If you have different types of bonuses that would apply to the same roll, you'll add them all. But if you have multiple bonuses of the same type, you can use only the highest bonus on a given roll—they aren't cumulative." (Starfinder Player Core p. 392). "Unlike bonuses, penalties can also be untyped, in which case they won't be classified as "circumstance," "item," or "status." Unlike other penalties, you always add all your untyped penalties together rather than simply taking the worst one." (Starfinder Player Core p. 393). "When you’re affected by the same thing multiple times, only one instance applies, using the higher level or rank of the effects, or the newer effect if the two are equal." (Starfinder Player Core p. 391).
- **Status:** rules-silent
- **Ruling:** The rules define untyped penalties only. An untyped bonus in data adds to every other untyped bonus, like untyped penalties; typed bonuses and penalties keep the highest-per-type and worst-per-type rule. Exception: the same item twice is one thing affecting the character twice, of which only one instance applies (Starfinder Player Core p. 391, Duplicate Effects). So of the untyped bonuses that one effect of one item gives from several copies or grades, only the highest counts, and of its untyped penalties only the worst. Page 391 keeps the instance of the higher level; taking the highest bonus and the worst penalty instead is a simplification, like the rule for typed ones. Page 393 is read as being about penalties from different things. Two held copies of one shield therefore take their Speed penalty once. Different items and feats keep adding.
- **Decided by:** user (2026-12-12); the exception, user (2027-01-01)
- **Evidence searched:** Standard sources: no official ruling; forum consensus is that untyped bonuses stack. Pathfinder Second Edition, for the exception (2027-01-01): it has both rules, and no official answer was found. Players are split on two identical aeon stones (<https://paizo.com/threads/rzs6k6ix>), and most would not add a penalty that one source repeats (<https://paizo.com/threads/rzs7smug>). Against: Foundry's system adds every untyped modifier, without a check for the same source. Player Core sources: nothing more on two copies of one item.
- **Implemented in:** BUILD-023; sf2e-schema `BONUS_TYPE_UNTYPED` annotation.
- **Revisit when:** a book or errata defines untyped bonuses.

### RULING-005

Alternate ancestry boosts combine with voluntary flaws.

- **Question:** Can a character who takes alternate ancestry boosts also take voluntary flaws?
- **Official text:** "You always have the option to replace your ancestry's listed attribute boosts and attribute flaws entirely and instead select two free attribute boosts when creating your character." (Starfinder Player Core p. 24). "You can elect to take additional attribute flaws when applying the attribute boosts and attribute flaws from your ancestry. … You can't apply more than one flaw to any single attribute modifier." (Starfinder Player Core p. 25).
- **Status:** rules-silent
- **Ruling:** Yes. Both options apply together; with alternate boosts the ancestry has no flaws, so the one-flaw-per-attribute limit counts the voluntary flaws only.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: the Pathfinder Remaster text is the same and states no conflict.
- **Implemented in:** BUILD-010, BUILD-011.
- **Revisit when:** errata or a FAQ addresses the combination.

### RULING-006

The additional-skills count is never below 0, and its picks may be Lore skills.

- **Question:** What happens with a negative Intelligence modifier, and may the class's additional skills be Lore skills?
- **Official text:** "Trained in a number of additional skills equal to 6 plus your Intelligence modifier" (Starfinder Player Core p. 103; the other classes print 3 or 4, pp. 115, 127, 139, 151, 163).
- **Status:** rules-silent
- **Ruling:** The count is max(0, class number + Intelligence modifier). At 1st level the modifier is at least −1 and the class number at least 3, so the guard never applies in Player Core. Each pick is any skill not already trained, including a Lore skill (a Lore is a skill).
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: no minimum stated anywhere.
- **Implemented in:** BUILD-013.
- **Revisit when:** a class or variant can make the count negative, or errata restricts the picks.

### RULING-007

Level-1 prerequisites and option conditions are checked on the final level-1 state, and failing feats drop out to a fixed point.

- **Question:** When one level-1 choice meets a prerequisite of another, or makes an option of another choice available, in what order are prerequisites and option conditions evaluated?
- **Official text:** "You must meet the feat's prerequisites, but if you select this feat during character creation, you can select the feat later in the process in order to determine which prerequisites you meet." (Starfinder Player Core p. 52). "Add the agile and twin traits to the list of weapon traits you can apply to your solar weapons." (Starfinder Player Core p. 143, Twin Weapons, a feat that widens the options of the class's solar weapon choice).
- **Status:** rules-silent
- **Ruling:** Prerequisites are evaluated against the final level-1 state without the feat itself. Each pass evaluates every picked feat's monotone prerequisites (positive terms only) with all surviving feats included, drops every failing feat at once and recomputes; it stops when a pass drops nothing, and a dropped feat never returns. A non-monotone prerequisite is evaluated once on the final state and, if false, is reported but does not drop the feat. Granted feats that ignore prerequisites skip the check. A choice option's condition (`ChoiceOption.when`) is evaluated on the final level-1 state without that choice's own picks and what they grant, not on the grantor's state, so a feat later in the order (Twin Weapons) can make options of an earlier class feature's choice legal. A monotone condition is checked in the same passes: picks whose condition is false are dropped with the failing feats, never return, apply nothing and are reported illegal. A non-monotone condition is evaluated once on the final state and, if false, the pick is reported illegal but not dropped. Effect activation predicates keep reading the state before their grantor.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: only individual feat text such as pp. 52 and 143; no general rule.
- **Implemented in:** BUILD-016, BUILD-017, BUILD-019, BUILD-064, MODEL-034; sf2e-schema `ChoiceOption.when` annotation.
- **Revisit when:** a book gives a general prerequisite order for character creation.

### RULING-008

The Ancestry Paragon extra ancestry feat has the normal level-1 limits.

- **Question:** Does the second 1st-level ancestry feat of the Ancestry Paragon variant follow the usual feat level and prerequisite limits?
- **Official text:** "When creating an ancestry paragon character, instead of starting with one ancestry feat and gaining another at 5th, 9th, 13th, and 17th levels, the character starts with two ancestry feats and gains another at every odd level thereafter (3rd, 5th, 7th, 9th, and so on) for a total of 11 ancestry feats." (Starfinder GM Core p. 86).
- **Status:** rules-silent
- **Ruling:** Yes: the extra slot is an ordinary ancestry feat slot (feat level ≤ 1, prerequisites, feat-pool traits).
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: the variant states no exception.
- **Implemented in:** BUILD-015.
- **Revisit when:** errata or a FAQ adds an exception.

### RULING-009

The Skill Paragon variant is not automated.

- **Question:** Who chooses the "another skill" a skill paragon character gets when already trained in the chosen skill?
- **Official text:** "When creating a skill paragon character, after selecting the character's class, choose a specific skill. The character becomes trained in it. If they were already trained in it, they become trained in another skill instead of their chosen skill." (Starfinder GM Core p. 87).
- **Status:** ambiguous
- **Ruling:** The variant names no chooser, so it stays not automated: its entity is not `AUTOMATION_FULL`, the build reports `variant-not-automated` and marks the sheet unreliable.
- **Decided by:** default, no official answer found (2026-12-12)
- **Evidence searched:** Standard sources: no ruling.
- **Implemented in:** BUILD-028.
- **Revisit when:** errata or a FAQ names the chooser.

### RULING-010

"1 + your Intelligence modifier (if it's positive)" means 1 + max(0, Intelligence modifier).

- **Question:** In this language count, does "if it's positive" qualify the Intelligence modifier or the whole sum?
- **Official text:** "Additional languages equal to 1 + your Intelligence modifier (if it's positive)." (Starfinder Player Core pp. 42, 50). "Having a positive Intelligence modifier grants a number of additional languages equal to your Intelligence modifier." (Starfinder Player Core p. 97).
- **Status:** ambiguous
- **Ruling:** The count is 1 + max(0, Intelligence modifier), so the 1 always applies and a negative modifier subtracts nothing, matching p. 97's rule for the modifier. sf2e-data writes it as an `Expr` on the ancestry; the engine computes counts from data and builds in no language rule.
- **Decided by:** default, no official answer found (2026-12-12)
- **Evidence searched:** Standard sources: no ruling.
- **Implemented in:** sf2e-data ancestry data (`Expr`); BUILD-026.
- **Revisit when:** errata or a FAQ rewords the entry.

### RULING-011

Backgrounds that read the character's deity require a deity.

- **Question:** Can a character without a deity, or following a philosophy, take a background that grants the deity's divine attribute and divine skill?
- **Official text:** "One must be an attribute specified in your deity's Divine Attribute entry, and one is a free attribute boost. You're trained in the deity's listed divine skill and a Lore skill related to your deity" (Starfinder Player Core p. 94; the background on p. 95 reads the same divine attribute, divine skill and deity Lore). "Write down the deity your character worships, if any." (Starfinder Player Core p. 25). "These faiths and philosophies don't have an external godhead that offers benefits to devotees." (Starfinder Player Core p. 39; the faiths listed there give edicts and anathema only, with no divine attribute or divine skill.)
- **Status:** rules-silent
- **Ruling:** The deity choice is optional, but it becomes required (the choice is incomplete without it) when a granted effect reads the deity. The worship choice accepts philosophies, but a philosophy never satisfies a rule that reads the character's deity: these backgrounds need a worshipped deity with divine attributes, the patron deity when several are worshipped (RULING-024).
- **Decided by:** default, no official answer found (2026-12-12)
- **Evidence searched:** Standard sources: left to GM adjudication; no ruling.
- **Implemented in:** BUILD-005.
- **Revisit when:** errata or a FAQ allows these backgrounds without a deity.

### RULING-012

Access to uncommon options is not checked; such picks stand, flagged unverified, unless a character option itself gives access to the item.

- **Question:** Does the builder enforce access to uncommon ancestries, languages, gear and other options?
- **Official text:** "Uncommon options are available only to those who have special training, grew up in a certain culture, or come from a particular part of the galaxy. This can be explained with an "Access" entry, explaining criteria for characters to choose it as a common option." (Starfinder Player Core p. 11). "A character hailing from one of the worlds listed automatically has access to that language." (Starfinder Player Core p. 97). "Items with an uncommon rarity can be purchased only if you have special access from abilities you selected during character creation or your GM gives you permission to purchase them." (Starfinder Player Core p. 233). "You gain access to all uncommon weapons with the kasatha trait." (Starfinder Player Core p. 56; p. 76 says the same for the vesk trait, and the feats of pp. 52, 53 and 69 give access to one chosen weapon). "You gain access to weapons in the sniper group and all uncommon weapons with the sarcesian trait." (Starfinder Galaxy Guide p. 164). Starfinder Tech Core p. 69 names the uncommon weapons of the knife group, and Starfinder Galactic Ancestries pp. 9 and 146 give access to a chosen weapon and name a rarity for one of two kinds each: on p. 9 a simple or martial weapon must be uncommon and an advanced one has no rarity named, on p. 146 (Vali Maraquoi) an advanced weapon must be uncommon and an archaic or analog one has no rarity named. The Multilingual feat lets its languages be common ones, uncommon ones, and others that the character has access to (Starfinder Player Core p. 224).
- **Status:** deviation
- **Ruling:** Access is not modelled: a legal-in-every-other-way uncommon pick stands and is flagged unverified, never rejected, since access depends on criteria and GM permission the file does not record. This covers buying gear. A filter that names a rarity still limits the picks, as with "Choose an uncommon simple or martial weapon" (Starfinder Galactic Ancestries p. 9). The exception is access that an option of the character gives to items by name, by trait, by weapon group or by another printed statistic, because the file does record that option: an uncommon item it covers is verified, when bought and when picked. A rare item stays unverified: in Starfinder Player Core (pp. 52, 53, 56, 69, 76) such options speak of uncommon ones, and where another book names no rarity this is the project's default. So does everything that rests on an option that is itself unverified. An option whose text lets its languages be uncommon ones, as Multilingual does (Starfinder Player Core p. 224), gives access to them in the same way, so an uncommon pick there is verified unless the option is itself unverified. For Multilingual this includes the languages that it adds at master and legendary proficiency: the page repeats no list there, but they are the feat's own languages, so its list holds for them. `RULING-097` differs because Linguistic Prodigy adds its language from outside the feat.
- **Decided by:** default, no official answer found (2026-12-12); buying gear: recorded default, no answer in the errata or FAQ (2026-12-19); access that an option gives: user (2026-12-30); uncommon languages for Multilingual: user (2027-01-01)
- **Evidence searched:** Standard sources: access is criteria-based (Access entries, home world) or the GM's call. Gear sources, for buying gear: no entry on access. Player Core sources, for access that an option gives: nothing beyond the options themselves. Pathfinder Second Edition, for Multilingual (2027-01-01): its feat has the same text, and no official answer was found. In a Society thread, players agree that the feat gives access to uncommon languages and not to rare ones; none speaks of the master and legendary ones separately (<https://paizo.com/threads/rzs436w0>).
- **Implemented in:** BUILD-017, BUILD-026, BUILD-033, BUILD-056, BUILD-059; MODEL-057 (rarity filters), MODEL-069, MODEL-081.
- **Revisit when:** the character file records access (home world, GM permissions).

### RULING-013

A feat can be taken only once unless it is repeatable, and a repeatable one at most as often as its text says.

- **Question:** Can a character take the same feat twice, and what counts toward a limit that its text gives?
- **Official text:** "Special Any special qualities of the rule are explained in this section. Usually this section appears in feats you can select more than once, explaining what happens when you do." (Starfinder Player Core p. 16).
- **Status:** rules-silent
- **Ruling:** A feat without `repeatable` is legal at most once per character; a second pick is a `duplicate-feat` problem. The rule is inferred from p. 16; no explicit rule states it. A repeatable feat whose text gives a number has that limit (`maxTimes`; pp. 76, 86, 87), and "a second time" is a limit of 2, unless the text names more levels for it: Adaptive Talent (p. 175) can be taken a second time as a 10th-level and as a 16th-level feat, so its limit is 3 with the first. Copies that another entity grants count toward it like picks: two granted copies leave one of three. A temporary copy never counts against a permanent one (`RULING-086`), but a temporary pick beyond the limit, counting the permanent copies, is refused. A copy that another entity grants is judged only by the granted copies that come before it. A limit without a fixed number, such as one for each attack of an ancestry (Galactic Ancestries p. 8), stays in the text and isn't enforced.
- **Decided by:** user (design approval, 2026-12-12); what counts toward a printed limit: user (2027-01-01)
- **Evidence searched:** Standard sources: forum consensus matches the inference; no explicit rule.
- **Implemented in:** BUILD-017; sf2e-schema MODEL-077, `FeatBody.repeatable` and `FeatBody.maxTimes` annotations.
- **Revisit when:** a book states the rule or an exception.

### RULING-014

Grants are applied in a fixed order that follows Player Core's creation steps.

- **Question:** In what order are level-1 grants applied, so that "already trained" and slot identity do not depend on the order of the file?
- **Official text:** "Ancestry: Each ancestry provides attribute boosts, and sometimes an attribute flaw. If you're taking any voluntary flaws, apply them in this step" … "Background: Your character's background provides two attribute boosts." … "Class: Your character's class applies an attribute boost to their key attribute" … "Four Free Boosts: After the other steps, you apply four more attribute boosts to attributes of your choice to finalize your starting attribute modifiers." (Starfinder Player Core p. 23).
- **Status:** rules-silent
- **Ruling:** Attributes first (ancestry or alternate boosts and flaws, voluntary flaws, heritage, background, class and patron deity boosts, class key boost, free boosts), then everything else in the order progression and variants, ancestry, heritage, background, patron deity (the worshipped deity, or the one chosen as patron, RULING-024), class (its effects, subclass, class features), feats in slot order, additional skills; granted entities right after their grantor. Within an entity, an effect applies after the effects whose results it can read, in four steps, each in list order: (1) what the character is and has (size, hands, senses, Speeds, languages, sanctification, feat pools, every proficiency other than a skill's, weapon and armor familiarity, and mirrors to anything but a skill); (2) skill trainings; (3) mirrors that give a skill rank; (4) grants of entities and feat slots, including the entity a redundant training grants instead. Effects worked out from the final state, such as modifiers and notes, have no step. Where several effects set the same value, a later one overrides an earlier one, so the last in this order counts.
- **Decided by:** user (design approval, 2026-12-12); the steps within an entity: user (2026-12-19)
- **Evidence searched:** Standard sources: p. 23 orders attribute boosts only; nothing orders the other grants.
- **Implemented in:** BUILD-002, BUILD-032, BUILD-036.
- **Revisit when:** a book orders non-attribute grants, or new content needs another order within an entity.

### RULING-015

Attribute boosts from feats, class features or subclasses at 1st level are rejected.

- **Question:** What happens to an attribute boost granted at 1st level by something other than the ancestry, heritage, background, class key, deity or free boosts?
- **Official text:** "Four Free Boosts: After the other steps, you apply four more attribute boosts to attributes of your choice to finalize your starting attribute modifiers." (Starfinder Player Core p. 23; the steps list only ancestry, background, class and free boosts).
- **Status:** rules-silent
- **Ruling:** Such an effect is a `data` problem and is not applied, so attributes are settled before any feat is evaluated. Player Core has no such grant at 1st level.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: no rule for other boost sources at creation.
- **Implemented in:** BUILD-002.
- **Revisit when:** a book grants a 1st-level attribute boost from a feat or feature (later levels are separate work).

### RULING-016

Excess picks: legal picks apply in stored order up to the count.

- **Question:** When a choice holds more picks than its count allows (for example after Intelligence drops), which picks apply?
- **Official text:** "If your Intelligence changes later on, you adjust your number of languages accordingly." (Starfinder Player Core p. 97).
- **Status:** rules-silent
- **Ruling:** Legal picks apply in the order stored, up to the count; the rest are `too-many-picks` problems and are not applied. The engine never removes a pick from the file.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: p. 97 says only that language counts follow Intelligence.
- **Implemented in:** BUILD-009, BUILD-017.
- **Revisit when:** a book says which picks are lost.

### RULING-017

Initiative modifiers are notes on Perception and skills, not a statistic.

- **Question:** Where does an always-on modifier to initiative go when initiative has no statistic of its own?
- **Official text:** "Often, you'll roll a Perception check to determine your order in initiative." … "Sometimes you may be called on to roll a skill check for initiative instead, but you'll compare results just as if you had rolled Perception." (Starfinder Player Core p. 397).
- **Status:** rules-silent
- **Ruling:** Initiative is not a sheet statistic. An `INITIATIVE` modifier is listed as a note on Perception and on each skill, applying only when that check is rolled for initiative.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: no initiative statistic is defined.
- **Implemented in:** BUILD-021; sf2e-schema `SELECTOR_TARGET_INITIATIVE` annotation.
- **Revisit when:** a book defines an initiative modifier.

### RULING-018

An attribute check is the attribute modifier plus modifiers, with no proficiency.

- **Question:** What is the total of a raw attribute check?
- **Official text:** "Nearly all checks allow you to add an attribute modifier to the roll." … "When attempting a check that involves something you have some training in, you also add your proficiency bonus." (Starfinder Player Core p. 392).
- **Status:** rules-silent
- **Ruling:** An attribute check is the attribute modifier plus applicable modifiers (including `ALL_CHECKS` ones), with no proficiency bonus.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: no printed attribute-check statistic.
- **Implemented in:** BUILD-021; sf2e-schema `SELECTOR_TARGET_ATTRIBUTE_CHECK` annotation.
- **Revisit when:** a book defines attribute checks.

### RULING-019

A redundant grant marked `ON_REDUNDANT_NONE`, or unmarked, gives no substitute.

- **Question:** What does a proficiency grant give when the character already has that proficiency, outside the skill-training rule?
- **Official text:** "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice" (Starfinder Player Core p. 183; the only general substitution rule, for skill training).
- **Status:** rules-silent
- **Ruling:** Nothing extra: a redundant grant with `ON_REDUNDANT_NONE` or no `onRedundant` changes nothing. Abilities that give a substitute say so in their own text and data models it (`ON_REDUNDANT_CHOOSE_SKILL`, or a granted entity instead).
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: no general rule; the Galaxy Guide Errata (2025-12-29) rewrites an archetype feat to state its own substitute for redundant proficiencies, consistent with per-ability handling.
- **Implemented in:** MODEL-031 (unset means `ON_REDUNDANT_NONE`); sf2e-schema `ON_REDUNDANT_NONE` annotation; BUILD-014.
- **Revisit when:** a book adds a general rule for other redundant proficiencies.

### RULING-020

A versatile heritage with no ancestry is open to every ancestry.

- **Question:** Which ancestries can take a versatile heritage?
- **Official text:** "Because the circumstances that give rise to versatile heritages aren't limited to a single ancestry, a versatile heritage can be chosen by a character of nearly any ancestry. Some versatile heritages are more common among some ancestries than others, and some might list additional restrictions specific to that heritage." (Starfinder Player Core p. 82).
- **Status:** deviation
- **Ruling:** A heritage with an empty `ancestryId` is versatile and legal with any ancestry; restrictions a heritage lists in its text, and the GM's restrictions, are not checked.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: no list of excluded ancestries.
- **Implemented in:** MODEL-008 (a heritage with no `ancestryId` is versatile); sf2e-schema `HeritageBody` annotation; BUILD-004.
- **Revisit when:** a versatile heritage lists a restriction the schema can express.

### RULING-021

A stowed item stops all but its passive effects, and `ACTIVATION_WHILE_EQUIPPED` covers every other way to carry one.

- **Question:** Which effects of an item apply while it is worn, held, carried, implanted or stowed, given that the books tell these apart and the data has one activation for most of them?
- **Official text:** by what it settles.
  - Ways to carry: "A character carries items in three ways: held, worn, and stowed. Held items are in your hands" … "Worn items are tucked into pockets, belt pouches, bandoliers, weapon sheaths, and so forth" … "Stowed items are in a backpack or a similar container" (Starfinder Player Core p. 234). The page knows no other way.
  - Held: "While you hold your personal trinket, you gain a +1 circumstance bonus on saving throws and to Will DCs against fear effects." (Starfinder Galactic Ancestries p. 96).
  - Invested: such items "convey their benefits only when worn and invested", and "for most invested items, the only other requirement is that you must be wearing the item" … "If you remove an invested item, it loses its investiture. The item still counts against your daily limit after it loses its investiture." … "A PC can still gain the mundane benefits of a magic item without investiture." (Starfinder Player Core p. 282).
  - Activated: "You can Activate an Item with the invested trait only if it's invested by you." … "If the activation entry for an item has the manipulate trait, you can activate it only if you're holding the item or touching it with a free hand." (Starfinder Player Core p. 282).
  - Stowed: "A stowed or removed stone remains invested, but its effects are suppressed" (Starfinder Player Core p. 283, of an aeon stone). "These items are considered stowed and must be drawn in order to be used." (Starfinder Galactic Ancestries p. 89, of what a foot orb in the body holds).
  - Extradimensional: "An item inside the null space chamber provides no benefits unless it's retrieved first." (Starfinder Player Core p. 284). The null-space holster "functions as a commercial null-space chamber" (Starfinder Tech Core p. 133), and so does the extradimensional cavity (Starfinder Tech Core p. 117). "An extradimensional effect placed inside another extradimensional space ceases to function until it's removed." (Starfinder Player Core p. 447).
  - Printed exceptions: "While you possess the weapon with an aeon stone in its indentation, you gain all the benefits of the aeon stone as if it were orbiting your head." (Starfinder Player Core p. 255). "While an item is stored in your core, it provides no benefits except for the constant effects of invested items and augmentations." (Starfinder Tech Core p. 9, virtual storage). "Usage held, stowed, or within arm's reach" (Starfinder Player Core p. 285, Programmer's Plushie). "You can use your vitality network as an extradimensional storage space, sliding items into and out of thin air as if it were a null space chamber" (Starfinder Player Core p. 123, Cloud Storage).
- **Status:** deviation
- **Ruling:** Each activation applies as follows.
  - **Stowed** is an item in a slot of kind `STORAGE`, of an item or of the body, or in or installed in a stowed item, so a built-in part of one too. Its state stays `carried`, which is what a `GEAR` term reads. A stowed grenade that a launcher fires still has its notes on that attack (RULING-035).
  - **Elsewhere.** An item that is `elsewhere` is still owned but isn't on the character: it has no Bulk, takes no hand or slot, gives no Strike and has no effect. What is in it or installed in it, at any depth, is `elsewhere` too and not stowed, a built-in part included. The books have no general rules for an item left behind, so this is a modelling choice. The limit on invested items is the exception: the book has a rule for it, and such an item counts as the next point says.
  - **Limit on invested items.** An item that is still marked `invested` counts toward the limit in every state, stowed or `elsewhere` too (Starfinder Player Core p. 282).
  - **Investiture.** By the book, removing an item ends its investiture (Starfinder Player Core p. 282), unless the item's own rule says otherwise, as an aeon stone's does (p. 283). Here `invested` is a flag that stays until the player clears it, whatever the item's state, for an item in virtual storage too, whose rule implies that it stays invested (Starfinder Tech Core p. 9). So an item that is taken off and put on again works without a new Invest an Item.
  - **`WHILE_EQUIPPED`** merges the other ways to carry an item: it applies while the item is worn, held, wielded, implanted, or carried with no container, and not while it is stowed. "Carried with no container" is a modelling choice, since the book has only held, worn and stowed (Starfinder Player Core p. 234).
  - **`WHILE_INVESTED`** applies while the item is invested and is worn, held, wielded or implanted, and not while it is stowed or only carried. The book's general rule asks for the item to be worn; that held, wielded and implanted count alike is the project's reading of it (Starfinder Player Core p. 282; some items are held, p. 283). The mundane benefits of an item with the invested trait need no investiture: their effects are `PASSIVE` or another `WHILE_*`, and apply whether or not the item is invested.
  - **Lent upgrades.** An item with the invested trait lends its upgrades to other weapons and unarmed attacks (`upgrades_apply_to`) only while it is invested and worn, held, wielded or implanted, as for `WHILE_INVESTED`, since lending them is a benefit of the item and not a mundane one (Starfinder Player Core pp. 282, 284). Lending has no `when`, so it goes by the activation alone: held, wielded and implanted count as well as worn, whatever the item's printed usage. The upgrades affect the item itself, and can be installed in it, whether or not it is invested.
  - **`TOGGLED`** applies while its toggle is on, and not while the item is stowed or `elsewhere`. On stowing, the books say so of what a foot orb holds; no general rule does. A toggled effect of an item with the invested trait also needs the item to be invested and worn, held, wielded or implanted, since such an item can be activated only while it is invested (Starfinder Player Core p. 282). This goes for each of its toggled effects, one for a mundane benefit included. An activation with the manipulate trait needs the item held, or touched with a free hand (p. 282); the player judges that.
  - **Printed usage.** An item with the invested trait whose printed usage is worn or held has a `GEAR` term for that usage in the `when` of its `WHILE_INVESTED` and `TOGGLED` effects, except in a `GrantSlot`, a `GrantHands` or a `ModifyItem` with `grade`, whose `when` can't read gear (BUILD-034, BUILD-048). Without the term, another of the states would keep the effect on. An aeon stone's resonant power is the exception: its term names the host in place of the usage (RULING-098).
  - **`PASSIVE`** still applies while the item is stowed, but nothing works in an extradimensional space of an item: a storage slot whose printed `ignoredBulk` equals its `capacityBulk`, at any depth. The exception is what the grant graph took from a granted item, such as trainings, feat slots, size, hands and entities, which stays (BUILD-029). The null space chamber, the null-space holster and the extradimensional cavity print this; for other such items it is an inference. The cavity is in the body, but its space is a slot of an item, the augmentation, and not of the body. An aeon weapon in such a space gives nothing either: that nothing works there wins over the weapon's own rule. This is a default, since the books pull both ways (Starfinder Player Core p. 284 against p. 255).
  - **Spaces of the body.** Storage in the body with the two Bulk values equal is only storage, since the books don't say there that nothing works (Starfinder Galactic Ancestries pp. 53, 160, 161), unless its data says what works in it, as for Cloud Storage below. An item in it is stowed and keeps its passive effects. An extradimensional item in it, such as a null space chamber, keeps its passive effects too, which departs from the rule that it ceases to function (Starfinder Player Core p. 447). RULING-050 covers the Bulk and the capacity of such a space.
  - **Narrower states.** `WHILE_HELD` applies held or wielded, `WHILE_WIELDED` wielded. A usage of "held in 2 hands" means wielded only, because an item that needs two hands can be carried in one but not used that way (Starfinder Player Core pp. 235, 238). For any other state, the effect stays `WHILE_EQUIPPED` and its `when` has a `GEAR` term that names the item itself in `item_ids`, the effect's grade in `grades` if the item has grades, and the state in `states`. An armor upgrade's effect needs the upgrade `worn` this way: the upgrade takes its armor's state, so it does nothing while the armor is only carried, and one in a body slot that stands for armor is `worn` with no host (Starfinder Player Core pp. 43, 268).
  - **Pouches.** Items in pockets, belt pouches, bandoliers and sheaths are worn, so data gives those no `STORAGE` slot; that a pouch is also listed among containers speaks against it (Starfinder Galactic Ancestries p. 25). The null-space holster is the exception: it works as a null space chamber does, so it has a `STORAGE` slot. Where an entry says that its items are stored or stowed, as cheek pouches (Starfinder Player Core p. 80) and the armpit pocket (Starfinder Galactic Ancestries p. 95), the slot is `STORAGE`. Hideaway Limb, which "holds" an item (Starfinder Player Core p. 290), is treated alike.
  - **Aeon armor** needs no exception: it gives the stone's benefits only while the armor is worn (Starfinder Tech Core p. 88), and the stone has the armor's state.
  - **The tactical smuggler's grip** pulls its own weapon "into an extradimensional space" (Starfinder Player Core p. 274). No slot shows that space, so the builder doesn't apply the rule for such spaces to the weapon.
  - **Printed exceptions with a field.** An effect can say that it works while its item is stowed, and a slot can say what works in it.
    - Programmer's Plushie works while stowed or only carried too (`while_stowed`).
    - An aeon stone works in an aeon weapon that the character possesses, whether the weapon is held, wielded, stowed or only carried, as if the stone were worn (`SLOT_CONTENTS_EVERYTHING`). It still has to be invested.
    - In virtual storage only the constant effects of invested items and of augmentations work (`SLOT_CONTENTS_CONSTANT_EFFECTS`). A toggled effect isn't constant.
    - In a null space chamber nothing works (`SLOT_CONTENTS_NOTHING`), as in any other extradimensional space of an item.
    - In Cloud Storage nothing works either (`SLOT_CONTENTS_NOTHING`), though it is storage in the body. This is a default: "as if it were a null space chamber" can also be read to cover only how items go in and out.
  - **Other printed exceptions**, which the data of these entries has to express:
    - A serum in a foot orb works with Serum Sponge (Starfinder Galactic Ancestries p. 91).
    - The null-space pocket is an extradimensional space that the two Bulk values don't show (Starfinder Absalom Station p. 122).
- **Decided by:** user (design approval, 2026-12-12; 2026-12-24: what stops while an item is stowed, and that an invested item that is only carried is off; 2026-12-25: that an item marked `invested` counts toward the limit in every state, and when a toggled effect of an item with the invested trait applies). Recorded defaults: `WHILE_HELD`, implanted items, the `GEAR` term and `elsewhere` (2026-12-19); cheek pouches, Hideaway Limb, extradimensional items that don't print the rule, toggled effects of a stowed item, and what is in an item that is `elsewhere` (2026-12-24); when an item with the invested trait lends its upgrades (2026-12-25); an aeon weapon in a null space chamber, and Cloud Storage (2026-12-30).
- **Evidence searched:** Player Core sources, for the aeon weapon and Cloud Storage: no answer. Standard sources: no general rule for what a stowed item still does, and no general rules for an item left behind, apart from those on investiture (Starfinder Player Core p. 282). No search is recorded for `WHILE_HELD`, implanted items or the `GEAR` term.
- **Implemented in:** sf2e-schema annotations of the `ACTIVATION_*` values, `ITEM_STATE_CARRIED` and `ITEM_STATE_ELSEWHERE`; MODEL-055, MODEL-057, MODEL-062, MODEL-070, BUILD-029, BUILD-034, BUILD-040, BUILD-048, BUILD-060.
- **Revisit when:** a book or an FAQ says what a stowed or left-behind item still does, or data for one of the other printed exceptions is entered.

### RULING-022

A condition's maximum value generalises Dying's.

- **Question:** May any condition have a maximum value?
- **Official text:** "Dying always includes a value, and if it ever reaches dying 4, you die." (Starfinder Player Core p. 436). "The dying value at which you die is reduced by your doomed value." (Starfinder Player Core p. 436).
- **Status:** rules-silent
- **Ruling:** A condition may carry a maximum value; only Dying has one in the books. What reaching it means stays in the condition's text, and changes to the maximum (Doomed) are condition-tracking work, not schema rules.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: no other condition has a maximum.
- **Implemented in:** sf2e-schema `ConditionBody.max_value` annotation.
- **Revisit when:** condition tracking implements values, or a book adds another capped condition.

### RULING-023

A deity with more than one divine skill gives one, picked by the character.

- **Question:** When a deity lists more than one divine skill, what does a rule granting "the deity's listed divine skill" give?
- **Official text:** "Divine Skill Crafting or Intimidation" (Starfinder Player Core p. 39, a deity entry). "You're trained in the deity's listed divine skill" (Starfinder Player Core p. 94).
- **Status:** rules-silent
- **Ruling:** The character picks one of the listed divine skills; every rule that reads the deity's divine skill uses that pick. A deity with one divine skill needs no pick.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: no errata, FAQ or ruling on deities with two divine skills.
- **Implemented in:** sf2e-schema `DeityBody.divine_skill_ids` annotation; BUILD-007; MODEL-048.
- **Revisit when:** errata or a FAQ says how a two-skill deity's divine skill is chosen.

### RULING-024

A character may worship several deities and philosophies; "your deity" reads one patron deity.

- **Question:** May a character worship more than one deity, or a philosophy, and which deity does a rule reading "your deity" use?
- **Official text:** "Your character might worship several deities as part of a personal pantheon. You might instead choose a philosophy or decide your character is an atheist." (Starfinder Player Core p. 25). "These faiths and philosophies don't have an external godhead that offers benefits to devotees." (Starfinder Player Core p. 39; one faith listed there is practised beside a deity or instead of one). "In polytheistic traditions, a pantheon is a divine hierarchy of multiple (or even all) deities." (Starfinder GM Core p. 144).
- **Status:** ambiguous
- **Ruling:** The worship choice (`character/deity`) takes any number of deities and philosophies. A rule reading "your deity" (divine attribute, divine skill, sanctification, deity Lore) uses one patron deity the character names (`character/patron-deity`, opened when two or more deities are worshipped); with one deity, that deity is the patron. A philosophy never satisfies a deity read. Worshipped deities other than the patron, and philosophies, apply no effects; the sheet lists the edicts and anathema of every worshipped deity and philosophy.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: no errata, FAQ or ruling on several deities or on which one a deity-reading rule uses; no Starfinder book prints pantheon stat blocks (Player Core pp. 35–39, GM Core pp. 144–145).
- **Implemented in:** sf2e-schema `PhilosophyBody` (MODEL-048) annotation; BUILD-002, BUILD-005, BUILD-006, BUILD-026, BUILD-045.
- **Revisit when:** a Starfinder book prints pantheons with divine statistics, or errata or a FAQ addresses several deities.

### RULING-025

A skill grant is redundant only when the skill is already trained at the granted rank or better.

- **Question:** Does a skill proficiency grant count as redundant whenever the skill is already trained, or only when the character already holds the granted rank?
- **Official text:** "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice—though if the skill is a Lore skill, the new skill must also be a Lore skill." (Starfinder Player Core p. 183). "If your class would make you trained in a skill you're already trained in (typically due to your background), you can select another skill to become trained in." (Starfinder Player Core pp. 21, 100).
- **Status:** rules-silent
- **Ruling:** A grant is redundant when an earlier training of the skill is at the granted rank or higher. A grant of a higher rank than the character holds is not redundant, and a grant at untrained rank is never redundant. Only a redundant grant triggers its `OnRedundant` handling. The books speak only of becoming trained in a skill already trained, and no Player Core skill grant gives a rank above trained.
- **Decided by:** user (2026-12-13)
- **Evidence searched:** Starfinder Player Core Errata and FAQ (2026-01-14), searched 2026-12-13: no entry on a skill grant above trained, or on gaining a rank the character already holds.
- **Implemented in:** BUILD-014; MODEL-038; sf2e-schema `OnRedundant` annotation.
- **Revisit when:** errata or a FAQ addresses a skill grant above trained, or a book adds a skill grant above trained.

### RULING-026

Sources compose additively; errata, remasters and declared dependencies are the only ways one source changes or needs another.

- **Question:** When several books are selected, how do they combine, and which source's text applies when they overlap?
- **Official text:** "A core principle of Starfinder is that specific rules override general ones. If two rules conflict, the more specific one takes precedence. If there's still ambiguity, the GM determines which rule to use." (Starfinder Player Core p. 391). "Work with the players to determine which rule options are available. The safest options are the common choices from Galaxy Guide and Player Core." (Starfinder GM Core p. 9). Alien Core p. 5 says it needs Player Core and GM Core. No book or errata says how sources combine or whether newer books replace older ones.
- **Status:** deviation
- **Ruling:** Sources are additive. An errata corrects, and a FAQ rules on, the one source it amends; either is added with that source unless the player opts out. A remaster replaces the entities of the source it revises, entity by entity; the original's other content stays. An alternative option sits beside the original. Player Core is always selected. A book's only prerequisite is Player Core unless it declares others, as Alien Core does. Errata require the source they amend. A new character starts with every available source, and the player deselects what the table doesn't use; GM approval (GM Core p. 9) stays at the table. A conflict between unrelated sources is settled by official errata or rulings, applying "Specific Overrides General" by analogy, and is never inferred from release order.
- **Decided by:** user (2026-12-13)
- **Evidence searched:** standard sources (searched 2026-12-13): the Player Core Errata and FAQ, the Galaxy Guide Errata and the Winter 2025 Errata post say nothing on how sources combine, on printings, or on precedence; nor do the introductions of Player Core, GM Core, Galaxy Guide, Alien Core, Tech Core and Galactic Ancestries.
- **Implemented in:** RULESET-002 to RULESET-004, RULESET-007, RULESET-012, CHAR-002 and BUILD-030; sf2e-schema MODEL-024 and MODEL-049; sf2e-data DATA-010, DATA-011, DATA-025, DATA-026 and DATA-027.
- **Revisit when:** Paizo publishes a Starfinder remaster, or an errata or FAQ says how sources combine.

### RULING-027

Galactic Ancestries' versions of six Player Core feats are separate feats.

- **Question:** Galactic Ancestries reprints six Player Core feats as standardized ancestry feats. Which text applies when both books are selected?
- **Official text:** "The following feats share names with feats from Starfinder Player Core. They have been directly incorporated into this book as standardized ancestry feats: All Hands on Deck, Distant Telepath, Double Draw, Internal Compartment, Linguistic Prodigy, Unconventional Weaponry." (Starfinder Galactic Ancestries p. 9). The texts differ: Double Draw is printed in Player Core for kasatha (p. 57) and for skittermanders (p. 72), with no prerequisite, and needs three or more hands in Galactic Ancestries; Galactic Ancestries' Unconventional Weaponry adds a deity's favored weapon and gun training.
- **Status:** rules-silent
- **Ruling:** Each book's version is its own entity with its own id and text. A character can take whichever version their ancestry qualifies for, and both appear when both books are selected. Neither replaces the other, so there is no collision.
- **Decided by:** user (2026-12-13)
- **Evidence searched:** standard sources (searched 2026-12-13).
- **Implemented in:** sf2e-data (ids of the Galactic Ancestries feats); the collision check (DATA) confirms no shared id.
- **Revisit when:** errata to either book changes one of the six feats.

### RULING-028

Finesse uses the better of Strength and Dexterity for the attack.

- **Question:** Which attribute does the sheet show for an attack with a finesse weapon, when the player may choose?
- **Official text:** "If you're using a weapon or attack with the finesse trait, then you can use your Dexterity modifier instead." and "(or optionally Dexterity modifier for a finesse weapon)" (Starfinder Player Core p. 394).
- **Status:** ambiguous
- **Ruling:** The attack modifier uses whichever of the two modifiers is higher, since the choice is the player's and nothing favors the lower one. Damage isn't affected.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on choosing the attribute. Pathfinder doesn't settle it: Dexterity is optional for a finesse attack roll and damage still uses Strength, which agrees on damage, but nothing says which modifier to show (Pathfinder Player Core p. 282, <https://2e.aonprd.com/Traits.aspx?ID=602>; p. 402, <https://2e.aonprd.com/Rules.aspx?ID=2288>).
- **Implemented in:** BUILD-042.
- **Revisit when:** a rule makes the lower attribute the better choice for a finesse attack.

### RULING-029

Unarmed attacks are matched by category and left out of weapon effects unless an effect names them.

- **Question:** Does an effect on weapons also reach unarmed attacks?
- **Official text:** "However, unarmed attacks aren't weapons, and effects and abilities that work with weapons never work with unarmed attacks unless they specifically say so." (Starfinder Player Core p. 253). "Any trait that refers to a "weapon" can also apply to an unarmed attack that has that trait." (Starfinder Player Core p. 255).
- **Status:** sources-conflict
- **Ruling:** An effect reaches unarmed attacks only when its match names the unarmed category. A match with no category means every weapon and no unarmed attack. The sentence on p. 255 is about how a trait on the attack itself works, not about effects that look for weapons. Attacks are matched by category and not by an unarmed trait, because the attacks on Player Core pp. 68 and 78 print no such trait.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry reconciles the two pages. Pathfinder supports the ruling on effects that look for weapons, but makes the same two statements and doesn't reconcile them (Pathfinder Player Core p. 275, <https://2e.aonprd.com/Rules.aspx?ID=2186> and <https://2e.aonprd.com/Rules.aspx?ID=2191>).
- **Implemented in:** MODEL-051, BUILD-016, BUILD-031, BUILD-042.
- **Revisit when:** errata or a FAQ changes Player Core p. 253 or 255.

### RULING-030

A thrown Strike is ranged, so a thrown analog or tech weapon is a gun.

- **Question:** Does an effect on guns apply to a melee weapon with the analog or tech trait when it is thrown?
- **Official text:** "Gun: Any ranged weapon with the analog or tech trait." (Starfinder Player Core p. 132). "You can throw this weapon as a ranged attack; it's a ranged weapon when thrown." (Starfinder Player Core p. 258).
- **Status:** ambiguous
- **Ruling:** Yes, for the thrown Strike only. The weapon is ranged while thrown, which makes it a gun under p. 132. Its melee Strike is not a gun's.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on thrown weapons as guns. Pathfinder supports only the premise, that a thrown weapon is a ranged weapon while thrown (Pathfinder Player Core p. 283, <https://2e.aonprd.com/Traits.aspx?ID=711>); "gun" is a Starfinder term.
- **Implemented in:** MODEL-051, BUILD-031, BUILD-036, BUILD-042.
- **Revisit when:** errata or a FAQ narrows the definition of a gun.

### RULING-031

Ranged unarmed attacks add no Strength to damage.

- **Question:** Does a ranged unarmed attack add the Strength modifier to damage, as unarmed attacks do, or not, as ranged attacks do?
- **Official text:** "Damage rolls for melee weapons and unarmed attacks typically add your Strength attribute modifier." and "Damage rolls for ranged weapons typically don't add an attribute modifier" (Starfinder Player Core p. 398). "Melee damage roll = damage die of weapon or unarmed attack + Strength modifier + bonuses + penalties" and "Ranged damage roll = damage die of weapon (+ Strength modifier for a thrown weapon or half Strength modifier for a propulsive weapon) + bonuses + penalties" (Starfinder Player Core p. 398). "You can Strike with your fist or another body part, calculating your attack and damage rolls in the same way you would with a weapon." (Starfinder Player Core p. 253). Player Core p. 68 gives a "ranged unarmed attack".
- **Status:** ambiguous
- **Ruling:** No Strength is added. Both sentences say "typically", and the range of the attack decides: an unarmed attack's damage is worked out as a weapon's is, and the ranged formula has no Strength. A trait on the attack that adds Strength still does.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on damage of ranged unarmed attacks. Pathfinder doesn't settle it: it has the same formulas and the same ambiguity (Pathfinder Player Core p. 406, <https://2e.aonprd.com/Rules.aspx?ID=2301> and <https://2e.aonprd.com/Rules.aspx?ID=2302>), and Seedpod, a ranged unarmed attack, doesn't mention Strength (Pathfinder Player Core p. 68, <https://2e.aonprd.com/Feats.aspx?ID=4497>). Sprite's Spark settles nothing: its pre-Remaster text says that no ability modifier is added (Pathfinder Ancestry Guide p. 130, <https://2e.aonprd.com/Feats.aspx?ID=2635&NoRedirect=1>), and the Remastered feat doesn't say so (Pathfinder Feybound p. 83, <https://2e.aonprd.com/Feats.aspx?ID=2635>).
- **Implemented in:** BUILD-042.
- **Revisit when:** errata or a FAQ gives the damage of a ranged unarmed attack.

### RULING-032

Familiarity and the professional trait don't stack.

- **Question:** When weapon familiarity and the professional trait both treat a weapon as an easier category, do they lower it twice?
- **Official text:** "for the purpose of determining your proficiency, you treat it as a simple weapon" (Starfinder Player Core p. 69). "For purposes of proficiency, you treat this martial weapon as a simple weapon or this advanced weapon as a martial weapon, up to your proficiency with the listed skill (if higher than your normal proficiency for this weapon)." (Starfinder Player Core p. 256).
- **Status:** rules-silent
- **Ruling:** A weapon moves one category at most. The rank is the best of the weapon's own, the one familiarity gives and the one professional gives, each worked out from the printed category; the professional one is capped at the rank in the listed skill.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on combining the two.
- **Implemented in:** MODEL-060, BUILD-031.
- **Revisit when:** errata or a FAQ combines category changes, or a rule prints a change of two categories.

### RULING-033

Modifiers to Strike damage don't reach area attacks; the damage the weapon itself gives does.

- **Question:** Which damage effects apply to Area Fire and Auto-Fire?
- **Official text:** "The damage roll for a Strike uses the damage die of the weapon or unarmed attack, plus any modifiers, bonuses, and penalties you have to damage. If you're using a type of attack other than a Strike, such as a spell attack or Grapple action, you calculate damage differently (or not at all)." (Starfinder Player Core p. 410). "Any creature in the area takes weapon damage" (Starfinder Player Core p. 255). "A kickback weapon deals 1 additional damage with all attacks." (Starfinder Player Core p. 256).
- **Status:** ambiguous
- **Ruling:** An area attack deals the damage the weapon itself gives: its dice, the extra dice it has from its grade, traits or upgrades, and the 1 additional damage of the kickback trait. A modifier worded for Strikes doesn't apply, because an area attack isn't a Strike. An effect worded for area attacks does. A damage effect worded for weapons, which names neither Strikes nor area attacks, isn't decided here: every such effect is left to S8. Examples are weapon specialization, "2 additional damage with weapons and unarmed attacks in which you're an expert" (Starfinder Player Core p. 107), and Undead Slayer, "a +1 circumstance bonus to damage with weapons and unarmed attacks against undead creatures" (Starfinder Galaxy Guide p. 165).
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: the Player Core FAQ has the boost trait's damage apply in an area attack, and counts a failed save as a hit for reactions; neither says what happens to Strike modifiers.
- **Implemented in:** MODEL-052, BUILD-043.
- **Revisit when:** errata or a FAQ says which damage modifiers an area attack uses.

### RULING-034

A melee weapon's Area Fire adds no Strength to damage.

- **Question:** When a melee weapon gains the area trait and makes an Area Fire, does its damage add the Strength modifier?
- **Official text:** "If you're using a type of attack other than a Strike, such as a spell attack or Grapple action, you calculate damage differently (or not at all)." (Starfinder Player Core p. 410). Against: "Damage rolls for melee weapons and unarmed attacks typically add your Strength attribute modifier." (Starfinder Player Core p. 398). A melee weapon gains the trait from an effect such as "Your weapon gains the area (burst 5 feet) and unwieldy traits until the end of the turn." (Starfinder Player Core p. 155).
- **Status:** ambiguous
- **Ruling:** Strength is not added. This is the project's reading, which no page prints: the attack turns into a ranged one, where Strength takes no part. It concerns damage only; an effect that matches melee weapons still applies to the weapon.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: the Player Core Errata (p. 153) and FAQ cover where a melee area attack is centered, not its damage.
- **Implemented in:** BUILD-043.
- **Revisit when:** errata or a FAQ gives the damage of a melee weapon's area attack.

### RULING-035

A launched grenade uses the launcher's range, tracking and actions, and the grenade's everything else.

- **Question:** When a grenade is fired from a launcher, which statistics come from the launcher?
- **Official text:** "Grenades can be launched from grenade launchers, instead of thrown, using the grenade launcher's range instead of the usual range of 70 feet." (Starfinder Player Core p. 281). "This grenade launcher has a range of 30 feet and the tracking +1 trait." (Starfinder Player Core p. 275). The grenade launcher activates with two actions (Starfinder Player Core p. 281), the undermounted one with one (p. 275) and a grenade with one (p. 280). For the area action: a grenade is used with the Area Fire action (pp. 280, 281). Against: the undermounted launcher's Launch prints only the attack trait (p. 275).
- **Status:** ambiguous
- **Ruling:** The launcher gives the range, the tracking bonus and the number of actions. The grenade gives the area, damage, traits and other effects.
  - **Ammunition.** The launcher gives its own magazine and expend. The book prints only that the grenade launcher holds six grenades (Starfinder Player Core p. 281) and the undermounted one a single loaded grenade (p. 275). That each shot expends 1, and that the undermounted launcher's magazine is 1, is derived from that and from a grenade being used up (p. 280).
  - **Where the grenade is.** A launched grenade counts as loaded wherever the file keeps it, so its own notes are on the DC of that attack as if it were worn, and nowhere else while it is stowed. This is a modelling choice for every container. It includes the null space chamber, though nothing in one works (Starfinder Player Core p. 284), because the sheet already shows the attack from there.
  - **Area action.** The undermounted launcher's Launch counts as an area action, as the grenade launcher's does: it fires the same grenades in the same way, with a save and no attack roll. So what applies only to Strikes, such as the extra damage of Aim, leaves it alone.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19; ammunition: 2027-01-01); where the grenade is, and the area action: user (2027-01-01)
- **Evidence searched:** Gear sources: the Player Core FAQ only keeps grenades and launchers out of the soldier's primary fire. Pathfinder Second Edition, for the area action (2027-01-01): no official answer. By analogy, a siege weapon's Launch in Guns & Gears has the attack trait, uses a basic save and isn't called a Strike (read from search summaries only).
- **Implemented in:** MODEL-053, BUILD-020, BUILD-043, BUILD-062.
- **Revisit when:** errata or a FAQ says which statistics a launched grenade uses; for the ammunition and the place, telescope tracks ammunition and loaded grenades.

### RULING-036

A Striker operative is expert in simple guns and trained in martial guns.

- **Question:** Which weapon ranks does the Striker specialization leave an operative with?
- **Official text:** "You have expert proficiency with one-handed melee weapons and unarmed attacks with the agile or finesse traits instead of with martial guns." (Starfinder Player Core p. 129). The class prints "Expert in simple guns" and "Expert in martial guns" (Starfinder Player Core p. 127).
- **Status:** sources-conflict
- **Ruling:** The printed text holds: the specialization swaps the expert rank in martial guns for the listed melee and unarmed attacks, and leaves the expert rank in simple guns. The expert grant in martial guns sits on a level-1 class feature whose condition excludes Striker. On the class itself it would apply before the specialization is known.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: the Winter 2025 Errata post says the Striker was buffed, but the Player Core Errata has no Striker text.
- **Implemented in:** MODEL-052, MODEL-060.
- **Revisit when:** the Player Core Errata gains a Striker entry.

### RULING-037

Armor check and Speed penalties are untyped.

- **Question:** What type are the penalties armor gives to skill checks and Speed?
- **Official text:** "While wearing your armor, you take this penalty to Strength- and Dexterity-based skill checks, except for those that have the attack trait." and "While wearing armor, you take the penalty listed in this entry to your Speed" (Starfinder Player Core p. 245). "Unlike bonuses, penalties can also be untyped" (Starfinder Player Core p. 393).
- **Status:** rules-silent
- **Ruling:** Both are untyped, since p. 245 names no type, so they add to the penalties of every other item (RULING-004).
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on the type of armor penalties. Pathfinder doesn't settle it, but is consistent with the ruling: its check penalty names no type either (Pathfinder Player Core p. 271, <https://2e.aonprd.com/Rules.aspx?ID=2173>), and untyped penalties all add up (Pathfinder Player Core p. 400, <https://2e.aonprd.com/Rules.aspx?ID=2278>).
- **Implemented in:** BUILD-041.
- **Revisit when:** errata or a book gives armor penalties a type.

### RULING-038

Walking Armory's Constitution meets the armor threshold for penalties; its Bulk cut needs Strength, with any bonus that counts toward the requirement.

- **Question:** Does using Constitution in place of Strength also count as already meeting the Strength requirement, which reduces the armor's Bulk?
- **Official text:** "When determining your Strength for using armor, you can instead choose to use your Constitution modifier. If you already meet the Strength requirement for the armor you're wearing, reduce that armor's Bulk by 1 (to a minimum of 1)." (Starfinder Player Core p. 153). "If you don't meet the armor's required Strength score, this penalty increases to be equal to the armor's check penalty if it's worse." (Starfinder Player Core p. 245). "You treat your Strength modifier as 2 higher for the purposes of meeting the Strength requirements of armor." (Starfinder Tech Core p. 27, Thresher frame).
- **Status:** ambiguous
- **Ruling:** Constitution can meet the threshold for the check penalty, the Speed penalty and the ponderous trait. The Bulk cut applies only when the Strength modifier meets it: "already" means without the substitution. A bonus that itself says it counts toward armor's Strength requirements, as the Thresher frame's does, counts for the Bulk cut too.
- **Decided by:** user (2026-12-19); bonus: recorded default (2026-12-19)
- **Evidence searched:** Gear sources: no entry on Walking Armory.
- **Implemented in:** MODEL-060, BUILD-041, BUILD-044.
- **Revisit when:** errata or a FAQ addresses Walking Armory.

### RULING-039

A solar weapon uses a hand unless it has the free-hand trait; a dormant one uses none and has no Strike.

- **Question:** Does a manifested solar weapon take up a hand, and how does the sheet show one that isn't manifested?
- **Official text:** "When manifesting your weapon, it appears in a free hand of your choice. If it has the free-hand trait, it can manifest in any hand." (Starfinder Player Core p. 141). "You can also manifest any of your solar manifestations if they're currently dormant and if you have the free hands to use them." (Starfinder Player Core p. 140).
- **Status:** ambiguous
- **Ruling:** A manifested solar weapon uses one hand, or none with the free-hand trait. The state `carried` means dormant: it frees the hand and hides the Strike.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: the Player Core FAQ says a solar weapon can be dropped and must then be manifested again, and that a character may have more than three manifestations; it doesn't say how many hands one uses.
- **Implemented in:** MODEL-057.
- **Revisit when:** errata or a FAQ says how many hands a solar weapon uses.

### RULING-040

Plated Vesk scales have no Speed penalty and negligible Bulk, and they give the AC under a flight suit.

- **Question:** What are the Speed penalty and Bulk of the Plated Vesk's scales, and which armor gives AC when a flight suit is worn over them?
- **Official text:** "Your scales count as medium armor in the plate armor group. They grant a +3 item bonus to AC, have a Dex cap of +1, a check penalty of –2, and a Strength threshold of +3, and have the comfort and exposed traits." and "You can wear a flight suit, but you can't wear other armor." (Starfinder Player Core p. 75).
- **Status:** rules-silent
- **Ruling:** The page lists neither a Speed penalty nor Bulk, so there is none of either. With a flight suit on, the item bonus, Dexterity cap and proficiency come from the scales.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on the Plated Vesk.
- **Implemented in:** MODEL-054, BUILD-041.
- **Revisit when:** errata or a FAQ gives the scales a Speed penalty or Bulk.

### RULING-041

Armor Ace gives no bulwark to armor that can't be removed, nor to a flight suit.

- **Question:** Can Armor Ace give the bulwark trait to armor that is part of the body, such as Plated Vesk scales?
- **Official text:** "When donning armor, you can grant it the bulwark trait until you remove it." (Starfinder Player Core p. 76). "your own plate scales or worn armor" (Starfinder Player Core p. 77). Against: "Your scales count as medium armor" (Starfinder Player Core p. 75).
- **Status:** ambiguous
- **Ruling:** No. The trait comes with donning, and such armor is never donned; p. 77 also names the scales apart from worn armor. Armor Ace needs light, medium or heavy armor (RULING-042), so armor of the unarmored category, such as a flight suit, doesn't gain it either, worn alone or over the scales.
- **Decided by:** user (2026-12-19); armor of the unarmored category: recorded default (2026-12-19)
- **Evidence searched:** Gear sources, with the online check on this question: no official answer. For leaving out the unarmored category: the times to don armor cover only light, medium and heavy armor (Starfinder Player Core p. 244). Against: the standardized trait, which the unarmored rescue suit has, speaks of "Donning this armor" (Starfinder Tech Core pp. 88, 90).
- **Implemented in:** MODEL-051, MODEL-059.
- **Revisit when:** errata or a FAQ addresses Armor Ace or the Plated Vesk.

### RULING-042

A character in armor of the unarmored category is unarmored.

- **Question:** Is a character in a flight suit, or other armor of the unarmored category, unarmored?
- **Official text:** "Use your proficiency bonus for the category (light, medium, or heavy) or the specific type of armor you're wearing. If you're not wearing armor, use your proficiency in unarmored defense." (Starfinder Player Core p. 396), which leaves unarmored out of the categories of armor being worn. "The Armor table (page 248) provides the statistics for the various forms of protection without wearing armor and for suits of armor that can be purchased and worn, organized by category." (Starfinder Player Core p. 245); the table's unarmored section has two rows, No armor and Flight Suit (Starfinder Player Core p. 248). Light Armor Expertise pairs "light or no armor" with this: "Your proficiency ranks for light armor and unarmored defense increase to expert." (Starfinder Player Core pp. 107, 131). Against: "The armor's category—unarmored, light armor, medium armor, or heavy armor—indicates which proficiency bonus you use while wearing the armor." (Starfinder Player Core p. 245), which makes unarmored a category of armor that is worn. Also against: "While wearing armor, you take the penalty listed in this entry to your Speed" (Starfinder Player Core p. 245), and armor upgrades "function only when installed in armor you're wearing properly" (Starfinder Player Core p. 268), though armor of the unarmored category can have a Speed penalty or an upgrade slot (Starfinder Tech Core p. 90).
- **Status:** ambiguous
- **Ruling:** Yes. A character is unarmored when no armor counts for AC, or when the armor that counts is in the unarmored category, so `UNARMORED` modifiers apply in both cases. "Wearing armor" means light, medium or heavy armor. A flight suit over armor that counts for AC, such as a Plated Vesk's scales, leaves the character armored. Armor of the unarmored category uses the rank in unarmored defense. Armor's own statistics, such as its check penalty and Speed penalty, its traits and its installed upgrades always apply while it is worn, whatever its category, as with the rescue suit's penalties and the upgrade slot of a Drifter's jacket (Starfinder Tech Core p. 90). The meaning of "wearing armor" decides only what other effects and rules ask for. An effect that asks for the armor's category reads the suit as unarmored, as with "as long as you're wearing light armor or no armor" (Starfinder Galaxy Guide p. 132).
- **Decided by:** user (2026-12-19); the armor's own statistics, traits and upgrades: recorded default (2026-12-19)
- **Evidence searched:** For the ruling: Pathfinder treats a wearer of explorer's clothing as unarmored, by implication. Mountain Stance (Pathfinder Player Core 2 p. 118, <https://2e.aonprd.com/Feats.aspx?ID=5980>) and Animal Skin (Pathfinder Player Core 2 p. 78, <https://2e.aonprd.com/Feats.aspx?ID=5824>) both require the character to be unarmored, yet add their AC bonus to armor potency runes on explorer's clothing. The Advanced Player's Guide errata, which is pre-Remaster, rewords Scales of the Dragon the same way and says that this matches the errata to Animal Skin and Mountain Stance, so the wording of the three abilities is deliberate (<https://paizo.com/pathfinder/faq>). Pathfinder also has the sentence that speaks against the ruling, that the category gives the proficiency used while wearing the armor (Pathfinder Player Core p. 271, <https://2e.aonprd.com/Rules.aspx?ID=2166>). Yet it puts explorer's clothing in the unarmored category, with the flight suit's statistics, and says that it isn't armor (Pathfinder Player Core p. 273, <https://2e.aonprd.com/Armor.aspx?ID=39>), so there the sentence doesn't make its wearer armored. Against it: the flight suit's entry has no sentence that it isn't armor (Starfinder Player Core p. 246), and Pathfinder names an Unarmored Defense table apart from the armor table (Pathfinder Player Core p. 271) while Starfinder has both in one (Starfinder Player Core p. 245), so Starfinder may differ on purpose. No Pathfinder page read states a rule for every item of the category. Starfinder's natural armor has wording that can be read as counting the flight suit as armor: "You can wear a flight suit, but you can't wear other armor." (Starfinder Player Core p. 75; Starfinder Galactic Ancestries pp. 19, 101, 200; p. 194 says the same of a flight suit worn over an exoskeleton), and "You can wear flight suits, but no other armor." (Starfinder Galactic Ancestries p. 197). This doesn't settle it, since "other" can also mean other than the character's own plates or shell. Nor does the Player Core FAQ, which says Shielding Skin doesn't stack with armor and is meant for unarmored characters, without mentioning armor of the unarmored category.
- **Implemented in:** sf2e-schema `SELECTOR_TARGET_UNARMORED` annotation; MODEL-051, MODEL-059, MODEL-062, BUILD-022, BUILD-024, BUILD-036, BUILD-041.
- **Revisit when:** errata or a FAQ says whether armor of the unarmored category counts as wearing armor.

### RULING-043

The hands an installed weapon uses come from the slot it is installed in.

- **Question:** How many hands does a weapon take when it is installed in another item or in the body?
- **Official text:** "You're always wielding a weapon installed in your weapon mount." (Starfinder Tech Core p. 18). "You can deploy the installed weapon with an Interact action, allowing you to wield it in one hand while holding the briefcase." (Starfinder Absalom Station p. 121).
- **Status:** ambiguous
- **Ruling:** The slot states the number, whatever the weapon prints: 0 for the weapon mount and 1 for the assault briefcase. The briefcase's one hand is besides the hand that holds the briefcase, so firing its weapon takes two. The sentence can also be read as one hand for both.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources, with the online check on the briefcase's second hand: no official answer.
- **Implemented in:** MODEL-056, BUILD-036.
- **Revisit when:** errata or a FAQ gives the hands for either item.

### RULING-044

Bulk for other sizes follows the tables on Player Core p. 235, not its text.

- **Question:** How does Bulk change for a character who isn't Small or Medium, when the page's tables and text disagree?
- **Official text:** "Because the way that a creature treats Bulk and the Bulk of gear sized for it scale the same way, Tiny or Large (or larger) creatures can usually wear and carry about the same amount of gear as a Medium creature." (Starfinder Player Core p. 235). The Bulk Conversions and Differently Sized Items tables on the same page don't give that result for light items.
- **Status:** sources-conflict
- **Ruling:** The tables apply as printed: an item's Bulk changes with the size it is made for, and the character then counts that Bulk by their own size. The sentence is a summary ("usually", "about") and changes no number.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: no entry on p. 235. Pathfinder's Items and Sizes (Pathfinder Player Core p. 270, <https://2e.aonprd.com/Rules.aspx?ID=2163>) has the same tables and doesn't settle the conflict with the sentence.
- **Implemented in:** BUILD-032, BUILD-044.
- **Revisit when:** errata or a FAQ changes Player Core p. 235.

### RULING-045

A light item counts as 1/2 Bulk for a Tiny character.

- **Question:** How much Bulk is a light item to a Tiny character?
- **Official text:** "A Tiny creature doesn't treat any items as having negligible Bulk." and "One made for a Tiny creature still costs 20 credits (due to its intricacy) and has 1/2 Bulk (rounding down to light Bulk)." (Starfinder Player Core p. 235).
- **Status:** rules-silent
- **Ruling:** A light item is 1/2 Bulk. The tables give it no value for a Tiny creature, and 1/2 is what the page's example gives a 1-Bulk weapon made for a Tiny creature before rounding it to light.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: no entry on p. 235. Pathfinder's Items and Sizes (Pathfinder Player Core p. 270, <https://2e.aonprd.com/Rules.aspx?ID=2163>) doesn't settle it: its tables give a light item no value for a Tiny creature either, and its example is the same.
- **Implemented in:** BUILD-032, BUILD-044.
- **Revisit when:** errata or a FAQ gives light items a value for Tiny creatures.

### RULING-046

A container's capacity follows its own size; the Bulk it ignores follows the character's.

- **Question:** How do a container's two Bulk numbers change when the container or the character isn't Small or Medium?
- **Official text:** "A container holds up to 4 Bulk and the first 2 Bulk of those items don't count against your Bulk limits." (Starfinder Player Core p. 238). Player Core p. 235 covers only creatures and items.
- **Status:** rules-silent
- **Ruling:** A container made for another size holds what a creature of that size would count as its capacity. A Large backpack holds 8 Bulk, or 89 ordinary 1-Bulk items, since a Large creature counts each as light and ten make 1 Bulk. The Bulk it ignores is counted at the character's size, because p. 238 sets it against "your Bulk limits". A slot in the body isn't made for a size and keeps its printed numbers.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: no entry on containers and size.
- **Implemented in:** MODEL-056, BUILD-032, BUILD-044.
- **Revisit when:** errata or a FAQ covers containers of other sizes.

### RULING-047

A Bulk threshold in a rule compares the item's printed Bulk.

- **Question:** When a rule depends on an item's Bulk, does the size the item is made for change the comparison?
- **Official text:** "While using your hands to wield any weapon or device whose Bulk is 2 or higher, you are clumsy 1." (Starfinder Galaxy Guide p. 137). "However, each of the telekinetic hands can wield only items of 1 Bulk or less." (Starfinder Galaxy Guide p. 141). Against: "A weapon's Bulk is increased or decreased if it's sized for creatures that aren't Small or Medium size, following the rules on page 235." (Starfinder Player Core p. 254).
- **Status:** ambiguous
- **Ruling:** The printed Bulk counts, whatever size the item is made for and without the 1 Bulk armor adds when carried. A Large character's own knife still counts as light.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: no entry on Bulk thresholds and size.
- **Implemented in:** MODEL-051, MODEL-060, BUILD-036, BUILD-040, BUILD-044.
- **Revisit when:** errata or a FAQ says which Bulk a threshold compares.

### RULING-048

Parts of the body with negligible Bulk count nothing, even for a Tiny character.

- **Question:** A Tiny character counts negligible items as light. Does that include unarmed attacks, implanted augmentations and armor that can't be removed?
- **Official text:** "A Tiny creature doesn't treat any items as having negligible Bulk." (Starfinder Player Core p. 235). "An unarmed attack uses your body rather than a manufactured weapon." (Starfinder Player Core p. 258). "Once installed, they become part of your body" (Starfinder Player Core p. 288).
- **Status:** rules-silent
- **Ruling:** No. They are part of the body and not carried, so when their Bulk is negligible they add nothing at any size.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: no entry on the Bulk of body parts.
- **Implemented in:** BUILD-032, BUILD-044.
- **Revisit when:** a book gives an implanted augmentation or natural armor Bulk for Tiny characters.

### RULING-049

Armor's extra Bulk when carried and Walking Armory's cut apply before the change for size.

- **Question:** In what order do changes to armor's Bulk apply when the armor is made for another size?
- **Official text:** "A suit of armor that's carried usually has 1 more Bulk than what's listed here (or 1 Bulk total for armor of light Bulk). An armor's Bulk is increased or decreased if it's sized for creatures that aren't Small or Medium in size, following the rules on page 235." (Starfinder Player Core p. 245).
- **Status:** ambiguous
- **Ruling:** The 1 Bulk for being carried is added, or Walking Armory's 1 Bulk removed, first; the result then changes for size. That is the order p. 245 states them in. It can also be read as resizing the listed Bulk first.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on the order. Pathfinder doesn't settle it: it has the same two sentences in the same order and states no order of operations (Pathfinder Player Core p. 271, <https://2e.aonprd.com/Rules.aspx?ID=2176>).
- **Implemented in:** BUILD-034, BUILD-044.
- **Revisit when:** errata or a FAQ gives the order.

### RULING-050

A container inside another counts toward the outer one's capacity with everything in it.

- **Question:** Does the Bulk an inner container ignores also stay out of the outer container's capacity, and where does the content of an extradimensional space count?
- **Official text:** "A container holds up to 4 Bulk and the first 2 Bulk of those items don't count against your Bulk limits." (Starfinder Player Core p. 238). "it creates a circular portal to an extradimensional pocket space. The space's capacity depends on the device's type." (Starfinder Player Core p. 284). What a living hologram stores in its core doesn't add to the core's Bulk (Starfinder Tech Core p. 9). Against: the null-space pocket "allows the user to stow a single item of 2 Bulk or less into an extradimensional space", and its Bulk is "(bulk of weapon)" (Starfinder Absalom Station p. 122). "An extradimensional effect placed inside another extradimensional space ceases to function until it's removed." (Starfinder Player Core p. 447).
- **Status:** ambiguous
- **Ruling:** The outer container counts the inner one and all its content, since the Bulk a container ignores is only for the character's limits. What is in an extradimensional space counts only toward that space's own capacity; Tech Core p. 9 says so for one such space, and Player Core p. 284 doesn't say for the null space chamber. An item whose own entry gives its Bulk by its contents follows that entry, the specific rule over the general one: what is in a null-space pocket counts for the wearer. An extradimensional space in the body (Starfinder Galactic Ancestries pp. 53, 161) follows the general rule: its content counts only there. A space inside another one stops working (Player Core p. 447); the builder doesn't check this and counts the inner space as if it worked. RULING-021 covers which effects of the items in such spaces apply.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on nested containers. Pathfinder supports the ruling on extradimensional spaces, by one item's rule: a spacious pouch keeps its Bulk whatever it holds (Pathfinder GM Core p. 276, <https://2e.aonprd.com/Equipment.aspx?ID=3032>). It doesn't settle nested containers: its backpack's entry says nothing on them (Pathfinder Player Core p. 287, <https://2e.aonprd.com/Equipment.aspx?ID=2704>).
- **Implemented in:** MODEL-056, BUILD-034, BUILD-044.
- **Revisit when:** errata or a FAQ covers nested containers or the Bulk of extradimensional content.

### RULING-051

Each item's changed Bulk is rounded down, and fractions of light items are added up before the total is rounded down.

- **Question:** Where is Bulk rounded when an item, a container or a limit gives a fraction?
- **Official text:** "Always round down unless otherwise specified." (Starfinder Player Core p. 391). "Ten light items count as 1 Bulk, and you round down fractions (so 9 light items count as 0 Bulk, and 11 light items count as 1 Bulk)." (Starfinder Player Core p. 234). "An item that would have its Bulk reduced below 1 has light Bulk." (Starfinder Player Core p. 235).
- **Status:** ambiguous
- **Ruling:** The general rule applies to each item's changed Bulk, the Bulk a container ignores, the two Bulk limits and the total. An item with a numeric Bulk whose changed Bulk is below 1 is light, not 0; a light item made for a Tiny creature is negligible, as the table on page 235 gives. Fractions of light items are added up before the total is rounded. Pages 234 and 235 state rounding only for light items.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on rounding Bulk. Pathfinder is consistent with the ruling, but doesn't settle where to round: it has the same rules on light items, on rounding down by default and on items reduced below 1 Bulk (Pathfinder Player Core p. 269, <https://2e.aonprd.com/Rules.aspx?ID=2155>; p. 398, <https://2e.aonprd.com/Rules.aspx?ID=2266>; p. 270, <https://2e.aonprd.com/Rules.aspx?ID=2163>).
- **Implemented in:** BUILD-034, BUILD-044.
- **Revisit when:** errata or a FAQ says where Bulk is rounded.

### RULING-052

A size limit the ancestry has already passed changes nothing.

- **Question:** Does "no smaller than Small" make a Tiny ancestry Small?
- **Official text:** "You're one size smaller than your ancestry but no smaller than Small." (Starfinder Galactic Ancestries p. 217).
- **Status:** ambiguous
- **Ruling:** No. The limit stops the change at Small and doesn't raise a size that is already below it, so a Tiny ancestry stays Tiny.
- **Decided by:** recorded default, no official answer found (2026-12-19)
- **Evidence searched:** Gear sources, with the online check on p. 217: no official answer.
- **Implemented in:** MODEL-060, BUILD-032.
- **Revisit when:** errata or a FAQ addresses Galactic Ancestries p. 217.

### RULING-053

A cut to worn armor's Bulk never raises light armor to 1 Bulk.

- **Question:** Does Walking Armory's "minimum of 1" change armor of light Bulk?
- **Official text:** "reduce that armor's Bulk by 1 (to a minimum of 1)" (Starfinder Player Core p. 153).
- **Status:** ambiguous
- **Ruling:** No. The rule reduces Bulk, so armor already below 1 Bulk keeps its own.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on Walking Armory.
- **Implemented in:** MODEL-060, BUILD-044.
- **Revisit when:** errata or a FAQ addresses Walking Armory.

### RULING-054

Installed items count toward Bulk unless their slot includes them.

- **Question:** Does an upgrade or weapon installed in another item add its own Bulk?
- **Official text:** "Usage installed in armor; Bulk 1" (Starfinder Player Core p. 268). "Usage installed in a weapon with the kickback trait; Bulk 1" (Starfinder Player Core p. 272). "Bulk 2 (including installed weapon)" (Starfinder Absalom Station p. 121).
- **Status:** ambiguous
- **Ruling:** Yes. Player Core prints a Bulk for items that only exist installed, and the assault briefcase states its exception. Data marks the slots that include their content.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on the Bulk of installed items.
- **Implemented in:** MODEL-056, BUILD-044.
- **Revisit when:** errata or a FAQ says whether installed items add Bulk.

### RULING-055

A Huge or Gargantuan item always costs 4 or 8 times its price, except for a material's own price.

- **Question:** Which items made for a Huge or Gargantuan creature keep their listed price?
- **Official text:** "Higher-level magic and tech items that cost significantly more than 8 times the cost of a mundane item use their listed Price regardless of size. Precious materials, however, have a Price based on the Bulk of the item" (Starfinder Player Core p. 235).
- **Status:** deviation
- **Ruling:** The multiplier applies to every item, including the costly magic and tech items the page exempts: it prints no threshold for "significantly more" and doesn't say which mundane item to compare. A precious material's price follows the item's Bulk and isn't multiplied.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on p. 235 or a threshold. Pathfinder's Items and Sizes (Pathfinder Player Core p. 270, <https://2e.aonprd.com/Rules.aspx?ID=2163>) doesn't settle the threshold: it exempts costly higher-level magic items too and prints none, so the ruling departs from its text as it does from Starfinder's. It supports the ruling on precious materials, whose price follows the item's changed Bulk.
- **Implemented in:** BUILD-039.
- **Revisit when:** errata or a FAQ gives a threshold.

### RULING-056

Granted items are free unless the rule charges for them; an upgrade costs the difference.

- **Question:** What does an item granted by a feat, class feature or background cost, and what does improving it cost?
- **Official text:** "You don't need to pay the credits to purchase this starting weapon" (Starfinder Tech Core p. 18). "You gain an augmentation at no cost." (Starfinder Galaxy Guide p. 156). "You can improve the grade of this augmentation as normal by paying the difference in credits between its current grade and the intended grade." (Starfinder Tech Core p. 27). "When you swap out the augmentation, you must pay the difference between the original and new augmentation each time you upgrade." (Starfinder Player Core p. 216).
- **Status:** rules-silent
- **Ruling:** No page gives a general rule, so the printed cases set it. A granted item costs nothing unless its rule says otherwise, and raising its grade costs the difference in price. Where a rule also makes the upgrades free, the player enters them as found.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: the Player Core Errata includes installation in an augmentation's price; no entry on the cost of granted items.
- **Implemented in:** MODEL-057, BUILD-039.
- **Revisit when:** errata or a book gives a general rule for the cost of granted items.

### RULING-057

Bought and found items never meet prerequisites; a granted item can, unless its effect is temporary or depends on gear.

- **Question:** Can something an item gives, such as a proficiency, meet the prerequisite of a feat or other option?
- **Official text:** "Since this proficiency is temporary, you can't use it as a prerequisite for a skill increase or a permanent character option like a feat." (Starfinder Tech Core p. 115, memory expansion). "Since the feat is temporary, you can't use it as a prerequisite for a permanent character option like another feat." (Starfinder Tech Core p. 118, forceful evolution).
- **Status:** ambiguous
- **Ruling:** Tech Core says it of two augmentations, because what they give is temporary, however the augmentation was obtained; no page gives a rule for other items. An item that was bought or found can be lost or sold, so all it gives counts as temporary and meets no prerequisite. An item granted by a character option comes with that option, so what it always gives can meet one, with two exceptions. (a) An effect that depends on the character's gear doesn't: one of an item the file replaces, of a grade variant with its own effects, of an item that is `elsewhere` or on a companion, or behind a loadout term. The builder works those out after it has checked prerequisites. (b) An effect whose own text says it can't be a prerequisite doesn't, such as those two. Data enters it as `WHILE_EQUIPPED`, not `PASSIVE`, and no `WHILE_EQUIPPED`, `WHILE_HELD`, `WHILE_WIELDED` or `WHILE_INVESTED` effect meets one.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no general rule on items and prerequisites. Pathfinder supports only exception (b), and through a feat, not an item: the temporary proficiency from Ancestral Longevity can't meet a prerequisite for a permanent option (Pathfinder Player Core p. 48, <https://2e.aonprd.com/Feats.aspx?ID=4405>). No general rule on items was found.
- **Implemented in:** sf2e-schema `ACTIVATION_PASSIVE` annotation; MODEL-062, BUILD-002, BUILD-037.
- **Revisit when:** errata or a book says when an item meets a prerequisite.

### RULING-058

Clumsy from an oversized weapon is shown as a note and changes no number.

- **Question:** Does the sheet apply the clumsy condition to a character who wields a weapon made for a larger creature?
- **Official text:** "In most cases, Small or Medium creatures can wield a Large weapon, though it's unwieldy, giving them the clumsy 1 condition" (Starfinder Player Core p. 235).
- **Status:** deviation
- **Ruling:** The builder doesn't track conditions, so it names the condition in a note on the attack and leaves the statistics unchanged.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on oversized weapons. The rule itself is clear. Pathfinder's Items and Sizes (Pathfinder Player Core p. 270, <https://2e.aonprd.com/Rules.aspx?ID=2163>) supports the rule, with the same condition for an oversized weapon; showing it as a note is this project's choice.
- **Implemented in:** BUILD-042.
- **Revisit when:** the sheet applies conditions.

### RULING-059

Shields take no armor or weapon upgrades.

- **Question:** Can upgrades be installed in a shield?
- **Official text:** "A shield can't have armor or weapon upgrades added to it." (Starfinder Player Core p. 250). Against: "Armor, shields and weapons gain more upgrade slots as they improve." (Starfinder Player Core p. 236). "While the upgrades in Player Core are exclusively for armor and weapons, you can design bespoke upgrades that apply to other items when necessary." … "only armor and weapons can get additional upgrade slots" (Starfinder GM Core p. 137). The battlement trait: "The included weapon can be improved like other weapon and have weapon upgrades installed but starts with 0 upgrade slots." (Starfinder Tech Core p. 92).
- **Status:** sources-conflict
- **Ruling:** The specific rule on p. 250 wins: a shield has no upgrade slots at any grade. A shield that is itself installed as an armor or weapon upgrade isn't affected, and neither is a weapon built into a shield, as with the battlement trait: it has its own upgrade slots. The optional conversion of archaic shields on GM Core p. 252 is not modelled.
- **Decided by:** user (2026-12-19)
- **Evidence searched:** Gear sources: no entry on shield upgrades. Pathfinder supports the ruling through runes, its nearest equivalent of upgrades: a shield can't have weapon, armor or property runes, only the reinforcing rune made for shields (Pathfinder GM Core p. 224, <https://2e.aonprd.com/Rules.aspx?ID=3161>; p. 232, <https://2e.aonprd.com/Rules.aspx?ID=3173>), and an attached shield boss or shield spikes can have runes (Pathfinder Player Core p. 274, <https://2e.aonprd.com/Rules.aspx?ID=2185>).
- **Implemented in:** MODEL-054, MODEL-056, BUILD-034; sf2e-data DATA-015.
- **Revisit when:** errata changes Player Core p. 236 or 250, or a book prints an upgrade for shields.

### RULING-060

A prerequisite that reads the character's gear isn't checked; the pick stands and is flagged as unverified.

- **Question:** How is a prerequisite judged that depends on the items a character has on, the category of their armor or their free hands?
- **Official text:** "Prerequisites You have no augmentations that count against your augmentation limit." (Starfinder Galactic Ancestries p. 74, At Home In My Body).
- **Status:** deviation
- **Ruling:** The builder judges prerequisites before it works out the loadout, and the loadout can change at any time, while the pick is permanent. So a gear term, an armor category term or a comparison that reads free hands is neither met nor failed in a prerequisite. The pick stands, flagged as unverified, and the player checks it. If another part of the prerequisite is enough to fail it, the pick still fails. No page read says what happens to a feat when a change of gear breaks its prerequisite; the books say it only of retraining (Starfinder Player Core p. 433).
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-19)
- **Evidence searched:** Gear sources: no entry on prerequisites that read gear; the only prerequisites they correct are those of two dedication feats and Ready for Trouble (Starfinder Galaxy Guide p. 120), and none of the three reads gear. In the corpus, At Home In My Body is the only such prerequisite found. Pathfinder doesn't settle it: it has the same retraining rule (Pathfinder Player Core p. 440, <https://2e.aonprd.com/Rules.aspx?ID=2447>), and no prerequisite that reads worn or wielded items was found. The online check found no official answer: the community forums have only players' opinions, which are split (<https://paizo.com/threads/rzs43uks>), and the Archives of Nethys pages on retraining (<https://2e.aonsrd.com/rules/496-retraining>) and the implant limit (<https://2e.aonsrd.com/rules/270-implant-limit>) don't say. Paizo's Starfinder FAQ and errata page, searched for "prerequisite" on 2026-12-19, has no Second Edition entry on losing a prerequisite or on one that reads gear.
- **Implemented in:** sf2e-schema `TERM_KIND_GEAR`, `TERM_KIND_ARMOR_CATEGORY` and `REF_KIND_FREE_HANDS` annotations; MODEL-062, BUILD-020.
- **Revisit when:** errata or a book says when such a prerequisite must hold, or the builder judges prerequisites after the loadout.

### RULING-061

A shoddy shield gives a −2 item penalty to AC while it is raised, with or without cover.

- **Question:** Does a shoddy shield lower the AC of a character who raises it, and does that add to the penalty of shoddy armor?
- **Official text:** "Attacks and checks involving a shoddy item take a –2 item penalty. This penalty also applies to any DCs that a shoddy item applies to (such as the AC provided when wearing shoddy armor or the DC to break out of shoddy manacles)." (Starfinder Player Core p. 237). "When a creature attacks you, your Armor Class is the DC for that attack roll." (Starfinder Player Core p. 244). Against: "You take an item penalty when you wear shoddy (page 237) armor." (Starfinder Player Core p. 396), which names no shield.
- **Status:** ambiguous
- **Ruling:** AC is the DC of an attack, and a raised shield applies to it, so the rule on p. 237 covers the shield; its examples don't make a full list. The penalty is a −2 item penalty beside the shield's circumstance bonus, which stays as printed. Taking cover behind the shield raises the same AC, so the same penalty holds and doesn't count twice. Item penalties don't add up, so shoddy armor and a raised shoddy shield give −2 together. A shield that is only held applies to no DC and gives no penalty. Its Speed penalty stays as printed, since only a suit of armor has a check penalty that gets worse.
- **Decided by:** recorded default, no answer in the errata or FAQ (2026-12-20)
- **Evidence searched:** The corpus's errata, which have no entry on shoddy items or on Armor Class; no passage in the corpus names a shoddy shield. Pathfinder has the same rule with the same two examples and no shield (<https://2e.aonprd.com/Rules.aspx?ID=2162>), and there too a shield gives its bonus only while it is raised (<https://2e.aonprd.com/Rules.aspx?ID=2180>); a web search found no official answer. Paizo's Starfinder FAQ and errata page, its full text with the collapsed entries searched for "shoddy" on 2026-12-20, has no entry on it (<https://paizo.com/starfinder/faq>).
- **Implemented in:** BUILD-041.
- **Revisit when:** errata or a book says what a shoddy shield does.

### RULING-062

A compact shield can be raised while its hand holds a light object it doesn't wield, a weapon included.

- **Question:** Can a compact shield be raised while its hand holds a light weapon that it doesn't wield?
- **Official text:** "You can Raise a Shield with your compact shield as long as you have that hand free or are holding, but not wielding, a light object in that hand." (Starfinder Player Core p. 250, Shield Traits). Against: "you can Raise a Shield with a compact shield or irising shield if the hand is free or if it's holding a light object that's not a weapon." (Starfinder Player Core p. 250, Shields).
- **Status:** sources-conflict
- **Ruling:** The compact trait is the specific rule and the Shields text the general one, so the trait's wording wins: the hand may hold any light object it doesn't wield. The note on a wielded compact shield says so. If the Shields text is right instead, the note wrongly lets a compact shield be raised while that hand holds a light weapon it doesn't wield.
- **Decided by:** recorded default, no official answer found (2026-12-20)
- **Evidence searched:** The corpus, for both passages and any other text on compact shields; its errata have no entry on the compact trait or on Raise a Shield.
- **Implemented in:** BUILD-041.
- **Revisit when:** errata or a book makes the two passages agree.

### RULING-063

A propulsive weapon adds half the Strength modifier to damage, a negative one included, rounded down.

- **Question:** Does a propulsive weapon add half a negative Strength modifier, all of it, or none, and how is half rounded?
- **Official text:** "Ranged damage roll = damage die of weapon (+ Strength modifier for a thrown weapon or half Strength modifier for a propulsive weapon) + bonuses + penalties" (Starfinder Player Core pp. 253, 398). "Always round down unless otherwise specified." (Starfinder Player Core p. 391).
- **Status:** rules-silent
- **Ruling:** Player Core prints no propulsive trait entry, only the formula, which halves the modifier whatever its sign, and halves round down: Strength −3 gives −2. Pathfinder's propulsive trait adds a negative modifier in full, but Starfinder doesn't print that. If this is wrong, a creature's propulsive attack is off by 1; no Player Core weapon has the trait.
- **Decided by:** recorded default, no official answer found (2026-12-20)
- **Evidence searched:** The corpus, for a propulsive trait entry, which it has none of; the trait appears only in the formula and in creatures' stat blocks (Alien Core). Pathfinder's Player Core trait entry, which is summarised here, not followed.
- **Implemented in:** BUILD-042.
- **Revisit when:** a Starfinder book prints a propulsive trait entry.

### RULING-064

Mind Over Matter's Bulk cap covers holding as well as wielding.

- **Question:** Mind Over Matter's telekinetic hands "can wield only items of 1 Bulk or less". Can they hold a heavier item?
- **Official text:** "However, each of the telekinetic hands can wield only items of 1 Bulk or less." (Starfinder Galaxy Guide p. 141). "Your telekinetic hands can hold and wield objects heavier than 1 Bulk [...] When the duration ends, you become fatigued for 1 minute, and your telekinetic hands drop any objects they can no longer hold." (Starfinder Galaxy Guide p. 142, Telekinetic Titan).
- **Status:** sources-conflict
- **Ruling:** The cap covers holding and wielding: a telekinetic hand neither holds nor wields an item of more than 1 Bulk. Telekinetic Titan's lifting the cap for holding, and its hands dropping what they can no longer hold, only make sense if holding was capped. If this is wrong, a contemplative holding a 2-Bulk item in a telekinetic hand gets a false `too-many-hands` warning.
- **Decided by:** recorded default, no official answer found (2026-12-20)
- **Evidence searched:** The corpus, for Mind Over Matter and the other contemplative feats that name the telekinetic hands (Galaxy Guide pp. 141–143).
- **Implemented in:** BUILD-040.
- **Revisit when:** errata or a FAQ says whether the telekinetic hands may hold heavier items.

### RULING-065

Where the table of a weapon or shield doesn't give its hands, the number comes from the rest of the rules, and the injection shotgun takes 2.

- **Question:** How many hands does a weapon or shield take when the table that lists it has no Hands column or leaves the cell blank?
- **Official text:** by kind of item.
  - Held shields: "Your character must be wielding a shield in one hand to make use of it" … "Most shields must be held in one hand, so you can't hold anything with that hand and Raise a Shield" (Starfinder Player Core p. 250). The shield table has no Hands column (p. 251), but a shield attacks with the statistics of the shield bash (p. 250), whose row prints Hands 1 (p. 264). The Lissalan barrier prints "held in 1 hand" as its usage (Starfinder Tech Core p. 93).
  - Compact and retractable shields: a compact shield can be raised "as long as you have that hand free or are holding, but not wielding, a light object in that hand" … "While the shield is deployed, it has the compact trait." (Starfinder Player Core pp. 250–251, the second of a retractable shield).
  - Shields that aren't held: "Some shields aren't held but are installed as armor or weapon upgrades." (Starfinder Player Core p. 250). "You can Raise a Shield with an independent obstructobot" … "without a free hand." (Starfinder Tech Core p. 93). "This shield doesn't need to be held in your hand" (Starfinder Galactic Ancestries p. 39, of the Chitinous Shield).
  - Solar strike: "a solar strike unarmed attack that requires a free hand to use unless you have manifested energy wings" (Starfinder Galaxy Guide p. 164).
  - Installed weapons: "An installed weapon must be combined with another piece of gear to be used." (Starfinder Tech Core p. 111). Their table has no Hands column.
  - Injection shotgun: its Hands cell is blank (Starfinder Tech Core p. 100).
- **Status:** rules-silent
- **Ruling:** The data uses these numbers.
  - **1** for a held shield, as the shield bash row prints (Starfinder Player Core pp. 250, 264).
  - **1** for a shield with the `compact` or `retractable` trait: it doesn't take up the hand, but raising it needs that hand (Starfinder Player Core pp. 250–251). Such shields are the compact, irising and phase shields (p. 251) and the beauty barrier, overlord buckle and watchful timepiece (Starfinder Tech Core p. 93).
  - **0** for a shield that isn't held: one with the `installed` trait, the independent obstructobot and the Chitinous Shield.
  - **1** for the solar strike. That it needs no hand with the energy wings out isn't in the number.
  - **0** for an installed weapon, since the item it is installed in is what the character holds or wears. Where a slot gives a number for the weapon in it, that one counts (RULING-043).
  - **2** for the injection shotgun. This is a default taken from Archives of Nethys, not a printed value.
- **Decided by:** user (design approval, 2026-12-24)
- **Evidence searched:** The corpus's errata and FAQ for Player Core and Galaxy Guide and the Winter 2025 errata post, on 2026-12-25: no entry on the hands of any of these. The corpus has no errata file for Tech Core or Galactic Ancestries. Archives of Nethys gives 2 hands for the injection shotgun, with Tech Core p. 100 as the source (accessed 2026-12-25, <https://2e.aonsrd.com/equipment/weapons/122-injection-shotgun>).
- **Implemented in:** sf2e-data DATA-002 and `sources/README.md`.
- **Revisit when:** errata or a FAQ fills in one of these values.

### RULING-066

A grant of a named feat is enough, also when the character doesn't meet its prerequisite; a feat the player picks, or gains through an archetype feat, needs it unless the entry waives it.

- **Question:** An entry gives a named feat without waiving its prerequisite, and the character doesn't meet it. Do they have the feat?
- **Official text:** for, and against.
  - For: prerequisites are what you must have "to select this rules element" (Starfinder Player Core p. 16) and conditions "to select that feat" (p. 41).
  - Against: of an archetype feat that "lets you select another feat", "You must always meet any prerequisites of the feat you gain in this way." (Starfinder Player Core p. 174). "Many feats and other abilities can be taken only if you meet their prerequisites." (Starfinder Player Core p. 452).
  - Against, by contrast: other entries waive in words. "You gain the Quick Squeeze feat, even if you aren't trained in Acrobatics." (Starfinder Player Core p. 80, Tunnel Ysoki), where Early Stage Barathu (p. 47) gives the same feat with no waiver.
  - Waivers of the two other kinds: "even if you don't meet the feat's prerequisites" (Starfinder Galactic Ancestries p. 43, Adorable Face, a pick between two feats) and "even if you don't meet the prerequisites" (Starfinder Tech Core p. 69, Pharmacologist Dedication).
- **Status:** ambiguous
- **Ruling:** A grant of a named feat is enough, also when its prerequisite isn't met and the entry prints no waiver: the grant leaves nothing to select, and four backgrounds give a feat whose prerequisite they don't supply, so their own feat would often be lost. The data sets `ignorePrerequisites` on such a grant. A feat picked from a granted choice needs its prerequisite unless the entry waives it, as Adorable Face does (Starfinder Galactic Ancestries p. 43). A feat gained through an archetype feat needs its prerequisite too, unless the entry waives it, as Pharmacologist Dedication does (Starfinder Tech Core p. 69). If this is wrong, a character has a feat they don't qualify for. The level-1 entries found that give a named feat with no waiver and don't supply its prerequisite:
  - Starfinder Player Core: Early Stage Barathu (p. 47), Metabolic Manipulation (p. 48), Akitonian Kasatha and Kasath Survivalist (p. 55), Skitter Raised and Hug Master (p. 72), Tech Support (p. 96).
  - Starfinder Galactic Ancestries: Generic Dictionary (p. 20), Bloodfilter Orocoran (p. 164), Nonthreatening Visage (p. 190), Hylaxian Diplomat Trox (p. 194).
  - Starfinder Galaxy Guide: Xenobiologist (p. 97).
  - Starfinder Tech Core: Getaway Driver and Maker (p. 31).
- **Decided by:** user (2026-12-26)
- **Evidence searched:** On 2026-12-26: the corpus's errata and FAQ for Player Core and Galaxy Guide and the Winter 2025 errata post, Paizo's Pathfinder and Starfinder FAQ pages and Archives of Nethys for both games: no answer, and the entries stand on Archives of Nethys with no waiver or note (it gives Getaway Driver and Maker a choice of trained skills where the book prints one; neither version supplies the prerequisite). Pathfinder's Player Core (pp. 15, 215), summarised here, not followed, has the same general texts and no rule either way for a granted feat. The Paizo forums and Reddit couldn't be searched, so a developer's answer may exist. The list of entries comes from comparing each level-1 entry that grants a named feat with the feat's printed prerequisite; it goes by wording, so an unusual entry can be missed.
- **Implemented in:** BUILD-019, MODEL-039 and the data of each book.
- **Revisit when:** errata, a FAQ or a developer says whether a granted feat needs its prerequisite.

### RULING-067

A spell that a feat adds above the ranks a character can cast joins the spell list at once, and the repertoire when they can cast its rank.

- **Question:** Divine Bond and Xenodruid Bond list spells of ranks a low-level mystic can't cast. Are those in the repertoire at once?
- **Official text:** "add the listed cleric spells (pages 35–39) to your spell list and spell repertoire as signature spells" (Starfinder Player Core p. 121, Divine Bond; Xenodruid Bond, pp. 121–122, has the same words for its own list). "The collection of spells you can cast is called your spell repertoire." (Starfinder Player Core pp. 117, 165).
- **Status:** ambiguous
- **Ruling:** Every listed spell joins the spell list when the feat is taken. Each joins the repertoire once the character has a spell slot of its rank or higher. Until then the sheet lists it, marked as not castable. The feats print no such limit, so the literal text could put them all in the repertoire at once. The spells the character can cast are the same either way; a spell in the repertoire is also recognized without a check when someone casts it (Starfinder Player Core p. 301).
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: no answer. Every comparable Pathfinder list found adds a spell to the repertoire only when its rank can be cast: the oracle's Divine Access and mysteries, sorcerer bloodlines, the psychic's conscious minds and the animist's apparitions. No feat was found that puts a spell in a repertoire before it can be cast.
- **Implemented in:** BUILD-053; sf2e-schema MODEL-064.
- **Revisit when:** errata, a FAQ or a developer says when these feats' spells join the repertoire.

### RULING-068

A pick can't repeat a spell the entry already has at that rank; a spell that a feat adds to that entry merges with the pick and gives no replacement.

- **Question:** Can a player pick a spell their class, subclass or an earlier pick already gives at the same rank, and what happens when a later grant repeats a pick?
- **Official text:** "You can add a spell to your spell repertoire at more than a single rank so that you have more options when casting it." (Starfinder Player Core p. 296). "Each time, you must select a different cantrip." (Starfinder Player Core p. 86, Death-Touched Caster). "If you do, you must select a different spell." (Starfinder Galactic Ancestries p. 7, Ancestral Cantrip).
- **Status:** rules-silent
- **Ruling:** A pick is refused when the entry's own fixed spells, the class, a class feature, the subclass, a preset or an earlier pick gives the same entry the same spell at the same rank. The same spell at another rank, or in another entry, is legal. When a feat adds a spell that the entry already has, the entry has it once, with every source and any mark that one of them has, and the player gets no other spell for it: the same feats give a replacement for a repeated skill and say nothing of a spell. Ancestral Cantrip and Death-Touched Caster each need different cantrips within themselves, not across the two.
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: no answer, and no text that forbids or allows a repeat at one rank. In Pathfinder, apparitions that share a spell merge with no replacement, and an option that means to give one says so (Time Mage Dedication).
- **Implemented in:** BUILD-053, BUILD-056.
- **Revisit when:** errata or a FAQ says what a repeated spell gives, or an option prints its own replacement.

### RULING-069

Adapted Cantrip replaces only a cantrip the player picked, and a cantrip that is on your own list as well as another's qualifies.

- **Question:** Which cantrip can Adapted Cantrip replace, does a cantrip on both lists count as from "a magical tradition other than your own", and what does a prepared caster replace?
- **Official text:** "Choose one cantrip from a magical tradition other than your own. If you prepare spells, you can choose this spell when you prepare your cantrips, in addition to your other options. If you have a spell repertoire, replace one of your cantrips known with the chosen spell." (Starfinder Player Core p. 52). "This spell can be a cantrip, but you can't swap out epiphany spells or connection spells." (Starfinder Player Core p. 117, of swaps when gaining a level; p. 165 says the same of a paradox's spells).
- **Status:** ambiguous
- **Ruling:** It replaces one of the cantrips the player picked, never one the connection or paradox gives, by analogy with the level-up swap. The literal text, "one of your cantrips known", is wider. A cantrip on your tradition's list and on another's qualifies. A cantrip that a preset fills in, or that itself replaced another, isn't one the player picked. A caster whose repertoire comes from no choice of theirs has nothing to replace. A prepared caster replaces nothing and can prepare the cantrip as well as their other options.
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: no official answer. Pathfinder prints the same feat. The one community answer found, on RPG Stack Exchange for the older rules, also says that a bloodline's cantrip can't be replaced. Nothing was found on a cantrip that is on both lists.
- **Implemented in:** BUILD-053, BUILD-056; sf2e-schema MODEL-064, MODEL-066.
- **Revisit when:** errata or a FAQ changes the feat or says which cantrips it can replace.

### RULING-070

The cantrips of Ancestral Cantrip are innate spells.

- **Question:** Ancestral Cantrip never says that its cantrip is an innate spell. Which attribute and proficiency does it use?
- **Official text:** "Choose one cantrip from your ancestry's magic entry. You can cast that cantrip at will." (Starfinder Galactic Ancestries p. 7). "Certain spells are natural to your character, typically coming from your ancestry or a magic item. They're called innate spells." (Starfinder Player Core p. 297). "Whenever you gain an innate spell from a bantrid ancestry feat" (Starfinder Galactic Ancestries p. 88).
- **Status:** ambiguous
- **Ruling:** Yes: an innate spell, with Charisma and trained proficiency. Without that, a character who isn't a spellcaster would have no attribute or proficiency for it. The bantrid and madrosarai heritages speak of innate spells from their ancestry feats (Starfinder Galactic Ancestries pp. 88, 140), and at level 1 this is the only such feat. Against: Ancestral Magic, two pages later, does say "innate" (p. 9).
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: no answer. Pathfinder defines innate spells the same way, and no ancestry feat was found there that gives a non-caster a cantrip that isn't innate.
- **Implemented in:** BUILD-055; the data of each ancestry's feat.
- **Revisit when:** errata or a FAQ covers Galactic Ancestries p. 7.

### RULING-071

An urog's Ancestral Cantrip is primal with an empirical approach and arcane otherwise.

- **Question:** The urog's entry lists cantrips but no tradition. Which tradition do they have?
- **Official text:** "This spell has the same tradition as listed in the feat entry." (Starfinder Galactic Ancestries p. 7). "You gain the Ancestral Cantrip standardized ancestry feat. If your epistemological approach is empirical, this is a primal spell; otherwise, it's an arcane spell." (Starfinder Galactic Ancestries p. 200, Magic Dabbler Urog).
- **Status:** rules-silent
- **Ruling:** The rule of Magic Dabbler Urog holds for every urog's Ancestral Cantrip, not only for the one that heritage grants. It is the only text that gives this feat a tradition for an urog. The entry's list (p. 201) then includes cantrips that aren't on the arcane list, as other ancestries' entries do.
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: Archives of Nethys lists the five cantrips with no tradition and no note. Pathfinder prints no default for a missing tradition; there, a choice made with one ancestry option settles the tradition of later spells (Bone Magic, Wellspring Gnome).
- **Implemented in:** BUILD-052; the data of the urog and its feat.
- **Revisit when:** errata or a FAQ gives the urog's entry a tradition.

### RULING-072

An entry that a Starfinder book names and only Pathfinder Player Core prints is entered with a citation of that book; one that no source prints is recorded by name, without a reference.

- **Question:** How is a spell, a feat or another entry recorded when a Starfinder book names it but no Starfinder book prints it?
- **Official text:** the errata list _goblin pox_ among Urgathoa's cleric spells (1st rank) and _ghostly weapon_ among Pharasma's (3rd rank) (Starfinder Player Core Errata). "9th: unfathomable song" (Starfinder Player Core p. 120, the rhythm connection). Backgrounds of Starfinder Galaxy Guide p. 98 give feats by name, and no Starfinder book prints two of these feats.
- **Status:** rules-silent
- **Ruling:** The names the errata and the book give stand. A spell that Pathfinder Player Core prints refers to that entry, as _goblin pox_, _ghostly weapon_ and _unfathomable song_ do; the book is a source only for what a Starfinder book names and doesn't print. This holds for every kind of entry, not only spells. Such an entry is entered when it is on the project's list of Pathfinder entries (`tools/extract/books.yaml` in sf2e-data), belongs to the Starfinder book that names it, and cites the Pathfinder book and its page as where it is printed. One that isn't on the list, as the two feats of Galaxy Guide p. 98, stays a note. For a spell that no source prints, the data leaves out the spell's reference and names the spell in a note with its rank, and the sheet shows the note among the entry's spells. _Ghostly weapon_ gives a rune's effects, and runes work only on archaic weapons (Starfinder GM Core p. 136; p. 244 warns of such spells); that limits what the spell does, not who can cast it. The spells printed before the errata, _grim tendrils_ for Urgathoa and _ghost killer weapon_ for Pharasma, do have entries but don't come back.
- **Decided by:** user (2026-12-28; 2026-12-30: entries other than spells, and the citation)
- **Evidence searched:** Spellcasting sources, and the corpus of every Starfinder book: no entry for _goblin pox_, _ghostly weapon_ or _unfathomable song_. Archives of Nethys links all three to its Pathfinder pages, and Pathfinder Player Core has them (pp. 333, 364). GM Core p. 241 calls the two games compatible.
- **Implemented in:** BUILD-053, RULESET-013; sf2e-schema MODEL-064, MODEL-067 and MODEL-072; sf2e-data DATA-041.
- **Revisit when:** a Starfinder book prints one of these entries, or errata changes the lists.

### RULING-073

A spell headed "Cantrip" is a cantrip, also when it lacks the cantrip trait.

- **Question:** _Reorient_ and _cosmic cannon_ are headed "Cantrip" but don't have the trait. Are they cantrips?
- **Official text:** "The title of a cantrip's stat block says "Cantrip" instead of "Spell", and the spell has the cantrip trait." (Starfinder Player Core p. 296).
- **Status:** sources-conflict
- **Ruling:** Yes. The heading decides. The divine and primal cantrip lists have _reorient_ (Starfinder Player Core pp. 305, 310), and so do the ancestral cantrips of the kasatha and the bantrid (Starfinder Galactic Ancestries pp. 27, 89).
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: no Starfinder answer. Pathfinder errata, seen in secondary copies, added the trait to two spells printed the same way (_disrupt undead_ and _gouging claw_).
- **Implemented in:** sf2e-schema `SpellBody.cantrip` annotation and MODEL-067; BUILD-056.
- **Revisit when:** errata adds the trait or changes the heading of either spell.

### RULING-074

Starship station spells, and Pathfinder spells that only one ancestry, class or the like gives, aren't on the tradition lists, so no choice offers them.

- **Question:** The starship spells print four traditions, but no tradition's list has them. The same goes for most spells that Starfinder names and only Pathfinder Player Core prints (RULING-072). Can a character pick one?
- **Official text:** "The starship has a spell repository containing starship spells." and "You can only cast a starship spell from the repository if your spellcasting feature allows you to learn spells of the same tradition." (Starfinder Tech Core p. 180). "This entry lists the magical traditions the spell belongs to." (Starfinder Player Core p. 301, of a spell's Tradition entry). Of the Pathfinder spells, the primal list has _wrathful storm_ (Starfinder Player Core p. 312). Entries of one kind of character name the others: _divine decree_ (Starfinder Player Core p. 81), _unfathomable song_ (p. 120), _ghostly weapon_ and _goblin pox_ (Starfinder Player Core Errata, two deities' cleric spells). A vesk feat printed _blessed boundary_ and _divine decree_ (Starfinder Player Core p. 77), but the errata give it _rocket dash_ and _haste_ instead. So no entry gives _blessed boundary_ any more.
- **Status:** ambiguous
- **Ruling:** No. These spells come from the ship's own repository, and their traditions say who can cast them there. They have the station trait, whose actions need a battle station (Starfinder Tech Core p. 179), and learning a spell needs one that is on your tradition's list (Starfinder Player Core p. 189). That a character can't learn them is inferred, not printed. Against: the Tradition entry, read by itself, says they belong to those traditions. The data gives them no traditions. A spell that only Pathfinder prints has its traditions in the data only when Starfinder makes it generally available, as the primal list does with _wrathful storm_. When Starfinder gives it only through the entries of one ancestry, class or the like, the data gives it no traditions, because the builder offers every spell of a tradition to all casters of that tradition. What such an entry gives stays available through it. That a deity counts as such an entry is the project's reading: a feat gives any follower the deity's 1st-rank spell (Starfinder Player Core p. 218), but only a follower. Any other spell that a Starfinder book prints and a list leaves out keeps its printed traditions.
- **Decided by:** user (design approval, 2026-12-28; 2026-12-30: spells that only Pathfinder prints)
- **Evidence searched:** Spellcasting sources: no answer. Pathfinder has no such spells. Player Core sources, for spells that only Pathfinder prints: no answer.
- **Implemented in:** sf2e-schema `SpellBody.traditions` annotation and MODEL-067; BUILD-056.
- **Revisit when:** errata or a FAQ covers Tech Core pp. 180–181, or a spell list names a starship spell or one of the spells that only Pathfinder prints.

### RULING-075

Stellar Sarcesian's "dark" and "vital" traits are the darkness and vitality traits.

- **Question:** Which cantrips can a Stellar Sarcesian choose, when no spell has a trait named "dark" or "vital"?
- **Official text:** "Choose one cantrip that has at least one of the following traits: dark, light, vital, or void." (Starfinder Galaxy Guide p. 163).
- **Status:** ambiguous
- **Ruling:** The cantrip has the darkness, light, vitality or void trait. The four words are two pairs of opposites, and these are the traits of those names that spells have.
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: the Galaxy Guide errata doesn't mention the heritage, and Archives of Nethys repeats the four words with no note. Neither game has a trait named "dark" or "vital".
- **Implemented in:** BUILD-016; the data of the heritage.
- **Revisit when:** errata corrects Galaxy Guide p. 163.

### RULING-076

Ancient Elebrian's "2nd-rank or lower spell" isn't a cantrip.

- **Question:** Can the background's spell, cast once per day, be a cantrip?
- **Official text:** "Choose one 2nd-rank or lower spell from that tradition. You can cast this spell once per day as an innate spell." (Starfinder Galaxy Guide p. 99). "Choose a cantrip or 1st-rank spell" (Starfinder Player Core p. 53, Adaptive Adept).
- **Status:** ambiguous
- **Ruling:** No. A cantrip is cast at will, and the background gives one casting a day; an option that means both says "a cantrip or 1st-rank spell". Against: innate cantrips are cast at will "unless otherwise specified" (Starfinder Player Core p. 297), and a cantrip is "a special type of spell" (p. 296).
- **Decided by:** user (design approval, 2026-12-28)
- **Evidence searched:** Spellcasting sources: no answer. Pathfinder has an option with the same wording (Core Attunement) and is as silent; its other options name cantrips apart from ranked spells.
- **Implemented in:** BUILD-056; the data of the background.
- **Revisit when:** errata or a FAQ covers Galaxy Guide p. 99.

### RULING-077

Ancient Elebrian's "2nd-rank or lower spell" can be a 1st-rank spell at 1st or 2nd rank.

- **Question:** When the player picks a 1st-rank spell, is it cast at 1st rank only, or can they take it as a 2nd-rank spell?
- **Official text:** "Choose one 2nd-rank or lower spell from that tradition. You can cast this spell once per day as an innate spell." (Starfinder Galaxy Guide p. 99). "You also can't heighten innate spells, but some abilities that grant innate spells might give you the spell at a higher rank than its base rank" (Starfinder Player Core p. 298).
- **Status:** ambiguous
- **Ruling:** The player chooses the rank with the spell: a 1st-rank spell is a 1st-rank or a 2nd-rank spell, as they pick it. The rank is part of the pick and doesn't rise with level. The background's own words, "2nd-rank or lower", are read as giving either rank, so the pick isn't the heightening that p. 298 rules out. Against: p. 298 needs the ability to give the higher rank, and similar options print it: "a 3rd-rank or lower ancestry spell as a 3rd-rank innate spell" (Starfinder Galactic Ancestries p. 9, Ancestral Magic; p. 11, Creature Ally, does the same).
- **Decided by:** user (2026-12-28)
- **Evidence searched:** Spellcasting sources: no errata or FAQ on it, and Archives of Nethys repeats the background with no note, <https://2e.aonsrd.com/backgrounds/72-ancient-elebrian>. Pathfinder's Virtue-Forged Tattoos allows "a lower-level spell heightened" in words, <https://2e.aonprd.com/Feats.aspx?ID=956>, which can be read as the general idea or as an exception that needs printing. A Paizo forum thread from 2020 has posters on both sides and no official answer, seen as a search excerpt, <https://paizo.com/threads/rzs43091>.
- **Implemented in:** BUILD-056; the data of the background.
- **Revisit when:** errata or a FAQ covers Galaxy Guide p. 99, or says how an innate spell is heightened when it is chosen.

### RULING-078

An option that prints a "skill of your choice" as the replacement for its Lore allows any skill.

- **Question:** Xenodruid Bond trains a Lore and says what a character already trained in it gets. Does the general rule that a Lore is replaced by a Lore still limit that choice?
- **Official text:** "If you were already trained in the listed skill, you instead become trained in another skill of your choice." (Starfinder Player Core p. 121, Xenodruid Bond, whose three skills on p. 122 are Lores). "though if the skill is a Lore skill, the new skill must also be a Lore skill" (Starfinder Player Core p. 183). "If two rules conflict, the more specific one takes precedence." (Starfinder Player Core p. 391).
- **Status:** sources-conflict
- **Ruling:** No. The option's own sentence is the more specific rule, so the replacement is any skill or Lore the character isn't trained in. It holds for each option that prints such a sentence for a Lore it trains. The others found are Soldier Formian, Izalraan Gatherer's Lore, Vali Maraquoi and Radioscout Talphi (Starfinder Galactic Ancestries pp. 116, 135, 146, 188), and Ancestral Skills (p. 7) for an ancestry whose skills entry has a Lore: fonqugon, osharu, urog and xenometric android (pp. 111, 170, 201, 217). An option that prints a Lore as the replacement keeps it: City Kin Copaxi, a more specific Lore (p. 100), and Starfinder Field Agent Dedication, a Lore of the player's choice (Starfinder Player Core p. 181). An option that prints no replacement for its Lore follows RULING-001. Against: the sentence can be read as a short form of the general rule, with its limit left unsaid.
- **Decided by:** user (2026-12-28)
- **Evidence searched:** Spellcasting sources: no answer. The list comes from searching every Starfinder book in the corpus for a printed replacement next to a Lore, so an unusual wording can be missed.
- **Implemented in:** BUILD-014; sf2e-schema MODEL-038 (`ON_REDUNDANT_CHOOSE_ANY_SKILL`); the data of each option.
- **Revisit when:** errata or a FAQ changes Player Core p. 121 or 183, or one of the Galactic Ancestries entries.

### RULING-079

Verdant Psychic's cantrips are heightened to half your level rounded up.

- **Question:** The feat says "half your level" and nothing about rounding. At 1st level, is the cantrips' rank 1 or 0?
- **Official text:** "These cantrips are heightened to half your level." (Starfinder Galactic Ancestries p. 31). "Innate cantrips are cast at will and automatically heightened as normal for cantrips (page 298) unless otherwise specified." (Starfinder Player Core p. 297). "A cantrip is always automatically heightened to half your level, rounded up." (Starfinder Player Core p. 296). "Always round down unless otherwise specified." (Starfinder Player Core p. 391).
- **Status:** ambiguous
- **Ruling:** Rounded up, so rank 1 at 1st level. Innate cantrips follow the rule for cantrips, which specifies the rounding, and rank 0 would be below a cantrip's lowest rank. The feat's sentence is that rule in short form. A spell that isn't a cantrip follows RULING-080.
- **Decided by:** user (2026-12-28)
- **Evidence searched:** Spellcasting sources: no answer. Every other feat found that heightens an innate cantrip with level prints "rounded up".
- **Implemented in:** BUILD-053; the data of the feat.
- **Revisit when:** errata or a FAQ covers Galactic Ancestries p. 31.

### RULING-080

A spell rank of "half your level" with no printed rounding is rounded down, except a cantrip's or a focus spell's.

- **Question:** Some options give a spell, or the effect of one, at "a spell rank equal to half your level" and say nothing about rounding. What is the rank at an odd level?
- **Official text:** "heightened to a spell rank equal to half your level" (Press-Gang the Soul, Starfinder Galaxy Guide p. 111; Decorated Peacekeeper, Starfinder Absalom Station p. 139). "This acts as a darkness spell with a spell rank equal to half your level." (Corona, graviton-attuned, Starfinder Player Core p. 146). "Always round down unless otherwise specified." (Starfinder Player Core p. 391). Cantrips and focus spells are heightened to half your level, rounded up (Starfinder Player Core p. 296).
- **Status:** ambiguous
- **Ruling:** Rounded down, so rank 4 at 9th level: nothing in the three options or in the rules for innate spells specifies another rounding, and none of the spells is a cantrip or a focus spell. For Press-Gang the Soul that decides how many wisps appear. Against: Animal Skins and Supernatural Soothing (Starfinder Galaxy Guide pp. 132, 173–174), Repository of Divinity and Mascot Power! (Starfinder Galactic Ancestries pp. 124–125, 155) print "rounded up" for the same kind of benefit, and a typical spellcaster's highest rank rounds up too (Starfinder Player Core p. 296), so the missing words may be an oversight. A counteract rank taken from a level and not from a spell's rank has its own rule (Starfinder Player Core p. 423).
- **Decided by:** user (2026-12-29)
- **Evidence searched:** Spellcasting sources: no answer. The Galaxy Guide errata change another sentence of Press-Gang the Soul. A search of every Starfinder book in the corpus found no fourth option of this kind, but an unusual wording can be missed.
- **Implemented in:** the data of each option; no code, because all three are above 1st level.
- **Revisit when:** errata or a FAQ covers one of the three options, or another option leaves the rounding out.

### RULING-081

Ancestry and regional languages are common, and extraplanar ones uncommon, as the titles of the tables say.

- **Question:** Which languages of Starfinder Player Core p. 97 are common? The titles of the tables and the text under them disagree about the regional languages, and three ancestry languages are in no table.
- **Official text:** the tables are titled "Common Ancestry Languages", "Common Regional Languages" and "Uncommon Extraplanar Languages". Below them: "The tables above list the regional languages of the Starfinder setting and where they're spoken. These languages are uncommon. A character hailing from one of the worlds listed automatically has access to that language." (Starfinder Player Core p. 97). The Multilingual feat lets its languages be common ones, uncommon ones, and others that the character has access to (p. 224).
- **Status:** sources-conflict
- **Ruling:** The titles decide. The ancestry languages and the nine regional ones (Akitonian, Brethedan, Castrovelian, Diasporan, Draconic, Eoxian, Trinary, Vercite and Vesk) are common, and the extraplanar ones uncommon. Shirren, Ysoki and Morandomandranan, which are in no table, are common like the other ancestries' languages. The regional languages of the Pathfinder setting stay uncommon, and no open pick offers or accepts one: an effect has to name it. No Starfinder book names one as a language; Golarion Survivor (Starfinder Player Core p. 51) only points to Pathfinder Player Core p. 34, by which they are uncommon outside their own region and a character from the region has access. That holds for Multilingual too: the languages it speaks of are the ones listed on p. 97. Its uncommon picks are verified, since the feat allows them (`RULING-012`). Against: "These languages are uncommon" most plainly speaks of the regional languages.
- **Decided by:** user (2026-12-30)
- **Evidence searched:** Player Core sources: neither the errata nor the FAQ has an entry on languages.
- **Implemented in:** the rarity of each language in the data; BUILD-016, BUILD-026; sf2e-schema MODEL-072.
- **Revisit when:** errata or a FAQ covers p. 97.

### RULING-082

A lashunta heritage's barred attribute can't be raised by either of the two free boosts taken in place of the ancestry's boosts.

- **Question:** A lashunta heritage bars one attribute for "the free ancestry boost". Does the bar still hold when the player replaces the ancestry's boosts and flaws with two free boosts?
- **Official text:** "you gain an attribute boost to Intelligence and an attribute flaw to Constitution, but the free ancestry boost can't also be Intelligence." (Starfinder Player Core p. 59, Damaya; p. 60 has the same for Strength, Korasha). "You always have the option to replace your ancestry's listed attribute boosts and attribute flaws entirely and instead select two free attribute boosts when creating your character." (Starfinder Player Core p. 24). "When you gain multiple attribute boosts at the same time, you must apply each one to a different modifier." (Starfinder Player Core p. 23).
- **Status:** ambiguous
- **Ruling:** Yes, for both. The two boosts stand in for the ancestry's, so each is a free ancestry boost, and the heritage's own boost still applies beside them. Without the bar one attribute would get two boosts at the ancestry step, which the heritage's text rules out, as does the general rule of p. 23. The bar covers nothing else: the free boosts of the last step, the background and the class can raise the attribute. Against: the text speaks of one boost, and the option replaces what the ancestry lists.
  - **The heritage's own boost.** Against: two other entries drop their extra boost beside the two free ones, the Deep Space Hryngar dwarf, whose changed boost and flaw don't apply then (Starfinder Galactic Ancestries p. 57), and the urog's Epistemological Approach, whose boost is lost (p. 199). But each says so itself, and the lashunta heritages don't.
  - **Open:** Junker Goblin (Starfinder Galactic Ancestries p. 69) has the same bar for Intelligence, but its Intelligence boost replaces the ancestry's Charisma boost. Whether it applies beside the two free boosts is decided when that book's data is entered.
- **Decided by:** user (2026-12-30)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it. Other Starfinder books: Galactic Ancestries pp. 57 and 199, as given under Ruling. Archives of Nethys and Demiplane repeat the book, and the forum and issue threads found don't cover the question (2026-12-30).
- **Implemented in:** BUILD-009; sf2e-schema MODEL-074.
- **Revisit when:** errata or a FAQ covers the lashunta heritages or the alternate boosts of p. 24, or the data of Galactic Ancestries is entered (Junker Goblin).

### RULING-083

A boosted weapon keeps its charge until the end of the wielder's next turn, as the errata say.

- **Question:** When does the charge of the boost trait end? The errata and the blog post that announces them differ.
- **Official text:** the errata on p. 255 add the damage to the next attack that deals damage with the weapon, if it comes before your next turn ends (Starfinder Player Core Errata). The Winter 2025 errata post says that the charge lasts only until your next turn.
- **Status:** sources-conflict
- **Ruling:** At the end of the next turn. The errata change the book's text, and the post only summarises them.
- **Decided by:** user (2026-12-30)
- **Evidence searched:** Player Core sources: these two texts, and nothing else on the trait's duration.
- **Implemented in:** the text of the trait in the data; no code, because the builder computes no turns.
- **Revisit when:** the errata's text of p. 255 changes.

### RULING-084

The errata's "once per day" for All Hands on Deck is about the skittermander's feat, on p. 73.

- **Question:** The errata give the skittermander feat All Hands on Deck a frequency but name p. 57, which has the kasatha's feat of the same name. Which feat do they change?
- **Official text:** the errata give the skittermander feat, which they place on p. 57, a frequency of once per day (Starfinder Player Core Errata). The feats print "Frequency once per day" (Starfinder Player Core p. 57, kasatha) and "Frequency once every 10 minutes" (Starfinder Player Core p. 73, skittermander).
- **Status:** sources-conflict
- **Ruling:** The skittermander's, on p. 73. The errata name that ancestry, and the feat on p. 57 already has the frequency they give, so for that one the entry would change nothing. The page number is the mistake. The kasatha's feat stays as printed.
- **Decided by:** user (2026-12-30)
- **Evidence searched:** Player Core sources: no other entry. Archives of Nethys applies the change to the skittermander's feat.
- **Implemented in:** the errata's entry for the feat in the data; no code.
- **Revisit when:** the errata correct the page or the ancestry.

### RULING-085

A temporary gain never supports anything permanent, a skill increase included, even where its text gives no limit.

- **Question:** Some entries give a training, a higher proficiency rank or a feat for a time and say what it can't be a prerequisite for; others say nothing. What can the latter support?
- **Official text:** by what it settles.
  - With a limit: "Since this proficiency is temporary, you can't use it as a prerequisite for a skill increase or a permanent character option like a feat." (Starfinder Player Core p. 44). "Since this training is temporary, you can't use it as a prerequisite for a permanent character option like a feat or a skill increase." (p. 56). "Since you have this feat temporarily, you can't use it as a prerequisite for a permanent character option." and "You can use feats that you temporarily gain through adaptive talent as a prerequisite for other feats that you temporarily gain through adaptive talent, but you still can't use them as prerequisites for permanent character options." (p. 106). "Since both the feat and proficiency are temporary, you can't use them to satisfy a prerequisite for a skill increase or permanent character option (like a feat)." (Starfinder Galaxy Guide p. 165, Student of the Unseen, whose rule Manifold Masters on p. 167 shares). "Since this feat is temporary, you can't use it as a prerequisite for any character option." (Starfinder Galactic Ancestries p. 62).
  - Without one: "Until the beginning of your next turn, you become trained in the chosen skill." (Starfinder Player Core p. 87). "During your daily preparations, choose a skill you're trained in. You gain Assurance in that skill. If you're expert in that skill, and the skill has the Recall Knowledge action, you gain Automatic Knowledge in that skill." (p. 168). "You gain that feat until your next daily preparations." (p. 172). _Akashic fount_ gives its target the caster's own rank in Occultism in a skill for 1 minute, so expert or higher too (p. 375). "You temporarily increase your proficiency rank with that skill by one step for 1 minute" (Starfinder Galactic Ancestries p. 49, Memories of Valor). "Until the end of your turn, you gain a single spellshape feat" (Starfinder Tech Core p. 61, Script Kiddie). Also Starfinder Galactic Ancestries pp. 74 and 75 (Homegrown Skills, which prints no duration), Starfinder Galaxy Guide p. 167 (Energy Consumption) and Starfinder Absalom Station p. 155.
  - A choice that can change every day: "You can retrain the selected feat once per day during your daily preparations." (Starfinder Player Core p. 49). Voracious Reader keeps its Additional Lore feat and swaps the Lore, but "Since the proficiency from this selection is temporary, you can't use it to satisfy a prerequisite for a permanent character option (like a feat)." (Starfinder Galactic Ancestries p. 66). Theory of Everything lets the Lore topics change "unless they're being used as a prerequisite for a permanent character option that your new Lore skill won't satisfy" (Starfinder Galactic Ancestries p. 173), so they can support one.
  - Permanent entries that give more to a character who is trained already: "If you were already trained in Crafting, you become an expert instead." (Starfinder Galactic Ancestries p. 24, Technomagical Scrapper). "You become trained in Piloting, or if you're already trained in Piloting, you instead become expert in Piloting." (Starfinder Tech Core p. 24, Talented Pilot). "You become trained in Society or become an expert in it if you were already trained." (Starfinder Absalom Station p. 139, Peacekeeper Dedication). None says whether a temporary training counts.
- **Status:** rules-silent
- **Ruling:** The same as with the usual limit. Where a book gives one, it gives it as a consequence of the gain being temporary, so it holds for every temporary gain, a higher proficiency rank included. There are two limits:
  - **Permanent options**, for every entry that gives no wider one: the gain supports no permanent option, but can support any other temporary one. The second half is an inference: p. 106 says it only of the feats of adaptive talent, and the other limits speak only of permanent options. A skill increase is a permanent option, as p. 56 says, so an entry that doesn't name skill increases bars them too.
  - **Any option**, only where the text says so (Starfinder Galactic Ancestries p. 62, Ivairan Elf).
  - **What the gain brings itself** is temporary too and stays. Starfinder Galaxy Guide p. 165 calls both the feat and the proficiency it brings temporary. A temporary Additional Lore feat (Starfinder Player Core p. 215) so brings its own increases of that Lore, as Starfinder Galactic Ancestries p. 66 has it.
  - **How long.** Core Memories (p. 168) prints no duration: its feats, Assurance and Automatic Knowledge, last until the next daily preparations, like the gain of Starfinder Galactic Ancestries p. 62. In Another Life (p. 172) lasts as long, Intuitive Talent (p. 87) until the start of the next turn, and _akashic fount_ (p. 375) 1 minute, which is 10 rounds.
  - **A daily choice isn't a temporary gain by itself**, unless its text says the gain is temporary. A feat that can be retrained during daily preparations (Starfinder Player Core p. 49) is permanent, and so are the Lore topics of Theory of Everything. The Lore of Voracious Reader is temporary, though its feat is permanent.
  - **Items.** An item that a temporary gain grants is temporary too, and so is what it gives. This entry leaves out what any other item gives, whether bought, found or granted; RULING-057 covers that.
  - **Already trained.** What a permanent entry gives for good, a temporary gain doesn't raise or change: with only a temporary training, the three entries above give the trained rank and not expert. This follows from the decision that a temporary gain can't give anything permanent. An entry that is itself held for a time does read temporary gains, since what it gives is temporary too.
- **Decided by:** user (2026-12-30)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers temporary gains.
- **Implemented in:** BUILD-058, BUILD-064; sf2e-schema MODEL-068.
- **Revisit when:** errata or a FAQ covers one of these entries, or a book lets a temporary gain support something permanent.

### RULING-086

A temporary training or feat never stands in the way of a permanent one of the same thing.

- **Question:** A character has a training or a feat for a time. Does that make a permanent one of the same skill redundant, or keep the player from picking the feat for good? What applies while both are held?
- **Official text:** "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice" (Starfinder Player Core p. 183). "You can select this feat multiple times. Each time, choose a different skill and gain the benefits for that skill." (p. 216, Assurance). In Another Life gives an ancestry feat that you "don't already have" (p. 172).
- **Status:** ambiguous
- **Ruling:** Neither. The permanent training stays and opens no replacement, whichever comes first, and the permanent feat can be picked while the temporary one lasts, also for the same skill where each copy of the feat needs a different one. A feat held both ways applies once, as the permanent one. Otherwise a permanent choice would be lost when the temporary one changes the next day. Two permanent ones, and two temporary ones, follow the printed rules. Known limit: the builder doesn't refuse a feat of In Another Life that the character already has. Against: read literally, "after the first" and "a different skill" make no difference between permanent and temporary.
- **Decided by:** user (2026-12-30)
- **Evidence searched:** Player Core sources: no answer.
- **Implemented in:** BUILD-013, BUILD-014, BUILD-016, BUILD-017, BUILD-058, BUILD-063; sf2e-schema MODEL-068.
- **Revisit when:** errata or a FAQ covers a training or feat that is held both ways.

### RULING-087

"A skill feat for" a skill is a skill feat whose prerequisites name that skill and no other skill.

- **Question:** An operative's specialization gives "a skill feat for" its skill. Which feats are for a skill?
- **Official text:** "This specialization grants you training in one skill, a skill feat for that skill, and an exploit."; "You gain a skill feat for Deception." (Starfinder Player Core p. 128; p. 129 has the like for other skills). "This feat must be for the trained skill from your operative's specialization." (p. 130). "You gain a skill feat associated with that skill." (p. 177). Against: "You gain Assurance (Stealth) as a bonus feat." (p. 105, From the Shadows). On which feats belong to a skill:
  - "In addition to the skill feats specifically associated with each skill, there are some that can be taken with various skills or even all skills, like Assurance." (Starfinder Player Core p. 211). Its table lists the feats under each skill, and apart from them the "Varying Skill Feats": Assurance and Dubious Knowledge, but also feats whose prerequisites name several skills, such as Trick Magic Item and Without a Trace.
  - For leaving out Assurance: a variant rule gives "all common general skill feats that specifically requires proficiency in the chosen skill as a prerequisite", and Assurance only as a substitute (Starfinder GM Core p. 87). An entry that gives a skill feat for a skill adds "You also gain Assurance in that skill." (Starfinder Galactic Ancestries p. 83).
  - Against: beside Assurance, "an additional skill feat that you qualify for in that same skill" (Starfinder Galactic Ancestries p. 75).
  - Prerequisites of two general cases: "trained in at least one skill" (Starfinder Player Core p. 216, Assurance); "trained in a skill with the Recall Knowledge action" (p. 219, Dubious Knowledge). Automatic Knowledge (p. 216) names no skill either.
- **Status:** ambiguous
- **Ruling:** A feat whose prerequisites name the skill and no other skill. Prerequisites other than skills (a feat, a class, a level) play no part.
  - **Assurance and Dubious Knowledge** are left out, because their prerequisites name no skill. Against: a leadership perk gives Assurance for one skill by name (p. 105), which shows that the feat can belong to a skill, but there the text names the feat itself; and p. 211 says that it can be taken with all skills.
  - **Several skills.** A feat whose prerequisites name several skills, joined by "or" or by "and", is a skill feat for none of them: p. 211 sets the feats "that can be taken with various skills" apart from those "specifically associated with each skill", and p. 177 uses the same word. Against: a character trained in the skill meets such a feat's prerequisites by it. For the skills of the printed specializations (Deception, Computers, Acrobatics, Stealth, Athletics) this affects only one feat of Starfinder Player Core, Without a Trace (p. 231, "trained in Deception, Stealth, or Underworld Lore").
  - **Specialized Operative** (p. 177): its skill feat is always for the specialization's own skill. Against: a character already trained in that skill becomes trained in another skill of their choice, and the skill feat in the next sentence, for "that skill", can then be read as one for this replacement skill.
- **Decided by:** user (2026-12-30; several skills and Specialized Operative: 2026-12-31)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it, and the books' own passages pull both ways.
- **Implemented in:** BUILD-016; sf2e-schema MODEL-073.
- **Revisit when:** errata or a FAQ says which feats are for a skill.

### RULING-088

Armor that only Armor Ace gives the bulwark trait has the normal +3, not +4.

- **Question:** The vesk feat Armor Ace gives armor the bulwark trait, and raises the modifier of armor that already has it. Does armor that got the trait from the feat count as already having it?
- **Official text:** "When donning armor, you can grant it the bulwark trait until you remove it. When you're wearing armor that already has the bulwark trait, increase the modifier to Reflex saves to avoid damaging effects granted by that armor to +4, rather than +3." (Starfinder Player Core p. 76). "you add a +3 modifier instead of your Dexterity modifier" (p. 245, bulwark).
- **Status:** ambiguous
- **Ruling:** No. Such armor gives +3, and +4 is only for armor that has the trait without the feat. "Already" would otherwise say nothing, since every armor could have +4. Against: while the armor is worn, it has the trait.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers the feat.
- **Implemented in:** the feat's entry in the data; no code.
- **Revisit when:** errata or a FAQ covers Armor Ace.

### RULING-089

Strength doesn't lower the Speed penalty of a shield.

- **Question:** A riot shield has a Speed penalty of –5 feet. Armor's penalty shrinks for a wearer who is strong enough. Does a shield's?
- **Official text:** "If you meet the armor's Strength threshold (see below), you reduce the penalty by 5 feet." (Starfinder Player Core p. 245, Speed Penalty). "Shields have statistics that follow the same rules as armor: Price, Speed Penalty, and Bulk." and "A shield's Speed penalty applies whenever your character is holding the shield, whether they have raised it or not." (p. 250). The table of shields (p. 251) has no Strength column.
- **Status:** ambiguous
- **Ruling:** No. The reduction needs a Strength threshold to meet, and no shield prints one. Against: p. 250 gives a shield's Speed penalty the rules of armor, and the reduction is one of them.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it.
- **Implemented in:** BUILD-041.
- **Revisit when:** a book prints a Strength value for a shield.

### RULING-090

Taking Cover behind one's own raised riot shield raises AC only; behind a mobile bulwark it gives greater cover.

- **Question:** Take Cover normally helps AC, Reflex saves against area effects and some Stealth checks. Does it do all three for the wielder of a raised riot shield or mobile bulwark? And does the bonus to Stealth checks also raise the Stealth DC when someone Seeks the character?
- **Official text:** "When you have a riot shield or mobile bulwark raised, you can use the Take Cover action (page 410) to increase the circumstance bonus to AC to +4." (Starfinder Player Core p. 250). Greater cover gives "a +4 circumstance bonus to AC; to Reflex saves against area effects; and to Stealth checks to Hide, Sneak, or otherwise avoid detection" (p. 410), to a character who "would have standard cover". "A hefty shield grants its wielder standard cover." (p. 250); the mobile bulwark is hefty and the riot shield isn't (p. 251). Sneak: "Because you're moving, the bonus increase from Taking Cover doesn't apply." (p. 207). The rules on cover (p. 416) name Stealth checks too, and not the DC. Seek is a Perception check against the Stealth DC (p. 409). "Your DC for a given statistic is 10 + the total modifier for that statistic." (p. 393).
- **Status:** ambiguous
- **Ruling:** It depends on whether the shield gives cover of its own.
  - **Riot shield:** AC only. The text on shields names one bonus, the one that the shield gives once it is raised, and doesn't say that its wielder has cover. Against: the action is the same Take Cover, whose own text names all three.
  - **Mobile bulwark:** all three. The hefty trait gives its wielder standard cover, which Take Cover turns into greater cover. Against: the text on shields names AC alone for both. Sneak is the exception among the Stealth checks: its own text leaves out what Take Cover adds, so it keeps the +2 of standard cover. Known limit: the sheet has lines for greater cover, but only notes for the standard cover of a shield that is raised without taking cover.
  - **Any other hefty shield:** all three, for the same reason, also when its entry prints no AC bonus for taking cover (Starfinder Tech Core p. 93 has one).
  - **Stealth DC:** the +4 of greater cover also counts when someone Seeks the character. A DC is 10 plus the modifier of its statistic, and a bonus to a check carries to the DC derived from it ([RULING-003](#ruling-003)). Seek is also where avoiding detection is tested against that DC. Against: the texts on cover name Stealth checks only. As on the check, the bonus is situational, so it is never in the DC's total.
  - Cover from anything else works as usual.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it. Starfinder Galactic Ancestries has an osharu feat with the same wording for its armplates, and a second feat that names greater cover for them.
- **Implemented in:** BUILD-041, BUILD-061.
- **Revisit when:** errata or a FAQ covers cover from one's own shield.

### RULING-091

An android's own upgrade slot doesn't take basic environmental protection.

- **Question:** One android heritage gives the body an armor upgrade slot. Basic environmental protection goes in armor with the exposed trait. Can it go in the body?
- **Official text:** "Your body has one armor upgrade slot that you can use to install armor upgrades" (Starfinder Player Core p. 43). "Usage installed in armor with the exposed trait" (p. 268). "You always have basic environmental protections (page 268)." (p. 42, android).
- **Status:** ambiguous
- **Ruling:** No. The slot opens the body to armor upgrades, but the upgrade's own usage still asks for the exposed trait, which a body doesn't have. Nothing is lost, because every android has these protections already.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it.
- **Implemented in:** BUILD-016, BUILD-034.
- **Revisit when:** errata or a FAQ covers upgrades in a body.

### RULING-092

Gun Expert doesn't raise martial guns for a Striker who has Operative Exploit.

- **Question:** The operative archetype's Gun Expert raises simple and martial guns to expert. The Striker's exploit, which Operative Exploit gives to an archetype character, turns every increase with martial guns into others. Does Gun Expert raise martial guns for such a character?
- **Official text:** "Your proficiency ranks for simple and martial guns increase to expert." (Starfinder Player Core p. 177, Gun Expert). "You gain the exploit of your chosen specialization." (p. 177, Operative Exploit). "Whenever you increase your proficiency with martial guns, you instead increase your proficiency with one-handed agile and finesse melee weapons, agile and finesse unarmed attacks, and simple guns." (p. 129, Striker). "If two rules conflict, the more specific one takes precedence." (p. 391). "If a rule seems to have wording with problematic repercussions or doesn't work as intended, work with your group to find a good solution" (p. 391).
- **Status:** ambiguous
- **Ruling:** No. Simple guns become expert, and martial guns keep the rank they have from elsewhere, such as trained from the dedication. "Whenever" leaves out no source, and the exploit says what becomes of exactly this increase. Without the exploit, or with another specialization, Gun Expert raises both. Ranks from the character's own class stay. Against: Gun Expert names martial guns and no exception, and a mystic or witchwarper Striker gets nothing from it, because their class and the exploit already give all the rest.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: the errata change other parts of the operative and leave this sentence alone, though the Winter 2025 errata post says that the Striker was buffed (RULING-036). A web search on 2027-01-01 found no official answer. The Starfinder system for Foundry VTT, read as code and not run, holds martial guns at trained for a Striker with Operative Exploit, but it also gives such a character higher ranks with other weapons than the archetype does, so it weighs little. Pathfinder's archetype feats of the same kind (Firearm Expert, Diverse Weapon Expert) have no such exploit beside them. Paizo's forum was seen only as search excerpts.
- **Implemented in:** the entries of Gun Expert and Operative Exploit in the data; no code.
- **Revisit when:** errata or a FAQ covers the Striker's exploit or Gun Expert.

### RULING-093

With a class and an archetype that both cast, Adapted Cantrip goes to the class.

- **Question:** Adapted Cantrip swaps one cantrip for one of another tradition. Whose cantrip is it when a character casts from both a class and an archetype?
- **Official text:** "Choose one cantrip from a magical tradition other than your own. [...] If you have a spell repertoire, replace one of your cantrips known with the chosen spell. You can cast this cantrip as a spell of your class's tradition." (Starfinder Player Core p. 52).
- **Status:** ambiguous
- **Ruling:** The class's. The feat speaks of "your class's tradition", and an archetype isn't the class. A character who casts only from an archetype uses the archetype's.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it.
- **Implemented in:** the feat's entry in the data; no code.
- **Revisit when:** errata or a FAQ covers the feat.

### RULING-094

An archetype gives a spellcasting class feature from its basic spellcasting feat on, not from its dedication.

- **Question:** Some feats need a "spellcasting class feature". A spellcasting archetype's dedication gives cantrips, and its basic spellcasting feat gives the first spell slot. Which of them meets the prerequisite?
- **Official text:** "you don't qualify for feats and other rules that require you to be a spellcaster or have a spellcasting class feature—those require you to have spell slots" (Starfinder Player Core p. 297, on characters with focus spells only). Archetypes "always grant the ability to cast cantrips in their dedication", and the basic feats "grant a 1st-rank spell slot" (p. 174). Against: "A spellcaster is a character whose class or archetype grants them the spellcasting class feature." (p. 454).
- **Status:** ambiguous
- **Ruling:** The basic spellcasting feat. Page 297 says what these prerequisites need, which is spell slots, and the dedication gives none. Page 454 says that an archetype can give the feature, but not when. Using items that need Cast a Spell is a separate matter: p. 174 allows it from the spellcasting that the archetype gives.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it.
- **Implemented in:** the prerequisites of the feats in the data; no code.
- **Revisit when:** errata or a FAQ defines the spellcasting class feature for archetypes.

### RULING-095

An archetype solarian's second solar weapon, from Twin Weapons, can have its own traits.

- **Question:** The solarian archetype's solar weapon can't have additional traits. Twin Weapons gives a second solar weapon and has its wielder choose its traits. Does the archetype's limit cover the second weapon?
- **Official text:** "Your weapon has the attuned and solarian traits, but you can't select additional traits and it gains no benefits based on your attunement." (Starfinder Player Core p. 178, Solarian Dedication). "You have a second solar weapon. When you take this feat or Re-Forge Solar Weapon, choose its traits separately from your first weapon." (p. 143, Twin Weapons).
- **Status:** ambiguous
- **Ruling:** No, the second weapon picks its traits as the feat says. The dedication limits the weapon it gives, and the feat has its own, later rule for the weapon it gives. Whether the second weapon gets benefits from attunement is left open. The data gives it none, so the photon attunement's fire damage isn't counted. Against: the second weapon is then better than the first, which needs Solar Weapon Customization for its traits.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: the errata change another sentence of the dedication, and the FAQ covers only how many manifestations there can be and whether they can be dropped or disarmed.
- **Implemented in:** the feat's entry in the data; no code.
- **Revisit when:** errata or a FAQ covers solar weapons of the archetype.

### RULING-096

A language is learned once: a fixed grant comes before a pick, and of two picks the later in the order of choices is the repeat.

- **Question:** Several sources can give a character the same language: the ancestry's list, its regional language, Intelligence, Multilingual and other options. Can a pick repeat a language that the character already has, and if not, which of the two is refused?
- **Official text:** "You learn two new languages, chosen from common languages, uncommon languages, and any others you have access to." and "Each time, you learn additional languages." (Starfinder Player Core p. 224, Multilingual). "You gain two additional languages of your choice" (p. 68, Linguistic Prodigy). Page 97 calls the languages for Intelligence additional ones too. No page says what comes first.
- **Status:** rules-silent
- **Ruling:** No pick repeats a known language, as it would be neither new nor additional. A fixed grant wins over a pick, also when it comes later, because the player can change only the pick. Of two picks, the later one in the order of choices is the repeat. The regional language of a kasatha, shirren, skittermander or vesk (pp. 54, 66, 70, 74), or of another ancestry with the same line (Starfinder Galaxy Guide pp. 129, 169; Starfinder Galactic Ancestries pp. 57, 69, 133, where p. 57 offers it as an alternative to a named language; Starfinder Tech Core pp. 9, 15, 21), counts as fixed: the chosen option grants it, so another pick of that language is the repeat, whatever the order. Two fixed grants of one language both stand. A temporary language and a permanent one don't stand in each other's way (`RULING-086`). An item's language refuses no pick, since some items only let their user understand it (Starfinder Tech Core p. 115), but the choice of an item can't be a language that the character has permanently from something else. Against: the book doesn't say that a player who picks a known language has to pick again.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither the errata nor the FAQ has an entry on languages.
- **Implemented in:** BUILD-063.
- **Revisit when:** errata or a FAQ covers a language that is gained twice.

### RULING-097

An uncommon language picked for Linguistic Prodigy, or for the language that it adds to Multilingual, stands but is flagged unverified.

- **Question:** Does Linguistic Prodigy itself give access to uncommon languages, as Multilingual does, and what about the additional language that it adds each time the character takes Multilingual?
- **Official text:** Starfinder Player Core p. 68 (Linguistic Prodigy) gives two languages out of the common and uncommon ones "available to you", and one more each time the character takes Multilingual, without a list for that one.
- **Status:** ambiguous
- **Ruling:** "Available to you" limits the uncommon ones to those that the character has access to, which the character file doesn't record (`RULING-012`). For the language added to Multilingual no list is given, so it is as for any other language. In both cases an uncommon pick stands and is flagged unverified, which only asks the GM. Against: "available to you" can describe both lists and leave the uncommon ones open, as with Multilingual (p. 224), and the added language comes with that feat's own ones.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither the errata nor the FAQ has an entry on languages. Starfinder Galactic Ancestries p. 8 and, for the two languages, Starfinder Galaxy Guide p. 171 (Nomadic Vlaka) say the same. Nomadic Vlaka words the third language differently: Multilingual then gives three languages instead of two, so that one is the feat's own and follows Multilingual's list (`RULING-012`). Pathfinder Player Core p. 59 (Nomadic Halfling) has the same words too, and a search found no official answer on them; its results were read only as summaries.
- **Implemented in:** BUILD-026.
- **Revisit when:** errata or a FAQ covers access to languages, or the character file records access.

### RULING-098

An aeon stone's resonant power works while the character possesses the aeon weapon it is in, as the stone's other benefits do.

- **Question:** An aeon stone gains a resonant power when it is slotted into a weapon with the aeon trait. Does the power need the weapon to be held or wielded, or is possessing the weapon enough?
- **Official text:** "While you possess the weapon with an aeon stone in its indentation, you gain all the benefits of the aeon stone as if it were orbiting your head." (Starfinder Player Core p. 255). "Each aeon stone also gains a resonant power when slotted into specific items, such as weapons with the aeon trait or antique magical devices called wayfinders." (p. 283). Against: page 255 doesn't name the resonant power, while the rule for aeon armor does (Starfinder Tech Core p. 88), and the effects of a stone that is itself stowed are suppressed (Starfinder Player Core p. 283).
- **Status:** ambiguous
- **Ruling:** Possessing the weapon is enough, so the power works with the weapon held, wielded, only carried or stowed in a backpack. The stone must be invested and in the weapon; a stone that is only worn gives no resonant power. In a null space chamber the power stops, as everything there does (RULING-021). The suppression of page 283 is read as being about a loose stone. Another host needs its own condition: aeon armor works only while worn (Starfinder Tech Core p. 88), and an Aeonheart Living Hologram gains the power by investing the stone, with no host (p. 10).
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it. Paizo forum, read from search summaries only, and Pathfinder Second Edition, its wayfinder read in Foundry's copy (2027-01-01): no official answer, and nothing on a stowed wayfinder. By analogy the wayfinder speaks both ways: it is a worn item, but an invested stone slotted in it gives its resonant power, and its interference rule covers any wayfinder on the person.
- **Implemented in:** the stones' entries in the data; no code.
- **Revisit when:** errata or a FAQ covers resonant powers, or a wayfinder is entered.

### RULING-099

A mobility enhancer in a Mod Fanatic android's own upgrade slot reduces the Speed penalty of the armor they wear.

- **Question:** The android's body has an armor upgrade slot. A mobility enhancer in it reduces the penalty of "your armor", but the body isn't armor. Does the enhancer affect the armor the android wears?
- **Official text:** "Your body has one armor upgrade slot that you can use to install armor upgrades and that doesn't count toward your armor's total number of upgrades." (Starfinder Player Core p. 43). "Reduce your armor's penalty to Speeds by 5 feet." (p. 270, the mobility enhancer; 10 feet at tactical, p. 271). Against: armor upgrades "function only when installed in armor you're wearing properly" (p. 268).
- **Status:** ambiguous
- **Ruling:** Yes. The heritage lets armor upgrades work in the body, and the enhancer's text names the wearer's armor, not the item it is in.
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: neither errata nor FAQ covers it.
- **Implemented in:** the enhancer's entry in the data; no code.
- **Revisit when:** errata or a FAQ covers upgrades in the android's slot.

### RULING-100

An attack shows its weapon's printed magazine and expend, whatever is loaded.

- **Question:** A weapon's table gives a magazine and an expend, but better batteries and chem tanks hold more than the one a weapon is sold with. Which capacity does the sheet show while it doesn't track what is loaded?
- **Official text:** the magazine and expend entries (Starfinder Player Core pp. 254–255), the charges of batteries and chem tanks by grade (p. 267), and the spell gem, which changes the charges of a weapon with the aeon trait (p. 255).
- **Status:** deviation
- **Ruling:** The printed values of the weapon or its mode, named as printed. Printed means with errata: the flamethrower, zero cannon and zero pistol have a magazine of 8 chem, where the book prints 10. For the weapons of Starfinder Player Core the values are right with the commercial battery or tank. Reading the capacity from any battery the character owns was rejected, since owning one doesn't say that it is loaded. The sheet departs from the rules in three cases. In the first two the weapon has more charges than it says, in the third fewer:
  - a better battery or chem tank is loaded (Starfinder Player Core pp. 254, 267): a tactical laser with a tactical battery holds 20 charges and the sheet says 10;
  - a spell gem powers an aeon weapon (p. 255);
  - a weapon that prints more charges than a commercial battery holds, as five in Starfinder Tech Core p. 99 do, has a battery of a lower grade loaded (Starfinder Player Core p. 254).
- **Decided by:** user (2027-01-01)
- **Evidence searched:** Player Core sources: the Player Core Errata, item 52, corrects the default magazine of three chem weapons (pp. 265–266) to 8, and the Winter 2025 errata post makes the same correction; neither errata nor FAQ covers a better battery or tank. The FAQ's answer on additional ammunition settles only which attacks use any.
- **Implemented in:** BUILD-062.
- **Revisit when:** telescope tracks ammunition.
