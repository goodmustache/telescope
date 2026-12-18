import { type JsonObject, toJson } from "@bufbuild/protobuf";
import { ReleaseBundleSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog.ts";
import { foldReleases, type FoldResult } from "./fold.ts";
import { bundle, entity, patch, remove, replace } from "./testing.ts";
import { type Contribution, pinKey } from "./types.ts";

const ID = "feat.a";
const feat = (level: number, extra: JsonObject = {}): JsonObject =>
  entity(ID, { feat: { level }, ...extra });
const leveled = (level: number): JsonObject => replace(ID, { feat: { level } });
const patchLevel = (level: number): JsonObject =>
  patch(ID, "feat.level", { feat: { level } });

type Change = Partial<Parameters<typeof bundle>[0]>;

/** A catalog of one source with a release for each change, in January of 2031, 2032, … */
function catalogOf(...changes: Change[]) {
  return createCatalog(
    changes.map((c, i) =>
      bundle({ source: "core", date: `${2031 + i}-01-01`, ...c }),
    ),
  );
}

function fold(...changes: Change[]): FoldResult {
  const { releases, sources } = catalogOf(...changes);
  return foldReleases(releases, sources);
}

const pin = (n: number) => ({
  sourceId: "core",
  releaseDate: `${2030 + n}-01-01`,
});

function level(result: FoldResult, id = ID): number | undefined {
  const body = result.entities.get(id)?.entity.body;
  return body?.case === "feat" ? body.value.level : undefined;
}

const ops = (history: readonly Contribution[] | undefined) =>
  history?.map((c) => [c.op, c.pin.releaseDate.slice(0, 4)]);

describe("foldReleases state", () => {
  it("[RULESET-007] folds nothing to an empty state", () => {
    const result = foldReleases([], new Map());
    expect(result.entities.size).toBe(0);
    expect(result.removed.size).toBe(0);
    expect(result.missingTargets).toEqual([]);
    expect(result.patches).toEqual([]);
    expect(result.collisions).toEqual([]);
    expect(result.outOfScope).toEqual([]);
  });

  it("[RULESET-007] lets a later release of the owner's source redefine the entity", () => {
    const result = fold(
      { entities: [feat(1, { name: "Old" })] },
      { entities: [feat(2)] },
    );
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
    const result = fold(
      { entities: [feat(1), entity("feat.b")] },
      { overrides: [remove(ID)] },
    );
    expect([...result.entities.keys()]).toEqual(["feat.b"]);
    expect([...result.removed.keys()]).toEqual([ID]);
  });

  it("[RULESET-007] patches the current form, which a redefinition replaces", () => {
    const base = { entities: [feat(1, { name: "Old" })] };
    const patched = fold(base, { overrides: [patchLevel(2)] });
    expect(level(patched)).toBe(2);
    expect(patched.entities.get(ID)?.entity.name).toBe("Old");
    const redefined = fold(
      base,
      { overrides: [patchLevel(2)] },
      { entities: [feat(3)] },
    );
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
    const result = foldReleases(catalog.releases, catalog.sources);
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
            ...patch(ID, "provenance.page,feat.actionCost", {
              provenance: { page: 9 },
            }),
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
    expect(history.map((c) => c.provenance?.page)).toEqual([
      7,
      0,
      9,
      undefined,
    ]);
    expect(history.map((c) => c.provenance?.releaseDate)).toEqual([
      "2031-01-01",
      "2032-01-01",
      "",
      undefined,
    ]);
    expect(history.every((c) => !Object.values(c).includes(undefined))).toBe(
      true,
    );
  });

  it("[RULESET-010] lists a removed entity with its last form and history", () => {
    const result = fold(
      { entities: [feat(1)] },
      { overrides: [patchLevel(2)] },
      {
        overrides: [{ ...remove(ID), reason: "Withdrawn.", errataRef: "e-2" }],
      },
    );
    const removed = result.removed.get(ID)!;
    expect(toJson(EntitySchema, removed.last)).toEqual({
      ...feat(2),
      provenance: pin(1),
    });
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
    const { patches } = foldReleases(catalog.releases, catalog.sources);
    expect(
      patches.map((p) => [p.release.index, p.targetId, p.paths, ops(p.base)]),
    ).toEqual([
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
    {
      entities: [feat(1, { traits: [{ name: "a" }], provenance: { page: 1 } })],
    },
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
    const { releases, sources } = catalogOf(...changes);
    const json = () =>
      releases.map((r) => toJson(ReleaseBundleSchema, r.bundle));
    const before = json();
    const first = foldReleases(releases, sources);
    expect(json()).toEqual(before);
    expect(foldReleases(releases, sources)).toEqual(first);
  });

  it.each([2, 3, 6])(
    "[RULESET-011] shares no object of a patched entity with the catalog (%i releases)",
    (count) => {
      const catalog = catalogOf(...changes);
      const releases = catalog.releases.slice(0, count);
      const objects = (v: unknown, seen = new Set<object>()): Set<object> => {
        if (typeof v === "object" && v !== null && !seen.has(v)) {
          seen.add(v);
          for (const child of Object.values(v)) objects(child, seen);
        }
        return seen;
      };
      const catalogObjects = objects(releases.map((r) => r.bundle));
      const { entity: patched } = foldReleases(
        releases,
        catalog.sources,
      ).entities.get(ID)!;
      expect(
        [...objects(patched)].filter((o) => catalogObjects.has(o)),
      ).toEqual([]);
    },
  );
});

/** A release of `sourceId@releaseDate`. */
function at(key: string, change: Change = {}): JsonObject {
  const [source = "", date = ""] = key.split("@");
  return bundle({ source, date, ...change });
}

const errata = (key: string, amends: string, change: Change = {}): JsonObject =>
  at(key, { kind: "SOURCE_KIND_ERRATA", amends, ...change });

/** The fold of every release of a catalog of `bundles`. */
function foldAll(...bundles: JsonObject[]) {
  const catalog = createCatalog(bundles);
  const result = foldReleases(catalog.releases, catalog.sources);
  const key = (k: string) => catalog.byKey.get(k)!;
  const collisions = result.collisions.map((c) => [
    c.release.key,
    c.entityId,
    c.other.key,
  ]);
  const outOfScope = result.outOfScope.map((o) => [o.release.key, o.targetId]);
  return { catalog, result, key, collisions, outOfScope };
}

describe("foldReleases ownership", () => {
  it("[RULESET-007] a same-source later define replaces, and a later define from an unrelated source does not", () => {
    const same = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("a@2032-01-01", { entities: [feat(2)] }),
    );
    expect(level(same.result)).toBe(2);
    expect(same.collisions).toEqual([]);
    const other = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("b@2032-01-01", { entities: [feat(2)] }),
    );
    expect(level(other.result)).toBe(1);
    expect(other.collisions).toEqual([["b@2032-01-01", ID, "a@2031-01-01"]]);
  });

  it("[RULESET-007] a revising define replaces transitively", () => {
    const direct = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("b@2032-01-01", { revises: ["a"], entities: [feat(2)] }),
    );
    expect(level(direct.result)).toBe(2);
    expect(direct.collisions).toEqual([]);
    // Self and unknown ids are skipped.
    const transitive = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("b@2032-01-01", { revises: ["a"] }),
      at("c@2033-01-01", {
        revises: ["c", "missing", "b"],
        entities: [feat(3)],
      }),
    );
    expect(level(transitive.result)).toBe(3);
    expect(transitive.collisions).toEqual([]);
    // A cycle that does not reach the owner still collides.
    const cycle = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("x@2032-01-01", { revises: ["y"], entities: [feat(2)] }),
      at("y@2032-01-01", { revises: ["x"] }),
    );
    expect(level(cycle.result)).toBe(1);
    expect(cycle.collisions).toEqual([["x@2032-01-01", ID, "a@2031-01-01"]]);
  });

  it("[RULESET-007] an unrelated define is a collision; the entity stays; otherPin is the owner's latest defining pin", () => {
    const { result, collisions, key } = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("a@2032-01-01", { entities: [feat(2)] }),
      at("b@2033-01-01", { entities: [feat(3)] }),
    );
    expect(level(result)).toBe(2);
    expect(collisions).toEqual([["b@2033-01-01", ID, "a@2032-01-01"]]);
    expect(result.collisions[0]?.other).toBe(key("a@2032-01-01"));
    expect(result.collisions[0]?.release).toBe(key("b@2033-01-01"));
  });

  it("[RULESET-007] a printing of a revised book after the remaster collides", () => {
    const { result, collisions } = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("r@2032-01-01", { revises: ["a"], entities: [feat(2)] }),
      at("a@2033-01-01", { entities: [feat(3)] }),
    );
    expect(level(result)).toBe(2);
    expect(collisions).toEqual([["a@2033-01-01", ID, "r@2032-01-01"]]);
  });

  it("[RULESET-007] a removed entity keeps its owner", () => {
    const removed = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("a@2032-01-01", { overrides: [remove(ID)] }),
      at("b@2033-01-01", { entities: [feat(3)] }),
    );
    expect(removed.result.entities.has(ID)).toBe(false);
    expect([...removed.result.removed.keys()]).toEqual([ID]);
    expect(removed.collisions).toEqual([["b@2033-01-01", ID, "a@2031-01-01"]]);
    const redefined = foldAll(
      at("a@2031-01-01", { entities: [feat(1)] }),
      at("a@2032-01-01", { overrides: [remove(ID)] }),
      at("a@2033-01-01", { entities: [feat(3)] }),
    );
    expect(level(redefined.result)).toBe(3);
    expect(redefined.result.removed.size).toBe(0);
  });

  it("[RULESET-007] override scope: own, amended, revised transitively apply; FAQ then errata both apply; errata of a revised source is a scope gap", () => {
    const base = at("a@2031-01-01", { entities: [feat(1)] });
    const own = foldAll(
      base,
      at("a@2032-01-01", { overrides: [patchLevel(2)] }),
    );
    expect([level(own.result), own.outOfScope]).toEqual([2, []]);
    const amended = foldAll(
      base,
      errata("e@2032-01-01", "a", { overrides: [patchLevel(2)] }),
    );
    expect([level(amended.result), amended.outOfScope]).toEqual([2, []]);
    const revised = foldAll(
      base,
      at("b@2032-01-01", { revises: ["a"] }),
      at("c@2033-01-01", { revises: ["b"], overrides: [patchLevel(3)] }),
    );
    expect([level(revised.result), revised.outOfScope]).toEqual([3, []]);
    const both = foldAll(
      base,
      at("f@2032-01-01", {
        kind: "SOURCE_KIND_FAQ",
        amends: "a",
        overrides: [patch(ID, "name", { name: "Clarified" })],
      }),
      errata("e@2033-01-01", "a", { overrides: [patchLevel(3)] }),
    );
    expect(level(both.result)).toBe(3);
    expect(both.result.entities.get(ID)?.entity.name).toBe("Clarified");
    expect(both.outOfScope).toEqual([]);
    const remastered = foldAll(
      base,
      at("r@2032-01-01", { revises: ["a"], entities: [feat(2)] }),
      errata("e@2033-01-01", "a", { overrides: [patchLevel(5)] }),
    );
    expect(level(remastered.result)).toBe(2);
    expect(remastered.result.patches).toEqual([]);
    expect(remastered.outOfScope).toEqual([["e@2033-01-01", ID]]);
    const unrelated = foldAll(
      base,
      at("b@2032-01-01", { overrides: [leveled(2), remove("feat.z")] }),
    );
    expect(level(unrelated.result)).toBe(1);
    expect(unrelated.outOfScope).toEqual([["b@2032-01-01", ID]]);
    const removal = foldAll(
      base,
      at("b@2032-01-01", { overrides: [remove(ID)] }),
    );
    expect([level(removal.result), removal.outOfScope]).toEqual([
      1,
      [["b@2032-01-01", ID]],
    ]);
  });

  it("[RULESET-010] a revising define continues history, and a colliding define adds nothing to it", () => {
    const base = at("a@2031-01-01", { entities: [feat(1)] });
    const revised = foldAll(
      base,
      at("r@2032-01-01", { revises: ["a"], entities: [feat(2)] }),
    );
    expect(
      revised.result.entities
        .get(ID)
        ?.history.map((c) => [c.op, pinKey(c.pin)]),
    ).toEqual([
      ["define", "a@2031-01-01"],
      ["define", "r@2032-01-01"],
    ]);
    const collided = foldAll(base, at("b@2032-01-01", { entities: [feat(2)] }));
    expect(
      collided.result.entities
        .get(ID)
        ?.history.map((c) => [c.op, pinKey(c.pin)]),
    ).toEqual([["define", "a@2031-01-01"]]);
  });
});
