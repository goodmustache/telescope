import type { JsonObject } from "@bufbuild/protobuf";
import { readCharacter, toDocument } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { statOf } from "../test/fixtures/activate.ts";
import { areaOf } from "../test/fixtures/area.ts";
import { speedOf } from "../test/fixtures/armor.ts";
import {
  choose,
  feat,
  grantFixed,
  modifier,
  PASSIVE,
  temporarily,
} from "../test/fixtures/build.ts";
import { sized } from "../test/fixtures/bulk.ts";
import { kinds } from "../test/fixtures/credits.ts";
import {
  armorTraining,
  everyKey,
  GEAR,
  GIFTS,
  made,
  outfit,
  PARTS,
  slot,
  whole,
} from "../test/fixtures/gear.ts";
import { fixtureBundle, fixtureRuleset } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import {
  oldDocument,
  oldEntities,
  oldSheet,
} from "../test/fixtures/old-files.ts";
import {
  blade,
  change,
  COLD,
  FIRE,
  gun,
  trained,
} from "../test/fixtures/strikes.ts";
import { build } from "./build.ts";
import { item, variant } from "./owned.testing.ts";
import type { AreaAttack, Build, Strike } from "./types.ts";

const WORN = { state: "worn" } as const;
const WIELDED = { state: "wielded" } as const;
const CARRIED = { state: "carried" } as const;

/** The sheet with the lines of its lists, which follow the inventory, in the order of their items. */
const sorted = ({ sheet }: Build) => {
  const byItem = <T extends { item: string }>(lines: readonly T[]) =>
    lines.toSorted((a, b) => (a.item < b.item ? -1 : 1));
  return {
    ...sheet,
    bulk: { ...sheet.bulk, lines: byItem(sheet.bulk.lines) },
    wealth: { ...sheet.wealth, lines: byItem(sheet.wealth.lines) },
  };
};
const total = (b: Build, id: string): number => statOf(b, id).total;
/** Credits as spent and left. */
const money = (b: Build): number[] => [
  b.sheet.wealth.spent,
  b.sheet.wealth.left,
];
/** Bulk as carried, the encumbered limit and the maximum. */
const load = (b: Build): number[] => [
  b.sheet.bulk.carried,
  b.sheet.bulk.encumbered.total,
  b.sheet.bulk.maximum.total,
];
const hands = (b: Build): number[] => [b.sheet.hands.used, b.sheet.hands.total];
const damageOf = (a: Strike | AreaAttack | undefined) =>
  a?.damage === undefined
    ? undefined
    : [
        a.damage.dice,
        a.damage.die,
        a.damage.typeId,
        a.damage.bonus.total,
        a.damage.extra.length,
      ];
const strike = (b: Build): Strike => {
  const [first] = b.sheet.strikes;
  if (first === undefined) throw new Error("no Strike");
  return first;
};
const situational = (b: Build, id: string): [string, number][] =>
  statOf(b, id)
    .modifiers.filter((m) => m.status === "situational")
    .map((m) => [m.source, m.value]);

/**
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Check Penalty
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Speed Penalty
 * Rules: Starfinder Player Core › Equipment › Shields
 * Rules: Starfinder Player Core › Equipment › Weapons › Attack Rolls
 * Rules: Starfinder Player Core › Equipment › Weapons › Damage Rolls
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items › Bulk › Bulk Limits
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items › Bulk › Bulk Values
 */
describe("a character with armor, a weapon, a shield and a container", () => {
  it("[BUILD-041] its AC, skills and Speed", () => {
    const b = whole(GEAR, { inventory: outfit() });
    expect(b.problems).toEqual([]);
    // 10 + Dexterity 2 to the cap of 1 + trained 3 + armor 4 + subclass 1.
    expect(total(b, "ac")).toBe(19);
    expect(situational(b, "ac")).toEqual([["item.plank", 2]]);
    // Strength 3 meets the requirement: no check penalty, and 5 feet less of the Speed penalty of 5.
    expect([total(b, "skill.brawn"), total(b, "skill.finesse")]).toEqual([
      6, 5,
    ]);
    expect(speedOf(b).total).toBe(25);
  });

  it("[BUILD-042][BUILD-040] its Strike and hands", () => {
    const b = whole(GEAR, { inventory: outfit() });
    expect(b.sheet.strikes).toHaveLength(1);
    // Dexterity 2 + trained 3.
    expect(strike(b)).toMatchObject({
      item: "pistol-1",
      attack: { total: 5 },
      map: [-5, -10],
      rangeIncrement: 60,
    });
    expect(damageOf(strike(b))).toEqual([1, 6, FIRE, 0, 0]);
    expect(hands(b)).toEqual([2, 2]);
  });

  it("[BUILD-039][BUILD-044] its credits and Bulk", () => {
    const b = whole(GEAR, { inventory: outfit() });
    // 65 + 30 + 25 + 1 + 9 × 1 + 3 of 150.
    expect(money(b)).toEqual([133, 17]);
    // 2 + 0.1 + 1 + (2 + 9 × 0.1 − 2 ignored); 5 + 3 and 10 + 3.
    expect(load(b)).toEqual([4, 8, 13]);
  });

  it("[BUILD-041][BUILD-039] heavier armor than its Strength allows and its credits pay for", () => {
    const b = whole(GEAR, {
      background: [armorTraining("HEAVY")],
      inventory: outfit("plate"),
    });
    expect(total(b, "ac")).toBe(20);
    expect([total(b, "skill.brawn"), total(b, "skill.finesse")]).toEqual([
      3, 2,
    ]);
    expect(speedOf(b).total).toBe(15);
    // +3 in place of Dexterity 2.
    expect(situational(b, "save.reflex")).toEqual([["item.plate", 1]]);
    expect(money(b)).toEqual([353, -203]);
    expect(load(b)).toEqual([5, 8, 13]);
    expect(kinds(b)).toEqual(["over-budget"]);
  });
});

/**
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Rules: Starfinder Player Core › Equipment › Grenades › Grenade Launchers
 * Rules: Starfinder Player Core › Classes › Soldier › Soldier Feats › 1st Level › Whirling Swipe
 */
describe("a character with area weapons", () => {
  const swipe = change(
    "swipe",
    {
      area: {
        shape: "AREA_SHAPE_BURST",
        sizeFromReach: true,
        save: "AREA_SAVE_REFLEX",
        actions: 2,
      },
    },
    { weapon: [{ range: "WEAPON_RANGE_MELEE" }] },
    { label: "Round cut" },
  );
  const wielding = (held: string): Build => {
    const { file, ruleset } = made(GEAR, {
      background: [trained("MARTIAL"), swipe],
      credits: [{ amount: 300, note: "" }],
      inventory: ["cannon", "chaingun", "launcher", "glaive"]
        .map((n) => entry(`${n}-1`, n === held ? WIELDED : CARRIED))
        .concat(
          entry("bomb-1", { ...CARRIED, grade: "tactical", quantity: 2 }),
        ),
    });
    // Strength in place of Constitution, for +4.
    const choices = file.choices.map((c) =>
      c.slot === "ancestry.fixture/boosts"
        ? { ...c, picks: [{ attribute: "strength" as const }] }
        : c,
    );
    return build({ ...file, choices }, ruleset);
  };
  /** What every area attack has in common: the DC 10 + trained 3 + Strength 4. */
  const common = { save: "reflex", actions: 2, dc: { total: 17 } };

  it("[BUILD-043] an area weapon", () => {
    const b = wielding("cannon");
    expect(b.problems).toEqual([]);
    expect(b.sheet.strikes).toEqual([]);
    expect(b.sheet.areaAttacks.map(areaOf)).toEqual([
      "cannon-1 area burst 10 50",
    ]);
    expect(b.sheet.areaAttacks[0]).toMatchObject(common);
    expect(damageOf(b.sheet.areaAttacks[0])).toEqual([1, 10, FIRE, 0, 0]);
  });

  it("[BUILD-042][BUILD-043] an automatic weapon", () => {
    const b = wielding("chaingun");
    expect(b.problems).toEqual([]);
    expect(b.sheet.strikes).toHaveLength(1);
    expect(strike(b)).toMatchObject({
      attack: { total: 5 },
      rangeIncrement: 40,
    });
    expect(damageOf(strike(b))).toEqual([1, 8, FIRE, 0, 0]);
    expect(b.sheet.areaAttacks.map(areaOf)).toEqual([
      "chaingun-1 auto cone 20",
    ]);
    expect(b.sheet.areaAttacks[0]).toMatchObject(common);
    expect(damageOf(b.sheet.areaAttacks[0])).toEqual([1, 8, FIRE, 0, 0]);
  });

  it("[BUILD-043] a launcher with a tactical grenade", () => {
    const b = wielding("launcher");
    expect(b.problems).toEqual([]);
    expect(b.sheet.strikes).toEqual([]);
    expect(b.sheet.areaAttacks.map(areaOf)).toEqual([
      "launcher-1 bomb-1 area burst 10 280",
    ]);
    expect(b.sheet.areaAttacks[0]).toMatchObject(common);
    expect(damageOf(b.sheet.areaAttacks[0])).toEqual([2, 8, FIRE, 0, 0]);
  });

  it("[BUILD-042][BUILD-043] a melee weapon with an added area", () => {
    const b = wielding("glaive");
    expect(b.problems).toEqual([]);
    expect(b.sheet.strikes).toHaveLength(1);
    expect(strike(b).attack.total).toBe(7);
    expect(damageOf(strike(b))).toEqual([1, 10, FIRE, 4, 0]);
    expect(b.sheet.areaAttacks.map(areaOf)).toEqual(["glaive-1 area burst 10"]);
    expect(b.sheet.areaAttacks[0]).toMatchObject({
      ...common,
      from: "Round cut",
    });
    expect(damageOf(b.sheet.areaAttacks[0])).toEqual([1, 10, FIRE, 0, 0]);
  });

  it("[BUILD-039][BUILD-044] its credits and Bulk, whichever it wields", () => {
    for (const held of ["cannon", "launcher"]) {
      const b = wielding(held);
      // 40 + 80 + 110 + 30 + 2 × 80 of 150 + 300.
      expect(money(b)).toEqual([420, 30]);
      // 2 + 2 + 3 + 1 + 0.2; 5 + 4 and 10 + 4.
      expect(load(b)).toEqual([8, 9, 14]);
      expect(hands(b)).toEqual([2, 2]);
    }
  });
});

/**
 * Rules: Starfinder Galactic Ancestries › New Ancestries › Copaxi › Copaxi Ancestry Feats › 1st Level › Four-Armed Copaxi
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Vesk › Vesk Heritages › Plated Vesk
 */
describe("a character with four arms, natural armor and a shield", () => {
  const armed = (glaive: "held" | "wielded"): Build =>
    whole(GEAR, {
      background: [
        { id: "arms", activation: PASSIVE, grantHands: { add: 2 } },
        trained("MARTIAL"),
        grantFixed("hide", "item.scales", { state: "ITEM_STATE_WORN" }),
      ],
      inventory: [
        entry("overall-1", WORN),
        entry("plank-1", WIELDED),
        entry("pistol-1", WIELDED),
        entry("glaive-1", { state: glaive }),
      ],
    });

  it("[BUILD-041][BUILD-040] wears the natural armor under an outfit, with three of four hands in use", () => {
    const b = armed("held");
    expect(b.problems).toEqual([]);
    // 10 + Dexterity to the cap of 1 + trained 3 + scales 3 + subclass 1.
    expect(total(b, "ac")).toBe(18);
    expect(situational(b, "ac")).toEqual([["item.plank", 2]]);
    expect([total(b, "skill.brawn"), speedOf(b).total]).toEqual([6, 25]);
    expect(hands(b)).toEqual([3, 4]);
    expect(b.sheet.strikes.map((s) => s.item)).toEqual(["pistol-1"]);
    // 10 + 25 + 30 + 30, and 0.1 + 1 + 0.1 + 1: the scales cost and weigh nothing.
    expect(money(b)).toEqual([95, 55]);
    expect(load(b)).toEqual([2, 8, 13]);
  });

  it("[BUILD-040] wielding a third item is too much for its hands", () => {
    const b = armed("wielded");
    expect(hands(b)).toEqual([4, 4]);
    expect(kinds(b)).toEqual(["too-many-hands"]);
  });
});

/**
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Bulk Conversions for Different Sizes
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Items of Different Sizes
 */
describe("a Large character", () => {
  const large = (shield: object = {}): Build =>
    whole(GEAR, {
      background: [sized("LARGE")],
      inventory: outfit().map((e) =>
        e.id === "plank-1" ? { ...e, ...shield } : e,
      ),
    });

  it("[BUILD-044] carries gear of its size at twice the Bulk, under limits twice as high", () => {
    const b = large();
    expect(b.problems).toEqual([]);
    expect([total(b, "ac"), ...money(b)]).toEqual([19, 133, 17]);
    // 4 + 2 + 0.1 + (4 + 9 × 0.1 − 4 ignored); (5 + 3) × 2 and (10 + 3) × 2.
    expect(load(b)).toEqual([7, 16, 26]);
  });

  it("[BUILD-044] a Medium item of 1 Bulk counts as light", () => {
    // 4 + 0.1 + 0.1 + 0.9.
    expect(load(large({ size: "medium" }))).toEqual([5, 16, 26]);
  });
});

/**
 * Rules: Starfinder Player Core › Equipment › Price
 * Rules: Starfinder Player Core › Equipment › Shoddy Items
 * Rules: Starfinder Player Core › Equipment › Improving Equipment › Grades of Equipment
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items › Bulk › Bulk Limits
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items › Bulk › Bulk Values
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Bulk Conversions for Different Sizes
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Items of Different Sizes
 * Rules: Starfinder Player Core › Equipment › Magic Items › Investing Magic Items
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 * Rules: Starfinder Player Core › Equipment › Weapons › Attack Rolls
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
describe("a file with every key of format 3", () => {
  const how = {
    background: GIFTS,
    feats: ["feat.study"],
    variants: ["variant.house"],
    choices: [
      {
        slot: "feat.study/topic",
        level: 1,
        via: "character/general-feat-1@1",
        picks: [{ option: "runs" }],
      },
    ],
  };
  const entities = [...GEAR, ...PARTS];
  const { file, ruleset } = made(entities, how);
  const document = { ...toDocument(file), ...everyKey };
  const built = (more: object = {}): Build =>
    build(readCharacter({ ...document, ...more }), ruleset);

  it("[BUILD-038][BUILD-042] each kind of gear changes its number", () => {
    const b = built();
    // Two materials, whose rules the build doesn't compute, and two custom items.
    expect(kinds(b).toSorted()).toEqual([
      "custom-item",
      "custom-item",
      "not-computed",
      "not-computed",
    ]);
    expect(total(b, "ac")).toBe(19);
    expect(
      ["perception", "skill.finesse", "skill.insight", "skill.brawn"].map(
        (id) => total(b, id),
      ),
    ).toEqual([4, 6, 6, 7]);
    expect(total(b, "hp.max")).toBe(25);
    expect(speedOf(b).total).toBe(35);
    // The held knife has no Strike.
    expect(b.sheet.strikes.map((s) => s.item)).toEqual(["pistol-1"]);
  });

  it("[BUILD-042] its tactical pistol adds its tracking to the attack", () => {
    // Dexterity 2 + trained 3 + tracking 1.
    expect(strike(built()).attack.total).toBe(6);
  });

  it("[BUILD-038][BUILD-039][BUILD-044] its credits, Bulk, hands and limits", () => {
    const b = built();
    // 65 + 110 + 20 + 4 / 2 + 1 + 7 + 3 + 2 × 10 + 5 + 1 + (18 − 10) of 150 − 10 + 150.
    expect([b.sheet.wealth.budget, ...money(b)]).toEqual([290, 242, 48]);
    // 2 + 0.1 + 0.1 + (2 − 2 ignored) + 0.1 + 4 + 0.2.
    expect(load(b)).toEqual([6, 8, 13]);
    expect(hands(b)).toEqual([2, 3]);
    expect(b.sheet.limits.invested).toMatchObject({ used: 2, max: 10 });
  });

  it("[BUILD-038] the details and the history change nothing", () => {
    expect(built({ details: {}, history: [] })).toEqual(built());
  });

  it("[BUILD-002] the order of the inventory changes nothing on the sheet", () => {
    const inventory = everyKey["inventory"] as unknown[];
    const sheet = sorted(built());
    for (const order of [
      inventory.toReversed(),
      [...inventory.slice(4), ...inventory.slice(0, 4)],
    ])
      expect(sorted(built({ inventory: order }))).toEqual(sheet);
  });
});

describe("the form of the file", () => {
  it("[BUILD-038] files of formats 1, 2 and 3 give the same build", () => {
    const ruleset = fixtureRuleset(fixtureBundle(oldEntities()));
    const [one, two, three] = [1, 2, 3].map((format) =>
      build(readCharacter({ ...oldDocument, format }), ruleset),
    );
    expect(two).toEqual(one);
    expect(three).toEqual(one);
    expect(Object.fromEntries(one?.sheet.stats ?? [])).toEqual(
      oldSheet["stats"],
    );
  });

  it("[BUILD-002] the order of unrelated gear changes nothing on the sheet", () => {
    const inventory = outfit();
    const sheet = sorted(whole(GEAR, { inventory }));
    for (const order of [
      inventory.toReversed(),
      [...inventory.slice(2), ...inventory.slice(0, 2)],
      inventory.toSorted((a, b) => a.id.localeCompare(b.id)),
      [5, 2, 0, 4, 1, 3].flatMap((i) => inventory[i] ?? []),
    ])
      expect(sorted(whole(GEAR, { inventory: order }))).toEqual(sheet);
  });

  it("[BUILD-049] an uncommon item is marked, and a common one isn't", () => {
    const marked = (rarity: string) =>
      statOf(
        whole(
          [
            item(
              "lens",
              {},
              {
                rarity: `RARITY_${rarity}`,
                effects: [modifier("sees", "PERCEPTION", 1)],
              },
            ),
          ],
          { inventory: [entry("lens-1", WORN)] },
        ),
        "perception",
      ).unverified;
    expect([marked("COMMON"), marked("UNCOMMON")]).toEqual([false, true]);
  });
});

describe("what an item is installed in", () => {
  const host = (id: string, target: string): JsonObject => {
    const m = modifier(id, target, 1);
    return during({
      ...m,
      modifier: {
        ...(m["modifier"] as JsonObject),
        selector: {
          target: `SELECTOR_TARGET_${target}`,
          weapon: { host: true },
        },
      },
    });
  };
  /** While the item itself is wielded, as an installed one is with its host; a stored one is carried. */
  const during = (effect: JsonObject): JsonObject => ({
    ...effect,
    activation: "ACTIVATION_WHILE_EQUIPPED",
    when: {
      term: {
        kind: "TERM_KIND_GEAR",
        items: { itemIds: ["item.part"] },
        states: ["ITEM_STATE_WIELDED"],
      },
    },
  });
  const into = (kind: string, ...effects: JsonObject[]): JsonObject =>
    item("part", { installsInto: [`SLOT_KIND_${kind}`] }, { effects });
  const sees = during(modifier("sees", "PERCEPTION", 1));
  const numbers = (b: Build): number[] => [
    total(b, "perception"),
    strike(b).attack.total,
    strike(b).damage.dice,
  ];
  /** A part in the sword's slot for it, or stored in the sword. No data lists the slot for a charm. */
  const fitted = (
    kind: string,
    effect: JsonObject,
    where: "fits" | "other",
  ): Build => {
    const listed = kind === "CHARM" ? [] : [slot("fits", kind)];
    const at = where === "fits" && listed.length === 0 ? {} : { slot: where };
    return whole(
      [
        blade(
          "sword",
          {},
          { body: { slots: [...listed, slot("other", "STORAGE")] } },
        ),
        into(kind, effect),
      ],
      {
        inventory: [
          entry("sword-1", WIELDED),
          entry("part-1", { in: "sword-1", ...at }),
        ],
      },
    );
  };

  it.each([
    ["UPGRADE", host("hits", "STRIKE_ATTACK"), [3, 7, 1]],
    ["CHARM", sees, [4, 6, 1]],
    ["STONE", sees, [4, 6, 1]],
    ["POTENCY_CRYSTAL", host("hits", "STRIKE_ATTACK"), [3, 7, 1]],
    [
      "STRIKING_CRYSTAL",
      during(change("dice", { dice: 2 }, { weapon: [{ host: true }] })),
      [3, 6, 2],
    ],
  ])(
    "[BUILD-034] a %s slot: the installed item changes its number",
    (kind, effect, expected) => {
      const b = fitted(kind, effect, "fits");
      expect(b.problems).toEqual([]);
      expect(numbers(b)).toEqual(expected);
      // Stored in the weapon, it does nothing.
      expect(numbers(fitted(kind, effect, "other"))).toEqual([3, 6, 1]);
    },
  );

  it("[BUILD-034] an ORBITAL_CRYSTAL slot, which a potency crystal gives its host", () => {
    const entities = [
      blade(
        "sword",
        {},
        { body: { slots: [slot("core", "POTENCY_CRYSTAL")] } },
      ),
      item(
        "potency",
        { installsInto: ["SLOT_KIND_POTENCY_CRYSTAL"] },
        {
          effects: [
            {
              id: "gives",
              activation: "ACTIVATION_WHILE_EQUIPPED",
              grantSlot: {
                slot: slot("orbit", "ORBITAL_CRYSTAL"),
                items: { hasInstalledIds: ["item.potency"] },
              },
            },
          ],
        },
      ),
      into(
        "ORBITAL_CRYSTAL",
        during(
          change(
            "extra",
            { extraDamage: [{ dice: 1, die: 6, damageTypeId: COLD }] },
            { weapon: [{ host: true }] },
          ),
        ),
      ),
    ];
    const orbiter = entry("part-1", { in: "sword-1", slot: "orbit" });
    const sword = entry("sword-1", WIELDED);
    const b = whole(entities, {
      inventory: [
        sword,
        entry("potency-1", { in: "sword-1", slot: "core" }),
        orbiter,
      ],
    });
    expect(b.problems).toEqual([]);
    expect(
      strike(b).damage.extra.map((e) => [e.dice, e.die, e.typeId]),
    ).toEqual([[1, 6, COLD]]);
    const without = whole(entities, { inventory: [sword, orbiter] });
    expect(kinds(without)).toEqual(["bad-placement"]);
    expect(strike(without).damage.extra).toEqual([]);
  });
});

describe("what a suit carries on a mount", () => {
  const harness = item("harness", {
    armor: { category: "ARMOR_CATEGORY_LIGHT" },
    slots: [slot("arm", "WEAPON_MOUNT"), slot("brace", "SHIELD_MOUNT")],
  });
  const plank = item("plank", { hands: 1, shield: { acBonus: 2 } });
  const mounted = (where?: string) =>
    whole([harness, gun("gun"), plank], {
      inventory: [
        entry("harness-1", WORN),
        ...(where === undefined
          ? [entry("gun-1", CARRIED), entry("plank-1", CARRIED)]
          : [
              entry("gun-1", { in: where, slot: "arm" }),
              entry("plank-1", { in: where, slot: "brace" }),
            ]),
      ],
    });

  it("[BUILD-034][BUILD-040] a WEAPON_MOUNT and a SHIELD_MOUNT slot: both are ready and take no hand", () => {
    const b = mounted("harness-1");
    expect(b.problems).toEqual([]);
    expect(b.sheet.strikes.map((s) => [s.item, s.attack.total])).toEqual([
      ["gun-1", 5],
    ]);
    expect(situational(b, "ac")).toEqual([["item.plank", 2]]);
    expect(hands(b)).toEqual([0, 2]);
    const packed = mounted();
    expect(packed.sheet.strikes).toEqual([]);
    expect(situational(packed, "ac")).toEqual([]);
  });
});

/**
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Check Penalty
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Speed Penalty
 */
describe("a change of armor", () => {
  it.each([
    ["nothing", {}, [20, 3, 15]],
    ["category", { category: "ARMOR_CATEGORY_MEDIUM" }, [20, 3, 15]],
    ["acBonusIncrease", { acBonusIncrease: 2 }, [22, 3, 15]],
    ["dexCap", { dexCap: 0 }, [19, 3, 15]],
    ["checkPenalty", { checkPenalty: 1 }, [20, 5, 15]],
    ["speedPenalty", { speedPenalty: 5 }, [20, 3, 20]],
    ["strengthRequirement", { strengthRequirement: 3 }, [20, 6, 20]],
  ])("[BUILD-041] %s", (_, armor, expected) => {
    const b = whole(GEAR, {
      background: [
        armorTraining("HEAVY"),
        {
          id: "c",
          activation: PASSIVE,
          modifyItem: { items: { itemIds: ["item.plate"] }, armor },
        },
      ],
      inventory: [entry("plate-1", WORN)],
    });
    expect([total(b, "ac"), total(b, "skill.brawn"), speedOf(b).total]).toEqual(
      expected,
    );
  });

  it("[BUILD-041][BUILD-031] its category decides the training that counts", () => {
    const ac = (...background: JsonObject[]) =>
      total(
        whole(GEAR, { background, inventory: [entry("plate-1", WORN)] }),
        "ac",
      );
    const medium = {
      id: "c",
      activation: PASSIVE,
      modifyItem: {
        items: { itemIds: ["item.plate"] },
        armor: { category: "ARMOR_CATEGORY_MEDIUM" },
      },
    };
    // 10 + Dexterity to the cap of 1 + armor 5 + subclass 1, and trained 3 as medium armor.
    expect([ac(), ac(medium)]).toEqual([17, 20]);
  });
});

/** Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits */
describe("a change of a weapon", () => {
  const changed = (
    body: JsonObject,
    weapon = blade("sword"),
    more: JsonObject[] = [],
    choices: NonNullable<Parameters<typeof whole>[1]>["choices"] = [],
  ): Strike =>
    strike(
      whole([weapon], {
        background: [...more, change("c", body)],
        inventory: [entry("sword-1", WIELDED)],
        choices,
      }),
    );

  it("[BUILD-042] removes and adds traits", () => {
    const agile = blade("sword", {}, { traits: ["agile"] });
    expect(changed({}, agile).map).toEqual([-4, -8]);
    expect(changed({ removeTraits: [{ name: "agile" }] }, agile).map).toEqual([
      -5, -10,
    ]);
    expect(changed({ addTraits: [{ name: "agile" }] }).map).toEqual([-4, -8]);
  });

  it("[BUILD-042] an added trait keeps a value that is there", () => {
    const tracking = blade("sword", {}, { traits: ["tracking:2"] });
    const add = { addTraits: [{ name: "tracking", value: "1" }] };
    // Strength 3 + trained 3, and tracking.
    expect(changed(add, tracking).attack.total).toBe(8);
    expect(changed(add).attack.total).toBe(7);
  });

  it("[BUILD-042] traitsChoice adds the picked trait", () => {
    const traits = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "quick", label: "Quick", trait: { name: "agile" } },
            { id: "plain", label: "Plain", trait: { name: "sweep" } },
          ],
        },
      },
    };
    const map = (option: string) =>
      changed(
        { traitsChoice: "form" },
        undefined,
        [traits],
        [{ slot: "background.fixture/form", level: 1, picks: [{ option }] }],
      ).map[0];
    expect([map("quick"), map("plain")]).toEqual([-4, -5]);
  });

  it.each([
    ["die", { die: 10 }, [1, 10, FIRE]],
    ["dieSteps", { dieSteps: 1 }, [1, 8, FIRE]],
    ["dice", { dice: 2 }, [2, 6, FIRE]],
    ["damageTypeId", { damageTypeId: COLD }, [1, 6, COLD]],
  ])("[BUILD-042] %s", (_, body, expected) => {
    expect(damageOf(changed(body))).toEqual([...expected, 3, 0]);
  });

  it("[BUILD-042] dieSteps stops at a d12", () => {
    const big = blade("sword", {
      damage: { dice: 1, die: 12, damageTypeId: FIRE },
    });
    expect(damageOf(changed({ dieSteps: 1 }, big))).toEqual([
      1,
      12,
      FIRE,
      3,
      0,
    ]);
  });

  it("[BUILD-042] rangeBonus adds to the range", () => {
    expect(changed({ rangeBonus: 20 }, gun("sword")).rangeIncrement).toBe(80);
  });

  it("[BUILD-042] groupId decides what matches the group", () => {
    const m = modifier("hits", "STRIKE_ATTACK", 1);
    const grouped = {
      ...m,
      modifier: {
        ...(m["modifier"] as JsonObject),
        selector: {
          target: "SELECTOR_TARGET_STRIKE_ATTACK",
          weapon: { groupIds: ["weapon-group.polearm"] },
        },
      },
    };
    expect(changed({}, undefined, [grouped]).attack.total).toBe(6);
    expect(
      changed({ groupId: "weapon-group.polearm" }, undefined, [grouped]).attack
        .total,
    ).toBe(7);
  });

  it("[BUILD-033] a granted weapon takes the picked damage type and group", () => {
    const b = whole([blade("sword")], {
      background: [
        choose("energy", "DAMAGE_TYPE"),
        choose("group", "WEAPON_GROUP"),
        grantFixed("gift", "item.sword", {
          state: "ITEM_STATE_WIELDED",
          weaponConfig: { damageTypeChoice: "energy", groupChoice: "group" },
        }),
        {
          ...modifier("hits", "STRIKE_ATTACK", 1),
          modifier: {
            selector: {
              target: "SELECTOR_TARGET_STRIKE_ATTACK",
              weapon: { groupIds: ["weapon-group.polearm"] },
            },
            bonusType: "BONUS_TYPE_UNTYPED",
            value: { constant: 1 },
          },
        },
      ],
      choices: [
        {
          slot: "background.fixture/energy",
          level: 1,
          picks: ["damage-type.cold"],
        },
        {
          slot: "background.fixture/group",
          level: 1,
          picks: ["weapon-group.polearm"],
        },
      ],
    });
    expect(b.problems).toEqual([]);
    expect(strike(b).attack.total).toBe(7);
    expect(damageOf(strike(b))).toEqual([1, 6, "damage-type.cold", 3, 0]);
  });
});

describe("what the character can do with gear", () => {
  /** A selector of training with a category of `kind`. */
  const training = (kind: "WEAPON" | "ARMOR", category: string) => ({
    target: `SELECTOR_TARGET_${kind}_PROFICIENCY`,
    [kind.toLowerCase()]: { categories: [`${kind}_CATEGORY_${category}`] },
  });
  const sword = (category: string) =>
    blade(
      "sword",
      { category: `WEAPON_CATEGORY_${category}` },
      { traits: ["local"] },
    );
  const hit = (category: string, ...background: JsonObject[]): number =>
    strike(
      whole([sword(category)], {
        background,
        inventory: [entry("sword-1", WIELDED)],
      }),
    ).attack.total;
  const local = { traits: [{ name: "local" }] };

  /** Rules: Starfinder Player Core › Ancestries & Backgrounds › Shirren › Shirren Ancestry Feats › 1st Level › Unconventional Weaponry */
  it("[BUILD-031] weapon familiarity counts a martial weapon as simple", () => {
    const familiar = {
      id: "knows",
      activation: PASSIVE,
      weaponFamiliarity: { weapon: [local] },
    };
    expect([hit("MARTIAL"), hit("MARTIAL", familiar)]).toEqual([3, 6]);
    expect(hit("ADVANCED", familiar)).toBe(3);
  });

  /** Rules: Starfinder Galactic Ancestries › New Ancestries › Worlanisi › Worlanisi Ancestry Feats › 5th Level › Vault Guard */
  it("[BUILD-031] a mirrored proficiency gives the rank of another category, from minRank on", () => {
    const mirror = (minRank: string, classFeaturesOnly = false) => ({
      id: "same",
      activation: PASSIVE,
      mirrorProficiency: {
        from: training("WEAPON", "SIMPLE"),
        to: training("WEAPON", "ADVANCED"),
        minRank: `PROFICIENCY_RANK_${minRank}`,
        classFeaturesOnly,
      },
    });
    expect([
      hit("ADVANCED"),
      hit("ADVANCED", mirror("TRAINED")),
      hit("ADVANCED", mirror("EXPERT")),
      // The background gives the training, not the class.
      hit("ADVANCED", mirror("TRAINED", true)),
    ]).toEqual([3, 6, 3, 3]);
  });

  /** Rules: Starfinder Absalom Station: Center of the Galaxy › Factions › Stewards › Peacekeeper › Peacekeeper Adornments */
  it("[BUILD-031] armor familiarity counts an armor as one category lower", () => {
    const coat = item(
      "coat",
      { armor: { category: "ARMOR_CATEGORY_HEAVY", acBonus: 2, dexCap: 1 } },
      local,
    );
    const ac = (...background: JsonObject[]): number =>
      total(
        whole([coat], { background, inventory: [entry("coat-1", WORN)] }),
        "ac",
      );
    const familiar = {
      id: "knows",
      activation: PASSIVE,
      armorFamiliarity: { armor: [local] },
    };
    // 10 + Dexterity to the cap of 1 + armor 2 + subclass 1, and trained 3 with the medium armor's training.
    expect([ac(), ac(familiar)]).toEqual([14, 17]);
  });

  it("[BUILD-032][BUILD-040] an ancestry prints its own number of hands", () => {
    const using = (ancestry: JsonObject) => {
      const b = whole(GEAR, {
        ancestry,
        inventory: [
          entry("cannon-1", WIELDED),
          entry("plank-1", { state: "held" }),
        ],
      });
      return [...hands(b), kinds(b).length];
    };
    expect([using({}), using({ hands: 3 })]).toEqual([
      [3, 2, 1],
      [3, 3, 0],
    ]);
  });

  /** Rules: Starfinder Galactic Ancestries › Versatile Heritages › Xenometric Android › Xenometric Android Feats › Lineages › Homebrewed Core */
  it("[BUILD-044][BUILD-036] size steps up to their limit, which a term of size reads", () => {
    // A feat, since an effect reads the size that came before it.
    const looming = feat("feat.loom", "GENERAL", {}, [
      modifier("looms", "PERCEPTION", 1, {
        when: { term: { kind: "TERM_KIND_SIZE", size: "SIZE_LARGE" } },
      }),
    ]);
    const grown = (steps: number, limit = "SIZE_LARGE"): Build =>
      whole([looming], {
        background: [
          { id: "grows", activation: PASSIVE, setSize: { steps, limit } },
        ],
        feats: ["feat.loom"],
      });
    const read = (b: Build) => [...load(b), total(b, "perception")];
    expect(read(whole([]))).toEqual([0, 8, 13, 3]);
    expect(read(grown(1))).toEqual([0, 16, 26, 4]);
    expect(read(grown(2))).toEqual([0, 16, 26, 4]);
    expect(read(grown(2, "SIZE_HUGE"))).toEqual([0, 32, 52, 3]);
  });

  it("[BUILD-033] the progression's unarmed attacks give each character their Strike", () => {
    const fist = blade("fist", {
      category: "WEAPON_CATEGORY_UNARMED",
      damage: { dice: 1, die: 4, damageTypeId: FIRE },
    });
    const b = whole([fist], {
      progression: { unarmedAttackIds: ["item.fist"] },
    });
    expect(b.sheet.strikes).toHaveLength(1);
    expect(strike(b).attack.total).toBe(6);
    expect(damageOf(strike(b))).toEqual([1, 4, FIRE, 3, 0]);
    expect(hands(b)).toEqual([0, 2]);
  });
});

/** Rules: Starfinder Player Core › Equipment › Improving Equipment › Grades of Equipment */
describe("a value that gear gives", () => {
  const ref = (kind: string, choiceId = ""): JsonObject => ({
    ref: {
      kind: `REF_KIND_${kind}`,
      ...(choiceId === "" ? {} : { choiceId }),
    },
  });
  const valued = (id: string, target: string, value: JsonObject) => {
    const m = modifier(id, target, 0);
    return { ...m, modifier: { ...(m["modifier"] as JsonObject), value } };
  };
  const graded = (name: string, value: string) => [
    variant("COMMERCIAL"),
    variant("ADVANCED", { level: 1, traits: [{ name, value }] }),
  ];

  it("[BUILD-036][BUILD-027] RESILIENCE is that of the worn armor", () => {
    const perception = (grade?: "advanced") =>
      total(
        whole(
          [
            item("vest", {
              armor: { category: "ARMOR_CATEGORY_LIGHT" },
              variants: graded("resilient", "1"),
            }),
          ],
          {
            background: [valued("r", "PERCEPTION", ref("RESILIENCE"))],
            inventory: [
              entry("vest-1", {
                ...WORN,
                ...(grade === undefined ? {} : { grade }),
              }),
            ],
          },
        ),
        "perception",
      );
    expect([perception(), perception("advanced")]).toEqual([3, 4]);
  });

  it("[BUILD-036][BUILD-027][BUILD-016] TRACKING is that of the owned weapon a choice picks", () => {
    const at = (state: "carried" | "elsewhere") => {
      const b = whole(
        [gun("gun", {}, { body: { variants: graded("tracking", "2") } })],
        {
          background: [
            choose("which", "ITEM", { owned: true }),
            valued("t", "PERCEPTION", ref("TRACKING", "which")),
          ],
          choices: [
            {
              slot: "background.fixture/which",
              level: 1,
              picks: [{ owned: "gun-1" }],
            },
          ],
          inventory: [
            entry("gun-1", {
              state,
              grade: "advanced",
              ...(state === "elsewhere" ? { in: "none" } : {}),
            }),
          ],
        },
      );
      expect(b.problems).toEqual([]);
      return total(b, "perception");
    };
    expect([at("carried"), at("elsewhere")]).toEqual([5, 3]);
  });

  it("[BUILD-020][BUILD-036] a GEAR term with a choice reads the picked item alone", () => {
    const at = (picked: string) => {
      const b = whole([gun("gun")], {
        background: [
          choose("which", "ITEM", { owned: true }),
          modifier("ready", "PERCEPTION", 1, {
            when: {
              term: {
                kind: "TERM_KIND_GEAR",
                items: { weapon: [{}] },
                choiceId: "which",
                states: ["ITEM_STATE_WIELDED"],
              },
            },
          }),
        ],
        choices: [
          {
            slot: "background.fixture/which",
            level: 1,
            picks: [{ owned: picked }],
          },
        ],
        inventory: [entry("gun-1", WIELDED), entry("gun-2", CARRIED)],
      });
      expect(b.problems).toEqual([]);
      return total(b, "perception");
    };
    expect([at("gun-1"), at("gun-2")]).toEqual([4, 3]);
  });

  it("[BUILD-036][BUILD-027] TRACKING and WEAPON_DICE are those of the attack", () => {
    const b = whole(
      [
        gun(
          "gun",
          {},
          {
            body: { variants: graded("tracking", "2") },
          },
        ),
      ],
      {
        background: [
          valued("t", "STRIKE_DAMAGE", ref("TRACKING")),
          valued("d", "STRIKE_DAMAGE", ref("WEAPON_DICE")),
          change("two", { dice: 2 }),
        ],
        inventory: [entry("gun-1", { ...WIELDED, grade: "advanced" })],
      },
    );
    expect(damageOf(strike(b))).toEqual([2, 6, FIRE, 4, 0]);
  });

  it("[BUILD-016] minRank offers only the weapons the character is trained with", () => {
    const pick = (name: string): string[] =>
      kinds(
        whole(
          [
            blade("club"),
            blade("maul", { category: "WEAPON_CATEGORY_MARTIAL" }),
          ],
          {
            background: [
              choose("which", "ITEM", {
                item: { weapon: [{}] },
                minRank: "PROFICIENCY_RANK_TRAINED",
              }),
            ],
            choices: [
              {
                slot: "background.fixture/which",
                level: 1,
                picks: [`item.${name}`],
              },
            ],
          },
        ),
      );
    expect([pick("club"), pick("maul")]).toEqual([[], ["illegal-pick"]]);
  });

  it("[BUILD-058] minRank reads a temporary training only for a temporary choice", () => {
    const train = temporarily({
      id: "train",
      activation: "ACTIVATION_PASSIVE",
      grantProficiency: {
        selector: {
          target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
          key: "WEAPON_CATEGORY_MARTIAL",
        },
        rank: "PROFICIENCY_RANK_TRAINED",
        onRedundant: "ON_REDUNDANT_NONE",
      },
    });
    const which = choose("which", "ITEM", {
      item: { weapon: [{}] },
      minRank: "PROFICIENCY_RANK_TRAINED",
    });
    const picked = (choice: JsonObject, by = [train]): string[] =>
      kinds(
        whole([blade("maul", { category: "WEAPON_CATEGORY_MARTIAL" })], {
          background: [...by, choice],
          choices: [
            {
              slot: "background.fixture/which",
              level: 1,
              picks: ["item.maul"],
            },
          ],
        }),
      );
    expect(picked(which)).toEqual(["illegal-pick"]);
    expect(picked(temporarily(which))).toEqual([]);
    const any = temporarily(train, "ANY_OPTION");
    expect(picked(temporarily(which), [any])).toEqual(["illegal-pick"]);
    const passive = { activation: "ACTIVATION_PASSIVE" };
    const simple: JsonObject = {
      id: "simple",
      ...passive,
      grantProficiency: {
        selector: {
          target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
          key: "WEAPON_CATEGORY_SIMPLE",
        },
        rank: "PROFICIENCY_RANK_TRAINED",
        onRedundant: "ON_REDUNDANT_NONE",
      },
    };
    const familiar: JsonObject = {
      id: "familiar",
      ...passive,
      weaponFamiliarity: { weapon: [{ itemIds: ["item.maul"] }] },
    };
    const known = (id: string): JsonObject => ({
      id: "known",
      ...passive,
      grantEntity: { entityId: id },
    });
    const at = (choice: JsonObject, grant: JsonObject): string[] =>
      kinds(
        whole(
          [
            blade("maul", { category: "WEAPON_CATEGORY_MARTIAL" }),
            feat("feat.known", "SKILL", {}, [familiar]),
          ],
          {
            background: [simple, grant, choice],
            choices: [
              {
                slot: "background.fixture/which",
                level: 1,
                picks: ["item.maul"],
              },
            ],
          },
        ),
      );
    const lent = temporarily(known("feat.known"));
    expect(at(which, lent)).toEqual(["illegal-pick"]);
    expect(at(temporarily(which), lent)).toEqual([]);
    expect(at(which, known("feat.known"))).toEqual([]);
  });
});
