# Dependabot groups and lockfile plan

Design: [2026-12-15-dependabot-groups-and-lockfile-design.md](../specs/2026-12-15-dependabot-groups-and-lockfile-design.md).

1. **Groups (T, S, D).** In each `dependabot.test.ts`, expect exact names in the toolchain groups and add a test that group patterns are exact dependency names and that each toolchain group holds all of its family; see it fail. Name the packages in `.github/dependabot.yml`, reword its groups comment, and update REPO-013, SCHEMA-011 and DATA-028.
2. **Lockfile (T).** In `tests/upstream.test.ts`, add rows for identical copies keyed by a schema workspace's name (passing, including the shape Dependabot wrote), and for a copy that differs, one under another key and copies with no root entry (failing); see them fail. Change check 4 in `assertLocked`, make the stub install's override rewrite every copy (`tests/helpers/workflow.ts`), and update RELEASE-014 and REPO-013.
3. Update living specs and run spec-gap-audit.
