import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { linesOf, type Play, statOf } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  PASSIVE,
} from "../test/fixtures/build.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import {
  armed,
  blade,
  change,
  claw,
  COLD,
  FIRE,
  gun,
  lines,
  nameOf,
  trained,
} from "../test/fixtures/strikes.ts";
import type { Stat, Strike } from "./types.ts";

const wielded = { state: "wielded" } as const;
const UNCOMMON = { rarity: "RARITY_UNCOMMON" };
const PLAY = { term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "angry" } };
const group = (name: string): JsonObject => ({
  term: { kind: "TERM_KIND_WEAPON_GROUP", value: `weapon-group.${name}` },
});
const DICE = { ref: { kind: "REF_KIND_WEAPON_DICE" } };
/** An error with one weapon die, and situational without an attack. */
const ERROR = {
  op: {
    operator: "OPERATOR_DIV_FLOOR",
    args: [
      { constant: 1 },
      { op: { operator: "OPERATOR_ADD", args: [DICE, { constant: -1 }] } },
    ],
  },
};
/** Strength +1. */
const FRAIL = ["a", "b"].map((id) => ({
  id,
  activation: PASSIVE,
  attributeBoosts: { flaws: ["ATTRIBUTE_STRENGTH"] },
}));

/** The character with one of the weapon in hand. */
const with1 = (
  weapon: JsonObject,
  how: Play = {},
  rest = {},
  others: readonly JsonObject[] = [],
) => {
  const { id: full } = weapon;
  if (typeof full !== "string") throw new Error("A weapon needs an id.");
  const id = full.slice("item.".length);
  return armed([weapon, ...others], {
    inventory: [entry(`${id}-1`, { ...wielded, ...rest })],
    ...how,
  });
};
const strikesOf = (...args: Parameters<typeof with1>): readonly Strike[] =>
  with1(...args).sheet.strikes;
const only = (...args: Parameters<typeof with1>): Strike => {
  const all = strikesOf(...args);
  const [first] = all;
  if (first === undefined || all.length > 1)
    throw new Error(`${all.length} Strikes`);
  return first;
};
const sum = (stat: Stat): number =>
  stat.base.reduce((a, p) => a + p.value, 0) +
  stat.modifiers.reduce(
    (a, m) => a + (m.status === "applied" ? m.value : 0),
    0,
  );
const totals = (s: Strike) => [s.attack.total, s.damage.bonus.total];

describe("the attack and the damage", () => {
  it("[BUILD-042] a melee Strike uses Strength for both", () => {
    const s = only(claw("fist"));
    expect(s.attack.base).toEqual([
      { label: "strength", value: 3 },
      { label: "trained", value: 3, source: "background.fixture" },
    ]);
    expect(s.damage).toMatchObject({
      dice: 1,
      die: 6,
      typeId: FIRE,
      extra: [],
    });
    expect(s.damage.bonus.base).toEqual([{ label: "strength", value: 3 }]);
    expect(totals(s)).toEqual([6, 3]);
    expect(s.map).toEqual([-5, -10]);
    expect(only(claw("fist", {}, { traits: ["agile"] })).map).toEqual([-4, -8]);
    expect(s.rangeIncrement).toBeUndefined();
    expect([s.situational, s.unverified, s.notes]).toEqual([false, false, []]);
  });

  it("[BUILD-042] a ranged Strike uses Dexterity and adds no attribute to damage", () => {
    const s = only(gun());
    expect(s.attack.base[0]).toEqual({ label: "dexterity", value: 2 });
    expect(s.damage.bonus.base).toEqual([]);
    expect(totals(s)).toEqual([5, 0]);
    expect(s.rangeIncrement).toBe(60);
    expect(totals(only(claw("spit", { range: 20 })))).toEqual([5, 0]);
  });

  it("[BUILD-042] propulsive adds half of Strength, rounded down, to a ranged Strike's damage", () => {
    const bow = gun("gun", {}, { traits: ["propulsive"] });
    const at = (flaws: number) =>
      only(bow, {
        background: Array.from({ length: flaws }, (_, i) => ({
          ...FRAIL[0],
          id: `flaw-${i}`,
        })),
      }).damage.bonus.base;
    expect(at(0)).toEqual([{ label: "half strength", value: 1 }]);
    expect(at(1)).toEqual([{ label: "half strength", value: 1 }]);
    expect(at(2)).toEqual([{ label: "half strength", value: 0 }]);
    expect(at(4)).toEqual([{ label: "half strength", value: -1 }]);
    expect(at(5)).toEqual([{ label: "half strength", value: -1 }]);
    const thrown = gun("gun", {}, { traits: ["propulsive", "thrown:20"] });
    expect(only(thrown).damage.bonus.base).toEqual([
      { label: "strength", value: 3 },
    ]);
  });

  it("[BUILD-042] an untrained attack says so", () => {
    const s = only(gun("gun", { category: "WEAPON_CATEGORY_ADVANCED" }));
    expect(s.attack.base[1]).toEqual({ label: "untrained", value: 0 });
    expect(s.attack.total).toBe(2);
  });

  it("[BUILD-042] finesse takes Dexterity only when it is higher, and damage keeps Strength", () => {
    const fine = blade("blade", {}, { traits: ["finesse"] });
    expect(only(fine).attack.base[0]?.label).toBe("strength");
    const b = only(fine, { background: FRAIL });
    expect(b.attack.base[0]).toEqual({ label: "dexterity", value: 2 });
    expect(b.damage.bonus.base).toEqual([{ label: "strength", value: 1 }]);
    expect(only(blade(), { background: FRAIL }).attack.base[0]?.label).toBe(
      "strength",
    );
  });

  it("[BUILD-042] brutal attacks with Strength, at range too", () => {
    const s = only(gun("gun", {}, { traits: ["brutal"] }));
    expect(s.attack.base[0]?.label).toBe("strength");
    expect(totals(s)).toEqual([6, 0]);
  });

  it("[BUILD-042] a thrown Strike with brutal attacks with Strength", () => {
    const all = strikesOf(
      blade("knife", {}, { traits: ["thrown:20", "brutal"] }),
    );
    expect(all.map((s) => [nameOf(s), s.attack.base[0]?.label])).toEqual([
      ["knife-1 melee", "strength"],
      ["knife-1 thrown", "strength"],
    ]);
  });

  it("[BUILD-042] a thrown melee weapon has a thrown Strike beside its melee one", () => {
    const all = strikesOf(
      blade("knife", {}, { traits: ["thrown:20", "finesse"] }),
    );
    expect(all.map(nameOf)).toEqual(["knife-1 melee", "knife-1 thrown"]);
    expect(all.map(totals)).toEqual([
      [6, 3],
      [5, 3],
    ]);
    expect(all.map((s) => s.rangeIncrement)).toEqual([undefined, 20]);
    expect(all[0]?.traits).toEqual(["thrown 20", "finesse"]);
  });

  it("[BUILD-042] a ranged weapon with thrown has only the thrown Strike, with its own range", () => {
    const s = only(gun("gun", { range: 30 }, { traits: ["thrown"] }));
    expect([nameOf(s), s.rangeIncrement, ...totals(s)]).toEqual([
      "gun-1 thrown",
      30,
      5,
      3,
    ]);
  });

  it("[BUILD-042] a thrown Strike has the proficiency of a ranged one", () => {
    const all = strikesOf(
      blade(
        "knife",
        { category: "WEAPON_CATEGORY_MARTIAL" },
        { traits: ["thrown:20"] },
      ),
      {
        background: [
          trained("MARTIAL", {
            weapon: {
              categories: ["WEAPON_CATEGORY_MARTIAL"],
              range: "WEAPON_RANGE_RANGED",
            },
          }),
        ],
      },
    );
    expect(all.map((s) => s.attack.base[1]?.label)).toEqual([
      "untrained",
      "trained",
    ]);
  });

  it("[BUILD-042] kickback adds 1 damage and is a penalty only to a weak character that nothing helps", () => {
    const kick = gun("gun", {}, { traits: ["kickback"] });
    const strong = only(kick);
    expect(lines(strong.attack)).toEqual([]);
    expect(lines(strong.damage.bonus)).toEqual(["item:kickback 1 applied"]);
    expect(totals(strong)).toEqual([5, 1]);
    const frail = only(kick, { background: FRAIL });
    expect(frail.attack.modifiers).toEqual([
      {
        value: -2,
        bonusType: "circumstance",
        source: "item.gun",
        effectId: "item:kickback",
        status: "applied",
      },
    ]);
    expect(totals(frail)).toEqual([3, 1]);
    expect(lines(only(kick, { background: FRAIL.slice(1) }).attack)).toEqual(
      [],
    );
    const helped = only(kick, {
      background: [...FRAIL, change("steady", { ignoreKickbackPenalty: true })],
    });
    expect(totals(helped)).toEqual([5, 1]);
  });

  it("[BUILD-042] volley is a situational line of ranged and thrown Strikes", () => {
    const s = only(gun("gun", {}, { traits: ["volley:30"] }));
    expect(s.attack.modifiers).toEqual([
      {
        value: -2,
        bonusType: "untyped",
        source: "item.gun",
        effectId: "item:volley",
        status: "situational",
      },
    ]);
    expect(s.attack.total).toBe(5);
    const both = strikesOf(
      blade("knife", {}, { traits: ["thrown:20", "volley:10"] }),
    );
    expect(both.map((k) => lines(k.attack).length)).toEqual([0, 1]);
  });

  it("[BUILD-042] a shoddy weapon takes an item penalty, with the worst of two", () => {
    const s = only(gun(), {}, { shoddy: true });
    expect(s.attack.modifiers).toEqual([
      {
        value: -2,
        bonusType: "item",
        source: "item.gun",
        effectId: "item:shoddy",
        status: "applied",
      },
    ]);
    expect(totals(s)).toEqual([3, 0]);
    const worse = modifier("bad", "STRIKE_ATTACK", -3);
    (worse["modifier"] as JsonObject)["bonusType"] = "BONUS_TYPE_ITEM";
    const t = only(gun(), { background: [worse] }, { shoddy: true });
    expect(t.attack.total).toBe(2);
    expect(lines(t.attack).toSorted()).toEqual([
      "bad -3 applied",
      "item:shoddy -2 suppressed",
    ]);
  });

  it("[BUILD-042] a shoddy melee weapon takes it too", () => {
    expect(totals(only(blade(), {}, { shoddy: true }))).toEqual([4, 3]);
  });

  it("[BUILD-042] two-hand gives the other die, and data without one gives none", () => {
    const die = (trait: string) =>
      only(blade("blade", {}, { traits: [trait] })).damage;
    expect(die("two-hand:d10")).toMatchObject({ die: 6, twoHandDie: 10 });
    expect(die("two-hand")).not.toHaveProperty("twoHandDie");
    expect(die("two-hand:big")).not.toHaveProperty("twoHandDie");
  });

  it("[BUILD-042] an attack without printed damage has no damage bonus", () => {
    const net = entity("item.net", {
      item: {
        hands: 1,
        weapon: {
          category: "WEAPON_CATEGORY_SIMPLE",
          groupId: "weapon-group.axe",
        },
      },
      traits: [{ name: "kickback" }],
    });
    const s = only(net, { background: [modifier("d", "STRIKE_DAMAGE", 2)] });
    expect(s.damage).toMatchObject({ dice: 0, die: 0, typeId: "", extra: [] });
    expect(s.damage.bonus).toMatchObject({ total: 0, base: [], modifiers: [] });
    expect(s.attack.total).toBe(6);
  });

  it("[BUILD-042] a Large weapon makes a Medium character clumsy, and says so", () => {
    const NOTE = "Wielding this Large weapon makes you clumsy 1.";
    expect(only(gun(), {}, { size: "large" }).notes).toEqual([NOTE]);
    expect(only(gun(), {}, { size: "medium" }).notes).toEqual([]);
    expect(only(claw(), {}, { size: "large" }).notes).toEqual([]);
  });
});

const AREA = { shape: "AREA_SHAPE_CONE", size: 15 };
const mode = (id: string, extra: JsonObject = {}): JsonObject => ({
  id,
  label: id.toUpperCase(),
  groupId: "weapon-group.beam",
  range: 60,
  damage: { dice: 1, die: 6, damageTypeId: FIRE },
  ...extra,
});

describe("modes", () => {
  const allow = change("allow", { allowAreaStrike: true });
  const ids = (modes: JsonObject[], background: JsonObject[] = []) =>
    strikesOf(gun("gun", { modes }), { background }).map((s) => s.modeId);

  it("[BUILD-042] every mode gives a Strike of its own", () => {
    const all = strikesOf(
      gun("gun", {
        modes: [
          mode("hot"),
          mode("ice", {
            groupId: "weapon-group.cryo",
            range: 30,
            damage: { dice: 2, die: 8, damageTypeId: COLD },
            traits: [{ name: "agile" }],
          }),
        ],
      }),
      {
        background: [
          modifier("cryo", "STRIKE_ATTACK", 1, { when: group("cryo") }),
        ],
      },
    );
    expect(
      all.map((s) => [s.name.endsWith("(HOT)"), s.name.endsWith("(ICE)")]),
    ).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(
      all.map((s) => [
        s.damage.dice,
        s.damage.die,
        s.damage.typeId,
        s.rangeIncrement,
        s.map[0],
        s.attack.total,
      ]),
    ).toEqual([
      [1, 6, FIRE, 60, -5, 5],
      [2, 8, COLD, 30, -4, 6],
    ]);
  });

  it("[BUILD-042] a mode with an area gives a Strike only when an effect allows it", () => {
    expect(ids([mode("burst", { area: AREA })])).toEqual([]);
    expect(ids([mode("burst", { area: AREA })], [allow])).toEqual(["burst"]);
  });

  it("[BUILD-042] an allowed area mode gives none beside a Strike with the same damage", () => {
    const burst = mode("burst", { area: AREA });
    expect(ids([burst, mode("shot")], [allow])).toEqual(["shot"]);
    for (const damage of [
      { dice: 2, die: 6, damageTypeId: FIRE },
      { dice: 1, die: 8, damageTypeId: FIRE },
      { dice: 1, die: 6, damageTypeId: COLD },
    ])
      expect(ids([burst, mode("shot", { damage })], [allow])).toEqual([
        "burst",
        "shot",
      ]);
    expect(ids([burst, { ...burst, id: "wave" }], [allow])).toEqual(["burst"]);
    expect(ids([burst, mode("shot", { when: PLAY })], [allow])).toEqual([
      "burst",
      "shot",
    ]);
  });

  it("[BUILD-042] another weapon's Strike hides none", () => {
    const b = armed(
      [gun("gun", { modes: [mode("burst", { area: AREA })] }), gun("ray")],
      {
        inventory: [entry("gun-1", wielded), entry("ray-1", wielded)],
        background: [allow],
      },
    );
    expect(b.sheet.strikes.map((s) => s.item)).toEqual(["gun-1", "ray-1"]);
  });

  it("[BUILD-042] a weapon that launches items makes no Strike", () => {
    expect(strikesOf(gun("gun", { launches: { items: {} } }))).toEqual([]);
  });
});

describe("damage that effects add", () => {
  const add = (extraDamage: JsonObject, extra: JsonObject = {}) =>
    change("more", { extraDamage: [extraDamage] }, undefined, extra);
  const extras = (...effects: JsonObject[]) =>
    only(gun(), { background: effects }).damage;

  it("[BUILD-042] keeps its own type and dice beside the weapon's", () => {
    const d = extras(
      add({ dice: 1, die: 4, damageTypeId: COLD, persistent: true }),
    );
    expect(d).toMatchObject({ dice: 1, die: 6, typeId: FIRE });
    expect(d.extra).toEqual([
      {
        dice: 1,
        die: 4,
        typeId: COLD,
        persistent: true,
        source: "background.fixture",
        effectId: "more",
        situational: false,
        unverified: false,
      },
    ]);
  });

  it("[BUILD-042] without a type has the Strike's, and a value reads the weapon's dice", () => {
    expect(extras(add({ value: DICE })).extra).toMatchObject([
      { dice: 0, value: 1, typeId: FIRE, situational: false },
    ]);
    expect(
      only(gun("gun", { damage: { dice: 3, die: 6, damageTypeId: FIRE } }), {
        background: [add({ value: DICE })],
      }).damage.extra[0]?.value,
    ).toBe(3);
  });

  it("[BUILD-042] the attack decides a condition on it, and what depends on play is situational", () => {
    const d = { dice: 1, die: 4, damageTypeId: COLD };
    const state = (extra: JsonObject) =>
      extras(add(d, extra)).extra.map((e) => e.situational);
    expect(state({ when: group("beam") })).toEqual([false]);
    expect(state({ when: group("axe") })).toEqual([]);
    expect(state({ when: PLAY })).toEqual([true]);
    expect(state({ activation: "ACTIVATION_TOGGLED" })).toEqual([true]);
    expect(
      state({ activation: "ACTIVATION_TOGGLED", when: group("beam") }),
    ).toEqual([true]);
  });

  it("[BUILD-042] a value that fails only with the weapon's dice is one problem", () => {
    const b = armed([gun()], {
      inventory: [entry("gun-1", wielded), entry("gun-2", wielded)],
      background: [add({ value: ERROR })],
    });
    expect(b.sheet.strikes.map((s) => s.damage.extra)).toEqual([[], []]);
    expect(b.problems.filter((p) => p.message.includes('"more"'))).toHaveLength(
      1,
    );
  });

  it("[BUILD-042] from uncommon data is unverified, and the rest of the Strike is not", () => {
    const b = with1(
      gun(),
      {
        feats: ["feat.hot"],
      },
      {},
      [feat("feat.hot", "GENERAL", {}, [add({ dice: 1, die: 4 })], UNCOMMON)],
    );
    const [s] = b.sheet.strikes;
    expect(s?.damage.extra[0]?.unverified).toBe(true);
    expect(s?.attack.unverified).toBe(false);
  });
});

describe("what reaches a Strike", () => {
  const pair = (background: readonly JsonObject[]) =>
    armed([gun(), claw()], {
      inventory: [entry("gun-1", wielded), entry("claw-1", { state: "worn" })],
      background,
    }).sheet.strikes.toSorted((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1));
  const both = (effect: JsonObject) => pair([effect]).map(totals);
  const matched = (
    id: string,
    target: string,
    value: number,
    weapon: JsonObject,
  ) => {
    const m = modifier(id, target, value);
    const inner = m["modifier"] as JsonObject;
    return {
      ...m,
      modifier: {
        ...inner,
        selector: { ...(inner["selector"] as JsonObject), weapon },
      },
    };
  };

  it("[BUILD-042] a modifier for Strikes reaches the attack or the damage of all", () => {
    expect(both(modifier("m", "STRIKE_ATTACK", 1))).toEqual([
      [7, 3],
      [6, 0],
    ]);
    expect(both(modifier("m", "STRIKE_DAMAGE", 1))).toEqual([
      [6, 4],
      [5, 1],
    ]);
  });

  it("[BUILD-042] one with a key reaches that item, one with a match what it takes", () => {
    expect(both(modifier("m", "STRIKE_ATTACK", 1, {}, "item.gun"))).toEqual([
      [6, 3],
      [6, 0],
    ]);
    expect(both(matched("m", "STRIKE_DAMAGE", 1, {}))).toEqual([
      [6, 3],
      [5, 1],
    ]);
    expect(
      both(matched("m", "STRIKE_DAMAGE", 1, { includeUnarmed: true })),
    ).toEqual([
      [6, 4],
      [5, 1],
    ]);
    expect(
      both(
        matched("m", "STRIKE_DAMAGE", 1, { groupIds: ["weapon-group.axe"] }),
      ),
    ).toEqual([
      [6, 3],
      [5, 0],
    ]);
  });

  it("[BUILD-042] one for unarmed attacks reaches both numbers of those only", () => {
    expect(both(modifier("m", "UNARMED", 1))).toEqual([
      [7, 4],
      [5, 0],
    ]);
  });

  it("[BUILD-042] one for all checks reaches the attack", () => {
    expect(both(modifier("m", "ALL_CHECKS", -1))).toEqual([
      [5, 3],
      [4, 0],
    ]);
    expect(both(modifier("m", "ALL_CHECKS_AND_DCS", -1))).toEqual([
      [5, 3],
      [4, 0],
    ]);
  });

  it("[BUILD-042] a condition on the weapon is decided for the Strike and situational on Perception", () => {
    const m = modifier("m", "ALL_CHECKS", 1, { when: group("beam") });
    const b = with1(gun(), { background: [m] });
    expect(lines(b.sheet.strikes[0]!.attack)).toEqual(["m 1 applied"]);
    expect(linesOf(b, "perception")).toContain(
      "background.fixture/m:situational",
    );
    expect(both(m)).toEqual([
      [6, 3],
      [6, 0],
    ]);
  });

  it("[BUILD-042] what depends on play is a situational line outside the total", () => {
    const m = modifier("m", "STRIKE_ATTACK", 1);
    for (const extra of [
      { activation: "ACTIVATION_TOGGLED" },
      { when: PLAY },
      { activation: "ACTIVATION_TOGGLED", when: group("beam") },
      { when: { term: { kind: "TERM_KIND_TARGET_TRAIT", value: "undead" } } },
    ]) {
      const s = only(gun(), { background: [{ ...m, ...extra }] });
      expect(lines(s.attack)).toEqual(["m 1 situational"]);
      expect(s.attack.total).toBe(5);
    }
  });

  it("[BUILD-042] a value reads the weapon's dice, and failing only with them is one problem", () => {
    const m = (value: JsonObject) => {
      const e = modifier("m", "STRIKE_DAMAGE", 0);
      return { ...e, modifier: { ...(e["modifier"] as JsonObject), value } };
    };
    expect(
      totals(
        only(gun("gun", { damage: { dice: 2, die: 6, damageTypeId: FIRE } }), {
          background: [m(DICE)],
        }),
      ),
    ).toEqual([5, 2]);
    const b = armed([gun()], {
      inventory: [entry("gun-1", wielded), entry("gun-2", wielded)],
      background: [m(ERROR)],
    });
    expect(b.sheet.strikes.map(totals)).toEqual([
      [5, 0],
      [5, 0],
    ]);
    expect(b.sheet.strikes.map((s) => lines(s.damage.bonus))).toEqual([[], []]);
    const found = b.problems.filter((p) => p.message.includes('"m"'));
    expect(found).toHaveLength(1);
    expect(found[0]?.message.length).toBeLessThan(1000);
  });

  const UPGRADES = { id: "up", kind: "SLOT_KIND_UPGRADE" };

  it("[BUILD-042] an upgrade's own modifier reaches the weapon it is installed in", () => {
    const chip = entity("item.chip", {
      item: { installsInto: ["SLOT_KIND_UPGRADE"] },
      effects: [
        {
          ...matched("aim", "STRIKE_ATTACK", 1, { host: true }),
          activation: "ACTIVATION_WHILE_EQUIPPED",
        },
      ],
    });
    const b = armed([gun("gun", {}, { body: { slots: [UPGRADES] } }), chip], {
      inventory: [
        entry("gun-1", wielded),
        entry("gun-2", wielded),
        entry("chip-1", { in: "gun-1", slot: "up" }),
      ],
    });
    expect(b.sheet.strikes.map((s) => [s.item, s.attack.total])).toEqual([
      ["gun-1", 6],
      ["gun-2", 5],
    ]);
  });

  it("[BUILD-042] an upgrade's own modifier reaches what the gear it is installed in lends its upgrades to", () => {
    const at = (
      weapon: JsonObject,
      lends: JsonObject = { categories: ["WEAPON_CATEGORY_UNARMED"] },
      body: JsonObject = {},
    ) => {
      const wraps = entity("item.wraps", {
        item: {
          slots: [UPGRADES],
          upgradesApplyTo: [lends],
        },
      });
      const chip = entity("item.chip", {
        item: { installsInto: ["SLOT_KIND_UPGRADE"] },
        effects: [
          {
            ...matched("aim", "STRIKE_ATTACK", 1, weapon),
            activation: "ACTIVATION_WHILE_EQUIPPED",
          },
        ],
      });
      return armed([wraps, chip, claw("claw", body), gun()], {
        inventory: [
          entry("gun-1", wielded),
          entry("claw-1", { state: "worn" }),
          entry("wraps-1", { state: "worn" }),
          entry("chip-1", { in: "wraps-1", slot: "up" }),
        ],
      }).sheet.strikes.map((s) => [s.item, s.attack.total]);
    };
    expect(at({ host: true })).toEqual([
      ["gun-1", 5],
      ["claw-1", 7],
    ]);
    expect(at({ host: true, range: "WEAPON_RANGE_RANGED" })).toEqual([
      ["gun-1", 5],
      ["claw-1", 6],
    ]);
    expect(at({})).toEqual([
      ["gun-1", 6],
      ["claw-1", 6],
    ]);
    const axe = { groupId: "weapon-group.axe" };
    const brawling = { host: true, groupIds: ["weapon-group.brawling"] };
    expect(at(brawling, undefined, axe)).toEqual([
      ["gun-1", 5],
      ["claw-1", 7],
    ]);
    const guns = { categories: ["WEAPON_CATEGORY_SIMPLE"] };
    expect(at({ host: true, range: "WEAPON_RANGE_RANGED" }, guns)).toEqual([
      ["gun-1", 6],
      ["claw-1", 6],
    ]);
  });

  it("[BUILD-042] an upgrade in an unarmed attack that lends to itself sees it as it is", () => {
    const at = (groupId: string) =>
      armed(
        [
          claw(
            "claw",
            { groupId: "weapon-group.axe" },
            {
              body: {
                slots: [UPGRADES],
                upgradesApplyTo: [{ categories: ["WEAPON_CATEGORY_UNARMED"] }],
              },
            },
          ),
          entity("item.chip", {
            item: { installsInto: ["SLOT_KIND_UPGRADE"] },
            effects: [
              matched("aim", "STRIKE_ATTACK", 1, {
                host: true,
                includeUnarmed: true,
                groupIds: [groupId],
              }),
            ],
          }),
        ],
        {
          inventory: [
            entry("claw-1", { state: "worn" }),
            entry("chip-1", { in: "claw-1", slot: "up" }),
          ],
        },
      ).sheet.strikes.map((s) => s.attack.total);
    expect(at("weapon-group.axe")).toEqual([7]);
    expect(at("weapon-group.brawling")).toEqual([6]);
  });

  it("[BUILD-042] a passive modifier of an upgrade reaches its weapon however the upgrade came", () => {
    const chip = (name: string) =>
      entity(`item.${name}`, {
        item: { installsInto: ["SLOT_KIND_UPGRADE"] },
        effects: [
          matched("aim", "STRIKE_ATTACK", 1, { host: true }),
          change(
            "burn",
            { extraDamage: [{ dice: 1, die: 4 }] },
            { host: true },
          ),
        ],
      });
    const at = (how: Play, body: JsonObject = { slots: [UPGRADES] }) =>
      armed(
        [gun("gun", {}, { body }), gun("other"), chip("chip"), chip("new")],
        {
          ...how,
          inventory: [
            entry("gun-1", wielded),
            entry("other-1", wielded),
            ...(how.inventory ?? []),
          ],
        },
      ).sheet.strikes.map((s) => [
        s.attack.total,
        s.damage.extra.map((d) => d.source),
      ]);
    const given = { of: "granted:item.chip", in: "gun-1", slot: "up" };
    const background = [grantFixed("give", "item.chip")];
    expect(
      at({ inventory: [entry("chip-1", { in: "gun-1", slot: "up" })] }),
    ).toEqual([
      [6, ["item.chip"]],
      [5, []],
    ]);
    expect(at({ background, grantedGear: [given] })).toEqual([
      [6, ["item.chip"]],
      [5, []],
    ]);
    expect(
      at({
        background,
        grantedGear: [{ ...given, item: "item.new", acquired: "bought" }],
      }),
    ).toEqual([
      [6, ["item.new"]],
      [5, []],
    ]);
    expect(at({}, { builtIn: [{ id: "chip", itemId: "item.chip" }] })).toEqual([
      [6, ["item.chip"]],
      [5, []],
    ]);
  });

  it("[BUILD-042] notes on Strikes are listed on those they reach, once", () => {
    const note = (target: string) => ({
      id: "n",
      activation: PASSIVE,
      note: {
        text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Push the foe." },
        selector: { target: `SELECTOR_TARGET_${target}` },
      },
    });
    const at = (target: string) =>
      pair([note(target)]).map((s) => [
        s.attack.notes?.length ?? 0,
        s.damage.bonus.notes?.length ?? 0,
      ]);
    expect(at("STRIKE_ATTACK")).toEqual([
      [1, 0],
      [1, 0],
    ]);
    expect(at("STRIKE_DAMAGE")).toEqual([
      [0, 1],
      [0, 1],
    ]);
    expect(at("UNARMED")).toEqual([
      [1, 0],
      [0, 0],
    ]);
  });

  it("[BUILD-042] every total is the sum of its breakdown", () => {
    const all = pair([
      modifier("a", "STRIKE_ATTACK", 2),
      modifier("b", "STRIKE_DAMAGE", 3),
      modifier("c", "ALL_CHECKS", -1),
      { ...modifier("d", "UNARMED", 5), activation: "ACTIVATION_TOGGLED" },
    ]);
    for (const s of all)
      for (const stat of [s.attack, s.damage.bonus])
        expect(stat.total).toBe(sum(stat));
    expect(all.map(totals)).toEqual([
      [7, 6],
      [6, 3],
    ]);
  });
});

describe("where ranks come from, and what is unverified", () => {
  const PICK = trained("CHOSEN", { weapon: { fromChoice: "pick" } });
  const ADVANCED = gun("gun", { category: "WEAPON_CATEGORY_ADVANCED" });
  const CHOICE = {
    choices: [
      { slot: "background.fixture/pick", level: 1, picks: ["item.gun"] },
    ],
  };

  it("[BUILD-042] a training that names its weapon by a choice reaches a bought one", () => {
    const s = only(ADVANCED, {
      background: [choose("pick", "ITEM"), PICK],
      ...CHOICE,
    });
    expect(s.attack.base[1]).toEqual({
      label: "trained",
      value: 3,
      source: "background.fixture",
    });
  });

  it("[BUILD-042] and a granted one", () => {
    const b = armed([ADVANCED], {
      background: [choose("pick", "ITEM"), grantPicks("give", "pick"), PICK],
      grantedGear: [{ of: "granted:item.gun", state: "wielded" }],
      ...CHOICE,
    });
    expect(b.sheet.strikes.map((s) => [s.item, s.attack.total])).toEqual([
      ["granted:item.gun", 5],
    ]);
  });

  it("[BUILD-042] an uncommon weapon is unverified, and so is a number with a line of its traits", () => {
    const s = only(
      gun("gun", {}, { traits: ["kickback", "volley:30"], rest: UNCOMMON }),
      { background: FRAIL },
    );
    expect(s.unverified).toBe(true);
    expect([s.attack.unverified, s.damage.bonus.unverified]).toEqual([
      true,
      true,
    ]);
    const plain = only(gun("gun", {}, { rest: UNCOMMON }));
    expect([
      plain.unverified,
      plain.attack.unverified,
      plain.damage.bonus.unverified,
    ]).toEqual([true, false, false]);
    expect(only(gun(), {}, { shoddy: true }).attack.unverified).toBe(false);
    expect(
      only(gun("gun", {}, { rest: UNCOMMON }), {}, { shoddy: true }).attack
        .unverified,
    ).toBe(true);
  });

  it("[BUILD-042] a rank from uncommon data marks the attack only", () => {
    const b = with1(ADVANCED, { feats: ["feat.drill"] }, {}, [
      feat("feat.drill", "GENERAL", {}, [trained("ADVANCED")], UNCOMMON),
    ]);
    const [s] = b.sheet.strikes;
    expect(s?.attack.base).toEqual([
      { label: "dexterity", value: 2 },
      { label: "trained", value: 3, source: "feat.drill" },
    ]);
    expect([
      s?.unverified,
      s?.attack.unverified,
      s?.damage.bonus.unverified,
    ]).toEqual([false, true, false]);
  });

  it("[BUILD-042] so does one whose condition reads the gear", () => {
    const hands = {
      compare: {
        lhs: { ref: { kind: "REF_KIND_HANDS" } },
        op: "COMPARE_OP_GE",
        rhs: { constant: 1 },
      },
    };
    const b = with1(ADVANCED, { feats: ["feat.drill"] }, {}, [
      feat(
        "feat.drill",
        "GENERAL",
        {},
        [{ ...trained("ADVANCED"), when: hands }],
        UNCOMMON,
      ),
    ]);
    const [s] = b.sheet.strikes;
    expect([s?.attack.total, s?.attack.unverified]).toEqual([5, true]);
  });

  it("[BUILD-042] a rank from a granted item stays verified beside a bought copy that gives none", () => {
    const manual = entity("item.manual", {
      item: {},
      effects: [
        {
          ...trained("ADVANCED"),
          when: {
            compare: {
              lhs: { ref: { kind: "REF_KIND_HANDS" } },
              op: "COMPARE_OP_LE",
              rhs: { constant: 2 },
            },
          },
        },
      ],
      ...UNCOMMON,
    });
    const arms = feat("feat.arms", "GENERAL", {}, [
      { id: "arms", activation: PASSIVE, grantHands: { add: 2 } },
    ]);
    const b = armed([ADVANCED, manual, arms], {
      background: [grantFixed("give", "item.manual")],
      feats: ["feat.arms"],
      inventory: [
        entry("gun-1", wielded),
        entry("manual-1", { state: "worn" }),
      ],
      grantedGear: [{ of: "granted:item.manual", state: "worn" }],
    });
    const [s] = b.sheet.strikes;
    expect([s?.attack.total, s?.attack.unverified]).toEqual([5, false]);
  });

  it("[BUILD-042] a rank from an item that an uncommon feat grants is unverified, with the item in no place too", () => {
    const manual = entity("item.manual", {
      item: {},
      effects: [trained("ADVANCED")],
    });
    const at = (place: JsonObject) => {
      const b = with1(
        ADVANCED,
        {
          feats: ["feat.library"],
          grantedGear: [{ of: "granted:item.manual", ...place }],
        },
        {},
        [
          manual,
          feat(
            "feat.library",
            "GENERAL",
            {},
            [grantFixed("give", "item.manual")],
            UNCOMMON,
          ),
        ],
      );
      const [s] = b.sheet.strikes;
      return [s?.attack.total, s?.attack.unverified];
    };
    expect(at({ state: "worn" })).toEqual([5, true]);
    expect(at({ in: "nowhere", slot: "x" })).toEqual([5, true]);
  });

  it("[BUILD-042] a modifier from uncommon data marks the number it is in only", () => {
    const b = with1(gun(), { feats: ["feat.aim"] }, {}, [
      feat(
        "feat.aim",
        "GENERAL",
        {},
        [modifier("m", "STRIKE_ATTACK", 1)],
        UNCOMMON,
      ),
    ]);
    const [s] = b.sheet.strikes;
    expect([
      s?.unverified,
      s?.attack.unverified,
      s?.damage.bonus.unverified,
    ]).toEqual([false, true, false]);
  });

  it("[BUILD-042] a granted weapon names its item, and no gear gives no Strike", () => {
    const b = armed([gun()], {
      background: [grantFixed("give", "item.gun")],
      grantedGear: [{ of: "granted:item.gun", state: "wielded" }],
    });
    expect(b.sheet.strikes.map((s) => s.itemId)).toEqual(["item.gun"]);
    expect(armed([]).sheet.strikes).toEqual([]);
  });

  it("[BUILD-042] 500 weapons with effects stay fast", () => {
    const run = (n: number): number => {
      const inventory = Array.from({ length: n }, (_, i) =>
        entry(`gun-${i}`, wielded),
      );
      const background = Array.from({ length: 20 }, (_, i) =>
        modifier(`m${i}`, "STRIKE_ATTACK", 1, { when: group("beam") }),
      );
      const start = Date.now();
      expect(
        armed([gun()], { inventory, background }).sheet.strikes,
      ).toHaveLength(n);
      return Date.now() - start;
    };
    run(50);
    expect(run(500)).toBeLessThan(2000);
  });
});

describe("the details of a Strike", () => {
  const matchedBy = (
    weapon: JsonObject,
    value: JsonObject = { constant: 1 },
  ) => ({
    id: "m",
    activation: PASSIVE,
    modifier: {
      selector: { target: "SELECTOR_TARGET_STRIKE_ATTACK", weapon },
      bonusType: "BONUS_TYPE_UNTYPED",
      value,
    },
  });
  const uncommonFeat = (...effects: JsonObject[]) => [
    feat("feat.odd", "GENERAL", {}, effects, UNCOMMON),
  ];

  it("[BUILD-042] a match reads the damage type and the traits of the mode", () => {
    const modal = gun("gun", {
      modes: [
        mode("a"),
        mode("b", {
          damage: { dice: 1, die: 6, damageTypeId: COLD },
          traits: [{ name: "agile" }],
        }),
      ],
    });
    const at = (weapon: JsonObject) =>
      strikesOf(modal, { background: [matchedBy(weapon)] }).map(
        (s) => s.attack.total,
      );
    expect(at({ damageTypeIds: [COLD] })).toEqual([5, 6]);
    expect(at({ traits: [{ name: "agile" }] })).toEqual([5, 6]);
  });

  it("[BUILD-042] a match reads the hands the weapon takes", () => {
    const at = (hands: number) =>
      only(gun("gun", {}, { body: { hands: 2 } }), {
        background: [matchedBy({ hands })],
      }).attack.total;
    expect([at(1), at(2)]).toEqual([5, 6]);
  });

  it("[BUILD-042] a match by a choice reaches the picked weapon, bought or granted", () => {
    const b = armed([gun(), gun("other")], {
      background: [
        choose("pick", "ITEM"),
        grantPicks("give", "pick"),
        matchedBy({ fromChoice: "pick" }),
      ],
      choices: [
        { slot: "background.fixture/pick", level: 1, picks: ["item.gun"] },
      ],
      inventory: [entry("gun-1", wielded), entry("other-1", wielded)],
      grantedGear: [{ of: "granted:item.gun", state: "wielded" }],
    });
    expect(
      Object.fromEntries(b.sheet.strikes.map((s) => [s.item, s.attack.total])),
    ).toEqual({ "gun-1": 6, "other-1": 5, "granted:item.gun": 6 });
  });

  it("[BUILD-042] each mode's Strike lists the traits of the mode", () => {
    const all = strikesOf(
      gun("gun", {
        modes: [mode("a"), mode("b", { traits: [{ name: "agile" }] })],
      }),
    );
    expect(all.map((s) => s.traits)).toEqual([[], ["agile"]]);
  });

  it("[BUILD-042] the forms of one area mode are all Strikes", () => {
    const b = strikesOf(
      blade(
        "knife",
        { modes: [mode("burst", { area: AREA, range: 0 })] },
        { traits: ["thrown:20"] },
      ),
      { background: [change("allow", { allowAreaStrike: true })] },
    );
    expect(b.map((s) => s.kind)).toEqual(["melee", "thrown"]);
  });

  it("[BUILD-042] a Strike has the weapon's name, with its mode, and the item's notes", () => {
    expect(only(gun("gun", {}, { rest: { name: "Ray" } })).name).toBe("Ray");
    expect(
      only(gun("gun", { modes: [mode("ice")] }, { rest: { name: "Ray" } }))
        .name,
    ).toBe("Ray (ICE)");
    const b = with1(gun(), {
      background: [
        change(
          "c",
          { bulk: { kind: "BULK_KIND_LIGHT" } },
          { weapon: [{}] },
          { when: PLAY },
        ),
      ],
    });
    const [s] = b.sheet.strikes;
    expect(s?.notes).toHaveLength(1);
  });

  it("[BUILD-042] traits are read with or without their prefix", () => {
    const s = only(gun("gun", {}, { traits: ["trait.agile"] }));
    expect([s.map[0], s.traits]).toEqual([-4, ["agile"]]);
  });

  it("[BUILD-042] finesse keeps Strength when both are the same", () => {
    const s = only(blade("blade", {}, { traits: ["finesse"] }), {
      background: FRAIL.slice(1),
    });
    expect(s.attack.base[0]).toEqual({ label: "strength", value: 2 });
  });

  it("[BUILD-042] a change from uncommon data marks the Strike, not the penalty of a shoddy weapon", () => {
    const [s] = with1(
      gun(),
      { feats: ["feat.odd"] },
      { shoddy: true },
      uncommonFeat(change("c", { dice: 1 })),
    ).sheet.strikes;
    expect([s?.unverified, s?.attack.unverified]).toEqual([true, false]);
  });

  it("[BUILD-042] only wielding a Large weapon gives the note, and only to a Small or Medium character", () => {
    const harness = entity("item.harness", {
      item: { slots: [{ id: "m", kind: "SLOT_KIND_WEAPON_MOUNT" }] },
    });
    const b = armed([harness, gun()], {
      inventory: [
        entry("harness-1", { state: "worn" }),
        entry("gun-1", { in: "harness-1", slot: "m", size: "large" }),
      ],
    });
    expect(b.sheet.strikes.map((s) => [s.item, s.notes])).toEqual([
      ["gun-1", []],
    ]);
    const at = (size: string) =>
      only(
        gun(),
        {
          background: [{ id: "size", activation: PASSIVE, setSize: { size } }],
        },
        { size: "large" },
      ).notes.length;
    expect(["SIZE_SMALL", "SIZE_MEDIUM", "SIZE_LARGE"].map(at)).toEqual([
      1, 1, 0,
    ]);
  });

  it("[BUILD-042] a key names the base item of a specific weapon too", () => {
    const special = gun("special", {}, { body: { baseItemId: "item.gun" } });
    expect(
      armed([gun(), special], {
        inventory: [entry("special-1", wielded)],
        background: [modifier("m", "STRIKE_ATTACK", 1, {}, "item.gun")],
      }).sheet.strikes.map((s) => s.attack.total),
    ).toEqual([6]);
  });

  it("[BUILD-042] extra damage whose value depends on play is situational", () => {
    const value = { ref: { kind: "REF_KIND_ITEM_LEVEL" } };
    expect(
      only(gun(), { background: [change("c", { extraDamage: [{ value }] })] })
        .damage.extra,
    ).toMatchObject([{ value: 0, situational: true }]);
  });

  it("[BUILD-042] extra damage that reads hands from uncommon data is unverified", () => {
    const at = (value: JsonObject) =>
      with1(
        gun(),
        {
          feats: ["feat.odd"],
          inventory: [
            entry("gun-1", wielded),
            entry("charm-1", { state: "worn" }),
          ],
        },
        {},
        [
          ...uncommonFeat({
            id: "arm",
            activation: PASSIVE,
            grantHands: { add: 1 },
          }),
          entity("item.charm", {
            item: {},
            effects: [change("c", { extraDamage: [{ value }] })],
          }),
        ],
      ).sheet.strikes[0]?.damage.extra.map((e) => [e.value, e.unverified]);
    expect(at({ ref: { kind: "REF_KIND_HANDS" } })).toEqual([[3, true]]);
    expect(at({ constant: 3 })).toEqual([[3, false]]);
  });

  it("[BUILD-042] a rank from an uncommon item marks the attack", () => {
    const manual = entity("item.manual", {
      item: {},
      effects: [
        { ...trained("ADVANCED"), activation: "ACTIVATION_WHILE_EQUIPPED" },
      ],
      ...UNCOMMON,
    });
    const b = armed(
      [gun("gun", { category: "WEAPON_CATEGORY_ADVANCED" }), manual],
      {
        inventory: [
          entry("gun-1", wielded),
          entry("manual-1", { state: "worn" }),
        ],
      },
    );
    const [s] = b.sheet.strikes;
    expect([s?.attack.total, s?.attack.unverified, s?.unverified]).toEqual([
      5,
      true,
      false,
    ]);
  });
});

describe("what the effects on a Strike read", () => {
  const HANDS = { ref: { kind: "REF_KIND_HANDS" } };
  const fourHands = {
    compare: { lhs: HANDS, op: "COMPARE_OP_GE", rhs: { constant: 4 } },
  };
  const arms = [
    feat("feat.arms", "GENERAL", {}, [
      { id: "arms", activation: PASSIVE, grantHands: { add: 2 } },
    ]),
  ];
  /** With a feat that grants two hands after the background's effects. */
  const reads = (...background: JsonObject[]) =>
    with1(gun(), { background, feats: ["feat.arms"] }, {}, arms);
  const valued = (id: string, target: string, value: JsonObject) => {
    const m = modifier(id, target, 0);
    return { ...m, modifier: { ...(m["modifier"] as JsonObject), value } };
  };

  it("[BUILD-042] a modifier reads the hands from before its own entity, as on a check", () => {
    const b = reads(valued("m", "ALL_CHECKS", HANDS));
    const [s] = b.sheet.strikes;
    expect(
      statOf(b, "perception")
        .modifiers.filter((m) => m.effectId === "m")
        .map((m) => m.value),
    ).toEqual([2]);
    expect(lines(s!.attack)).toEqual(["m 2 applied"]);
  });

  it("[BUILD-042] and so does its condition", () => {
    const b = reads(modifier("m", "ALL_CHECKS", 1, { when: fourHands }));
    expect(linesOf(b, "perception").filter((l) => l.includes("/m:"))).toEqual(
      [],
    );
    expect(lines(b.sheet.strikes[0]!.attack)).toEqual([]);
  });

  it("[BUILD-042] a condition reads the entities from before its own too", () => {
    const b = reads(
      modifier("m", "ALL_CHECKS", 1, {
        when: { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.arms" } },
      }),
    );
    expect(linesOf(b, "perception").filter((l) => l.includes("/m:"))).toEqual(
      [],
    );
    expect(lines(b.sheet.strikes[0]!.attack)).toEqual([]);
  });

  it("[BUILD-042] and sees those that came before it", () => {
    const earlier = [
      feat("feat.later", "GENERAL", {}, [
        modifier("m", "ALL_CHECKS", 1, {
          when: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "background.fixture" },
          },
        }),
      ]),
    ];
    const s = only(gun(), { feats: ["feat.later"] }, {}, earlier);
    expect(lines(s.attack)).toEqual(["m 1 applied"]);
  });

  it("[BUILD-042] each copy of a repeatable feat judges its own extra damage", () => {
    const twice = feat("feat.twice", "GENERAL", { repeatable: true }, [
      change(
        "c",
        { extraDamage: [{ dice: 1, die: 4 }] },
        { weapon: [{}] },
        {
          when: {
            not: { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.arms" } },
          },
        },
      ),
    ]);
    const extra = (how: Play) =>
      only(gun(), how, {}, [...arms, twice]).damage.extra.length;
    const before = [
      grantFixed("a", "feat.twice"),
      grantFixed("b", "feat.arms"),
    ];
    expect(extra({ background: before })).toBe(1);
    expect(extra({ background: before, feats: ["feat.twice"] })).toBe(1);
    expect(
      extra({ background: [...before, grantFixed("c", "feat.twice")] }),
    ).toBe(1);
  });

  it("[BUILD-042] extra damage reads them too, in its condition and its value", () => {
    const extra = (body: JsonObject, rest: JsonObject = {}) =>
      reads(
        change("c", { extraDamage: [body] }, { weapon: [{}] }, rest),
      ).sheet.strikes[0]?.damage.extra.map((d) => d.value ?? d.dice);
    expect(extra({ value: HANDS })).toEqual([2]);
    expect(extra({ dice: 1, die: 4 }, { when: fourHands })).toEqual([]);
  });

  it("[BUILD-042] one condition gives one answer for a modifier and for extra damage", () => {
    const at = (when: JsonObject, rest: JsonObject = {}) => {
      const s = only(gun(), {
        background: [
          modifier("m", "STRIKE_DAMAGE", 1, { when, ...rest }),
          change(
            "c",
            { extraDamage: [{ dice: 1, die: 4 }] },
            { weapon: [{}] },
            { when, ...rest },
          ),
        ],
      });
      return [
        s.damage.bonus.modifiers.map((m) => m.status),
        s.damage.extra.map((d) => (d.situational ? "situational" : "applied")),
      ];
    };
    const unarmored = {
      term: {
        kind: "TERM_KIND_ARMOR_CATEGORY",
        value: "ARMOR_CATEGORY_UNARMORED",
      },
    };
    const toggled = { activation: "ACTIVATION_TOGGLED" };
    const maybe = [["situational"], ["situational"]];
    expect(at(unarmored)).toEqual(maybe);
    expect(at(group("beam"))).toEqual([["applied"], ["applied"]]);
    expect(at(group("axe"))).toEqual([[], []]);
    expect(at(PLAY)).toEqual(maybe);
    expect(at(group("beam"), toggled)).toEqual(maybe);
    expect(at(group("axe"), toggled)).toEqual([[], []]);
  });
});
