# Rulings

This log is the project's single record of rulings against the official rules, for telescope, [sf2e-schema](https://github.com/goodmustache/sf2e-schema) and [sf2e-data](https://github.com/goodmustache/sf2e-data). Each entry sets what the books say beside what the project chose, so a reader can tell the two apart and a new errata can be checked against every choice it touches.

**What gets an entry:** a question where the books are silent, ambiguous or in conflict, or where the project deviates from them on purpose. A representation choice with no rules effect (a field's shape, an enum grouping) stays a `modelling_choice` annotation or a `Modelling choice:` line and gets no entry.

**How entries are used:** a `Modelling choice:` line in code, or a sf2e-schema `modelling_choice` annotation, that implements a ruling ends with `(RULING-NNN)`, and a spec cites the ID next to the requirement. sf2e-schema and sf2e-data docs link to the entry's heading (`rulings.md#ruling-nnn`) instead of citing the bare ID. Add or update the entry with the spec change, before code, in a telescope pull request; the entries a schema release cites merge before or with telescope's pin bump to that release. An entry is never deleted or renumbered: a superseded one keeps its heading and gains `Superseded by`. `tests/rulings.test.ts` checks the format and that every cited ID has an entry (REPO-012).

**Entry format:** a `### RULING-NNN` heading holding only the ID, a title line, then `Question`, `Official text` (quoted mechanics from the Starfinder books attributed in [LEGAL.md](../LEGAL.md), with book and page; other sources are cited and summarised, never quoted), `Status` (`rules-silent`, `ambiguous`, `sources-conflict` or `deviation`), `Ruling`, `Decided by` (the user, or a recorded default, with the date), `Evidence searched`, `Implemented in` (requirement IDs) and `Revisit when`.

**Standard sources**, searched for every entry below on 2026-12-12 unless an entry says otherwise:

- Starfinder Player Core Errata and Starfinder Player Core FAQ, Paizo, updated 2026-01-14, <https://paizo.com/starfinder/faq>
- Starfinder Galaxy Guide Errata, Paizo, updated 2025-12-29, <https://paizo.com/starfinder/faq>
- Starfinder Winter Errata Updates 2025, Paizo blog, 2026-01-05, <https://paizo.com/blog/starfinder-winter-errata-updates-2025>
- Archives of Nethys, Starfinder Second Edition rules reference, accessed 2026-12-12, <https://2e.aonsrd.com>
- Paizo community forums, accessed 2026-12-12, <https://paizo.com/community/forums>
- Pathfinder Player Core and Pathfinder GM Core (Paizo, 2023), the Pathfinder Second Edition Remaster rules, where the Starfinder text is the same, through Archives of Nethys, Pathfinder Second Edition rules reference, accessed 2026-12-12, <https://2e.aonprd.com>

### RULING-001

Redundant skill training is mandatory, and a redundant Lore is replaced by a Lore.

- **Question:** When a character would become trained in a skill they are already trained in, must they pick another skill, and what may it be?
- **Official text:** "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice—though if the skill is a Lore skill, the new skill must also be a Lore skill." (Starfinder Player Core p. 183). "If your class would make you trained in a skill you're already trained in (typically due to your background), you can select another skill to become trained in." (Starfinder Player Core pp. 21, 100).
- **Status:** sources-conflict
- **Ruling:** The general rule on p. 183 governs over the softer "can select" of pp. 21 and 100: the replacement is mandatory, so the redundant-training choice is incomplete until filled. The replacement is any skill not already trained; when the redundant skill is a Lore, the replacement is a Lore.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: no errata, FAQ or developer answer reconciles the two wordings; the Pathfinder Remaster text has the same split.
- **Implemented in:** BUILD-014; sf2e-schema `ON_REDUNDANT_CHOOSE_SKILL` annotation.
- **Revisit when:** errata or a FAQ changes Player Core p. 21, 100 or 183.

### RULING-002

The redundant-training substitute applies only to grants that data marks `ON_REDUNDANT_CHOOSE_SKILL`.

- **Question:** Which skill-training grants open a redundant-training choice?
- **Official text:** "Each time after the first that you'd become trained in a given skill, you instead allocate the trained proficiency to any other skill of your choice" (Starfinder Player Core p. 183).
- **Status:** deviation
- **Ruling:** The engine opens the substitute choice only for a grant whose `onRedundant` is `ON_REDUNDANT_CHOOSE_SKILL`, the meaning the schema already publishes; `ON_REDUNDANT_NONE` or unset gives no substitute (RULING-019). Data sets `ON_REDUNDANT_CHOOSE_SKILL` on every skill-training grant, and the builder reports a `data` warning for a level-1 skill-training grant without `onRedundant`, so the deviation shows only in faulty data.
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
- **Official text:** "If you have different types of bonuses that would apply to the same roll, you'll add them all. But if you have multiple bonuses of the same type, you can use only the highest bonus on a given roll—they aren't cumulative." (Starfinder Player Core p. 392). "Unlike bonuses, penalties can also be untyped, in which case they won't be classified as "circumstance," "item," or "status." Unlike other penalties, you always add all your untyped penalties together rather than simply taking the worst one." (Starfinder Player Core p. 393).
- **Status:** rules-silent
- **Ruling:** The rules define untyped penalties only. An untyped bonus in data adds to every other untyped bonus, like untyped penalties; typed bonuses and penalties keep the highest-per-type and worst-per-type rule.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: no official ruling; forum consensus is that untyped bonuses stack.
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
- **Implemented in:** BUILD-017, BUILD-019; sf2e-schema `ChoiceOption.when` annotation.
- **Revisit when:** a book gives a general prerequisite order for character creation.

### RULING-008

The Ancestry Paragon extra ancestry feat has the normal level-1 limits.

- **Question:** Does the second 1st-level ancestry feat of the Ancestry Paragon variant follow the usual feat level and prerequisite limits?
- **Official text:** "When creating an ancestry paragon character, instead of starting with one ancestry feat and gaining another at 5th, 9th, 13th, and 17th levels, the character starts with two ancestry feats and gains another at every odd level thereafter (3rd, 5th, 7th, 9th, and so on) for a total of 11 ancestry feats." (Starfinder GM Core p. 86).
- **Status:** rules-silent
- **Ruling:** Yes: the extra slot is an ordinary ancestry feat slot (feat level ≤ 1, prerequisites, feat-pool traits).
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: the variant states no exception.
- **Implemented in:** BUILD-015, BUILD-017, BUILD-028.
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
- **Implemented in:** sf2e-data ancestry data (`Expr`); BUILD-026, BUILD-027.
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

Access to uncommon options is not checked; such picks stand, flagged unverified.

- **Question:** Does the builder enforce access to uncommon ancestries, languages and other options?
- **Official text:** "Uncommon options are available only to those who have special training, grew up in a certain culture, or come from a particular part of the galaxy. This can be explained with an "Access" entry, explaining criteria for characters to choose it as a common option." (Starfinder Player Core p. 11). "A character hailing from one of the worlds listed automatically has access to that language." (Starfinder Player Core p. 97).
- **Status:** deviation
- **Ruling:** Access is not modelled: a legal-in-every-other-way uncommon pick stands and is flagged unverified, never rejected, since access depends on criteria and GM permission the file does not record.
- **Decided by:** default, no official answer found (2026-12-12)
- **Evidence searched:** Standard sources: access is criteria-based (Access entries, home world) or the GM's call.
- **Implemented in:** BUILD-017, BUILD-026.
- **Revisit when:** the character file records access (home world, GM permissions).

### RULING-013

A feat can be taken only once unless it is repeatable.

- **Question:** Can a character take the same feat twice?
- **Official text:** "Special Any special qualities of the rule are explained in this section. Usually this section appears in feats you can select more than once, explaining what happens when you do." (Starfinder Player Core p. 16).
- **Status:** rules-silent
- **Ruling:** A feat without `repeatable` is legal at most once per character; a second pick is a `duplicate-feat` problem. The rule is inferred from p. 16; no explicit rule states it.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: forum consensus matches the inference; no explicit rule.
- **Implemented in:** BUILD-017; sf2e-schema `FeatBody.repeatable` annotation.
- **Revisit when:** a book states the rule or an exception.

### RULING-014

Grants are applied in a fixed order that follows Player Core's creation steps.

- **Question:** In what order are level-1 grants applied, so that "already trained" and slot identity do not depend on the order of the file?
- **Official text:** "Ancestry: Each ancestry provides attribute boosts, and sometimes an attribute flaw. If you're taking any voluntary flaws, apply them in this step" … "Background: Your character's background provides two attribute boosts." … "Class: Your character's class applies an attribute boost to their key attribute" … "Four Free Boosts: After the other steps, you apply four more attribute boosts to attributes of your choice to finalize your starting attribute modifiers." (Starfinder Player Core p. 23).
- **Status:** rules-silent
- **Ruling:** Attributes first (ancestry or alternate boosts and flaws, voluntary flaws, heritage, background, class and patron deity boosts, class key boost, free boosts), then everything else in the order progression and variants, ancestry, heritage, background, patron deity (the worshipped deity, or the one chosen as patron, RULING-024), class (its effects, subclass, class features), feats in slot order, additional skills; within an entity, effects in list order, granted entities right after their grantor.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: p. 23 orders attribute boosts only; nothing orders the other grants.
- **Implemented in:** BUILD-002.
- **Revisit when:** a book orders non-attribute grants.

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

`ACTIVATION_WHILE_EQUIPPED` covers an item worn, held or otherwise carried.

- **Question:** When is an effect that works "while equipped" active, given that the books distinguish how an item is carried?
- **Official text:** "A character carries items in three ways: held, worn, and stowed. Held items are in your hands" … "Worn items are tucked into pockets, belt pouches, bandoliers, weapon sheaths, and so forth" … "Stowed items are in a backpack or a similar container" (Starfinder Player Core p. 234).
- **Status:** deviation
- **Ruling:** One activation merges the carrying states: a `WHILE_EQUIPPED` effect applies when its item is worn, held, carried, invested or wielded. An effect that needs a narrower state uses `WHILE_INVESTED` or `WHILE_WIELDED`; other distinctions are not modelled.
- **Decided by:** user (design approval, 2026-12-12)
- **Evidence searched:** Standard sources: no ruling.
- **Implemented in:** sf2e-schema `ACTIVATION_WHILE_EQUIPPED` annotation; BUILD-029.
- **Revisit when:** data needs an effect active in only one carrying state (gear and inventory).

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
- **Implemented in:** sf2e-schema `DeityBody.divine_skill_ids` annotation; BUILD-007.
- **Revisit when:** errata or a FAQ says how a two-skill deity's divine skill is chosen.

### RULING-024

A character may worship several deities and philosophies; "your deity" reads one patron deity.

- **Question:** May a character worship more than one deity, or a philosophy, and which deity does a rule reading "your deity" use?
- **Official text:** "Your character might worship several deities as part of a personal pantheon. You might instead choose a philosophy or decide your character is an atheist." (Starfinder Player Core p. 25). "These faiths and philosophies don't have an external godhead that offers benefits to devotees." (Starfinder Player Core p. 39; one faith listed there is practised beside a deity or instead of one). "In polytheistic traditions, a pantheon is a divine hierarchy of multiple (or even all) deities." (Starfinder GM Core p. 144).
- **Status:** ambiguous
- **Ruling:** The worship choice (`character/deity`) takes any number of deities and philosophies. A rule reading "your deity" (divine attribute, divine skill, sanctification, deity Lore) uses one patron deity the character names (`character/patron-deity`, opened when two or more deities are worshipped); with one deity, that deity is the patron. A philosophy never satisfies a deity read. Worshipped deities other than the patron, and philosophies, apply no effects; the sheet lists the edicts and anathema of every worshipped deity and philosophy.
- **Decided by:** user (2026-12-12)
- **Evidence searched:** Standard sources: no errata, FAQ or ruling on several deities or on which one a deity-reading rule uses; no Starfinder book prints pantheon stat blocks (Player Core pp. 35–39, GM Core pp. 144–145).
- **Implemented in:** sf2e-schema `PhilosophyBody` (MODEL-048) annotation; BUILD-002, BUILD-005, BUILD-006, BUILD-026.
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
- **Implemented in:** RULESET-001 to RULESET-004, RULESET-006, RULESET-007, RULESET-012, CHAR-002, CHAR-009 and BUILD-030; sf2e-schema MODEL-024 and MODEL-049; sf2e-data DATA-010, DATA-011, DATA-025, DATA-026 and DATA-027.
- **Revisit when:** Paizo publishes a Starfinder remaster, or an errata or FAQ says how sources combine.

### RULING-027

Galactic Ancestries' versions of six Player Core feats are separate feats.

- **Question:** Galactic Ancestries reprints six Player Core feats as standardized ancestry feats. Which text applies when both books are selected?
- **Official text:** "The following feats share names with feats from Starfinder Player Core. They have been directly incorporated into this book as standardized ancestry feats: All Hands on Deck, Distant Telepath, Double Draw, Internal Compartment, Linguistic Prodigy, Unconventional Weaponry." (Starfinder Galactic Ancestries p. 9). The texts differ: Double Draw is a kasatha feat with no prerequisite in Player Core, and needs three or more hands in Galactic Ancestries; Galactic Ancestries' Unconventional Weaponry adds a deity's favored weapon and gun training.
- **Status:** rules-silent
- **Ruling:** Each book's version is its own entity with its own id and text. A character can take whichever version their ancestry qualifies for, and both appear when both books are selected. Neither replaces the other, so there is no collision.
- **Decided by:** user (2026-12-13)
- **Evidence searched:** standard sources (searched 2026-12-13).
- **Implemented in:** sf2e-data (ids of the Galactic Ancestries feats); the collision check (DATA) confirms no shared id.
- **Revisit when:** errata to either book changes one of the six feats.
