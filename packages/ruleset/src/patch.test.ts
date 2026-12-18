import { clone, fromJson, type JsonObject, toJson } from "@bufbuild/protobuf";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { OverrideSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/override_pb.js";
import { describe, expect, it } from "vitest";
import { applyPatch, pathsOverlap, toJsonPath } from "./patch.ts";
import { entity, patch } from "./testing.ts";

const ID = "feat.sample";
const tb = (markdown: string): JsonObject => ({
  origin: "TEXT_ORIGIN_ORIGINAL",
  markdown,
});
const term = (value: string): JsonObject => ({
  kind: "TERM_KIND_SELF_CONDITION",
  value,
});
const ALL = { items: [{ term: term("condition.a") }] };

/** Parses a PATCH override the way a bundle does, so paths are snake_case. */
function parsePatch(fieldMask: string, partial: JsonObject, id = ID) {
  const override = fromJson(OverrideSchema, patch(id, fieldMask, partial));
  return { partial: override.entity!, paths: override.fieldMask!.paths };
}

/** The JSON of `target` after a patch. */
function patched(
  target: JsonObject,
  fieldMask: string,
  partial: JsonObject,
  id = ID,
): unknown {
  const p = parsePatch(fieldMask, partial, id);
  return toJson(
    EntitySchema,
    applyPatch(fromJson(EntitySchema, target), p.partial, p.paths),
  );
}

describe("applyPatch", () => {
  const base: JsonObject = {
    id: ID,
    name: "Old",
    traits: [{ name: "a" }, { name: "b" }],
  };

  describe("setting", () => {
    it("[RULESET-008] copies only the masked paths", () => {
      expect(
        patched(
          entity(ID, { feat: { level: 1, frequency: tb("daily") } }),
          "feat.level",
          {
            name: "Ignored",
            feat: { level: 2, frequency: tb("ignored") },
          },
        ),
      ).toEqual(entity(ID, { feat: { level: 2, frequency: tb("daily") } }));
    });

    it("[RULESET-008] copies scalars, enums and an explicit zero", () => {
      const target = { ...base, rarity: "RARITY_COMMON", feat: { level: 3 } };
      expect(
        patched(target, "name,rarity,feat.level", {
          name: "New",
          rarity: "RARITY_RARE",
          feat: { level: 0 },
        }),
      ).toEqual({
        ...base,
        name: "New",
        rarity: "RARITY_RARE",
        feat: { level: 0 },
      });
    });

    it("[RULESET-008] copies lists wholesale", () => {
      expect(patched(base, "traits", { traits: [{ name: "c" }] })).toEqual({
        ...base,
        traits: [{ name: "c" }],
      });
    });

    it("[RULESET-008] copies messages wholesale, even empty ones", () => {
      const target = {
        ...base,
        feat: { actionCost: { kind: "ACTION_KIND_ACTIONS", actions: 1 } },
      };
      const actionCost = { kind: "ACTION_KIND_REACTION" };
      expect(
        patched(target, "feat.actionCost", { feat: { actionCost } }),
      ).toEqual({
        ...base,
        feat: { actionCost },
      });
      expect(
        patched(target, "feat.actionCost", { feat: { actionCost: {} } }),
      ).toEqual({
        ...base,
        feat: { actionCost: {} },
      });
    });

    it("[RULESET-008] sets a nested path under an existing parent", () => {
      expect(
        patched(
          {
            ...base,
            feat: {
              actionCost: {
                kind: "ACTION_KIND_RANGE",
                actions: 1,
                maxActions: 3,
              },
            },
          },
          "feat.actionCost.actions",
          { feat: { actionCost: { kind: "ACTION_KIND_ACTIONS", actions: 2 } } },
        ),
      ).toEqual({
        ...base,
        feat: {
          actionCost: { kind: "ACTION_KIND_RANGE", actions: 2, maxActions: 3 },
        },
      });
    });

    it.each([
      [
        "parent",
        { ...base, feat: { level: 1 } },
        { level: 1, actionCost: { actions: 2 } },
      ],
      ["grandparent", base, { actionCost: { actions: 2 } }],
    ])("[RULESET-008] creates a missing %s", (_which, target, feat) => {
      expect(
        patched(target, "feat.actionCost.actions", {
          feat: { actionCost: { kind: "ACTION_KIND_ACTIONS", actions: 2 } },
        }),
      ).toEqual({ ...base, feat });
    });

    it("[RULESET-008] follows multi-word field names", () => {
      const id = "class-feature.sample";
      expect(
        patched(
          entity(id, { classFeature: { classId: "class.a", level: 1 } }),
          "classFeature.level",
          { classFeature: { level: 5 } },
          id,
        ),
      ).toEqual(entity(id, { classFeature: { classId: "class.a", level: 5 } }));
    });
  });

  describe("clearing", () => {
    it("[RULESET-008] clears a masked path that the partial does not set", () => {
      const target = {
        ...base,
        feat: { level: 1, actionCost: { actions: 1 } },
      };
      expect(
        patched(target, "name,traits,feat.level,feat.actionCost", {}),
      ).toEqual({
        id: ID,
        feat: {},
      });
      expect(patched(target, "feat", {})).toEqual(base);
    });

    it("[RULESET-008] clears a list that the partial gives as empty", () => {
      expect(patched(base, "traits", { traits: [] })).toEqual({
        id: ID,
        name: "Old",
      });
    });

    it.each([{}, { feat: {} }, { feat: { actionCost: {} } }])(
      "[RULESET-008] creates no parents, even when the partial has them %j",
      (partial) => {
        expect(patched(base, "feat.actionCost.actions", partial)).toEqual(base);
        expect(
          patched(
            { ...base, feat: { level: 1 } },
            "feat.actionCost.actions",
            partial,
          ),
        ).toEqual({ ...base, feat: { level: 1 } });
      },
    );
  });

  describe("oneofs", () => {
    const withPrerequisites = (prerequisites: JsonObject): JsonObject => ({
      ...base,
      feat: { prerequisites },
    });
    const B = { term: term("condition.b") };

    it.each([
      ["a member clears its siblings", "term", { all: ALL }, B, B],
      [
        "a path below a member clears its siblings",
        "term.value",
        { all: ALL },
        B,
        { term: { value: "condition.b" } },
      ],
      [
        "a path below the active member keeps the rest of it",
        "term.value",
        { term: term("condition.a") },
        B,
        B,
      ],
      [
        "a path through nested oneofs clears siblings at each level",
        "not.term.value",
        { not: { all: ALL } },
        { not: B },
        { not: { term: { value: "condition.b" } } },
      ],
      [
        "a nested predicate member clears only its own siblings",
        "not.term",
        { not: { all: ALL } },
        { not: B },
        { not: B },
      ],
    ])("[RULESET-008] setting %s", (_title, path, before, given, after) => {
      expect(
        patched(withPrerequisites(before), `feat.prerequisites.${path}`, {
          feat: { prerequisites: given },
        }),
      ).toEqual(withPrerequisites(after));
    });

    it.each([
      ["the active member", "all", { all: ALL }, {}],
      ["an inactive member", "term", { all: ALL }, { all: ALL }],
      [
        "a path below an inactive member",
        "term.value",
        { all: ALL },
        { all: ALL },
      ],
      [
        "a nested inactive member",
        "not.term",
        { not: { all: ALL } },
        { not: { all: ALL } },
      ],
    ])("[RULESET-008] clearing %s", (_title, path, before, after) => {
      expect(
        patched(withPrerequisites(before), `feat.prerequisites.${path}`, {}),
      ).toEqual(withPrerequisites(after));
    });

    it.each(["all,term", "term,all"])(
      "[RULESET-008] a mask of %s leaves the member that is set",
      (members) => {
        const mask = members
          .split(",")
          .map((m) => `feat.prerequisites.${m}`)
          .join(",");
        expect(
          patched(withPrerequisites({ all: ALL }), mask, {
            feat: { prerequisites: B },
          }),
        ).toEqual(withPrerequisites(B));
      },
    );

    it("[RULESET-008] members of an Expr are oneof siblings", () => {
      const compare = (lhs: JsonObject): JsonObject =>
        withPrerequisites({
          compare: { lhs, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
        });
      expect(
        patched(
          compare({ constant: 3 }),
          "feat.prerequisites.compare.lhs.ref.kind",
          compare({ ref: { kind: "REF_KIND_LEVEL" } }),
        ),
      ).toEqual(compare({ ref: { kind: "REF_KIND_LEVEL" } }));
      expect(
        patched(
          compare({ constant: 3 }),
          "feat.prerequisites.compare.lhs.constant",
          compare({ constant: 0 }),
        ),
      ).toEqual(compare({ constant: 0 }));
    });
  });

  describe("mask order", () => {
    it.each([
      "feat,feat.level,feat.actionCost.actions",
      "feat.actionCost.actions,feat.level,feat",
      "feat,feat",
    ])(
      "[RULESET-008] overlapping paths give the same result in either order %j",
      (mask) => {
        const partial = {
          feat: { level: 2, actionCost: { kind: "ACTION_KIND_ACTIONS" } },
        };
        const target = { ...base, feat: { level: 1, frequency: tb("daily") } };
        expect(patched(target, mask, partial)).toEqual({ ...base, ...partial });
      },
    );

    it("[RULESET-008] clearing a path and then its parent clears the parent", () => {
      const target = { ...base, feat: { level: 1 } };
      expect(patched(target, "feat.level,feat", {})).toEqual(base);
      expect(patched(target, "feat,feat.level", {})).toEqual(base);
    });

    it("[RULESET-008] clearing another body member keeps the body", () => {
      const target = { ...base, feat: { level: 1 } };
      expect(
        patched(target, "feat.level,spell", { feat: { level: 2 } }),
      ).toEqual({
        ...base,
        feat: { level: 2 },
      });
    });
  });

  it.each(["", "nope", "feat.actionCost", "traits.name", "name.x", "feat."])(
    "[RULESET-008] rejects a path that is not a snake_case Entity path %j",
    (path) => {
      const e = fromJson(EntitySchema, base);
      expect(() => applyPatch(e, e, [path]), path).toThrow(RangeError);
    },
  );

  describe("isolation", () => {
    const target = fromJson(
      EntitySchema,
      entity(ID, {
        traits: [{ name: "a" }],
        feat: { prerequisites: { all: ALL }, actionCost: { actions: 1 } },
      }),
    );
    const { partial, paths } = parsePatch(
      "effects,feat.actionCost,feat.actionCost.actions,feat.prerequisites.term",
      {
        effects: [
          {
            activation: "ACTIVATION_PASSIVE",
            note: {
              text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Original." },
            },
          },
        ],
        feat: {
          actionCost: { kind: "ACTION_KIND_ACTIONS", actions: 2 },
          prerequisites: { term: term("condition.b") },
        },
      },
    );
    const json = () => [
      toJson(EntitySchema, target),
      toJson(EntitySchema, partial),
    ];

    it("[RULESET-011] leaves the target, the partial and the paths as they were", () => {
      const before = [
        clone(EntitySchema, target),
        clone(EntitySchema, partial),
        [...paths],
      ];
      applyPatch(target, partial, paths);
      expect([target, partial, paths]).toEqual(before);
    });

    it("[RULESET-011] shares no object with the target or the partial", () => {
      const objects = (v: unknown, seen = new Set<object>()): Set<object> => {
        if (typeof v === "object" && v !== null && !seen.has(v)) {
          seen.add(v);
          for (const child of Object.values(v)) objects(child, seen);
        }
        return seen;
      };
      const inputs = new Set([...objects(target), ...objects(partial)]);
      const result = objects(applyPatch(target, partial, paths));
      expect([...result].filter((o) => inputs.has(o))).toEqual([]);
    });

    it("[RULESET-011] is not affected by changes to its result", () => {
      const before = json();
      const result = applyPatch(target, partial, paths);
      if (result.body.case !== "feat") throw new Error("expected a feat");
      result.body.value.actionCost!.actions = 9;
      result.traits.length = 0;
      result.text[0]!.markdown = "Changed.";
      result.effects.pop();
      expect(json()).toEqual(before);
    });
  });
});

describe("toJsonPath", () => {
  it.each([
    ["name", "name"],
    ["class_feature.level", "classFeature.level"],
    ["feat.action_cost.max_actions", "feat.actionCost.maxActions"],
  ])("[RULESET-010] gives %s as %s", (path, json) => {
    expect(toJsonPath(path)).toBe(json);
  });

  it.each(["", "nope", "feat.nope", "name.x", "traits.name", "classFeature"])(
    "[RULESET-010] throws a RangeError for a path that is not on Entity %j",
    (path) => {
      expect(() => toJsonPath(path), path).toThrow(RangeError);
    },
  );
});

describe("pathsOverlap", () => {
  it.each([
    ["equal paths", "feat.level", "feat.level", true],
    ["an ancestor", "feat", "feat.actionCost.actions", true],
    ["siblings", "feat.level", "feat.category", false],
    ["a common string prefix", "feat.level", "feat.levels", false],
    [
      "a common field-name prefix",
      "feat.prerequisites",
      "feat.prerequisitesText",
      false,
    ],
    ["different top-level fields", "name", "feat.level", false],
    [
      "oneof members",
      "feat.prerequisites.all",
      "feat.prerequisites.term",
      true,
    ],
    [
      "below oneof members",
      "feat.prerequisites.all.items",
      "feat.prerequisites.term.value",
      true,
    ],
    [
      "nested oneof members",
      "feat.prerequisites.not.all",
      "feat.prerequisites.not.term",
      true,
    ],
    [
      "siblings inside one member",
      "feat.prerequisites.term.kind",
      "feat.prerequisites.term.value",
      false,
    ],
    [
      "siblings above a oneof",
      "feat.prerequisites.all",
      "feat.actionCost",
      false,
    ],
    [
      "members of different oneofs",
      "feat.prerequisites.compare.lhs.ref",
      "feat.prerequisites.compare.rhs.op",
      false,
    ],
    [
      "Expr members",
      "feat.prerequisites.compare.lhs.ref",
      "feat.prerequisites.compare.lhs.constant",
      true,
    ],
    ["multi-word body members", "classFeature.level", "feat.level", true],
    ["a body member and a common field", "classFeature", "provenance", false],
  ])("[RULESET-010] %s", (_title, a, b, overlap) => {
    expect(pathsOverlap(a, b)).toBe(overlap);
    expect(pathsOverlap(b, a)).toBe(overlap);
  });
});
