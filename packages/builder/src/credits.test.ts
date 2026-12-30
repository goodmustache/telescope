import type { JsonObject } from "@bufbuild/protobuf";
import type { InventoryEntry } from "@telescope/character";
import { describe, expect, it } from "vitest";
import {
  feat,
  grantFixed,
  modifier,
  temporarily,
} from "../test/fixtures/build.ts";
import { kinds, spend, type Spend } from "../test/fixtures/credits.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry, equip } from "../test/fixtures/loadout.ts";
import { wealth } from "./credits.ts";
import type { Gear } from "./gear.ts";
import { item, upgrade, variant } from "./owned.testing.ts";

const price = (credits: number): JsonObject => ({ price: { credits } });
const pistol = item("pistol", {
  ...price(30),
  hands: 1,
  weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
});
const ammo = item("ammo", price(2));
const crate = item("crate", price(25));
const graded = item("suit", {
  ...price(10),
  variants: [
    variant("COMMERCIAL", price(10)),
    variant("TACTICAL", { ...price(60), level: 2 }),
    variant("ADVANCED", { level: 4 }),
  ],
});
const gem = item("gem", price(100));
const jewel = item("jewel", price(180));
const relic = item("relic", { price: { notForSale: true } });
const UNCOMMON = { rarity: "RARITY_UNCOMMON" };

/** What is spent and each line, as `<address> <credits>`. */
const cost = (entities: readonly JsonObject[], how: Spend = {}) => {
  const { wealth } = spend(entities, how).sheet;
  expect(wealth.spent).toBe(wealth.lines.reduce((n, l) => n + l.credits, 0));
  expect(wealth.budget).toBe(
    wealth.budgetParts.reduce((n, p) => n + p.value, 0),
  );
  expect(wealth.left).toBe(wealth.budget - wealth.spent);
  return wealth.lines.map((l) => `${l.item} ${l.credits}`);
};
const gemOf = (extra: JsonObject = {}, what = "item.gem"): JsonObject => ({
  id: "gift",
  activation: "ACTIVATION_PASSIVE",
  grantEntity: { entityId: what, ...extra },
});

/** The address of the one granted item. */
const giftAddress = (entities: readonly JsonObject[], how: Spend): string => {
  const granted = spend(entities, how).items.filter(
    (i) => i.origin === "granted",
  );
  if (granted.length !== 1) throw new Error("one granted item expected");
  return granted[0]?.address ?? "";
};

describe("the budget", () => {
  it("[BUILD-039] is the starting wealth, its modifiers and the file's credits", () => {
    const b = spend([], {
      background: [modifier("rich", "STARTING_WEALTH", 50)],
      credits: [
        { amount: 100, note: "a job" },
        { amount: -20, note: "a fine" },
      ],
    });
    expect(b.sheet.wealth).toEqual({
      budget: 280,
      spent: 0,
      left: 280,
      upb: 0,
      upbUnverified: false,
      unverified: false,
      budgetParts: [
        {
          label: "starting wealth",
          value: 150,
          source: "progression.fixture",
          unverified: false,
        },
        {
          label: "Sample background.fixture",
          value: 50,
          source: "background.fixture",
          unverified: false,
        },
        { label: "a job", value: 100, unverified: false },
        { label: "a fine", value: -20, unverified: false },
      ],
      lines: [],
    });
  });

  it("[BUILD-039] counts the modifiers that apply after stacking, and no situational one", () => {
    const typed = (id: string, value: number, extra: JsonObject = {}) => {
      const base = modifier(id, "STARTING_WEALTH", value);
      return {
        ...base,
        ...extra,
        modifier: {
          ...(base["modifier"] as JsonObject),
          bonusType: "BONUS_TYPE_STATUS",
        },
      };
    };
    const { budget, budgetParts } = spend([], {
      background: [
        typed("small", 5),
        typed("big", 50),
        typed("maybe", 70, { activation: "ACTIVATION_TOGGLED" }),
      ],
    }).sheet.wealth;
    expect(budget).toBe(200);
    expect(budgetParts.map((p) => p.value)).toEqual([150, 50]);
  });

  it("[BUILD-039] marks the part an unverified feat gives, and the budget", () => {
    const rare = feat(
      "feat.rare",
      "GENERAL",
      {},
      [modifier("rich", "STARTING_WEALTH", 50)],
      UNCOMMON,
    );
    const { unverified, budgetParts } = spend([rare], {
      feats: ["feat.rare"],
    }).sheet.wealth;
    expect(unverified).toBe(true);
    expect(budgetParts.map((p) => p.unverified)).toEqual([false, true]);
  });

  it("[BUILD-039] marks the part of the starting wealth when its progression is unverified", () => {
    const { state } = equip([
      entity("progression.fixture", {
        progression: { startingWealth: { credits: 150 } },
      }),
    ]);
    const source = "progression.fixture";
    const at = (...unverified: string[]) =>
      wealth({
        file: { grantedGear: [], inventory: [], credits: [] },
        state,
        loadout: { items: [] },
        unverifiedItems: new Set(),
        unverified: new Set(unverified),
        sources: [],
      } as unknown as Gear).value.budgetParts.map((p) => p.unverified);
    expect(at()).toEqual([false]);
    expect(at(source)).toEqual([true]);
  });

  it("[BUILD-039] without a starting wealth in the data is the sum of the other parts, and nothing is over it", () => {
    const b = spend([jewel], {
      progression: {},
      inventory: [entry("jewel-1")],
    });
    expect(b.sheet.wealth).toMatchObject({
      budget: 0,
      spent: 180,
      left: -180,
      budgetParts: [],
    });
    expect(kinds(b)).not.toContain("over-budget");
  });

  it("[BUILD-039] a starting wealth of 0 is a budget", () => {
    const b = spend([ammo], {
      progression: { startingWealth: {} },
      inventory: [entry("ammo-1")],
    });
    expect(b.sheet.wealth.budgetParts).toHaveLength(1);
    expect(kinds(b)).toContain("over-budget");
  });
});

describe("what a bought item costs", () => {
  it("[BUILD-039] its price times its quantity", () => {
    const how = {
      inventory: [entry("pistol-1"), entry("ammo-1", { quantity: 5 })],
    };
    expect(cost([pistol, ammo], how)).toEqual(["pistol-1 30", "ammo-1 10"]);
    expect(spend([pistol, ammo], how).sheet.wealth.left).toBe(110);
  });

  it("[BUILD-039] nothing when found, without a price or unknown", () => {
    const plain = item("plain");
    expect(
      cost([pistol, plain], {
        inventory: [
          entry("pistol-1", { acquired: "found" }),
          entry("plain-1"),
          entry("lost-1"),
        ],
      }),
    ).toEqual([]);
  });

  it("[BUILD-039] the price of its grade, the item's when the grade has none", () => {
    expect(
      cost([graded], {
        inventory: [
          entry("suit-1"),
          entry("suit-2", { grade: "tactical" }),
          entry("suit-3", { grade: "advanced" }),
          entry("suit-4", { grade: "no-such" }),
        ],
      }),
    ).toEqual(["suit-1 10", "suit-2 60", "suit-3 10", "suit-4 10"]);
  });

  it("[BUILD-039] not the grade that an effect raised it to", () => {
    expect(
      cost([graded], {
        background: [upgrade("TACTICAL", { itemIds: ["item.suit"] })],
        inventory: [entry("suit-1"), entry("suit-2", { grade: "tactical" })],
      }),
    ).toEqual(["suit-1 10", "suit-2 60"]);
  });

  it.each([
    ["tiny", 25],
    ["medium", 25],
    ["large", 25],
    ["huge", 100],
    ["gargantuan", 200],
  ])("[BUILD-039] made for a %s creature: %i", (size, credits) => {
    expect(cost([crate], { inventory: [entry("crate-1", { size })] })).toEqual([
      `crate-1 ${credits}`,
    ]);
  });

  it("[BUILD-039] half when shoddy, rounded down for each", () => {
    expect(
      cost([crate], {
        inventory: [
          entry("crate-1", { shoddy: true }),
          entry("crate-2", { shoddy: true, quantity: 3 }),
          entry("crate-3", { shoddy: true, size: "huge" }),
        ],
      }),
    ).toEqual(["crate-1 12", "crate-2 36", "crate-3 50"]);
  });

  it("[BUILD-039] the same elsewhere and on a companion", () => {
    expect(
      cost([crate], {
        inventory: [
          entry("crate-1", { state: "elsewhere" }),
          entry("crate-2", { in: "companion:rover" }),
        ],
      }),
    ).toEqual(["crate-1 25", "crate-2 25"]);
  });

  it("[BUILD-039] a custom item's own price", () => {
    const how: Spend = {
      inventory: [
        { id: "box-1", custom: { name: "Box", price: 7 }, quantity: 2 },
        { id: "box-2", custom: { name: "Box" } },
        { id: "box-3", custom: { name: "Box", price: 7 }, acquired: "found" },
      ],
    };
    expect(cost([], how)).toEqual(["box-1 14"]);
    const b = spend([], how);
    expect(b.sheet.wealth.upb).toBe(0);
    expect(kinds(b)).not.toContain("not-for-sale");
  });

  it("[BUILD-039] a built-in part costs nothing, unless it is replaced by a dearer one", () => {
    const kit = item("kit", {
      ...price(40),
      builtIn: [{ id: "core", itemId: "item.gem" }],
    });
    expect(cost([kit, gem], { inventory: [entry("kit-1")] })).toEqual([
      "kit-1 40",
    ]);
    expect(
      cost([kit, gem, jewel], {
        inventory: [entry("kit-1")],
        grantedGear: [{ of: "kit-1+core", item: "item.jewel" }],
      }),
    ).toEqual(["kit-1 40", "kit-1+core 80"]);
  });

  it("[BUILD-039] a built-in part that keeps its grade costs what its new item has at that grade", () => {
    const other = item("other", {
      variants: [
        variant("COMMERCIAL", price(5)),
        variant("TACTICAL", price(90)),
      ],
    });
    const kit = item("kit", {
      builtIn: [
        { id: "core", itemId: "item.suit", grade: "ITEM_GRADE_TACTICAL" },
      ],
    });
    expect(
      cost([kit, graded, other], {
        inventory: [entry("kit-1")],
        grantedGear: [{ of: "kit-1+core", item: "item.other" }],
      }),
    ).toEqual(["kit-1+core 30"]);
  });

  it("[BUILD-039] a replaced part costs the difference in each of a stack of hosts", () => {
    const kit = item("kit", {
      ...price(40),
      builtIn: [{ id: "core", itemId: "item.cell" }],
    });
    const cell = item("cell", {
      ...price(10),
      builtIn: [{ id: "gem", itemId: "item.gem" }],
    });
    const other = item("other", price(100));
    const at = (quantity: number, of: string, what: string) =>
      cost([kit, cell, gem, jewel, other], {
        inventory: [entry("kit-1", { quantity })],
        grantedGear: [{ of, item: what }],
      });
    expect(at(1, "kit-1+core", "item.other")).toEqual([
      "kit-1 40",
      "kit-1+core 90",
    ]);
    expect(at(3, "kit-1+core", "item.other")).toEqual([
      "kit-1 120",
      "kit-1+core 270",
    ]);
    expect(at(3, "kit-1+core+gem", "item.jewel")).toEqual([
      "kit-1 120",
      "kit-1+core+gem 240",
    ]);
  });

  it("[BUILD-039] what an entry puts in a stack of items is bought once", () => {
    const rack = item("rack", {
      slots: [{ id: "bay", kind: "SLOT_KIND_UPGRADE" }],
    });
    const scope = item("scope", {
      ...price(20),
      installsInto: ["SLOT_KIND_UPGRADE"],
      builtIn: [{ id: "lens", itemId: "item.gem" }],
    });
    expect(
      cost([rack, scope, gem, jewel], {
        inventory: [
          entry("rack-1", { quantity: 3 }),
          entry("scope-1", { in: "rack-1", slot: "bay" }),
        ],
        grantedGear: [{ of: "scope-1+lens", item: "item.jewel" }],
      }),
    ).toEqual(["scope-1 20", "scope-1+lens 80"]);
  });

  it("[BUILD-039] an unverified item marks its line and the sum", () => {
    const rare = item("rare", price(9), UNCOMMON);
    const { wealth } = spend([rare, ammo], {
      inventory: [entry("ammo-1"), entry("rare-1")],
    }).sheet;
    expect(wealth.unverified).toBe(true);
    expect(wealth.lines.map((l) => l.unverified)).toEqual([false, true]);
    expect(
      spend([rare], { inventory: [entry("rare-1", { acquired: "found" })] })
        .sheet.wealth.unverified,
    ).toBe(false);
  });

  it("[BUILD-039] UPBs are listed and not spent", () => {
    const base = item("base", { price: { upb: 10 } });
    const { wealth } = spend([base], {
      inventory: [
        entry("base-1", { quantity: 3 }),
        entry("base-2", { acquired: "found" }),
      ],
    }).sheet;
    expect(wealth).toMatchObject({ upb: 40, spent: 0, lines: [] });
  });

  it("[BUILD-039] a price in UPBs follows size and condition as one in credits", () => {
    const base = item("base", { price: { upb: 5 } });
    const upb = (extra: Partial<InventoryEntry>) =>
      spend([base], { inventory: [entry("base-1", extra)] }).sheet.wealth.upb;
    expect(upb({ size: "huge" })).toBe(20);
    expect(upb({ size: "gargantuan" })).toBe(40);
    expect(upb({ shoddy: true, quantity: 3 })).toBe(6);
    expect(upb({ shoddy: true, size: "huge", quantity: 2 })).toBe(20);
  });

  it("[BUILD-039] the UPBs of a part count in each of a stack of hosts", () => {
    const base = item("base", { price: { upb: 5 } });
    const kit = item("kit", {
      price: { upb: 1 },
      builtIn: [{ id: "core", itemId: "item.base" }],
    });
    expect(
      spend([base, kit], { inventory: [entry("kit-1", { quantity: 3 })] }).sheet
        .wealth.upb,
    ).toBe(18);
  });
});

describe("what a granted item costs", () => {
  const background = [gemOf()];
  const address = giftAddress([gem], { background });
  const swap = (of: string, rest: JsonObject = {}) =>
    ({ background, grantedGear: [{ of, ...rest }] }) as Spend;

  it("[BUILD-039] nothing, and the difference once upgraded", () => {
    const ring = item("ring", price(60));
    const all = [gem, jewel, ring];
    expect(cost(all, { background })).toEqual([]);
    expect(cost(all, swap(address, { item: "item.jewel" }))).toEqual([
      `${address} 80`,
    ]);
    expect(cost(all, swap(address, { item: "item.ring" }))).toEqual([]);
    expect(
      cost(all, swap(address, { item: "item.jewel", acquired: "found" })),
    ).toEqual([]);
  });

  it("[BUILD-039] the difference between its grades", () => {
    const how = { background: [gemOf({}, "item.suit")] };
    const of = giftAddress([graded], how);
    expect(
      cost([graded], { ...how, grantedGear: [{ of, grade: "tactical" }] }),
    ).toEqual([`${of} 50`]);
    const high = {
      background: [gemOf({ grade: "ITEM_GRADE_TACTICAL" }, "item.suit")],
    };
    expect(cost([graded], high)).toEqual([]);
    expect(
      cost([graded], { ...high, grantedGear: [{ of, grade: "tactical" }] }),
    ).toEqual([]);
  });

  it("[BUILD-039] a grade an effect gave it is neither paid for nor taken off", () => {
    const how = {
      background: [
        gemOf({}, "item.suit"),
        upgrade("TACTICAL", { itemIds: ["item.suit"] }),
      ],
    };
    const of = giftAddress([graded], how);
    expect(cost([graded], how)).toEqual([]);
    expect(
      cost([graded, jewel], {
        ...how,
        grantedGear: [{ of, item: "item.jewel" }],
      }),
    ).toEqual([`${of} 170`]);
  });

  it("[BUILD-039] four times the difference for a Huge character", () => {
    const huge: JsonObject = {
      id: "grow",
      activation: "ACTIVATION_PASSIVE",
      setSize: { size: "SIZE_HUGE" },
    };
    expect(
      cost([gem, jewel], {
        background: [huge, gemOf()],
        grantedGear: [{ of: address, item: "item.jewel" }],
      }),
    ).toEqual([`${address} 320`]);
  });
});

describe("a grant that is free the first time only", () => {
  const chip = item("chip", { ...price(20), level: 1 });
  const dear = item("dear", { ...price(70), level: 2 });
  const lucky = (id: string, what: string): JsonObject =>
    feat(id, "GENERAL", { repeatable: true }, [
      {
        id: "gift",
        activation: "ACTIVATION_PASSIVE",
        grantEntity: {
          entityId: what,
          separate: true,
          charge: "ITEM_CHARGE_FREE_FIRST_INSTANCE",
        },
      },
    ]);
  /** `n` feats, each of which gives an instance of `what`, and the background that gives them, the last one first. */
  const wraps = (n: number, what = "feat.lucky") => {
    const ids = Array.from({ length: n }, (_, i) => `feat.wrap-${i}`);
    return {
      feats: ids.map((id) => feat(id, "GENERAL", {}, [grantFixed("w", what)])),
      background: ids.toReversed().map((id, i) => grantFixed(`g${i}`, id)),
    };
  };

  it("[BUILD-039] the first instance's is free, and each later one is paid for", () => {
    const all = [chip, lucky("feat.lucky", "item.chip")];
    const once = wraps(1);
    const { feats, background } = wraps(2);
    expect(
      cost([...all, ...once.feats], { background: once.background }),
    ).toEqual([]);
    const two = spend([...all, ...feats], { background });
    const granted = two.items.filter((i) => i.origin === "granted");
    expect(granted).toHaveLength(2);
    expect(two.sheet.wealth.lines).toEqual([
      { item: granted[1]?.address, credits: 20, unverified: false },
    ]);
  });

  it("[BUILD-039] [BUILD-058] a feat held temporarily as well gives one item, which is free", () => {
    const once = { ...lucky("feat.lucky", "item.chip") };
    once["feat"] = { ...(once["feat"] as JsonObject), repeatable: false };
    const grants = [
      temporarily(grantFixed("lent", "feat.lucky")),
      grantFixed("kept", "feat.lucky"),
    ];
    for (const background of [grants, grants.toReversed()]) {
      const b = spend([chip, once], { background });
      expect(b.items.filter((i) => i.origin === "granted")).toHaveLength(1);
      expect(b.sheet.wealth.lines).toEqual([]);
    }
  });

  it("[BUILD-039] each instance gives one item, also into a stack", () => {
    const rack = item("rack", {
      slots: ["bay-0", "bay-1"].map((id) => ({
        id,
        kind: "SLOT_KIND_UPGRADE",
      })),
    });
    const scope = item("scope", {
      ...price(20),
      installsInto: ["SLOT_KIND_UPGRADE"],
    });
    const { feats, background } = wraps(2);
    const all = [rack, scope, lucky("feat.lucky", "item.scope"), ...feats];
    const addresses = spend(all, { background })
      .items.filter((i) => i.origin === "granted")
      .map((i) => i.address);
    expect(
      cost(all, {
        background,
        inventory: [entry("rack-1", { quantity: 3 })],
        grantedGear: addresses.map((of, i) => ({
          of,
          in: "rack-1",
          slot: `bay-${i}`,
        })),
      }),
    ).toEqual([`${addresses[1]} 20`]);
  });

  it("[BUILD-039] an item above level 1 is paid for even then", () => {
    const { feats, background } = wraps(1);
    expect(
      cost([dear, lucky("feat.lucky", "item.dear"), ...feats], { background }),
    ).toEqual([expect.stringMatching(/ 70$/)]);
  });

  it("[BUILD-039] an upgrade adds its difference to a price that is paid, and found is free", () => {
    const { feats, background } = wraps(2);
    const all = [chip, gem, lucky("feat.lucky", "item.chip"), ...feats];
    const addresses = spend(all, { background })
      .items.filter((i) => i.origin === "granted")
      .map((i) => i.address);
    const how = (acquired?: "found"): Spend => ({
      background,
      grantedGear: addresses.map((of) => ({
        of,
        item: "item.gem",
        ...(acquired === undefined ? {} : { acquired }),
      })),
    });
    expect(cost(all, how())).toEqual([
      `${addresses[0]} 80`,
      `${addresses[1]} 100`,
    ]);
    expect(cost(all, how("found"))).toEqual([]);
  });

  it("[BUILD-039] two different feats each have a first instance", () => {
    expect(
      cost(
        [
          chip,
          lucky("feat.lucky", "item.chip"),
          lucky("feat.other", "item.chip"),
        ],
        {
          background: [
            grantFixed("a", "feat.lucky"),
            grantFixed("b", "feat.other"),
          ],
        },
      ),
    ).toEqual([]);
  });
});

describe("credit problems", () => {
  const penny = item("penny", price(1));
  const broke = (b: ReturnType<typeof spend>) =>
    b.problems.filter((p) => ["over-budget", "not-for-sale"].includes(p.kind));

  it("[BUILD-039] one over-budget for one credit too many, none at the budget", () => {
    const buy = (quantity: number) =>
      broke(spend([penny], { inventory: [entry("penny-1", { quantity })] }));
    expect(buy(150)).toEqual([]);
    expect(buy(151)).toEqual([
      {
        kind: "over-budget",
        severity: "warning",
        message: "The gear costs 151 credits, 1 more than the budget of 150.",
      },
    ]);
  });

  it("[BUILD-039] one not-for-sale for what is paid for, at no cost", () => {
    const b = spend([relic], {
      inventory: [
        entry("relic-1", { quantity: 2 }),
        entry("relic-2", { acquired: "found" }),
      ],
    });
    expect(b.sheet.wealth.spent).toBe(0);
    expect(broke(b)).toEqual([
      {
        kind: "not-for-sale",
        severity: "warning",
        item: "relic-1",
        message: '"relic-1" has no price it can be bought for.',
      },
    ]);
  });

  it("[BUILD-039] a granted item that isn't for sale is fine, and an upgrade to one is not", () => {
    const background = [gemOf({}, "item.relic")];
    expect(broke(spend([relic], { background }))).toEqual([]);
    const address = giftAddress([gem], { background: [gemOf()] });
    const how = (acquired: "found" | "bought"): Spend => ({
      background: [gemOf()],
      grantedGear: [{ of: address, item: "item.relic", acquired }],
    });
    expect(broke(spend([gem, relic], how("bought")))).toHaveLength(1);
    expect(broke(spend([gem, relic], how("found")))).toEqual([]);
  });

  it("[BUILD-039] the order of the inventory changes neither the cost nor the problems", () => {
    const inventory = [
      entry("relic-1"),
      entry("jewel-1"),
      entry("ammo-1", { quantity: 4 }),
    ];
    const all = [relic, jewel, ammo];
    const one = spend(all, { inventory });
    const other = spend(all, { inventory: inventory.toReversed() });
    expect(other.sheet.wealth.spent).toBe(one.sheet.wealth.spent);
    expect(broke(other)).toEqual(broke(one));
  });

  it("[BUILD-039] a character without gear has no line and no problem", () => {
    const b = spend([entity("trait.extra")]);
    expect(b.sheet.wealth).toMatchObject({ spent: 0, left: 150, lines: [] });
    expect(broke(b)).toEqual([]);
  });
});
