import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog.ts";
import { foldReleases } from "./fold.ts";
import { valueOrigin } from "./origin.ts";
import { bundle, entity, patch, remove, replace } from "./testing.ts";
import type { ResolvedEntity } from "./types.ts";

const ID = "feat.a";
const has = (value: string): JsonObject => ({
  term: { kind: "TERM_KIND_HAS_ENTITY", value },
});

type Change = Partial<Parameters<typeof bundle>[0]>;

/** `ID` resolved from one release for each change, in January of 2031, 2032, … */
function resolved(...changes: Change[]): ResolvedEntity {
  const catalog = createCatalog(
    changes.map((c, i) =>
      bundle({ source: "core", date: `${2031 + i}-01-01`, ...c }),
    ),
  );
  return foldReleases(catalog.releases, catalog.sources).entities.get(ID)!;
}

const origin = (entry: ResolvedEntity, path: string): string => {
  const { op, pin } = valueOrigin(entry, path);
  return `${op} ${pin.releaseDate.slice(0, 4)}`;
};

const defined: Change = { entities: [entity(ID, { feat: { level: 1 } })] };

/** `ID` defined in 2031, then patched in 2032 with `fieldMask` (paths cleared). */
const patched = (fieldMask: string): ResolvedEntity =>
  resolved(defined, { overrides: [patch(ID, fieldMask, {})] });

describe("valueOrigin", () => {
  it("[RULESET-010] gives the newest define or replace for unpatched paths", () => {
    expect(origin(resolved(defined), "feat.level")).toBe("define 2031");
    expect(origin(resolved(defined), "id")).toBe("define 2031");
    expect(origin(resolved(defined, defined), "feat.level")).toBe(
      "define 2032",
    );
    expect(
      origin(resolved(defined, { overrides: [replace(ID)] }), "name"),
    ).toBe("replace 2032");
    expect(origin(patched("feat.level"), "name")).toBe("define 2031");
  });

  it.each([
    ["an equal path", "feat.level", "feat.level", "patch"],
    [
      "a path inside the patched one",
      "feat.actionCost",
      "feat.actionCost.actions",
      "patch",
    ],
    [
      "a path containing the patched one",
      "feat.actionCost.actions",
      "feat",
      "patch",
    ],
    ["a sibling", "feat.level", "feat.category", "define"],
    [
      "a common string prefix",
      "feat.prerequisites",
      "feat.prerequisitesText",
      "define",
    ],
    [
      "another oneof member",
      "feat.prerequisites.term",
      "feat.prerequisites.all",
      "patch",
    ],
    [
      "below another oneof member",
      "feat.prerequisites.term.value",
      "feat.prerequisites.all.items",
      "patch",
    ],
    ["any path of the mask", "name,feat.level,rarity", "feat.level", "patch"],
    [
      "a multi-word path",
      "feat.actionCost.maxActions",
      "feat.actionCost.maxActions",
      "patch",
    ],
  ])("[RULESET-010] decides for %s", (_title, mask, path, op) => {
    expect(origin(patched(mask), path)).toBe(
      op === "patch" ? "patch 2032" : "define 2031",
    );
  });

  it("[RULESET-010] gives the newest of several patches", () => {
    const entry = resolved(
      defined,
      {
        overrides: [
          patch(ID, "feat.prerequisites", {
            feat: { prerequisites: has("feat.b") },
          }),
        ],
      },
      { overrides: [patch(ID, "feat.prerequisites.all", {})] },
      { overrides: [patch(ID, "name", { name: "New" })] },
    );
    expect(origin(entry, "feat.prerequisites.term.kind")).toBe("patch 2033");
    expect(origin(entry, "feat.prerequisites")).toBe("patch 2033");
    expect(origin(entry, "name")).toBe("patch 2034");
    expect(origin(entry, "rarity")).toBe("define 2031");
  });

  it("[RULESET-010] does not look past a later redefinition", () => {
    const entry = resolved(
      defined,
      { overrides: [patch(ID, "name", { name: "New" })] },
      { overrides: [remove(ID)] },
      defined,
    );
    expect(origin(entry, "name")).toBe("define 2034");
  });

  it("[RULESET-010] returns the contribution in the history", () => {
    const entry = patched("feat.level");
    expect(valueOrigin(entry, "feat.level")).toBe(entry.history[1]);
  });

  it("[RULESET-010] gives the patch that cleared the body", () => {
    const entry = patched("feat");
    expect(entry.entity.body.case).toBeUndefined();
    expect(origin(entry, "feat.level")).toBe("patch 2032");
  });

  it.each([
    ["an empty path", ""],
    ["an unknown field", "nope"],
    ["an unknown nested field", "feat.nope"],
    ["an inherited property", "constructor"],
    ["an empty segment", "feat..level"],
    ["a snake_case path", "feat.action_cost"],
    ["a path below a scalar", "feat.level.x"],
    ["a path below a list", "traits.name"],
    ["a list index", "traits.0"],
    ["another body member", "item"],
    ["a path in another body member", "spell.rank"],
  ])("[RULESET-010] throws a RangeError for %s", (_title, path) => {
    const entry = patched("feat");
    expect(() => valueOrigin(entry, path)).toThrow(RangeError);
    expect(() => valueOrigin(resolved(defined), path)).toThrow(RangeError);
  });
});
