import { describe, expect, it } from "vitest";
import type { Gap } from "@telescope/ruleset";
import {
  capMessage,
  gapProblems,
  markProblems,
  MAX_MESSAGE,
  missingIds,
  sortProblems,
} from "./problems.ts";
import { show } from "./slots.ts";
import type { BuildProblem } from "./types.ts";

const problem = (
  message: string,
  key?: string,
  pick?: number,
): BuildProblem => ({
  kind: "data",
  severity: "error",
  ...(key === undefined ? {} : { key }),
  ...(pick === undefined ? {} : { pick }),
  message,
});

describe("problems", () => {
  it("[BUILD-030] a message over 1,000 characters keeps its escaping and is cut to 1,000 with an ellipsis", () => {
    const value = 'line one\n"quoted" <script>'.repeat(10);
    const values = Array.from({ length: 20 }, () => show(value)).join(", ");
    const [p] = sortProblems([problem(`The value ${values} is bad.`)]);
    const message = p?.message ?? "";
    expect(message.length).toBe(MAX_MESSAGE);
    expect(message.endsWith("…")).toBe(true);
    expect(message).not.toContain("\n");
    expect(
      message.startsWith('The value "line one\\n\\"quoted\\" <script>'),
    ).toBe(true);
  });

  it("[BUILD-030] the cut never splits a surrogate pair", () => {
    const message = `${"a".repeat(MAX_MESSAGE - 2)}😀😀`;
    const cut = capMessage(message);
    expect(cut.length).toBeLessThanOrEqual(MAX_MESSAGE);
    expect(cut).toBe(`${"a".repeat(MAX_MESSAGE - 2)}…`);
    expect(capMessage("short")).toBe("short");
  });

  it("[BUILD-030] [BUILD-049] a problem that the second build lacks is unverified, whatever the message or the order", () => {
    const base = { ...problem("one"), entityId: "item.a", item: "a-1" };
    const others = [
      { ...base, kind: "bad-state" as const },
      { ...base, key: "k" },
      { ...base, pick: 1 },
      { ...base, entityId: "item.b" },
      { ...base, item: "a-2" },
      { ...base, effectId: "e" },
      { ...base, mode: "m" },
    ];
    const sure = [{ ...base, message: "two" }, problem("only there")];
    expect(markProblems([base, ...others], sure)).toEqual([
      base,
      ...others.map((p) => ({ ...p, unverified: true })),
    ]);
    // One of two that differ only in the message doesn't depend on which comes first.
    const twins = [base, { ...base, message: "three" }];
    expect(markProblems(twins, sure)).toEqual(twins);
    expect(markProblems(twins.toReversed(), sure)).toEqual(twins.toReversed());
  });

  it("[BUILD-030] a repeat that is unverified gives way to the verified one", () => {
    const doubted = { ...problem("same"), unverified: true as const };
    for (const both of [
      [doubted, problem("same")],
      [problem("same"), doubted],
    ])
      expect(sortProblems(both)).toEqual([problem("same")]);
  });

  it("[BUILD-030] problems sort by key, then pick, keep ties in order and drop repeats", () => {
    const sorted = sortProblems([
      problem("b0", "b", 0),
      problem("a1", "a", 1),
      problem("none"),
      problem("a0", "a", 0),
      problem("a0", "a", 0),
      problem("a-", "a"),
    ]);
    expect(sorted.map((p) => p.message)).toEqual([
      "none",
      "a-",
      "a0",
      "a1",
      "b0",
    ]);
  });

  it("[BUILD-030] the same message about two items is two problems, in the order found", () => {
    const about = (item: string): BuildProblem => ({
      kind: "not-computed",
      severity: "warning",
      item,
      message: "same",
    });
    expect(
      sortProblems([about("b"), about("a"), about("b")]).map((p) => p.item),
    ).toEqual(["b", "a"]);
  });

  const pin = (sourceId: string) => ({ sourceId, releaseDate: "2030-01-01" });

  it('[BUILD-030] a collision gap says "X is defined by both A and B; B\'s definition is ignored"', () => {
    const gaps: Gap[] = [
      {
        kind: "collision",
        pin: pin("book"),
        entityId: "feat.a",
        otherPin: pin("core"),
      },
    ];
    expect(gapProblems(gaps)).toEqual([
      {
        kind: "ruleset",
        severity: "error",
        entityId: "feat.a",
        message:
          '"feat.a" is defined by both "core" and "book"; "book"\'s definition is ignored.',
      },
    ]);
  });

  it('[BUILD-030] a scope gap says "A\'s override of X is outside its sources and was not applied"', () => {
    expect(
      gapProblems([{ kind: "scope", pin: pin("book"), entityId: "feat.b" }]),
    ).toEqual([
      {
        kind: "ruleset",
        severity: "error",
        entityId: "feat.b",
        message:
          '"book"\'s override of "feat.b" is outside its sources and was not applied.',
      },
    ]);
  });

  it("[BUILD-030] a relation gap names the source and relation, deduped by both", () => {
    const relation = (
      sourceId: string,
      r: "amends" | "requires",
      message: string,
    ): Gap => ({
      kind: "relation",
      sourceId,
      relation: r,
      message,
    });
    const problems = gapProblems([
      relation("e1", "amends", "e1 amends nothing"),
      relation("e1", "amends", "e1 amends nothing, again"),
      relation("e1", "requires", "e1 requires ghost"),
      relation("e2", "amends", "e2 amends nothing"),
    ]);
    expect(problems).toEqual([
      {
        kind: "ruleset",
        severity: "error",
        message:
          'Source "e1" has a problem with its "amends" relation: "e1 amends nothing".',
      },
      {
        kind: "ruleset",
        severity: "error",
        message:
          'Source "e1" has a problem with its "requires" relation: "e1 requires ghost".',
      },
      {
        kind: "ruleset",
        severity: "error",
        message:
          'Source "e2" has a problem with its "amends" relation: "e2 amends nothing".',
      },
    ]);
  });

  it("[BUILD-030] only missing-entity gaps suppress follow-on problems", () => {
    const gaps: Gap[] = [
      { kind: "override-target", pin: pin("book"), entityId: "feat.t" },
      { kind: "patch-base", pin: pin("book"), entityId: "feat.p" },
      {
        kind: "reference",
        pin: pin("book"),
        entityId: "feat.r",
        referrerId: "feat.x",
      },
      {
        kind: "collision",
        pin: pin("book"),
        entityId: "feat.c",
        otherPin: pin("core"),
      },
      { kind: "scope", pin: pin("book"), entityId: "feat.s" },
      {
        kind: "relation",
        sourceId: "book",
        relation: "requires",
        message: "m",
      },
    ];
    expect([...missingIds(gaps)]).toEqual(["feat.t", "feat.p", "feat.r"]);
    expect(gapProblems(gaps).map((p) => p.kind)).toEqual([
      "data",
      "data",
      "data",
      "ruleset",
      "ruleset",
      "ruleset",
    ]);
  });
});
