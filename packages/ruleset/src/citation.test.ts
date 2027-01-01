import { create } from "@bufbuild/protobuf";
import {
  type Source,
  SourceSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog.ts";
import { citationOf } from "./citation.ts";
import { foldReleases } from "./fold.ts";
import { bundle, entity, patch, replace } from "./testing.ts";
import type { ResolvedEntity } from "./types.ts";

const ID = "feat.a";

const book = create(SourceSchema, {
  id: "core",
  title: "Core Sample",
  reprints: [
    { id: "first", title: "First Sample" },
    { id: "second", title: "Second Sample" },
  ],
});

/** Where `ID`, printed there, is cited from `book`. */
const cited = (provenance: { page?: number; printedIn?: string }) => {
  const [release] = createCatalog([
    bundle({
      source: "core",
      date: "2031-01-01",
      entities: [entity(ID, { provenance })],
    }),
  ]).releases;
  return citationOf(release!.bundle.entities[0]!, book);
};

describe("citationOf", () => {
  it("[RULESET-013] cites the source that defines the entity", () => {
    expect(cited({ page: 12 })).toEqual({ title: "Core Sample", page: 12 });
  });

  it("[RULESET-013] cites the reprinted book that the entity is printed in", () => {
    expect(cited({ page: 34, printedIn: "second" })).toEqual({
      title: "Second Sample",
      page: 34,
    });
  });

  it("[RULESET-013] leaves out a page that the entity doesn't have", () => {
    expect(cited({})).toStrictEqual({ title: "Core Sample" });
    expect(cited({ printedIn: "first" })).toStrictEqual({
      title: "First Sample",
    });
  });

  it("[RULESET-013] cites nothing when the source doesn't reprint that book", () => {
    expect(cited({ page: 34, printedIn: "third" })).toBeUndefined();
  });

  it("[RULESET-013] cites an entity that an errata replaced from the source that owns it", () => {
    const provenance = { page: 34, printedIn: "second" };
    const catalog = createCatalog([
      bundle({
        source: "core",
        date: "2031-01-01",
        entities: [entity(ID, { provenance })],
      }),
      bundle({
        source: "fixes",
        date: "2032-01-01",
        kind: "SOURCE_KIND_ERRATA",
        amends: "core",
        overrides: [replace(ID, { provenance })],
      }),
    ]);
    const found: ResolvedEntity = foldReleases(
      catalog.releases,
      catalog.sources,
    ).entities.get(ID)!;
    const owner = found.history.findLast(({ op }) => op === "define")!.pin;
    const sources: Record<string, Source> = {
      core: book,
      fixes: create(SourceSchema, { id: "fixes", title: "Sample Fixes" }),
    };
    expect(found.entity.provenance?.sourceId).toBe("fixes");
    expect(citationOf(found.entity, sources[owner.sourceId]!)).toEqual({
      title: "Second Sample",
      page: 34,
    });
  });

  it.each([
    {
      change: "an errata patched",
      release: {
        kind: "SOURCE_KIND_ERRATA",
        amends: "core",
        overrides: [patch(ID, "name", { name: "Sample renamed" })],
      },
      expected: { title: "Second Sample", page: 34 },
    },
    {
      change: "a later book defines again",
      release: {
        revises: ["core"],
        entities: [entity(ID, { provenance: { page: 56 } })],
      },
      expected: { title: "Sample Later", page: 56 },
    },
  ])(
    "[RULESET-013] cites an entity that $change from the source that owns it",
    ({ release, expected }) => {
      const catalog = createCatalog([
        bundle({
          source: "core",
          date: "2031-01-01",
          entities: [
            entity(ID, { provenance: { page: 34, printedIn: "second" } }),
          ],
        }),
        bundle({ source: "later", date: "2032-01-01", ...release }),
      ]);
      const found = foldReleases(
        catalog.releases,
        catalog.sources,
      ).entities.get(ID)!;
      const owner = found.history.findLast(({ op }) => op === "define")!.pin;
      const sources: Record<string, Source> = {
        core: book,
        later: create(SourceSchema, { id: "later", title: "Sample Later" }),
      };
      expect(found.history).toHaveLength(2);
      expect(citationOf(found.entity, sources[owner.sourceId]!)).toEqual(
        expected,
      );
    },
  );
});
