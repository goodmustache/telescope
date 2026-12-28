# Source scanners shipped from guard-git: design

Issue: goodmustache/telescope#357 (part of #347). T = telescope, S = sf2e-schema, D = sf2e-data, G = guard-git. `helpers/` is `tests/helpers/` in T and `test/helpers/` in S, D and G.

## Intent

`source.ts`, `scope.ts` and `shell-env.ts` under `helpers/` are copied in T, S and D (about 1,450 lines each), and G has its own `source.ts`. A fix in one copy doesn't reach the others. The goal is one copy, in G, tested there and pulled into each host with the subtree.

- **Goals:** one copy of the three scanners and of their tests; no host scan becomes weaker; every requirement ID cited in a host stays cited.
- **Non-goals:** sharing the scan rules (see [Not shared](#not-shared)); changing what a scan reports, except for the one bug fix below; faster tests (the gain is one place to fix).
- **Anti-goals:** a host script that needs a scanner at run time; a second trusted definition of `escapeRegExp`.

## Differences between the copies

Compared without `//` comments, whitespace, commas and non-null `!` marks:

| File           | Copies     | Difference in behaviour                                                                                                                          |
| -------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source.ts`    | T, S, D, G | None. G declares `Arg` before `Lexed`                                                                                                            |
| `scope.ts`     | T, S, D    | One, in `skipSpace`: T and D (`scope.ts:121`) look at most 256 characters ahead; S (`scope.ts:120`) has no limit. T and D are otherwise the same |
| `shell-env.ts` | T, S, D    | None                                                                                                                                             |

`skipSpace` finds return types, function bodies and initializers. The scanners blank comments to spaces, so in T and D a gap of more than 256 characters hides the initializer when it holds a line break or comes before the `=`. A one-line gap after the `=` is read correctly. S is right in every case. Over the 431 files the scans read today, both versions give the same results.

**Sources:** `scope` from S; `source` from G, which has the licence header and strict index checks; `shell-env` from T, for the same reasons. S's copies have no licence header, so `scope.mjs` gets one.

## Modules and API

Three modules at G's top level, beside `log.mjs`, each with a `.d.mts`. The top level is already covered by G's scans (`test/helpers/repo.ts:31`, `test/scans.test.ts:290`) and type check (`"*.d.mts"` in `tsconfig.json`); a new directory would need changes to both.

```ts
// source.d.mts
export interface Lexed {
  stripped: string;
  masked: string;
}
export interface Arg {
  text: string;
  masked: string;
  start: number;
}
export function lex(source: string): Lexed;
export function callArgs(lexed: Lexed, open: number): Arg[];
export function splitTop(text: string): Array<[number, number]>;
// scope.d.mts, which imports the type Lexed from "./source.d.mts"
type Kind = "const" | "let" | "var" | "parameter" | "import" | "declaration";
export interface Binding {
  kind: Kind;
  scope: [number, number];
  init?: string;
}
export function closing(masked: string, open: number): number;
export function expressionEnd(masked: string, start: number): number;
export function functionHead(
  masked: string,
  close: number,
): { type: [number, number]; body: number } | undefined;
export function initializerStart(
  masked: string,
  from: number,
): number | undefined;
export function resolve(
  lexed: Lexed,
  name: string,
  at: number,
): Binding | undefined;
// shell-env.d.mts
export function shellScriptEnvReads(source: string): string[];
```

This is what the hosts' scans and tests import today. `typeEnd`, `declarationsOf` and the optional `closeAt` parameters are used only inside `scope`, so they are not declared. At run time none of the three imports anything, like `log.mjs`, so a host needs none of G's dependencies.

## escapeRegExp: scope stops needing it

`scope` uses `escapeRegExp` once, to find a name in the source (`declarationsOf`, S `scope.ts:579`). The shipped version finds it without a regular expression: `indexOf` in a loop, keeping a match when neither neighbour is `[\w$]` and the character before is not a `.`, unless that `.` ends a `...`. After a match the search continues past it, otherwise one character on. That is the same rule, for any non-empty name; an empty name returns no declarations.

So `escapeRegExp` stays in each host's `scripts/cli.mjs`, the hosts' scans trust the same definition as now, and G's rule that no escaping helper is trusted (GUARD-010, `test/scans.test.ts:868`) doesn't change. Rejected:

- **Define it in G and re-export it from `cli.mjs`.** The hosts' scans trust only a definition in `scripts/cli.mjs` (T `regexp-scan.ts:11`), and G's scan would need its first exception. `cli.mjs` would also load a third subtree file, which the per-commit guard step doesn't extract.
- **Pass it as an argument, or import the host's `cli.mjs`.** Every caller of `resolve` would have to supply it; and G has no `cli.mjs` outside its fixtures.

## Effect of new top-level modules

| Place                                                                                                                   | Effect                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G's scans                                                                                                               | They read the new modules with no list change. By reading, the only violation is the `RegExp` removed above; the implementer confirms by running them. The modules read no environment variable                                       |
| G's lint                                                                                                                | One change: Oxlint's `require-array-sort-compare` refuses `[...new Set(names)].sort()` in `shell-env` (T `shell-env.ts:560`), so the module sorts with an explicit code-unit comparison                                               |
| G's file lists                                                                                                          | `scans.test.ts:272` and `:797` check that files are included, not an exact list. Entry points are files with a shebang (`hook-log.test.ts:72`), which these lack. The test at `scans.test.ts:1012` ("import nothing") gains the three |
| G's protected files                                                                                                     | No change. GUARD-020 names only files the hook or githooks load, and `guard-git/` is protected as a directory                                                                                                                         |
| CI's per-commit guard step                                                                                              | No change in T (`ci.yml:81`), S (`:75`) or D (`:73`). It extracts four named files, and neither `repo-guard.mjs` nor `cli.mjs` imports a scanner                                                                                      |
| `copyGuardGit` (T `helpers/repo.ts:22`), S `workflow.test.ts:114`, the smoke tests' `FILES` (T `:33`, S `:30`, D `:33`) | No change, for the same reason                                                                                                                                                                                                        |
| Host scans, lint, format, spec check, test run                                                                          | They still skip `guard-git/`, and the drift check compares the whole tree. The time-limit scans follow imports into it, and find no process started there                                                                             |

## Type check

A host's `tsrs` reaches `guard-git/log.d.mts` today, through `scripts/cli.d.mts`. It will also reach `source.d.mts`, `scope.d.mts` and `shell-env.d.mts`, through the tests. No `include` changes.

- **D, DATA-039** (`data-pipeline.md:38`): "only through `scripts/cli.d.mts`" becomes "only the declarations that `scripts/cli.d.mts` and the tests import: `log.d.mts`, `source.d.mts`, `scope.d.mts` and `shell-env.d.mts`". Its test (`guard-git-exclusions.test.ts:40`) pins one file and its reason. It will pin the sorted list of four files, and the reason for `log.d.mts` only: the others have several importers, and pinning those would fail on every new import. The test's name changes to match.
- **T, REPO-006** (`repo-hygiene.md:37`): the `tsrs` clause names the same four files. Its test (`guard-git-exclusions.test.ts:87`) checks only `include`, so it doesn't change.
- **S:** no change. `CLAUDE.md:73` already allows guard-git's `.d.mts` files, and RELEASE-009 (`release.md:44`) speaks only of the source scans, which still skip `guard-git/`.

## Tests

- **Move to G:** `source.test.ts` (the same cases in all three hosts), and the table of over 100 shell sources in `shell-env.test.ts` (identical in all three). The hosts delete them.
- **Stay in each host:** the two tests in `shell-env.test.ts` that read its own `scripts/*.sh`: "every shell script is checked" and the allowlist. They now test that the host's scan is wired to G's module.
- **New in G:** direct tests of `closing`, `functionHead`, `initializerStart` and `resolve`. Today only the hosts' scan tests cover them (T and D `working-copy.test.ts`, S and D `workflow.test.ts`), so G could tag a broken `resolve` and learn of it at the first pull. Cases: shadowing, parameters, destructuring, rest elements, `var` in a function, two declarations in one scope, names containing `$`, a property of the same name, and two gaps of over 256 characters, one before the `=` and one after it with a line break, for which no test exists.
- **IDs:** RELEASE-009, 010, 015 and 016 in T, RELEASE-006, 009 and 010 in S, and RELEASE-009, 010 and 014 in D are all still cited by other tests or by the two that stay.

**Importers.** Each host deletes its three helpers and imports `guard-git/<module>.mjs` by relative path. All change `env-scan`, `regexp-scan` and `shell-env.test.ts`. T also changes `working-copy-scan` and the `log-escape` and `release-workflow` tests; S the `workflow` test; D `working-copy-scan` and the `workflow` test. G deletes `test/helpers/source.ts` and changes `env-scan`, `regexp-scan`, `scans.test.ts` and `hook-log.test.ts`.

## Spec, version and docs

- **GUARD-048, the tokenizer** (GUARD-047 is taken, `docs/spec.md:449`): what `lex` blanks, that offsets and lines are kept, when a `/` starts a regex, and what `callArgs` and `splitTop` return.
- **GUARD-049, name resolution:** what each `scope` function returns, and its known limit (question 2).
- **GUARD-050, shell environment reads:** the rules now in T's RELEASE-016 (`release.md:109` to `:111`), moved as they are.
- **GUARD-010** (`docs/spec.md:266`): the three modules join `forbidden.mjs` and `log.mjs` as modules that import nothing.
- **Hosts:** T's RELEASE-016 keeps its allowlist and refers to GUARD-050 for what counts as a read. S's RELEASE-006 (`release.md:18`) and D's RELEASE-014 (`:31` and `:44`) refer to GUARD-050 instead of T.
- **Version:** `0.3.0`, tag `v0.3.0`. It only adds, so a host can pull it and keep its own helpers.
- **G's README and spec layout:** list the three modules and what they are for. The host contract gains nothing, because a host doesn't have to use them. A short "Migrating to v0.3.0" section says which helpers a host may delete.

**Order.** G merges and is tagged. Each host's pull request then holds the subtree pull first and the change second, because `spec:check` can't resolve GUARD-050 before the pull. T goes last, so the references to T's RELEASE-016 stay valid until S and D have changed theirs.

## Not shared

Sharing these would mean designing a configuration for each rule. Changed lines, by `diff`:

- **`env-scan`:** 252 lines differ between T and D, 104 between S and D, and 331 between T and G. It holds each repo's allowlist and exceptions.
- **`regexp-scan`:** 54 to 59 lines differ between hosts and 182 between D and G. Hosts trust `escapeRegExp`, D also trusts `termPattern`, and G trusts nothing.
- **`working-copy-scan`:** only T and D have it, with 140 lines different, because T has workspaces and an exempted function.

## Risks

- **A fix takes longer to land:** a G pull request, a tag and three subtree pulls. A host can't patch a scanner locally, because the drift check fails.
- **One bug reaches four repos,** G's own guard scans included. The direct tests in G and every repo's scan tests are the protection.

## Questions for the maintainer

1. **Ship `.mjs` and lose type checking inside the scanners?** G's `tsrs` doesn't read `.mjs`, and nothing compares a `.mjs` with its `.d.mts`. Shipping `.ts` would keep the checks, but each host would then type-check G's source under its own compiler options. _Recommendation: `.mjs`, as the issue says and as G's other modules are, with a G test that each module's exports are the names its `.d.mts` declares._
2. **Fix the other 256-character limits now?** Even S's `scope` looks only 256 characters around a name, and for the `=>` or `{` after a type. _Recommendation: no. State the limit in GUARD-049 and open an issue, so this change moves code and fixes one known bug._
3. **Move the shell-read rules out of T's RELEASE-016?** Otherwise the rules live in T and the code in G. _Recommendation: yes, move them to GUARD-050._
