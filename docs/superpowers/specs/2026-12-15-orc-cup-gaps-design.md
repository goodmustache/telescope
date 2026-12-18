# ORC and CUP compliance gaps design

Card: [telescope#86](https://github.com/goodmustache/telescope/issues/86), sub-issues #221–#226. Repos: sf2e-schema (S), sf2e-data (D), telescope (T); guard-git holds no Paizo material and is unchanged.

Requirements:

- S: changes MODEL-031, SCHEMA-005, SCHEMA-010, RELEASE-005; adds a MODEL requirement for author-written strings.
- D: changes DATA-002, DATA-016, RELEASE-008; adds DATA-030.
- T: changes BUILD-019, LEGAL-001, RELEASE-003 (which S and D follow), REPO-002.

## Why

The licence notices are correct, but the guards that should keep Paizo material out of the data don't enforce yet, and some notices the Community Use Policy (CUP) requires are missing or unreachable. This closes those gaps before real book text enters sf2e-data.

## Decisions

- Book-text fields that carry no origin become `TextBlock`, which carries `TextOrigin`, so the validator can check each block against its source's licence.
- Reserved terms:
  - Bare deity, place, organization and character names and their adjectives are `allowAsName: false`.
  - Creature names used as rules options, and Lore topics named after deities or places, are checked on Archives of Nethys (AoN), one page at a time. A name hosted there is `allowAsName: true`; a name with no trace is `allowAsName: false`.
  - "Drift" and "Gap" are `allowAsName: true`. "Akashic Record" is not listed.
- The project follows the CUP fully, with its notice wherever Paizo material is presented.
- sf2e-data publishes `reserved-terms.yaml`, which lists Paizo proper nouns (Reserved Material, not covered by the ORC License). The file is not game data: its `LICENSE` carve-out excludes it from the ORC grant, and it is used only as a descriptive reference under the CUP. Prior art: Paizo's [CUP FAQ](https://paizo.com/community/communityuse/faq) lets free projects descriptively reference proper names and allows wikis; [dungeon-helper](https://github.com/sputhuffup-debug/dungeon-helper/pull/22) keeps a 305-term Reserved denylist in its code; [pf2e-mcp](https://github.com/rjenks/pf2e-mcp) labels Reserved Material as CUP descriptive reference, not ORC.
- sf2e-schema and sf2e-data have GitHub issues disabled, so their LEGAL.md contact points at telescope's issues.
- A scenario's ORC attribution may be read from any page of its PDF. Nothing else is read from those pages.

## Approaches

- **Origin tags.** Two alternatives were rejected:
  - A per-field `origin` enum beside each string adds a field the validator must pair by convention.
  - Leaving the strings untagged and scanning them leaves verbatim-versus-paraphrase invisible.
  - `TextBlock` already exists and is checked once, generically.
- **Reserved-term scope.** A list of bare names, plus whole ORC names as allow-entries, keeps the scan precise. Banning every term that contains a Reserved word would reject ORC feat and heritage names.

## sf2e-schema: intentional 0.x break, v0.9.0

- Field changes:
  - `Note.markdown` (string) becomes `Note.text` (`TextBlock`, required).
  - `FeatBody.prerequisites_text`, `frequency`, `trigger` and `requirements` become `TextBlock`, with the same names and new numbers.
  - The old numbers, and the name `markdown`, are reserved.
- A new MODEL requirement lists the fields that stay plain strings, because they are author-written UI text that never holds book prose:
  - `Effect.label`, `Modifier.label`, `SubclassSlot.label`;
  - `ChoiceSet.prompt`, `ChoiceOption.label`;
  - `ItemBody.usage`, `ActionCost.activity_text`;
  - `Trait.value`;
  - `Override.reason`, `Override.errata_ref`;
  - `SourceRelease.label`.
- The `LICENSE_CUP_REFERENCE` comment states that no Paizo text is reproduced verbatim. A paraphrase is the project's own wording.
- The release follows the breaking-gate process in `docs/versioning.md`:
  - the break goes in its own commit;
  - `BUF_BREAKING_AGAINST` is set to that commit's SHA;
  - the PR merges with a merge commit, and the CHANGELOG carries a migration section;
  - the version becomes 0.9.0;
  - a follow-up PR removes the override.

## sf2e-data (after v0.9.0)

- **Pin and scan.**
  - Pin v0.9.0.
  - The reserved-term scan drops the five retyped string fields, because `TextBlock.markdown` now covers them.
  - Each hit names the parent field (`FeatBody.trigger`), not `TextBlock.markdown`.
  - DATA-002 and DATA-016 are updated to match.
- **AoN rule.** The data-reviewer agent and legal-check follow the rule `CLAUDE.md` already states:
  - copy only ORC mechanics text that matches the book;
  - never copy AoN's own additions, or Reserved lore that AoN hosts under the CUP;
  - read one page at a time, with no bulk crawling.
- **DATA-030: origin against licence.** Every `TextBlock` in an entity, an override entity or a PATCH partial, nested blocks included, must fit the licence of the source that holds its file:

  | Source licence | Allowed origins  |
  | -------------- | ---------------- |
  | ORC            | any              |
  | CUP reference  | not verbatim ORC |
  | ORIGINAL       | only ORIGINAL    |

- **`allowAsName`.**
  - DATA-016 states that an `allowAsName: true` term is never flagged, and that keeping names out of flavor and lore is human review's job.
  - Matching is case-sensitive.
- **`reserved-terms.yaml`.** The file holds terms only, never text, drawn from every attributed work.
  - ORC names that contain a Reserved term are listed whole as `allowAsName: true`.
  - Chronicle boon and item names are `allowAsName: true`.
  - Not listed:
    - common English plane names;
    - Paizo, Pathfinder and Starfinder, which the notices cover;
    - bare "Akashic" and "Society".
  - **ORC-text sweep.** Each `allowAsName: false` term is searched for in the ORC text of every book. Each hit gets one of two fixes:
    - a whole-phrase allow-entry;
    - or, where the bare term runs through mechanics prose, the term itself becomes `allowAsName: true`.
  - `sources/README.md` says to rerun the sweep when a book or errata joins.
  - A test checks that no banned term equals, as a whole term, an ORC rules term.
- **Test fixture.** An invented name replaces "Eox".

## telescope (after v0.9.0)

- Pin v0.9.0. The builder reads the retyped fields through `.markdown` (BUILD-019).
- An invented name replaces "Kira of the Drift" in a fixture.

## Attribution (all three LEGAL.md files)

Each scenario's credit and copyright lines are taken word for word from its ORC notice:

| Scenario                      | Author           |
| ----------------------------- | ---------------- |
| #1-04 The Great Absalom Relay | Alex Speidel     |
| #1-05 Sloughscar Summit       | Lysle Kapp       |
| #1-06 Magic in the Mist       | Scott D. Young   |
| #1-07 Seize and Destroy       | Shan Wolf        |
| #1-08 Compliance Protocol     | Elizabeth V Nold |

Each title uses the book's curly apostrophe, #1-01's included.

## CUP notices (S, D, T)

The CUP requires:

- a legible, accessible notice in every project that uses Paizo material;
- free access, with no implied endorsement;
- no Paizo art, logos or trade dress;
- Paizo's copyright notices and credits, reproduced;
- visible, up-to-date contact information.

The existing notices match the CUP word for word. The gaps:

- **Contact.** The LEGAL.md contact links in sf2e-schema and sf2e-data point at telescope's issues.
- **No-JS fallback.** telescope's `app.html` gains a `<noscript>` notice, with an e2e test (LEGAL-001).
- **Release notes.** Every `release create` call appends the CUP notice and a LEGAL.md link (RELEASE-003).
  - The order is: CHANGELOG section, then notice, then generated notes.
  - On the semver channel, the notice goes in after the empty-section guard, so it never hides an empty section.
- **repo-guard.** Each repo's required notice list gains the "unofficial, free, non-commercial … trade dress" sentence and the "Free" policy bullet where missing; sf2e-data's list also gains the mechanics statement (REPO-002).
- **sf2e-data site.** The notice in sf2e-data's site gets a test (RELEASE-008).
- **Metadata.**
  - sf2e-schema's `package.json` gains `bugs` and `homepage`.
  - The repository descriptions of sf2e-schema and sf2e-data say "Unofficial, free …".

## Not changed

- Matching stays case-sensitive. Reserved terms are capitalised proper nouns, and lowercase common uses pass.
- `Entity.name`, `lore_topics` and `PresetPick.lore` are not scanned. They hold names, which the CUP allows as descriptive references.
- Errata and FAQ PDFs carry no ORC notice and amend books that are already attributed, so they get no credit line.
- Pathfinder books and AoN pages cited in `docs/rulings.md` are cited, not reproduced, so they need no attribution.
