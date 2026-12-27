// The rulings log (docs/rulings.md): every entry has the fields REPO-012 lists, IDs are unique and
// ascending, and every RULING-NNN cited in telescope code and specs or in the pinned schema's
// `modelling_choice` annotations has an entry.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { root, trackedFiles } from "./helpers/repo.ts";

vi.setConfig({ testTimeout: 30_000 });

const FIELDS = [
  "Question",
  "Official text",
  "Status",
  "Ruling",
  "Decided by",
  "Evidence searched",
  "Implemented in",
  "Revisit when",
] as const;
const OPTIONAL_FIELDS = ["Superseded by"] as const;
const STATUSES = ["rules-silent", "ambiguous", "sources-conflict", "deviation"];
const ID = /\bRULING-\d{3}\b/g;
/** An entry-level heading that names an ID but is not in the `### RULING-NNN` form. */
const LOOSE_HEADING = /^###\s.*?\b(RULING-\d{3})\b/;
const HEADING = /^### (RULING-\d{3})$/;
const FIELD = /^- \*\*([^*]+):\*\* (.*)$/;

/** Where an ID is cited: a repo-relative path, or a schema declaration. */
interface Citation {
  readonly id: string;
  readonly where: string;
}

interface Entry {
  readonly id: string;
  readonly title: string;
  readonly fields: Map<string, string>;
}

/**
 * Parses the log's entries; text before the first entry is the intro. A level-3 heading that names
 * an ID in another form still starts that entry (reported once), so its fields are not read as
 * intro text. Headings of level 4 or deeper are entry content.
 */
function parseRulings(text: string): { entries: Entry[]; problems: string[] } {
  const entries: Entry[] = [];
  const problems: string[] = [];
  let current:
    { id: string; title: string; fields: Map<string, string> } | undefined;
  let last: string | undefined;
  for (const line of text.split("\n")) {
    const heading = HEADING.exec(line) ?? LOOSE_HEADING.exec(line);
    if (heading) {
      const id = heading[1] ?? "";
      if (!HEADING.test(line))
        problems.push(
          `${id}: heading "${line}" is not a RULING-NNN entry heading`,
        );
      const entry = { id, title: "", fields: new Map<string, string>() };
      entries.push(entry);
      current = entry;
      last = undefined;
      continue;
    }
    if (line.trim() === "") continue;
    if (!current) {
      if (FIELD.test(line))
        problems.push(`intro: field line "${line}" is outside an entry`);
      continue;
    }
    if (/^#{4,6} /.test(line)) continue;
    if (/^#{1,3} /.test(line)) {
      problems.push(
        `${current.id}: heading "${line}" is not a RULING-NNN entry heading`,
      );
      continue;
    }
    const field = FIELD.exec(line);
    if (field) {
      const name = field[1] ?? "";
      const value = field[2] ?? "";
      if (
        !(FIELDS as readonly string[]).includes(name) &&
        !(OPTIONAL_FIELDS as readonly string[]).includes(name)
      )
        problems.push(`${current.id}: unknown field "${name}"`);
      else if (current.fields.has(name))
        problems.push(`${current.id}: field "${name}" repeats`);
      current.fields.set(name, value.trim());
      last = name;
    } else if (line.startsWith("  ") && last !== undefined) {
      current.fields.set(
        last,
        `${current.fields.get(last) ?? ""} ${line.trim()}`,
      );
    } else if (current.title === "" && current.fields.size === 0) {
      current.title = line.trim();
    } else {
      problems.push(`${current.id}: line "${line}" is not a field`);
    }
  }
  return { entries, problems };
}

/** Every problem with the log `text`, given the citations found elsewhere. */
function checkRulings(text: string, citations: readonly Citation[]): string[] {
  const { entries, problems } = parseRulings(text);
  const seen = new Set<string>();
  let highest = "";
  for (const entry of entries) {
    if (seen.has(entry.id)) problems.push(`${entry.id}: duplicate ID`);
    else if (entry.id < highest)
      problems.push(`${entry.id}: out of order after ${highest}`);
    seen.add(entry.id);
    if (entry.id > highest) highest = entry.id;
    if (entry.title === "") problems.push(`${entry.id}: no title line`);
    for (const name of FIELDS)
      if (!entry.fields.get(name))
        problems.push(`${entry.id}: missing field "${name}"`);
    const status = entry.fields.get("Status");
    if (status && !STATUSES.includes(status))
      problems.push(
        `${entry.id}: Status "${status}" is not one of ${STATUSES.join(", ")}`,
      );
  }
  for (const entry of entries) {
    const by = entry.fields.get("Superseded by");
    if (by !== undefined && !(/^RULING-\d{3}$/.test(by) && seen.has(by)))
      problems.push(`${entry.id}: Superseded by "${by}" names no entry`);
  }
  for (const { id, where } of citations)
    if (!seen.has(id)) problems.push(`${id} cited in ${where} has no entry`);
  return problems;
}

/** The telescope files whose RULING-NNN citations must resolve (REPO-012). */
const CITING =
  /^(?:packages\/[^/]+\/src\/|apps\/web\/src\/|scripts\/|docs\/specs\/)/;

/** The whole RULING-NNN IDs cited in `text`, found at `where`. */
function citedIds(text: string, where: string): Citation[] {
  return [...text.matchAll(ID)].map((m) => ({ id: m[0], where }));
}

function repoCitations(): Citation[] {
  return trackedFiles()
    .filter((f) => CITING.test(f))
    .flatMap((f) => citedIds(readFileSync(join(root, f), "utf8"), f));
}

interface DescElement {
  readonly typeName?: string;
  readonly name?: string;
}
interface DescEnum extends DescElement {
  readonly values: readonly DescElement[];
}
interface DescMessage extends DescElement {
  readonly fields: readonly DescElement[];
  readonly nestedMessages: readonly DescMessage[];
  readonly nestedEnums: readonly DescEnum[];
}
interface DescFile {
  readonly name: string;
  readonly messages: readonly DescMessage[];
  readonly enums: readonly DescEnum[];
}
interface Annotation {
  readonly kind: {
    readonly case: string | undefined;
    readonly value?: unknown;
  };
}
type GetOption = (
  element: DescElement,
  extension: unknown,
) => readonly Annotation[];

/**
 * The `modelling_choice` texts of the sf2e-schema telescope pins, read from the descriptors embedded
 * in its generated code. Bun installs the schema per workspace only, so it is resolved from
 * `packages/ruleset`, and `@bufbuild/protobuf` from the schema's own dependencies.
 */
async function schemaModellingChoices(): Promise<
  { text: string; where: string }[]
> {
  const fromRuleset = createRequire(
    join(root, "packages/ruleset/package.json"),
  );
  const schemaDir = dirname(
    fromRuleset.resolve("@goodmustache/sf2e-schema/package.json"),
  );
  const fromSchema = createRequire(join(schemaDir, "package.json"));
  const protobufManifest = fromSchema.resolve(
    "@bufbuild/protobuf/package.json",
  );
  const exportsMap = (
    JSON.parse(readFileSync(protobufManifest, "utf8")) as {
      exports: { ".": { import: string } };
    }
  ).exports["."].import;
  const { getOption } = (await import(
    pathToFileURL(join(dirname(protobufManifest), exportsMap)).href
  )) as { getOption: GetOption };
  const genDir = join(schemaDir, "gen/ts/sf2e/v1");
  const annotation = (await import(
    pathToFileURL(join(genDir, "annotation_pb.js")).href
  )) as Record<string, unknown>;
  const files: DescFile[] = [];
  for (const f of readdirSync(genDir)
    .filter((n) => n.endsWith("_pb.js"))
    .sort()) {
    const mod = (await import(pathToFileURL(join(genDir, f)).href)) as Record<
      string,
      unknown
    >;
    for (const [name, value] of Object.entries(mod))
      if (name.startsWith("file_sf2e_v1_")) files.push(value as DescFile);
  }
  const texts: { text: string; where: string }[] = [];
  const collect = (element: DescElement, extension: string, file: DescFile) => {
    for (const a of getOption(element, annotation[extension]))
      if (a.kind.case === "modellingChoice")
        texts.push({
          text: String(a.kind.value),
          where: `sf2e-schema ${file.name} ${element.typeName ?? element.name ?? ""}`,
        });
  };
  const walkEnum = (e: DescEnum, file: DescFile) => {
    collect(e, "enum_annotations", file);
    for (const v of e.values) collect(v, "enum_value_annotations", file);
  };
  const walkMessage = (m: DescMessage, file: DescFile) => {
    collect(m, "message_annotations", file);
    for (const field of m.fields) collect(field, "field_annotations", file);
    for (const n of m.nestedMessages) walkMessage(n, file);
    for (const e of m.nestedEnums) walkEnum(e, file);
  };
  for (const file of files) {
    for (const m of file.messages) walkMessage(m, file);
    for (const e of file.enums) walkEnum(e, file);
  }
  return texts;
}

async function schemaCitations(): Promise<Citation[]> {
  return (await schemaModellingChoices()).flatMap(({ text, where }) =>
    citedIds(text, where),
  );
}

const VALID_ENTRY = (id: string) => `### ${id}

A made-up question.

- **Question:** Does it hold?
- **Official text:** None.
- **Status:** rules-silent
- **Ruling:** It holds.
- **Decided by:** default, no official answer found (2026-12-12)
- **Evidence searched:** None found.
- **Implemented in:** BUILD-001
- **Revisit when:** Errata.
`;

const LOG = (...entries: string[]) =>
  `# Rulings\n\nIntro.\n\n${entries.join("\n")}`;

describe("rulings log", () => {
  it("[REPO-012] docs/rulings.md is well formed and every cited RULING-NNN has an entry", async () => {
    const text = readFileSync(join(root, "docs/rulings.md"), "utf8");
    const citations = [...repoCitations(), ...(await schemaCitations())];
    expect(checkRulings(text, citations)).toEqual([]);
    expect(parseRulings(text).entries.length).toBeGreaterThan(0);
  });

  it("[REPO-012] the schema walk reads the pinned schema's modelling_choice annotations", async () => {
    // One annotation of each kind the schema carries: message, field, enum and enum value.
    const texts = (await schemaModellingChoices()).map((t) => t.text);
    for (const start of [
      "an empty `ancestry_id` means a versatile heritage",
      "only Dying has a maximum in the book",
      "ANY and ALL are this schema's way",
      "the book has no rule for a redundant proficiency",
    ])
      expect(
        texts.some((t) => t.startsWith(start)),
        start,
      ).toBe(true);
  });

  it("[REPO-012] a well-formed log has no problems", () => {
    expect(
      checkRulings(
        LOG(VALID_ENTRY("RULING-001"), VALID_ENTRY("RULING-002")),
        [],
      ),
    ).toEqual([]);
  });

  it("[REPO-012] a missing field is one problem naming the entry and field", () => {
    const entry = VALID_ENTRY("RULING-002").replace(
      /- \*\*Ruling:\*\*.*\n/,
      "",
    );
    expect(checkRulings(LOG(VALID_ENTRY("RULING-001"), entry), [])).toEqual([
      'RULING-002: missing field "Ruling"',
    ]);
  });

  it("[REPO-012] a status outside the four values is one problem naming it", () => {
    const entry = VALID_ENTRY("RULING-001").replace("rules-silent", "open");
    expect(checkRulings(LOG(entry), [])).toEqual([
      'RULING-001: Status "open" is not one of rules-silent, ambiguous, sources-conflict, deviation',
    ]);
  });

  it("[REPO-012] a duplicate ID is one problem naming it", () => {
    expect(
      checkRulings(
        LOG(VALID_ENTRY("RULING-001"), VALID_ENTRY("RULING-001")),
        [],
      ),
    ).toEqual(["RULING-001: duplicate ID"]);
  });

  it("[REPO-012] an out-of-order ID is one problem naming it", () => {
    expect(
      checkRulings(
        LOG(VALID_ENTRY("RULING-002"), VALID_ENTRY("RULING-001")),
        [],
      ),
    ).toEqual(["RULING-001: out of order after RULING-002"]);
  });

  it("[REPO-012] a dangling citation is one problem naming the ID and where it is cited", () => {
    const citations = [
      { id: "RULING-001", where: "docs/specs/builder.md" },
      { id: "RULING-009", where: "packages/builder/src/stacking.ts" },
    ];
    expect(checkRulings(LOG(VALID_ENTRY("RULING-001")), citations)).toEqual([
      "RULING-009 cited in packages/builder/src/stacking.ts has no entry",
    ]);
  });

  it("[REPO-012] a malformed heading before the first entry is one problem, not intro text", () => {
    const entry = VALID_ENTRY("RULING-001").replace(
      "### RULING-001",
      "### RULING-001: A title",
    );
    expect(checkRulings(LOG(entry), [])).toEqual([
      'RULING-001: heading "### RULING-001: A title" is not a RULING-NNN entry heading',
    ]);
  });

  it("[REPO-012] a citation reads only whole three-digit IDs", () => {
    expect(
      citedIds(
        "see (RULING-0042) and RULING-001, RULING-12 or XRULING-003",
        "f.ts",
      ),
    ).toEqual([{ id: "RULING-001", where: "f.ts" }]);
  });

  it("[REPO-012] a field line before the first entry is one problem", () => {
    expect(
      checkRulings(
        `# Rulings\n\n- **Ruling:** stray\n\n${VALID_ENTRY("RULING-001")}`,
        [],
      ),
    ).toEqual(['intro: field line "- **Ruling:** stray" is outside an entry']);
  });

  it("[REPO-012] an unknown field is one problem naming it", () => {
    const entry = VALID_ENTRY("RULING-001") + "- **Notes:** extra\n";
    expect(checkRulings(LOG(entry), [])).toEqual([
      'RULING-001: unknown field "Notes"',
    ]);
  });

  it("[REPO-012] a repeated field is one problem naming it", () => {
    const entry = VALID_ENTRY("RULING-001") + "- **Ruling:** again\n";
    expect(checkRulings(LOG(entry), [])).toEqual([
      'RULING-001: field "Ruling" repeats',
    ]);
  });

  it("[REPO-012] a heading deeper than the entry level is entry content", () => {
    const entry = VALID_ENTRY("RULING-001") + "\n#### See RULING-003\n";
    expect(checkRulings(LOG(entry), [])).toEqual([]);
  });

  it("[REPO-012] a stray heading inside an entry is one problem naming it", () => {
    const entry = VALID_ENTRY("RULING-001") + "\n## Notes\n";
    expect(checkRulings(LOG(entry), [])).toEqual([
      'RULING-001: heading "## Notes" is not a RULING-NNN entry heading',
    ]);
  });

  it("[REPO-012] a stray line inside an entry is one problem naming it", () => {
    const entry = VALID_ENTRY("RULING-001") + "\nLoose text.\n";
    expect(checkRulings(LOG(entry), [])).toEqual([
      'RULING-001: line "Loose text." is not a field',
    ]);
  });

  it("[REPO-012] an entry without a title line is one problem naming it", () => {
    const entry = VALID_ENTRY("RULING-001").replace(
      "A made-up question.\n",
      "",
    );
    expect(checkRulings(LOG(entry), [])).toEqual(["RULING-001: no title line"]);
  });

  it("[REPO-012] a line indented by two spaces continues the field above it", () => {
    const entry = VALID_ENTRY("RULING-001").replace(
      "- **Ruling:** It holds.\n",
      "- **Ruling:** It holds\n  on every level.\n",
    );
    const { entries, problems } = parseRulings(LOG(entry));
    expect(problems).toEqual([]);
    expect(entries[0]?.fields.get("Ruling")).toBe("It holds on every level.");
  });

  it("[REPO-012] a superseded entry names an existing entry", () => {
    const old = VALID_ENTRY("RULING-001") + "- **Superseded by:** RULING-002\n";
    expect(checkRulings(LOG(old, VALID_ENTRY("RULING-002")), [])).toEqual([]);
    const dangling =
      VALID_ENTRY("RULING-001") + "- **Superseded by:** RULING-007\n";
    expect(checkRulings(LOG(dangling), [])).toEqual([
      'RULING-001: Superseded by "RULING-007" names no entry',
    ]);
  });
});
