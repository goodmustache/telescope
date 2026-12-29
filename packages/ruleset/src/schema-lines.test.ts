import { describe, expect, it } from "vitest";
import {
  isSupported,
  lineOf,
  linesText,
  PREVIOUS_LINE,
} from "./schema-lines.ts";

const [major, minor] = PREVIOUS_LINE;
const previous = `${major}.${minor}`;
/** An installed version one minor after the previous line. */
const installed = `${major}.${minor + 1}.0`;
/** An installed version whose line starts a new major. */
const bumped = `${major + 1}.0.0`;

describe("lineOf", () => {
  it.each([
    ["0.12.0", [0, 12]],
    ["0.12.34", [0, 12]],
    ["10.0.01", [10, 0]],
  ])("[RULESET-001] reads the line of %j", (version, line) => {
    expect(lineOf(version)).toEqual(line);
  });

  it.each([
    "0.12",
    "0.12.x",
    "0.012.0",
    "00.12.0",
    "v0.12.0",
    "0.12.0-rc.1",
    "0.12.0\n",
    " 0.12.0",
    "0x12.0",
    "",
  ])("[RULESET-001] reads no line from %j", (version) => {
    expect(lineOf(version)).toBeUndefined();
  });
});

describe("isSupported", () => {
  it.each([
    `${previous}.0`,
    `${previous}.9`,
    installed,
    `${major}.${minor + 1}.9`,
  ])("[RULESET-001] reads %j", (version) => {
    expect(isSupported(version, installed)).toBe(true);
  });

  it.each([
    `${major}.${minor - 1}.0`,
    `${major}.${minor + 2}.0`,
    `${major + 1}.${minor}.0`,
    previous,
  ])("[RULESET-001] does not read %j", (version) => {
    expect(isSupported(version, installed)).toBe(false);
  });

  it("[RULESET-001] reads the previous line and the new one after a major bump", () => {
    expect(isSupported(`${previous}.0`, bumped)).toBe(true);
    expect(isSupported(`${major + 1}.0.5`, bumped)).toBe(true);
    expect(isSupported(`${major + 1}.1.0`, bumped)).toBe(false);
    expect(isSupported(`${major}.${minor + 1}.0`, bumped)).toBe(false);
  });

  it("[RULESET-001] refuses an installed version without a line", () => {
    expect(() => isSupported(installed, "next")).toThrow(
      "@goodmustache/sf2e-schema has no MAJOR.MINOR.PATCH version",
    );
  });
});

describe("linesText", () => {
  it("[RULESET-001] names both lines, older first", () => {
    expect(linesText(installed)).toBe(
      `\`${previous}.x\` or \`${major}.${minor + 1}.x\``,
    );
    expect(linesText(bumped)).toBe(`\`${previous}.x\` or \`${major + 1}.0.x\``);
  });
});
