import { fromJson } from "@bufbuild/protobuf";
import {
  type ReleaseBundle,
  ReleaseBundleSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import { describe, expect, it } from "vitest";
import { allowedSupersedes, sourceFacts } from "./relations.ts";
import { bundle } from "./testing.ts";
import type { RelationProblem, SourceFacts } from "./types.ts";

type BundleOptions = Parameters<typeof bundle>[0];

const parsed = (opts: BundleOptions): ReleaseBundle =>
  fromJson(ReleaseBundleSchema, bundle({ schemaVersion: "0.9.0", ...opts }));

const ERRATA = "SOURCE_KIND_ERRATA";

const relationsOf = (
  problems: readonly RelationProblem[],
): [string, string][] => problems.map((p) => [p.sourceId, p.relation]);

describe("sourceFacts", () => {
  it("[RULESET-001] relation facts come from the latest release", () => {
    const releases = [
      parsed({
        source: "a",
        date: "2025-01-01",
        requires: ["b"],
        revises: ["c"],
      }),
      parsed({ source: "a", date: "2024-01-01", requires: ["c"] }),
      parsed({ source: "b", date: "2024-01-01" }),
      parsed({ source: "c", date: "2024-01-01", core: true }),
      parsed({ source: "e", date: "2024-06-01", kind: ERRATA, amends: "a" }),
    ];
    for (const bundles of [releases, releases.toReversed()]) {
      const { sources, coreSourceId } = sourceFacts(bundles);
      expect(coreSourceId).toBe("c");
      expect(sources.get("a")).toEqual<SourceFacts>({
        kind: SourceKind.RULEBOOK,
        core: false,
        requires: ["b"],
        revises: ["c"],
      });
      expect(sources.get("c")).toEqual<SourceFacts>({
        kind: SourceKind.RULEBOOK,
        core: true,
        requires: [],
        revises: [],
      });
      expect(sources.get("e")).toEqual<SourceFacts>({
        kind: SourceKind.ERRATA,
        core: false,
        requires: [],
        amends: "a",
        revises: [],
      });
      expect([...sources.keys()].toSorted()).toEqual(["a", "b", "c", "e"]);
    }
  });

  it("[RULESET-001] differing facts across releases are one mismatch problem", () => {
    const { sources, problems } = sourceFacts([
      parsed({ source: "a", date: "2024-01-01" }),
      parsed({ source: "a", date: "2025-01-01", requires: ["b"] }),
      parsed({
        source: "a",
        date: "2026-01-01",
        requires: ["b"],
        revises: ["b"],
      }),
      parsed({ source: "b", date: "2024-01-01" }),
    ]);
    expect(relationsOf(problems)).toEqual([["a", "mismatch"]]);
    expect(problems[0]?.message).toContain("a@2026-01-01");
    expect(sources.get("a")?.revises).toEqual(["b"]);
  });

  it("[RULESET-001] relation fields in another order are not a mismatch", () => {
    const { problems } = sourceFacts([
      parsed({ source: "a", date: "2024-01-01", requires: ["b", "c"] }),
      parsed({ source: "a", date: "2025-01-01", requires: ["c", "b"] }),
      parsed({ source: "b", date: "2024-01-01" }),
      parsed({ source: "c", date: "2024-01-01" }),
    ]);
    expect(problems).toEqual([]);
  });

  it("[RULESET-001] two core sources: no coreSourceId, a core problem each", () => {
    const { coreSourceId, problems } = sourceFacts([
      parsed({ source: "b", date: "2024-01-01", core: true }),
      parsed({ source: "a", date: "2024-01-01", core: true }),
    ]);
    expect(coreSourceId).toBeUndefined();
    expect(relationsOf(problems)).toEqual([
      ["a", "core"],
      ["b", "core"],
    ]);
  });

  it("[RULESET-001] a core source declaring a relation is a core problem", () => {
    const { coreSourceId, problems } = sourceFacts([
      parsed({
        source: "core",
        date: "2024-01-01",
        core: true,
        requires: ["a"],
      }),
      parsed({ source: "a", date: "2024-01-01" }),
    ]);
    expect(coreSourceId).toBe("core");
    expect(relationsOf(problems)).toEqual([["core", "core"]]);
  });

  it("[RULESET-001] a relation naming the source itself or an unknown source is a problem", () => {
    const { problems } = sourceFacts([
      parsed({
        source: "a",
        date: "2024-01-01",
        requires: ["a"],
        revises: ["gone"],
      }),
      parsed({ source: "e", date: "2024-01-01", kind: ERRATA, amends: "gone" }),
      parsed({
        source: "f",
        date: "2024-01-01",
        kind: "SOURCE_KIND_FAQ",
        amends: "f",
      }),
    ]);
    expect(relationsOf(problems)).toEqual([
      ["a", "requires"],
      ["a", "revises"],
      ["e", "amends"],
      ["f", "amends"],
    ]);
    expect(problems.map((p) => p.message)).toEqual([
      "requires itself",
      "revises `gone`, which is not in the catalog",
      "amends `gone`, which is not in the catalog",
      "amends itself",
    ]);
  });

  it("[RULESET-001] a relation cycle is a cycle problem", () => {
    const { problems } = sourceFacts([
      parsed({ source: "a", date: "2024-01-01", requires: ["b"] }),
      parsed({ source: "b", date: "2024-01-01", revises: ["c"] }),
      parsed({ source: "c", date: "2024-01-01", requires: ["a"] }),
      parsed({ source: "d", date: "2024-01-01", requires: ["a"] }),
      parsed({ source: "e", date: "2024-01-01", kind: ERRATA, amends: "d" }),
    ]);
    expect(relationsOf(problems)).toEqual([
      ["a", "cycle"],
      ["b", "cycle"],
      ["c", "cycle"],
    ]);
    expect(problems[0]?.message).toBe("relation cycle: a, b, c");
  });

  it("[RULESET-001] amends on a source that is not an errata or FAQ is not a relation problem", () => {
    const { problems } = sourceFacts([
      parsed({ source: "a", date: "2024-01-01" }),
      parsed({ source: "b", date: "2024-01-01", amends: "a" }),
    ]);
    expect(problems).toEqual([]);
  });

  it("[RULESET-001] an errata without amends is an amends problem", () => {
    const { problems } = sourceFacts([
      parsed({ source: "a", date: "2024-01-01" }),
      parsed({ source: "e", date: "2024-01-01", kind: ERRATA }),
      parsed({ source: "f", date: "2024-01-01", kind: "SOURCE_KIND_FAQ" }),
    ]);
    expect(relationsOf(problems)).toEqual([
      ["e", "amends"],
      ["f", "amends"],
    ]);
  });

  it("[RULESET-001] a supersedes reference outside the allowed set is a supersedes problem", () => {
    const { problems } = sourceFacts([
      parsed({ source: "a", date: "2024-01-01" }),
      parsed({ source: "e", date: "2025-01-01", kind: ERRATA, amends: "a" }),
      parsed({ source: "b", date: "2025-01-01" }),
      parsed({
        source: "a",
        date: "2027-01-01",
        supersedes: ["a@2024-01-01", "e@2025-01-01", "b@2025-01-01"],
      }),
      parsed({ source: "b", date: "2026-01-01", supersedes: ["e@2025-01-01"] }),
    ]);
    expect(relationsOf(problems)).toEqual([
      ["a", "supersedes"],
      ["b", "supersedes"],
    ]);
    expect(problems.map((p) => p.message)).toEqual([
      "`a@2027-01-01` supersedes `b@2025-01-01`, which is neither of the same source nor of an errata or FAQ that amends it",
      "`b@2026-01-01` supersedes `e@2025-01-01`, which is neither of the same source nor of an errata or FAQ that amends it",
    ]);
  });
});

describe("allowedSupersedes", () => {
  const { sources } = sourceFacts([
    parsed({ source: "a", date: "2024-01-01" }),
    parsed({ source: "b", date: "2024-01-01" }),
    parsed({ source: "e", date: "2024-01-01", kind: ERRATA, amends: "a" }),
    parsed({
      source: "f",
      date: "2024-01-01",
      kind: "SOURCE_KIND_FAQ",
      amends: "a",
    }),
    parsed({ source: "g", date: "2024-01-01", kind: "SOURCE_KIND_GUIDE" }),
  ]);
  const pin = (sourceId: string) => ({ sourceId, releaseDate: "2024-01-01" });

  it.each([
    ["a", "a", true],
    ["a", "e", true],
    ["a", "f", true],
    ["b", "e", false],
    ["a", "b", false],
    ["a", "g", false],
    ["e", "a", false],
    ["a", "gone", false],
  ] as const)(
    "[RULESET-001] a release of %s superseding one of %s: %s",
    (from, to, allowed) => {
      expect(allowedSupersedes(pin(from), pin(to), sources)).toBe(allowed);
    },
  );
});
