import { fromJson } from "@bufbuild/protobuf";
import { ReleaseBundleSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { OverrideOp } from "@goodmustache/sf2e-schema/ts/sf2e/v1/override_pb.js";
import { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import schemaPackage from "@goodmustache/sf2e-schema/package.json" with { type: "json" };
import { describe, expect, it } from "vitest";
import { bundle, entity, patch, remove, replace } from "./testing.ts";

const BODIES = EntitySchema.oneofs[0]!.fields;
const DATE = "2030-01-01";

describe("entity", () => {
  it("covers every body kind", () => {
    expect(BODIES).toHaveLength(23);
  });

  it.each(
    BODIES.map((f) => [f.name.replaceAll("_", "-"), f.localName] as const),
  )("builds a whole %s", (prefix, member) => {
    const id = `${prefix}.sample`;
    const parsed = fromJson(
      ReleaseBundleSchema,
      bundle({ source: "core", date: DATE, entities: [entity(id)] }),
    );
    const built = parsed.entities[0]!;
    expect(built.id).toBe(id);
    expect(built.name).not.toBe("");
    expect(built.text).toHaveLength(1);
    expect(built.provenance).toMatchObject({
      sourceId: "core",
      releaseDate: DATE,
    });
    expect(built.body.case).toBe(member);
  });

  it("keeps the required body fields next to the given ones", () => {
    expect(
      entity("feat.sample", { name: "Sample", feat: { level: 3 } }),
    ).toMatchObject({
      name: "Sample",
      feat: { category: "FEAT_CATEGORY_GENERAL", level: 3 },
    });
  });

  it("uses a body given under another member instead of the prefix's", () => {
    const built = entity("feat.sample", { language: {} });
    expect(built).toHaveProperty("language");
    expect(built).not.toHaveProperty("feat");
  });

  it("omits the body for an unknown prefix", () => {
    const built = entity("widget.sample");
    expect(BODIES.filter((f) => f.jsonName in built)).toEqual([]);
  });
});

describe("bundle", () => {
  it("fills the source, release and superseded releases", () => {
    const parsed = fromJson(
      ReleaseBundleSchema,
      bundle({
        source: "fixes",
        date: DATE,
        kind: "SOURCE_KIND_ERRATA",
        supersedes: ["core@2029-01-01"],
      }),
    );
    expect(parsed.schemaVersion).toBe(schemaPackage.version);
    expect(parsed.source).toMatchObject({
      id: "fixes",
      kind: SourceKind.ERRATA,
    });
    expect(parsed.release).toMatchObject({
      sourceId: "fixes",
      releaseDate: DATE,
    });
    expect(parsed.release!.supersedes).toMatchObject([
      { sourceId: "core", releaseDate: "2029-01-01" },
    ]);
  });

  it("declares the schema version it is given", () => {
    const given = bundle({
      source: "core",
      date: DATE,
      schemaVersion: "0.5.0",
    });
    expect(fromJson(ReleaseBundleSchema, given).schemaVersion).toBe("0.5.0");
  });

  it("makes a rulebook with no content by default", () => {
    const parsed = fromJson(
      ReleaseBundleSchema,
      bundle({ source: "core", date: DATE }),
    );
    expect(parsed.source!.kind).toBe(SourceKind.RULEBOOK);
    expect(parsed.entities).toEqual([]);
    expect(parsed.overrides).toEqual([]);
  });

  it("keeps given provenance fields and leaves its inputs unchanged", () => {
    const sample = entity("feat.sample", { provenance: { page: 7 } });
    const before = copy(sample);
    const built = bundle({ source: "core", date: DATE, entities: [sample] });
    expect(built["entities"]).toMatchObject([
      { provenance: { sourceId: "core", releaseDate: DATE, page: 7 } },
    ]);
    expect(sample).toEqual(before);
  });

  it("carries replace, patch and remove overrides", () => {
    const parsed = fromJson(
      ReleaseBundleSchema,
      bundle({
        source: "fixes",
        date: DATE,
        overrides: [
          replace("feat.a", { name: "New A" }),
          patch("feat.b", "feat.level,name", {
            name: "New B",
            feat: { level: 2 },
          }),
          remove("feat.c"),
        ],
      }),
    );
    const [replaced, patched, removed] = parsed.overrides;
    expect(replaced).toMatchObject({
      targetId: "feat.a",
      op: OverrideOp.REPLACE,
      entity: {
        id: "feat.a",
        name: "New A",
        provenance: { sourceId: "fixes", releaseDate: DATE },
      },
    });
    expect(patched).toMatchObject({
      targetId: "feat.b",
      op: OverrideOp.PATCH,
      entity: { id: "feat.b", name: "New B" },
      fieldMask: { paths: ["feat.level", "name"] },
    });
    expect(patched!.entity!.provenance).toBeUndefined();
    expect(removed).toMatchObject({
      targetId: "feat.c",
      op: OverrideOp.REMOVE,
    });
    expect(removed!.entity).toBeUndefined();
    expect(removed!.fieldMask).toBeUndefined();
  });
});

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
