# Workflow

How a piece of work goes from a roadmap card to a merged pull request in telescope (T), [sf2e-schema](https://github.com/goodmustache/sf2e-schema) (S), [sf2e-data](https://github.com/goodmustache/sf2e-data) (D) and [guard-git](https://github.com/goodmustache/guard-git) (G). It adds to each repo's `CLAUDE.md`, whose hard rules win, and to the spec loop in [docs/specs/README.md](specs/README.md). "The user" is the maintainer running the session.

## Workspace

The repos are checked out side by side, with the books beside them:

```text
<workspace>/
  telescope/  sf2e-schema/  sf2e-data/  guard-git/
  Starfinder PDFs/     the books, never committed
  worktrees/           linked worktrees, one per repo and branch
```

- Run `scripts/setup-claude.sh` once per clone of T, S and D. G has neither that script nor `scripts/repo-guard.mjs`; skip the steps here that use them.
- A session that starts in `<workspace>` loads no repo's `.claude/` agents, skills, hooks or permission rules. Read the ones the work needs and follow them, or hand them to a subagent. To load the shared agents everywhere, link each file of `guard-git/agents/` into `~/.claude/agents/`.
- Use one session per card or pull request. Before ending it, put its state in the plan, the issue or the pull request.
- Knowledge the next person needs goes in these repos, not in one machine's notes.
- `bun run wf <command>` in T, S and D (`bun wf.mjs <command>` in G) runs the shared workflow commands (GUARD-036 in `guard-git/docs/spec.md`); `<command> --help` prints its usage. `wf wt new <slug> [repos…]` creates the worktrees, on a new branch at `origin/main`; `wf wt status [slug] --prs` shows them; `wf wt rm <slug>` removes only merged, clean ones. For the scratch worktree of a parallel task whose patch reached `main` as another commit, add `--discard-commits`: it lists the commits it gives up.

## Board and issues

The roadmap is GitHub Project [goodmustache #1](https://github.com/orgs/goodmustache/projects/1).

- All issues live in telescope, whatever repo the work lands in; the `Repos` field says where. S and D have issues disabled.
- Fetch only the card you work on: `gh project item-list 1 --owner goodmustache --limit 1000 --format json | jq '.items[] | select(.step == "<card>")'`. Sub-issues share its `Step`; the card is the match that is a draft or has no parent (`gh api repos/goodmustache/telescope/issues/<n>/parent` returns 404).
- If the card is a draft, convert it to a telescope issue: `gh api graphql -f query='mutation($i:ID!,$r:ID!){convertProjectV2DraftIssueItemToIssue(input:{itemId:$i,repositoryId:$r}){item{id}}}' -f i=<item id> -f r=$(gh repo view goodmustache/telescope --json id -q .id)`. Then give it a type, and a label if one fits.
- Split it into sub-issues that can run in parallel within a wave, with blocked-by links between waves. Plan the tree first, in waves, as a table with the columns number, title, type, labels, repos, status, blocked by and body file (title and type are required). The wave is not a column: keep it in the plan and put its links under blocked by. Create it with `bun run board tree <card #> <table file>`, which also sets Status to Ready and copies the card's Step and Repos (columns: REPO-017).
- Every new issue **must** have a type: `Bug` (something behaves wrongly, including wrong data or a flaky test), `Feature` (new functionality or game data) or `Chore` (everything else: docs, tooling, refactors, version pins, releases). Set it with `--type` on `gh issue create` or `gh issue edit <n> -R goodmustache/telescope`.
- Labels are optional: `documentation` or `dependencies` when one fits.
- Move the card to In progress when work starts, and each sub-issue through In progress and In review, with `bun run board move <issue…> <status>`. Close it with `bun run board done <issue…> [--comment-file <file>]`, which also sets Done.
- A follow-up found while working a card (a deferred finding, a spec gap, tech debt) becomes its sub-issue at once, except an edge case with no real case ([Reviews](#reviews)). The card is Done when all of them are and its living spec is `status: implemented`.

## Rulebooks

Never rely on memory for a rule. `CLAUDE.md` says which sources may be read and how code cites them.

- Look rules up in the corpus first, from the D checkout: `bun run corpus find|grep|show|page|cite|errata|check-citations`, and each book's `toc.md`. After adding a PDF, run `bun run extract` there.
- Search with `corpus grep`, which joins each paragraph. `pdftotext` breaks sentences across lines, so a phrase it misses isn't proof that the rule is absent.
- When the corpus lacks a page, extract only that page (`pdftotext -layout -f N -l M`) to a temporary folder outside the repos.
- Documents and findings cite book and printed page. Code cites book and headings, never a page.
- If no errata or FAQ covers a question, say so; don't assume none exists.

## Plans

- The design doc and the plan each get a plan review and, when they state or depend on rules, a rules review before the user is asked to approve them.
- A plan put up for approval opens with a "Where we are" table: each part's status, with a mark on the next step. A fix round adds "What this round changes" (area or file, change) ahead of its findings.
- Keep only the current round in full. Finished rounds become one line, repeated process rules go in one section, and an approved design is linked, not repeated. A fix-round plan is about 40 lines, one line per finding.
- Every implementation plan has a wave table: wave, parallel tasks with the files each owns, depends on.
- Keep tasks small: one finding group, or one script with its test. Shared files go to a scaffold task or are merged by the main session, from one patch per agent against a common commit (`git apply -3`).
- A task that needs another's exports works against a stub written from the design, so it needn't wait.
- Before repeating work a sibling repo has done, read that pull request's review findings and check each one across the whole target repo.
- The last task is "update living specs and run spec-gap-audit", followed by the pre-PR review. Skip the audit when no source file and no requirement changed, and say so in the pull request.
- Tighten a requirement when `spec:check` reports it as too long. When a requirement imports one from another repo, cite the child ID, not a split parent, and override each clause that differs.
- A card's last pull request deletes its plan.

### Plan review

A fresh `reviewer` gets the document, repo and spec paths, and the card text (for a plan, also the approved design). It checks against the actual code and specs that:

- every file, symbol, command and requirement ID exists and behaves as stated;
- the card and design are fully covered, with nothing beyond them;
- the step order works, respecting cross-repo dependencies and version pins;
- tests fail without the change, and edge cases and other affected structures are covered;
- the last step is the pre-PR review.

Bring the user anything that changes scope or needs a decision. Ask for approval with a short list of what the reviews changed and what is open.

### Rules review

Run it in parallel with the plan review, on the same revision; each revision reruns both.

1. List every rules claim the document makes or relies on, with book and page.
2. Dispatch fresh `rules-reviewer` agents in parallel, one per book or rules area, with the document, its claims, the corpus path and the PDF path. They confirm or refute each claim, and look for exceptions, interactions and related entries the document misses.
3. Cover **every** book in the PDF folder, including those whose data isn't planned yet. Ask of each: what in this book could the design not express without significant change? Fold the answers in or name them as limits.
4. Before calling a question open, check the errata and FAQ, Archives of Nethys, the Paizo forums, and Pathfinder Second Edition (Remaster) answers where the text is the same.
5. Bring the user conflicts between sources and rulings the books leave open; never pick one silently. Each becomes an entry in the [rulings log](rulings.md).
6. A design that touches game content also gets a legal review by a fresh agent using the `legal-check` skill.

Record waivers in the document.

## Subagents

| Agent            | Use                                                                |
| ---------------- | ------------------------------------------------------------------ |
| `implementer`    | one planned task                                                   |
| `fix-wave`       | one group of related review findings                               |
| `task-reviewer`  | one task's diff, and its later rounds                              |
| `reviewer`       | a design, a plan or a whole branch, and the `spec-gap-audit` skill |
| `rules-reviewer` | rules claims, one per book or area                                 |
| `corpus-runner`  | corpus, PDF and test runs                                          |

Use a general-purpose agent only when none fits.

- Run independent work in parallel, but never two editors on one checkout. Cross-repo work goes in dependency order.
- Set the model explicitly: the cheapest that can do the job, the most capable for design, plan and whole-branch reviews. The model given at dispatch overrides the one in the agent's file.
- Tell subagents to commit unsigned and to follow the rules on docs under [Commits](#commits).
- Pass inputs as file paths, give each agent one task, and ask for a short reply with the details in a file.
- `bun run wf show <ID…> --tests` prints a requirement or ruling and the tests citing it.
- Run at most two test processes at once, through `bun run wf t [files…]` or `bun run wf gate`, which take a machine-wide lock. telescope's full suite is that whole allowance, so it holds both of the lock's slots. A fix agent runs the full suite before it commits.

## Reviews

- The first round uses a fresh reviewer that never saw the authoring conversation. Give it the target, a one-sentence intent and known open issues as bare symptoms: no summary, reasoning or rulings. Tell it not to report what linters, type checkers or CI catch.
- Each finding has a location, evidence (`file:line`, a failing test or a book page), a concrete failure scenario and a severity. A few sure findings beat many doubtful ones.
- Verify each finding yourself. Waive what is style-only, doubtful or not worth it, and record why where a fresh reader would raise it again.
- **Check an edge case against real cases before fixing it.** Look for at least one current real case: published content (the published books and Society scenarios, whether or not our data has them yet), or something a player can do in the app. With one, fix it. Without one, fix it only when the fix is minimal; otherwise describe it in a doc comment (TSDoc, a `.proto` comment) at the code where it arises, saying what goes wrong and what content would make it real. Remove the comment when a fix makes it untrue, and fix the case when such content appears.
- **Fix the class, not the instance.** State the cause at its broadest, list every instance in the repo, and fix them together. Recheck earlier rounds' classes too. If a cause recurs, find out why the earlier fix missed it.
- Send fixes back to the reviewer that raised them. It checks its own findings and what the fix broke; unrelated new problems wait for the next cycle, unless they concern security, data loss or correctness.
- To try the builder on a character, run `bun run probe <file>` instead of a file in `src/`. To time it, or compare it with another commit, run `bun run bench [--base <ref>]`.
- Mutation-check new tests and call sites: delete the argument or the guard, and see a test fail. `bun run wf mutate <list.json>` does this in a scratch copy, with paths relative to the repository's top level; `--changed [files…]` builds a list from the lines the branch adds to JavaScript and TypeScript sources, all or the named ones, and fails when the cap (`--max`, default 20) leaves mutants out.
- Review guard-git for accidents, not attacks. In its command hook, fix only the everyday commands it wrongly blocks.

### Pre-PR review

1. Run `bun run wf gate` in each repo (the checks, the guard and the suite); it must pass.
2. In parallel, one fresh `reviewer` per repo reviews the whole branch, plus one for the contracts between repos when several changed. They also check that each change implementing a rule carries a citation matching the book, and flag rules the design's rules review didn't cover.
3. Group confirmed findings by cause and run one `fix-wave` agent per group, one at a time per repo.
4. Rerun the checks, then resume each reviewer with its fix commits.

Repeat steps 3 and 4 **without stopping for approval**, until a round has no Critical or Important finding. Remaining Minors become follow-ups. Stop early only for a change of scope or a rules conflict. Then report what was waived or deferred. This replaces the Superpowers limit of one re-review and one fix wave.

## Commits

- One commit per theme: the spec, each feature area, the version.
- The guard runs before every push. `wf ship` runs it; before any other push, run `bun scripts/repo-guard.mjs`.
- Commit unsigned while working, with `bun run wf commit -F <message file> <paths…>`, and sign the branch once, right before pushing (`wf ship` does).
- A fix amends the branch commit it belongs to, pushed or not; leave no fixup commits: `bun run wf commit --fixup <sha> <paths…>`. Amend only commits that exist on this branch alone (`origin/main..HEAD`), and never rebase across a subtree-pull merge.
- After an amend, check that `git status` is clean and that the message still matches the diff.
- Docs, specs, comments, commits and pull requests state the current design and why, not how it was decided. Before a pull request, search the diff for process language such as review rounds and earlier attempts.

## Pull requests

1. Show the user the description and get an OK before pushing or opening anything. It follows the template and ends with the **Extended merge description**: one code block, at most 200 words, with no hard line wrapping. Only an attribution line may follow it. Its first line has no final period. The description names the full ID of every requirement the branch adds, removes or changes.
2. Once the user approves the description, save it outside the repository and run `bun run wf ship <description.md> --title <title>` (`--dry-run` checks without signing, pushing or opening anything). It signs the branch, never below a subtree-pull merge, requires every signature `main` needs and a branch that contains `origin/main`, runs the guard, pushes without force and opens the pull request. When one is already open, it prints the `gh pr edit` command for its title and description.
3. To update a pushed pull request branch, run `wf ship` again. When the pushed branch has commits `HEAD` doesn't contain, as after an amend, it stops and prints the `git push --force-with-lease` command. Never use plain `--force`, and never force-push `main` or a branch that holds someone else's commits.
4. Check the pull request's CI and CodeQL alerts; `bun run wf ci-fail <pr>` shows the failing lines. Reviews don't replace CodeQL. The branch must be up to date with `main` to merge: when `main` moves, rebase, then ship again. On a branch holding a subtree pull, never rebase across the pull: run `wf ship`, which prints the commands that sign the commits above it and then merge `main` in.
5. Run `bun run wf land <pr>`. It waits for CI, requires no open CodeQL alert and an up-to-date, signed branch, and prints the `gh pr merge` command with the subject and body from the Extended merge description. It never merges.
6. Get the user's OK to merge: a merge to `main` publishes delta, and a release when the version changed. Then run the printed command, which makes a merge commit, the only method the repos allow.

Pull a guard-git release into a host as [guard-git's README](https://github.com/goodmustache/guard-git/blob/main/README.md) says, in its own pull request.

### Dependabot

A Dependabot pull request needs no lockfile commit (REPO-013). It needs a commit by hand only when an action's major moves. Dependabot stops rebasing a pull request once someone else commits to it.

If Dependabot ignores `@dependabot rebase`, don't use `gh pr update-branch --rebase`: the commit it writes is unsigned, so `main` refuses it. Cherry-pick the commit onto a new branch from `main`, ship it as [above](#pull-requests) with a description that says "Supersedes #N", and close the old one.

## Testing traps

- Git finds a repository by discovery, so a test that sets `GIT_DIR` or `GIT_WORK_TREE` proves nothing while `.git` is inside the work tree. Move it out.
- GNU and macOS tools word their errors differently, and GNU `tar` and `env` print extra lines. Pin only our own text in stderr assertions.
- A test that rewrites the committed `bun.lock` must handle one copy of the schema entry per workspace.
