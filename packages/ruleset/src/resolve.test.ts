import { type JsonObject, toJson } from "@bufbuild/protobuf";
import { ReleaseBundleSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog.ts";
import { resolveRuleset } from "./resolve.ts";
import { chooseReleases, completeSelection } from "./select.ts";
import { bundle, entity, patch, remove, replace } from "./testing.ts";
import {
  type Gap,
  pinKey,
  type ReleasePin,
  type Ruleset,
  SelectionError,
} from "./types.ts";

type Change = Omit<Parameters<typeof bundle>[0], "source" | "date">;

function pinOf(key: string): ReleasePin {
  const [sourceId = "", releaseDate = ""] = key.split("@");
  return { sourceId, releaseDate };
}

/** The bundle of `sourceId@releaseDate`. */
function release(key: string, change: Change = {}): JsonObject {
  const { sourceId, releaseDate } = pinOf(key);
  return bundle({ source: sourceId, date: releaseDate, ...change });
}

/** Relation fields of an errata that amends `target`. */
const amending = (target: string): Change => ({
  kind: "SOURCE_KIND_ERRATA",
  amends: target,
});

/** An entity that refers to `ids`. */
const referring = (id: string, ...ids: string[]): JsonObject =>
  entity(id, {
    effects: ids.map((entityId) => ({ grantEntity: { entityId } })),
  });

const resolve = (bundles: JsonObject[], ...pins: string[]): Ruleset =>
  resolveRuleset(createCatalog(bundles), pins.map(pinOf));

const describeGap = (g: Gap) =>
  (g.kind === "relation"
    ? [g.kind, g.sourceId, g.relation]
    : [
        g.kind,
        pinKey(g.pin),
        g.entityId,
        g.referrerId,
        g.otherPin && pinKey(g.otherPin),
      ]
  )
    .filter((s) => s !== undefined)
    .join(" ");

const gaps = (bundles: JsonObject[], ...pins: string[]) =>
  resolve(bundles, ...pins).gaps.map(describeGap);

/** Everything in a ruleset, as plain data. */
function plain(ruleset: Ruleset): unknown {
  return {
    selection: ruleset.selection,
    releases: ruleset.releases.map((r) => toJson(ReleaseBundleSchema, r)),
    entities: [...ruleset.entities].map(([id, e]) => [
      id,
      toJson(EntitySchema, e.entity),
      e.history,
    ]),
    removed: [...ruleset.removed].map(([id, e]) => [
      id,
      toJson(EntitySchema, e.last),
      e.history,
    ]),
    gaps: ruleset.gaps,
  };
}

describe("resolveRuleset", () => {
  it("[RULESET-006] completes its pins, then folds them", () => {
    const bundles = [
      release("core@2031-01-01", { entities: [entity("feat.a")] }),
      release("errata@2032-01-01", {
        ...amending("core"),
        overrides: [patch("feat.a", "name", { name: "New" })],
      }),
      release("unused@2033-01-01"),
    ];
    const catalog = createCatalog(bundles);
    const ruleset = resolveRuleset(catalog, [pinOf("errata@2032-01-01")]);
    expect(ruleset.selection).toEqual(
      completeSelection(catalog, [pinOf("errata@2032-01-01")]),
    );
    expect(ruleset.selection.added).toHaveLength(1);
    expect(ruleset.releases).toEqual(
      catalog.releases.slice(0, 2).map((r) => r.bundle),
    );
    expect(ruleset.entities.get("feat.a")?.entity.name).toBe("New");
    expect(ruleset.gaps).toEqual([]);
  });

  it.each([resolve([]), resolve([release("core@2031-01-01")])])(
    "[RULESET-006] resolves no pins, or an empty catalog, to an empty ruleset %j",
    (ruleset) => {
      expect(plain(ruleset)).toEqual({
        selection: { pins: [], added: [] },
        releases: [],
        entities: [],
        removed: [],
        gaps: [],
      });
    },
  );

  it("[RULESET-006] throws a SelectionError for an unknown pin", () => {
    expect(() => resolve([], "core@2031-01-01")).toThrow(SelectionError);
  });

  it("[RULESET-002] a printing that supersedes an errata of its source applies after it", () => {
    const bundles = [
      release("book@2031-01-01", {
        entities: [entity("feat.a", { name: "Original" })],
      }),
      release("book@2032-01-01", {
        entities: [entity("feat.a", { name: "Reprint" })],
        supersedes: ["errata@2032-01-01"],
      }),
      release("errata@2032-01-01", {
        ...amending("book"),
        overrides: [replace("feat.a", { name: "Errata" })],
      }),
    ];
    const pins = ["book@2031-01-01", "book@2032-01-01", "errata@2032-01-01"];
    const ruleset = resolve(bundles, ...pins);
    expect(
      ruleset.releases.map(
        (r) => `${r.release?.sourceId}@${r.release?.releaseDate}`,
      ),
    ).toEqual(["book@2031-01-01", "errata@2032-01-01", "book@2032-01-01"]);
    expect(ruleset.entities.get("feat.a")?.entity.name).toBe("Reprint");
    expect(ruleset.gaps).toEqual([]);
  });

  it("[RULESET-002] applies a release after a later-dated one it supersedes", () => {
    const ruleset = resolve(
      [
        release("a@2031-01-01", {
          entities: [entity("feat.a", { name: "Newest" })],
          supersedes: ["a@2031-06-01"],
        }),
        release("a@2031-06-01", { entities: [entity("feat.a")] }),
      ],
      "a@2031-01-01",
      "a@2031-06-01",
    );
    expect(ruleset.entities.get("feat.a")?.entity.name).toBe("Newest");
    expect(ruleset.releases.map((r) => r.release?.releaseDate)).toEqual([
      "2031-06-01",
      "2031-01-01",
    ]);
  });

  it("[RULESET-010] lists removed entities", () => {
    const ruleset = resolve(
      [
        release("core@2031-01-01", { entities: [entity("feat.a")] }),
        release("errata@2032-01-01", {
          ...amending("core"),
          overrides: [remove("feat.a")],
        }),
      ],
      "core@2031-01-01",
      "errata@2032-01-01",
    );
    expect([...ruleset.removed.keys()]).toEqual(["feat.a"]);
  });
});

describe("gaps", () => {
  it("[RULESET-006] reports an override without a definer, and does not apply it", () => {
    const bundles = [
      release("errata@2031-01-01", {
        overrides: [
          replace("feat.b"),
          patch("feat.a", "name", {}),
          remove("feat.c"),
        ],
      }),
      release("core@2032-01-01", { entities: [entity("feat.z")] }),
    ];
    const ruleset = resolve(bundles, "errata@2031-01-01");
    expect(ruleset.gaps).toEqual([
      {
        kind: "override-target",
        pin: pinOf("errata@2031-01-01"),
        entityId: "feat.a",
      },
      {
        kind: "override-target",
        pin: pinOf("errata@2031-01-01"),
        entityId: "feat.b",
      },
    ]);
    expect(ruleset.entities.size).toBe(0);
  });

  const core = release("core@2031-01-01", { entities: [entity("feat.a")] });
  const cut = release("cut@2032-01-01", {
    ...amending("core"),
    overrides: [remove("feat.a")],
  });

  it("[RULESET-006] reports an override whose definer's entity was removed", () => {
    const errata = release("errata@2033-01-01", {
      ...amending("core"),
      overrides: [patch("feat.a", "name", {})],
    });
    expect(
      gaps(
        [core, cut, errata],
        "core@2031-01-01",
        "cut@2032-01-01",
        "errata@2033-01-01",
      ),
    ).toEqual(["override-target errata@2033-01-01 feat.a"]);
  });

  it("[RULESET-006] reports references that no release, or only a later one, defines", () => {
    const bundles = [
      release("core@2031-01-01", {
        entities: [referring("feat.a", "feat.x", "feat.y")],
      }),
      release("book@2032-01-01", { entities: [entity("feat.x")] }),
    ];
    expect(resolve(bundles, "core@2031-01-01").gaps).toEqual([
      {
        kind: "reference",
        pin: pinOf("core@2031-01-01"),
        entityId: "feat.x",
        referrerId: "feat.a",
      },
      {
        kind: "reference",
        pin: pinOf("core@2031-01-01"),
        entityId: "feat.y",
        referrerId: "feat.a",
      },
    ]);
    expect(gaps(bundles, "core@2031-01-01", "book@2032-01-01")).toEqual([
      "reference core@2031-01-01 feat.y feat.a",
    ]);
  });

  it("[RULESET-009] a class's classTrait is a reference to its trait entity", () => {
    const klass = entity("class.a", { class: { classTrait: "fighter" } });
    const bare = entity("class.b", { class: { classTrait: "" } });
    const body = release("core@2031-01-01", { entities: [klass, bare] });
    expect(gaps([body], "core@2031-01-01")).toEqual([
      "reference core@2031-01-01 trait.fighter class.a",
    ]);
    const withTrait = release("core@2031-01-01", {
      entities: [klass, bare, entity("trait.fighter")],
    });
    expect(gaps([withTrait], "core@2031-01-01")).toEqual([]);
  });

  it("[RULESET-009] an item id in a weapon match is a reference", () => {
    const upgrade = entity("item.a", {
      item: { upgradesApplyTo: [{ itemIds: ["item.b", "item.missing"] }] },
    });
    const body = release("core@2031-01-01", {
      entities: [upgrade, entity("item.b")],
    });
    expect(gaps([body], "core@2031-01-01")).toEqual([
      "reference core@2031-01-01 item.missing item.a",
    ]);
  });

  it("[RULESET-006] reports a reference whose definer's entity was removed", () => {
    const book = release("book@2033-01-01", {
      entities: [referring("feat.b", "feat.a")],
    });
    const pins = ["core@2031-01-01", "cut@2032-01-01", "book@2033-01-01"];
    expect(gaps([core, cut, book], ...pins)).toEqual([
      "reference book@2033-01-01 feat.a feat.b",
    ]);
  });

  it("[RULESET-006] reports a reference on the last release that contributed to its entity", () => {
    const bundles = [
      release("core@2031-01-01", { entities: [referring("feat.a", "feat.x")] }),
      release("errata@2032-01-01", {
        ...amending("core"),
        overrides: [patch("feat.a", "name", {})],
      }),
    ];
    expect(gaps(bundles, "core@2031-01-01", "errata@2032-01-01")).toEqual([
      "reference errata@2032-01-01 feat.x feat.a",
    ]);
  });

  it("[RULESET-006] reports nothing for a REMOVE of an absent target", () => {
    expect(gaps([core, cut], "cut@2032-01-01")).toEqual([]);
  });

  it("[RULESET-006] orders gaps by release, kind, entity id, then referring entity id", () => {
    const bundles = [
      // The patched id sorts before every other, and feat.b is defined before feat.a.
      release("core@2031-01-01", {
        entities: [entity("feat.0"), entity("feat.b")],
      }),
      release("core@2031-02-01", { entities: [entity("feat.0")] }),
      release("z@2032-01-01", {
        revises: ["core"],
        entities: [
          referring("feat.b", "feat.y", "feat.x"),
          referring("feat.a", "feat.y"),
          // Not in the order of the entities that refer to them.
          referring("feat.c", "feat.w"),
        ],
        overrides: [
          patch("feat.0", "name", {}),
          replace("feat.n"),
          replace("feat.m"),
        ],
      }),
      release("a@2033-01-01", { overrides: [replace("feat.k")] }),
    ];
    expect(
      gaps(bundles, "a@2033-01-01", "z@2032-01-01", "core@2031-01-01"),
    ).toEqual([
      "override-target z@2032-01-01 feat.m",
      "override-target z@2032-01-01 feat.n",
      "patch-base z@2032-01-01 feat.0",
      "reference z@2032-01-01 feat.w feat.c",
      "reference z@2032-01-01 feat.x feat.b",
      "reference z@2032-01-01 feat.y feat.a",
      "reference z@2032-01-01 feat.y feat.b",
      "override-target a@2033-01-01 feat.k",
    ]);
  });

  it("[RULESET-006] orders gaps by catalog order, not by date", () => {
    const bundles = [
      release("a@2031-01-01", {
        overrides: [replace("feat.a")],
        supersedes: ["a@2032-01-01"],
      }),
      release("a@2032-01-01", { overrides: [replace("feat.b")] }),
    ];
    expect(gaps(bundles, "a@2031-01-01", "a@2032-01-01")).toEqual([
      "override-target a@2032-01-01 feat.b",
      "override-target a@2031-01-01 feat.a",
    ]);
  });

  it("[RULESET-006] orders gaps by code unit", () => {
    const bundles = [
      release("core@2031-01-01", {
        entities: [
          referring("feat.a", "feat.w", "feat.X"),
          referring("feat.B", "feat.X"),
        ],
      }),
    ];
    expect(gaps(bundles, "core@2031-01-01")).toEqual([
      "reference core@2031-01-01 feat.X feat.B",
      "reference core@2031-01-01 feat.X feat.a",
      "reference core@2031-01-01 feat.w feat.a",
    ]);
  });
});

describe("source relation gaps", () => {
  const amends = (target: string): Change => ({
    kind: "SOURCE_KIND_ERRATA",
    amends: target,
  });

  it("[RULESET-006] reports collision and scope gaps from the fold", () => {
    const bundles = [
      release("core@2031-01-01", {
        entities: [entity("feat.a"), entity("feat.b"), entity("feat.c")],
      }),
      release("book@2032-01-01", {
        entities: [entity("feat.a")],
        overrides: [patch("feat.b", "name", {}), remove("feat.c")],
      }),
    ];
    const ruleset = resolve(bundles, "core@2031-01-01", "book@2032-01-01");
    expect(ruleset.gaps).toEqual([
      {
        kind: "collision",
        pin: pinOf("book@2032-01-01"),
        entityId: "feat.a",
        otherPin: pinOf("core@2031-01-01"),
      },
      { kind: "scope", pin: pinOf("book@2032-01-01"), entityId: "feat.b" },
      { kind: "scope", pin: pinOf("book@2032-01-01"), entityId: "feat.c" },
    ]);
    expect([...ruleset.entities.keys()]).toEqual([
      "feat.a",
      "feat.b",
      "feat.c",
    ]);
    expect(
      ruleset.entities.get("feat.a")?.history.map((c) => pinKey(c.pin)),
    ).toEqual(["core@2031-01-01"]);
  });

  it("[RULESET-006] orders the gaps of one release by kind before entity id", () => {
    const bundles = [
      release("core@2031-01-01", {
        entities: [entity("feat.a"), entity("feat.z")],
      }),
      release("book@2032-01-01", {
        entities: [entity("feat.z")],
        overrides: [patch("feat.a", "name", {})],
      }),
    ];
    expect(gaps(bundles, "core@2031-01-01", "book@2032-01-01")).toEqual([
      "collision book@2032-01-01 feat.z core@2031-01-01",
      "scope book@2032-01-01 feat.a",
    ]);
  });

  it("[RULESET-006] relation gaps only for selected sources, after release gaps, by source id", () => {
    const bundles = [
      release("core@2031-01-01", { entities: [entity("feat.a")] }),
      release("e2@2032-01-01", {
        kind: "SOURCE_KIND_ERRATA",
        overrides: [replace("feat.z")],
      }),
      release("e1@2033-01-01", { kind: "SOURCE_KIND_ERRATA" }),
      release("x@2034-01-01", { kind: "SOURCE_KIND_ERRATA" }),
    ];
    expect(
      gaps(bundles, "e2@2032-01-01", "e1@2033-01-01", "core@2031-01-01"),
    ).toEqual([
      "override-target e2@2032-01-01 feat.z",
      "relation e1 amends",
      "relation e2 amends",
    ]);
    const [gap] = resolve(bundles, "e1@2033-01-01").gaps;
    expect(gap).toEqual({
      kind: "relation",
      sourceId: "e1",
      relation: "amends",
      message: "is an errata or FAQ that names no source it amends",
    });
  });

  it("[RULESET-006] resolveRuleset on bundles without relation fields and without overrides doesn't throw and reports only relation gaps", () => {
    const bundles = [
      release("core@2031-01-01", {
        schemaVersion: "0.9.0",
        entities: [entity("feat.a")],
      }),
      release("core@2032-01-01", {
        schemaVersion: "0.9.0",
        entities: [entity("feat.a", { name: "Reprinted" })],
      }),
      release("book@2032-06-01", {
        schemaVersion: "0.9.0",
        entities: [entity("feat.b")],
      }),
      release("errata@2033-01-01", {
        schemaVersion: "0.9.0",
        kind: "SOURCE_KIND_ERRATA",
      }),
    ];
    const all = [
      "core@2031-01-01",
      "core@2032-01-01",
      "book@2032-06-01",
      "errata@2033-01-01",
    ];
    const ruleset = resolve(bundles, ...all);
    expect(ruleset.gaps.map(describeGap)).toEqual(["relation errata amends"]);
    expect(ruleset.selection.added).toEqual([]);
    expect(ruleset.entities.get("feat.a")?.entity.name).toBe("Reprinted");
    expect([...ruleset.entities.keys()]).toEqual(["feat.a", "feat.b"]);
  });

  it("[RULESET-006] an errata without relation fields has no override scope beyond its own source", () => {
    const bundles = [
      release("core@2031-01-01", {
        schemaVersion: "0.9.0",
        entities: [entity("feat.a")],
      }),
      release("errata@2033-01-01", {
        schemaVersion: "0.9.0",
        kind: "SOURCE_KIND_ERRATA",
        overrides: [replace("feat.a", { name: "Corrected" })],
      }),
    ];
    const ruleset = resolve(bundles, "core@2031-01-01", "errata@2033-01-01");
    expect(ruleset.gaps.map(describeGap)).toEqual([
      "scope errata@2033-01-01 feat.a",
      "relation errata amends",
    ]);
    expect(ruleset.entities.get("feat.a")?.entity.name).toBe("Sample feat.a");
  });

  it("[RULESET-006] resolveRuleset with differing facts across releases reports one mismatch gap", () => {
    const bundles = [
      release("core@2031-01-01", { entities: [entity("feat.a")] }),
      release("book@2032-01-01", { requires: ["core"], revises: ["core"] }),
      release("book@2033-01-01", { requires: [] }),
      release("errata@2034-01-01", {
        ...amends("book"),
        overrides: [replace("feat.a")],
      }),
    ];
    const all = ["core@2031-01-01", "book@2032-01-01", "book@2033-01-01"];
    expect(gaps(bundles, ...all)).toEqual(["relation book mismatch"]);
  });
});

describe("patch-base gaps", () => {
  const core = release("core@2031-01-01", {
    entities: [entity("feat.a", { feat: { level: 1 } })],
  });
  /** A release of an errata of core. */
  const fix = (key: string, change: Change = {}) =>
    release(key, { ...amending("core"), ...change });
  const errata = fix("errata@2033-01-01", {
    overrides: [patch("feat.a", "feat.level", { feat: { level: 5 } })],
  });
  /** The gaps of core and errata when the catalog also has `others`. */
  const gapsWith = (...others: JsonObject[]) =>
    gaps([core, errata, ...others], "core@2031-01-01", "errata@2033-01-01");
  const GAP = ["patch-base errata@2033-01-01 feat.a"];

  it.each([
    [
      "reprint",
      "core@2032-01-01",
      release("core@2032-01-01", { entities: [entity("feat.a")] }),
    ],
    [
      "REPLACE",
      "other@2032-01-01",
      fix("other@2032-01-01", { overrides: [replace("feat.a")] }),
    ],
  ])(
    "[RULESET-006] reports an unselected %s before the patch",
    (_title, key, other) => {
      expect(gapsWith(other)).toEqual(GAP);
      const all = ["core@2031-01-01", key, "errata@2033-01-01"];
      expect(gaps([core, errata, other], ...all)).toEqual([]);
      const ruleset = resolve(
        [core, errata, other],
        "core@2031-01-01",
        "errata@2033-01-01",
      );
      const { body } = ruleset.entities.get("feat.a")!.entity;
      expect(body.case === "feat" && body.value.level).toBe(5);
    },
  );

  it.each([
    [
      "core@2032-01-01",
      release("core@2032-01-01", { entities: [entity("feat.a")] }),
    ],
    [
      "other@2031-01-01",
      fix("other@2031-01-01", { overrides: [replace("feat.a")] }),
    ],
  ])(
    "[RULESET-006] reports an unselected redefinition in %s, which shares the base's source or date",
    (_key, other) => {
      expect(gapsWith(other)).toEqual(GAP);
    },
  );

  it("[RULESET-006] reports a base that its own release also replaced", () => {
    const other = release("core@2032-01-01", {
      entities: [entity("feat.a")],
      overrides: [replace("feat.a")],
    });
    expect(gapsWith(other)).toEqual(GAP);
    expect(
      gaps([core, errata, other], "core@2032-01-01", "errata@2033-01-01"),
    ).toEqual([]);
  });

  it("[RULESET-006] ignores an unselected reprint after the patch, or before the base", () => {
    expect(
      gapsWith(release("core@2034-01-01", { entities: [entity("feat.a")] })),
    ).toEqual([]);
    expect(
      gapsWith(release("core@2030-01-01", { entities: [entity("feat.a")] })),
    ).toEqual([]);
  });

  it.each([
    ["the same path", "feat.level", GAP],
    ["a containing path", "feat", GAP],
    ["several paths", "name,feat.level,rarity", GAP],
    ["another path", "name,feat.category", []],
  ])(
    "[RULESET-006] decides for an unselected patch of %s",
    (_title, mask, expected) => {
      const other = fix("other@2032-01-01", {
        overrides: [patch("feat.a", mask, {})],
      });
      expect(gapsWith(other)).toEqual(expected);
      const all = ["core@2031-01-01", "other@2032-01-01", "errata@2033-01-01"];
      expect(gaps([core, errata, other], ...all)).toEqual([]);
    },
  );

  it("[RULESET-006] checks every path of the patch", () => {
    const late = fix("late@2033-01-01", {
      overrides: [patch("feat.a", "name,feat.level,rarity", {})],
    });
    const other = fix("other@2032-01-01", {
      overrides: [patch("feat.a", "feat.level", {})],
    });
    expect(
      gaps([core, other, late], "core@2031-01-01", "late@2033-01-01"),
    ).toEqual(["patch-base late@2033-01-01 feat.a"]);
  });

  it("[RULESET-006] checks every unselected patch between the base and this patch", () => {
    const others = ["name", "feat.level", "rarity"].map((mask, i) =>
      fix(`other@2032-0${i + 1}-01`, {
        overrides: [patch("feat.a", mask, {})],
      }),
    );
    expect(gapsWith(...others)).toEqual(GAP);
  });

  it("[RULESET-006] counts a patch in a release that completion added", () => {
    const fixed = fix("fix@2032-01-01", {
      overrides: [patch("feat.a", "feat.level", {})],
    });
    const late = fix("late@2033-01-01", {
      overrides: [patch("feat.a", "feat.level", {})],
      requires: ["fix"],
    });
    expect(
      gaps([core, fixed, late], "core@2031-01-01", "late@2033-01-01"),
    ).toEqual([]);
  });

  it("[RULESET-006] compares each patch of a release with its own target's base", () => {
    const both = release("core@2031-01-01", {
      entities: [entity("feat.a"), entity("feat.b")],
    });
    const reprint = release("core@2032-01-01", {
      entities: [entity("feat.a")],
    });
    const late = fix("late@2033-01-01", {
      overrides: [patch("feat.a", "name", {}), patch("feat.b", "name", {})],
    });
    expect(
      gaps([both, reprint, late], "core@2031-01-01", "late@2033-01-01"),
    ).toEqual(["patch-base late@2033-01-01 feat.a"]);
  });

  it("[RULESET-006] compares each patch of a target with its own release's base", () => {
    const overrides = [patch("feat.a", "name", {})];
    const bundles = [
      core,
      fix("x@2032-01-01", { overrides }),
      release("core@2032-01-01", { entities: [entity("feat.a")], overrides }),
      fix("x@2033-01-01", { overrides }),
    ];
    const all = [
      "core@2031-01-01",
      "x@2032-01-01",
      "core@2032-01-01",
      "x@2033-01-01",
    ];
    expect(gaps(bundles, ...all)).toEqual([]);
  });

  it.each(["", " ", "@", "\0"])(
    "[RULESET-006] tells patches apart whose release and target read the same when joined (%j)",
    (sep) => {
      const [source, date] = ["s", "2032-01-01"];
      const id = `feat.z@${date}${sep}feat.q`;
      const catalog = createCatalog([
        release("core@2031-01-01", {
          entities: [entity(id), entity("feat.q")],
        }),
        release("core@2031-06-01", { entities: [entity("feat.q")] }),
        bundle({
          source,
          date,
          ...amending("core"),
          overrides: [patch(id, "name", {})],
        }),
        bundle({
          source: `${source}@${date}${sep}feat.z`,
          date,
          ...amending("core"),
          overrides: [patch("feat.q", "name", {})],
        }),
      ]);
      const pins = ["core@2031-01-01", `${source}@${date}`].map(pinOf);
      expect(resolveRuleset(catalog, pins).gaps).toEqual([]);
    },
  );

  it("[RULESET-006] reports an unselected patch of another member of the same oneof", () => {
    const set = (member: string) =>
      patch("feat.a", `feat.prerequisites.${member}`, {
        feat: { prerequisites: { [member]: { items: [] } } },
      });
    expect(
      gaps(
        [
          core,
          fix("other@2032-01-01", { overrides: [set("all")] }),
          fix("late@2033-01-01", { overrides: [set("any")] }),
        ],
        "core@2031-01-01",
        "late@2033-01-01",
      ),
    ).toEqual(["patch-base late@2033-01-01 feat.a"]);
  });

  it("[RULESET-006] ignores unselected overlapping patches outside the base and this patch", () => {
    const overlapping = { overrides: [patch("feat.a", "feat.level", {})] };
    const first = release("core@2030-01-01", { entities: [entity("feat.a")] });
    const before = fix("other@2030-06-01", overlapping);
    const after = fix("other@2034-01-01", overlapping);
    expect(gapsWith(first, before, after)).toEqual([]);
  });

  it("[RULESET-006] reports a patch whose target the whole catalog removes first", () => {
    const cut = fix("cut@2032-01-01", { overrides: [remove("feat.a")] });
    expect(gapsWith(cut)).toEqual(GAP);
  });

  it("[RULESET-006] reports a patch whose target the whole catalog removes and redefines", () => {
    const cut = fix("cut@2032-01-01", { overrides: [remove("feat.a")] });
    const again = release("core@2032-06-01", { entities: [entity("feat.a")] });
    expect(gapsWith(cut, again)).toEqual(GAP);
  });

  it("[RULESET-006] reports one gap for each patch of a target", () => {
    const other = fix("other@2032-01-01", {
      overrides: [patch("feat.a", "feat", {})],
    });
    const late = fix("late@2034-01-01", {
      overrides: [patch("feat.a", "feat.level,feat", {})],
    });
    expect(
      gaps(
        [core, errata, other, late],
        "core@2031-01-01",
        "errata@2033-01-01",
        "late@2034-01-01",
      ),
    ).toEqual([...GAP, "patch-base late@2034-01-01 feat.a"]);
  });
});

/** A seeded random number generator (mulberry32). */
function random(seed: number) {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (n: number): number => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]): T => items[below(items.length)]!;
  const chance = (p: number): boolean => next() < p;
  const some = <T>(items: readonly T[], p: number): T[] =>
    items.filter(() => chance(p));
  const shuffle = <T>(items: readonly T[]): T[] =>
    items
      .map((item) => ({ item, key: next() }))
      .toSorted((a, b) => a.key - b.key)
      .map(({ item }) => item);
  return { below, pick, chance, some, shuffle };
}

const IDS = ["a", "b", "c", "d", "e", "f"].map((x) => `feat.${x}`);
const KINDS = ["RULEBOOK", "ADVENTURE", "SCENARIO", "GUIDE", "ERRATA", "FAQ"];
const MASKS = ["name", "feat", "feat.level", "effects", "feat.level,name"];

function generate(seed: number) {
  const r = random(seed);
  const sources = ["core", "book", "errata", "faq"].slice(0, 2 + r.below(3));
  const released = sources.flatMap((source) => {
    const kind = `SOURCE_KIND_${source === "core" ? "RULEBOOK" : r.pick(KINDS)}`;
    const months = r.some([1, 2, 3, 4, 5, 6, 7, 8, 9], 0.35);
    return months.map((m) => ({
      source,
      kind,
      key: `${source}@2031-0${m}-01`,
    }));
  });
  const content = (id: string): JsonObject => ({
    name: `${id} ${r.below(100)}`,
    feat: { level: r.below(20) },
    effects: r
      .some(IDS, 0.2)
      .map((entityId) => ({ grantEntity: { entityId } })),
  });
  const override = (id: string): JsonObject => {
    const op = r.below(4);
    if (op === 0) return remove(id);
    if (op === 1) return replace(id, content(id));
    return patch(id, r.pick(MASKS), content(id));
  };
  // Superseding only releases earlier in one shuffled order makes no cycle.
  const relations = new Map(
    sources.map((source): [string, Change] => {
      const others = sources.filter((s) => s !== source);
      if (source === "core" && r.chance(0.7)) return [source, { core: true }];
      return [
        source,
        {
          requires: r.some(others, 0.3),
          ...(r.chance(0.8) && { amends: r.pick(others) }),
        },
      ];
    }),
  );
  const bundles = r.shuffle(released).map(({ source, kind, key }, i, order) =>
    release(key, {
      kind,
      ...relations.get(source),
      supersedes: r.some(order.slice(0, i), 0.12).map((o) => o.key),
      entities: r
        .shuffle(r.some(IDS, 0.3))
        .map((id) => entity(id, content(id))),
      overrides: r.shuffle(r.some(IDS, 0.3)).map(override),
    }),
  );
  return {
    r,
    sources: sources.filter((s) => released.some((x) => x.source === s)),
    bundles,
  };
}

describe("generated catalogs", () => {
  const seeds = Array.from({ length: 300 }, (_, i) => i + 1);

  it("[RULESET-005] [RULESET-011] resolve deterministically, idempotently and purely", () => {
    const reasons = new Set<string>();
    const kinds = new Set<string>();
    for (const seed of seeds) {
      const label = `seed ${seed}`;
      const { r, sources, bundles } = generate(seed);
      const input = JSON.stringify(bundles);
      const catalog = createCatalog(bundles);
      const all = catalog.releases.map((c) => c.pin);
      const catalogJson = () =>
        catalog.releases.map((c) => toJson(ReleaseBundleSchema, c.bundle));
      const before = catalogJson();

      const pins = r.some(all, 0.3);
      const asOf = r.chance(0.5) ? `2031-0${1 + r.below(9)}-15` : undefined;
      const chosen = chooseReleases(catalog, {
        sourceIds: r.some(sources, 0.5),
        ...(asOf !== undefined && { asOf }),
      });
      const ruleset = resolveRuleset(catalog, pins);

      // Added releases are the selection less the caller's pins, in catalog order.
      const given = new Set(pins.map(pinKey));
      const { selection } = ruleset;
      expect(
        selection.added.map((a) => a.pin),
        label,
      ).toEqual(selection.pins.filter((p) => !given.has(pinKey(p))));

      for (const { pins: done, added } of [selection, chosen]) {
        for (const { reason } of added) reasons.add(reason);
        // Idempotent.
        expect(completeSelection(catalog, done), label).toEqual({
          pins: done,
          added: [],
        });
        expect(resolveRuleset(catalog, done).selection.added, label).toEqual(
          [],
        );
        // Closed under core, requires and amend targets, and in catalog order.
        const keys = new Set(done.map(pinKey));
        const chosenSources = new Set(done.map((p) => p.sourceId));
        for (const sourceId of chosenSources) {
          const facts = catalog.sources.get(sourceId)!;
          const amending =
            facts.kind === SourceKind.ERRATA || facts.kind === SourceKind.FAQ;
          const needed = [
            ...facts.requires,
            ...(amending && facts.amends !== undefined ? [facts.amends] : []),
            ...(catalog.coreSourceId === undefined
              ? []
              : [catalog.coreSourceId]),
          ];
          for (const id of needed) {
            if (catalog.sources.has(id))
              expect(chosenSources, label).toContain(id);
          }
        }
        expect(
          catalog.releases.filter((c) => keys.has(c.key)).map((c) => c.pin),
          label,
        ).toEqual(done);
      }

      for (const gap of ruleset.gaps) kinds.add(gap.kind);

      // The order of the input does not matter.
      const shuffled = createCatalog(r.shuffle(bundles));
      expect(
        plain(resolveRuleset(shuffled, r.shuffle([...pins, ...pins]))),
        label,
      ).toEqual(plain(ruleset));

      // Every release together needs nothing, and is its own base.
      const whole = resolveRuleset(catalog, all);
      expect(whole.selection, label).toEqual({ pins: all, added: [] });
      expect(whole.gaps.filter((g) => g.kind === "patch-base")).toEqual([]);

      // Inputs stay as they were.
      expect(JSON.stringify(bundles), label).toBe(input);
      expect(catalogJson(), label).toEqual(before);
    }
    // The generator reaches every reason and kind of gap.
    expect([...reasons].toSorted()).toEqual([
      "amend-target",
      "as-of",
      "core",
      "earlier-release",
      "errata",
      "requires",
    ]);
    expect([...kinds].toSorted()).toEqual([
      "collision",
      "override-target",
      "patch-base",
      "reference",
      "relation",
      "scope",
    ]);
  });
});
