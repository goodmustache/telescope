import { fromJson } from "@bufbuild/protobuf";
import {
  type ReleaseBundle,
  ReleaseBundleSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { describe, expect, it } from "vitest";
import { orderReleases, supersedesCycles } from "./order.ts";
import { sourceFacts } from "./relations.ts";
import { bundle } from "./testing.ts";
import type { RelationProblem } from "./types.ts";

type BundleOptions = Parameters<typeof bundle>[0];

const release = (
  source: string,
  date: string,
  extra: Partial<BundleOptions> = {},
): ReleaseBundle =>
  fromJson(ReleaseBundleSchema, bundle({ source, date, ...extra }));

const keyOf = (b: ReleaseBundle): string =>
  `${b.release?.sourceId}@${b.release?.releaseDate}`;

/** Orders `bundles` by the facts they declare. */
const orderOf = (bundles: readonly ReleaseBundle[]) =>
  orderReleases(bundles, sourceFacts(bundles));

/** Every rotation of `items`, each also reversed. */
function shuffles<T>(items: readonly T[]): T[][] {
  return items.flatMap((_, i) => {
    const rotated = [...items.slice(i), ...items.slice(0, i)];
    return [rotated, rotated.toReversed()];
  });
}

/** Expects `expected`, given in order, from every shuffle of it. */
function expectOrder(expected: readonly ReleaseBundle[]): void {
  for (const input of shuffles(expected)) {
    const { order, problems } = orderOf(input);
    expect(problems).toEqual([]);
    expect(order.map(keyOf)).toEqual(expected.map(keyOf));
  }
}

describe("orderReleases order", () => {
  it("[RULESET-002] orders nothing", () => {
    expect(orderOf([])).toEqual({ order: [], problems: [] });
  });

  it("[RULESET-002] orders by date first", () => {
    expectOrder([
      release("zeta", "2029-12-31", { kind: "SOURCE_KIND_FAQ" }),
      release("mid", "2030-01-01", { kind: "SOURCE_KIND_ERRATA" }),
      release("alpha", "2030-01-02"),
    ]);
  });

  it("[RULESET-002] orders the kinds of one date", () => {
    const kinds = [
      "RULEBOOK",
      "ADVENTURE",
      "SCENARIO",
      "GUIDE",
      "ERRATA",
      "FAQ",
    ];
    expectOrder(
      // Source ids run the other way, so only the kind gives this order.
      kinds.map((kind, i) =>
        release(`source-${9 - i}`, "2030-01-01", {
          kind: `SOURCE_KIND_${kind}`,
        }),
      ),
    );
  });

  it("[RULESET-002] orders one date and kind by source id, by code unit", () => {
    expectOrder([
      release("B", "2030-01-01"),
      release("a", "2030-01-01"),
      release("a-b", "2030-01-01"),
      release("aa", "2030-01-01"),
      release("b", "2030-01-01"),
      release("é", "2030-01-01"),
    ]);
  });

  it("[RULESET-002] applies a release after a later-dated one it supersedes", () => {
    expectOrder([
      release("mid", "2026-03-01"),
      release("early", "2026-06-01"),
      release("early", "2026-01-01", { supersedes: ["early@2026-06-01"] }),
      release("last", "2026-07-01"),
    ]);
  });

  it("[RULESET-002] applies a transitive chain of superseded releases in turn", () => {
    const fix = { kind: "SOURCE_KIND_ERRATA", amends: "a" };
    expectOrder([
      release("fix", "2030-03-01", fix),
      release("fix", "2030-02-01", { ...fix, supersedes: ["fix@2030-03-01"] }),
      release("a", "2030-01-01", { supersedes: ["fix@2030-02-01"] }),
    ]);
  });

  it("[RULESET-002] waits for every superseded release", () => {
    const fix = { kind: "SOURCE_KIND_ERRATA", amends: "a" };
    expectOrder([
      release("b", "2030-02-01", fix),
      release("c", "2030-03-01", fix),
      release("a", "2030-01-01", {
        supersedes: ["b@2030-02-01", "c@2030-03-01", "b@2030-02-01"],
      }),
      release("d", "2030-04-01"),
    ]);
  });

  it("[RULESET-002] applies a same-date rulebook after the FAQ it supersedes", () => {
    expectOrder([
      release("answers", "2030-01-01", {
        kind: "SOURCE_KIND_FAQ",
        amends: "core",
      }),
      release("core", "2030-01-01", { supersedes: ["answers@2030-01-01"] }),
    ]);
  });

  it("[RULESET-002] a release applies after the releases dated on or before it of each source it requires, amends or revises", () => {
    expectOrder([
      // Each source id sorts before what it needs, so only the relations give this order.
      release("e", "2030-01-01"),
      release("d", "2030-01-01", { requires: ["e"] }),
      release("c", "2030-01-01", { requires: ["d"] }),
      release("b", "2030-01-01", { revises: ["c", "b", "gone"] }),
      release("a", "2030-01-01", { kind: "SOURCE_KIND_ERRATA", amends: "b" }),
      // Not dated on or before the releases that need its source.
      release("e", "2030-02-01"),
    ]);
  });

  it("[RULESET-002] every non-core release applies after core releases dated on or before it", () => {
    expectOrder([
      release("z", "2030-01-01", { core: true }),
      release("a", "2030-01-01"),
      release("b", "2030-06-01", { kind: "SOURCE_KIND_ERRATA" }),
      release("z", "2031-01-01", { core: true }),
      release("a", "2031-01-01"),
    ]);
  });

  it("[RULESET-002] errata then incorporating printing: A@2024, E@2025, A@2027", () => {
    expectOrder([
      release("a", "2024-01-01"),
      release("e", "2025-01-01", { kind: "SOURCE_KIND_ERRATA", amends: "a" }),
      release("a", "2027-01-01", { supersedes: ["e@2025-01-01"] }),
    ]);
  });

  it("[RULESET-002] on a same date, supersedes wins over a relation edge", () => {
    expectOrder([
      release("fix", "2030-01-01", {
        kind: "SOURCE_KIND_ERRATA",
        amends: "book",
      }),
      release("book", "2030-01-01", { supersedes: ["fix@2030-01-01"] }),
      release("other", "2030-01-02", { requires: ["book"] }),
    ]);
  });

  it("[RULESET-002] ignores a supersedes reference outside the allowed set", () => {
    expectOrder([
      release("a", "2030-01-01", { supersedes: ["b@2030-02-01"] }),
      release("b", "2030-02-01"),
    ]);
  });

  it("[RULESET-002] ties break by date, kind rank, source id", () => {
    expectOrder([
      release("z", "2030-01-01", { core: true }),
      release("y", "2030-01-01", { requires: ["x"] }),
      release("x", "2030-01-02", { kind: "SOURCE_KIND_ADVENTURE" }),
      release("w", "2030-01-02", { kind: "SOURCE_KIND_FAQ", amends: "y" }),
      release("v", "2030-01-03", { requires: ["y"] }),
      release("w", "2030-01-03", { kind: "SOURCE_KIND_FAQ", amends: "y" }),
    ]);
  });

  it("[RULESET-002] orders the releases of one source", () => {
    expectOrder([
      release("core", "2030-02-01"),
      release("core", "2030-01-01", { supersedes: ["core@2030-02-01"] }),
      release("core", "2030-03-01"),
    ]);
  });

  it("[RULESET-011] leaves its input as it was", () => {
    const input = [release("b", "2030-02-01"), release("a", "2030-01-01")];
    orderOf(input);
    expect(input.map(keyOf)).toEqual(["b@2030-02-01", "a@2030-01-01"]);
  });
});

describe("orderReleases problems", () => {
  const cycle = (members: string, ...sourceIds: string[]): RelationProblem[] =>
    sourceIds.map((sourceId) => ({
      sourceId,
      relation: "cycle",
      message: `release order cycle: ${members}`,
    }));

  it("[RULESET-002] ignores superseded releases it is not given", () => {
    const a = release("a", "2030-01-01", { supersedes: ["gone@2031-01-01"] });
    const b = release("a", "2030-01-02", { supersedes: ["a@2030-01-01"] });
    expect(orderOf([b, a])).toEqual({ order: [a, b], problems: [] });
  });

  it("[RULESET-002] a cycle within relation edges drops those edges and is reported", () => {
    const input = [
      release("before", "2029-01-01"),
      release("b", "2030-01-01", { requires: ["a"] }),
      release("a", "2030-01-01", { requires: ["b"] }),
      release("c", "2030-01-01", { requires: ["a"] }),
    ];
    for (const shuffled of shuffles(input)) {
      const { order, problems } = orderOf(shuffled);
      expect(order.map(keyOf)).toEqual([
        "before@2029-01-01",
        "a@2030-01-01",
        "b@2030-01-01",
        "c@2030-01-01",
      ]);
      expect(problems).toEqual(cycle("a@2030-01-01, b@2030-01-01", "a", "b"));
    }
  });

  it("[RULESET-002] a cycle through a supersedes edge drops its relation edges and is reported", () => {
    // x needs y, y applies after z because it supersedes it, and z needs x.
    const input = [
      release("x", "2030-01-01", { requires: ["y"] }),
      release("y", "2030-01-01", { supersedes: ["z@2030-01-01"] }),
      release("z", "2030-01-01", {
        kind: "SOURCE_KIND_ERRATA",
        amends: "y",
        requires: ["x"],
      }),
    ];
    for (const shuffled of shuffles(input)) {
      const { order, problems } = orderOf(shuffled);
      expect(order.map(keyOf)).toEqual([
        "x@2030-01-01",
        "z@2030-01-01",
        "y@2030-01-01",
      ]);
      expect(problems).toEqual(
        cycle("x@2030-01-01, y@2030-01-01, z@2030-01-01", "x", "y", "z"),
      );
    }
  });
});

describe("supersedesCycles", () => {
  it("[RULESET-001] reports a release that supersedes itself", () => {
    const problems = supersedesCycles([
      release("a", "2030-01-01", { supersedes: ["a@2030-01-01"] }),
    ]);
    expect(problems).toEqual(["a@2030-01-01: supersedes cycle: a@2030-01-01"]);
  });

  it("[RULESET-001] reports each cycle once, without the releases around it", () => {
    const problems = supersedesCycles([
      release("before", "2029-01-01"),
      release("a", "2030-01-01", {
        supersedes: ["b@2030-01-01", "before@2029-01-01"],
      }),
      release("b", "2030-01-01", { supersedes: ["c@2030-01-01"] }),
      release("c", "2030-01-01", { supersedes: ["a@2030-01-01"] }),
      release("x", "2031-01-01", {
        supersedes: ["y@2031-01-01", "a@2030-01-01"],
      }),
      release("y", "2031-01-01", { supersedes: ["x@2031-01-01"] }),
      release("after", "2032-01-01", { supersedes: ["x@2031-01-01"] }),
    ]);
    expect(problems).toEqual([
      "a@2030-01-01: supersedes cycle: a@2030-01-01, b@2030-01-01, c@2030-01-01",
      "x@2031-01-01: supersedes cycle: x@2031-01-01, y@2031-01-01",
    ]);
  });

  it("[RULESET-001] finds a cycle whose members also supersede a release outside it", () => {
    const outside = "before@2029-01-01";
    const problems = supersedesCycles([
      release("before", "2029-01-01"),
      release("a", "2030-01-01", { supersedes: [outside, "b@2030-01-01"] }),
      release("b", "2030-01-01", { supersedes: [outside, "c@2030-01-01"] }),
      release("c", "2030-01-01", { supersedes: [outside, "a@2030-01-01"] }),
    ]);
    expect(problems).toEqual([
      "a@2030-01-01: supersedes cycle: a@2030-01-01, b@2030-01-01, c@2030-01-01",
    ]);
  });

  it("[RULESET-001] finds cycle members that are listed after one already found", () => {
    const problems = supersedesCycles([
      release("a", "2030-01-01", { supersedes: ["b@2030-01-01"] }),
      release("b", "2030-01-01", {
        supersedes: ["a@2030-01-01", "c@2030-01-01"],
      }),
      release("c", "2030-01-01", {
        supersedes: ["b@2030-01-01", "d@2030-01-01"],
      }),
      release("d", "2030-01-01", { supersedes: ["a@2030-01-01"] }),
    ]);
    expect(problems).toEqual([
      "a@2030-01-01: supersedes cycle: a@2030-01-01, b@2030-01-01, c@2030-01-01, d@2030-01-01",
    ]);
  });
});
