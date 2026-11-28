# Roadmap

Each row is one Superpowers cycle: brainstorm, then design doc, then living-spec update, then plan, then TDD execution, then spec-gap audit. Tick an item off when its living spec reaches `status: implemented`.

| # | Repo | Spec | Status |
|---|---|---|---|
| S0 | all | Setup: legal first commits, scaffolding, CI, SDD and Claude config | done |
| S1 | sf2e-schema | Core model v0: Source and Release (with attribution and trademark notice), Entity envelope, parameterized traits, graded item variants, Override, the Effect and Predicate DSL, Chronicle and Boon. Codegen for TS and JSON Schema | |
| S2 | sf2e-data | Authoring format, validator (including Reserved-term flags and `text_origin`), bundler, Pages manifest, fixture source, generated ATTRIBUTION.md | |
| S3 | telescope | Ruleset resolution: choosing sources, ordering releases by date, folding overrides, tracking provenance | |
| S4 | telescope | Character file format: YAML read and write, validation, migrations | |
| S5 | telescope | Builder engine for level 1: ancestry, heritage, background, class and subclass, boosts, skills, feats, 150 credits of gear. Modifier pipeline with stacking rules | |
| S6 | telescope | Builder UI, source picker, `/legal` page driven by the loaded sources | |
| S7a | sf2e-data | Extraction toolchain: PyMuPDF text spans, Docling tables, Vision or Tesseract OCR, action-icon matching, Claude-assisted structuring | |
| S7b | sf2e-data | `aon-check` validator, which compares our data against Archives of Nethys (AoN), and finding errata and FAQ changes from AoN diffs | |
| S7c | sf2e-data | Player Core ingestion (ancestries, then classes, feats, equipment, spells), followed by errata and FAQ releases | |
| S8 | telescope | Leveling from 2 to 20, including partial boosts and the Free Archetype toggle | |
| S9 | telescope | Play aid: reference sheet, values with breakdowns, resources, rests, inventory and Bulk, spells | |
| S10 | telescope | Combat aid: quick values for strikes, saves and AC; manual HP, condition and action trackers; reminders for active effects | |
| S11 | sf2e-data + telescope | Society: ingest the Guide to Organized Play, scenario chronicle data, chronicle log, XP and credits, boon unlocks applied to the character | |
| S12 | telescope | Upgrade mode: compare the pinned releases with the latest, show the diff, guide fixes | |
| S13 | telescope | PWA and offline support, accessibility pass | |
| S14 | telescope | Dice-rolling assist driven by roll specs. The player and GM still adjudicate | |
| later | sf2e-data + telescope | Ingest GM Core, Alien Core, Galaxy Guide, Galactic Ancestries and Tech Core; companions; starships (as their own spec) | |
