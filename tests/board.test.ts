// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md (REPO-017): scripts/board.mjs, run against a stub gh that records its calls.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { writeBunStub } from "./helpers/bun-stub.ts";
import { testEnv } from "./helpers/env.ts";
import { root } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });
afterAll(removeTempDirs);

const script = join(root, "scripts", "board.mjs");
const REPO = "goodmustache/telescope";
const url = (n: number) => `https://github.com/${REPO}/issues/${n}`;

interface Issue {
  state?: string;
  title?: string;
  parent?: number;
  type?: string;
  labels?: string[];
  blockedBy?: number[];
  subIssues?: { number: number; state: string }[];
  /** More sub-issues than the `subIssues` nodes returned. */
  hidden?: number;
  /** The number names a pull request. */
  pull?: boolean;
  createdAt?: string;
}

interface State {
  issues?: Record<string, Issue>;
  items?: Record<string, unknown>[];
  labels?: string[];
  /** Calls whose argv, joined by spaces, matches fail and change nothing. */
  fail?: string;
  /** A matching `issue create` makes the issue, fails at a later step and prints no URL, as gh does. */
  late?: { match: string; linked: boolean };
  /** `issue list` fails once an issue has been created. */
  lookupFails?: boolean;
}

const STUB = `const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
const at = (name) => path.join(__dirname, name);
fs.appendFileSync(at("calls.log"), JSON.stringify(argv) + "\\n");
fs.appendFileSync(at("envs.log"), JSON.stringify(Object.keys(process.env)) + "\\n");
const state = JSON.parse(fs.readFileSync(at("state.json"), "utf8"));
const made = fs.existsSync(at("made.json")) ? JSON.parse(fs.readFileSync(at("made.json"), "utf8")) : {};
const die = (m) => { process.stderr.write(m + "\\n"); process.exit(1); };
const line = argv.join(" ");
if (state.fail && new RegExp(state.fail).test(line)) die("boom\\n::error::x");
const command = argv.slice(0, 2).join(" ");
const value = (flag) => argv[argv.indexOf(flag) + 1];
const link = (n) => "https://github.com/goodmustache/telescope/issues/" + n;
const issues = { ...state.issues, ...made };
const parentOf = (i) => (i.parent ? { number: i.parent, url: link(i.parent) } : null);
if (command === "issue view") {
  const issue = issues[argv[2]];
  if (!issue) die("no issue " + argv[2]);
  const nodes = issue.subIssues || [];
  const blockers = (issue.blockedBy || []).map((n) => ({ number: n }));
  console.log(JSON.stringify({
    number: Number(argv[2]),
    title: issue.title || "",
    state: issue.state || "OPEN",
    url: issue.pull ? link(argv[2]).replace("/issues/", "/pull/") : link(argv[2]),
    parent: parentOf(issue),
    issueType: issue.type ? { name: issue.type } : null,
    labels: (issue.labels || []).map((name) => ({ name })),
    blockedBy: { nodes: blockers, totalCount: blockers.length },
    subIssues: { nodes, totalCount: nodes.length + (issue.hidden || 0) },
  }));
} else if (command === "issue list") {
  if (state.lookupFails && Object.keys(made).length) die("lookup boom");
  console.log(JSON.stringify(Object.entries(issues)
    .filter(([, i]) => (i.state || "OPEN") === "OPEN" && !i.pull)
    .map(([n, i]) => ({
      number: Number(n),
      title: i.title || "",
      createdAt: i.createdAt || "2000-01-01T00:00:00Z",
      parent: parentOf(i),
    }))));
} else if (command === "label list") {
  console.log(JSON.stringify((state.labels || []).map((name) => ({ name }))));
} else if (command === "issue create") {
  const number = 400 + Object.keys(made).length;
  const late = state.late && new RegExp(state.late.match).test(line);
  made[number] = {
    title: value("--title"),
    parent: late && !state.late.linked ? undefined : Number(value("--parent")),
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(at("made.json"), JSON.stringify(made));
  if (late) die("failed to set the parent");
  console.log(link(number));
} else if (command === "project item-list") {
  console.log(JSON.stringify({ items: state.items || [] }));
} else if (!["project item-edit", "issue edit", "issue comment", "issue close"].includes(command)) die("unexpected " + line);
`;

function setup(state: State = {}) {
  const dir = tempDir("board-");
  writeBunStub(dir, "gh", STUB);
  writeFileSync(join(dir, "state.json"), JSON.stringify(state));
  const run = (args: string[], input?: string) => {
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", script, ...args.map(String)],
      {
        cwd: dir,
        encoding: "utf8",
        input,
        env: testEnv({
          PATH: `${dir}${delimiter}${process.env["PATH"]}`,
          HOME: dir,
          SECRET: "s",
        }),
      },
    );
    return { status: r.status, out: r.stdout, err: r.stderr };
  };
  const read = (name: string): string[][] =>
    existsSync(join(dir, name))
      ? readFileSync(join(dir, name), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as string[])
      : [];
  return {
    dir,
    run,
    calls: () => read("calls.log"),
    envs: () => read("envs.log"),
    write: (name: string, text: string) => {
      writeFileSync(join(dir, name), text);
      return join(dir, name);
    },
  };
}

const edit = (n: number, field: string, value: string) => [
  "project",
  "item-edit",
  "1",
  "--owner",
  "goodmustache",
  "--url",
  url(n),
  "--field",
  field,
  "--value",
  value,
];

const parent = {
  issues: { "345": {}, "12": {} },
  items: [{ content: { url: url(345) }, step: "S9", repos: "T, D" }],
  labels: ["documentation", "Dependencies"],
};

const HEAD =
  "| title | type | labels | repos | status | blocked by | body file |\n" +
  "|---|---|---|---|---|---|---|\n";

describe("board move", () => {
  it("[REPO-017] sets Status on the project for each issue, by name", () => {
    const { run, calls } = setup();
    const r = run(["move", "7", "#8", "in progress"]);
    expect(r.err).toBe("");
    expect(r.status).toBe(0);
    expect(calls()).toEqual([
      edit(7, "Status", "In progress"),
      edit(8, "Status", "In progress"),
    ]);
  });

  it("[REPO-017] gives gh only PATH, HOME and its network variables", () => {
    const { run, envs } = setup();
    run(["move", "7", "Done"]);
    const names = envs()[0]!;
    expect(names).toEqual(expect.arrayContaining(["PATH", "HOME"]));
    expect(names).not.toContain("SECRET");
    expect(names).not.toContain("GIT_CONFIG_NOSYSTEM");
  });

  it.each([
    ["an unknown status", ["move", "7", "Doing"]],
    ["an issue that is not a number", ["move", "7", "x", "Done"]],
    ["no issue", ["move", "Done"]],
    ["an unknown option", ["move", "7", "Done", "--force"]],
    ["an unknown command", ["drop", "7"]],
    ["no command", []],
  ])("[REPO-017] refuses %s before any gh call", (_name, args) => {
    const { run, calls } = setup();
    expect(run(args).status).toBe(1);
    expect(calls()).toEqual([]);
  });

  it("[REPO-017] a failed call names the issues already moved and escapes what gh wrote", () => {
    const { run } = setup({ fail: "issues/8 " });
    const r = run(["move", "7", "8", "9", "Done"]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("#7 → Done");
    expect(r.out).not.toContain("#8 → Done");
    expect(r.err).toContain("boom\\n::error::x");
    expect(r.err).not.toMatch(/^::/m);
  });

  it("[REPO-017] --dry-run prints the commands and runs none", () => {
    const { run, calls } = setup();
    const r = run(["move", "7", "In review", "--dry-run"]);
    expect(r.status).toBe(0);
    expect(r.out).toBe(
      `gh project item-edit 1 --owner goodmustache --url ${url(7)} --field Status --value 'In review'\n`,
    );
    expect(calls()).toEqual([]);
  });
});

describe("board tree", () => {
  it("[REPO-017] creates each row under the parent, links blockers and copies the parent's Step", () => {
    const { run, calls, write, dir } = setup(parent);
    mkdirSync(join(dir, "plan"));
    write("plan/body.md", "Body\n");
    const table = write(
      "plan/tree.md",
      HEAD +
        "| First \\| one | Feature | documentation, dependencies | S | backlog | | body.md |\n" +
        "| Second | Chore | | | | 1, #12 | |\n",
    );
    const r = run(["tree", "345", table]);
    expect(r.err).toBe("");
    expect(r.status).toBe(0);
    expect(r.out).toBe("row 1 → #400\nrow 2 → #401\n");
    const made = calls().filter(
      (c) => !["view", "list", "item-list"].includes(c[1]!),
    );
    const create = [
      "issue",
      "create",
      "-R",
      REPO,
      "--parent",
      "345",
      "--project",
      "Telescope",
    ];
    expect(made).toEqual([
      [
        ...create,
        "--title",
        "First | one",
        "--type",
        "Feature",
        "--body-file",
        join(dir, "plan", "body.md"),
        "--label",
        "documentation",
        "--label",
        "dependencies",
      ],
      edit(400, "Status", "Backlog"),
      edit(400, "Step", "S9"),
      edit(400, "Repos", "S"),
      [
        ...create,
        "--title",
        "Second",
        "--type",
        "Chore",
        "--body",
        "",
        "--blocked-by",
        "400,12",
      ],
      edit(401, "Status", "Ready"),
      edit(401, "Step", "S9"),
      edit(401, "Repos", "T, D"),
    ]);
  });

  it("[REPO-017] reads the table from - and sets no Step or Repos the parent lacks", () => {
    const { run, calls } = setup({
      issues: { "345": {} },
      items: [{ content: { url: url(345) } }],
    });
    const r = run(["tree", "345", "-"], "| title | type |\n| A | Bug |\n");
    expect(r.status).toBe(0);
    expect(calls().filter((c) => c[1] === "item-edit")).toEqual([
      edit(400, "Status", "Ready"),
    ]);
  });

  it("[REPO-017] a row with a number is not created, gets only what it states and can block", () => {
    const { run, calls } = setup({
      ...parent,
      issues: {
        "345": {},
        "390": { parent: 345, type: "Bug" },
      },
      items: [
        ...parent.items,
        { content: { url: url(390) }, status: "Done", step: "S1", repos: "S" },
      ],
    });
    const r = run(
      ["tree", "345", "-"],
      "| number | title | type | blocked by |\n" +
        "| #390 | A | Bug | |\n" +
        "| | B | Bug | 1 |\n",
    );
    expect(r.err).toBe("");
    expect(r.out).toBe("row 1 → #390\nrow 2 → #400\n");
    const made = calls().filter((c) => c[1] === "create");
    expect(made).toHaveLength(1);
    expect(made[0]!.slice(-2)).toEqual(["--blocked-by", "390"]);
    expect(calls().filter((c) => c.includes(url(390)))).toEqual([]);
    expect(calls().filter((c) => c[1] === "edit")).toEqual([]);
  });

  it("[REPO-017] a row with a number gets the project, type, labels, blockers and fields it lacks", () => {
    const { run, calls } = setup({
      ...parent,
      issues: {
        "345": {},
        "12": {},
        "13": {},
        "390": { parent: 345, labels: ["documentation"], blockedBy: [13] },
      },
    });
    const r = run(
      ["tree", "345", "-"],
      "| number | title | type | labels | repos | status | blocked by |\n" +
        "| 390 | A | Bug | Documentation, dependencies | D | backlog | #12, #13 |\n",
    );
    expect(r.err).toBe("");
    expect(r.status).toBe(0);
    expect(calls().filter((c) => c[1]!.endsWith("edit"))).toEqual([
      [
        "issue",
        "edit",
        "390",
        "-R",
        REPO,
        "--add-project",
        "Telescope",
        "--type",
        "Bug",
        "--add-label",
        "dependencies",
      ],
      edit(390, "Status", "Backlog"),
      edit(390, "Step", "S9"),
      edit(390, "Repos", "D"),
      ["issue", "edit", "390", "-R", REPO, "--add-blocked-by", "12"],
    ]);
  });

  it("[REPO-017] reports a blocker it cannot add to a row with a number, and goes on", () => {
    const { run, calls } = setup({
      ...parent,
      issues: { "345": {}, "12": {}, "390": { parent: 345, type: "Bug" } },
      items: [...parent.items, { content: { url: url(390) } }],
      fail: "--add-blocked-by",
    });
    const r = run(
      ["tree", "345", "-"],
      "| number | title | type | blocked by |\n| 390 | A | Bug | #12 |\n| | B | Bug | |\n",
    );
    expect(r.status).toBe(1);
    expect(r.out).toBe("row 1 → #390\nrow 2 → #400\n");
    expect(r.err).toContain("row 1: #390 is not blocked by #12");
    expect(r.err).toContain(`gh issue edit 390 -R ${REPO} --add-blocked-by 12`);
    expect(calls()).toContainEqual(edit(400, "Status", "Ready"));
  });

  it.each([
    ["the parent", "345", "is the parent"],
    ["not a sub-issue", "12", "--parent 345"],
    ["a sub-issue of another issue", "13", "not a sub-issue of #345"],
    ["a pull request", "14", "is a pull request"],
  ])("[REPO-017] refuses a number that is %s", (_name, number, want) => {
    const { run, calls } = setup({
      ...parent,
      issues: {
        "345": {},
        "12": {},
        "13": { parent: 12 },
        "14": { pull: true, parent: 345 },
      },
    });
    const r = run(
      ["tree", "345", "-"],
      `| number | title | type |\n| | New | Bug |\n| ${number} | A | Bug |\n`,
    );
    expect(r.status).toBe(1);
    expect(r.err).toContain(want);
    expect(calls().filter((c) => c[1] === "create")).toEqual([]);
    expect(calls().filter((c) => c[1]!.endsWith("edit"))).toEqual([]);
  });

  it.each([
    ["an unknown label", "| A | Bug | typo | |", 'row 2: unknown label "typo"'],
    [
      "a pull request as a blocker",
      "| A | Bug | | #346 |",
      "#346 is a pull request",
    ],
  ])("[REPO-017] refuses %s before creating anything", (_name, row, want) => {
    const { run, calls } = setup({
      ...parent,
      issues: { "345": {}, "346": { pull: true } },
    });
    const r = run(
      ["tree", "345", "-"],
      `| title | type | labels | blocked by |\n| Good | Bug | documentation | |\n${row}\n`,
    );
    expect(r.status).toBe(1);
    expect(r.err).toContain(want);
    expect(calls().filter((c) => c[1] === "create")).toEqual([]);
  });

  it("[REPO-017] refuses a row whose title an open sub-issue of the parent has, unless it gives the number", () => {
    const state = {
      ...parent,
      issues: {
        "345": {},
        "390": { parent: 345, title: "A", type: "Bug" },
        "391": { parent: 345, title: "B", state: "CLOSED" },
        "392": { title: "C" },
      },
      items: [...parent.items, { content: { url: url(390) } }],
    };
    const refused = setup(state);
    const table = "| title | type |\n| B | Bug |\n| C | Bug |\n| A | Bug |\n";
    const r = refused.run(["tree", "345", "-"], table);
    expect(r.status).toBe(1);
    expect(r.err).toContain("row 3: #390, an open sub-issue of #345");
    expect(refused.calls().filter((c) => c[1] === "create")).toEqual([]);

    const given = setup(state).run(
      ["tree", "345", "-"],
      "| number | title | type |\n| 390 | A | Bug |\n| | D | Bug |\n",
    );
    expect(given.err).toBe("");
    expect(given.status).toBe(0);
  });

  const GOOD = "| Good | Bug | | | | | |\n";
  it.each([
    ["a missing type", "| A | | | | | | |", "row 2: type"],
    ["another type", "| A | Task | | | | | |", "row 2: type"],
    ["no title", "| | Bug | | | | | |", "row 2: title"],
    [
      "an unknown status",
      "| A | Bug | | | Later | | |",
      "row 2: unknown status",
    ],
    ["a later blocking row", "| A | Bug | | | | 2 | |", "row 2: blocked by"],
    ["a bad blocker", "| A | Bug | | | | x | |", "row 2: blocked by"],
    ["a missing blocking issue", "| A | Bug | | | | #999 | |", "999"],
    [
      "a missing body file",
      "| A | Bug | | | | | none.md |",
      "row 2: body file",
    ],
    ["too few cells", "| A | Bug |", "row 2"],
    [
      "a control character",
      "| A\u001bB | Bug | | | | | |",
      "row 2: a control character",
    ],
    ["a line outside the table", "A | Bug", "line 4"],
  ])("[REPO-017] refuses %s before creating anything", (_name, row, want) => {
    const { run, calls } = setup(parent);
    const r = run(["tree", "345", "-"], `${HEAD}${GOOD}${row}\n`);
    expect(r.status).toBe(1);
    expect(r.err).toContain(want);
    expect(calls().filter((c) => c[1] === "create")).toEqual([]);
  });

  it.each([
    ["no title column", "| type |\n| Bug |\n"],
    ["no type column", "| title |\n| A |\n"],
    ["an unknown column", "| title | type | lable |\n| A | Bug | x |\n"],
    ["a repeated column", "| title | type | type |\n| A | Bug | Bug |\n"],
    ["no rows", "| title | type |\n|---|---|\n"],
  ])("[REPO-017] refuses a table with %s", (_name, table) => {
    const { run, calls } = setup(parent);
    expect(run(["tree", "345", "-"], table).status).toBe(1);
    expect(calls()).toEqual([]);
  });

  it("[REPO-017] refuses a parent that is not on the project", () => {
    const { run, calls } = setup({ issues: { "345": {} } });
    const r = run(["tree", "345", "-"], "| title | type |\n| A | Bug |\n");
    expect(r.status).toBe(1);
    expect(r.err).toContain("#345 is not on the project");
    expect(calls().filter((c) => c[1] === "create")).toEqual([]);
  });

  const THREE = "| title | type |\n| A | Bug |\n| B | Bug |\n| C | Bug |\n";

  it.each([
    ["a row is not created", "--title B ", "row 1 → #400\n", "1 → #400"],
    [
      "a field is not set",
      "issues/401 .*Status",
      "row 1 → #400\nrow 2 → #401\n",
      "1 → #400, 2 → #401",
    ],
  ])(
    "[REPO-017] when %s, names the rows that exist for a number column",
    (_name, fail, out, rows) => {
      const { run } = setup({ ...parent, fail });
      const r = run(["tree", "345", "-"], THREE);
      expect(r.status).toBe(1);
      expect(r.out).toBe(out);
      expect(r.err).toContain(`rows that exist: ${rows}`);
      expect(r.err).toContain("number column");
    },
  );

  it.each([
    ["linked to the parent", true],
    ["not linked to the parent", false],
  ])("[REPO-017] finds the issue a failed create made, %s", (_name, linked) => {
    const { run, calls } = setup({
      ...parent,
      late: { match: "--title B ", linked },
    });
    const r = run(["tree", "345", "-"], THREE);
    expect(r.status).toBe(1);
    expect(r.out).toBe("row 1 → #400\nrow 2 → #401\n");
    expect(r.err).toContain("failed to set the parent");
    expect(r.err).toContain("row 2: #401 was created despite the failure");
    expect(r.err).toContain("may lack");
    expect(r.err).toContain(`gh issue edit 401 -R ${REPO} --parent 345`);
    expect(r.err).toContain("rows that exist: 1 → #400, 2 → #401");
    expect(calls().filter((c) => c[1] === "create")).toHaveLength(2);
  });

  it("[REPO-017] takes no older issue for the one a failed create made", () => {
    const { run } = setup({
      ...parent,
      issues: { ...parent.issues, "90": { title: "A" } },
      fail: "^issue create",
    });
    const r = run(["tree", "345", "-"], "| title | type |\n| A | Bug |\n");
    expect(r.status).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toContain("no new open issue has row 1's title");
    expect(r.err).not.toContain("#90");
    expect(r.err).not.toContain("rows that exist");
  });

  it("[REPO-017] refuses two rows without a number that share a title", () => {
    const { run, calls } = setup(parent);
    const r = run(
      ["tree", "345", "-"],
      "| title | type |\n| A | Bug |\n| B | Bug |\n| A | Chore |\n",
    );
    expect(r.status).toBe(1);
    expect(r.err).toContain("rows 1 and 3 have the same title");
    expect(calls()).toEqual([]);
  });

  it("[REPO-017] a rerun after a failed field edit sets the Status, Step and Repos the item lacks", () => {
    const first = setup({ ...parent, fail: "--field Status" });
    const failed = first.run(
      ["tree", "345", "-"],
      "| title | type |\n| A | Bug |\n",
    );
    expect(failed.status).toBe(1);
    expect(failed.err).toContain("rows that exist: 1 → #400");

    const { run, calls } = setup({
      ...parent,
      issues: {
        ...parent.issues,
        "400": { parent: 345, title: "A", type: "Bug" },
      },
      items: [...parent.items, { content: { url: url(400) } }],
    });
    const r = run(
      ["tree", "345", "-"],
      "| number | title | type |\n| 400 | A | Bug |\n",
    );
    expect(r.status).toBe(0);
    expect(calls().filter((c) => c[1]!.endsWith("edit"))).toEqual([
      edit(400, "Status", "Ready"),
      edit(400, "Step", "S9"),
      edit(400, "Repos", "T, D"),
    ]);
  });

  it.each([
    ["keeps the fields the item has", "", "", []],
    [
      "sets the fields the row states",
      "backlog",
      "D",
      [edit(390, "Status", "Backlog"), edit(390, "Repos", "D")],
    ],
  ])("[REPO-017] a row with a number %s", (_name, status, repos, expected) => {
    const { run, calls } = setup({
      ...parent,
      issues: { "345": {}, "390": { parent: 345, type: "Bug" } },
      items: [
        ...parent.items,
        {
          content: { url: url(390) },
          status: "In progress",
          step: "S1",
          repos: "S",
        },
      ],
    });
    const r = run(
      ["tree", "345", "-"],
      `| number | title | type | status | repos |\n| 390 | A | Bug | ${status} | ${repos} |\n`,
    );
    expect(r.status).toBe(0);
    expect(calls().filter((c) => c[1]!.endsWith("edit"))).toEqual(expected);
  });

  it("[REPO-017] says a row may exist when it cannot look for it", () => {
    const { run } = setup({
      ...parent,
      late: { match: "--title B ", linked: true },
      lookupFails: true,
    });
    const r = run(["tree", "345", "-"], THREE);
    expect(r.status).toBe(1);
    expect(r.err).toContain("lookup boom");
    expect(r.err).toContain("row 2 may exist");
    expect(r.err).toContain("before running again");
    expect(r.err).toContain("rows that exist: 1 → #400");
  });

  it("[REPO-017] --dry-run prints every command, quoted for a shell, and runs none", () => {
    const { run, calls } = setup(parent);
    const r = run(
      ["tree", "345", "-", "--dry-run"],
      "| title | type | blocked by |\n| It's $(x) | Bug | |\n| B | Bug | 1 |\n",
    );
    expect(r.status).toBe(0);
    expect(calls()).toEqual([]);
    expect(r.out).toContain("gh issue view 345 ");
    expect(r.out).toContain("gh project item-list 1 ");
    expect(r.out).toContain(`--title 'It'\\''s $(x)'`);
    expect(r.out).toContain("--blocked-by '<row 1>'");
    expect(r.out).toContain("--field Step --value '<Step of #345>'");
  });
});

describe("board done", () => {
  const issues = {
    "7": { subIssues: [{ number: 8, state: "CLOSED" }] },
    "9": {},
  };

  const writes = (calls: string[][]) => calls.filter((c) => c[1] !== "view");
  const comment = (n: number, file: string) => [
    "issue",
    "comment",
    String(n),
    "-R",
    REPO,
    "--body-file",
    file,
  ];
  const close = (n: number) => [
    "issue",
    "close",
    String(n),
    "-R",
    REPO,
    "--reason",
    "completed",
  ];

  it("[REPO-017] comments, closes as completed and sets Status Done, issue by issue", () => {
    const { run, calls, write } = setup({ issues });
    const note = write("note.md", "Shipped\n");
    const r = run(["done", "7", "9", "--comment-file", note]);
    expect(r.err).toBe("");
    expect(r.status).toBe(0);
    expect(writes(calls())).toEqual([
      comment(7, note),
      close(7),
      edit(7, "Status", "Done"),
      comment(9, note),
      close(9),
      edit(9, "Status", "Done"),
    ]);
    expect(r.out).toBe(
      "#7 commented\n#7 closed\n#7 → Done\n#9 commented\n#9 closed\n#9 → Done\n",
    );
  });

  it("[REPO-017] neither comments on nor closes a closed issue", () => {
    const { run, calls, write } = setup({
      issues: { "7": { state: "CLOSED" } },
    });
    const note = write("note.md", "Shipped\n");
    const r = run(["done", "7", "--comment-file", note]);
    expect(r.status).toBe(0);
    expect(writes(calls())).toEqual([edit(7, "Status", "Done")]);
    expect(r.out).toBe(
      "#7 is already closed: not commented on or closed\n#7 → Done\n",
    );
  });

  it.each([
    ["issue comment 9", "#7 commented, #7 closed, #7 Status Done", 4],
    ["issue close 9", "#7 Status Done, #9 commented", 5],
    ["issues/9 ", "#9 commented, #9 closed", 6],
    ["issue comment 7", "nothing", 1],
  ])(
    "[REPO-017] stops at a failed %s and says what was done",
    (fail, done, count) => {
      const { run, calls, write } = setup({ issues, fail });
      const note = write("note.md", "Shipped\n");
      const r = run(["done", "7", "9", "--comment-file", note]);
      expect(r.status).toBe(1);
      expect(r.err).toContain("boom\\n::error::x");
      expect(r.err).toContain("done before it: ");
      expect(r.err).toContain(done);
      // Only an issue left open would be commented on again.
      expect(r.err.includes("leave --comment-file out")).toBe(
        fail === "issue close 9",
      );
      expect(writes(calls())).toHaveLength(count);
    },
  );

  it("[REPO-017] says a rerun would comment again on an issue it commented on and left open", () => {
    const { run, write } = setup({ issues, fail: "issue close 7" });
    const note = write("note.md", "Shipped\n");
    const r = run(["done", "7", "--comment-file", note]);
    expect(r.err).toContain("leave --comment-file out for #7");
  });

  it("[REPO-017] handles an issue named twice once", () => {
    const { run, calls, write } = setup({ issues });
    const note = write("note.md", "Shipped\n");
    const r = run(["done", "7", "#7", "--comment-file", note]);
    expect(r.status).toBe(0);
    expect(writes(calls())).toEqual([
      comment(7, note),
      close(7),
      edit(7, "Status", "Done"),
    ]);
  });

  it("[REPO-017] refuses a pull request", () => {
    const { run, calls } = setup({ issues: { "7": { pull: true } } });
    const r = run(["done", "7"]);
    expect(r.status).toBe(1);
    expect(r.err).toContain("#7 is a pull request");
    expect(writes(calls())).toEqual([]);
  });

  it.each([
    ["an open sub-issue", { subIssues: [{ number: 8, state: "OPEN" }] }],
    ["a sub-issue gh did not list", { hidden: 1 }],
  ])("[REPO-017] refuses every issue while one has %s", (_name, issue) => {
    const { run, calls } = setup({ issues: { "7": {}, "9": issue } });
    const r = run(["done", "7", "9"]);
    expect(r.status).toBe(1);
    expect(r.err).toContain("#9 has an open sub-issue");
    expect(r.out).toBe("");
    expect(calls().filter((c) => c[1] !== "view")).toEqual([]);
  });

  it("[REPO-017] refuses a missing comment file before any gh call", () => {
    const { run, calls } = setup({ issues });
    expect(run(["done", "9", "--comment-file", "none.md"]).status).toBe(1);
    expect(calls()).toEqual([]);
  });

  it("[REPO-017] --dry-run prints every command and runs none", () => {
    const { run, calls } = setup({ issues });
    const r = run(["done", "7", "--dry-run"]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("gh issue view 7 ");
    expect(r.out).toContain(`gh issue close 7 -R ${REPO} --reason completed`);
    expect(r.out).toContain("--field Status --value Done");
    expect(r.out).not.toContain("closed");
    expect(calls()).toEqual([]);
  });
});

describe("board without its modules", () => {
  it("[REPO-017] prints one board: line when scripts/cli.mjs is missing", () => {
    const dir = tempDir("board-load-");
    const copy = join(dir, "board.mjs");
    copyFileSync(script, copy);
    const r = spawnSync(process.execPath, ["--no-env-file", copy], {
      cwd: dir,
      encoding: "utf8",
      env: testEnv(),
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/^board: "[^\n]*cli\.mjs[^\n]*"\n$/);
  });
});
