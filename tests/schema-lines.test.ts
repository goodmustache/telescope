// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/ruleset.md: PREVIOUS_LINE follows the installed schema (RULESET-001).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  lineOf,
  PREVIOUS_LINE,
  type SchemaLine,
} from "../packages/ruleset/src/schema-lines.ts";

const compareLines = (a: SchemaLine, b: SchemaLine): number =>
  a[0] - b[0] || a[1] - b[1];

/**
 * What is wrong with `previous` for the schema `installed`, whose releases head the sections of `changelog`.
 *
 * The release order checks take the released lines from the schema's tags instead. If a line has a section but no tag,
 * because its release failed and a later line was released, telescope supports the untagged line, and neither it nor
 * sf2e-data can release. sf2e-schema's docs/versioning.md says how to avoid and repair that.
 */
function previousLineProblem(
  changelog: string,
  installed: string,
  previous: SchemaLine,
): string | undefined {
  const current = lineOf(installed);
  if (current === undefined) return `${installed} is not MAJOR.MINOR.PATCH`;
  const before = [...changelog.matchAll(/^## (.+)$/gm)]
    .map((heading) => lineOf(heading[1]!))
    .filter((line) => line !== undefined)
    .filter((line) => compareLines(line, current) < 0)
    .toSorted(compareLines)
    .at(-1);
  if (before === undefined)
    return `CHANGELOG.md has no release on a line before ${installed}`;
  return compareLines(previous, before) === 0
    ? undefined
    : `set PREVIOUS_LINE in packages/ruleset/src/schema-lines.ts to [${before.join(", ")}]`;
}

const changelogOf = (...versions: string[]): string =>
  `# Changelog\n\n${versions.map((v) => `## ${v}\n\n- A change.\n\n### Detail\n`).join("\n")}`;

const advice = (line: string): string =>
  `set PREVIOUS_LINE in packages/ruleset/src/schema-lines.ts to [${line}]`;

describe("PREVIOUS_LINE", () => {
  it("[RULESET-001] is the line just before the installed schema's", () => {
    const schema = join(
      import.meta.dirname,
      "../packages/ruleset/node_modules/@goodmustache/sf2e-schema",
    );
    const { version } = JSON.parse(
      readFileSync(join(schema, "package.json"), "utf8"),
    ) as { version: string };
    const changelog = readFileSync(join(schema, "CHANGELOG.md"), "utf8");
    expect(
      previousLineProblem(changelog, version, PREVIOUS_LINE),
    ).toBeUndefined();
  });

  it.each([
    [["0.12.0", "0.11.0", "0.10.0"], "0.12.0", [0, 11]],
    // Patches belong to their line.
    [["0.12.1", "0.12.0", "0.11.1", "0.11.0"], "0.12.1", [0, 11]],
    // Numbers, not text or the order of the headings, say which line is before.
    [["0.9.1", "0.11.0", "0.10.0"], "0.11.0", [0, 10]],
    [["1.0.0", "0.12.0", "0.11.0"], "1.0.0", [0, 12]],
    [["2.0.0", "1.10.0", "1.9.0"], "2.0.0", [1, 10]],
    // A later line than the installed one does not count.
    [["0.13.0", "0.12.0", "0.11.0"], "0.12.0", [0, 11]],
  ] as const)(
    "[RULESET-001] accepts, from the releases %j at %s, the line %j",
    (versions, installed, previous) => {
      expect(
        previousLineProblem(changelogOf(...versions), installed, previous),
      ).toBeUndefined();
    },
  );

  it.each([
    [["0.12.0", "0.11.0", "0.10.0"], "0.12.0", [0, 10], "0, 11"],
    [["0.13.0", "0.12.0", "0.11.0"], "0.13.0", [0, 11], "0, 12"],
    [["1.0.0", "0.12.0", "0.11.0"], "1.0.0", [0, 11], "0, 12"],
    [["0.12.0", "0.11.0"], "0.12.0", [0, 12], "0, 11"],
  ] as const)(
    "[RULESET-001] refuses, from the releases %j at %s, the line %j",
    (versions, installed, previous, expected) => {
      expect(
        previousLineProblem(changelogOf(...versions), installed, previous),
      ).toBe(advice(expected));
    },
  );

  it("[RULESET-001] refuses a changelog with no line before the installed one", () => {
    expect(previousLineProblem(changelogOf("0.12.0"), "0.12.0", [0, 11])).toBe(
      "CHANGELOG.md has no release on a line before 0.12.0",
    );
  });
});
