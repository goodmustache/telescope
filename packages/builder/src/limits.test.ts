import type { JsonObject } from "@bufbuild/protobuf";
import type { InventoryEntry } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { feat, grantFixed, modifier } from "../test/fixtures/build.ts";
import { kinds, spend, type Spend } from "../test/fixtures/credits.ts";
import { entity } from "../test/fixtures/index.ts";
import { ancestry, entry, equip } from "../test/fixtures/loadout.ts";
import type { Gear } from "./gear.ts";
import { fits, hands } from "./limits.ts";
import { claw, item, upgrade, variant } from "./owned.testing.ts";
import type { Build } from "./types.ts";

const SIMPLE = { category: "WEAPON_CATEGORY_SIMPLE" };
const LIGHT = { kind: "BULK_KIND_LIGHT" };
const ONE = { kind: "BULK_KIND_VALUE", value: 1 };
const UNCOMMON = { rarity: "RARITY_UNCOMMON" };
const gun = item("gun", { hands: 1, weapon: SIMPLE });
const rifle = item("rifle", { hands: 2, weapon: SIMPLE });
const fist = item("fist", {
  hands: 1,
  weapon: { category: "WEAPON_CATEGORY_UNARMED" },
});
const pebble = item("pebble", { hands: 1, bulk: LIGHT });
const brick = item("brick", { hands: 1, bulk: ONE });
const dagger = item("dagger", { hands: 1, bulk: LIGHT, weapon: SIMPLE });

const wielded = (id: string): InventoryEntry => entry(id, { state: "wielded" });
const held = (id: string): InventoryEntry => entry(id, { state: "held" });
const give = (id: string, grantHands: JsonObject): JsonObject => ({
  id,
  activation: "ACTIVATION_PASSIVE",
  grantHands,
});
const times = <T>(n: number, of: (i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => of(i + 1));
const problemOf = (b: Build, kind: string) =>
  b.problems.filter((p) => p.kind === kind);

/** `used`/`total` and the problems; the parts always add up. */
const handsOf = (entities: readonly JsonObject[], how: Spend = {}) => {
  const b = spend(entities, how);
  const { total, used, parts } = b.sheet.hands;
  expect(parts.reduce((n, p) => n + p.value, 0)).toBe(total);
  return [`${used}/${total}`, ...kinds(b)];
};

describe("hands", () => {
  it("[BUILD-040] counts the hands of what is wielded and one for what is held", () => {
    const at = (...inventory: InventoryEntry[]) =>
      handsOf([gun, rifle], { inventory });
    expect(at()).toEqual(["0/2"]);
    expect(at(wielded("gun-1"), wielded("gun-2"))).toEqual(["2/2"]);
    expect(at(wielded("rifle-1"))).toEqual(["2/2"]);
    expect(at(held("rifle-1"))).toEqual(["1/2"]);
    expect(at(entry("rifle-1", { state: "worn" }))).toEqual(["0/2"]);
  });

  it("[BUILD-040] more hands than there are, or more than two wielding, is one problem", () => {
    const three = [wielded("gun-1"), wielded("gun-2"), held("gun-3")];
    const all = [wielded("gun-1"), wielded("gun-2"), wielded("gun-3")];
    const four = [give("more", { add: 2 })];
    const at = (
      inventory: InventoryEntry[],
      background: readonly JsonObject[] = [],
    ) => handsOf([gun, rifle], { inventory, background });
    expect(at(three)).toEqual(["3/2", "too-many-hands"]);
    expect(at(three, four)).toEqual(["3/4"]);
    expect(at(all)).toEqual(["3/2", "too-many-hands"]);
    expect(at(all, four)).toEqual(["3/4", "too-many-hands"]);
    expect(at([wielded("rifle-1"), wielded("gun-1")], four)).toEqual([
      "3/4",
      "too-many-hands",
    ]);
    expect(
      at([wielded("rifle-1"), held("gun-1"), held("gun-2")], four),
    ).toEqual(["4/4"]);
  });

  it("[BUILD-040] the problem says how many hands are taken and how many there are", () => {
    const said = (inventory: InventoryEntry[], n = 0) =>
      problemOf(
        spend([gun], { inventory, background: [give("more", { add: n })] }),
        "too-many-hands",
      );
    const three = times(3, (i) => wielded(`gun-${i}`));
    expect(said(three)).toEqual([
      {
        kind: "too-many-hands",
        severity: "warning",
        message: expect.stringMatching(/3 hands.* 2\b/),
      },
    ]);
    expect(said(three, 2)).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/wielded.* 3/),
      }),
    ]);
  });

  it("[BUILD-040] an unarmed attack takes no hand, with two weapons or alone", () => {
    expect(
      handsOf([gun, fist], {
        inventory: [wielded("fist-1"), wielded("gun-1"), wielded("gun-2")],
      }),
    ).toEqual(["2/2"]);
    expect(handsOf([fist], { inventory: [wielded("fist-1")] })).toEqual([
      "0/2",
    ]);
  });

  it("[BUILD-040] free-hand weapons, compact shields and installed items take none", () => {
    const glove = item(
      "glove",
      { hands: 1, weapon: SIMPLE },
      { traits: [{ name: "free-hand" }] },
    );
    const buckler = item(
      "buckler",
      { hands: 1, shield: { coverAcBonus: 2 } },
      { traits: [{ name: "compact" }] },
    );
    const scope = item("scope", {
      hands: 1,
      installsInto: ["SLOT_KIND_UPGRADE"],
    });
    const traits = ["free-hand", "compact"].map((t) =>
      entity(`trait.${t}`, { trait: {} }),
    );
    const mount = item("mount", {
      hands: 1,
      slots: [
        { id: "top", kind: "SLOT_KIND_WEAPON_MOUNT" },
        { id: "rail", kind: "SLOT_KIND_UPGRADE" },
      ],
    });
    expect(
      handsOf([glove, buckler, scope, mount, gun, ...traits], {
        inventory: [
          wielded("glove-1"),
          wielded("buckler-1"),
          entry("mount-1", { state: "worn" }),
          entry("gun-1", { in: "mount-1", slot: "top" }),
          entry("scope-1", { in: "mount-1", slot: "rail" }),
        ],
      }),
    ).toEqual(["0/2"]);
  });

  it("[BUILD-040] a granted weapon takes its hand while it is out, and none when carried", () => {
    const at = (state: "wielded" | "carried") =>
      handsOf([gun], {
        background: [grantFixed("gift", "item.gun")],
        grantedGear: [{ of: "granted:item.gun", state }],
      });
    expect(at("wielded")).toEqual(["1/2"]);
    expect(at("carried")).toEqual(["0/2"]);
  });

  it("[BUILD-040] a granted weapon with a picked trait is judged by it", () => {
    const shape = {
      id: "shape",
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id: "shape",
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "glove", label: "Glove", trait: { name: "free-hand" } },
            { id: "blade", label: "Blade" },
          ],
        },
      },
    };
    const gift = grantFixed("gift", "item.gun", {
      weaponConfig: { traitsChoice: "shape" },
    });
    // The grantor is the background, and then an item.
    const maker = item("maker", {}, { effects: [shape, gift] });
    const at = (option: string, ofItem: boolean) => {
      const b = spend(
        [gun, rifle, maker, entity("trait.free-hand", { trait: {} })],
        {
          background: ofItem
            ? [grantFixed("maker", "item.maker")]
            : [shape, gift],
          choices: [
            {
              slot: `${ofItem ? "item.maker" : "background.fixture"}/shape`,
              level: 1,
              picks: [{ option }],
            },
          ],
          grantedGear: [{ of: "granted:item.gun", state: "wielded" }],
          inventory: [wielded("rifle-1")],
        },
      );
      return [b.sheet.hands.used, ...kinds(b)];
    };
    for (const ofItem of [false, true]) {
      expect(at("glove", ofItem)).toEqual([2]);
      expect(at("blade", ofItem)).toEqual([3, "too-many-hands"]);
    }
  });

  it("[BUILD-040] a held case whose mounted weapon is out uses two", () => {
    const box = item("box", {
      hands: 1,
      slots: [{ id: "top", kind: "SLOT_KIND_WEAPON_MOUNT", wieldHands: 1 }],
    });
    expect(
      handsOf([box, rifle], {
        inventory: [
          held("box-1"),
          entry("rifle-1", { in: "box-1", slot: "top", state: "wielded" }),
        ],
      }),
    ).toEqual(["2/2"]);
  });

  it("[BUILD-040] the file's number is the only part, and says where it comes from", () => {
    const arms = item("arms", {}, { effects: [give("a", { add: 1 })] });
    const b = spend([arms, gun], {
      hands: 4,
      inventory: [entry("arms-1"), ...times(2, (i) => wielded(`gun-${i}`))],
      background: [give("more", { add: 1, holdOnly: true })],
    });
    expect(b.sheet.hands).toEqual({
      total: 4,
      used: 2,
      unverified: false,
      parts: [
        { label: "set in the character file", value: 4, unverified: false },
      ],
    });
    expect(handsOf([], { hands: 0 })).toEqual(["0/0"]);
  });

  it("[BUILD-040] each source of hands is a part, with its restriction", () => {
    const arms = item(
      "arms",
      {},
      {
        ...UNCOMMON,
        effects: [give("a", { add: 2, maxBulk: LIGHT, holdOnly: true })],
      },
    );
    const { hands } = spend([arms], { inventory: [entry("arms-1")] }).sheet;
    expect(hands).toMatchObject({ total: 4, used: 0, unverified: true });
    expect(hands.parts).toEqual([
      {
        label: "Sample ancestry.fixture",
        value: 2,
        source: "ancestry.fixture",
        unverified: false,
      },
      {
        label: "Sample item.arms",
        value: 2,
        source: "item.arms",
        unverified: true,
        maxBulk: expect.objectContaining({ kind: 2 }),
        holdOnly: true,
      },
    ]);
  });

  it("[BUILD-040] the last part that sets the number starts the breakdown", () => {
    const b = spend([], {
      background: [
        give("a", { add: 3 }),
        give("b", { set: 1 }),
        give("c", { add: 2 }),
      ],
    });
    expect(b.sheet.hands.total).toBe(3);
    expect(b.sheet.hands.parts.map((p) => p.value)).toEqual([1, 2]);
  });

  it("[BUILD-040] a part makes up for hands taken away beyond none", () => {
    const b = spend([], { background: [give("a", { add: -5 })] });
    expect(b.sheet.hands.total).toBe(0);
    expect(b.sheet.hands.parts.map((p) => p.value)).toEqual([2, -5, 3]);
    expect(b.sheet.hands.parts[2]).toEqual({
      label: "never below 0",
      value: 3,
      unverified: false,
    });
    const doubted = spend(
      [feat("feat.rare", "GENERAL", {}, [give("a", { add: -5 })], UNCOMMON)],
      {
        feats: ["feat.rare"],
      },
    );
    expect(doubted.sheet.hands.parts.map((p) => p.unverified)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("[BUILD-040] an unverified item in hand makes the number used unverified", () => {
    const rare = item("rare", { hands: 1, weapon: SIMPLE }, UNCOMMON);
    const at = (state: "wielded" | "carried") =>
      spend([rare], { inventory: [entry("rare-1", { state })] }).sheet.hands
        .unverified;
    expect([at("wielded"), at("carried")]).toEqual([true, false]);
  });

  it("[BUILD-040] a hold-only hand takes a held item and no wielded one", () => {
    const background = [give("tail", { add: 1, holdOnly: true })];
    const at = (...inventory: InventoryEntry[]) =>
      handsOf([gun, rifle, pebble], { inventory, background });
    expect(at(wielded("rifle-1"), held("pebble-1"))).toEqual(["3/3"]);
    expect(at(held("pebble-1"), wielded("gun-1"), wielded("gun-2"))).toEqual([
      "3/3",
    ]);
    const bare = [
      give("bare", { set: 0 }),
      give("tails", { add: 2, holdOnly: true }),
    ];
    expect(
      handsOf([gun], { inventory: [wielded("gun-1")], background: bare }),
    ).toEqual(["1/2", "too-many-hands"]);
    expect(
      handsOf([gun], { inventory: [held("gun-1")], background: bare }),
    ).toEqual(["1/2"]);
  });

  it("[BUILD-040] a restricted part that takes hands away gives none to fill", () => {
    const background = [
      give("tails", { add: 3, holdOnly: true }),
      give("less", { add: -4, holdOnly: true }),
    ];
    expect(handsOf([gun], { inventory: [held("gun-1")], background })).toEqual([
      "1/1",
    ]);
  });

  it("[BUILD-040] a restricted part that takes hands away takes those with its restriction first", () => {
    const at = (inventory: InventoryEntry[], ...parts: readonly JsonObject[]) =>
      handsOf([gun, brick, pebble], {
        inventory,
        background: parts.map((part, i) => give(`part-${i}`, part)),
      });
    const small = (add: number, maxBulk = LIGHT) => ({ add, maxBulk });
    const two = [held("brick-1"), held("brick-2")];
    expect(at(two, small(2), small(-1))).toEqual(["2/3"]);
    expect(at(two, small(-1), small(2))).toEqual(["2/3"]);
    expect(at([...two, held("pebble-1")], small(2), small(-1))).toEqual([
      "3/3",
    ]);
    // One more than there are comes out of the ordinary hands.
    expect(at(two, { add: 1 }, small(2), small(-3))).toEqual(["2/2"]);
    expect(at(two, small(3), small(-4), small(1, ONE))).toEqual(["2/2"]);
    // Another restriction keeps its hands.
    const other = ["2/3", "too-many-hands"];
    expect(at(two, small(2), { add: -1, holdOnly: true })).toEqual(other);
    expect(at(two, small(2), small(-1, ONE))).toEqual(other);
    expect(at(two, small(2), { ...small(-1), holdOnly: true })).toEqual(other);
  });

  it("[BUILD-040] a hand for light items holds or wields only those, the lightest first", () => {
    const background = [give("small", { add: 1, maxBulk: LIGHT })];
    const at = (...inventory: InventoryEntry[]) =>
      handsOf([pebble, brick, dagger], { inventory, background });
    expect(at(held("brick-1"), held("brick-2"), held("pebble-1"))).toEqual([
      "3/3",
    ]);
    expect(at(held("brick-1"), held("brick-2"), held("brick-3"))).toEqual([
      "3/3",
      "too-many-hands",
    ]);
    expect(at(wielded("dagger-1"), held("brick-2"), held("brick-3"))).toEqual([
      "3/3",
    ]);
  });

  describe("a hand for light items goes by the printed Bulk", () => {
    const bare = [
      give("bare", { set: 0 }),
      give("small", { add: 2, maxBulk: LIGHT }),
    ];
    const at = (
      inventory: InventoryEntry,
      entities: readonly JsonObject[] = [],
      ...background: JsonObject[]
    ) =>
      handsOf([dagger, brick, ...entities], {
        inventory: [inventory],
        background: [...bare, ...background],
      });
    const fitting = ["1/2"];
    const tooHeavy = ["1/2", "too-many-hands"];

    it("[BUILD-040] whatever size the item is made for", () => {
      const grow = (size: string): JsonObject => ({
        id: "grow",
        activation: "ACTIVATION_PASSIVE",
        setSize: { size },
      });
      expect(at(wielded("dagger-1"), [], grow("SIZE_LARGE"))).toEqual(fitting);
      expect(at(held("brick-1"), [], grow("SIZE_TINY"))).toEqual(tooHeavy);
      expect(at(entry("dagger-1", { state: "held", size: "large" }))).toEqual(
        fitting,
      );
      expect(at(entry("brick-1", { state: "held", size: "tiny" }))).toEqual(
        tooHeavy,
      );
    });

    it("[BUILD-040] whatever Bulk an effect gives it", () => {
      const change = (id: string, bulk: JsonObject): JsonObject => ({
        id: "change",
        activation: "ACTIVATION_PASSIVE",
        modifyItem: { items: { itemIds: [id] }, bulk },
      });
      expect(at(held("brick-1"), [], change("item.brick", LIGHT))).toEqual(
        tooHeavy,
      );
      expect(at(held("dagger-1"), [], change("item.dagger", ONE))).toEqual(
        fitting,
      );
    });

    it("[BUILD-040] at the grade the item has, also by an effect", () => {
      const slab = item("slab", {
        hands: 1,
        bulk: ONE,
        variants: [variant("COMMERCIAL"), variant("TACTICAL", { bulk: LIGHT })],
      });
      const slabHeld = (grade?: "tactical") =>
        entry("slab-1", {
          state: "held",
          ...(grade === undefined ? {} : { grade }),
        });
      expect(at(slabHeld(), [slab])).toEqual(tooHeavy);
      expect(at(slabHeld("tactical"), [slab])).toEqual(fitting);
      expect(
        at(slabHeld(), [slab], upgrade("TACTICAL", { itemIds: ["item.slab"] })),
      ).toEqual(fitting);
    });

    it("[BUILD-040] a custom item's as its entry gives it", () => {
      const box = (bulk: number | "L"): InventoryEntry => ({
        id: "box-1",
        custom: { name: "Box", bulk },
        state: "held",
        size: "large",
      });
      expect(at(box("L"))).toEqual([...fitting, "custom-item"]);
      expect(at(box(1))).toEqual([...tooHeavy, "custom-item"]);
    });
  });

  it("[BUILD-040] without an ancestry two hands are a part of their own", () => {
    const at = (background: readonly JsonObject[]) => {
      const r = equip([
        entity("background.gear", { background: {}, effects: [...background] }),
      ]);
      const gear = {
        file: { hands: undefined },
        state: r.state,
        loadout: r.loadout,
        items: new Map(),
        unverifiedItems: new Set(),
      } as unknown as Gear;
      return hands(gear).value;
    };
    expect(at([])).toEqual({
      total: 2,
      used: 0,
      unverified: false,
      parts: [{ label: "base hands", value: 2, unverified: false }],
    });
    expect(at([give("a", { add: 1 })]).parts.map((p) => p.value)).toEqual([
      2, 1,
    ]);
    expect(at([give("a", { set: 1 })]).parts.map((p) => p.value)).toEqual([1]);
  });

  it("[BUILD-040] agrees with the loadout's free hands for every gear", () => {
    const glove = item(
      "glove",
      { hands: 1, weapon: SIMPLE },
      { traits: [{ name: "free-hand" }] },
    );
    const big = item("big", { hands: 2_000_000_000 });
    const odd = item("odd", { hands: -3 });
    const none = item("none", { hands: 0 });
    const jsons = [ancestry(), gun, rifle, fist, pebble, glove, big, odd, none];
    const names = [
      "gun",
      "rifle",
      "fist",
      "pebble",
      "glove",
      "big",
      "odd",
      "none",
    ];
    const states = ["wielded", "held", "worn", "carried"] as const;
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    for (let round = 0; round < 300; round++) {
      const r = equip(jsons, {
        inventory: times(next(6), (i) => {
          const state = states[next(4)] ?? "worn";
          const name = names[next(names.length)] ?? "gun";
          return entry(`${name}-${i}`, {
            state,
            ...(next(5) === 0 ? { in: "companion:rex" } : {}),
            quantity: 1 + next(3),
          });
        }),
        ...(next(3) === 0 ? { hands: next(5) } : {}),
      });
      const { total, used } = hands({
        file: { hands: undefined },
        state: r.state,
        loadout: r.loadout,
        items: new Map(),
        unverifiedItems: new Set(),
      } as unknown as Gear).value;
      expect(Math.max(0, total - used)).toBe(r.loadout.freeHands);
    }
  });
});

describe("fits", () => {
  it("[BUILD-040] finds hands for the items whenever some way to share them out exists", () => {
    let seed = 11;
    const next = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    type Load = Parameters<typeof fits>[0][number];
    type Pool = Parameters<typeof fits>[1][number];
    const takes = (pool: Pool, load: Load) =>
      load.tenths <= pool.most && (load.held || !pool.holdOnly);
    /** Every way to give each hand an item, one at a time. */
    const brute = (loads: Load[], pools: Pool[], rest: number): boolean => {
      const [first, ...others] = loads;
      if (first === undefined) return true;
      if (rest > 0 && brute(others, pools, rest - 1)) return true;
      return pools.some(
        (pool, i) =>
          takes(pool, first) && brute(others, pools.toSpliced(i, 1), rest),
      );
    };
    const seen = { yes: 0, no: 0 };
    for (let round = 0; round < 3000; round++) {
      const loads = times(next(5), () => ({
        count: 1,
        tenths: [0, 1, 10, 20][next(4)] ?? 0,
        held: next(2) === 0,
      }));
      const pools = times(next(4), () => ({
        count: 1,
        most: [1, 10, Infinity][next(3)] ?? 1,
        holdOnly: next(2) === 0,
      }));
      const rest = next(3);
      const want = brute(loads, pools, rest);
      seen[want ? "yes" : "no"]++;
      expect(fits(loads, pools, rest)).toBe(want);
      // Counted together or one by one, the same hands take the same items.
      const twice = <T extends { count: number }>(all: T[]) =>
        all.map((x) => ({ ...x, count: 2 }));
      expect(fits(twice(loads), twice(pools), rest)).toBe(
        fits([...loads, ...loads], [...pools, ...pools], rest),
      );
    }
    expect(seen.yes).toBeGreaterThan(300);
    expect(seen.no).toBeGreaterThan(300);
  });
});

const implant = (name: string, body: JsonObject = {}, top: JsonObject = {}) =>
  item(name, { augmentation: true, ...body }, top);
const chip = implant("chip");
const inside = (id: string, rest: Partial<InventoryEntry> = {}) =>
  entry(id, { state: "implanted", ...rest });
const implantsOf = (entities: readonly JsonObject[], how: Spend = {}) => {
  const b = spend(entities, how);
  const { used, max } = b.sheet.limits.implants;
  return [`${used}/${max.total}`, ...kinds(b)];
};

/** `part` built into "outer", and into an "outer" that is built into "inner"; `body` is what the two hosts have. */
const nested = (part: JsonObject, body: JsonObject = {}) => ({
  entities: [
    part,
    item("outer", {
      ...body,
      builtIn: [{ id: "core", itemId: part["id"] }],
    } as JsonObject),
    item("inner", { ...body, builtIn: [{ id: "mid", itemId: "item.outer" }] }),
  ],
  at: { outer: "outer-1", inner: "inner-1" },
});
/** Hosts that are implants and never count themselves. */
const UNCOUNTED = { augmentation: true, implantExemption: {} };

describe("the implant limit", () => {
  const five = times(5, (i) => inside(`chip-${i}`));

  it("[BUILD-040] more implants than the limit is one problem", () => {
    expect(implantsOf([chip], { inventory: five })).toEqual([
      "5/4",
      "too-many-implants",
    ]);
    expect(implantsOf([chip], { inventory: five.slice(1) })).toEqual(["4/4"]);
    const b = spend([chip], { inventory: five });
    expect(problemOf(b, "too-many-implants")).toEqual([
      {
        kind: "too-many-implants",
        severity: "warning",
        message: expect.stringMatching(/5.* 4\b/),
      },
    ]);
    expect(b.sheet.limits.implants.max.base).toEqual([
      { label: "implant limit", value: 4, source: "progression.fixture" },
    ]);
  });

  it("[BUILD-040] a modifier of the limit is a line of it", () => {
    const background = [modifier("more", "AUGMENTATION_LIMIT", 1)];
    expect(implantsOf([chip], { inventory: five, background })).toEqual([
      "5/5",
    ]);
    const other = [modifier("more", "PERCEPTION", 1)];
    expect(implantsOf([chip], { inventory: five, background: other })).toEqual([
      "5/4",
      "too-many-implants",
    ]);
  });

  it("[BUILD-040] counts each of a stack, and only what is implanted", () => {
    const at = (...inventory: InventoryEntry[]) =>
      implantsOf([chip, gun], { inventory })[0];
    expect(at(inside("chip-1", { quantity: 3 }))).toBe("3/4");
    expect(at(entry("chip-1", { state: "carried" }))).toBe("0/4");
    expect(at(entry("chip-1", { state: "elsewhere" }))).toBe("0/4");
    expect(at(inside("chip-1", { in: "companion:rex" }))).toBe("0/4");
    expect(at(entry("gun-1", { state: "implanted" }))).toBe("0/4");
  });

  it("[BUILD-040] one granted as exempt is left out", () => {
    const at = (extra: JsonObject) =>
      implantsOf([chip], {
        inventory: five.slice(1),
        background: [grantFixed("gift", "item.chip", extra)],
        grantedGear: [{ of: "granted:item.chip", state: "implanted" }],
      });
    expect(at({})).toEqual(["5/4", "too-many-implants"]);
    expect(at({ implantExempt: true })).toEqual(["4/4"]);
  });

  it("[BUILD-040] an item exempts as many copies as it says, whichever come first", () => {
    const two = implant("two", { implantExemption: { copies: 2 } });
    const all = implant("all", { implantExemption: {} });
    const inventory = [
      inside("two-1"),
      inside("all-1", { quantity: 9 }),
      inside("two-2", { quantity: 3 }),
    ];
    expect(implantsOf([two, all], { inventory })).toEqual(["2/4"]);
    expect(
      implantsOf([two, all], { inventory: inventory.toReversed() }),
    ).toEqual(["2/4"]);
  });

  it("[BUILD-040] counts a part once for each of the stack its host is", () => {
    const { entities, at } = nested(chip, UNCOUNTED);
    const used = (quantity: number, part: "outer" | "inner") =>
      implantsOf(entities, { inventory: [inside(at[part], { quantity })] })[0];
    expect([used(1, "outer"), used(3, "outer")]).toEqual(["1/4", "3/4"]);
    expect([used(1, "inner"), used(3, "inner")]).toEqual(["1/4", "3/4"]);
    expect(
      implantsOf(entities, { inventory: [inside("outer-1", { quantity: 5 })] }),
    ).toEqual(["5/4", "too-many-implants"]);
  });

  it("[BUILD-040] an exemption takes single copies of a part, not its host's whole stack", () => {
    const two = implant("chip", { implantExemption: { copies: 2 } });
    const { entities, at } = nested(two, UNCOUNTED);
    const used = (quantity: number, part: "outer" | "inner") =>
      implantsOf(entities, { inventory: [inside(at[part], { quantity })] })[0];
    expect([2, 3].map((n) => used(n, "outer"))).toEqual(["0/4", "1/4"]);
    expect([2, 3].map((n) => used(n, "inner"))).toEqual(["0/4", "1/4"]);
    expect(
      implantsOf(entities, {
        inventory: [inside("chip-1"), inside("outer-1", { quantity: 3 })],
      })[0],
    ).toBe("2/4");
  });

  it("[BUILD-040] two items each have their own exempt copies", () => {
    const one = (name: string) =>
      implant(name, { implantExemption: { copies: 1 } });
    expect(
      implantsOf([one("left"), one("right")], {
        inventory: [inside("left-1"), inside("right-1"), inside("right-2")],
      }),
    ).toEqual(["1/4"]);
  });

  it("[BUILD-040] an exemption holds only for its grades", () => {
    const graded = implant("chip", {
      implantExemption: { copies: 1, grades: ["ITEM_GRADE_TACTICAL"] },
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        { grade: "ITEM_GRADE_TACTICAL" },
      ],
    });
    const at = (...grades: ("commercial" | "tactical")[]) =>
      implantsOf([graded], {
        inventory: grades.map((grade, i) => inside(`chip-${i + 1}`, { grade })),
      });
    expect(at("commercial")).toEqual(["1/4"]);
    expect(at("tactical")).toEqual(["0/4"]);
    expect(at("commercial", "tactical")).toEqual(["1/4"]);
    expect(at("tactical", "tactical")).toEqual(["1/4"]);
  });

  it("[BUILD-040] an exemption holds only while its condition is true", () => {
    const when = (entityId: string) =>
      implant("chip", {
        implantExemption: {
          when: { term: { kind: "TERM_KIND_HAS_ENTITY", value: entityId } },
        },
      });
    expect(
      implantsOf([when("class.fixture")], { inventory: [inside("chip-1")] }),
    ).toEqual(["0/4"]);
    expect(
      implantsOf([when("class.other")], { inventory: [inside("chip-1")] }),
    ).toEqual(expect.arrayContaining(["1/4"]));
  });

  it("[BUILD-040] an exemption can read the gear", () => {
    const smart = implant("chip", {
      implantExemption: {
        when: {
          term: {
            kind: "TERM_KIND_GEAR",
            items: { itemIds: ["item.gun"] },
            states: ["ITEM_STATE_WIELDED"],
          },
        },
      },
    });
    const at = (gunState: "wielded" | "carried") =>
      implantsOf([smart, gun], {
        inventory: [inside("chip-1"), entry("gun-1", { state: gunState })],
      });
    expect([at("wielded"), at("carried")]).toEqual([["0/4"], ["1/4"]]);
  });

  it("[BUILD-040] a limit the data doesn't give is 0 and never passed", () => {
    const b = spend([chip], {
      inventory: [inside("chip-1", { invested: true })],
      progression: {},
    });
    expect(b.sheet.limits.implants).toMatchObject({
      used: 1,
      max: { total: 0 },
    });
    expect(b.sheet.limits.invested).toMatchObject({ used: 1, max: 0 });
    expect(kinds(b)).toEqual([]);
    expect(
      implantsOf([chip], {
        inventory: [inside("chip-1")],
        progression: { implantLimit: 0 },
      }),
    ).toEqual(["1/0", "too-many-implants"]);
    expect(
      implantsOf([chip], {
        background: [modifier("less", "AUGMENTATION_LIMIT", -9)],
      }),
    ).toEqual(["0/-5"]);
  });

  it("[BUILD-040] what counts or lifts the limit marks it when unverified", () => {
    const rare = implant("rare", {}, UNCOMMON);
    const free = implant("free", { implantExemption: {} }, UNCOMMON);
    const some = implant("some", { implantExemption: { copies: 1 } }, UNCOMMON);
    const at = (...inventory: InventoryEntry[]) =>
      spend([chip, rare, free, some], { inventory }).sheet.limits.implants
        .unverified;
    expect(at(inside("chip-1"))).toBe(false);
    expect(at(inside("chip-1"), inside("rare-1"))).toBe(true);
    expect(at(inside("chip-1"), entry("rare-1", { state: "carried" }))).toBe(
      false,
    );
    expect(at(inside("free-1"))).toBe(false);
    expect(at(inside("some-1"))).toBe(false);
    expect(at(inside("some-1"), inside("some-2"))).toBe(true);

    const { max, unverified } = spend(
      [
        chip,
        feat(
          "feat.rare",
          "GENERAL",
          {},
          [modifier("more", "AUGMENTATION_LIMIT", 1)],
          UNCOMMON,
        ),
      ],
      { feats: ["feat.rare"], inventory: [inside("chip-1")] },
    ).sheet.limits.implants;
    expect([max.total, max.unverified, unverified]).toEqual([5, true, false]);
  });
});

describe("the invested limit", () => {
  const charm = item("charm");
  const on = (id: string, rest: Partial<InventoryEntry> = {}) =>
    entry(id, { state: "worn", invested: true, ...rest });
  const investedOf = (inventory: InventoryEntry[], entities = [charm]) => {
    const b = spend(entities, { inventory });
    const { used, max } = b.sheet.limits.invested;
    return [`${used}/${max}`, ...kinds(b)];
  };

  it("[BUILD-040] more invested items than the limit is one problem", () => {
    const eleven = times(11, (i) => on(`charm-${i}`));
    expect(investedOf(eleven)).toEqual(["11/10", "too-many-invested"]);
    expect(investedOf(eleven.slice(1))).toEqual(["10/10"]);
    expect(
      problemOf(spend([charm], { inventory: eleven }), "too-many-invested"),
    ).toEqual([
      {
        kind: "too-many-invested",
        severity: "warning",
        message: expect.stringMatching(/11.* 10\b/),
      },
    ]);
  });

  it("[BUILD-040] counts each of a stack, and only what is invested", () => {
    expect(investedOf([on("charm-1", { quantity: 11 })])).toEqual([
      "11/10",
      "too-many-invested",
    ]);
    expect(investedOf([on("charm-1", { invested: false })])).toEqual(["0/10"]);
    expect(investedOf([on("charm-1", { in: "companion:rex" })])[0]).toBe(
      "0/10",
    );
  });

  it("[BUILD-040] counts an invested item left elsewhere", () => {
    const left = (id: string) => on(id, { state: "elsewhere" });
    expect(investedOf([left("charm-1")])).toEqual(["1/10"]);
    expect(
      investedOf([...times(10, (i) => on(`charm-${i}`)), left("charm-11")]),
    ).toEqual(["11/10", "too-many-invested"]);
    expect(
      investedOf([entry("charm-1", { state: "elsewhere", invested: false })]),
    ).toEqual(["0/10"]);
  });

  it("[BUILD-040] counts a stowed one, and one in something left elsewhere", () => {
    const main = (id: string, extra: JsonObject = {}) =>
      item(id, {
        slots: [{ id: "main", kind: "SLOT_KIND_STORAGE", ...extra }],
      });
    const nine = { kind: "BULK_KIND_VALUE", value: 9 };
    const all = [
      charm,
      main("pack"),
      main("box"),
      main("void", { capacityBulk: nine, ignoredBulk: nine }),
    ];
    const within = (host: string, state: "worn" | "elsewhere") => [
      entry(host, { state }),
      entry("box-1", { in: host }),
      entry("charm-1", { in: host, invested: true }),
      entry("charm-2", { in: "box-1", invested: true }),
    ];
    expect(investedOf(within("pack-1", "worn"), all)).toEqual(["2/10"]);
    expect(investedOf(within("void-1", "worn"), all)).toEqual(["2/10"]);
    expect(investedOf(within("pack-1", "elsewhere"), all)).toEqual(["2/10"]);
  });

  it("[BUILD-040] counts an invested part once for each of the stack its host is", () => {
    const { entities, at } = nested(charm);
    const used = (quantity: number, host: string, of: string) =>
      spend(entities, {
        inventory: [entry(host, { state: "worn", quantity })],
        grantedGear: [{ of, invested: true }],
      }).sheet.limits.invested.used;
    expect(used(1, at.outer, "outer-1+core")).toBe(1);
    expect(used(3, at.outer, "outer-1+core")).toBe(3);
    expect(used(3, at.inner, "inner-1+mid+core")).toBe(3);
  });

  it("[BUILD-040] an item without a place counts against neither limit", () => {
    const b = spend([chip], {
      inventory: [
        inside("chip-1", { in: "nowhere-1", slot: "x", invested: true }),
      ],
    });
    expect(kinds(b)).toEqual(["bad-placement"]);
    expect(b.sheet.limits).toMatchObject({
      implants: { used: 0 },
      invested: { used: 0 },
    });
  });

  it("[BUILD-040] an unverified invested item marks the number", () => {
    const rare = item("rare", {}, UNCOMMON);
    const at = (invested: boolean) =>
      spend([rare], { inventory: [on("rare-1", { invested })] }).sheet.limits
        .invested.unverified;
    expect([at(true), at(false)]).toEqual([true, false]);
  });

  it("[BUILD-040] [BUILD-049] an unverified item left elsewhere that passes the limit marks the number", () => {
    const rare = item("rare", {}, UNCOMMON);
    const b = spend([charm, rare], {
      inventory: [
        ...times(10, (i) => on(`charm-${i}`)),
        on("rare-1", { state: "elsewhere" }),
      ],
    });
    expect(b.sheet.limits.invested).toEqual({
      used: 11,
      max: 10,
      unverified: true,
    });
    expect(kinds(b)).toContain("too-many-invested");
  });
});

describe("a character who owns nothing", () => {
  it("[BUILD-040] uses no hand and has no implant or invested item", () => {
    const b = spend([claw()]);
    expect(b.problems).toEqual([]);
    expect(b.sheet.hands).toMatchObject({ total: 2, used: 0 });
    expect(b.sheet.limits).toMatchObject({
      implants: { used: 0, max: { total: 4 } },
      invested: { used: 0, max: 10 },
    });
  });
});
