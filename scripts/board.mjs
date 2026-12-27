#!/usr/bin/env bun
// SPDX-License-Identifier: Apache-2.0
// Moves, creates and closes out issues on the project board through gh (REPO-017):
//   bun run board move <issue…> <status>
//   bun run board tree <parent> <table file or ->
//   bun run board done <issue…> [--comment-file <file>]
// --dry-run prints the gh commands and runs none.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

// cli.mjs's helpers and network-env.mjs's, loaded in the try at the end; until then, errors are quoted by a copy of its escapeForLog.
let errorForLog = (e) =>
  JSON.stringify(String(e?.message ?? e))
    .split("#")
    .join("\\u0023")
    .split("\u2028")
    .join("\\u2028")
    .split("\u2029")
    .join("\\u2029")
    .split("\u007f")
    .join("\\u007f");
let escapeForLog, parseJson;
let ghEnv, processNetworkEnv;

const OWNER = "goodmustache";
const REPO = "goodmustache/telescope";
const PROJECT = "1";
const PROJECT_TITLE = "Telescope";
const STATUSES = ["Backlog", "Ready", "In progress", "In review", "Done"];
const TYPES = ["Bug", "Feature", "Chore"];
const COLUMNS = [
  "number",
  "title",
  "type",
  "labels",
  "repos",
  "status",
  "blocked by",
  "body file",
];
const USAGE =
  "usage: board move <issue…> <status> | board tree <parent> <table file or -> | " +
  "board done <issue…> [--comment-file <file>], each with [--dry-run]";

/** `args` as one line a POSIX shell reads back as the same words. */
function commandLine(args) {
  return ["gh", ...args]
    .map((a) =>
      /^[\w./:=,@-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`,
    )
    .join(" ");
}

const print = (line) => process.stdout.write(`${line}\n`);

/** Runs `gh`; in a dry run prints the command instead and returns null. */
function gh({ env, dryRun }, args) {
  if (dryRun) {
    print(commandLine(args));
    return null;
  }
  const r = spawnSync("gh", args, {
    env: { PATH: env.PATH, HOME: env.HOME, ...ghEnv(env) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    // The project listing carries every item's body.
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`gh failed: ${escapeForLog(r.error.message)}`);
  if (r.status !== 0) {
    throw new Error(
      `gh ${args[0]} ${args[1]} failed (exit ${r.status}): ${escapeForLog(r.stderr)}`,
    );
  }
  return r.stdout;
}

const issueUrl = (number) => `https://github.com/${REPO}/issues/${number}`;

function setField(context, url, field, value) {
  gh(context, [
    "project",
    "item-edit",
    PROJECT,
    "--owner",
    OWNER,
    "--url",
    url,
    "--field",
    field,
    "--value",
    value,
  ]);
}

/** The issue, or null in a dry run; a pull request's number is refused. */
function viewIssue(context, number) {
  const out = gh(context, [
    "issue",
    "view",
    String(number),
    "-R",
    REPO,
    "--json",
    "number,state,url,title,parent,issueType,labels,blockedBy,subIssues",
  ]);
  if (out === null) return null;
  const view = parseJson(out, "gh issue view");
  if (!/\/issues\/\d+$/.test(view.url))
    throw new Error(`#${number} is a pull request, not an issue`);
  return view;
}

/** The repository's open issues, newest first; none in a dry run. */
function openIssues(context) {
  const out = gh(context, [
    "issue",
    "list",
    "-R",
    REPO,
    "--state",
    "open",
    "--limit",
    "1000",
    "--json",
    "number,title,createdAt,parent",
  ]);
  return out === null ? [] : parseJson(out, "gh issue list");
}

/** Refuses a row label the repository lacks: gh would create the issue and then fail. */
function checkLabels(context, rows) {
  if (rows.every((row) => row.labels.length === 0)) return;
  const out = gh(context, [
    "label",
    "list",
    "-R",
    REPO,
    "--limit",
    "1000",
    "--json",
    "name",
  ]);
  if (out === null) return;
  const known = new Set(
    parseJson(out, "gh label list").map((l) => l.name.toLowerCase()),
  );
  for (const [i, row] of rows.entries()) {
    const label = row.labels.find((l) => !known.has(l.toLowerCase()));
    if (label)
      throw new Error(`row ${i + 1}: unknown label ${escapeForLog(label)}`);
  }
}

function issueNumber(text) {
  const match = /^#?([1-9]\d*)$/.exec(text);
  if (!match)
    throw new Error(`not an issue number: ${escapeForLog(text)}. ${USAGE}`);
  return Number(match[1]);
}

function statusName(text, where = "") {
  const status = STATUSES.find((s) => s.toLowerCase() === text.toLowerCase());
  if (!status)
    throw new Error(
      `${where}unknown status ${escapeForLog(text)}: use ${STATUSES.join(", ")}`,
    );
  return status;
}

function requireFile(path, what) {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile())
    throw new Error(`${what} is not a file: ${escapeForLog(path)}`);
  // The path goes into commands printed for a shell.
  if (/\p{Cc}/u.test(path))
    throw new Error(`${what} has a control character: ${escapeForLog(path)}`);
  return path;
}

function move(context, args) {
  if (args.length < 2) throw new Error(USAGE);
  const status = statusName(args.at(-1));
  for (const number of args.slice(0, -1).map(issueNumber)) {
    setField(context, issueUrl(number), "Status", status);
    if (!context.dryRun) print(`#${number} → ${status}`);
  }
}

/** The cells of a Markdown table row, `\|` being a pipe inside one. */
function cells(line, number) {
  if (!line.startsWith("|") || !line.endsWith("|") || line.length < 2)
    throw new Error(`line ${number} is not a table row: ${escapeForLog(line)}`);
  return line
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replaceAll("\\|", "|").trim());
}

const list = (cell) =>
  cell
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

/** The rows of the table in `text`, each checked as far as it can be without gh. */
function parseTable(text, base) {
  const lines = text
    .split("\n")
    .map((line, i) => [line.trim(), i + 1])
    .filter(([line]) => line);
  if (lines.length === 0) throw new Error("the table is empty");
  const [header, ...body] = lines.map(([line, number]) => cells(line, number));
  const columns = header.map((name) => name.toLowerCase());
  for (const [i, name] of columns.entries()) {
    if (!COLUMNS.includes(name) || columns.indexOf(name) !== i)
      throw new Error(
        `unknown or repeated column ${escapeForLog(name)}: use ${COLUMNS.join(", ")}`,
      );
  }
  for (const name of ["title", "type"])
    if (!columns.includes(name)) throw new Error(`no ${name} column`);
  const rows = body.filter(
    (row) => !row.every((cell) => /^:?-+:?$/.test(cell)),
  );
  if (rows.length === 0) throw new Error("the table has no rows");

  const parsed = rows.map((row, i) => {
    const fail = (why) => {
      throw new Error(`row ${i + 1}: ${why}`);
    };
    if (row.length !== columns.length)
      fail(`${row.length} cells for ${columns.length} columns`);
    if (row.some((cell) => /\p{Cc}/u.test(cell))) fail("a control character");
    const cell = (name) => row[columns.indexOf(name)] ?? "";
    if (!cell("title")) fail("title is empty");
    if (!TYPES.includes(cell("type")))
      fail(
        `type must be ${TYPES.join(", ")}, got ${escapeForLog(cell("type"))}`,
      );
    const blockedBy = list(cell("blocked by")).map((ref) => {
      const match = /^(#?)([1-9]\d*)$/.exec(ref);
      const value = Number(match?.[2]);
      if (!match || (!match[1] && value > i))
        fail(
          `blocked by takes an earlier row's number or #issue, got ${escapeForLog(ref)}`,
        );
      return match[1] ? { issue: value } : { row: value };
    });
    const bodyFile = cell("body file");
    return {
      title: cell("title"),
      type: cell("type"),
      labels: list(cell("labels")),
      repos: cell("repos"),
      status: cell("status")
        ? statusName(cell("status"), `row ${i + 1}: `)
        : undefined,
      blockedBy,
      bodyFile: bodyFile
        ? requireFile(resolve(base, bodyFile), `row ${i + 1}: body file`)
        : undefined,
      number: cell("number") ? issueNumber(cell("number")) : undefined,
    };
  });
  // A rerun could not tell their issues apart.
  const titles = new Map();
  for (const [i, { title, number }] of parsed.entries()) {
    if (number) continue;
    if (titles.has(title))
      throw new Error(
        `rows ${titles.get(title)} and ${i + 1} have the same title`,
      );
    titles.set(title, i + 1);
  }
  return parsed;
}

/** The parent's Step and Repos on the project, and the project's items by URL. */
function projectItems(context, parent, url) {
  const out = gh(context, [
    "project",
    "item-list",
    PROJECT,
    "--owner",
    OWNER,
    "--limit",
    "1000",
    "--format",
    "json",
  ]);
  if (out === null)
    return {
      inherited: {
        step: `<Step of #${parent}>`,
        repos: `<Repos of #${parent}>`,
      },
      items: new Map(),
    };
  const { items } = parseJson(out, "gh project item-list");
  const inherited = items.find((i) => i.content?.url === url);
  if (!inherited) throw new Error(`#${parent} is not on the project`);
  return { inherited, items: new Map(items.map((i) => [i.content?.url, i])) };
}

const blockers = (row, numbers) =>
  row.blockedBy.map((b) => b.issue ?? numbers[b.row - 1]);

/** Creates the row's issue and returns its number. */
function createIssue(context, row, parent, numbers) {
  const args = [
    "issue",
    "create",
    "-R",
    REPO,
    "--parent",
    String(parent),
    "--project",
    PROJECT_TITLE,
    "--title",
    row.title,
    "--type",
    row.type,
    ...(row.bodyFile ? ["--body-file", row.bodyFile] : ["--body", ""]),
    ...row.labels.flatMap((label) => ["--label", label]),
  ];
  if (row.blockedBy.length > 0)
    args.push("--blocked-by", blockers(row, numbers).join(","));
  const out = gh(context, args);
  if (out === null) return `<row ${numbers.length + 1}>`;
  const match = /\/issues\/([1-9]\d*)\s*$/.exec(out);
  if (!match)
    throw new Error(
      `gh issue create printed no issue URL: ${escapeForLog(out)}`,
    );
  return Number(match[1]);
}

/**
 * Looks for the issue row `i`'s failed create may still have made: gh makes it, then sets its type,
 * parent and links, and prints no URL if a later step fails.
 */
function findCreated(context, { title }, i, parent, since) {
  let found;
  try {
    found = openIssues(context).filter(
      (issue) => issue.title === title && Date.parse(issue.createdAt) >= since,
    );
  } catch (e) {
    return {
      found: [],
      note: `row ${i} may exist: the lookup failed (${errorForLog(e)}). Check gh issue list for its title before running again.`,
    };
  }
  const notes = found.map(
    ({ number }) =>
      `row ${i}: #${number} was created despite the failure. It may lack the project, type, labels, parent #${parent}, ` +
      `blocked-by links and fields. Put ${number} in its number column; if it is not a sub-issue of #${parent}, ` +
      `first run: ${commandLine(["issue", "edit", String(number), "-R", REPO, "--parent", String(parent)])}.`,
  );
  return {
    found: found.map((issue) => issue.number),
    note:
      notes.join("\n") ||
      `no new open issue has row ${i}'s title, so it was not created.`,
  };
}

/**
 * Gives the issue of a row with a number what the row states and it lacks, and the fields a new row
 * would get that its project item lacks, leaving its title and body. Returns what could not be done.
 */
function completeIssue(context, row, i, view, numbers, item, inherited) {
  const number = String(row.number);
  const url = issueUrl(number);
  const edit = ["issue", "edit", number, "-R", REPO];
  const has = new Set(view?.labels.map((l) => l.name.toLowerCase()));
  const labels = row.labels.filter((l) => !has.has(l.toLowerCase()));
  const changes = [
    ...(item ? [] : ["--add-project", PROJECT_TITLE]),
    ...(view?.issueType?.name === row.type ? [] : ["--type", row.type]),
    ...(labels.length ? ["--add-label", labels.join(",")] : []),
  ];
  if (changes.length > 0) gh(context, [...edit, ...changes]);
  const status = row.status ?? (item?.status ? undefined : "Ready");
  const step = item?.step ? undefined : inherited.step;
  const repos = row.repos || (item?.repos ? undefined : inherited.repos);
  if (status) setField(context, url, "Status", status);
  if (step) setField(context, url, "Step", step);
  if (repos) setField(context, url, "Repos", repos);

  const blocking = new Set(view?.blockedBy.nodes.map((n) => n.number));
  const missing = blockers(row, numbers).filter((n) => !blocking.has(n));
  if (missing.length === 0) return [];
  const add = [...edit, "--add-blocked-by", missing.join(",")];
  try {
    gh(context, add);
    return [];
  } catch (e) {
    return [
      `row ${i}: #${number} is not blocked by ${missing.map((n) => `#${n}`).join(", ")}: ${errorForLog(e)}. ` +
        `Add it with: ${commandLine(add)}`,
    ];
  }
}

function tree(context, args) {
  if (args.length !== 2) throw new Error(USAGE);
  const parent = issueNumber(args[0]);
  const source = args[1];
  const rows = parseTable(
    readFileSync(source === "-" ? 0 : source, "utf8"),
    source === "-" ? "." : dirname(source),
  );
  for (const [i, row] of rows.entries())
    if (row.number === parent)
      throw new Error(`row ${i + 1}: #${parent} is the parent`);
  // A minute's allowance for a clock ahead of GitHub's.
  const since = Date.now() - 60_000;

  const url = viewIssue(context, parent)?.url ?? issueUrl(parent);
  const referenced = rows.flatMap((row) => [
    ...(row.number ? [row.number] : []),
    ...row.blockedBy.flatMap((b) => b.issue ?? []),
  ]);
  const views = new Map(
    [...new Set(referenced)].map((n) => [n, viewIssue(context, n)]),
  );
  for (const [i, { number }] of rows.entries()) {
    const view = number && views.get(number);
    if (view && view.parent?.url !== url)
      throw new Error(
        `row ${i + 1}: #${number} is not a sub-issue of #${parent}. If it should be, run: ` +
          commandLine([
            "issue",
            "edit",
            String(number),
            "-R",
            REPO,
            "--parent",
            String(parent),
          ]),
      );
  }
  checkLabels(context, rows);
  if (rows.some((row) => !row.number)) {
    const subIssues = openIssues(context).filter((i) => i.parent?.url === url);
    for (const [i, row] of rows.entries()) {
      const same = !row.number && subIssues.find((s) => s.title === row.title);
      if (same)
        throw new Error(
          `row ${i + 1}: #${same.number}, an open sub-issue of #${parent}, has this title. Put ${same.number} in its number column.`,
        );
    }
  }
  const { inherited, items } = projectItems(context, parent, url);

  const numbers = [];
  const existing = [];
  const problems = [];
  const exists = (i, number) => {
    existing.push(`${i} → #${number}`);
    if (!context.dryRun) print(`row ${i} → #${number}`);
  };
  try {
    for (const [index, row] of rows.entries()) {
      const i = index + 1;
      if (row.number) {
        exists(i, row.number);
        numbers.push(row.number);
        problems.push(
          ...completeIssue(
            context,
            row,
            i,
            views.get(row.number),
            numbers,
            items.get(issueUrl(row.number)),
            inherited,
          ),
        );
        continue;
      }
      let number;
      try {
        number = createIssue(context, row, parent, numbers);
      } catch (e) {
        const { found, note } = findCreated(context, row, i, parent, since);
        for (const n of found) exists(i, n);
        throw new Error(`${errorForLog(e)}\n${note}`, { cause: e });
      }
      exists(i, number);
      numbers.push(number);
      const target = context.dryRun ? `<URL of row ${i}>` : issueUrl(number);
      setField(context, target, "Status", row.status ?? "Ready");
      if (inherited.step) setField(context, target, "Step", inherited.step);
      const repos = row.repos || inherited.repos;
      if (repos) setField(context, target, "Repos", repos);
    }
  } catch (e) {
    const state = existing.length
      ? [
          `rows that exist: ${existing.join(", ")}. Put their numbers in a number column and run again.`,
        ]
      : [];
    throw new Error([errorForLog(e), ...problems, ...state].join("\n"), {
      cause: e,
    });
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

function done(context, args, commentFile) {
  if (args.length === 0) throw new Error(USAGE);
  const numbers = [...new Set(args.map(issueNumber))];
  const comment =
    commentFile === undefined
      ? undefined
      : requireFile(resolve(commentFile), "the comment file");
  const issues = numbers.map((number) => ({
    number,
    view: viewIssue(context, number),
  }));
  for (const { number, view } of issues) {
    if (!view) continue;
    const { nodes, totalCount } = view.subIssues;
    if (totalCount > nodes.length || nodes.some((n) => n.state !== "CLOSED"))
      throw new Error(`#${number} has an open sub-issue`);
  }

  const did = [];
  const say = (entry, line = entry) => {
    did.push(entry);
    if (!context.dryRun) print(line);
  };
  for (const { number, view } of issues) {
    const issue = [String(number), "-R", REPO];
    let commented = false;
    let closed = view?.state === "CLOSED";
    try {
      if (closed)
        print(`#${number} is already closed: not commented on or closed`);
      else {
        if (comment) {
          gh(context, ["issue", "comment", ...issue, "--body-file", comment]);
          commented = true;
          say(`#${number} commented`);
        }
        gh(context, ["issue", "close", ...issue, "--reason", "completed"]);
        closed = true;
        say(`#${number} closed`);
      }
      setField(context, issueUrl(number), "Status", "Done");
      say(`#${number} Status Done`, `#${number} → Done`);
    } catch (e) {
      const again =
        commented && !closed
          ? ` A rerun comments again: leave --comment-file out for #${number}.`
          : "";
      throw new Error(
        `${errorForLog(e)}\ndone before it: ${did.join(", ") || "nothing"}.${again}`,
        { cause: e },
      );
    }
  }
}

function main(argv, env) {
  const args = [];
  let dryRun = false;
  let commentFile;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") dryRun = true;
    else if (argv[i] === "--comment-file" && argv[0] === "done") {
      commentFile = argv[++i];
      if (commentFile === undefined) throw new Error(USAGE);
    } else if (argv[i].startsWith("--"))
      throw new Error(`unknown option ${escapeForLog(argv[i])}. ${USAGE}`);
    else args.push(argv[i]);
  }
  const [command, ...rest] = args;
  const context = { env, dryRun };
  if (command === "move") move(context, rest);
  else if (command === "tree") tree(context, rest);
  else if (command === "done") done(context, rest, commentFile);
  else throw new Error(USAGE);
}

try {
  ({ errorForLog, escapeForLog, parseJson } = await import("./cli.mjs"));
  ({ ghEnv, processNetworkEnv } = await import("./network-env.mjs"));
  if (import.meta.main)
    main(process.argv.slice(2), {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...ghEnv(processNetworkEnv()),
    });
} catch (e) {
  if (!import.meta.main) throw e;
  console.error(`board: ${errorForLog(e)}`);
  process.exit(1);
}
