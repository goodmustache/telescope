import { describe, expect, it } from "vitest";
import { type Candidate, stack } from "./stacking.ts";

const c = (
  value: number,
  bonusType: string,
  source: string,
  effectId = "e",
  situational = false,
): Candidate => ({ value, bonusType, source, effectId, situational });

const statuses = (cands: Candidate[]) =>
  stack(cands).map((l) => [l.value, l.status]);

describe("stack", () => {
  it("[BUILD-023] two status bonuses: the +2 applies, the +1 is suppressed", () => {
    expect(
      statuses([c(1, "status", "feat.a"), c(2, "status", "feat.b")]),
    ).toEqual([
      [1, "suppressed"],
      [2, "applied"],
    ]);
  });

  it("[BUILD-023] a status bonus and a status penalty both apply; only the worst penalty does", () => {
    expect(
      statuses([
        c(1, "status", "feat.a"),
        c(-1, "status", "feat.b"),
        c(-2, "status", "feat.c"),
      ]),
    ).toEqual([
      [1, "applied"],
      [-1, "suppressed"],
      [-2, "applied"],
    ]);
  });

  it("[BUILD-023] of two equal bonuses the verified one applies, though the other's source comes first", () => {
    const doubted = { ...c(1, "status", "feat.a"), unverified: true };
    const sure = c(1, "status", "feat.b");
    for (const cands of [
      [doubted, sure],
      [sure, doubted],
    ])
      expect(
        stack(cands)
          .filter((l) => l.status === "applied")
          .map((l) => l.source),
      ).toEqual(["feat.b"]);
  });

  it("[BUILD-023] two untyped penalties add", () => {
    expect(
      statuses([c(-1, "untyped", "feat.a"), c(-2, "untyped", "feat.b")]),
    ).toEqual([
      [-1, "applied"],
      [-2, "applied"],
    ]);
  });

  it("[BUILD-023] two untyped bonuses add (RULING-004)", () => {
    expect(
      statuses([c(1, "untyped", "feat.a"), c(1, "untyped", "feat.b")]),
    ).toEqual([
      [1, "applied"],
      [1, "applied"],
    ]);
  });

  it("[BUILD-023] different types add", () => {
    expect(
      statuses([
        c(1, "status", "feat.a"),
        c(1, "circumstance", "feat.a"),
        c(1, "item", "feat.a"),
      ]),
    ).toEqual([
      [1, "applied"],
      [1, "applied"],
      [1, "applied"],
    ]);
  });

  it("[BUILD-023] a tie applies the first by (source id, effect id), whatever the input order", () => {
    const lines = stack([
      c(2, "item", "feat.b", "a"),
      c(2, "item", "feat.a", "z"),
      c(2, "item", "feat.a", "b"),
    ]);
    expect(lines.map((l) => [l.source, l.effectId, l.status])).toEqual([
      ["feat.b", "a", "suppressed"],
      ["feat.a", "z", "suppressed"],
      ["feat.a", "b", "applied"],
    ]);
  });

  it("[BUILD-023] situational modifiers are listed, never applied, and do not suppress", () => {
    expect(
      statuses([
        c(3, "status", "feat.a", "e", true),
        c(1, "status", "feat.b"),
        c(-1, "untyped", "feat.c", "e", true),
      ]),
    ).toEqual([
      [3, "situational"],
      [1, "applied"],
      [-1, "situational"],
    ]);
  });

  it("[BUILD-023] keeps every line's value, type, source and effect", () => {
    expect(stack([c(1, "status", "feat.a", "bless")])).toEqual([
      {
        value: 1,
        bonusType: "status",
        source: "feat.a",
        effectId: "bless",
        status: "applied",
      },
    ]);
  });
});
