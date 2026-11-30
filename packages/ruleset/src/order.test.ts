import { fromJson } from "@bufbuild/protobuf";
import {
  type ReleaseBundle,
  ReleaseBundleSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { describe, expect, it } from "vitest";
import { orderReleases } from "./order.ts";
import { bundle } from "./testing.ts";

type BundleOptions = Parameters<typeof bundle>[0];

const release = (source: string, date: string, extra: Partial<BundleOptions> = {}): ReleaseBundle =>
  fromJson(ReleaseBundleSchema, bundle({ source, date, ...extra }));

const keyOf = (b: ReleaseBundle): string => `${b.release?.sourceId}@${b.release?.releaseDate}`;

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
    const { order, problems } = orderReleases(input);
    expect(problems).toEqual([]);
    expect(order.map(keyOf)).toEqual(expected.map(keyOf));
  }
}

describe("orderReleases order", () => {
  it("[RULESET-002] orders nothing", () => {
    expect(orderReleases([])).toEqual({ order: [], problems: [] });
  });

  it("[RULESET-002] orders by date first", () => {
    expectOrder([
      release("zeta", "2029-12-31", { kind: "SOURCE_KIND_FAQ" }),
      release("mid", "2030-01-01", { kind: "SOURCE_KIND_ERRATA" }),
      release("alpha", "2030-01-02"),
    ]);
  });

  it("[RULESET-002] orders the kinds of one date", () => {
    const kinds = ["RULEBOOK", "ADVENTURE", "SCENARIO", "GUIDE", "ERRATA", "FAQ"];
    expectOrder(
      // Source ids run the other way, so only the kind gives this order.
      kinds.map((kind, i) =>
        release(`source-${9 - i}`, "2030-01-01", { kind: `SOURCE_KIND_${kind}` }),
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
      release("late", "2026-06-01"),
      release("early", "2026-01-01", { supersedes: ["late@2026-06-01"] }),
      release("last", "2026-07-01"),
    ]);
  });

  it("[RULESET-002] applies a transitive chain of superseded releases in turn", () => {
    expectOrder([
      release("c", "2030-03-01"),
      release("b", "2030-02-01", { supersedes: ["c@2030-03-01"] }),
      release("a", "2030-01-01", { supersedes: ["b@2030-02-01"] }),
    ]);
  });

  it("[RULESET-002] waits for every superseded release", () => {
    expectOrder([
      release("b", "2030-02-01"),
      release("c", "2030-03-01"),
      release("a", "2030-01-01", {
        supersedes: ["b@2030-02-01", "c@2030-03-01", "b@2030-02-01"],
      }),
      release("d", "2030-04-01"),
    ]);
  });

  it("[RULESET-002] applies a same-date rulebook after the FAQ it supersedes", () => {
    expectOrder([
      release("answers", "2030-01-01", { kind: "SOURCE_KIND_FAQ" }),
      release("core", "2030-01-01", { supersedes: ["answers@2030-01-01"] }),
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
    orderReleases(input);
    expect(input.map(keyOf)).toEqual(["b@2030-02-01", "a@2030-01-01"]);
  });
});

describe("orderReleases problems", () => {
  it("[RULESET-001] ignores superseded releases it is not given", () => {
    const a = release("a", "2030-01-01", { supersedes: ["gone@2031-01-01"] });
    const b = release("b", "2030-01-02", { supersedes: ["a@2030-01-01"] });
    expect(orderReleases([b, a])).toEqual({ order: [a, b], problems: [] });
  });

  it("[RULESET-001] reports a release that supersedes itself", () => {
    const { problems } = orderReleases([
      release("a", "2030-01-01", { supersedes: ["a@2030-01-01"] }),
    ]);
    expect(problems).toEqual(["a@2030-01-01: supersedes cycle: a@2030-01-01"]);
  });

  it("[RULESET-001] reports each cycle once, without the releases around it", () => {
    const { order, problems } = orderReleases([
      release("before", "2029-01-01"),
      release("a", "2030-01-01", { supersedes: ["b@2030-01-01", "before@2029-01-01"] }),
      release("b", "2030-01-01", { supersedes: ["c@2030-01-01"] }),
      release("c", "2030-01-01", { supersedes: ["a@2030-01-01"] }),
      release("x", "2031-01-01", { supersedes: ["y@2031-01-01", "a@2030-01-01"] }),
      release("y", "2031-01-01", { supersedes: ["x@2031-01-01"] }),
      release("after", "2032-01-01", { supersedes: ["x@2031-01-01"] }),
    ]);
    expect(order.map(keyOf)).toEqual(["before@2029-01-01"]);
    expect(problems).toEqual([
      "a@2030-01-01: supersedes cycle: a@2030-01-01, b@2030-01-01, c@2030-01-01",
      "x@2031-01-01: supersedes cycle: x@2031-01-01, y@2031-01-01",
    ]);
  });

  it("[RULESET-001] finds a cycle whose members also supersede a release outside it", () => {
    const outside = "before@2029-01-01";
    const { problems } = orderReleases([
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
    const { problems } = orderReleases([
      release("a", "2030-01-01", { supersedes: ["b@2030-01-01"] }),
      release("b", "2030-01-01", { supersedes: ["a@2030-01-01", "c@2030-01-01"] }),
      release("c", "2030-01-01", { supersedes: ["b@2030-01-01", "d@2030-01-01"] }),
      release("d", "2030-01-01", { supersedes: ["a@2030-01-01"] }),
    ]);
    expect(problems).toEqual([
      "a@2030-01-01: supersedes cycle: a@2030-01-01, b@2030-01-01, c@2030-01-01, d@2030-01-01",
    ]);
  });
});
