import { type JsonObject, toJson } from "@bufbuild/protobuf";
import { ReleaseBundleSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog.ts";
import { foldReleases, type FoldResult } from "./fold.ts";
import { bundle, entity, patch, remove, replace } from "./testing.ts";
import type { Contribution } from "./types.ts";

const ID = "feat.a";
const feat = (level: number, extra: JsonObject = {}): JsonObject =>
  entity(ID, { feat: { level }, ...extra });
const leveled = (level: number): JsonObject => replace(ID, { feat: { level } });
const patchLevel = (level: number): JsonObject => patch(ID, "feat.level", { feat: { level } });

type Change = Partial<Parameters<typeof bundle>[0]>;

/** A catalog of one source with a release for each change, in January of 2031, 2032, … */
function catalogOf(...changes: Change[]) {
  return createCatalog(
    changes.map((c, i) => bundle({ source: "core", date: `${2031 + i}-01-01`, ...c })),
  );
}

const fold = (...changes: Change[]): FoldResult => foldReleases(catalogOf(...changes).releases);

const pin = (n: number) => ({ sourceId: "core", releaseDate: `${2030 + n}-01-01` });

function level(result: FoldResult, id = ID): number | undefined {
  const body = result.entities.get(id)?.entity.body;
  return body?.case === "feat" ? body.value.level : undefined;
}

const ops = (history: readonly Contribution[] | undefined) =>
  history?.map((c) => [c.op, c.pin.releaseDate.slice(0, 4)]);

describe("foldReleases state", () => {
  it("[RULESET-007] folds nothing to an empty state", () => {
    const result = foldReleases([]);
    expect(result.entities.size).toBe(0);
    expect(result.removed.size).toBe(0);
    expect(result.missingTargets).toEqual([]);
    expect(result.patches).toEqual([]);
  });

  it("[RULESET-007] lets a later entity with the same id replace the earlier one", () => {
    const result = fold({ entities: [feat(1, { name: "Old" })] }, { entities: [feat(2)] });
    expect(level(result)).toBe(2);
    expect(result.entities.get(ID)?.entity.name).toBe(`Sample ${ID}`);
  });

  it("[RULESET-007] swaps in the entity of a REPLACE", () => {
    const result = fold(
      { entities: [feat(1, { traits: [{ name: "a" }] })] },
      { overrides: [leveled(2)] },
    );
    expect(level(result)).toBe(2);
    expect(result.entities.get(ID)?.entity.traits).toEqual([]);
  });

  it("[RULESET-007] takes the target of a REMOVE out", () => {
    const result = fold({ entities: [feat(1), entity("feat.b")] }, { overrides: [remove(ID)] });
    expect([...result.entities.keys()]).toEqual(["feat.b"]);
    expect([...result.removed.keys()]).toEqual([ID]);
  });

  it("[RULESET-007] patches the current form, which a redefinition replaces", () => {
    const base = { entities: [feat(1, { name: "Old" })] };
    const patched = fold(base, { overrides: [patchLevel(2)] });
    expect(level(patched)).toBe(2);
    expect(patched.entities.get(ID)?.entity.name).toBe("Old");
    const redefined = fold(base, { overrides: [patchLevel(2)] }, { entities: [feat(3)] });
    expect(level(redefined)).toBe(3);
  });

  it("[RULESET-007] patches every path of the mask", () => {
    const mask = patch(ID, "name,feat.level,rarity", {
      name: "New",
      feat: { level: 2 },
      rarity: "RARITY_RARE",
    });
    const result = fold({ entities: [feat(1)] }, { overrides: [mask] });
    expect(toJson(EntitySchema, result.entities.get(ID)!.entity)).toEqual({
      ...feat(2, { name: "New", rarity: "RARITY_RARE" }),
      provenance: pin(1),
    });
  });

  it("[RULESET-007] applies an override in the bundle that defines its target", () => {
    const result = fold({ entities: [feat(1)], overrides: [patchLevel(2)] });
    expect(level(result)).toBe(2);
    expect(result.missingTargets).toEqual([]);
  });

  it("[RULESET-007] applies entities in id order, then overrides in target id order", () => {
    const ids = ["feat.c", "feat.a", "feat.b", "feat.D"];
    const result = fold({
      entities: ids.map((id) => entity(id)),
      overrides: ids.map((id) => patch(id, "name", { name: "New" })),
    });
    const sorted = ["feat.D", "feat.a", "feat.b", "feat.c"];
    expect([...result.entities.keys()]).toEqual(sorted);
    expect(result.patches.map((p) => p.targetId)).toEqual(sorted);
  });

  it("[RULESET-007] records the missing target of a REPLACE or PATCH and does not apply it", () => {
    const catalog = catalogOf(
      { entities: [feat(1)] },
      {
        overrides: [
          replace("feat.z"),
          patch("feat.y", "name", { name: "New" }),
          remove(ID),
          remove("feat.x"),
        ],
      },
      { overrides: [patchLevel(2)] },
    );
    const result = foldReleases(catalog.releases);
    expect(result.entities.size).toBe(0);
    expect([...result.removed.keys()]).toEqual([ID]);
    expect(result.patches).toEqual([]);
    expect(result.missingTargets).toEqual([
      { release: catalog.releases[1], targetId: "feat.y" },
      { release: catalog.releases[1], targetId: "feat.z" },
      { release: catalog.releases[2], targetId: ID },
    ]);
  });
});

describe("foldReleases history", () => {
  it("[RULESET-010] records each operation, with the provenance of the contributed entity", () => {
    const result = fold(
      { entities: [feat(1, { provenance: { page: 7 } })] },
      { overrides: [{ ...leveled(2), reason: "Reworked.", errataRef: "e-1" }] },
      {
        overrides: [
          {
            ...patch(ID, "provenance.page,feat.actionCost", { provenance: { page: 9 } }),
            reason: "Clarified.",
          },
        ],
      },
      { overrides: [patchLevel(3)] },
    );
    const { history } = result.entities.get(ID)!;
    expect(history.map((c) => ({ ...c, provenance: undefined }))).toEqual([
      { pin: pin(1), op: "define" },
      { pin: pin(2), op: "replace", reason: "Reworked.", errataRef: "e-1" },
      {
        pin: pin(3),
        op: "patch",
        paths: ["provenance.page", "feat.actionCost"],
        reason: "Clarified.",
      },
      { pin: pin(4), op: "patch", paths: ["feat.level"] },
    ]);
    expect(history.map((c) => c.provenance?.page)).toEqual([7, 0, 9, undefined]);
    expect(history.map((c) => c.provenance?.releaseDate)).toEqual([
      "2031-01-01",
      "2032-01-01",
      "",
      undefined,
    ]);
    expect(history.every((c) => !Object.values(c).includes(undefined))).toBe(true);
  });

  it("[RULESET-010] lists a removed entity with its last form and history", () => {
    const result = fold(
      { entities: [feat(1)] },
      { overrides: [patchLevel(2)] },
      { overrides: [{ ...remove(ID), reason: "Withdrawn.", errataRef: "e-2" }] },
    );
    const removed = result.removed.get(ID)!;
    expect(toJson(EntitySchema, removed.last)).toEqual({ ...feat(2), provenance: pin(1) });
    expect(ops(removed.history)).toEqual([
      ["define", "2031"],
      ["patch", "2032"],
      ["remove", "2033"],
    ]);
    expect(removed.history.at(-1)).toEqual({
      pin: pin(3),
      op: "remove",
      reason: "Withdrawn.",
      errataRef: "e-2",
    });
  });

  it("[RULESET-010] keeps one history through removal, redefinition and a patch", () => {
    const result = fold(
      { entities: [feat(1)] },
      { overrides: [remove(ID)] },
      { entities: [feat(3)] },
      { overrides: [patchLevel(4)] },
    );
    expect(result.removed.size).toBe(0);
    expect(level(result)).toBe(4);
    expect(ops(result.entities.get(ID)?.history)).toEqual([
      ["define", "2031"],
      ["remove", "2032"],
      ["define", "2033"],
      ["patch", "2034"],
    ]);
  });

  it("[RULESET-010] keeps the history of an entity that is redefined without removal", () => {
    const result = fold({ entities: [feat(1)] }, { entities: [feat(2)] });
    expect(ops(result.entities.get(ID)?.history)).toEqual([
      ["define", "2031"],
      ["define", "2032"],
    ]);
  });

  it("[RULESET-010] records the history before each patch as its base", () => {
    const catalog = catalogOf(
      { entities: [feat(1)] },
      { overrides: [patchLevel(2)] },
      { overrides: [patch(ID, "feat.actionCost", {})] },
    );
    const { patches } = foldReleases(catalog.releases);
    expect(patches.map((p) => [p.release.index, p.targetId, p.paths, ops(p.base)])).toEqual([
      [1, ID, ["feat.level"], [["define", "2031"]]],
      [
        2,
        ID,
        ["feat.actionCost"],
        [
          ["define", "2031"],
          ["patch", "2032"],
        ],
      ],
    ]);
  });
});

describe("foldReleases purity", () => {
  const changes: Change[] = [
    { entities: [feat(1, { traits: [{ name: "a" }], provenance: { page: 1 } })] },
    {
      overrides: [
        patch(ID, "traits,text", {
          traits: [{ name: "b" }],
          text: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "New." }],
        }),
      ],
    },
    { overrides: [patchLevel(3)] },
    { overrides: [remove(ID)] },
    { entities: [feat(4)] },
    { overrides: [patch(ID, "provenance", { provenance: { page: 5 } })] },
  ];

  it("[RULESET-011] leaves the catalog as it was", () => {
    const { releases } = catalogOf(...changes);
    const json = () => releases.map((r) => toJson(ReleaseBundleSchema, r.bundle));
    const before = json();
    const first = foldReleases(releases);
    expect(json()).toEqual(before);
    expect(foldReleases(releases)).toEqual(first);
  });

  it.each([2, 3, 6])(
    "[RULESET-011] shares no object of a patched entity with the catalog (%i releases)",
    (count) => {
      const releases = catalogOf(...changes).releases.slice(0, count);
      const objects = (v: unknown, seen = new Set<object>()): Set<object> => {
        if (typeof v === "object" && v !== null && !seen.has(v)) {
          seen.add(v);
          for (const child of Object.values(v)) objects(child, seen);
        }
        return seen;
      };
      const catalogObjects = objects(releases.map((r) => r.bundle));
      const { entity: patched } = foldReleases(releases).entities.get(ID)!;
      expect([...objects(patched)].filter((o) => catalogObjects.has(o))).toEqual([]);
    },
  );
});
