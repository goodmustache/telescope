# Roadmap

Each row is one Superpowers cycle: brainstorm, then design doc, then living-spec update, then plan, then TDD execution, then spec-gap audit. Tick an item off when its living spec reaches `status: implemented`.

| # | Repo | Spec | Status |
|---|---|---|---|
| S0 | all | Setup: legal first commits, scaffolding, CI, SDD and Claude config | done |
| S1 | sf2e-schema | Core model v0: Source and Release (with attribution and trademark notice), Entity envelope with typed bodies, parameterized traits, graded item variants, Override, ReleaseBundle and Manifest, the Effect, Predicate and Expr tree, and progression and variant entities. Codegen for TS and JSON Schema (sf2e-schema #1) | done |
| S2 | sf2e-data | Authoring format, validator (including Reserved-term flags and `text_origin`), bundler, Pages manifest, fixture source, generated ATTRIBUTION.md | |
| S3 | telescope | Ruleset resolution: choosing sources, ordering releases by date, folding overrides, tracking provenance | |
| S4 | telescope | Character file format: YAML read and write, validation, migrations | |
| S5 | telescope | Builder engine for level 1: ancestry, heritage, background, class and subclass, boosts, skills, feats, 150 credits of gear. Modifier pipeline with stacking rules | |
| S6 | telescope | Builder UI, source picker, `/legal` page driven by the loaded sources | |
| S7a | sf2e-data | Extraction toolchain: PyMuPDF text spans, Docling tables, Vision or Tesseract OCR, action-icon matching, Claude-assisted structuring. Emits candidate book text per mechanics block, with its page | |
| S7b | sf2e-data | `aon-check`, which compares each extracted block with Archives of Nethys (AoN) after normalizing layout artifacts and cross-reference wording. Where they match, the block is confirmed for storage as `VERBATIM_ORC` from AoN's clean rendering. Where they differ, the book text is kept and the difference is flagged as a possible errata or FAQ change. Reports `VERBATIM_ORC` coverage per release. Its spec turns the "use as much official text as possible" rule in sf2e-data's CLAUDE.md into requirements | |
| S7c | sf2e-data | Player Core ingestion (ancestries, then classes, feats, equipment, spells), storing every `aon-check`-confirmed mechanics block verbatim, followed by errata and FAQ releases | |
| S8 | telescope | Leveling from 2 to 20, including partial boosts and the Free Archetype toggle | |
| S9 | telescope | Play aid: reference sheet, values with breakdowns, resources, rests, inventory and Bulk, spells | |
| S10 | telescope | Combat aid: quick values for strikes, saves and AC; manual HP, condition and action trackers; reminders for active effects | |
| S11 | sf2e-data + sf2e-schema + telescope | Society: Chronicle and Boon messages in sf2e-schema (moved from S1, reusing the Effect model), ingest the Guide to Organized Play, scenario chronicle data, chronicle log, XP and credits, boon unlocks applied to the character | |
| S12 | telescope | Upgrade mode: compare the pinned releases with the latest, show the diff, guide fixes | |
| S13 | telescope | PWA and offline support, accessibility pass | |
| S14 | telescope | Dice-rolling assist driven by roll specs. The player and GM still adjudicate | |
| later | sf2e-data + telescope | Ingest GM Core, Alien Core, Galaxy Guide, Galactic Ancestries and Tech Core; companions; starships (as their own spec) | |
