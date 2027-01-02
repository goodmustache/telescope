import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile } from "@telescope/character";
import { describe, expect, it } from "vitest";
import type { Play } from "../test/fixtures/activate.ts";
import { build } from "./build.ts";
import { feat, grantFixed, modifier, PASSIVE } from "../test/fixtures/build.ts";
import { character } from "../test/fixtures/activate.ts";
import {
  bulk,
  carry,
  ofAncestry,
  sized,
  sizeless,
} from "../test/fixtures/bulk.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { item, upgrade, variant } from "./owned.testing.ts";
import type { Build, BulkLine, Stat } from "./types.ts";

type Inventory = CharacterFile["inventory"];

const UNCOMMON: JsonObject = { rarity: "RARITY_UNCOMMON" };
const WORN = { state: "worn" } as const;
const CARRIED = { state: "carried" } as const;

const storage = (extra: JsonObject = {}, id = "main") => ({
  id,
  kind: "SLOT_KIND_STORAGE",
  ...extra,
});
/** A container of 1 Bulk whose slot holds 20 and ignores `ignores`. */
const pack = (ignores?: number, extra: JsonObject = {}): JsonObject =>
  item("pack", {
    bulk: bulk(1),
    slots: [
      storage({
        capacityBulk: bulk(20),
        ...(ignores === undefined ? {} : { ignoredBulk: bulk(ignores) }),
      }),
    ],
    ...extra,
  });
const suit = (b: JsonObject, armor: JsonObject = {}): JsonObject =>
  item("suit", {
    bulk: b,
    armor: { category: "ARMOR_CATEGORY_LIGHT", ...armor },
  });

const brick = (value = 1): JsonObject => item("brick", { bulk: bulk(value) });
const PEN = item("pen", { bulk: bulk("L") });
const DUST = item("dust", { bulk: bulk("-") });
const IN_PACK = { in: "pack-1" } as const;

/** An armor-strength effect. */
const strong = (armorStrength: JsonObject, extra: JsonObject = {}) => ({
  id: "strong",
  activation: PASSIVE,
  armorStrength,
  ...extra,
});
const moreIgnored = (n = 1, extra: JsonObject = {}): JsonObject =>
  modifier("more", "CONTAINER_IGNORED_BULK", n, extra);
const givesSlot = (
  slot: JsonObject,
  target: JsonObject = { body: true },
): JsonObject => ({
  id: "gives",
  activation: PASSIVE,
  grantSlot: { slot, ...target },
});
/** Effects that only an unverified feat gives. */
const doubted = (...effects: JsonObject[]): [JsonObject, Play] => [
  feat("feat.rare", "GENERAL", {}, effects, UNCOMMON),
  { feats: ["feat.rare"] },
];

const bulkOf = (
  entities: readonly JsonObject[],
  inventory: Inventory,
  how: Play = {},
) => carry(entities, { ...how, inventory }).sheet.bulk;
const carried = (...args: Parameters<typeof bulkOf>): number =>
  bulkOf(...args).carried;
/** What a line adds, in tenths. */
const adds = ({ bulk: own, ignored }: BulkLine): number =>
  ignored.reduce((n, i) => n - Math.round(i.value * 10), Math.round(own * 10));
/** Each line as `[item, what it adds]`. */
const lines = (...args: Parameters<typeof bulkOf>) =>
  bulkOf(...args).lines.map((l) => [l.item, adds(l) / 10]);
/** What the slots of the first line take off, as `[value, source, unverified]`. */
const ignoredIn = (...args: Parameters<typeof bulkOf>) =>
  bulkOf(...args).lines[0]?.ignored.map((i) => [
    i.value,
    i.source,
    i.unverified,
  ]);
const limits = (b: Build): [number, number] => [
  b.sheet.bulk.encumbered.total,
  b.sheet.bulk.maximum.total,
];
const byText = (a: unknown, b: unknown): number =>
  String(a).localeCompare(String(b));
const kinds = (b: Build) => b.problems.map((p) => [p.kind, p.severity]);
/** What is unverified: the lines' items, then `carried` and the limits. */
const marks = (b: Build): string[] => {
  const { lines: all, unverified, encumbered, maximum } = b.sheet.bulk;
  return [
    ...all.filter((l) => l.unverified).map((l) => l.item),
    ...(unverified ? ["carried"] : []),
    ...[encumbered, maximum].filter((s) => s.unverified).map((s) => s.id),
  ];
};

describe("limits", () => {
  it("[BUILD-044] 5 and 10 plus Strength, and their modifiers by key", () => {
    const b = carry([], {
      background: [
        modifier("both", "BULK_LIMIT", 2, {}, "encumbered"),
        modifier("top", "BULK_LIMIT", 4, {}, "maximum"),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(b.sheet.attributes.strength.modifier).toBe(2);
    expect(limits(carry([]))).toEqual([7, 12]);
    expect(limits(b)).toEqual([9, 16]);
    expect(b.sheet.bulk.encumbered).toMatchObject({
      id: "encumbered",
      base: [
        { label: "base", value: 5 },
        { label: "strength", value: 2 },
      ],
      modifiers: [
        { source: "background.fixture", value: 2, status: "applied" },
      ],
      unverified: false,
    });
    expect(b.sheet.bulk.maximum.base[0]).toEqual({ label: "base", value: 10 });
  });

  it("[BUILD-044] size multiplies them with their modifiers, rounded down", () => {
    const of = (size: string, ...more: JsonObject[]) =>
      carry([], { background: [sized(size), ...more] });
    const two = [
      modifier("a", "BULK_LIMIT", 2, {}, "encumbered"),
      modifier("b", "BULK_LIMIT", 2, {}, "maximum"),
    ];
    expect(
      ["TINY", "SMALL", "MEDIUM", "LARGE", "HUGE", "GARGANTUAN"].map((s) =>
        limits(of(s)),
      ),
    ).toEqual([
      [3, 6],
      [7, 12],
      [7, 12],
      [14, 24],
      [28, 48],
      [56, 96],
    ]);
    expect(limits(of("LARGE", ...two))).toEqual([18, 28]);
    const adds = (s: Stat) =>
      [...s.base, ...s.modifiers].reduce((n, p) => n + p.value, 0) === s.total;
    for (const b of [of("LARGE", ...two), of("TINY", ...two)]) {
      expect(adds(b.sheet.bulk.encumbered)).toBe(true);
      expect(adds(b.sheet.bulk.maximum)).toBe(true);
    }
    expect(of("LARGE", ...two).sheet.bulk.encumbered.base[2]).toEqual({
      label: "size",
      value: 9,
      source: "background.fixture",
    });
    expect(of("MEDIUM").sheet.bulk.encumbered.base).toHaveLength(2);
  });

  it("[BUILD-044] one warning over each limit, none at it", () => {
    const at = (quantity: number) =>
      carry([brick()], {
        inventory: [entry("brick-1", { ...CARRIED, quantity })],
      });
    expect(kinds(at(7))).toEqual([]);
    expect(kinds(at(8))).toEqual([["encumbered", "warning"]]);
    expect(kinds(at(12))).toEqual([["encumbered", "warning"]]);
    expect(kinds(at(13)).toSorted(byText)).toEqual([
      ["encumbered", "warning"],
      ["over-maximum", "warning"],
    ]);
    expect(at(8).problems[0]?.message).toMatch(/8 Bulk.*7/);
  });

  it("[BUILD-044] nothing carried warns of nothing, however low the limits", () => {
    const background = ["encumbered", "maximum"].map((k) =>
      modifier(k, "BULK_LIMIT", -20, {}, k),
    );
    expect(limits(carry([], { background }))).toEqual([-13, -8]);
    expect(kinds(carry([], { background }))).toEqual([]);
    const inventory = [entry("brick-1", CARRIED)];
    expect(kinds(carry([brick()], { background, inventory }))).toHaveLength(2);
  });
});

describe("items", () => {
  it("[BUILD-044] ten light items are 1 Bulk, rounded down once for everything", () => {
    const pens = (quantity: number) =>
      carried([PEN], [entry("pen-1", { ...CARRIED, quantity })]);
    expect([9, 10, 19, 20].map(pens)).toEqual([0, 1, 1, 2]);
    expect(
      lines([PEN], [entry("pen-1", { ...CARRIED, quantity: 19 })]),
    ).toEqual([["pen-1", 1.9]]);
    const split = (...counts: number[]) =>
      carried(
        [PEN],
        counts.map((quantity, i) =>
          entry(`pen-${i}`, { ...CARRIED, quantity }),
        ),
      );
    expect([split(5, 5), split(9, 1), split(3, 3, 4), split(9, 9)]).toEqual([
      1, 1, 1, 1,
    ]);
    const tens = Array.from({ length: 10 }, () => 1);
    expect(split(...tens)).toBe(1);
    expect(split(10_000)).toBe(1000);
  });

  it("[BUILD-044] each unit of a pack counts", () => {
    const clip = item("clip", { bulk: bulk("L"), unitSize: 10 });
    expect(
      carried([clip], [entry("clip-1", { ...CARRIED, quantity: 3 })]),
    ).toBe(3);
  });

  it("[BUILD-044] nothing counts for negligible, unprinted or missing Bulk, or what is elsewhere", () => {
    const b = carry([DUST, item("blank"), pack(2), brick()], {
      inventory: [
        entry("dust-1", { ...CARRIED, quantity: 1000 }),
        entry("blank-1", CARRIED),
        entry("gone-1", CARRIED),
        entry("pack-1", { state: "elsewhere" }),
        entry("brick-1", { ...IN_PACK, quantity: 4 }),
        entry("brick-2", { state: "elsewhere" }),
      ],
    });
    expect(b.sheet.bulk).toMatchObject({ carried: 0, lines: [] });
  });

  it("[BUILD-044] what a companion has counts nothing", () => {
    const b = bulkOf(
      [pack(2), brick()],
      [
        entry("pack-1", { state: "worn", in: "companion:pet" }),
        entry("brick-1", IN_PACK),
      ],
    );
    expect(b).toMatchObject({ carried: 0, lines: [] });
  });

  it("[BUILD-044] a custom entry has its Bulk and can be in a container", () => {
    const gizmo = (b: number | "L" | undefined, rest = {}) => ({
      id: `gizmo-${b}`,
      custom: { name: "Gizmo", ...(b === undefined ? {} : { bulk: b }) },
      ...CARRIED,
      ...rest,
    });
    expect(lines([], [gizmo(3), gizmo("L"), gizmo(undefined)])).toEqual([
      ["gizmo-3", 3],
      ["gizmo-L", 0.1],
    ]);
    expect(
      carried(
        [pack(2)],
        [entry("pack-1", WORN), gizmo(3, { ...IN_PACK, state: undefined })],
      ),
    ).toBe(2);
  });

  it("[BUILD-044] an item without a place counts as carried", () => {
    const b = carry([brick(), suit(bulk(1))], {
      inventory: [
        entry("brick-1", { in: "none-such", quantity: 2 }),
        entry("suit-1", { in: "none-such", state: "worn" }),
      ],
    });
    expect(b.problems).not.toEqual([]);
    expect(b.sheet.bulk.carried).toBe(4);
  });

  it("[BUILD-044] the changed Bulk counts, not the printed one", () => {
    const background = [
      {
        id: "lighter",
        activation: PASSIVE,
        modifyItem: { items: {}, bulk: bulk("L") },
      },
    ];
    expect(
      lines([brick(3)], [entry("brick-1", CARRIED)], { background }),
    ).toEqual([["brick-1", 0.1]]);
  });

  it("[BUILD-044] a built-in part is in its host's Bulk; what is in the part isn't", () => {
    const rig = item("rig", {
      bulk: bulk(1),
      builtIn: [{ id: "bay", itemId: "item.bay" }],
    });
    const bay = item("bay", {
      bulk: bulk(3),
      slots: [storage({ capacityBulk: bulk(9), ignoredBulk: bulk(1) })],
    });
    const b = carry([rig, bay, brick()], {
      inventory: [
        entry("rig-1", WORN),
        entry("brick-1", { in: "rig-1+bay", quantity: 3 }),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(b.sheet.bulk.lines.map((l) => [l.item, adds(l) / 10])).toEqual([
      ["rig-1", 1],
      ["rig-1+bay", -1],
      ["brick-1", 3],
    ]);
  });

  it("[BUILD-044] a built-in part that was taken out counts, also in a container", () => {
    const rig = item("rig", { builtIn: [{ id: "lamp", itemId: "item.lamp" }] });
    const lamp = item("lamp", { bulk: bulk(3) });
    const of = (place: { in: string } | { in: "none"; state: "carried" }) => {
      const b = carry([rig, lamp, pack(1)], {
        inventory: [entry("rig-1", CARRIED), entry("pack-1", CARRIED)],
        grantedGear: [{ of: "rig-1+lamp", ...place }],
      });
      expect(b.problems).toEqual([]);
      return b.sheet.bulk.lines.map((l) => [l.item, adds(l) / 10]);
    };
    expect(of({ in: "none", state: "carried" })).toContainEqual([
      "rig-1+lamp",
      3,
    ]);
    expect(of({ in: "none", state: "carried" })).toContainEqual(["pack-1", 1]);
    expect(of(IN_PACK)).toContainEqual(["rig-1+lamp", 3]);
    expect(of(IN_PACK)).toContainEqual(["pack-1", 0]);
  });

  it("[BUILD-034] a part that each of a stack had fills a container as that many items do", () => {
    const rig = item("rig", {
      builtIn: [
        { id: "lamp", itemId: "item.lamp" },
        { id: "case", itemId: "item.case" },
      ],
    });
    const lamp = item("lamp", { bulk: bulk(2) });
    const box = item("case", {
      slots: [storage({ capacityBulk: bulk(2) })],
    });
    const of = (capacity: number, ...moved: [string, string][]) =>
      carry(
        [
          rig,
          lamp,
          box,
          item("pack", { slots: [storage({ capacityBulk: bulk(capacity) })] }),
        ],
        {
          inventory: [
            entry("rig-1", { ...CARRIED, quantity: 3 }),
            entry("pack-1", CARRIED),
          ],
          grantedGear: moved.map(([part, to]) => ({ of: part, in: to })),
        },
      ).problems.map((p) => [p.kind, p.item]);
    const bad = [["bad-placement", "rig-1+lamp"]];
    expect(of(5, ["rig-1+lamp", "pack-1"])).toEqual(bad);
    expect(of(6, ["rig-1+lamp", "pack-1"])).toEqual([]);
    // Each lamp goes in the case of its own rig.
    const inCase: [string, string] = ["rig-1+lamp", "rig-1+case"];
    expect(of(5, inCase)).toEqual([]);
    expect(of(6, inCase, ["rig-1+case", "pack-1"])).toEqual([]);
    expect(of(5, inCase, ["rig-1+case", "pack-1"])).toEqual(bad);
  });
});

describe("built-in parts in a container", () => {
  /** A 1-Bulk item whose 3-Bulk part has a slot that ignores `ignores`. */
  const rig = (ignores?: number): JsonObject[] => [
    item("rig", {
      bulk: bulk(1),
      builtIn: [{ id: "bay", itemId: "item.bay" }],
    }),
    item("bay", {
      bulk: bulk(3),
      slots: [
        storage({
          capacityBulk: bulk(9),
          ...(ignores === undefined ? {} : { ignoredBulk: bulk(ignores) }),
        }),
      ],
    }),
    brick(),
  ];
  const inBay = (quantity: number) =>
    entry("brick-1", { in: "rig-1+bay", quantity });
  const gut = (extra: JsonObject): Play => ({
    background: [
      givesSlot(storage({ capacityBulk: bulk(9), ...extra }, "gut")),
    ],
  });
  const IN_GUT = { in: "body", slot: "gut" } as const;

  it("[BUILD-044] what is in a part is in what its host is in", () => {
    const of = (ignores: number) =>
      bulkOf(
        [pack(ignores), ...rig(1)],
        [entry("pack-1", WORN), entry("rig-1", IN_PACK), inBay(3)],
      );
    // The pack holds 1 + 3 − 1 = 3.
    expect([of(2).carried, of(9).carried]).toEqual([2, 1]);
    expect(of(9).lines.map((l) => [l.item, adds(l) / 10])).toEqual([
      ["pack-1", -2],
      ["rig-1", 1],
      ["rig-1+bay", -1],
      ["brick-1", 3],
    ]);
  });

  it("[BUILD-044] also in a slot of the body", () => {
    expect(
      lines(
        rig(),
        [entry("rig-1", IN_GUT), inBay(2)],
        gut({ ignoredBulk: bulk(3) }),
      ),
    ).toEqual([
      ["body", -3],
      ["rig-1", 1],
      ["brick-1", 2],
    ]);
  });

  it("[BUILD-044] also two containers deep, and in a part of a part", () => {
    const inventory = [
      entry("pack-1", WORN),
      entry("pack-2", IN_PACK),
      entry("rig-1", { in: "pack-2" }),
    ];
    // 1 + 5 − 1 = 5; 5 − 2 + 1 = 4; 4 − 2 + 1 = 3.
    expect(carried([pack(2), ...rig(1)], [...inventory, inBay(5)])).toBe(3);
    const outer = item("outer", {
      bulk: bulk(1),
      builtIn: [{ id: "rig", itemId: "item.rig" }],
    });
    expect(
      carried(
        [pack(9), outer, ...rig()],
        [
          entry("pack-1", WORN),
          entry("outer-1", IN_PACK),
          entry("brick-1", { in: "outer-1+rig+bay", quantity: 4 }),
        ],
      ),
    ).toBe(1);
  });

  it("[BUILD-044] a part that was moved is in its own place, with what it holds", () => {
    const of = (
      place: { in: string } | { in: "none"; state: "carried" },
      host: Inventory[number],
    ) =>
      carried([pack(9), ...rig()], [entry("pack-1", WORN), host, inBay(2)], {
        grantedGear: [{ of: "rig-1+bay", ...place }],
      });
    // The bay's 3 and the bricks' 2 are in the pack and the rig isn't, then the other way round.
    expect(of(IN_PACK, entry("rig-1", CARRIED))).toBe(2);
    expect(of({ in: "none", state: "carried" }, entry("rig-1", IN_PACK))).toBe(
      1 + 3 + 2,
    );
  });

  it("[BUILD-044] a part isn't in its host's own slots, unless it was moved there", () => {
    const [, bay, one] = rig();
    const chest = item("rig", {
      bulk: bulk(1),
      builtIn: [{ id: "bay", itemId: "item.bay" }],
      slots: [
        storage({ capacityBulk: bulk(9), ignoredBulk: bulk(4) }, "space"),
      ],
    });
    const of = (extra: Play) =>
      carried([chest, bay!, one!], [entry("rig-1", CARRIED), inBay(2)], extra);
    expect(of({})).toBe(3);
    expect(
      of({ grantedGear: [{ of: "rig-1+bay", in: "rig-1", slot: "space" }] }),
    ).toBe(1 + (3 + 2 - 4));
  });

  it("[BUILD-044] an item whose id only starts like its container's is no part", () => {
    expect(
      carried(
        [pack(2), brick()],
        [
          entry("pack-1", WORN),
          { ...entry("brick-1", { ...IN_PACK, quantity: 3 }), id: "pack-10" },
        ],
      ),
    ).toBe(2);
  });

  it("[BUILD-044] nothing in a part counts when the slot around its host hides its contents", () => {
    const inventory = [entry("rig-1", IN_GUT), inBay(2)];
    expect(lines(rig(1), inventory, gut({ bulkIncluded: true }))).toEqual([]);
    expect(lines(rig(1), inventory, gut({ ignoredBulk: bulk(9) }))).toEqual([]);
  });

  it("[BUILD-044] a slot of a part counts what is in it as the same slot of the host does", () => {
    const slots = [
      storage({ capacityBulk: bulk(20), ignoredBulk: bulk(1) }, "space"),
    ];
    const inPart = [
      item("rig", {
        bulk: bulk(1),
        builtIn: [{ id: "bay", itemId: "item.bay" }],
      }),
      item("bay", { slots }),
    ];
    const inHost = [item("rig", { bulk: bulk(1), slots })];
    const of = (size: string, made: string, rig: JsonObject[], at: string) =>
      carried(
        [pack(2), ...rig, brick(), suit(bulk(2))],
        [
          entry("pack-1", WORN),
          entry("rig-1", { ...IN_PACK, size: made.toLowerCase() }),
          entry("brick-1", { in: at, quantity: 30 }),
          entry("suit-1", { in: at }),
        ],
        { background: [sized(size)] },
      );
    const sizes = ["TINY", "MEDIUM", "LARGE"];
    const all = (rig: JsonObject[], at: string) =>
      sizes.flatMap((c) => sizes.map((m) => of(c, m, rig, at)));
    expect(all(inPart, "rig-1+bay")).toEqual(all(inHost, "rig-1"));
    // 30 bricks and armor that isn't worn, 2 + 1, less 1 and 2, with the rig and the pack.
    expect(of("MEDIUM", "MEDIUM", inPart, "rig-1+bay")).toBe(32);
  });

  it("[BUILD-044] an unverified container is marked when it ignores what is in a part", () => {
    const odd = item(
      "pack",
      { slots: [storage({ capacityBulk: bulk(20), ignoredBulk: bulk(5) })] },
      UNCOMMON,
    );
    const b = carry([odd, ...rig()], {
      inventory: [entry("pack-1", WORN), entry("rig-1", IN_PACK), inBay(3)],
    });
    expect(b.sheet.bulk.lines[0]).toEqual({
      item: "pack-1",
      bulk: 0,
      ignored: [{ value: 4, unverified: true }],
      unverified: true,
    });
    expect(marks(b)).toEqual(["pack-1", "carried"]);
  });

  it("[BUILD-044] a part of an item without a place is still in its host's Bulk", () => {
    const b = carry([...rig()], {
      inventory: [entry("rig-1", { in: "body", slot: "gut" })],
    });
    expect(kinds(b)).toEqual([["bad-placement", "warning"]]);
    expect(b.sheet.bulk.lines.map((l) => [l.item, adds(l) / 10])).toEqual([
      ["rig-1", 1],
    ]);
  });

  it("[BUILD-044] a part that finds no place where it was moved counts", () => {
    const b = carry(rig(), {
      inventory: [entry("rig-1", CARRIED)],
      grantedGear: [{ of: "rig-1+bay", ...IN_GUT }],
    });
    expect(b.sheet.bulk.lines).toContainEqual({
      item: "rig-1+bay",
      bulk: 3,
      ignored: [],
      unverified: false,
    });
  });
});

describe("parts of a stack", () => {
  /** It replaces the part of "outer", which is itself a part of "inner". */
  const core = item("core", {
    bulk: bulk(1),
    price: { credits: 2 },
  });
  const entities = [
    core,
    item("plain", { bulk: bulk(1) }),
    item("outer", { builtIn: [{ id: "core", itemId: "item.plain" }] }),
    item("inner", { builtIn: [{ id: "mid", itemId: "item.outer" }] }),
  ];
  /** The Bulk, credits and invested count of the part, moved out of a host that is one of three and then worn. */
  const counts = (host: string, of: string) => {
    const {
      bulk: b,
      wealth,
      limits: l,
    } = carry(entities, {
      inventory: [entry(host, { ...CARRIED, quantity: 3 })],
      grantedGear: [
        { of, item: "item.core", in: "none", state: "worn", invested: true },
      ],
    }).sheet;
    const at = <T extends { item: string }>(all: readonly T[]) =>
      all.find((line) => line.item === of);
    expect(b.unverified).toBe(false);
    return [at(b.lines)?.bulk, at(wealth.lines)?.credits, l.invested.used];
  };

  it.each([
    ["outer-1", "outer-1+core"],
    ["inner-1", "inner-1+mid+core"],
  ])(
    "[BUILD-044] [BUILD-039] [BUILD-040] a part of each %s counts alike",
    (host, of) => {
      expect(counts(host, of)).toEqual([3, 6, 3]);
    },
  );
});

describe("armor", () => {
  it("[BUILD-044] armor that isn't worn has 1 more Bulk, light armor 1", () => {
    const of = (b: number | "L" | "-", state: "worn" | "carried") =>
      carried([suit(bulk(b))], [entry("suit-1", { state, quantity: 1 })]);
    expect([of(2, "worn"), of(2, "carried")]).toEqual([2, 3]);
    expect([of("L", "worn"), of("L", "carried")]).toEqual([0, 1]);
    expect([of("-", "worn"), of("-", "carried")]).toEqual([0, 0]);
  });

  const worn = (
    b: number | "L",
    armorStrength: JsonObject,
    strengthRequirement?: number,
    extra: JsonObject = {},
    state: "worn" | "carried" = "worn",
  ) =>
    lines(
      [
        suit(
          bulk(b),
          strengthRequirement === undefined ? {} : { strengthRequirement },
        ),
      ],
      [entry("suit-1", { state })],
      { background: [strong(armorStrength, extra)] },
    )[0]?.[1];

  it("[BUILD-044] Strength that meets the requirement takes Bulk off worn armor, to no less than 1", () => {
    const one = { reduceWornBulk: 1 };
    expect([worn(2, one, 2), worn(1, one, 2), worn("L", one, 2)]).toEqual([
      1, 1, 0.1,
    ]);
    expect(worn(5, { reduceWornBulk: 9 }, 2)).toBe(1);
    expect(worn(2, one, 3)).toBe(2);
    expect(worn(2, one, 2, {}, "carried")).toBe(3);
    expect(worn(2, one, 0)).toBe(1);
    expect(worn(2, {}, 2)).toBe(2);
    expect(worn(0, one, 2)).toBeUndefined();
    const twice = [strong(one), strong({ ...one, bonus: 1 }, { id: "more" })];
    expect(
      lines(
        [suit(bulk(5), { strengthRequirement: 3 })],
        [entry("suit-1", WORN)],
        {
          background: twice,
        },
      ),
    ).toEqual([["suit-1", 3]]);
  });

  it("[BUILD-044] its bonus counts and Constitution doesn't", () => {
    const one = { reduceWornBulk: 1 };
    expect(worn(2, { ...one, bonus: 1 }, 3)).toBe(1);
    expect(worn(2, { ...one, bonus: 1 }, 4)).toBe(2);
    expect(worn(2, { ...one, bonus: -2 }, 0)).toBe(1);
    expect(worn(2, { ...one, bonus: -3 }, 0)).toBe(2);
    expect(
      worn(2, { ...one, penaltyAlternatives: ["ATTRIBUTE_CONSTITUTION"] }, 3),
    ).toBe(2);
  });

  it("[BUILD-044] armor that prints no Strength value never meets it", () => {
    expect(worn(2, { reduceWornBulk: 1 })).toBe(2);
    expect(worn(2, { reduceWornBulk: 1, bonus: 9 })).toBe(2);
  });

  it("[BUILD-044] an effect that is off or only sometimes on takes nothing off", () => {
    const one = { reduceWornBulk: 1 };
    const when = (kind: string, value: string) => ({
      when: { term: { kind: `TERM_KIND_${kind}`, value } },
    });
    expect(worn(2, one, 2, { activation: "ACTIVATION_TOGGLED" })).toBe(2);
    expect(worn(2, one, 2, when("HAS_ENTITY", "feat.none"))).toBe(2);
    expect(worn(2, one, 2, when("TARGET_TRAIT", "trait.sample"))).toBe(2);
    expect(worn(2, one, 2, when("HAS_ENTITY", "ancestry.fixture"))).toBe(1);
  });

  it("[BUILD-044] a container that is light when not worn", () => {
    const light = item("bag", { lightWhenNotWorn: true });
    const of = (state: "worn" | "carried") =>
      lines([light], [entry("bag-1", { state })]);
    expect([of("worn"), of("carried")]).toEqual([[], [["bag-1", 0.1]]]);
  });

  it("[BUILD-044] a part of the body has no Bulk, for a Tiny character too", () => {
    const fist = item("fist", {
      weapon: { category: "WEAPON_CATEGORY_UNARMED" },
    });
    const of = (quantity: number) =>
      carried(
        [fist, DUST],
        [entry("fist-1", CARRIED), entry("dust-1", { ...CARRIED, quantity })],
        { background: [sized("TINY")] },
      );
    expect([of(9), of(10)]).toEqual([0, 1]);
  });
});

describe("containers", () => {
  const filled = (
    container: JsonObject,
    quantity: number,
    how: Play = {},
    rest = {},
  ) =>
    carried(
      [container, brick()],
      [
        entry("pack-1", { ...WORN, ...rest }),
        entry("brick-1", { ...IN_PACK, quantity }),
      ],
      how,
    ) - 1;

  it("[BUILD-044] ignores its amount, and no more", () => {
    const of = (n: number) => filled(pack(2), n);
    expect([1, 2, 3, 5].map(of)).toEqual([0, 0, 1, 3]);
    expect(filled(pack(), 2)).toBe(2);
    expect(
      lines(
        [pack(2), brick()],
        [entry("pack-1", WORN), entry("brick-1", { ...IN_PACK, quantity: 3 })],
      ),
    ).toEqual([
      ["pack-1", -1],
      ["brick-1", 3],
    ]);
  });

  it("[BUILD-044] a slot without an ignored amount counts everything, modifiers or not", () => {
    const tray = item("tray", {
      slots: [{ id: "top", kind: "SLOT_KIND_UPGRADE" }],
    });
    const heavy = item("chip", {
      bulk: bulk(2),
      installsInto: ["SLOT_KIND_UPGRADE"],
    });
    const inventory = [
      entry("tray-1", CARRIED),
      entry("chip-1", { in: "tray-1" }),
    ];
    const how = { background: [moreIgnored(5)] };
    expect(carried([tray, heavy], inventory)).toBe(2);
    expect(carried([tray, heavy], inventory, how)).toBe(2);
    expect(filled(pack(), 3, how)).toBe(3);
  });

  it("[BUILD-044] CONTAINER_IGNORED_BULK raises what each container ignores", () => {
    const how = { background: [moreIgnored()] };
    expect([3, 4].map((n) => filled(pack(2), n, how))).toEqual([0, 1]);
    const less = { background: [moreIgnored(-5)] };
    expect(filled(pack(2), 3, less)).toBe(3);
    const toggled = {
      background: [moreIgnored(1, { activation: "ACTIVATION_TOGGLED" })],
    };
    expect(filled(pack(2), 3, toggled)).toBe(1);
  });

  describe("[BUILD-044] a line has its own Bulk apart from what its slots take off", () => {
    const filledWith = (quantity: number): Inventory => [
      entry("pack-1", WORN),
      entry("brick-1", { ...IN_PACK, quantity }),
    ];
    const printed = (value: number, unverified = false) => [
      value,
      undefined,
      unverified,
    ];
    const FROM = "background.fixture";

    it("though they cancel out", () => {
      expect(bulkOf([pack(1), brick()], filledWith(1)).lines).toEqual([
        {
          item: "pack-1",
          bulk: 1,
          ignored: [{ value: 1, unverified: false }],
          unverified: false,
        },
        { item: "brick-1", bulk: 1, ignored: [], unverified: false },
      ]);
    });

    it("each modifier is a part with its source, and adds only what there is to ignore", () => {
      const of = (quantity: number, ...more: JsonObject[]) =>
        ignoredIn([pack(2), brick()], filledWith(quantity), {
          background: more,
        });
      const second = { ...moreIgnored(3), id: "again" };
      expect(of(9, moreIgnored(1), second)).toEqual([
        printed(2),
        [1, FROM, false],
        [3, FROM, false],
      ]);
      expect(of(4, moreIgnored(1), second)).toEqual([
        printed(2),
        [1, FROM, false],
        [1, FROM, false],
      ]);
      expect(of(2, moreIgnored(1))).toEqual([printed(2)]);
      expect(of(9, moreIgnored(-5))).toEqual([printed(2), [-2, FROM, false]]);
      expect(of(9, sized("LARGE"), moreIgnored(1))).toEqual([
        printed(4),
        [2, FROM, false],
      ]);
    });

    it("the parts of several slots add up by source", () => {
      const two = item("pack", {
        slots: ["left", "right"].map((id) =>
          storage({ capacityBulk: bulk(9), ignoredBulk: bulk(2) }, id),
        ),
      });
      expect(
        ignoredIn(
          [two, brick()],
          [
            entry("pack-1", WORN),
            entry("brick-1", { ...IN_PACK, slot: "left", quantity: 3 }),
            entry("brick-2", { ...IN_PACK, slot: "right", quantity: 8 }),
          ],
          { background: [moreIgnored(2)] },
        ),
      ).toEqual([printed(4), [3, FROM, false]]);
    });

    it("only a part that rests on something unverified is marked", () => {
      const [rare, how] = doubted(moreIgnored(1));
      const background = [{ ...moreIgnored(1), id: "sure" }];
      const of = (quantity: number) =>
        ignoredIn([rare, pack(2), brick()], filledWith(quantity), {
          ...how,
          background,
        });
      expect(of(9)).toEqual([
        printed(2),
        [1, FROM, false],
        [1, "feat.rare", true],
      ]);
      // The verified modifier covers all there is.
      expect(of(3)).toEqual([printed(2), [1, FROM, false]]);
    });

    it("verified modifiers come first, wherever the unverified one stands", () => {
      const [rare, how] = doubted(moreIgnored(1));
      const sure = item("sure", {}, { effects: [moreIgnored(1)] });
      const of = (quantity: number) =>
        ignoredIn(
          [rare, sure, pack(2), brick()],
          [...filledWith(quantity), entry("sure-1", WORN)],
          how,
        );
      expect(of(9)).toEqual([
        printed(2),
        [1, "item.sure", false],
        [1, "feat.rare", true],
      ]);
      expect(of(3)).toEqual([printed(2), [1, "item.sure", false]]);
    });

    it("copies of one effect, of which one counts, leave nothing unverified", () => {
      const twice = feat("feat.twice", "GENERAL", { repeatable: true }, [
        moreIgnored(1, {
          modifier: {
            selector: { target: "SELECTOR_TARGET_CONTAINER_IGNORED_BULK" },
            bonusType: "BONUS_TYPE_STATUS",
            value: { constant: 1 },
          },
        }),
      ]);
      const b = bulkOf([twice, pack(2), brick()], filledWith(9), {
        background: [
          grantFixed("a", "feat.twice"),
          grantFixed("b", "feat.twice"),
        ],
      });
      expect(b.lines[0]).toMatchObject({
        ignored: [{ value: 2 }, { value: 1, source: "feat.twice" }],
        unverified: false,
      });
    });

    it("each part is unverified when the size is", () => {
      const [rare, how] = doubted(sized("LARGE"));
      expect(ignoredIn([rare, pack(2), brick()], filledWith(9), how)).toEqual([
        printed(4, true),
      ]);
    });

    it("a modifier is unverified when its value is", () => {
      const [rare, how] = doubted({
        id: "arm",
        activation: PASSIVE,
        grantHands: { add: 1 },
      });
      const reader = item(
        "reader",
        {},
        {
          effects: [
            {
              id: "more",
              activation: "ACTIVATION_WHILE_EQUIPPED",
              modifier: {
                selector: { target: "SELECTOR_TARGET_CONTAINER_IGNORED_BULK" },
                bonusType: "BONUS_TYPE_UNTYPED",
                value: { ref: { kind: "REF_KIND_HANDS" } },
              },
            },
          ],
        },
      );
      const b = bulkOf(
        [rare, reader, pack(2), brick()],
        [...filledWith(9), entry("reader-1", WORN)],
        how,
      );
      expect(b.lines[0]).toMatchObject({
        ignored: [
          { value: 2, unverified: false },
          { value: 3, source: "item.reader", unverified: true },
        ],
        unverified: true,
      });
    });
  });

  it("[BUILD-044] a light or negligible ignored amount", () => {
    const of = (b: "L" | "-", background: JsonObject[] = []) =>
      lines(
        [
          item("pack", {
            slots: [storage({ capacityBulk: bulk(20), ignoredBulk: bulk(b) })],
          }),
          brick(),
        ],
        [entry("pack-1", WORN), entry("brick-1", { ...IN_PACK, quantity: 3 })],
        { background },
      )[0];
    expect(of("L")).toEqual(["pack-1", -0.1]);
    expect(of("-")).toEqual(["brick-1", 3]);
    // Half of 1 more Bulk is nothing.
    expect(of("L", [sized("TINY"), moreIgnored()])).toEqual(["pack-1", 0.1]);
    expect(of("L", [moreIgnored()])).toEqual(["pack-1", -1.1]);
    expect(of("-", [moreIgnored()])).toEqual(["pack-1", -1]);
    expect(of("L", [sized("LARGE")])).toEqual(["pack-1", -0.2]);
    expect(of("L", [sized("TINY")])).toEqual(["pack-1", 0.1]);
  });

  it("[BUILD-044] slots that hide their contents count nothing and list nothing", () => {
    const of = (slot: JsonObject) =>
      lines(
        [
          item("pack", { bulk: bulk(1), slots: [storage(slot)] }),
          item("box", {
            bulk: bulk(1),
            slots: [storage({ capacityBulk: bulk(9) })],
          }),
          brick(),
        ],
        [
          entry("pack-1", WORN),
          entry("box-1", IN_PACK),
          entry("brick-1", { in: "box-1", quantity: 4 }),
        ],
      );
    const only = [["pack-1", 1]];
    expect(of({ bulkIncluded: true })).toEqual(only);
    expect(of({ capacityBulk: bulk(9), ignoredBulk: bulk(9) })).toEqual(only);
    expect(of({ capacityBulk: bulk(9), ignoredBulk: bulk(8) })).toHaveLength(3);
  });

  it("[BUILD-044] a slot that takes several items is one space", () => {
    const rack = item("rack", {
      slots: [
        {
          id: "rail",
          kind: "SLOT_KIND_UPGRADE",
          count: 2,
          ignoredBulk: bulk(1),
        },
      ],
    });
    const chip = item("chip", {
      bulk: bulk(2),
      installsInto: ["SLOT_KIND_UPGRADE"],
    });
    expect(
      lines(
        [rack, chip],
        [
          entry("rack-1", CARRIED),
          entry("chip-1", { in: "rack-1" }),
          entry("chip-2", { in: "rack-1" }),
        ],
      ),
    ).toContainEqual(["rack-1", -1]);
  });

  it("[BUILD-044] what finds no slot in the body counts its Bulk", () => {
    const heart = item("heart", { bulk: bulk(2), augmentation: true });
    expect(lines([heart], [entry("heart-1", { in: "body" })])).toEqual([
      ["heart-1", 2],
    ]);
  });

  it("[BUILD-044] each slot ignores its own, and one for several spaces ignores it for each", () => {
    const two = item("pack", {
      slots: [
        storage({ capacityBulk: bulk(9), ignoredBulk: bulk(2) }, "left"),
        storage({ capacityBulk: bulk(9), ignoredBulk: bulk(3) }, "right"),
      ],
    });
    const put = (left: number, right: number) =>
      carried(
        [two, brick()],
        [
          entry("pack-1", WORN),
          entry("brick-1", { ...IN_PACK, slot: "left", quantity: left }),
          entry("brick-2", { ...IN_PACK, slot: "right", quantity: right }),
        ],
      );
    expect([put(1, 4), put(4, 1), put(5, 5)]).toEqual([1, 2, 5]);
    const onlyRight = entry("brick-1", {
      ...IN_PACK,
      slot: "right",
      quantity: 5,
    });
    expect(carried([two, brick()], [entry("pack-1", WORN), onlyRight])).toBe(2);
    const many = item("pack", {
      slots: [
        storage({ capacityBulk: bulk(9), ignoredBulk: bulk(2), count: 3 }),
      ],
    });
    expect(
      carried(
        [many, brick()],
        [entry("pack-1", WORN), entry("brick-1", { ...IN_PACK, quantity: 8 })],
      ),
    ).toBe(2);
  });

  it("[BUILD-044] contents count once at any depth, each container ignoring its own", () => {
    const nested = (depth: number, quantity: number) => [
      ...Array.from({ length: depth }, (_, i) =>
        entry(`pack-${i}`, i === 0 ? WORN : { in: `pack-${i - 1}` }),
      ),
      entry("brick-1", { in: `pack-${depth - 1}`, quantity }),
    ];
    // Inside out: 5 − 2 = 3; 3 + 1 − 2 = 2; 2 + 1 − 2 = 1; and the outer pack's own 1.
    expect(carried([pack(2), brick()], nested(3, 5))).toBe(2);
    expect(carried([pack(2), brick()], nested(1, 5))).toBe(4);
    // What one container has left over doesn't help another.
    expect(
      carried(
        [pack(2), brick()],
        [
          entry("pack-1", WORN),
          entry("pack-2", CARRIED),
          entry("brick-1", { in: "pack-1", quantity: 3 }),
        ],
      ),
    ).toBe(3);
  });

  it("[BUILD-044] a slot in the body ignores what it prints, as a line of the body", () => {
    const slot = storage(
      { capacityBulk: bulk(9), ignoredBulk: bulk(1) },
      "gut",
    );
    const of = (...more: JsonObject[]) =>
      lines(
        [brick()],
        [entry("brick-1", { in: "body", slot: "gut", quantity: 3 })],
        { background: [givesSlot(slot), ...more] },
      );
    const expected = [
      ["body", -1],
      ["brick-1", 3],
    ];
    expect(of().toSorted(byText)).toEqual(expected);
    expect(of(sized("LARGE"), moreIgnored())).toContainEqual(["body", -1]);
    const two = storage({ capacityBulk: bulk(9), ignoredBulk: bulk(2) }, "gut");
    const inGut = { in: "body", slot: "gut" } as const;
    expect(
      lines([brick()], [entry("brick-1", inGut), entry("brick-2", inGut)], {
        background: [givesSlot(two)],
      }),
    ).toEqual([
      ["body", -2],
      ["brick-1", 1],
      ["brick-2", 1],
    ]);
    const hidden = storage(
      { capacityBulk: bulk(9), bulkIncluded: true },
      "gut",
    );
    expect(
      lines([brick()], [entry("brick-1", { in: "body", slot: "gut" })], {
        background: [givesSlot(hidden)],
      }),
    ).toEqual([]);
  });

  it("[BUILD-044] the lines add up to the total before rounding", () => {
    const b = bulkOf(
      [pack(2), brick(), PEN, suit(bulk(2))],
      [
        entry("pack-1", WORN),
        entry("pen-1", { ...IN_PACK, quantity: 27 }),
        entry("pack-2", { in: "pack-1" }),
        entry("brick-1", { in: "pack-2", quantity: 3 }),
        entry("suit-1", CARRIED),
        entry("pen-2", { ...CARRIED, quantity: 7 }),
      ],
    );
    // 2.7 + (1 + 3 − 2) − 2 = 2.7; 1 + 2.7 + 3 + 0.7.
    const sum = b.lines.reduce((n, l) => n + adds(l), 0);
    expect([sum, b.carried]).toEqual([74, 7]);
  });
});

describe("size", () => {
  const of = (
    size: string,
    entities: readonly JsonObject[],
    inventory: Inventory,
    ...more: JsonObject[]
  ) => carried(entities, inventory, { background: [sized(size), ...more] });

  it("[BUILD-044] for a Large character", () => {
    expect(
      of("LARGE", [PEN], [entry("pen-1", { ...CARRIED, quantity: 10 })]),
    ).toBe(1);
    expect(of("LARGE", [brick()], [entry("brick-1", CARRIED)])).toBe(2);
    expect(
      of(
        "LARGE",
        [PEN],
        [entry("pen-1", { ...CARRIED, size: "medium", quantity: 999 })],
      ),
    ).toBe(0);
    expect(of("LARGE", [suit(bulk(1))], [entry("suit-1", CARRIED)])).toBe(4);
    const tiny = { ...CARRIED, size: "tiny" };
    expect(of("LARGE", [suit(bulk(2))], [entry("suit-1", tiny)])).toBe(0);
    expect(
      of(
        "LARGE",
        [suit(bulk(2))],
        [entry("suit-1", { ...tiny, quantity: 10 })],
      ),
    ).toBe(1);
  });

  it("[BUILD-044] for a Tiny character", () => {
    const bricks = (quantity: number, value = 1) =>
      of("TINY", [brick(value)], [entry("brick-1", { ...CARRIED, quantity })]);
    expect([bricks(1), bricks(2), bricks(2, 3)]).toEqual([0, 1, 2]);
    const dust = (quantity: number, more: Inventory = []) =>
      of(
        "TINY",
        [DUST, brick()],
        [entry("dust-1", { ...CARRIED, quantity }), ...more],
      );
    expect([dust(5, [entry("brick-1", CARRIED)]), dust(10)]).toEqual([1, 1]);
    expect(
      of(
        "TINY",
        [brick(), PEN],
        [
          entry("brick-1", { ...CARRIED, size: "medium", quantity: 2 }),
          entry("pen-1", { ...CARRIED, size: "medium", quantity: 2 }),
        ],
      ),
    ).toBe(3);
    const blank = {
      id: "gizmo",
      custom: { name: "Gizmo" },
      ...CARRIED,
      quantity: 10,
    };
    expect(of("TINY", [], [blank])).toBe(1);
  });

  it("[BUILD-044] an entry without an item and a built-in part have no light Bulk for a Tiny character", () => {
    const rig = item("rig", {
      bulk: bulk(9),
      builtIn: [{ id: "dust", itemId: "item.dust" }],
    });
    const b = bulkOf(
      [rig, DUST],
      [
        entry("gone-1", { ...CARRIED, quantity: 10 }),
        entry("rig-1", { ...CARRIED, size: "medium" }),
      ],
      { background: [sized("TINY")] },
    );
    expect(b.lines.map((l) => [l.item, adds(l) / 10])).toEqual([["rig-1", 9]]);
  });

  it("[BUILD-044] for Huge and Gargantuan characters", () => {
    const one = (size: string, made: string) =>
      lines([brick()], [entry("brick-1", { ...CARRIED, size: made })], {
        background: [sized(size)],
      });
    expect(one("HUGE", "huge")).toEqual([["brick-1", 4]]);
    expect(one("HUGE", "large")).toEqual([["brick-1", 0.1]]);
    expect(one("HUGE", "medium")).toEqual([]);
    expect(one("GARGANTUAN", "huge")).toEqual([["brick-1", 0.1]]);
    expect(one("GARGANTUAN", "large")).toEqual([]);
  });

  it("[BUILD-044] a container ignores by the character's size, whatever its own", () => {
    /** The pack's contents count 2 less for each Bulk in `ignores`. */
    const ignores = (
      size: string,
      made: string,
      printed: number,
      ...more: JsonObject[]
    ) => {
      const inventory = [
        entry("pack-1", { ...WORN, size: made }),
        entry("brick-1", { ...IN_PACK, size: size.toLowerCase(), quantity: 5 }),
      ];
      const at = (n?: number) =>
        of(
          size,
          [pack(n, { bulk: bulk("-") }), brick(4)],
          inventory,
          ...(n === undefined ? [] : more),
        );
      return at() - at(printed);
    };
    expect(ignores("MEDIUM", "large", 2)).toBe(2);
    expect(ignores("LARGE", "large", 2)).toBe(4);
    expect(ignores("LARGE", "large", 2, moreIgnored())).toBe(6);
    expect(ignores("TINY", "tiny", 3)).toBe(1);
    expect(ignores("TINY", "tiny", 2, moreIgnored())).toBe(1);
  });

  it("[BUILD-044] a character without a size counts as Medium", () => {
    const b = sizeless([brick(), PEN], {
      inventory: [
        entry("brick-1", { ...CARRIED, quantity: 2 }),
        entry("pen-1", { ...CARRIED, quantity: 9 }),
      ],
    });
    expect(b.sheet.bulk.carried).toBe(2);
    const of = (s: Stat) => s.base.map((p) => p.label);
    expect(of(b.sheet.bulk.encumbered)).toEqual(["base", "strength"]);
    expect(marks(b)).toEqual([]);
  });
});

describe("unverified", () => {
  it("[BUILD-044] an unverified item marks its line and the total, not the limits", () => {
    const odd = item("odd", { bulk: bulk(1) }, UNCOMMON);
    const none = item("speck", { bulk: bulk("-") }, UNCOMMON);
    const of = (...names: string[]) =>
      marks(
        carry([odd, none, brick()], {
          inventory: names.map((n) => entry(n, CARRIED)),
        }),
      );
    expect(of("odd-1", "brick-1")).toEqual(["odd-1", "carried"]);
    expect(of("speck-1", "brick-1")).toEqual([]);
    expect(of("brick-1")).toEqual([]);
  });

  it("[BUILD-044] only a change of Bulk marks the line, not one that leaves it alone", () => {
    const of = (change: JsonObject) => {
      const [rare, how] = doubted({
        id: "change",
        activation: PASSIVE,
        modifyItem: { items: {}, ...change },
      });
      return marks(
        carry([rare, brick(2)], {
          ...how,
          inventory: [entry("brick-1", CARRIED)],
        }),
      );
    };
    expect(of({ bulk: bulk(1) })).toEqual(["brick-1", "carried"]);
    expect(of({ bulk: bulk("-") })).toEqual(["brick-1", "carried"]);
    expect(of({ addTraits: [{ name: "fixture" }] })).toEqual([]);
    const changed = carry([brick(2)], {
      background: [
        {
          id: "change",
          activation: PASSIVE,
          modifyItem: { items: {}, bulk: bulk(1) },
        },
      ],
      inventory: [entry("brick-1", CARRIED)],
    });
    expect(marks(changed)).toEqual([]);
  });

  it("[BUILD-044] unverified worn-armor reductions mark only armor they change", () => {
    const of = (
      b: number,
      strengthRequirement: number,
      state: "worn" | "carried",
    ) => {
      const [rare, how] = doubted(strong({ reduceWornBulk: 1 }));
      return marks(
        carry([rare, suit(bulk(b), { strengthRequirement }), brick()], {
          ...how,
          inventory: [entry("suit-1", { state }), entry("brick-1", CARRIED)],
        }),
      );
    };
    expect(of(2, 2, "worn")).toEqual(["suit-1", "carried"]);
    expect(of(1, 2, "worn")).toEqual([]);
    expect(of(2, 3, "worn")).toEqual([]);
    expect(of(2, 2, "carried")).toEqual([]);
  });

  it("[BUILD-044] an unverified ignored amount marks the container only when it matters", () => {
    const of = (quantity: number) => {
      const [rare, how] = doubted(moreIgnored());
      return marks(
        carry([rare, pack(2), brick()], {
          ...how,
          inventory: [
            entry("pack-1", WORN),
            entry("brick-1", { ...IN_PACK, quantity }),
          ],
        }),
      );
    };
    expect(of(3)).toEqual(["pack-1", "carried"]);
    expect(of(2)).toEqual([]);
  });

  it("[BUILD-044] an unverified item in a container marks what the container ignores when that changes", () => {
    const odd = item("odd", { bulk: bulk(1) }, UNCOMMON);
    const of = (bricks: number) =>
      marks(
        carry([odd, pack(2), brick()], {
          inventory: [
            entry("pack-1", WORN),
            entry("odd-1", IN_PACK),
            entry("brick-1", { ...IN_PACK, quantity: bricks }),
          ],
        }),
      );
    expect(of(1)).toEqual(["pack-1", "odd-1"]);
    expect(of(2)).toEqual(["odd-1", "carried"]);
  });

  it("[BUILD-044] an unverified container is marked though it ignores as much Bulk as it has", () => {
    const odd = item(
      "pack",
      {
        bulk: bulk(1),
        slots: [storage({ capacityBulk: bulk(9), ignoredBulk: bulk(1) })],
      },
      UNCOMMON,
    );
    const b = carry([odd, brick()], {
      inventory: [entry("pack-1", WORN), entry("brick-1", IN_PACK)],
    });
    expect(b.sheet.bulk.lines[0]).toEqual({
      item: "pack-1",
      bulk: 1,
      ignored: [{ value: 1, unverified: true }],
      unverified: true,
    });
  });

  it("[BUILD-044] an unverified container that hides its contents shows them, less what it takes", () => {
    const voidBag = item(
      "pack",
      { slots: [storage({ capacityBulk: bulk(9), ignoredBulk: bulk(9) })] },
      UNCOMMON,
    );
    const b = carry([voidBag, brick()], {
      inventory: [
        entry("pack-1", WORN),
        entry("brick-1", { ...IN_PACK, quantity: 3 }),
      ],
    });
    expect(b.sheet.bulk).toMatchObject({
      carried: 0,
      unverified: true,
      lines: [
        { item: "pack-1", bulk: 0, ignored: [{ value: 3 }], unverified: true },
        { item: "brick-1", bulk: 3, unverified: false },
      ],
    });
  });

  it("[BUILD-044] a slot from an unverified source is in doubt, in an item and in the body", () => {
    const slot = storage(
      { capacityBulk: bulk(9), ignoredBulk: bulk(1) },
      "extra",
    );
    const inItem = doubted(
      givesSlot(slot, { items: { itemIds: ["item.box"] } }),
    );
    const box = item("box", { bulk: bulk(1) });
    expect(
      marks(
        carry([inItem[0], box, brick()], {
          ...inItem[1],
          inventory: [
            entry("box-1", WORN),
            entry("brick-1", { in: "box-1", slot: "extra" }),
          ],
        }),
      ),
    ).toEqual(["box-1", "carried"]);
    const inBody = doubted(givesSlot(slot));
    expect(
      marks(
        carry([inBody[0], brick()], {
          ...inBody[1],
          inventory: [entry("brick-1", { in: "body", slot: "extra" })],
        }),
      ),
    ).toEqual(["body", "carried"]);
  });

  it("[BUILD-044] [BUILD-049] a slot from an unverified source that leaves out its contents still lists them", () => {
    const [rare, how] = doubted(
      givesSlot(
        storage({ capacityBulk: bulk(9), bulkIncluded: true }, "extra"),
      ),
    );
    const b = bulkOf(
      [rare, brick()],
      [entry("brick-1", { in: "body", slot: "extra" })],
      how,
    );
    expect(b.lines.map((l) => [l.item, l.bulk])).toContainEqual(["brick-1", 1]);
    expect(b.unverified).toBe(true);
  });

  it("[BUILD-044] an unverified size marks everything that counts by it", () => {
    const of = (size: string, inventory: Inventory) => {
      const [rare, how] = doubted(sized(size));
      return marks(carry([rare, brick()], { ...how, inventory }));
    };
    const one = [entry("brick-1", { ...CARRIED, size: "medium" })];
    expect(of("TINY", one)).toEqual(["encumbered", "maximum"]);
    expect(of("SMALL", one)).toEqual([]);
    expect(of("LARGE", [])).toEqual(["encumbered", "maximum"]);
    // A light item, which counts nothing for a Large character.
    const [rare, how] = doubted(sized("LARGE"));
    const pens = { ...CARRIED, size: "medium", quantity: 20 };
    expect(
      carry([rare, PEN], { ...how, inventory: [entry("pen-1", pens)] }).sheet
        .bulk,
    ).toMatchObject({ carried: 0, unverified: true });
  });

  it("[BUILD-044] an unverified size doesn't mark the total when nothing can count", () => {
    const [rare, how] = doubted(sized("TINY"));
    const fist = item("fist", {
      weapon: { category: "WEAPON_CATEGORY_UNARMED" },
    });
    const inventory = [entry("fist-1", CARRIED), entry("gone-1", CARRIED)];
    expect(marks(carry([rare, fist], { ...how, inventory }))).toEqual([
      "encumbered",
      "maximum",
    ]);
  });

  it("[BUILD-044] a size is in doubt with what decides it: the ancestry, or the last change of it", () => {
    const giant = (size: string, extra: JsonObject = {}) =>
      entity("ancestry.giant", { ancestry: { hp: 8, size }, ...extra });
    const of = (ancestry: JsonObject, ...background: JsonObject[]) => {
      const { encumbered } = ofAncestry("ancestry.giant", [ancestry], {
        background,
      }).sheet.bulk;
      return [
        encumbered.base.find((p) => p.label === "size")?.source,
        encumbered.unverified,
      ];
    };
    const steps = (n: number): JsonObject => ({
      id: "grows",
      activation: PASSIVE,
      setSize: { steps: n, limit: "SIZE_GARGANTUAN" },
    });
    expect(of(giant("SIZE_LARGE"))).toEqual(["ancestry.giant", false]);
    expect(of(giant("SIZE_LARGE", UNCOMMON))).toEqual(["ancestry.giant", true]);
    expect(of(giant("SIZE_SMALL", UNCOMMON))).toEqual([undefined, false]);
    // A size of its own replaces the ancestry's, and steps count from it.
    expect(of(giant("SIZE_LARGE", UNCOMMON), sized("HUGE"))).toEqual([
      "background.fixture",
      false,
    ]);
    expect(of(giant("SIZE_LARGE", UNCOMMON), steps(1))).toEqual([
      "background.fixture",
      true,
    ]);
    expect(of(giant("SIZE_LARGE"), steps(1))).toEqual([
      "background.fixture",
      false,
    ]);
  });

  it("[BUILD-044] a line is unverified exactly when the Bulk differs from what verified changes give", () => {
    const of = (...unverified: JsonObject[]) => {
      const [rare, how] = doubted(
        ...unverified.map((c, i) => ({
          id: `c${i}`,
          activation: PASSIVE,
          modifyItem: { items: {}, ...c },
        })),
      );
      return marks(
        carry([rare, brick(2)], {
          ...how,
          background: [
            {
              id: "v",
              activation: PASSIVE,
              modifyItem: { items: {}, bulk: bulk(4) },
            },
          ],
          inventory: [entry("brick-1", CARRIED)],
        }),
      );
    };
    expect(of({ bulk: bulk(2) })).toEqual(["brick-1", "carried"]);
    expect(of({ bulk: bulk(4) })).toEqual([]);
    expect(of({ addTraits: [{ name: "tech" }] })).toEqual([]);
  });

  it("[BUILD-044] what a slot ignores only by an unverified grade is unverified", () => {
    const slots = (ignores: number) => [
      storage({ capacityBulk: bulk(20), ignoredBulk: bulk(ignores) }),
    ];
    const graded = item("pack", {
      bulk: bulk(1),
      slots: slots(1),
      variants: [
        variant("COMMERCIAL"),
        variant("TACTICAL", { slots: slots(2) }),
      ],
    });
    const of = (bricks: number) => {
      const [rare, how] = doubted(
        upgrade("TACTICAL", { itemIds: ["item.pack"] }),
      );
      return marks(
        carry([rare, graded, brick()], {
          ...how,
          inventory: [
            entry("pack-1", WORN),
            entry("brick-1", { ...IN_PACK, quantity: bricks }),
          ],
        }),
      );
    };
    expect(of(1)).toEqual([]);
    expect(of(2)).toEqual(["pack-1", "carried"]);
  });

  it("[BUILD-044] so is a change that only an unverified grade of an ungraded item lets in", () => {
    const [rare, how] = doubted(
      upgrade("TACTICAL", { itemIds: ["item.pack"] }),
    );
    const heavier = {
      id: "heavier",
      activation: PASSIVE,
      modifyItem: { items: { grades: ["ITEM_GRADE_TACTICAL"] }, bulk: bulk(3) },
    };
    const b = carry([rare, pack()], {
      ...how,
      background: [heavier],
      inventory: [entry("pack-1", WORN)],
    });
    expect(b.sheet.bulk.carried).toBe(3);
    expect(marks(b)).toEqual(["pack-1", "carried"]);
  });

  it("[BUILD-044] so is all that a slot ignores when only the unverified grade has the slot", () => {
    const slot = storage({ capacityBulk: bulk(20), ignoredBulk: bulk(1) });
    const graded = item("pack", {
      bulk: bulk(1),
      variants: [variant("COMMERCIAL"), variant("TACTICAL", { slots: [slot] })],
    });
    const [rare, how] = doubted(
      upgrade("TACTICAL", { itemIds: ["item.pack"] }),
    );
    const inventory = [entry("pack-1", WORN), entry("brick-1", IN_PACK)];
    expect(ignoredIn([rare, graded, brick()], inventory, how)).toEqual([
      [1, undefined, true],
    ]);
  });

  it("[BUILD-044] an unverified limit modifier marks its limit", () => {
    const [rare, how] = doubted(modifier("up", "BULK_LIMIT", 2, {}, "maximum"));
    expect(marks(carry([rare], how))).toEqual(["maximum"]);
  });
});

describe("load", () => {
  const GEAR = [pack(2), brick(), PEN];
  const DEEP = item("pack", {
    bulk: bulk(1),
    slots: [storage({ capacityBulk: bulk(99), ignoredBulk: bulk(2) })],
  });
  /** `entries` entries in chains of 50. */
  const chains = (entries: number) =>
    Array.from({ length: entries }, (_, i) =>
      entry(`pack-${i}`, i % 50 === 0 ? CARRIED : { in: `pack-${i - 1}` }),
    );

  it("[BUILD-044] 500 entries nested 50 deep", () => {
    // The innermost pack holds nothing; every other ignores the 1 Bulk inside it.
    const b = carry([DEEP], { inventory: chains(500) });
    expect(b.problems.map((p) => p.kind)).toEqual(["encumbered"]);
    expect(b.sheet.bulk.carried).toBe(10);
  });

  it("[BUILD-044] the order of unrelated entries changes nothing", () => {
    const inventory = [
      entry("pack-1", WORN),
      entry("pen-1", { ...IN_PACK, quantity: 17 }),
      entry("brick-1", { ...IN_PACK, quantity: 4 }),
      entry("pack-2", { in: "pack-1" }),
      entry("pen-2", { in: "pack-2", quantity: 6 }),
      entry("pen-3", { ...CARRIED, quantity: 8 }),
    ];
    const of = (list: Inventory) => {
      const { lines: all, ...rest } = bulkOf(GEAR, list);
      return {
        ...rest,
        lines: all.toSorted((a, b) => (a.item < b.item ? -1 : 1)),
      };
    };
    const expected = of(inventory);
    expect(of(inventory.toReversed())).toEqual(expected);
    expect(of([...inventory.slice(3), ...inventory.slice(0, 3)])).toEqual(
      expected,
    );
  });
});

describe("two of one item", () => {
  /** An upgrade that raises both limits, by 1 as printed and by 2 at the tactical grade. */
  const limitsBy = (grade: string, n: number): JsonObject[] =>
    ["encumbered", "maximum"].map((key) =>
      modifier(
        key,
        "BULK_LIMIT",
        n,
        {
          activation: "ACTIVATION_WHILE_EQUIPPED",
          when: {
            term: {
              kind: "TERM_KIND_GEAR",
              items: {
                itemIds: ["item.lifter"],
                grades: [`ITEM_GRADE_${grade}`],
              },
              states: ["ITEM_STATE_WORN"],
            },
          },
        },
        key,
      ),
    );
  const lifter = item(
    "lifter",
    {
      installsInto: ["SLOT_KIND_UPGRADE"],
      installHost: [{ armor: [{}] }],
      variants: [
        variant("COMMERCIAL"),
        variant("TACTICAL", { effects: limitsBy("TACTICAL", 2) }),
      ],
    },
    { effects: limitsBy("COMMERCIAL", 1) },
  );

  /** A character with Strength +0: no class, and no boost to it. */
  const unboosted = (grades: readonly string[]): Build => {
    const { file, ruleset } = character(
      [suit(bulk(1), { upgradeSlots: 2 }), lifter],
      {
        inventory: [
          entry("suit-1", WORN),
          ...grades.map((grade, i) =>
            entry(`lifter-${i}`, { in: "suit-1", grade }),
          ),
        ],
      },
    );
    const choices = file.choices
      .filter((c) => c.slot !== "character/class")
      .map((c) => ({
        ...c,
        picks: c.picks.map((p) =>
          typeof p === "object" &&
          "attribute" in p &&
          p.attribute === "strength"
            ? { attribute: "charisma" as const }
            : p,
        ),
      }));
    return build({ ...file, choices }, ruleset);
  };

  it("[BUILD-023] two load lifters raise each limit by the higher one only", () => {
    const b = unboosted(["commercial", "tactical"]);
    expect(b.sheet.attributes.strength.modifier).toBe(0);
    expect(limits(b)).toEqual([7, 12]);
    expect(
      b.sheet.bulk.encumbered.modifiers.map((m) => [m.value, m.status]),
    ).toEqual([
      [1, "suppressed"],
      [2, "applied"],
    ]);
    expect(limits(unboosted(["tactical", "commercial"]))).toEqual([7, 12]);
    expect(limits(unboosted(["commercial", "commercial"]))).toEqual([6, 11]);
  });

  it("[BUILD-023] a granted copy counts as the same item as one from the inventory", () => {
    const charm = item(
      "charm",
      {},
      {
        effects: [modifier("more", "BULK_LIMIT", 1, {}, "encumbered")],
      },
    );
    const b = carry([charm], {
      background: [grantFixed("charm", "item.charm")],
      inventory: [entry("charm-1", WORN)],
    });
    expect(b.problems).toEqual([]);
    expect(
      b.sheet.bulk.encumbered.modifiers.map((m) => [m.source, m.status]),
    ).toEqual([
      ["item.charm", "applied"],
      ["item.charm", "suppressed"],
    ]);
  });
});
