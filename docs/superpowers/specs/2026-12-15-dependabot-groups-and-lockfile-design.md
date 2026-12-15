# Dependabot groups and lockfile design

Cards: [telescope#201](https://github.com/goodmustache/telescope/issues/201) and [telescope#202](https://github.com/goodmustache/telescope/issues/202). Repos: telescope (T), sf2e-schema (S), sf2e-data (D). Requirements changed: REPO-013 and RELEASE-014 (T), SCHEMA-011 (S), DATA-028 (D).

## Goal

Dependabot's toolchain groups apply, and a Dependabot PR in telescope passes CI on Dependabot's own lockfile.

## Design

**Groups name exact packages.** Dependabot scores how specific each group is for a dependency, and a group with no patterns scores highest (`pattern_specificity_calculator.rb` in dependabot-core). The wildcard groups `@typescript-eslint/*` and `@bufbuild/*` therefore lost every dependency to the pattern-less `bun-minor-and-patch` catch-all, whose run log says "belongs to more specific group". Groups run in file order, and a later group skips a dependency an earlier one handled, so groups that list exact names before the catch-all apply, as oxlint's does. Each repository's groups now name their packages, and the tests reject a wildcard group pattern and require every `@typescript-eslint/` and `@bufbuild/` dependency to be in its group, so a new package can't fall back to the catch-all unnoticed. `ignore` keeps its `@bufbuild/*` wildcard, which applies.

**The lockfile Dependabot writes is accepted.** Dependabot runs Bun 1.4.2. Its `bun.lock` has no `libc` or `hasInstallScript` fields, and in telescope it copies the schema's `packages` entry under `@telescope/character/` and `@telescope/ruleset/`. Bun 1.4.5 installs from that lockfile with `--frozen-lockfile`, and a plain `bun install` leaves it unchanged. Only RELEASE-014's check 4, which allowed one schema entry, failed. Check 4 now also allows copies keyed by a schema workspace's `name` that equal the one entry exactly; an identical copy resolves to the same object, so checks 5 to 8 still cover what is installed. The test stub's override rewrite changes every copy. In sf2e-schema and sf2e-data, Dependabot's lockfile already passed; their PRs failed only on the oxlint pin the oxlint group's PRs update by hand.

A workflow that rewrites the lockfile on Dependabot's branches was rejected: it needs a write token, its commit triggers no CI, and Dependabot stops rebasing a PR with a commit it didn't write.
