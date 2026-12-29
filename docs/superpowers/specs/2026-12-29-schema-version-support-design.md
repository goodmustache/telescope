# Schema and data version support — design

## Context

Telescope, sf2e-data and sf2e-schema release separately. The catalog accepts data built with any schema from `0.9.0` to the installed minor, the semver site build checks only the channel of the data it will load, and nothing says or checks in which order the repositories release.

A **line** is a schema's `MAJOR.MINOR`. The policy:

- **Semver.** A telescope release supports exactly two lines, with all their patches: the one it pins and the one released immediately before it. It supports only sf2e-data semver releases built with those lines. When the pin moves to a new line, support for the oldest line, its compatibility code, fixtures and tests go in the same change.
- **Delta.** Always the latest delta of all three repositories, with no compatibility promise.
- **Upgrade order.** Telescope releases support for a new line before sf2e-data publishes a semver release built with it.

## Goals, non-goals

- **Goal:** each rule is checked where a wrong release would be built, before the site is built.
- **Goal:** moving the pin means editing one value, and forgetting to edit it fails a test.
- **Non-goals:** character file formats (CHAR-009), a version bump or a release in any repository, checks on delta beyond the catalog's.

## Decisions

1. **Telescope steps.** Once telescope has a semver release, it releases each line before its pin moves to the next. Otherwise it could skip a line that sf2e-data is on. The pin is the newest line except while telescope catches up.
2. **Data first, once.** A semver site needs semver data, so sf2e-data's first semver release comes before telescope's. The upgrade order applies from telescope's first semver release.
3. **Data steps too.** Once telescope has a semver release, sf2e-data releases on each line before its pin moves to the next. Otherwise each repository could wait for the other. This is documented, not checked.
4. **Rebuilds of an existing tag skip the order check,** because the release was checked when it was first built.
5. **Forks skip telescope's order check,** because a fork syncs whole versions and can't publish the ones it missed. They keep the check on their data's schema.
6. **Delta can lag.** Telescope's delta build fails on a new schema line until the pin moves, and the pin may wait for a semver release. The last published delta stays up.

## Design

### Supported lines (RULESET-001)

`packages/ruleset/src/schema-lines.ts` holds `PREVIOUS_LINE`, the one value to edit when the pin moves. It is a constant because "minor − 1" is wrong after a major release. The other line is the installed schema's. A repository test compares the constant with the installed schema's `CHANGELOG.md`. The module has no imports, so `scripts/build-site.mjs` can load it.

### The data's schema (RELEASE-018)

After it checks the data site's channel, the semver build requires the `sf2e-schema` ref in the data's `version.json` to be on a supported line. This applies to rebuilds and forks too, since the site couldn't read the data otherwise.

### Release order (RELEASE-019; sf2e-data RELEASE-017)

`scripts/schema-order.mjs` in both repositories, run in `build-semver` right after the schema install, so a wrong order fails before the tests and the build. It reads the last release's schema from that release's `version.json`, and the released lines from the schema repository's tags.

| Repository | Passes on                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| telescope  | the first line after its last release's, or that line if none is newer; the newest line for its first release |
| sf2e-data  | the live telescope release's line or the one before it; any line while telescope has no semver release        |

## Requirements

- telescope: RELEASE-018 and RELEASE-019 added; RULESET-001, RELEASE-007, RELEASE-008, RELEASE-014 and RELEASE-016 changed.
- sf2e-data: RELEASE-017 added; RELEASE-007 and RELEASE-014 changed.
