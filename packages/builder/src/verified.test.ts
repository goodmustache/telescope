// What the sheet marks when something unverified changes an item (BUILD-036): the numbers that differ without it.
import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { statOf } from "../test/fixtures/activate.ts";
import {
  aiming,
  areaOf,
  CONE,
  grenade,
  launcher,
} from "../test/fixtures/area.ts";
import {
  speedOf,
  suit,
  wear,
  type Wearer,
  WORN,
  worn,
} from "../test/fixtures/armor.ts";
import { choose, feat, grantFixed, modifier } from "../test/fixtures/build.ts";
import { bulk } from "../test/fixtures/bulk.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { change, gun, lines as shown } from "../test/fixtures/strikes.ts";
import { item, upgrade, variant } from "./owned.testing.ts";
import type {
  AreaAttack,
  Build,
  EntrySpell,
  Sheet,
  SpellcastingEntry,
  Stat,
  Strike,
} from "./types.ts";
import { markDifferences } from "./verified.ts";

const UNCOMMON: JsonObject = { rarity: "RARITY_UNCOMMON" };
const RARE = { feats: ["feat.rare"] };
const rare = (...effects: JsonObject[]): JsonObject =>
  feat("feat.rare", "GENERAL", {}, effects, UNCOMMON);
/** An unverified feat that raises `item.<name>` to tactical. */
const raises = (name: string): JsonObject =>
  rare(upgrade("TACTICAL", { itemIds: [`item.${name}`] }));
/** `item.<name>` with `commercial` at the lowest grade and `tactical` at the next. */
const graded = (
  name: string,
  commercial: JsonObject,
  tactical: JsonObject,
  body: JsonObject = {},
): JsonObject =>
  item(name, {
    ...body,
    variants: [
      variant("COMMERCIAL", commercial),
      variant("TACTICAL", tactical),
    ],
  });
const kitOf = (commercial: JsonObject[], tactical: JsonObject[]): JsonObject =>
  graded("kit", { effects: commercial }, { effects: tactical });
const ac = modifier("ac", "AC", 1);
const athletics = (value: number): JsonObject =>
  modifier("ath", "SKILL", value, {}, "skill.athletics");
const faster = (id: string, value: number): JsonObject =>
  modifier(id, "INITIATIVE", value);

const WEAPON: JsonObject = {
  weapon: {
    category: "WEAPON_CATEGORY_SIMPLE",
    damage: { dice: 1, die: 6, damageTypeId: "damage-type.fire" },
  },
};

/** The stats and Speeds that are unverified, without the DCs that repeat them. */
const flags = (b: Build): string[] =>
  [...b.sheet.stats, ...b.sheet.speeds]
    .flatMap(([id, s]) => (s.unverified && !id.startsWith("dc.") ? [id] : []))
    .toSorted();
/** The applied lines of a stat, as `[value, effect id]`. */
const lines = (b: Build, id: string) =>
  statOf(b, id)
    .modifiers.filter((m) => m.status === "applied")
    .map((m) => [m.value, m.effectId]);
/** The build that wears a kit which an unverified feat raises. */
const raised = (
  commercial: JsonObject[],
  tactical: JsonObject[],
  more: readonly JsonObject[] = [],
  how: Wearer = {},
): Build =>
  wear([kitOf(commercial, tactical), raises("kit"), ...more], {
    ...RARE,
    ...worn("kit"),
    ...how,
  });

describe("an effect of an item whose grade an unverified feat raises", () => {
  it("[BUILD-036] [BUILD-049] one that both grades have marks nothing", () => {
    const b = raised([ac], [ac, athletics(1)]);
    expect(statOf(b, "ac").total).toBe(14);
    expect(flags(b)).toEqual(["skill.athletics"]);
  });

  it("[BUILD-036] [BUILD-049] nor does a Speed or a change to initiative that both grades have", () => {
    const fly: JsonObject = {
      id: "fly",
      activation: "ACTIVATION_PASSIVE",
      setSpeed: { movementId: "movement.fly", value: { constant: 10 } },
    };
    const b = raised([fly, faster("i", 1)], [fly, faster("i", 1), ac]);
    expect(speedOf(b, "movement.fly").total).toBe(10);
    expect(flags(b)).toEqual(["ac"]);
    expect(b.sheet.initiative).toMatchObject([{ value: 1, unverified: false }]);
    expect(statOf(b, "perception").notes).toEqual([
      "Initiative: +1 untyped from item.kit (i)",
    ]);
  });

  it("[BUILD-036] nor does extra damage that both grades have", () => {
    const burn = (id: string, dice: number): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      modifyItem: {
        items: { itemIds: ["item.club"] },
        extraDamage: [{ dice, die: 4, damageTypeId: "damage-type.fire" }],
      },
    });
    const club = item("club", WEAPON);
    const of = (commercial: JsonObject[], tactical: JsonObject[]) =>
      raised(commercial, tactical, [club], {
        inventory: [
          entry("kit-1", WORN),
          entry("club-1", { state: "wielded" }),
        ],
      })
        .sheet.strikes.filter((s) => s.item === "club-1")
        .map((s) => [
          s.unverified,
          s.damage.extra.map((e) => [e.effectId, e.dice, e.unverified]),
        ]);
    expect(of([burn("a", 1)], [burn("a", 1), burn("b", 1)])).toEqual([
      [
        false,
        [
          ["a", 1, false],
          ["b", 1, true],
        ],
      ],
    ]);
    expect(of([burn("a", 1)], [burn("a", 2)])).toEqual([
      [false, [["a", 2, true]]],
    ]);
    expect(of([burn("a", 1)], [ac])).toEqual([[false, [["a", 0, true]]]]);
  });

  it("[BUILD-049] a number that it no longer changes has an unverified line of 0", () => {
    const b = raised([athletics(-2)], [ac]);
    expect(statOf(b, "skill.athletics").total).toBe(0);
    expect(lines(b, "skill.athletics")).toEqual([[0, "ath"]]);
    expect(flags(b)).toEqual(["ac", "skill.athletics"]);
  });

  it("[BUILD-041] an initiative penalty that is gone is an unverified 0", () => {
    const b = raised([faster("i", -1)], [ac]);
    expect(b.sheet.initiative).toMatchObject([
      { value: 0, effectId: "i", source: "item.kit", unverified: true },
    ]);
    expect(statOf(b, "perception").notes).toEqual([
      "Initiative: +0 untyped from item.kit (i), unverified",
    ]);
    const less = raised([faster("i", -2)], [faster("i", -1)]);
    expect(statOf(less, "perception").notes).toEqual([
      "Initiative: -1 untyped from item.kit (i), unverified",
    ]);
  });

  it("[BUILD-033] [BUILD-036] [BUILD-049] a part that the grade takes away marks what it changed", () => {
    const lamp = item("lamp", { bulk: bulk(2) }, { effects: [athletics(1)] });
    const b = wear(
      [
        graded(
          "kit",
          { builtIn: [{ id: "lamp", itemId: "item.lamp" }] },
          { builtIn: [{ id: "pen", itemId: "item.pen" }] },
        ),
        lamp,
        item("pen"),
        raises("kit"),
      ],
      {
        ...RARE,
        ...worn("kit"),
        grantedGear: [{ of: "kit-1+lamp", in: "none", state: "worn" }],
      },
    );
    expect(b.items.map((i) => i.address)).toEqual(["kit-1", "kit-1+pen"]);
    expect(lines(b, "skill.athletics")).toEqual([[0, "ath"]]);
    expect(flags(b)).toEqual(["skill.athletics"]);
    expect(b.sheet.bulk).toMatchObject({
      carried: 0,
      unverified: true,
      lines: [{ item: "kit-1+lamp", bulk: 0, unverified: true }],
    });
  });

  it("[BUILD-039] [BUILD-049] a part that the grade takes away has a line of 0 credits", () => {
    const lamp = item("lamp", {
      variants: [
        variant("COMMERCIAL"),
        variant("TACTICAL", { price: { credits: 40 } }),
      ],
    });
    const kit = graded(
      "kit",
      { builtIn: [{ id: "lamp", itemId: "item.lamp" }] },
      { builtIn: [{ id: "pen", itemId: "item.pen" }] },
    );
    const how: Wearer = {
      ...worn("kit"),
      grantedGear: [{ of: "kit-1+lamp", grade: "tactical" }],
    };
    const all = [kit, lamp, item("pen")];
    expect(wear(all, how).sheet.wealth.lines).toEqual([
      { item: "kit-1+lamp", credits: 40, unverified: false },
    ]);
    const { wealth } = wear([...all, raises("kit")], { ...RARE, ...how }).sheet;
    expect(wealth).toMatchObject({ spent: 0, unverified: true });
    expect(wealth.lines).toEqual([
      { item: "kit-1+lamp", credits: 0, unverified: true },
    ]);
  });

  it("[BUILD-033] [BUILD-036] [BUILD-049] a part of the same id that is another item is another part", () => {
    const part = (name: string): JsonObject => ({
      builtIn: [{ id: "part", itemId: `item.${name}` }],
    });
    const b = wear(
      [
        graded("kit", part("lamp"), part("pen")),
        item("lamp", { bulk: bulk(1) }, { effects: [athletics(1)] }),
        item("pen", { bulk: bulk(2) }, { effects: [athletics(2)] }),
        raises("kit"),
      ],
      {
        ...RARE,
        ...worn("kit"),
        grantedGear: [{ of: "kit-1+part", in: "none", state: "worn" }],
      },
    );
    expect(b.items.map((i) => [i.address, i.unverified])).toEqual([
      ["kit-1", false],
      ["kit-1+part", true],
    ]);
    // The line that says what the other item changed is one of 0.
    expect(lines(b, "skill.athletics")).toEqual([
      [2, "ath"],
      [0, "ath"],
    ]);
    expect(flags(b)).toEqual(["skill.athletics"]);
    expect(b.sheet.bulk).toMatchObject({
      carried: 2,
      unverified: true,
      lines: [{ item: "kit-1+part", bulk: 2, unverified: true }],
    });
  });

  it("[BUILD-033] [BUILD-036] [BUILD-049] a part of the same id has its own changes to other items", () => {
    const part = (name: string): JsonObject => ({
      builtIn: [{ id: "part", itemId: `item.${name}` }],
    });
    const glows: JsonObject = {
      id: "glows",
      activation: "ACTIVATION_PASSIVE",
      modifyItem: {
        items: { itemIds: ["item.club"] },
        addTraits: [{ name: "glow" }],
      },
    };
    const b = wear(
      [
        entity("trait.glow"),
        graded("kit", part("lamp"), part("pen")),
        item("lamp", {}, { effects: [glows] }),
        item("pen"),
        item("club", WEAPON),
        raises("kit"),
      ],
      {
        ...RARE,
        inventory: [
          entry("kit-1", WORN),
          entry("club-1", { state: "wielded" }),
        ],
        grantedGear: [{ of: "kit-1+part", in: "none", state: "worn" }],
      },
    );
    expect(b.sheet.strikes).toMatchObject([
      { item: "club-1", traits: [], unverified: true },
    ]);
  });

  it("[BUILD-036] the order of the traits of a Strike marks nothing", () => {
    const traits = (...names: string[]): JsonObject => ({
      traits: names.map((name) => ({ name })),
    });
    const b = wear(
      [
        entity("trait.glow"),
        entity("trait.agile"),
        graded(
          "club",
          traits("agile", "glow"),
          traits("glow", "agile"),
          WEAPON,
        ),
        raises("club"),
      ],
      { ...RARE, inventory: [entry("club-1", { state: "wielded" })] },
    );
    expect(b.sheet.strikes).toMatchObject([
      { item: "club-1", traits: ["glow", "agile"], unverified: false },
    ]);
  });

  it.each([
    ["a Strike", {}],
    ["an Area Fire", { area: CONE }],
  ])(
    "[BUILD-049] [BUILD-062] the printed ammunition of %s that only the grade gives marks it",
    (_, mode) => {
      const printed = { magazine: 10, expend: 1 };
      const attack = (tactical: JsonObject) => {
        const weapon = {
          category: "WEAPON_CATEGORY_SIMPLE",
          range: 60,
          damage: { dice: 1, die: 6, damageTypeId: "damage-type.fire" },
          ...mode,
        };
        const { strikes, areaAttacks } = wear(
          [
            graded(
              "gun",
              {},
              { weapon: { ...weapon, ...tactical } },
              { hands: 1, weapon: { ...weapon, ...printed } },
            ),
            raises("gun"),
          ],
          { ...RARE, inventory: [entry("gun-1", { state: "wielded" })] },
        ).sheet;
        return [...strikes, ...areaAttacks].map((a) => [
          a.printedAmmunition,
          a.unverified,
        ]);
      };
      expect(attack(printed)).toEqual([[printed, false]]);
      for (const other of [
        { magazine: 20, expend: 1 },
        { magazine: 10, expend: 2 },
        { magazine: 10 },
      ])
        expect(attack(other)).toEqual([[other, true]]);
    },
  );
});

describe("what an unverified grade gives a place", () => {
  const armor = (upgradeSlots: number): JsonObject => ({
    armor: { category: "ARMOR_CATEGORY_HEAVY", acBonus: 5, upgradeSlots },
  });
  const pad = item(
    "pad",
    {
      installsInto: ["SLOT_KIND_UPGRADE"],
      installHost: [{ armor: [{}] }],
    },
    {
      effects: [
        athletics(1),
        {
          id: "more",
          activation: "ACTIVATION_PASSIVE",
          modifyItem: { items: { armor: [{}] }, armor: { acBonusIncrease: 1 } },
        },
      ],
    },
  );

  it("[BUILD-036] [BUILD-049] an upgrade in a slot that only the grade gives marks what it changes", () => {
    const b = wear(
      [graded("suit", armor(0), armor(1), armor(0)), pad, raises("suit")],
      {
        ...RARE,
        inventory: [entry("suit-1", WORN), entry("pad-1", { in: "suit-1" })],
      },
    );
    expect(b.problems).toEqual([]);
    expect(statOf(b, "ac").total).toBe(19);
    expect(flags(b)).toEqual(["ac", "skill.athletics"]);
  });
});

describe("a value that reads an item", () => {
  const RESILIENCE = {
    id: "ward",
    activation: "ACTIVATION_PASSIVE",
    modifier: {
      selector: { target: "SELECTOR_TARGET_SAVE", key: "reflex" },
      bonusType: "BONUS_TYPE_ITEM",
      value: { ref: { kind: "REF_KIND_RESILIENCE" } },
    },
  };
  const resilient = { traits: [{ name: "resilient", value: "1" }] };
  const LIGHT = { armor: { category: "ARMOR_CATEGORY_LIGHT" } };

  it("[BUILD-036] resilience that only an unverified grade gives is unverified", () => {
    const b = wear([graded("suit", {}, resilient, LIGHT), raises("suit")], {
      ...RARE,
      ...worn("suit"),
      effects: [RESILIENCE],
    });
    expect(lines(b, "save.reflex")).toEqual([[1, "ward"]]);
    expect(flags(b)).toEqual(["save.reflex"]);
  });

  it("[BUILD-036] so is resilience that unverified armor gives", () => {
    const of = (traits: JsonObject) =>
      flags(
        wear([suit("LIGHT", {}, [], { ...UNCOMMON, ...traits })], {
          ...worn("suit"),
          effects: [RESILIENCE],
        }),
      );
    expect(of(resilient)).toEqual(["save.reflex"]);
    expect(of({})).toEqual([]);
  });

  it("[BUILD-036] so is the tracking of a picked weapon that only an unverified grade gives", () => {
    const aims = {
      id: "aim",
      activation: "ACTIVATION_PASSIVE",
      modifier: {
        selector: { target: "SELECTOR_TARGET_SAVE", key: "reflex" },
        bonusType: "BONUS_TYPE_ITEM",
        value: { ref: { kind: "REF_KIND_TRACKING", choiceId: "one" } },
      },
    };
    const gun = (tactical: JsonObject) =>
      graded(
        "gun",
        {},
        { traits: [{ name: "tracking", value: "1" }], ...tactical },
        { weapon: { category: "WEAPON_CATEGORY_SIMPLE" } },
      );
    const kit = item(
      "kit",
      {},
      { effects: [choose("one", "ITEM", { owned: true }), aims] },
    );
    const b = wear([entity("trait.tracking"), gun({}), kit, raises("gun")], {
      ...RARE,
      inventory: [
        entry("gun-1"),
        entry("kit-1", {
          ...WORN,
          choices: [
            { slot: "item.kit/one", level: 0, picks: [{ owned: "gun-1" }] },
          ],
        }),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(lines(b, "save.reflex")).toEqual([[1, "aim"]]);
    expect(flags(b)).toEqual(["save.reflex"]);
  });
});

describe("an area attack of a weapon whose grade an unverified feat raises", () => {
  const byText = (a: unknown, b: unknown): number =>
    String(a).localeCompare(String(b));
  const FIRE = "damage-type.fire";
  const dice = (n: number): JsonObject => ({
    damage: { dice: n, die: 6, damageTypeId: FIRE },
  });
  const tracking = (value: string): JsonObject => ({
    traits: [{ name: "tracking", value }],
  });
  /** `weapon` with what each grade makes of its statistics and traits. */
  const grades = (
    weapon: JsonObject,
    commercial: JsonObject,
    tactical: JsonObject,
  ): JsonObject => ({
    ...weapon,
    item: {
      ...(weapon["item"] as JsonObject),
      variants: [
        variant("COMMERCIAL", commercial),
        variant("TACTICAL", tactical),
      ],
    },
  });
  /** The area attacks with their numbers, each followed by what says that it is unverified. */
  const marks = (weapons: JsonObject[], name: string) =>
    aimed(weapons, name).map((a) => [
      areaOf(a),
      a.unverified,
      [a.damage?.dice, a.damage?.bonus.unverified],
      [a.dc?.total, a.dc?.unverified, a.dc === undefined ? [] : shown(a.dc)],
    ]);
  const aimed = (
    weapons: JsonObject[],
    name: string,
    kits: JsonObject[] = [],
  ) => {
    const b = aiming(
      [entity("trait.tracking"), ...weapons, ...kits, raises(name)],
      {
        ...RARE,
        hands: 10,
        inventory: [
          ...weapons.map(({ id }) => {
            const weapon = (id as string).slice("item.".length);
            return entry(`${weapon}-1`, { state: "wielded" });
          }),
          ...kits.map(() => entry("kit-1", WORN)),
        ],
      },
    );
    expect(b.items.every((i) => !i.unverified)).toBe(true);
    return b.sheet.areaAttacks;
  };
  const weaponOf = (weapon: JsonObject): JsonObject =>
    (weapon["item"] as JsonObject)["weapon"] as JsonObject;
  const rifle = gun("gun", { area: { ...CONE, size: 15 } });
  const other = gun("other", { area: CONE });
  const unchanged = [
    "other-1 area cone 60",
    false,
    [1, false],
    [17, false, []],
  ];
  /** The marks of a cone weapon beside another one. */
  const cone = (commercial: JsonObject, tactical: JsonObject) => {
    const [first, ...rest] = marks(
      [grades(rifle, commercial, tactical), other],
      "gun",
    );
    expect(rest).toEqual([unchanged]);
    return first;
  };
  const rifleWith = (more: JsonObject): JsonObject => ({
    weapon: { ...weaponOf(rifle), ...more },
  });

  it("[BUILD-036] [BUILD-043] is marked when its dice or its size differ, and its DC is not", () => {
    expect(cone({}, {})).toEqual([
      "gun-1 area cone 15",
      false,
      [1, false],
      [17, false, []],
    ]);
    expect(cone({}, rifleWith(dice(2)))).toEqual([
      "gun-1 area cone 15",
      true,
      [2, false],
      [17, false, []],
    ]);
    expect(cone({}, rifleWith({ area: { ...CONE, size: 30 } }))).toEqual([
      "gun-1 area cone 30",
      true,
      [1, false],
      [17, false, []],
    ]);
  });

  it("[BUILD-036] [BUILD-043] has an unverified DC when that differs, and only then", () => {
    expect(cone(tracking("1"), tracking("2"))).toEqual([
      "gun-1 area cone 15",
      true,
      [1, false],
      [19, true, ["item:tracking 2 applied"]],
    ]);
    expect(cone(tracking("1"), {})).toEqual([
      "gun-1 area cone 15",
      true,
      [1, false],
      [17, true, ["item:tracking 0 applied"]],
    ]);
    expect(
      cone(tracking("1"), { ...tracking("1"), ...rifleWith(dice(2)) }),
    ).toEqual([
      "gun-1 area cone 15",
      true,
      [2, false],
      [18, false, ["item:tracking 1 applied"]],
    ]);
  });

  it("[BUILD-036] [BUILD-043] so is each attack of a launcher with such a grenade, and no other", () => {
    const shell = grenade("shell");
    const of = (tactical: JsonObject) =>
      marks(
        [grades(shell, {}, tactical), grenade("stone"), launcher()],
        "shell",
      );
    const at = (unverified: boolean, size: number, n: number) => [
      [
        `shell-1 area burst ${size} 70`,
        unverified,
        [n, false],
        [17, false, []],
      ],
      ["stone-1 area burst 10 70", false, [2, false], [17, false, []]],
      [
        `launcher-1 shell-1 area burst ${size} 120`,
        unverified,
        [n, false],
        [17, false, []],
      ],
      [
        "launcher-1 stone-1 area burst 10 120",
        false,
        [2, false],
        [17, false, []],
      ],
    ];
    const shellWith = (more: JsonObject): JsonObject => ({
      weapon: { ...weaponOf(shell), ...more },
    });
    expect(of({}).toSorted(byText)).toEqual(at(false, 10, 2).toSorted(byText));
    expect(of(shellWith(dice(3))).toSorted(byText)).toEqual(
      at(true, 10, 3).toSorted(byText),
    );
    expect(
      of(shellWith({ area: { shape: "AREA_SHAPE_BURST", size: 20 } })).toSorted(
        byText,
      ),
    ).toEqual(at(true, 20, 2).toSorted(byText));
  });

  it("[BUILD-036] [BUILD-043] says which number differs when the grade of other gear changes it", () => {
    const of = (weapon: string, commercial: JsonObject, tactical: JsonObject) =>
      aimed([gun(), grenade("shell"), grenade("stone"), launcher()], "kit", [
        kitOf([commercial], [tactical]),
      ])
        .map((a) => [
          areaOf(a),
          a.unverified,
          a.dc?.unverified,
          a.damage?.bonus.unverified,
          a.damage?.extra.map((e) => [e.dice, e.unverified]),
        ])
        .filter(([name]) => String(name).includes(weapon));
    const items = (name: string): JsonObject => ({ itemIds: [`item.${name}`] });
    const wide = (size: number) =>
      change("wide", { area: { ...CONE, size } }, items("gun"));
    const burn = (n: number) =>
      change(
        "burn",
        { extraDamage: [{ dice: n, die: 4, damageTypeId: FIRE }] },
        items("shell"),
      );
    const harder = (value: number) =>
      modifier("dc", "AREA_DC", value, {}, "item.shell");
    expect(of("gun-1", wide(15), wide(30))).toEqual([
      ["gun-1 area cone 30", true, false, false, []],
    ]);
    expect(of("gun-1", wide(15), wide(15))).toEqual([
      ["gun-1 area cone 15", false, false, false, []],
    ]);
    const shells = (
      dc: [loose: boolean, launched: boolean],
      extra: unknown[],
    ) => [
      ["shell-1 area burst 10 70", false, dc[0], false, extra],
      ["launcher-1 shell-1 area burst 10 120", false, dc[1], false, extra],
    ];
    expect(of("shell-1", burn(1), burn(2))).toEqual(
      shells([false, false], [[2, true]]),
    );
    expect(of("shell-1", burn(2), burn(2))).toEqual(
      shells([false, false], [[2, false]]),
    );
    expect(of("shell-1", harder(1), harder(2))).toEqual(
      shells([true, false], []),
    );
    for (const [a, b] of [
      [burn(1), burn(2)],
      [harder(1), harder(2)],
    ] as const)
      expect(of("stone-1", a, b)).toEqual([
        ["stone-1 area burst 10 70", false, false, false, []],
        ["launcher-1 stone-1 area burst 10 120", false, false, false, []],
      ]);
  });

  it("[BUILD-036] [BUILD-043] a launcher whose tracking differs marks the DC of its attacks", () => {
    expect(
      marks(
        [grades(launcher(), tracking("1"), tracking("2")), grenade("shell")],
        "launcher",
      ).toSorted(byText),
    ).toEqual([
      [
        "launcher-1 shell-1 area burst 10 120",
        false,
        [2, false],
        [19, true, ["item:tracking 2 applied"]],
      ],
      ["shell-1 area burst 10 70", false, [2, false], [17, false, []]],
    ]);
  });
});

describe("every kind of number on the sheet", () => {
  const passive = (id: string, kind: JsonObject): JsonObject => ({
    id,
    activation: "ACTIVATION_PASSIVE",
    ...kind,
  });
  const effects = [
    passive("fly", {
      setSpeed: { movementId: "movement.fly", value: { constant: 10 } },
    }),
    passive("sense", { grantSense: { senseId: "sense.keen" } }),
    passive("tongue", {
      grantLanguage: { fixed: ["language.common-tongue"] },
    }),
    passive("resist", {
      resistance: {
        damageTypeId: "damage-type.fire",
        value: { constant: 2 },
      },
    }),
    passive("weak", {
      weakness: { damageTypeId: "damage-type.fire", value: { constant: 1 } },
    }),
    passive("immune", { immunity: { conditionId: "condition.sample" } }),
    passive("points", {
      resource: {
        id: "points",
        max: { constant: 2 },
        recharge: "RECHARGE_DAILY",
      },
    }),
    passive("note", {
      note: {
        selector: { target: "SELECTOR_TARGET_AC" },
        text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Sample" },
      },
    }),
    passive("hands", { grantHands: { add: 1 } }),
    modifier("implants", "AUGMENTATION_LIMIT", 1),
    modifier("budget", "STARTING_WEALTH", 10),
  ];
  const marksOf = ({ sheet: s }: Build) => ({
    speed: s.speeds.get("movement.fly")?.unverified,
    senses: s.senses.map((g) => g.unverified),
    languages: s.languages.map((g) => g.unverified),
    resistances: s.resistances.map((g) => g.unverified),
    weaknesses: s.weaknesses.map((g) => g.unverified),
    immunities: s.immunities.map((g) => g.unverified),
    resources: s.resources.map((g) => g.unverified),
    hands: [s.hands.unverified, s.hands.parts.at(-1)?.unverified],
    implants: s.limits.implants.max.unverified,
    wealth: [s.wealth.unverified, s.wealth.budgetParts.at(-1)?.unverified],
  });
  const all = (is: boolean): ReturnType<typeof marksOf> => ({
    speed: is,
    senses: [is],
    languages: [is],
    resistances: [is],
    weaknesses: [is],
    immunities: [is],
    resources: [is],
    hands: [is, is],
    implants: is,
    wealth: [is, is],
  });
  const wearing = (commercial: JsonObject, tactical: JsonObject): Build =>
    wear(
      [
        entity("sense.keen"),
        entity("language.common-tongue"),
        entity("condition.sample"),
        graded("kit", commercial, tactical),
        raises("kit"),
      ],
      { ...RARE, ...worn("kit") },
    );

  it("[BUILD-036] is unverified when only an unverified grade gives it, and not when both do", () => {
    const given = { effects };
    expect(marksOf(wearing({}, given))).toEqual(all(true));
    expect(marksOf(wearing(given, given))).toEqual(all(false));
  });

  it("[BUILD-038] [BUILD-039] so are the UPBs, apart from the credits", () => {
    const marks = (b: Build) => {
      const { upb, upbUnverified, unverified } = b.sheet.wealth;
      return [upb, upbUnverified, unverified];
    };
    const chip = item("chip", { price: { upb: 7 } });
    const part: JsonObject = { builtIn: [{ id: "chip", itemId: "item.chip" }] };
    const of = (commercial: JsonObject, tactical: JsonObject) =>
      marks(
        wear([graded("kit", commercial, tactical), chip, raises("kit")], {
          ...RARE,
          ...worn("kit"),
        }),
      );
    expect(of({}, {})).toEqual([0, false, false]);
    expect(of({}, part)).toEqual([7, true, false]);
    expect(of(part, {})).toEqual([0, true, false]);
    expect(of(part, part)).toEqual([7, false, false]);
    const owned = (more: JsonObject) =>
      marks(wear([item("kit", { price: { upb: 7 } }, more)], worn("kit")));
    expect(owned(UNCOMMON)).toEqual([7, true, false]);
    expect(owned({})).toEqual([7, false, false]);
    expect(marks(wear([item("kit", {}, UNCOMMON)], worn("kit")))).toEqual([
      0,
      false,
      false,
    ]);
  });

  it("[BUILD-038] [BUILD-040] so is a part of the hands that differs only in what it can hold", () => {
    const tail = (more: JsonObject): JsonObject => ({
      effects: [passive("tail", { grantHands: { add: 1, ...more } })],
    });
    const of = (commercial: JsonObject, tactical: JsonObject) => {
      const { hands } = wearing(tail(commercial), tail(tactical)).sheet;
      return [hands.total, hands.unverified, hands.parts.at(-1)?.unverified];
    };
    expect(of({}, {})).toEqual([3, false, false]);
    expect(of({ maxBulk: bulk(1) }, { maxBulk: bulk(2) })).toEqual([
      3,
      false,
      true,
    ]);
    expect(of({}, { holdOnly: true })).toEqual([3, false, true]);
  });

  it("[BUILD-036] but not a number of it that rests only on a trait it has either way", () => {
    const KICKBACK: JsonObject = { traits: [{ name: "kickback" }] };
    const of = (commercial: JsonObject, tactical: JsonObject) => {
      const { weapon } = gun()["item"] as { weapon: JsonObject };
      const stronger: JsonObject = {
        weapon: {
          ...weapon,
          damage: { dice: 2, die: 6, damageTypeId: "damage-type.fire" },
        },
      };
      const variants = [
        variant("COMMERCIAL", commercial),
        variant("TACTICAL", { ...stronger, ...tactical }),
      ];
      const b = wear(
        [
          entity("trait.kickback"),
          gun("gun", {}, { body: { variants } }),
          raises("gun"),
        ],
        { ...RARE, inventory: [entry("gun-1", { state: "wielded" })] },
      );
      return b.sheet.strikes.map(({ unverified, attack, damage }) => [
        unverified,
        [shown(attack).includes(KICKS), attack.unverified],
        [damage.bonus.total, damage.bonus.unverified],
      ]);
    };
    const KICKS = "item:kickback -2 applied";
    expect(of(KICKBACK, KICKBACK)).toEqual([[true, [true, false], [1, false]]]);
    expect(of({}, KICKBACK)).toEqual([[true, [true, true], [1, true]]]);
  });

  it("[BUILD-036] so is a Strike that differs by its range, its traits or its multiple attack penalty", () => {
    const gun = (range: number): JsonObject => ({
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        range,
        damage: { dice: 1, die: 6, damageTypeId: "damage-type.fire" },
      },
    });
    const of = (tactical: JsonObject): boolean[] =>
      wear(
        [
          entity("trait.agile"),
          entity("trait.glow"),
          graded("gun", {}, tactical, gun(30)),
          raises("gun"),
        ],
        { ...RARE, inventory: [entry("gun-1", { state: "wielded" })] },
      ).sheet.strikes.map((s) => s.unverified);
    expect(of({})).toEqual([false]);
    expect(of(gun(60))).toEqual([true]);
    expect(of({ traits: [{ name: "glow" }] })).toEqual([true]);
    expect(of({ traits: [{ name: "agile" }] })).toEqual([true]);
  });

  it("[BUILD-036] so is an area attack that differs, while its DC says it itself", () => {
    const { sheet } = wear([]);
    const dc = (total: number): Stat => ({
      id: "area-dc",
      total,
      base: [],
      modifiers: [],
      notes: [],
      unverified: false,
    });
    const cone: AreaAttack = {
      item: "gun-1",
      itemId: "item.gun",
      name: "Gun",
      action: "area",
      actions: 2,
      save: "reflex",
      dc: dc(15),
      shape: "cone",
      size: 15,
      traits: [],
      unverified: false,
      notes: [],
    };
    const marks = (now: Partial<AreaAttack>): (boolean | undefined)[] =>
      markDifferences(
        { ...sheet, areaAttacks: [{ ...cone, ...now }] },
        { ...sheet, areaAttacks: [cone] },
      ).areaAttacks.flatMap((a) => [a.unverified, a.dc?.unverified]);
    expect(marks({})).toEqual([false, false]);
    expect(marks({ size: 30 })).toEqual([true, false]);
    expect(marks({ traits: ["glow"] })).toEqual([true, false]);
    expect(marks({ dc: dc(16) })).toEqual([false, true]);
  });

  it("[BUILD-036] an added area pairs by what adds it, not by its label", () => {
    const { sheet } = wear([]);
    const base: AreaAttack = {
      item: "gun-1",
      itemId: "item.gun",
      from: "Wide shot",
      effectId: "add",
      name: "Gun",
      action: "area",
      actions: 2,
      shape: "burst",
      size: 10,
      traits: [],
      unverified: false,
      notes: [],
    };
    const sure: AreaAttack = { ...base, source: "background.sure" };
    const doubtful: AreaAttack = { ...base, source: "feat.rare", size: 30 };
    expect(
      markDifferences(
        { ...sheet, areaAttacks: [doubtful, sure] },
        { ...sheet, areaAttacks: [sure] },
      ).areaAttacks.map((a) => a.unverified),
    ).toEqual([true, false]);
  });

  it("[BUILD-036] each number of a Strike counts on its own", () => {
    const { sheet } = wear([item("club", WEAPON)], {
      inventory: [entry("club-1", { state: "wielded" })],
    });
    const marks = (now: Partial<Strike>): boolean[] =>
      markDifferences(
        { ...sheet, strikes: sheet.strikes.map((s) => ({ ...s, ...now })) },
        sheet,
      ).strikes.map((s) => s.unverified);
    expect(marks({})).toEqual([false]);
    expect(marks({ map: [-4, -8] })).toEqual([true]);
    expect(marks({ rangeIncrement: 30 })).toEqual([true]);
    expect(marks({ traits: ["glow"] })).toEqual([true]);
  });

  it("[BUILD-049] a condition that only an unverified grade meets marks the total", () => {
    const b = wear([kitOf([], []), raises("kit")], {
      ...RARE,
      ...worn("kit"),
      effects: [
        {
          ...ac,
          when: {
            term: {
              kind: "TERM_KIND_GEAR",
              items: { grades: ["ITEM_GRADE_TACTICAL"] },
            },
          },
        },
      ],
    });
    expect(statOf(b, "ac").total).toBe(14);
    expect(flags(b)).toEqual(["ac"]);
  });

  it("[BUILD-036] a condition of a Strike that reads the hands from before its own entity marks nothing", () => {
    const b = wear(
      [
        kitOf([], []),
        raises("kit"),
        gun(),
        feat("feat.arms", "GENERAL", {}, [
          {
            id: "arms",
            activation: "ACTIVATION_PASSIVE",
            grantHands: { add: 2 },
          },
        ]),
      ],
      {
        ...RARE,
        inventory: [entry("gun-1", { state: "wielded" }), entry("kit-1", WORN)],
        effects: [
          change("few", {
            strikeWhen: {
              compare: {
                lhs: { ref: { kind: "REF_KIND_HANDS" } },
                op: "COMPARE_OP_LE",
                rhs: { constant: 2 },
              },
            },
          }),
          grantFixed("gift", "feat.arms"),
        ],
      },
    );
    expect(b.sheet.hands.total).toBe(4);
    expect(b.sheet.strikes).toMatchObject([
      { item: "gun-1", unverified: false },
    ]);
  });

  it("[BUILD-049] one of an item's change that only the hands of an unverified grade meet marks the Strike", () => {
    const strikeWhen = (id: string, op: string, hands: number) =>
      change(id, {
        strikeWhen: {
          compare: {
            lhs: { ref: { kind: "REF_KIND_HANDS" } },
            op: `COMPARE_OP_${op}`,
            rhs: { constant: hands },
          },
        },
      });
    const arm = (id: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      grantHands: { add: 1 },
    });
    const strikes = (onKit: JsonObject[], onRing: JsonObject[]) => {
      const b = wear(
        [
          kitOf(onKit, [...onKit, arm("more")]),
          raises("kit"),
          item("ring", {}, { effects: onRing }),
          gun(),
          feat("feat.arms", "GENERAL", {}, [arm("arms")]),
        ],
        {
          ...RARE,
          inventory: [
            entry("gun-1", { state: "wielded" }),
            entry("kit-1", WORN),
            entry("ring-1", WORN),
          ],
          effects: [
            strikeWhen("few", "LE", 2),
            grantFixed("gift", "feat.arms"),
          ],
        },
      );
      expect(b.sheet.hands.total).toBe(4);
      return b.sheet.strikes.map((s) => [s.item, s.unverified]);
    };
    const many = strikeWhen("many", "GE", 4);
    const fewer = strikeWhen("fewer", "LE", 3);
    expect(strikes([], [many])).toEqual([["gun-1", true]]);
    expect(strikes([many], [])).toEqual([["gun-1", true]]);
    expect(strikes([], [fewer])).toEqual([]);
  });

  it("[BUILD-049] so does one of a change to another item", () => {
    const b = wear([suit("LIGHT"), kitOf([], []), raises("kit")], {
      ...RARE,
      inventory: [entry("suit-1", WORN), entry("kit-1", WORN)],
      effects: [
        {
          id: "plate",
          activation: "ACTIVATION_PASSIVE",
          modifyItem: { items: { armor: [{}] }, armor: { acBonusIncrease: 1 } },
          when: {
            term: {
              kind: "TERM_KIND_GEAR",
              items: { grades: ["ITEM_GRADE_TACTICAL"] },
            },
          },
        },
      ],
    });
    expect(statOf(b, "ac").modifiers.map((m) => m.value)).toEqual([1]);
    expect(flags(b)).toEqual(["ac"]);
  });

  it("[BUILD-049] nor does one on the armor's category, which a change decides", () => {
    const b = wear([suit("LIGHT"), kitOf([], []), raises("kit")], {
      ...RARE,
      inventory: [entry("suit-1", WORN), entry("kit-1", WORN)],
      effects: [
        {
          id: "bare",
          activation: "ACTIVATION_PASSIVE",
          modifyItem: {
            items: { armor: [{}] },
            armor: { category: "ARMOR_CATEGORY_UNARMORED" },
          },
        },
        {
          ...athletics(1),
          when: {
            term: {
              kind: "TERM_KIND_ARMOR_CATEGORY",
              value: "ARMOR_CATEGORY_UNARMORED",
            },
          },
        },
      ],
    });
    expect(lines(b, "skill.athletics")).toEqual([[1, "ath"]]);
    expect(flags(b)).toEqual([]);
  });
});

describe("spellcasting against a sheet without what is unverified", () => {
  const spell = (
    id: string | undefined,
    rank: number,
    how: Partial<EntrySpell> = {},
  ): EntrySpell => ({
    ...(id === undefined ? {} : { spell: id }),
    rank,
    cantrip: false,
    castable: true,
    signature: false,
    onSpellList: true,
    cached: false,
    removedTraits: [],
    notes: [],
    sources: [{ source: "class.made-up", picked: false }],
    unverified: false,
    ...how,
  });
  const slot = (rank: number, count: number) => ({
    rank,
    count,
    unverified: false,
  });
  const caster = (
    id: string,
    how: Partial<SpellcastingEntry> = {},
  ): SpellcastingEntry => ({
    id,
    kind: "spontaneous",
    tradition: "tradition.ember",
    attack: `spell-attack.${id}`,
    dc: `spell-dc.${id}`,
    slots: [slot(1, 2)],
    recharge: "daily",
    spells: [],
    sources: [{ source: "class.made-up", picked: false }],
    unverified: false,
    ...how,
  });
  const by = (source: string, picked = false) => ({
    sources: [{ source, picked }],
  });
  const plain = wear([], {}).sheet;
  const sheet = (
    spellcasting: readonly SpellcastingEntry[],
    more: Partial<Sheet> = {},
  ): Sheet => ({ ...plain, spellcasting, ...more });
  const compared = (
    now: readonly SpellcastingEntry[],
    sure: readonly SpellcastingEntry[],
  ) => markDifferences(sheet(now), sheet(sure)).spellcasting;
  /** Each entry, slot and spell that is marked. */
  const doubted = (entries: readonly SpellcastingEntry[]): string[] =>
    entries.flatMap((e) => [
      ...(e.unverified ? [e.id] : []),
      ...e.slots.flatMap((s) =>
        s.unverified ? [`${e.id} slot ${s.rank}`] : [],
      ),
      ...e.spells.flatMap((s) =>
        s.unverified
          ? [`${e.id} ${s.spell ?? s.sources[0]?.source}@${s.rank}`]
          : [],
      ),
    ]);

  it("[BUILD-049] an entry is paired by its id, whatever the order, and one that only unverified content gives is unverified", () => {
    const a = caster("a", { spells: [spell("spell.one", 1)] });
    const b = caster("b", { spells: [spell("spell.two", 1)] });
    expect(doubted(compared([a, b], [b, a]))).toEqual([]);
    expect(doubted(compared([a, b], [a]))).toEqual([
      "b",
      "b slot 1",
      "b spell.two@1",
    ]);
    // The lines are not copies, so only the id says which is which.
    expect(
      doubted(
        compared(
          [caster("a"), caster("b")],
          [
            { ...caster("b", by("feat.other")), tradition: "tradition.tide" },
            caster("a", by("feat.other")),
          ],
        ),
      ),
    ).toEqual(["b"]);
  });

  it("[BUILD-049] an entry that differs in what it states is unverified, but not its slots and spells", () => {
    const of = (how: Partial<SpellcastingEntry>) =>
      doubted(
        compared(
          [caster("a", { spells: [spell("spell.one", 1)], ...how })],
          [caster("a", { spells: [spell("spell.one", 1)] })],
        ),
      );
    expect(of({ tradition: "tradition.tide" })).toEqual(["a"]);
    expect(of({ attribute: "wisdom" })).toEqual(["a"]);
    expect(of({ kind: "prepared" })).toEqual(["a"]);
    expect(of({ recharge: "hour" })).toEqual(["a"]);
    expect(of({ dc: "spell-dc.b" })).toEqual(["a"]);
    expect(of({ attack: "spell-attack.b" })).toEqual(["a"]);
    expect(of({ sources: [] })).toEqual([]);
  });

  it("[BUILD-049] slots are paired by rank, and a rank that only unverified content takes away has an unverified 0", () => {
    const [marked] = compared(
      [caster("a", { slots: [slot(1, 2), slot(2, 2)] })],
      [caster("a", { slots: [slot(2, 1), slot(1, 2), slot(0, 5)] })],
    );
    expect(marked?.slots).toEqual([
      { rank: 0, count: 0, unverified: true },
      { rank: 1, count: 2, unverified: false },
      { rank: 2, count: 2, unverified: true },
    ]);
    expect(marked?.unverified).toBe(false);
    // The first line left over in `sure` is of another rank and has the same count.
    const [other] = compared(
      [caster("a", { slots: [slot(1, 3), slot(2, 3)] })],
      [caster("a", { slots: [slot(2, 3), slot(0, 3), slot(1, 2)] })],
    );
    expect(other?.slots).toEqual([
      { rank: 0, count: 0, unverified: true },
      { rank: 1, count: 3, unverified: true },
      { rank: 2, count: 3, unverified: false },
    ]);
  });

  it("[BUILD-049] spells are paired by spell and rank, one without an id by its source and rank", () => {
    const now = [
      spell("spell.one", 1),
      spell("spell.one", 2),
      spell(undefined, 1, by("deity.made-up")),
      spell(undefined, 1, by("feat.made-up")),
    ];
    const sure = [now[2], now[0]].filter((s) => s !== undefined);
    expect(
      doubted(
        compared(
          [caster("a", { spells: now })],
          [caster("a", { spells: sure })],
        ),
      ),
    ).toEqual(["a spell.one@2", "a feat.made-up@1"]);
  });

  // No line of `sure` is a copy of one of `now`, and the second one differs in what it states.
  it.each([
    {
      told: "its rank",
      now: [spell("spell.one", 1), spell("spell.one", 2)],
      sure: [
        spell("spell.one", 2, { ...by("feat.other"), signature: true }),
        spell("spell.one", 1, by("feat.other")),
      ],
      marked: "a spell.one@2",
    },
    {
      told: "its id",
      now: [spell("spell.one", 1), spell("spell.two", 1)],
      sure: [
        spell("spell.two", 1, { ...by("feat.other"), signature: true }),
        spell("spell.one", 1, by("feat.other")),
      ],
      marked: "a spell.two@1",
    },
    {
      told: "its source when it has no id",
      now: [
        spell(undefined, 1, by("deity.made-up")),
        spell(undefined, 1, by("feat.made-up")),
      ],
      sure: [
        spell(undefined, 1, {
          ...by("feat.made-up", true),
          signature: true,
        }),
        spell(undefined, 1, by("deity.made-up", true)),
      ],
      marked: "a feat.made-up@1",
    },
  ])("[BUILD-049] a spell is paired by $told", ({ now, sure, marked }) => {
    expect(
      doubted(
        compared(
          [caster("a", { spells: now })],
          [caster("a", { spells: sure })],
        ),
      ),
    ).toEqual([marked]);
  });

  it("[BUILD-049] a spell that differs in what it states is unverified", () => {
    const of = (how: Partial<EntrySpell>) =>
      doubted(
        compared(
          [caster("a", { spells: [spell("spell.one", 1, how)] })],
          [caster("a", { spells: [spell("spell.one", 1)] })],
        ),
      );
    for (const how of [
      { cantrip: true },
      { castable: false },
      { signature: true },
      { onSpellList: false },
      { cached: true },
      { removedTraits: ["made-up"] },
      { notes: [{ markdown: "a made-up note" } as never] },
    ])
      expect(of(how)).toEqual(["a spell.one@1"]);
  });

  it("[BUILD-049] a spell that a verified source gives too is not marked, whatever its sources and their order", () => {
    const fixed = { source: "class.made-up", picked: false };
    const picked = { source: "feat.made-up", picked: true };
    const of = (how: Partial<EntrySpell>, known: Partial<EntrySpell> = {}) =>
      doubted(
        compared(
          [caster("a", { spells: [spell("spell.one", 1, how)] })],
          [caster("a", { spells: [spell("spell.one", 1, known)] })],
        ),
      );
    expect(of({ sources: [fixed, picked], unverified: true })).toEqual([]);
    expect(
      of({ removedTraits: ["b", "a"] }, { removedTraits: ["a", "b"] }),
    ).toEqual([]);
    const notes = (...texts: string[]) => ({
      notes: texts.map((markdown) => ({ markdown }) as never),
    });
    expect(of(notes("b", "a"), notes("a", "b"))).toEqual([]);
  });

  it("[BUILD-049] a focus pool with another maximum, or one that only unverified content gives, is unverified", () => {
    const pool = (max: number, unverified = false) => ({
      focusPool: { max, spells: ["spell.one"], unverified },
    });
    const of = (now: Partial<Sheet>, sure: Partial<Sheet>) =>
      markDifferences(sheet([], now), sheet([], sure)).focusPool?.unverified;
    expect(of(pool(2), pool(1))).toBe(true);
    expect(of(pool(1), {})).toBe(true);
    expect(of(pool(1, true), pool(1))).toBe(false);
  });

  it("[BUILD-026] [BUILD-049] a character without spells has no entry and no focus pool", () => {
    const marked = markDifferences(plain, plain);
    expect(marked.spellcasting).toEqual([]);
    expect(marked).not.toHaveProperty("focusPool");
  });
});
