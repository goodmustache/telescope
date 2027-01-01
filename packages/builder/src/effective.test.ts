import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import { BulkKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { PredicateSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  choose,
  grantFixed,
  grantPicks,
  PASSIVE,
  whileStowed,
} from "../test/fixtures/build.ts";
import { contentsWork, slot } from "../test/fixtures/gear.ts";
import { entity } from "../test/fixtures/index.ts";
import { ancestry, entry, equip } from "../test/fixtures/loadout.ts";
import {
  type EffectiveItem,
  type EffectiveMode,
  effectiveItems,
} from "./effective.ts";
import { claw, item, origin, variant } from "./owned.testing.ts";
import { MAX_MESSAGE } from "./problems.ts";

const FIRE = "damage-type.fire";
const ELECTRICITY = "damage-type.electricity";
const wielded = { state: "wielded" } as const;
const worn = { state: "worn" } as const;

/** Every item's statistics for the character that `equip` makes. */
function effective(...args: Parameters<typeof equip>) {
  const { state, sources, placed, loadout } = equip(...args);
  const run = (items = placed, from = sources) =>
    effectiveItems(items, from, state, loadout);
  const { items, problems } = run();
  const get = (address: string): EffectiveItem => {
    const found = items.get(address);
    if (found === undefined) throw new Error(`no ${address}`);
    return found;
  };
  return { items, problems, get, placed, sources, state, loadout, run };
}

const gun = (
  weapon: JsonObject = {},
  traits: JsonObject[] = [],
  name = "gun",
  body: JsonObject = {},
): JsonObject =>
  item(
    name,
    {
      hands: 1,
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        groupId: "weapon-group.beam",
        range: 60,
        damage: { dice: 1, die: 6, damageTypeId: FIRE },
        ...weapon,
      },
      ...body,
    },
    { traits },
  );
const blade = (
  traits: JsonObject[] = [],
  weapon: JsonObject = {},
  name = "blade",
): JsonObject =>
  gun({ groupId: "weapon-group.axe", range: 0, ...weapon }, traits, name);
const suit = (
  category: string,
  armor: JsonObject = {},
  traits: JsonObject[] = [],
): JsonObject =>
  item(
    "suit",
    {
      armor: {
        category: `ARMOR_CATEGORY_${category}`,
        acBonus: 1,
        dexCap: 4,
        checkPenalty: -1,
        speedPenalty: -5,
        strengthRequirement: 2,
        ...armor,
      },
    },
    { traits },
  );

let count = 0;
/** A change of what `items` matches, every weapon by default. */
const change = (
  fields: JsonObject,
  items: JsonObject = { weapon: [{}] },
  extra: JsonObject = {},
): JsonObject => ({
  id: `change-${(count += 1)}`,
  activation: PASSIVE,
  modifyItem: { items, ...fields },
  ...extra,
});
const RANGED = { weapon: [{ range: "WEAPON_RANGE_RANGED" }] };
const MELEE = { weapon: [{ range: "WEAPON_RANGE_MELEE" }] };
const ALL_ARMOR = { armor: [{}] };
const PLAY = { term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "attuned" } };
const one = { constant: 1 };
const zero = { constant: 0 };
const ERROR = { op: { operator: "OPERATOR_DIV_FLOOR", args: [one, zero] } };

const SIMPLE = {
  target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
  weapon: { categories: ["WEAPON_CATEGORY_SIMPLE"] },
};

const changedGun = (effects: JsonObject[], weapon?: JsonObject) =>
  effective([origin(...effects), gun(weapon)], {
    inventory: [entry("gun-1", wielded)],
  }).get("gun-1");
const changedSuit = (
  effects: JsonObject[],
  suitJson = suit("LIGHT"),
): EffectiveItem =>
  effective([origin(...effects), suitJson], {
    inventory: [entry("suit-1", worn)],
  }).get("suit-1");
const only = ({ modes }: EffectiveItem): EffectiveMode => {
  const [mode] = modes;
  if (mode === undefined || modes.length !== 1)
    throw new Error(`${modes.length} modes`);
  return mode;
};
const names = (traits: readonly { name: string; value: string }[]) =>
  traits.map((t) => (t.value === "" ? t.name : `${t.name} ${t.value}`));

describe("effectiveItems: one row for each change", () => {
  it("[BUILD-036] traits are removed, by value when one is given, before others are added", () => {
    const at = (removeTraits: JsonObject[], addTraits: JsonObject[]) =>
      names(
        effective(
          [
            origin(change({ removeTraits, addTraits })),
            gun({}, [{ name: "analog" }, { name: "volley", value: "20" }]),
          ],
          { inventory: [entry("gun-1", wielded)] },
        ).get("gun-1").traits,
      );
    expect(at([{ name: "analog" }], [{ name: "tech" }])).toEqual([
      "volley 20",
      "tech",
    ]);
    expect(at([{ name: "volley", value: "30" }], [])).toEqual([
      "analog",
      "volley 20",
    ]);
    expect(at([{ name: "volley" }], [{ name: "volley", value: "30" }])).toEqual(
      ["analog", "volley 30"],
    );
    expect(at([], [{ name: "volley", value: "30" }])).toEqual([
      "analog",
      "volley 20",
    ]);
  });

  it("[BUILD-036] a picked option's trait is added", () => {
    const pick = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: one,
        optionList: {
          options: [
            { id: "a", label: "A", trait: { name: "analog" } },
            { id: "b", label: "B", trait: { name: "tech" } },
          ],
        },
      },
    };
    const { get } = effective(
      [origin(pick, change({ traitsChoice: "form" })), gun()],
      {
        inventory: [entry("gun-1")],
        choices: [
          { slot: "background.gear/form", level: 1, picks: [{ option: "b" }] },
        ],
      },
    );
    expect(names(get("gun-1").traits)).toEqual(["tech"]);
    expect(names(only(get("gun-1")).traits)).toEqual(["tech"]);
  });

  it("[BUILD-036] the die goes up one step in all, after a die that replaces it, and stops at d12", () => {
    const die = (start: number, ...fields: JsonObject[]) =>
      only(
        changedGun(
          fields.map((f) => change(f)),
          { damage: { dice: 1, die: start, damageTypeId: FIRE } },
        ),
      ).damage?.die;
    const up = { dieSteps: 1 };
    expect(die(6, up, up)).toBe(8);
    expect(die(4, { die: 8 })).toBe(8);
    expect(die(4, up, { die: 8 })).toBe(10);
    expect(die(12, up)).toBe(12);
    expect(die(10, up, up)).toBe(12);
    expect(die(1, up)).toBe(1);
  });

  it("[BUILD-036] the last effect that sets the dice, damage type or group wins", () => {
    const mode = only(
      changedGun([
        change({ dice: 3, damageTypeId: ELECTRICITY }),
        change({ dice: 2, groupId: "weapon-group.projectile" }),
      ]),
    );
    expect(mode.damage).toMatchObject({
      dice: 2,
      die: 6,
      damageTypeId: ELECTRICITY,
    });
    expect(mode.groupId).toBe("weapon-group.projectile");
  });

  it("[BUILD-036] range bonuses add up, and a melee weapon has no range to add to", () => {
    const bonus = [change({ rangeBonus: 10 }), change({ rangeBonus: 20 })];
    const far = changedGun(bonus);
    expect(only(far).range).toBe(90);
    expect(far.body.weapon?.range).toBe(90);
    expect(only(changedGun(bonus, { range: 0 })).range).toBeUndefined();
  });

  it("[BUILD-036] a match on the item's view reads the weapon as changed", () => {
    const { body, view } = changedGun([
      change({ dice: 3, groupId: "weapon-group.projectile", rangeBonus: 10 }),
    ]);
    expect(view.body.weapon).toMatchObject({
      damage: { dice: 3 },
      groupId: "weapon-group.projectile",
      range: 70,
    });
    expect(view.body.weapon).toEqual(body.weapon);
  });

  it("[BUILD-036] extra damage is in application order, whether or not it is situational", () => {
    const adds = (dice: number, extra: JsonObject = {}) =>
      change({ extraDamage: [{ dice, die: 4 }] }, undefined, extra);
    const { get } = effective(
      [
        origin(adds(3, { when: PLAY }), adds(1), adds(4, { when: PLAY })),
        item("a", {}, { effects: [adds(2)] }),
        gun(),
      ],
      { inventory: [entry("a-1"), entry("gun-1")] },
    );
    expect(only(get("gun-1")).extraDamage.map((d) => d.dice)).toEqual([
      3, 1, 4, 2,
    ]);
  });

  it("[BUILD-036] extra damage is listed with the effect it comes from", () => {
    const extra = [
      { dice: 1, die: 6, damageTypeId: ELECTRICITY, persistent: true },
      { value: { constant: 2 } },
    ];
    const effect = change({ extraDamage: extra });
    expect(only(changedGun([effect])).extraDamage).toMatchObject([
      {
        ...extra[0],
        source: "background.gear",
        effectId: effect["id"],
        truth: true,
      },
      { dice: 0, die: 0, damageTypeId: "", persistent: false, truth: true },
    ]);
  });

  it("[BUILD-036] the armor bonus adds up, after the grade's, and the last of the other values wins", () => {
    const { body } = changedSuit([
      change(
        {
          armor: {
            category: "ARMOR_CATEGORY_MEDIUM",
            acBonusIncrease: 1,
            dexCap: 3,
            checkPenalty: 2,
            speedPenalty: 10,
            strengthRequirement: 3,
          },
        },
        ALL_ARMOR,
      ),
      change(
        {
          armor: {
            acBonusIncrease: 2,
            dexCap: 0,
            checkPenalty: 0,
            speedPenalty: 0,
            strengthRequirement: 0,
          },
        },
        ALL_ARMOR,
      ),
    ]);
    expect(body.armor).toMatchObject({
      category: 3,
      acBonus: 4,
      dexCap: 0,
      checkPenalty: 0,
      speedPenalty: 0,
      strengthRequirement: 0,
    });
  });

  it("[BUILD-036] an armor change leaves alone what it doesn't set", () => {
    const { body } = changedSuit([
      change({ armor: { acBonusIncrease: 1 } }, ALL_ARMOR),
    ]);
    expect(body.armor).toMatchObject({
      category: 2,
      acBonus: 2,
      dexCap: 4,
      checkPenalty: -1,
      speedPenalty: -5,
      strengthRequirement: 2,
    });
  });

  it("[BUILD-036] a higher grade's bonus comes first, then every increase", () => {
    const graded = item("suit", {
      armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus: 1 },
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        {
          grade: "ITEM_GRADE_ADVANCED",
          armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus: 2 },
        },
      ],
    });
    const raise = change({ armor: { acBonusIncrease: 1 } }, ALL_ARMOR);
    const at = (...effects: JsonObject[]) =>
      effective([origin(...effects), graded], {
        inventory: [entry("suit-1", { ...worn, grade: "advanced" })],
      }).get("suit-1").body.armor?.acBonus;
    const printed = at();
    expect(printed).toBeGreaterThan(1);
    expect(at(raise)).toBe((printed ?? 0) + 1);
    expect(at(raise, { ...raise, id: "again" })).toBe((printed ?? 0) + 2);
  });

  it("[BUILD-036] a grade's traits stand in place of the item's", () => {
    const graded = gun({}, [{ name: "analog" }], "gun", {
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        { grade: "ITEM_GRADE_ADVANCED", traits: [{ name: "tech" }] },
      ],
    });
    const { get } = effective([graded], {
      inventory: [entry("gun-1"), entry("gun-2", { grade: "advanced" })],
    });
    expect(names(only(get("gun-1")).traits)).toEqual(["analog"]);
    expect(names(only(get("gun-2")).traits)).toEqual(["tech"]);
  });

  it("[BUILD-036] the last bonus from cover wins, 0 included", () => {
    const shield = item("suit", { shield: { coverAcBonus: 4 } });
    const cover = (...values: number[]) =>
      changedSuit(
        values.map((coverAcBonus) => change({ shield: { coverAcBonus } }, {})),
        shield,
      ).body.shield?.coverAcBonus;
    expect(cover(3, 5)).toBe(5);
    expect(cover(5, 0)).toBe(0);
  });

  it("[BUILD-036] the Bulk changes, while later limits read the printed one", () => {
    const bulky = { bulk: { kind: "BULK_KIND_VALUE", value: 2 } };
    const light = { kind: "BULK_KIND_LIGHT" };
    const jsons = [
      origin(
        change({ bulk: light }),
        change({ rangeBonus: 10 }, { weapon: [{}], maxBulk: light }),
      ),
      gun({}, [], "gun", bulky),
    ];
    const { body, modes, view } = effective(jsons, {
      inventory: [entry("gun-1")],
    }).get("gun-1");
    expect(body.bulk?.kind).toBe(BulkKind.LIGHT);
    expect(modes[0]?.range).toBe(60);
    expect(view.body.bulk).toMatchObject({ kind: BulkKind.VALUE, value: 2 });
  });

  it("[BUILD-036] permissions hold once one effect gives them", () => {
    const flags = (mode: EffectiveMode) => [
      mode.ignoresKickback,
      mode.allowsAreaStrike,
      mode.fullRangeAutoFire,
    ];
    expect(flags(only(changedGun([])))).toEqual([false, false, false]);
    expect(
      flags(
        only(
          changedGun([
            change({
              ignoreKickbackPenalty: true,
              allowAreaStrike: true,
              fullRangeAutoFire: true,
            }),
            change({ rangeBonus: 5 }),
          ]),
        ),
      ),
    ).toEqual([true, true, true]);
  });

  it("[BUILD-036] an added area is named by its effect and stands on the melee Strike alone", () => {
    const area = { shape: "AREA_SHAPE_BURST", size: 5, actions: 2 };
    const { modes } = effective(
      [
        origin(change({ area }, undefined, { label: "Wide Arc" })),
        blade([{ name: "thrown", value: "20" }]),
      ],
      { inventory: [entry("blade-1")] },
    ).get("blade-1");
    expect(
      modes.map((m) => [m.kind, m.areas.map((a) => [a.from, a.area.size])]),
    ).toEqual([
      ["melee", [["Wide Arc", 5]]],
      ["thrown", []],
    ]);
    const [added] = only(changedGun([change({ area })])).areas;
    expect(added?.from).not.toBe("");
  });

  const form = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.form" } };
  const conditions = (predicates: EffectiveItem["strikeWhen"]) =>
    predicates.map(({ test }) =>
      test.case === "term" ? test.value.value : test.case,
    );

  it("[BUILD-036] a condition for an attack is on each Strike the change reaches, the item's own on the item", () => {
    const at = (items?: JsonObject) => {
      const { strikeWhen, modes } = effective(
        [
          origin(change({ strikeWhen: form }, items)),
          gun({ range: 0 }, [{ name: "thrown", value: "20" }], "gun", {
            strikeWhen: PLAY,
          }),
        ],
        { inventory: [entry("gun-1")] },
      ).get("gun-1");
      expect(conditions(strikeWhen)).toEqual(["attuned"]);
      return modes.map((m) => [
        m.kind,
        conditions(m.strikeWhen.map((c) => c.when)),
      ]);
    };
    expect(at()).toEqual([
      ["melee", ["feat.form"]],
      ["thrown", ["feat.form"]],
    ]);
    expect(at(RANGED)).toEqual([
      ["melee", []],
      ["thrown", ["feat.form"]],
    ]);
  });

  it("[BUILD-036] a condition for a damage type is on that mode, and nowhere when no mode deals it", () => {
    const shock = {
      id: "shock",
      label: "Shock",
      damage: { dice: 1, die: 6, damageTypeId: ELECTRICITY },
    };
    const burn = { id: "burn", label: "Burn" };
    const at = (type: string, ...modes: JsonObject[]) => {
      const found = changedGun(
        [change({ strikeWhen: form }, { weapon: [{ damageTypeIds: [type] }] })],
        { modes },
      );
      expect(found.strikeWhen).toEqual([]);
      return found.modes.map((m) => [
        m.id,
        conditions(m.strikeWhen.map((c) => c.when)),
      ]);
    };
    expect(at(ELECTRICITY, burn, shock)).toEqual([
      ["burn", []],
      ["shock", ["feat.form"]],
    ]);
    expect(at(FIRE, shock)).toEqual([["shock", []]]);
  });
});

describe("effectiveItems: Strikes", () => {
  const thrown = { name: "thrown", value: "20" };

  it("[BUILD-036] a melee weapon with thrown has a Strike of each kind", () => {
    const { modes } = effective([blade([thrown])], {
      inventory: [entry("blade-1")],
    }).get("blade-1");
    expect(modes.map((m) => [m.kind, m.range, m.label])).toEqual([
      ["melee", undefined, ""],
      ["thrown", 20, ""],
    ]);
  });

  it("[BUILD-036] a ranged weapon with thrown is thrown with its own range", () => {
    const { get } = effective([gun({}, [{ name: "thrown" }])], {
      inventory: [entry("gun-1")],
    });
    expect([only(get("gun-1")).kind, only(get("gun-1")).range]).toEqual([
      "thrown",
      60,
    ]);
  });

  it("[BUILD-036] a trait for ranged analog weapons reaches the thrown Strike only", () => {
    const { modes, traits } = effective(
      [
        origin(
          change(
            { addTraits: [{ name: "tracking", value: "1" }], rangeBonus: 10 },
            { ...RANGED, traits: [{ name: "analog" }] },
          ),
        ),
        blade([thrown, { name: "analog" }]),
      ],
      { inventory: [entry("blade-1")] },
    ).get("blade-1");
    expect(modes.map((m) => [names(m.traits), m.range])).toEqual([
      [["thrown 20", "analog"], undefined],
      [["thrown 20", "analog", "tracking 1"], 30],
    ]);
    expect(names(traits)).toEqual(["thrown 20", "analog"]);
  });

  it("[BUILD-036] extra damage for ranged Strikes is on the thrown one, not on the melee one", () => {
    const { modes } = effective(
      [
        origin(change({ extraDamage: [{ dice: 1, die: 4 }] }, RANGED)),
        blade([thrown]),
      ],
      { inventory: [entry("blade-1")] },
    ).get("blade-1");
    expect(modes.map((m) => [m.kind, m.extraDamage.length])).toEqual([
      ["melee", 0],
      ["thrown", 1],
    ]);
  });

  it("[BUILD-036] a die step is on each Strike its change matches", () => {
    const dice = (items?: JsonObject) =>
      effective([origin(change({ dieSteps: 1 }, items)), blade([thrown])], {
        inventory: [entry("blade-1")],
      })
        .get("blade-1")
        .modes.map((m) => [m.kind, m.damage?.die]);
    expect(dice()).toEqual([
      ["melee", 8],
      ["thrown", 8],
    ]);
    expect(dice(RANGED)).toEqual([
      ["melee", 6],
      ["thrown", 8],
    ]);
  });

  it("[BUILD-036] an area that a change for ranged Strikes adds stands on the thrown one", () => {
    const area = { shape: "AREA_SHAPE_BURST", size: 5, actions: 2 };
    const { modes } = effective(
      [origin(change({ area }, RANGED)), blade([thrown])],
      { inventory: [entry("blade-1")] },
    ).get("blade-1");
    expect(modes.map((m) => [m.kind, m.areas.length])).toEqual([
      ["melee", 0],
      ["thrown", 1],
    ]);
  });

  it("[BUILD-036] a weapon that gains thrown gains the Strike, with every change to its melee one", () => {
    const { modes } = effective(
      [
        origin(
          change({ dice: 2 }),
          change({ addTraits: [thrown] }, MELEE),
          change({ rangeBonus: 10 }, RANGED),
        ),
        blade(),
      ],
      { inventory: [entry("blade-1")] },
    ).get("blade-1");
    expect(
      modes.map((m) => [m.kind, m.range, m.damage?.dice, names(m.traits)]),
    ).toEqual([
      ["melee", undefined, 2, ["thrown 20"]],
      ["thrown", 30, 2, ["thrown 20"]],
    ]);
  });

  const MODES = {
    modes: [
      { id: "burn", label: "Burn" },
      {
        id: "shock",
        label: "Shock",
        damage: { dice: 1, die: 8, damageTypeId: ELECTRICITY },
        groupId: "weapon-group.shock",
        range: 30,
        traits: [{ name: "tech" }],
      },
      { id: "bash", label: "Bash", range: 0 },
    ],
  };

  it("[BUILD-036] each mode has the weapon's values where it sets none", () => {
    const { modes, view } = changedGun([], MODES);
    expect(
      modes.map((m) => [
        m.id,
        m.label,
        m.kind,
        m.range,
        m.damage?.damageTypeId,
        m.groupId,
        names(m.traits),
      ]),
    ).toEqual([
      ["burn", "Burn", "ranged", 60, FIRE, "weapon-group.beam", []],
      [
        "shock",
        "Shock",
        "ranged",
        30,
        ELECTRICITY,
        "weapon-group.shock",
        ["tech"],
      ],
      ["bash", "Bash", "melee", undefined, FIRE, "weapon-group.beam", []],
    ]);
    expect(view.body.weapon?.modes.map((m) => m.id)).toEqual([
      "burn",
      "shock",
      "bash",
    ]);
  });

  it("[BUILD-036] a change for electricity reaches that mode only", () => {
    const { modes } = changedGun(
      [
        change(
          { addTraits: [{ name: "analog" }], dieSteps: 1 },
          { weapon: [{ damageTypeIds: [ELECTRICITY] }] },
        ),
      ],
      MODES,
    );
    expect(modes.map((m) => [names(m.traits), m.damage?.die])).toEqual([
      [[], 6],
      [["tech", "analog"], 10],
      [[], 6],
    ]);
  });

  it("[BUILD-036] a mode whose when is false is left out, and with none left the base statistics stand", () => {
    const never = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.no" } };
    const modes = (...whens: (JsonObject | undefined)[]) =>
      changedGun([], {
        modes: whens.map((when, i) => ({
          id: `m${i}`,
          label: `M${i}`,
          ...(when === undefined ? {} : { when }),
        })),
      }).modes.map((m) => [m.id, m.truth]);
    expect(modes(never, undefined, PLAY)).toEqual([
      ["m1", true],
      ["m2", "situational"],
    ]);
    expect(modes(never, never)).toEqual([[undefined, true]]);
  });

  it("[BUILD-036] a mode's own area attack is kept beside its Strike data", () => {
    const area = { shape: "AREA_SHAPE_CONE", size: 15, actions: 2 };
    const { modes } = changedGun([], {
      modes: [
        { id: "a", label: "A" },
        { id: "b", label: "B", area },
      ],
    });
    expect(modes.map((m) => m.area?.size)).toEqual([undefined, 15]);
  });

  it("[BUILD-036] a mode with its own area attack has a thrown Strike only when an effect allows the Strike", () => {
    const area = { shape: "AREA_SHAPE_CONE", size: 15, actions: 2 };
    const at = (...effects: JsonObject[]) =>
      effective(
        [
          origin(...effects),
          blade([thrown], { modes: [{ id: "a", label: "A", area }] }),
        ],
        { inventory: [entry("blade-1")] },
      )
        .get("blade-1")
        .modes.map((m) => [m.kind, m.area?.size, m.allowsAreaStrike]);
    expect(at()).toEqual([["melee", 15, false]]);
    expect(at(change({ allowAreaStrike: true }))).toEqual([
      ["melee", 15, true],
      ["thrown", undefined, true],
    ]);
    expect(at(change({ allowAreaStrike: true }, MELEE))).toEqual([
      ["melee", 15, true],
    ]);
    expect(at(change({ allowAreaStrike: true }, RANGED))).toEqual([
      ["melee", 15, false],
      ["thrown", undefined, true],
    ]);
  });

  it("[BUILD-036] an unarmed attack is changed only when the match names unarmed attacks", () => {
    const { get } = effective(
      [
        origin(
          change({ addTraits: [{ name: "tech" }] }),
          change(
            { addTraits: [{ name: "analog" }] },
            { weapon: [{ includeUnarmed: true }] },
          ),
        ),
        claw(),
        gun(),
      ],
      { inventory: [entry("claw-1"), entry("gun-1")] },
    );
    expect(names(get("claw-1").traits)).toEqual(["analog"]);
    expect(names(get("gun-1").traits)).toEqual(["tech", "analog"]);
  });
});

describe("effectiveItems: order and conditions", () => {
  it("[BUILD-036] a later change matches a trait that an earlier one added", () => {
    const add = change({ addTraits: [{ name: "tech" }] });
    const use = change(
      { rangeBonus: 10 },
      { weapon: [{ traits: [{ name: "tech" }] }] },
    );
    expect(only(changedGun([add, use])).range).toBe(70);
    expect(only(changedGun([use, add])).range).toBe(60);
  });

  it("[BUILD-036] a trait already there keeps its value: bulwark 4 for who has it, plain for others", () => {
    const listed = (extra: JsonObject): JsonObject => ({
      armor: [
        {
          categories: [
            "ARMOR_CATEGORY_LIGHT",
            "ARMOR_CATEGORY_MEDIUM",
            "ARMOR_CATEGORY_HEAVY",
          ],
          ...extra,
        },
      ],
    });
    const ace = [
      change(
        {
          removeTraits: [{ name: "bulwark" }],
          addTraits: [{ name: "bulwark", value: "4" }],
        },
        listed({ traits: [{ name: "bulwark" }] }),
      ),
      change({ addTraits: [{ name: "bulwark" }] }, listed({ removable: true })),
    ];
    const at = (...args: Parameters<typeof suit>) =>
      names(changedSuit(ace, suit(...args)).traits);
    expect(at("HEAVY", {}, [{ name: "bulwark", value: "3" }])).toEqual([
      "bulwark 4",
    ]);
    expect(at("LIGHT")).toEqual(["bulwark"]);
    expect(at("UNARMORED")).toEqual([]);
    expect(at("MEDIUM", { exclusive: true })).toEqual([]);
  });

  const lens = (name: string, fields: JsonObject, extra: JsonObject = {}) =>
    item(
      name,
      {},
      {
        effects: [
          change(fields, undefined, {
            activation: "ACTIVATION_WHILE_EQUIPPED",
            ...extra,
          }),
        ],
      },
    );

  it("[BUILD-036] granted entities come before items, and items go by address, not by file order", () => {
    const jsons = [
      origin(change({ dice: 4 })),
      lens("a", { dice: 2 }),
      lens("b", { dice: 3 }),
      gun(),
    ];
    const dice = (...ids: string[]) =>
      effective(jsons, { inventory: ids.map((id) => entry(id)) }).get("gun-1")
        .modes[0]?.damage?.dice;
    expect(dice("gun-1")).toBe(4);
    expect(dice("a-1", "gun-1")).toBe(2);
    expect(dice("a-1", "b-1", "gun-1")).toBe(3);
    expect(dice("b-1", "gun-1", "a-1")).toBe(3);
  });

  it("[BUILD-036] an item's effects apply in the state they ask for", () => {
    const dice = (activation: string, rest: Parameters<typeof entry>[1]) =>
      effective([lens("a", { dice: 2 }, { activation }), gun()], {
        inventory: [entry("a-1", rest), entry("gun-1")],
      }).get("gun-1").modes[0]?.damage?.dice;
    expect(dice("ACTIVATION_WHILE_EQUIPPED", { state: "carried" })).toBe(2);
    expect(dice("ACTIVATION_PASSIVE", { state: "elsewhere" })).toBe(1);
    expect(dice("ACTIVATION_WHILE_HELD", { state: "held" })).toBe(2);
    expect(dice("ACTIVATION_WHILE_HELD", worn)).toBe(1);
    expect(dice("ACTIVATION_WHILE_WIELDED", { state: "held" })).toBe(1);
    expect(dice("ACTIVATION_WHILE_WIELDED", wielded)).toBe(2);
    expect(dice("ACTIVATION_WHILE_INVESTED", worn)).toBe(1);
    expect(
      dice("ACTIVATION_WHILE_INVESTED", { state: "worn", invested: true }),
    ).toBe(2);
  });

  it("[BUILD-036] a change behind a GEAR term applies while the term is true", () => {
    const when = {
      term: {
        kind: "TERM_KIND_GEAR",
        items: { itemIds: ["item.suit"] },
        states: ["ITEM_STATE_WORN"],
      },
    };
    const at = (state: "worn" | "carried") =>
      effective(
        [
          origin(change({ dice: 2 }, undefined, { when })),
          gun(),
          suit("LIGHT"),
        ],
        {
          inventory: [entry("gun-1"), entry("suit-1", { state })],
        },
      ).get("gun-1");
    expect(only(at("worn")).damage?.dice).toBe(2);
    expect(only(at("carried")).damage?.dice).toBe(1);
    expect(at("carried").notes).toEqual([]);
  });

  it("[BUILD-036] a play-state change leaves every number, lists its damage as situational and gives a note", () => {
    const fields = {
      dice: 3,
      addTraits: [{ name: "tech" }],
      damageTypeId: ELECTRICITY,
      extraDamage: [{ dice: 1, die: 4, damageTypeId: ELECTRICITY }],
      strikeWhen: PLAY,
    };
    const cases = [
      { when: PLAY, label: "Attunement" },
      { activation: "ACTIVATION_TOGGLED", label: "Attunement" },
    ];
    for (const extra of cases) {
      const found = changedGun([change(fields, undefined, extra)]);
      const mode = only(found);
      expect(mode.damage).toMatchObject({ dice: 1, damageTypeId: FIRE });
      expect(mode.traits).toEqual([]);
      expect(mode.strikeWhen).toEqual([]);
      expect(mode.extraDamage.map((d) => d.truth)).toEqual(["situational"]);
      expect(found.notes).toHaveLength(1);
      expect(found.notes[0]).toContain("Attunement");
    }
  });

  /** The notes of a change that applies only in play. */
  const notes = (
    fields: JsonObject,
    json: JsonObject = gun(),
    items: JsonObject = {},
  ): readonly string[] => {
    const address = `${(json["id"] as string).slice(5)}-1`;
    return effective(
      [
        origin(change(fields, items, { when: PLAY, label: "Attunement" })),
        json,
      ],
      { inventory: [entry(address)] },
    ).get(address).notes;
  };
  const note = (what: string) => [
    `Only while "Attunement" applies, so not counted: ${what}.`,
  ];

  it("[BUILD-036] the note of a play-state change gives each amount, signed when it adds", () => {
    expect(notes({ rangeBonus: 30, dice: 3 })).toEqual(
      note("3 damage dice, range +30 feet"),
    );
    expect(notes({ rangeBonus: -10, die: 8 })).toEqual(
      note("damage die d8, range -10 feet"),
    );
    expect(
      notes({
        removeTraits: [{ name: "analog" }],
        addTraits: [{ name: "volley", value: "30" }],
        dieSteps: 1,
        damageTypeId: ELECTRICITY,
        groupId: "weapon-group.shock",
      }),
    ).toEqual(
      note(
        'without "analog", with "volley 30", damage die one step higher, damage type "damage-type.electricity", weapon group "weapon-group.shock"',
      ),
    );
    expect(
      notes({
        ignoreKickbackPenalty: true,
        allowAreaStrike: true,
        fullRangeAutoFire: true,
        strikeWhen: PLAY,
      }),
    ).toEqual(
      note(
        "no kickback penalty, Strikes with an area weapon, automatic fire at full range, a condition for attacks",
      ),
    );
    expect(
      notes(
        {
          armor: {
            category: "ARMOR_CATEGORY_MEDIUM",
            acBonusIncrease: 1,
            dexCap: 0,
            checkPenalty: 2,
            speedPenalty: 10,
            strengthRequirement: 3,
          },
        },
        suit("LIGHT"),
      ),
    ).toEqual(
      note(
        "armor category medium, AC bonus +1, Dexterity cap 0, check penalty 2, Speed penalty 10 feet, Strength 3",
      ),
    );
    expect(
      notes(
        { shield: { coverAcBonus: 0 } },
        item("suit", { shield: { coverAcBonus: 4 } }),
      ),
    ).toEqual(note("bonus from cover 0"));
  });

  it("[BUILD-036] a note gives the Bulk and the area attack a play-state change would give", () => {
    const bulk = (kind: string, value = 0) =>
      notes({ bulk: { kind: `BULK_KIND_${kind}`, value } });
    expect(bulk("VALUE", 2)).toEqual(note("Bulk 2"));
    expect(bulk("LIGHT")).toEqual(note("Bulk light"));
    expect(bulk("NEGLIGIBLE")).toEqual(note("Bulk negligible"));
    expect(
      notes({ area: { shape: "AREA_SHAPE_CONE", size: 15, actions: 2 } }),
    ).toEqual(note("an area attack (cone, 15 feet)"));
    expect(notes({ area: { shape: "AREA_SHAPE_LINE", actions: 2 } })).toEqual(
      note("an area attack (line)"),
    );
  });

  it("[BUILD-036] a play-state change with nothing to show on the item gives no note", () => {
    expect(notes({ grade: "ITEM_GRADE_ADVANCED" })).toEqual([]);
    expect(notes({ extraDamage: [{ dice: 1, die: 4 }] })).toEqual([]);
    expect(notes({ grade: "ITEM_GRADE_ADVANCED", dice: 3 })).toEqual(
      note("3 damage dice"),
    );
    const armor = { armor: { acBonusIncrease: 1 } };
    const shield = { shield: { coverAcBonus: 1 } };
    expect(notes({ ...armor, ...shield, dice: 3 })).toEqual(
      note("3 damage dice"),
    );
    expect(
      notes({ ...shield, dice: 3, rangeBonus: 10 }, suit("LIGHT")),
    ).toEqual([]);
    expect(notes({ dice: 3, rangeBonus: 10 }, blade())).toEqual(
      note("3 damage dice"),
    );
    const bare = item("gun", {
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        groupId: "weapon-group.beam",
      },
    });
    expect(notes({ dice: 3, dieSteps: 1 }, bare)).toEqual([]);
  });

  it("[BUILD-036] a play-state change that reaches no Strike the item has gives no note about Strikes", () => {
    const fire = { weapon: [{ damageTypeIds: [FIRE] }] };
    const shock = gun({
      modes: [
        {
          id: "shock",
          label: "Shock",
          damage: { dice: 1, die: 6, damageTypeId: ELECTRICITY },
        },
      ],
    });
    expect(notes({ dice: 3 }, shock, fire)).toEqual([]);
    const tech = { addTraits: [{ name: "tech" }] };
    expect(notes({ dice: 3, ...tech }, shock, fire)).toEqual(
      note('with "tech"'),
    );
  });

  const hands = (op: string, count: number): JsonObject => ({
    compare: {
      lhs: { ref: { kind: "REF_KIND_HANDS" } },
      op: `COMPARE_OP_${op}`,
      rhs: { constant: count },
    },
  });
  const arms = item(
    "arms",
    {},
    {
      effects: [
        {
          id: "hands",
          activation: "ACTIVATION_WHILE_EQUIPPED",
          grantHands: { add: 1 },
        },
      ],
    },
  );

  it("[BUILD-036] a when of an item's effect reads the final hands, a granted one's those from before its entity", () => {
    const range = (
      when: JsonObject,
      gear: { hands?: number },
      by: "granted" | "item",
      ...extra: string[]
    ) => {
      const far = (json: JsonObject) => ({ ...json, when });
      return only(
        effective(
          [
            ancestry(),
            by === "granted"
              ? origin(far(change({ rangeBonus: 10 })))
              : lens("a", { rangeBonus: 10 }, { when }),
            arms,
            gun(),
          ],
          {
            ...gear,
            inventory: [
              "gun-1",
              ...(by === "item" ? ["a-1"] : []),
              ...extra,
            ].map((id) => entry(id)),
          },
        ).get("gun-1"),
      ).range;
    };
    const many = hands("GE", 3);
    for (const by of ["granted", "item"] as const) {
      expect(range(many, {}, by)).toBe(60);
      expect(range(many, {}, by, "arms-1")).toBe(by === "item" ? 70 : 60);
      expect(range(many, { hands: 4 }, by)).toBe(70);
      expect(range(hands("LT", 3), { hands: 4 }, by)).toBe(60);
      expect(range(hands("LT", 3), {}, by)).toBe(70);
    }
  });

  it("[BUILD-036] a size, a rank or an entity in a granted effect's when is the one before its own entity", () => {
    const range = (term: JsonObject) =>
      only(
        effective(
          [
            ancestry(),
            entity("feat.later", { feat: {} }),
            origin(
              {
                id: "grow",
                activation: PASSIVE,
                setSize: { size: "SIZE_LARGE" },
              },
              {
                id: "train",
                activation: PASSIVE,
                grantProficiency: {
                  selector: SIMPLE,
                  rank: "PROFICIENCY_RANK_EXPERT",
                },
              },
              grantFixed("later", "feat.later"),
              change({ rangeBonus: 10 }, undefined, { when: { term } }),
            ),
            gun(),
          ],
          { inventory: [entry("gun-1")] },
        ).get("gun-1"),
      ).range;
    const size = (value: string) =>
      range({ kind: "TERM_KIND_SIZE", size: `SIZE_${value}` });
    expect(size("MEDIUM")).toBe(70);
    expect(size("LARGE")).toBe(60);
    expect(
      range({
        kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
        selector: SIMPLE,
        rank: "PROFICIENCY_RANK_EXPERT",
      }),
    ).toBe(60);
    expect(range({ kind: "TERM_KIND_HAS_ENTITY", value: "feat.later" })).toBe(
      60,
    );
  });

  it("[BUILD-050] extra damage that cannot be computed takes its whole effect away, with one problem", () => {
    const { problems, get } = effective(
      [
        origin(
          change({ dice: 3, extraDamage: [{ value: one }, { value: ERROR }] }),
        ),
        gun(),
      ],
      { inventory: [entry("gun-1"), entry("gun-2")] },
    );
    expect(problems.map((p) => [p.kind, p.entityId])).toEqual([
      ["data", "background.gear"],
    ]);
    expect(only(get("gun-1")).extraDamage).toEqual([]);
    expect(only(get("gun-1")).damage?.dice).toBe(1);
  });

  it("[BUILD-036] what is on a companion neither changes nor is changed", () => {
    const { get } = effective(
      [origin(change({ dice: 2 })), lens("a", { dice: 3 }), gun()],
      {
        inventory: [
          entry("gun-1"),
          entry("gun-2", { in: "companion:pet" }),
          entry("a-1", { in: "companion:pet" }),
        ],
      },
    );
    expect(only(get("gun-1")).damage?.dice).toBe(2);
    expect(only(get("gun-2")).damage?.dice).toBe(1);
  });

  const FALSE = {
    compare: { lhs: one, op: "COMPARE_OP_EQ", rhs: zero },
  };

  it("[BUILD-036] a change for weapons leaves what is no weapon as it is", () => {
    const { get } = effective(
      [
        origin(
          change({
            bulk: { kind: "BULK_KIND_LIGHT" },
            addTraits: [{ name: "tech" }],
            armor: { acBonusIncrease: 1 },
          }),
        ),
        suit("LIGHT"),
        gun(),
      ],
      { inventory: [entry("suit-1", worn), entry("gun-1")] },
    );
    expect(get("gun-1").body.bulk?.kind).toBe(BulkKind.LIGHT);
    expect(get("suit-1").body.bulk).toBeUndefined();
    expect(get("suit-1").body.armor?.acBonus).toBe(1);
    expect(get("suit-1").traits).toEqual([]);
  });

  it("[BUILD-036] a change asks for the traits of what is no weapon too", () => {
    const bonus = change(
      { armor: { acBonusIncrease: 1 } },
      { traits: [{ name: "tech" }] },
    );
    const ac = (traits: JsonObject[]) =>
      changedSuit([bonus], suit("LIGHT", {}, traits)).body.armor?.acBonus;
    expect([ac([{ name: "tech" }]), ac([])]).toEqual([2, 1]);
  });

  it("[BUILD-036] an item's effect does nothing while its `when` is false", () => {
    const dice = (when: JsonObject) =>
      only(
        effective([lens("a", { dice: 2 }, { when }), gun()], {
          inventory: [entry("a-1"), entry("gun-1")],
        }).get("gun-1"),
      ).damage?.dice;
    expect(dice(FALSE)).toBe(1);
    expect(dice({ not: FALSE })).toBe(2);
  });

  it("[BUILD-036][BUILD-029] a stowed item changes others only by its passive effects, and one in an extradimensional space not at all", () => {
    const main = (ignored: number) => ({
      slots: [
        {
          id: "main",
          kind: "SLOT_KIND_STORAGE",
          capacityBulk: { kind: "BULK_KIND_VALUE", value: 9 },
          ignoredBulk: { kind: "BULK_KIND_VALUE", value: ignored },
        },
      ],
    });
    const dice = (activation: string, host: string, granted: boolean) => {
      const at = { in: host, invested: true };
      const { problems, get } = effective(
        [
          lens("a", { dice: 2 }, { activation: `ACTIVATION_${activation}` }),
          gun(),
          item("pack", main(1)),
          item("void", main(9)),
          ...(granted ? [origin(grantFixed("give", "item.a"))] : []),
        ],
        {
          inventory: [
            entry("gun-1", wielded),
            entry(host, worn),
            ...(granted ? [] : [entry("a-1", at)]),
          ],
          ...(granted
            ? { grantedGear: [{ of: "granted:item.a", ...at }] }
            : {}),
        },
      );
      expect(problems).toEqual([]);
      return only(get("gun-1")).damage?.dice;
    };
    for (const granted of [false, true]) {
      expect(dice("PASSIVE", "pack-1", granted)).toBe(2);
      expect(dice("WHILE_EQUIPPED", "pack-1", granted)).toBe(1);
      expect(dice("WHILE_INVESTED", "pack-1", granted)).toBe(1);
      expect(dice("PASSIVE", "void-1", granted)).toBe(1);
      expect(dice("WHILE_EQUIPPED", "void-1", granted)).toBe(1);
    }
  });

  it("[BUILD-060] an item changes others while stowed or carried when its effect or its slot says so", () => {
    const main = (ignored: number) =>
      slot("main", "STORAGE", {
        capacityBulk: { kind: "BULK_KIND_VALUE", value: 9 },
        ignoredBulk: { kind: "BULK_KIND_VALUE", value: ignored },
      });
    const dice = (
      field: "whileStowed" | "",
      at: Parameters<typeof entry>[1],
      activation = "WHILE_EQUIPPED",
    ) => {
      const made = lens(
        "a",
        { dice: 2 },
        { activation: `ACTIVATION_${activation}` },
      );
      const effects = made["effects"] as JsonObject[];
      const { problems, get } = effective(
        [
          field === "" ? made : { ...made, effects: effects.map(whileStowed) },
          gun(),
          item("pack", { slots: [main(1)] }),
          item("void", { slots: [main(9)] }),
          item("case", { slots: [contentsWork(main(1), "EVERYTHING")] }),
          item("crypt", { slots: [contentsWork(main(1), "NOTHING")] }),
        ],
        {
          inventory: [
            entry("gun-1", wielded),
            ...["pack-1", "void-1", "case-1", "crypt-1"].map((id) =>
              entry(id, worn),
            ),
            entry("a-1", at),
          ],
        },
      );
      expect(problems).toEqual([]);
      return only(get("gun-1")).damage?.dice;
    };
    const carried = { state: "carried" } as const;
    expect(dice("", carried, "WHILE_INVESTED")).toBe(1);
    expect(dice("whileStowed", { in: "pack-1" })).toBe(2);
    expect(dice("whileStowed", { in: "void-1" })).toBe(1);
    expect(dice("whileStowed", { in: "crypt-1" })).toBe(1);
    expect(dice("whileStowed", carried, "WHILE_INVESTED")).toBe(1);
    expect(
      dice("whileStowed", { ...carried, invested: true }, "WHILE_INVESTED"),
    ).toBe(2);
    expect(dice("", { in: "pack-1" })).toBe(1);
    expect(dice("", { in: "case-1" })).toBe(2);
    expect(dice("", { in: "crypt-1" }, "PASSIVE")).toBe(1);
  });

  it("[BUILD-036] an item without a place changes nothing", () => {
    const { get } = effective([lens("a", { dice: 2 }), gun()], {
      inventory: [entry("a-1", { in: "gun-1", slot: "none" }), entry("gun-1")],
    });
    expect(get("a-1").placed.placed).toBe(false);
    expect(get("a-1").placed.effectiveState).not.toBe("elsewhere");
    expect(only(get("gun-1")).damage?.dice).toBe(1);
  });

  it("[BUILD-036] a later change matches the armor category, damage type and group that an earlier one set", () => {
    const armor = [
      change({ armor: { category: "ARMOR_CATEGORY_MEDIUM" } }, ALL_ARMOR),
      change(
        { armor: { acBonusIncrease: 1 } },
        { armor: [{ categories: ["ARMOR_CATEGORY_MEDIUM"] }] },
      ),
    ];
    const ac = (effects: JsonObject[]) =>
      changedSuit(effects).body.armor?.acBonus;
    expect([ac(armor), ac(armor.toReversed())]).toEqual([2, 1]);
    const cases: [JsonObject, JsonObject][] = [
      [{ damageTypeId: ELECTRICITY }, { damageTypeIds: [ELECTRICITY] }],
      [{ groupId: "weapon-group.axe" }, { groupIds: ["weapon-group.axe"] }],
    ];
    for (const [set, asks] of cases) {
      const effects = [
        change(set),
        change({ rangeBonus: 10 }, { weapon: [asks] }),
      ];
      const range = (list: JsonObject[]) => only(changedGun(list)).range;
      expect([range(effects), range(effects.toReversed())]).toEqual([70, 60]);
    }
  });

  it("[BUILD-036] the Bulk a match asks for is the printed one", () => {
    const light = { kind: "BULK_KIND_LIGHT" };
    const heavy = { kind: "BULK_KIND_VALUE", value: 2 };
    const ranges = (maxBulk: JsonObject) =>
      only(
        effective(
          [
            origin(
              change({ bulk: light }),
              change({ rangeBonus: 10 }, { maxBulk }),
            ),
            gun({}, [], "gun", { bulk: heavy }),
          ],
          { inventory: [entry("gun-1")] },
        ).get("gun-1"),
      ).range;
    expect([ranges(light), ranges(heavy)]).toEqual([60, 70]);
  });

  it("[BUILD-036] a match reads the choice of the effect's own instance", () => {
    const { get } = effective(
      [
        origin(
          choose("one", "ITEM", { owned: true }),
          change({ rangeBonus: 10 }, { weapon: [{ fromChoice: "one" }] }),
        ),
        gun(),
      ],
      {
        inventory: [entry("gun-1"), entry("gun-2")],
        choices: [
          {
            slot: "background.gear/one",
            level: 1,
            picks: [{ owned: "gun-2" }],
          },
        ],
      },
    );
    expect(["gun-1", "gun-2"].map((id) => only(get(id)).range)).toEqual([
      60, 70,
    ]);
  });

  it("[BUILD-036] a match asks for any or for all of its traits", () => {
    const range = (traitsMatch: string) =>
      only(
        effective(
          [
            origin(
              change(
                { rangeBonus: 10 },
                { traits: [{ name: "tech" }, { name: "analog" }], traitsMatch },
              ),
            ),
            gun({}, [{ name: "tech" }]),
          ],
          { inventory: [entry("gun-1")] },
        ).get("gun-1"),
      ).range;
    expect([range("TRAIT_MODE_ANY"), range("TRAIT_MODE_ALL")]).toEqual([
      70, 60,
    ]);
  });

  it("[BUILD-036] a match limits the item to the character's level", () => {
    const { get, state } = effective(
      [
        origin(change({ rangeBonus: 10 }, { levelAtMostCharacter: true })),
        gun({}, [], "gun", { level: 1 }),
        gun({}, [], "cannon", { level: 20 }),
      ],
      { inventory: [entry("gun-1"), entry("cannon-1")] },
    );
    expect(state.level).toBeLessThan(20);
    expect(["gun-1", "cannon-1"].map((id) => only(get(id)).range)).toEqual([
      70, 60,
    ]);
  });

  it("[BUILD-036] a match limits the item to the level and the grade of what holds it", () => {
    const rack = item("rack", {
      level: 3,
      slots: [{ id: "mount", kind: "SLOT_KIND_WEAPON_MOUNT" }],
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL", level: 3 },
        { grade: "ITEM_GRADE_ADVANCED", level: 8 },
      ],
    });
    const graded = gun({}, [], "gun", {
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL", level: 2 },
        { grade: "ITEM_GRADE_TACTICAL", level: 5 },
      ],
    });
    const range = (
      limit: string,
      hostGrade: "commercial" | "advanced",
      mounted = true,
    ) =>
      only(
        effective(
          [origin(change({ rangeBonus: 10 }, { [limit]: true })), rack, graded],
          {
            inventory: [
              entry("rack-1", { state: "worn", grade: hostGrade }),
              entry("gun-1", {
                grade: "tactical",
                ...(mounted ? { in: "rack-1", slot: "mount" } : {}),
              }),
            ],
          },
        ).get("gun-1"),
      ).range;
    for (const limit of ["levelAtMostHost", "gradeAtMostHost"]) {
      expect(range(limit, "advanced")).toBe(70);
      expect(range(limit, "commercial")).toBe(60);
      expect(range(limit, "advanced", false)).toBe(60);
    }
  });

  it("[BUILD-036] a change for ranged weapons made before the thrown trait is there misses the thrown Strike", () => {
    const ranged = change({ dice: 2 }, RANGED);
    const gain = change({ addTraits: [{ name: "thrown", value: "10" }] });
    const dice = (...effects: JsonObject[]) =>
      changedGun(effects, { range: 0 }).modes.map((m) => [
        m.kind,
        m.damage?.dice,
      ]);
    expect(dice(gain, ranged)).toEqual([
      ["melee", 1],
      ["thrown", 2],
    ]);
    expect(dice(ranged, gain)).toEqual([
      ["melee", 1],
      ["thrown", 1],
    ]);
  });

  it("[BUILD-036] a source's `order` puts its change in place, and what belongs to an item is read there", () => {
    const { placed, run, sources } = effective(
      [origin(change({ dice: 2 }), change({ dice: 3 })), gun()],
      { inventory: [entry("gun-1")] },
    );
    const at = (orders: readonly (number | undefined)[], rest = {}) => {
      const from = sources.map((source, i) => {
        const order = orders[i];
        return {
          ...source,
          ...(order === undefined ? {} : { order }),
          ...rest,
        };
      });
      const found = run(placed, from).items.get("gun-1");
      return found?.modes[0]?.damage?.dice;
    };
    expect(sources).toHaveLength(2);
    expect(at([1, 2])).toBe(3);
    expect(at([2, 1])).toBe(2);
    expect(at([2, undefined])).toBe(2);
    expect(at([1, 2], { item: "gun-1" })).toBe(1);
  });

  it("[BUILD-036] a source's `when` is judged at the source's `order`", () => {
    const { placed, run, sources } = effective(
      [origin(change({ dice: 2 })), gun()],
      { inventory: [entry("gun-1")] },
    );
    const when = fromJson(PredicateSchema, FALSE);
    const grown = fromJson(PredicateSchema, {
      term: { kind: "TERM_KIND_HAS_ENTITY", value: "background.gear" },
    });
    const dice = (extra: object) =>
      run(
        placed,
        sources.map((source) => ({ ...source, ...extra })),
      ).items.get("gun-1")?.modes[0]?.damage?.dice;
    expect(dice({})).toBe(2);
    expect(dice({ when })).toBe(1);
    expect(dice({ when: grown, order: 1000 })).toBe(2);
    expect(dice({ when: grown, order: -1 })).toBe(1);
    expect(dice({ truth: false })).toBe(1);
  });

  it("[BUILD-036] a toggled effect of an item is situational while the character has it", () => {
    const toggled = lens(
      "a",
      { dice: 2, extraDamage: [{ dice: 1, die: 4 }] },
      { activation: "ACTIVATION_TOGGLED" },
    );
    const at = (state: "worn" | "elsewhere") =>
      effective([toggled, gun()], {
        inventory: [entry("a-1", { state }), entry("gun-1")],
      }).get("gun-1");
    expect(only(at("worn")).damage?.dice).toBe(1);
    expect(only(at("worn")).extraDamage.map((d) => d.truth)).toEqual([
      "situational",
    ]);
    expect(at("worn").notes).toHaveLength(1);
    expect(only(at("elsewhere")).extraDamage).toEqual([]);
    expect(at("elsewhere").notes).toEqual([]);
  });

  it("[BUILD-036] an implanted item is equipped, and not in hand", () => {
    const dice = (activation: string) => {
      const { get } = effective(
        [
          item(
            "a",
            { augmentation: true },
            { effects: [change({ dice: 2 }, undefined, { activation })] },
          ),
          gun(),
        ],
        { inventory: [entry("a-1", { state: "implanted" }), entry("gun-1")] },
      );
      expect(get("a-1").placed.effectiveState).toBe("implanted");
      return only(get("gun-1")).damage?.dice;
    };
    expect(dice("ACTIVATION_WHILE_EQUIPPED")).toBe(2);
    expect(dice("ACTIVATION_PASSIVE")).toBe(2);
    expect(dice("ACTIVATION_WHILE_HELD")).toBe(1);
    expect(dice("ACTIVATION_WHILE_WIELDED")).toBe(1);
  });

  it("[BUILD-036] the body has the changed damage, range and modes", () => {
    const { body } = changedGun(
      [change({ dice: 2, rangeBonus: 10, addTraits: [{ name: "tech" }] })],
      {
        modes: [
          { id: "a", label: "A" },
          {
            id: "b",
            label: "B",
            range: 30,
            groupId: "weapon-group.shock",
            traits: [{ name: "analog" }],
            damage: { dice: 1, die: 8, damageTypeId: ELECTRICITY },
          },
          { id: "c", label: "C", when: FALSE },
        ],
      },
    );
    expect(body.weapon).toMatchObject({
      range: 70,
      damage: { dice: 2, die: 6, damageTypeId: FIRE },
      groupId: "weapon-group.beam",
    });
    expect(body.weapon?.modes).toMatchObject([
      {
        id: "a",
        range: 70,
        groupId: "weapon-group.beam",
        damage: { dice: 2, die: 6, damageTypeId: FIRE },
        traits: [{ name: "tech" }],
      },
      {
        id: "b",
        range: 40,
        groupId: "weapon-group.shock",
        damage: { dice: 2, die: 8, damageTypeId: ELECTRICITY },
        traits: [{ name: "analog" }, { name: "tech" }],
      },
    ]);
  });

  it("[BUILD-036] without modes a weapon's one Strike has its own area, and a range only when it prints one", () => {
    const area = { shape: "AREA_SHAPE_CONE", size: 15, actions: 2 };
    const cone = only(changedGun([], { area, range: 0 }));
    expect(cone).toMatchObject({ kind: "ranged", area: { size: 15 } });
    expect(cone.range).toBeUndefined();
    const [bash] = changedGun([], {
      modes: [{ id: "bash", label: "Bash", range: 0 }],
    }).modes;
    expect(bash?.kind).toBe("melee");
    expect(bash?.range).toBeUndefined();
  });

  it("[BUILD-036] a match for a number of hands reads those of the item", () => {
    const at = (count: number) =>
      only(changedGun([change({ dice: 2 }, { weapon: [{ hands: count }] })]))
        .damage?.dice;
    expect([at(1), at(2)]).toEqual([2, 1]);
  });

  it("[BUILD-036] armor that is a weapon too is matched by the traits it has gained", () => {
    const { get } = effective(
      [
        origin(
          change({ addTraits: [{ name: "tech" }] }, {}),
          change(
            { armor: { acBonusIncrease: 1 } },
            { armor: [{ traits: [{ name: "tech" }] }] },
          ),
        ),
        gun({}, [], "gun", {
          armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus: 1 },
        }),
      ],
      { inventory: [entry("gun-1")] },
    );
    expect(get("gun-1").body.armor?.acBonus).toBe(2);
  });

  const LATER = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.later" } };
  const gift = grantFixed("gift", "feat.later");
  const later = entity("feat.later", { feat: { level: 1 } });

  it("[BUILD-036] a mode's `when` reads the loadout and what comes before the weapon", () => {
    const modes = [
      {
        id: "a",
        label: "A",
        when: {
          term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.gun"] } },
        },
      },
      { id: "b", label: "B", when: LATER },
    ];
    const { get, state } = effective([
      origin(grantFixed("armed", "item.gun")),
      { ...gun({ modes }), effects: [gift] },
      later,
    ]);
    expect(state.granted.has("feat.later")).toBe(true);
    expect(get("granted:item.gun").modes.map((m) => [m.id, m.truth])).toEqual([
      ["a", true],
    ]);
  });

  it("[BUILD-036] the `when` of an item's effect reads what comes before the item", () => {
    const dice = (when: JsonObject) => {
      const a = item(
        "a",
        {},
        { effects: [gift, change({ dice: 2 }, undefined, { when })] },
      );
      const { get, state } = effective(
        [origin(grantFixed("armed", "item.a")), a, later, gun()],
        { inventory: [entry("gun-1")] },
      );
      expect(state.granted.has("feat.later")).toBe(true);
      return only(get("gun-1")).damage?.dice;
    };
    expect(dice(LATER)).toBe(1);
    expect(dice({ not: LATER })).toBe(2);
  });

  it("[BUILD-036] the `when` of a granted entity's effect reads what comes before it and its own choices", () => {
    const has = (value: string) => ({
      term: { kind: "TERM_KIND_HAS_ENTITY", value },
    });
    const picked = (value: string) => ({
      term: { kind: "TERM_KIND_CHOICE_EQUALS", choiceId: "energy", value },
    });
    const dice = (when: JsonObject) =>
      only(
        effective(
          [
            origin(gift),
            entity("feat.later", {
              feat: { level: 1 },
              effects: [
                choose("energy", "DAMAGE_TYPE"),
                change({ dice: 2 }, undefined, { when }),
              ],
            }),
            entity(ELECTRICITY, { damageType: {} }),
            gun(),
          ],
          {
            inventory: [entry("gun-1")],
            choices: [
              { slot: "feat.later/energy", level: 1, picks: [ELECTRICITY] },
            ],
          },
        ).get("gun-1"),
      ).damage?.dice;
    expect(dice(has("background.gear"))).toBe(2);
    expect(dice(has("feat.other"))).toBe(1);
    expect(dice(picked(ELECTRICITY))).toBe(2);
    expect(dice(picked(FIRE))).toBe(1);
  });

  it("[BUILD-036] a change in what a pick grants reads the choices of that grant, and its damage says which pick gave it", () => {
    const tracking = { ref: { kind: "REF_KIND_TRACKING", choiceId: "one" } };
    const { get, problems } = effective(
      [
        origin(choose("pick", "FEAT"), grantPicks("gift", "pick")),
        entity("feat.later", {
          feat: { level: 1 },
          effects: [
            choose("one", "ITEM", { owned: true }),
            change(
              {
                extraDamage: [
                  {
                    value: {
                      op: {
                        operator: "OPERATOR_DIV_FLOOR",
                        args: [one, tracking],
                      },
                    },
                  },
                ],
              },
              { weapon: [{ fromChoice: "one" }] },
            ),
          ],
        }),
        gun({}, [{ name: "tracking", value: "1" }]),
      ],
      {
        inventory: [entry("gun-1"), entry("gun-2")],
        choices: [
          { slot: "background.gear/pick", level: 1, picks: ["feat.later"] },
          {
            slot: "feat.later/one",
            level: 1,
            via: "background.gear/pick@1",
            picks: [{ owned: "gun-1" }],
          },
        ],
      },
    );
    expect(problems).toEqual([]);
    expect(only(get("gun-1")).extraDamage).toMatchObject([
      { source: "feat.later", via: "background.gear/pick@1" },
    ]);
    expect(only(get("gun-2")).extraDamage).toEqual([]);
  });

  it("[BUILD-036] an item's own choice gives its change's trait", () => {
    const form = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: one,
        optionList: {
          options: [{ id: "a", label: "A", trait: { name: "analog" } }],
        },
      },
    };
    const a = item(
      "a",
      {},
      { effects: [form, change({ traitsChoice: "form" })] },
    );
    const traits = (option: string) =>
      names(
        effective([a, gun()], {
          inventory: [
            entry("a-1", {
              choices: [{ slot: "item.a/form", level: 0, picks: [{ option }] }],
            }),
            entry("gun-1"),
          ],
        }).get("gun-1").traits,
      );
    expect(traits("a")).toEqual(["analog"]);
    expect(traits("b")).toEqual([]);
  });

  describe("a granted item the file changes", () => {
    const form = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: one,
        optionList: {
          options: [{ id: "a", label: "A", trait: { name: "tech" } }],
        },
      },
    };
    const picks = (choiceOf: string) => [
      { slot: `${choiceOf}/form`, level: 0, picks: [{ option: "a" }] },
    ];
    const adds = [
      form,
      change({ traitsChoice: "form", extraDamage: [{ dice: 1, die: 4 }] }),
    ];

    const replaced = () =>
      effective(
        [
          origin(grantFixed("gift", "item.old")),
          item("old", {}, { effects: [change({ dice: 3 })] }),
          item("ring", {}, { effects: adds }),
          gun(),
        ],
        {
          inventory: [entry("gun-1")],
          grantedGear: [
            {
              of: "granted:item.old",
              item: "item.ring",
              choices: picks("item.ring"),
            },
          ],
        },
      ).get("gun-1");

    it("[BUILD-036] what replaces it changes things by its own picks, and the replaced item no longer does", () => {
      expect(names(replaced().traits)).toEqual(["tech"]);
      expect(only(replaced()).damage?.dice).toBe(1);
    });

    it("[BUILD-036] the extra damage of what replaces it names the replacement, at its address", () => {
      expect(
        only(replaced()).extraDamage.map(({ source, via }) => [source, via]),
      ).toEqual([["item.ring", "granted:item.old"]]);
    });

    it("[BUILD-036] a grade with its own effects gives the picks made for that grade", () => {
      const { get } = effective(
        [
          origin(grantFixed("gift", "item.ring")),
          item("ring", {
            variants: [
              variant("COMMERCIAL"),
              variant("TACTICAL", { level: 1, effects: adds }),
            ],
          }),
          gun(),
        ],
        {
          inventory: [entry("gun-1")],
          grantedGear: [
            {
              of: "granted:item.ring",
              grade: "tactical",
              choices: picks("item.ring"),
            },
          ],
        },
      );
      expect(names(get("gun-1").traits)).toEqual(["tech"]);
      expect(
        only(get("gun-1")).extraDamage.map(({ source, via }) => [source, via]),
      ).toEqual([["item.ring", "granted:item.ring"]]);
    });
  });

  it("[BUILD-050] extra damage that can't be computed is one problem an effect, however many copies have it", () => {
    breaksRule("required");
    const broken = (name: string, ...ids: string[]) =>
      item(
        name,
        {},
        {
          effects: ids.map((id) =>
            change({ extraDamage: [{ value: ERROR }] }, undefined, { id }),
          ),
        },
      );
    const at = (jsons: JsonObject[], ...ids: string[]) =>
      effective([...jsons, gun()], {
        inventory: [...ids, "gun-1"].map((id) => entry(id)),
      }).problems.map((p) => p.message.split(" cannot")[0]);
    expect(at([broken("a", "x")], "a-1", "a-2")).toEqual([
      'Effect "x" of "item.a"',
    ]);
    expect(at([broken("a", "x", "y"), broken("b", "x")], "a-1", "b-1")).toEqual(
      [
        'Effect "x" of "item.a"',
        'Effect "y" of "item.a"',
        'Effect "x" of "item.b"',
      ],
    );
    const twice = item(
      "a",
      {},
      {
        effects: [change({ extraDamage: [{ value: ERROR }, { value: {} }] })],
      },
    );
    expect(
      effective([twice, gun()], {
        inventory: [entry("a-1"), entry("gun-1")],
      }).problems,
    ).toMatchObject([
      { message: expect.stringContaining("divides by zero") as unknown },
    ]);
  });

  it.each([
    ["its own id", { itemIds: ["item.gun"] }, [2, 1, 1]],
    ["the id of its base item", { itemIds: ["item.base"] }, [1, 2, 1]],
    ["one of several ids", { itemIds: ["item.none", "item.gun"] }, [2, 1, 1]],
    ["no id", {}, [2, 2, 2]],
    [
      "one of two weapon terms, of which one names an id",
      {
        weapon: [{ itemIds: ["item.gun"] }, { traits: [{ name: "agile" }] }],
      },
      [2, 2, 1],
    ],
    [
      "an id and a trait it lacks",
      { itemIds: ["item.gun"], traits: [{ name: "tech" }] },
      [1, 1, 1],
    ],
    [
      "ids, with another term that only one of them meets",
      { itemIds: ["item.gun", "item.base"], traits: [{ name: "agile" }] },
      [1, 2, 1],
    ],
  ])("[BUILD-036] a change reaches an item by %s", (_, items, dice) => {
    const { get } = effective(
      [
        origin(change({ dice: 2 }, items)),
        gun(),
        gun({}, [{ name: "agile" }], "copy", { baseItemId: "item.base" }),
        gun({}, [], "other"),
      ],
      { inventory: ["gun-1", "copy-1", "other-1"].map((id) => entry(id)) },
    );
    expect(
      ["gun-1", "copy-1", "other-1"].map((id) => only(get(id)).damage?.dice),
    ).toEqual(dice);
  });

  it("[BUILD-050] extra damage that can't be computed is a problem though no item is the one it names", () => {
    const { problems } = effective(
      [
        origin(
          change(
            { extraDamage: [{ value: ERROR }] },
            { itemIds: ["item.none"] },
          ),
        ),
        gun(),
      ],
      { inventory: [entry("gun-1")] },
    );
    expect(problems.map((p) => [p.kind, p.entityId])).toEqual([
      ["data", "background.gear"],
    ]);
  });

  it("[BUILD-036] [BUILD-050] extra damage reads the loadout", () => {
    const perHand = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [one, { ref: { kind: "REF_KIND_FREE_HANDS" } }],
      },
    };
    const { problems } = effective(
      [origin(change({ extraDamage: [{ value: perHand }] })), gun()],
      { inventory: [entry("gun-1", wielded), entry("gun-2", wielded)] },
    );
    expect(problems).toHaveLength(1);
  });

  it("[BUILD-036] a change without `items` changes nothing", () => {
    breaksRule("required");
    const light = { kind: "BULK_KIND_LIGHT" };
    const bulk = (modifyItem: JsonObject) =>
      changedGun([{ id: "x", activation: PASSIVE, modifyItem }]).body.bulk
        ?.kind;
    expect(bulk({ bulk: light })).toBeUndefined();
    expect(bulk({ bulk: light, items: {} })).toBe(BulkKind.LIGHT);
  });

  it("[BUILD-036] a weapon that no weapon match fits keeps its own Bulk", () => {
    const at = (groupId: string) =>
      changedGun([
        change(
          { bulk: { kind: "BULK_KIND_LIGHT" } },
          { weapon: [{ groupIds: [groupId] }] },
        ),
      ]).body.bulk?.kind;
    expect(at("weapon-group.axe")).toBeUndefined();
    expect(at("weapon-group.beam")).toBe(BulkKind.LIGHT);
  });

  it("[BUILD-036] the traits a change asks for are those of each mode", () => {
    const { modes } = changedGun(
      [change({ dice: 2 }, { traits: [{ name: "tech" }] })],
      {
        modes: [
          { id: "a", label: "A", traits: [{ name: "tech" }] },
          { id: "b", label: "B" },
        ],
      },
    );
    expect(modes.map((m) => m.damage?.dice)).toEqual([2, 1]);
  });

  it("[BUILD-036] a shield change that sets no bonus from cover leaves the one printed", () => {
    const shield = item("suit", { shield: { coverAcBonus: 4 } });
    expect(
      changedSuit([change({ shield: {} }, {})], shield).body.shield
        ?.coverAcBonus,
    ).toBe(4);
    expect(notes({ shield: {} }, shield)).toEqual([]);
  });

  it("[BUILD-036] what changes only the thrown Strike isn't in the body, and what changes only the melee one isn't on the thrown", () => {
    const at = (...effects: JsonObject[]) =>
      effective(
        [
          origin(...effects),
          blade([{ name: "thrown", value: "20" }], {
            modes: [{ id: "a", label: "A" }],
          }),
        ],
        { inventory: [entry("blade-1")] },
      ).get("blade-1");
    const far = at(change({ dice: 2 }, RANGED));
    expect(far.modes.map((m) => [m.kind, m.damage?.dice])).toEqual([
      ["melee", 1],
      ["thrown", 2],
    ]);
    expect(far.body.weapon?.modes[0]?.damage?.dice).toBe(1);
    const near = at(change({ addTraits: [{ name: "tech" }] }, MELEE));
    expect(near.modes.map((m) => names(m.traits))).toEqual([
      ["thrown 20", "tech"],
      ["thrown 20"],
    ]);
  });

  it("[BUILD-036] a range never goes below 0, and thrown without a distance has none", () => {
    expect(only(changedGun([change({ rangeBonus: -100 })])).range).toBe(0);
    const { modes } = effective([blade([{ name: "thrown" }])], {
      inventory: [entry("blade-1")],
    }).get("blade-1");
    expect(modes.map((m) => [m.kind, m.range])).toEqual([
      ["melee", undefined],
      ["thrown", undefined],
    ]);
  });

  it("[BUILD-036] a note names an unlabelled change by its entity, else by the entity's id", () => {
    const fields = { dice: 3 };
    const named = (top: JsonObject) =>
      effective(
        [
          {
            ...origin(change(fields, undefined, { when: PLAY })),
            ...top,
          },
          gun(),
        ],
        { inventory: [entry("gun-1")] },
      ).get("gun-1").notes;
    const says = (name: string) => [
      `"${name}" changes this only in some situations, so it isn't counted: 3 damage dice.`,
    ];
    expect(named({ name: "Drills" })).toEqual(says("Drills"));
    expect(named({ name: "" })).toEqual(says("background.gear"));
    const ofLens = (name: string) =>
      effective(
        [
          {
            ...lens("a", fields, { activation: "ACTIVATION_TOGGLED" }),
            name,
          },
          gun(),
        ],
        { inventory: [entry("a-1"), entry("a-2"), entry("gun-1")] },
      ).get("gun-1").notes;
    expect(ofLens("Lens")).toEqual(says("Lens"));
    expect(ofLens("")).toEqual(says("item.a"));
  });

  it("[BUILD-036] a note names a damage type and a group, by id when the entry has no name", () => {
    const at = (name: string) =>
      effective(
        [
          origin(
            change(
              { damageTypeId: ELECTRICITY, groupId: "weapon-group.shock" },
              {},
              { when: PLAY, label: "Attunement" },
            ),
          ),
          entity(ELECTRICITY, { damageType: {}, name }),
          gun(),
        ],
        { inventory: [entry("gun-1")] },
      ).get("gun-1").notes;
    const says = (type: string) =>
      note(`damage type "${type}", weapon group "weapon-group.shock"`);
    expect(at("Sparks")).toEqual(says("Sparks"));
    expect(at("")).toEqual(says(ELECTRICITY));
  });

  it("[BUILD-036] a note gives the traits of what is no weapon, and those of a mode alone", () => {
    const tech = { addTraits: [{ name: "tech" }] };
    expect(notes(tech, suit("LIGHT"))).toEqual(note('with "tech"'));
    const shock = gun({
      modes: [
        {
          id: "shock",
          label: "Shock",
          damage: { dice: 1, die: 6, damageTypeId: ELECTRICITY },
        },
      ],
    });
    expect(
      notes(tech, shock, { weapon: [{ damageTypeIds: [ELECTRICITY] }] }),
    ).toEqual(note('with "tech"'));
  });

  it("[BUILD-036] a note on armor gives only what the change sets", () => {
    const at = (armor: JsonObject) => notes({ armor }, suit("LIGHT"));
    expect(at({ category: "ARMOR_CATEGORY_HEAVY" })).toEqual(
      note("armor category heavy"),
    );
    expect(at({ acBonusIncrease: 2 })).toEqual(note("AC bonus +2"));
    expect(at({ dexCap: 1 })).toEqual(note("Dexterity cap 1"));
    expect(at({ checkPenalty: 0 })).toEqual(note("check penalty 0"));
    expect(at({ speedPenalty: 0 })).toEqual(note("Speed penalty 0 feet"));
    expect(at({ strengthRequirement: 0 })).toEqual(note("Strength 0"));
  });

  it("[BUILD-036] a note has a message's length at most", () => {
    const [long = ""] = notes({
      addTraits: Array.from({ length: 99 }, (_, i) => ({
        name: `trait-number-${i}`,
      })),
    });
    expect(long).toHaveLength(MAX_MESSAGE);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("effectiveItems: what an installed item changes", () => {
  const chip = (items: JsonObject, name = "chip"): JsonObject =>
    item(
      name,
      { installsInto: ["SLOT_KIND_UPGRADE"] },
      {
        effects: [
          change({ extraDamage: [{ dice: 1, die: 4 }] }, items, {
            activation: "ACTIVATION_WHILE_EQUIPPED",
          }),
        ],
      },
    );
  const extras = (found: EffectiveItem) =>
    found.modes.map((m) => m.extraDamage.length);

  it("[BUILD-036] an upgrade for its host changes the host alone", () => {
    const { get } = effective(
      [gun({ upgradeSlots: 1 }), chip({ host: true })],
      {
        inventory: [
          entry("gun-1", wielded),
          entry("gun-2", wielded),
          entry("chip-1", { in: "gun-1" }),
        ],
      },
    );
    expect([extras(get("gun-1")), extras(get("gun-2"))]).toEqual([[1], [0]]);
  });

  const wraps = item("wraps", {
    slots: [{ id: "up", kind: "SLOT_KIND_UPGRADE" }],
    upgradesApplyTo: [
      { categories: ["WEAPON_CATEGORY_UNARMED"] },
      { traits: [{ name: "analog" }] },
    ],
  });

  describe("in a host with the invested trait", () => {
    const INVESTED = { traits: [{ name: "invested" }] };
    const pack = item("pack", {
      slots: [{ id: "main", kind: "SLOT_KIND_STORAGE" }],
    });
    const constant = item("constant", {
      slots: [
        {
          id: "main",
          kind: "SLOT_KIND_STORAGE",
          contentsWork: "SLOT_CONTENTS_EVERYTHING",
        },
      ],
    });
    const invested = { invested: true };
    it.each([
      ["worn and invested", { ...worn, ...invested }, 1],
      ["held and invested", { state: "held", ...invested }, 1],
      ["wielded and invested", { ...wielded, ...invested }, 1],
      ["implanted and invested", { state: "implanted", ...invested }, 1],
      ["worn and not invested", worn, 0],
      ["only carried", invested, 0],
      ["stowed", { in: "pack-1", ...invested }, 0],
      ["stowed where everything works", { in: "constant-1", ...invested }, 0],
      ["elsewhere", { state: "elsewhere", ...invested }, 0],
    ] as const)(
      "[BUILD-029] an upgrade reaches other attacks only while the host is invested and in use: %s",
      (_name, where, count) => {
        const reached = (activation: string) => {
          const { get, problems } = effective(
            [
              { ...wraps, ...INVESTED },
              claw(),
              pack,
              constant,
              item(
                "chip",
                { installsInto: ["SLOT_KIND_UPGRADE"] },
                {
                  effects: [
                    change(
                      { extraDamage: [{ dice: 1, die: 4 }] },
                      { host: true },
                      { activation },
                    ),
                  ],
                },
              ),
            ],
            {
              inventory: [
                entry("pack-1", worn),
                entry("constant-1", worn),
                entry("wraps-1", where),
                entry("chip-1", { in: "wraps-1", slot: "up" }),
                entry("claw-1"),
              ],
            },
          );
          expect(problems).toEqual([]);
          return extras(get("claw-1"));
        };
        expect(reached("ACTIVATION_WHILE_EQUIPPED")).toEqual([count]);
        expect(reached("ACTIVATION_PASSIVE")).toEqual([count]);
      },
    );

    it("[BUILD-029] an upgrade affects the host itself whether or not it is invested", () => {
      const at = (invested: boolean) => {
        const { get } = effective(
          [
            {
              ...gun({ upgradeSlots: 1 }, [], "gun", {
                upgradesApplyTo: [{ categories: ["WEAPON_CATEGORY_UNARMED"] }],
              }),
              ...INVESTED,
            },
            claw(),
            chip({ host: true }),
          ],
          {
            inventory: [
              entry("gun-1", { ...wielded, invested }),
              entry("chip-1", { in: "gun-1" }),
              entry("claw-1"),
            ],
          },
        );
        return [extras(get("gun-1")), extras(get("claw-1"))];
      };
      expect(at(true)).toEqual([[1], [1]]);
      expect(at(false)).toEqual([[1], [0]]);
    });
  });

  it("[BUILD-036] an upgrade reaches what either of its host's matches fits, an unarmed attack as a light melee brawling weapon", () => {
    const inventory = [
      entry("wraps-1", worn),
      entry("chip-1", { in: "wraps-1", slot: "up" }),
      entry("claw-1"),
      entry("gun-1"),
      entry("blade-1"),
    ];
    const jsons = [wraps, claw(), gun(), blade([{ name: "analog" }])];
    const at = (items: JsonObject) => {
      const { get } = effective([...jsons, chip(items)], { inventory });
      return ["claw-1", "gun-1", "blade-1"].map((id) => extras(get(id))[0]);
    };
    expect(at({ host: true })).toEqual([1, 0, 1]);
    expect(at({ weapon: [{ host: true }] })).toEqual([1, 0, 1]);
    expect(
      at({ weapon: [{ host: true, range: "WEAPON_RANGE_MELEE" }] }),
    ).toEqual([1, 0, 1]);
    expect(
      at({ weapon: [{ host: true, range: "WEAPON_RANGE_RANGED" }] }),
    ).toEqual([0, 0, 0]);
    expect(
      at({ weapon: [{ host: true, groupIds: ["weapon-group.brawling"] }] }),
    ).toEqual([1, 0, 0]);
    expect(
      at({
        host: true,
        maxBulk: { kind: "BULK_KIND_LIGHT" },
        minBulk: { kind: "BULK_KIND_LIGHT" },
      }),
    ).toEqual([1, 0, 0]);
  });

  it("[BUILD-036] a slot gives its occupant traits before any change", () => {
    const rack = item("rack", {
      slots: [
        {
          id: "mount",
          kind: "SLOT_KIND_WEAPON_MOUNT",
          occupantTraits: [{ name: "analog" }],
        },
      ],
    });
    const { get } = effective(
      [
        origin(
          change({ dice: 2 }, { weapon: [{ traits: [{ name: "analog" }] }] }),
        ),
        rack,
        gun(),
      ],
      {
        inventory: [
          entry("rack-1", worn),
          entry("gun-1", { in: "rack-1", slot: "mount" }),
          entry("gun-2"),
        ],
      },
    );
    expect(only(get("gun-1"))).toMatchObject({
      damage: { dice: 2 },
      traits: [{ name: "analog" }],
    });
    expect(only(get("gun-2")).damage?.dice).toBe(1);
  });

  it("[BUILD-036] a weapon keeps the value of a trait that its slot gives too", () => {
    const rack = item("rack", {
      slots: [
        {
          id: "mount",
          kind: "SLOT_KIND_WEAPON_MOUNT",
          occupantTraits: [{ name: "reach", value: "10" }],
        },
      ],
    });
    const reach = [{ name: "reach", value: "20" }];
    const { traits, modes } = effective(
      [rack, gun({ modes: [{ id: "a", label: "A", traits: reach }] }, reach)],
      {
        inventory: [
          entry("rack-1", worn),
          entry("gun-1", { in: "rack-1", slot: "mount" }),
        ],
      },
    ).get("gun-1");
    expect(names(traits)).toEqual(["reach 20"]);
    expect(modes.map((m) => names(m.traits))).toEqual([["reach 20"]]);
  });

  it("[BUILD-036] an effect of an item the graph granted applies once", () => {
    const charm = item(
      "charm",
      {},
      { effects: [change({ rangeBonus: 10 }, undefined)] },
    );
    const { get } = effective(
      [origin(grantFixed("gift", "item.charm")), charm, gun()],
      { inventory: [entry("gun-1")] },
    );
    expect(only(get("gun-1")).range).toBe(70);
  });

  it("[BUILD-036] an unarmed attack is light and brawling only for the part of a match that asks for the host", () => {
    const at = (items: JsonObject) =>
      extras(
        effective([wraps, claw(), chip(items)], {
          inventory: [
            entry("wraps-1", worn),
            entry("chip-1", { in: "wraps-1", slot: "up" }),
            entry("claw-1"),
          ],
        }).get("claw-1"),
      );
    const brawling = { groupIds: ["weapon-group.brawling"] };
    const bulky = { minBulk: { kind: "BULK_KIND_LIGHT" } };
    expect(
      at({
        weapon: [
          { host: true, groupIds: ["weapon-group.axe"] },
          { includeUnarmed: true, ...brawling },
        ],
      }),
    ).toEqual([0]);
    expect(at({ weapon: [{ host: true, ...brawling }] })).toEqual([1]);
    expect(at({ weapon: [{ host: true }], ...bulky })).toEqual([0]);
    expect(at({ host: true, ...bulky })).toEqual([1]);
  });

  it("[BUILD-036] a slot's occupant traits are on the modes with traits of their own too", () => {
    const rack = item("rack", {
      slots: [
        {
          id: "mount",
          kind: "SLOT_KIND_WEAPON_MOUNT",
          occupantTraits: [{ name: "analog" }],
        },
      ],
    });
    const { get } = effective(
      [
        rack,
        gun({ modes: [{ id: "a", label: "A", traits: [{ name: "tech" }] }] }),
      ],
      {
        inventory: [
          entry("rack-1", worn),
          entry("gun-1", { in: "rack-1", slot: "mount" }),
        ],
      },
    );
    expect(names(only(get("gun-1")).traits)).toEqual(["tech", "analog"]);
  });

  it("[BUILD-036] an item that isn't the character's has nothing installed", () => {
    const { get } = effective([gun()], {
      inventory: [entry("gun-1", { in: "companion:pet" })],
    });
    expect(get("gun-1").view.installedIds).toEqual([]);
  });

  it("[BUILD-036] what a host's upgrades apply to can be its own choice", () => {
    const picky = item(
      "wraps",
      {
        slots: [{ id: "up", kind: "SLOT_KIND_UPGRADE" }],
        upgradesApplyTo: [{ fromChoice: "one" }],
      },
      { effects: [choose("one", "ITEM", { owned: true })] },
    );
    const { get } = effective([picky, gun(), chip({ host: true })], {
      inventory: [
        entry("wraps-1", {
          ...worn,
          choices: [
            { slot: "item.wraps/one", level: 0, picks: [{ owned: "gun-1" }] },
          ],
        }),
        entry("chip-1", { in: "wraps-1", slot: "up" }),
        entry("gun-1"),
        entry("gun-2"),
      ],
    });
    expect([extras(get("gun-1")), extras(get("gun-2"))]).toEqual([[1], [0]]);
  });

  const brawling = { groupIds: ["weapon-group.brawling"] };

  it("[BUILD-036] an unarmed attack is melee and brawling for what the host's upgrades apply to, and for a change of the host", () => {
    const spit = item("claw", {
      weapon: { category: "WEAPON_CATEGORY_UNARMED", range: 30 },
    });
    const at = (host: JsonObject, items: JsonObject) =>
      extras(
        effective(
          [
            item("wraps", {
              slots: [{ id: "up", kind: "SLOT_KIND_UPGRADE" }],
              upgradesApplyTo: [host],
            }),
            spit,
            chip(items),
          ],
          {
            inventory: [
              entry("wraps-1", worn),
              entry("chip-1", { in: "wraps-1", slot: "up" }),
              entry("claw-1"),
            ],
          },
        ).get("claw-1"),
      );
    expect(at(brawling, { host: true })).toEqual([1]);
    expect(at({ groupIds: ["weapon-group.axe"] }, { host: true })).toEqual([0]);
    const any = { categories: ["WEAPON_CATEGORY_UNARMED"] };
    expect(
      at(any, { weapon: [{ host: true, range: "WEAPON_RANGE_MELEE" }] }),
    ).toEqual([1]);
    expect(at(any, { host: true, weapon: [brawling] })).toEqual([1]);
  });

  it("[BUILD-036] an unarmed attack with an upgrade of its own keeps its group for that upgrade", () => {
    const at = (body: JsonObject, items: JsonObject) =>
      extras(
        effective(
          [
            item("claw", {
              weapon: {
                category: "WEAPON_CATEGORY_UNARMED",
                groupId: "weapon-group.axe",
              },
              slots: [{ id: "up", kind: "SLOT_KIND_UPGRADE" }],
              ...body,
            }),
            chip(items),
          ],
          {
            inventory: [
              entry("claw-1"),
              entry("chip-1", { in: "claw-1", slot: "up" }),
            ],
          },
        ).get("claw-1"),
      );
    const unarmed = {
      upgradesApplyTo: [{ categories: ["WEAPON_CATEGORY_UNARMED"] }],
    };
    const asks = (groupId: string) => ({
      weapon: [{ host: true, includeUnarmed: true, groupIds: [groupId] }],
    });
    for (const body of [{}, unarmed]) {
      expect(at(body, asks("weapon-group.axe"))).toEqual([1]);
      expect(at(body, asks("weapon-group.brawling"))).toEqual([0]);
    }
  });
});

describe("effectiveItems: what an item changes by its own id", () => {
  const SELF = { itemIds: ["item.blade"] };
  const HURTS = { extraDamage: [{ dice: 1, die: 4 }] };
  const OTHER = gun({ groupId: "weapon-group.axe", range: 0 }, [], "other", {
    baseItemId: "item.blade",
  });
  const carries = (items: JsonObject, body: JsonObject = {}): JsonObject => {
    const made = blade();
    return {
      ...made,
      item: { ...(made["item"] as JsonObject), ...body },
      effects: [change(HURTS, items)],
    };
  };
  const gift = (id: string): JsonObject =>
    grantFixed(id, "item.blade", { separate: true });
  /** For each weapon, the address of every item whose damage it deals. */
  const hurts = (
    weapon: JsonObject,
    bought: readonly string[],
    ...gifts: JsonObject[]
  ) =>
    [
      ...effective([origin(...gifts), weapon, OTHER], {
        inventory: bought.map((id) => entry(id)),
      }).items.entries(),
    ].map(
      ([address, found]) =>
        [address, only(found).extraDamage.map(({ via }) => via)] as const,
    );

  it("[BUILD-031] of two bought copies, each changes itself only, and no item based on it", () => {
    expect(hurts(carries(SELF), ["blade-1", "blade-2", "other-1"])).toEqual([
      ["blade-1", ["blade-1"]],
      ["blade-2", ["blade-2"]],
      ["other-1", []],
    ]);
  });

  it("[BUILD-031] so does a granted copy, beside a bought one or another granted one", () => {
    const eachItself = (found: ReturnType<typeof hurts>, count: number) => {
      const carriers = found.map(([, by]) => by);
      expect(carriers.map((by) => by.length)).toEqual(Array(count).fill(1));
      expect(new Set(carriers.flat()).size).toBe(count);
    };
    eachItself(hurts(carries(SELF), [], gift("a")), 1);
    eachItself(hurts(carries(SELF), ["blade-1"], gift("a")), 2);
    eachItself(hurts(carries(SELF), [], gift("a"), gift("b")), 2);
  });

  it("[BUILD-031] its own id among those of a weapon or armor match reaches that copy only, too", () => {
    const two = ["blade-1", "blade-2"];
    expect(hurts(carries({ weapon: [SELF] }), two)).toEqual([
      ["blade-1", ["blade-1"]],
      ["blade-2", ["blade-2"]],
    ]);
    const plate: JsonObject = {
      ...suit("LIGHT"),
      effects: [
        change(
          { armor: { acBonusIncrease: 1 } },
          { armor: [{ itemIds: ["item.suit"] }] },
        ),
      ],
    };
    const { get } = effective([plate], {
      inventory: [entry("suit-1", worn), entry("suit-2", worn)],
    });
    expect(
      ["suit-1", "suit-2"].map((id) => get(id).body.armor?.acBonus),
    ).toEqual([2, 2]);
  });

  it("[BUILD-031] another id that it lists, or a match without its id, reaches every copy", () => {
    const all = (...ids: string[]) =>
      ids.map((id) => [id, ["blade-1", "blade-2"]]);
    const owned = ["blade-1", "blade-2", "other-1", "other-2"];
    expect(
      hurts(carries({ itemIds: ["item.blade", "item.other"] }), owned),
    ).toEqual([
      ["blade-1", ["blade-1"]],
      ["blade-2", ["blade-2"]],
      ...all("other-1", "other-2"),
    ]);
    expect(
      hurts(carries({ weapon: [{ groupIds: ["weapon-group.axe"] }] }), owned),
    ).toEqual(all(...owned));
  });

  it("[BUILD-031] the id of the item that the carrier is based on reaches every copy", () => {
    const based = carries(
      { itemIds: ["item.sword"] },
      { baseItemId: "item.sword" },
    );
    expect(hurts(based, ["blade-1", "blade-2"])).toEqual([
      ["blade-1", ["blade-1", "blade-2"]],
      ["blade-2", ["blade-1", "blade-2"]],
    ]);
  });

  it("[BUILD-031] each copy has the trait that its own pick gives", () => {
    const form = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: one,
        optionList: {
          options: ["tech", "analog"].map((name) => ({
            id: name,
            label: name,
            trait: { name },
          })),
        },
      },
    };
    const ring = item(
      "ring",
      {},
      {
        effects: [
          form,
          change({ traitsChoice: "form" }, { itemIds: ["item.ring"] }),
        ],
      },
    );
    const picked = (id: string, option: string) =>
      entry(id, {
        ...worn,
        choices: [{ slot: "item.ring/form", level: 0, picks: [{ option }] }],
      });
    const { get } = effective([ring], {
      inventory: [picked("ring-1", "tech"), picked("ring-2", "analog")],
    });
    expect(["ring-1", "ring-2"].map((id) => names(get(id).traits))).toEqual([
      ["tech"],
      ["analog"],
    ]);
  });
});

describe("effectiveItems: a configured weapon", () => {
  it("[BUILD-036] takes the damage type, group and traits picked for it", () => {
    const form = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: one,
        optionList: {
          options: [
            {
              id: "lash",
              label: "Lash",
              trait: { name: "reach", value: "10" },
            },
          ],
        },
      },
    };
    const grant = grantFixed("gift", "item.gun", {
      weaponConfig: {
        damageTypeChoice: "energy",
        groupChoice: "group",
        traitsChoice: "form",
      },
    });
    const found = effective(
      [
        origin(
          choose("energy", "DAMAGE_TYPE"),
          choose("group", "WEAPON_GROUP"),
          form,
          grant,
          change({ damageTypeId: "damage-type.cold" }),
        ),
        gun(),
        entity(ELECTRICITY, { damageType: {} }),
        entity("weapon-group.whip", { weaponGroup: {} }),
      ],
      {
        choices: [
          { slot: "background.gear/energy", level: 1, picks: [ELECTRICITY] },
          {
            slot: "background.gear/group",
            level: 1,
            picks: ["weapon-group.whip"],
          },
          {
            slot: "background.gear/form",
            level: 1,
            picks: [{ option: "lash" }],
          },
        ],
      },
    ).get("granted:item.gun");
    const mode = only(found);
    expect(mode.damage?.damageTypeId).toBe(ELECTRICITY);
    expect(mode.groupId).toBe("weapon-group.whip");
    expect(names(mode.traits)).toEqual(["reach 10"]);
    expect(names(found.traits)).toEqual(["reach 10"]);
    expect(found.body.weapon?.groupId).toBe("weapon-group.whip");
  });

  it("[BUILD-036] keeps the value of a trait that is picked for it too", () => {
    const { get } = effective(
      [
        origin(
          {
            id: "form",
            activation: PASSIVE,
            choiceSet: {
              id: "form",
              count: one,
              optionList: {
                options: [
                  {
                    id: "lash",
                    label: "Lash",
                    trait: { name: "reach", value: "10" },
                  },
                ],
              },
            },
          },
          grantFixed("gift", "item.gun", {
            weaponConfig: { traitsChoice: "form" },
          }),
        ),
        gun({}, [{ name: "reach", value: "20" }]),
      ],
      {
        choices: [
          {
            slot: "background.gear/form",
            level: 1,
            picks: [{ option: "lash" }],
          },
        ],
      },
    );
    const found = get("granted:item.gun");
    expect(names(found.traits)).toEqual(["reach 20"]);
    expect(names(only(found).traits)).toEqual(["reach 20"]);
  });

  it("[BUILD-036] keeps its damage type when the choice named for it picks no entry", () => {
    const form = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: one,
        optionList: { options: [{ id: "lash", label: "Lash" }] },
      },
    };
    const { get } = effective(
      [
        origin(
          form,
          grantFixed("gift", "item.gun", {
            weaponConfig: { damageTypeChoice: "form" },
          }),
        ),
        gun(),
      ],
      {
        choices: [
          {
            slot: "background.gear/form",
            level: 1,
            picks: [{ option: "lash" }],
          },
        ],
      },
    );
    expect(only(get("granted:item.gun")).damage?.damageTypeId).toBe(FIRE);
  });
});

describe("effectiveItems: what is unverified", () => {
  it("[BUILD-049] the damage an effect adds is as verified as what adds it, not as what it is added to", () => {
    /** The marks of the damage that an effect of the lens or the background adds to the gun. */
    const marks = (from: "lens" | "background", doubted: readonly string[]) => {
      const effects = [change({ extraDamage: [{ dice: 1, die: 4 }] })];
      const { placed, sources, state, loadout } = equip(
        [
          origin(...(from === "background" ? effects : [])),
          item("lens", {}, { effects: from === "lens" ? effects : [] }),
          gun(),
        ],
        { inventory: [entry("lens-1", worn), entry("gun-1", wielded)] },
      );
      const { items } = effectiveItems(
        placed,
        sources.map((s) => ({ ...s, unverified: doubted.includes(s.source) })),
        state,
        loadout,
        (address) => doubted.includes(address),
      );
      const found = items.get("gun-1");
      if (found === undefined) throw new Error("no gun");
      return only(found).extraDamage.map((d) => d.unverified);
    };
    expect(marks("lens", ["gun-1"])).toEqual([false]);
    expect(marks("lens", ["lens-1"])).toEqual([true]);
    expect(marks("background", ["gun-1"])).toEqual([false]);
    expect(marks("background", ["background.gear"])).toEqual([true]);
  });
});

describe("effectiveItems: independence", () => {
  it("[BUILD-036] changes neither the items it is given nor the result of a second run", () => {
    const { placed, run, get } = effective(
      [
        ancestry(),
        origin(
          change({ dice: 3, addTraits: [{ name: "tech" }], rangeBonus: 5 }),
          change({ armor: { acBonusIncrease: 2 } }, ALL_ARMOR),
        ),
        gun({ modes: [{ id: "a", label: "A" }] }),
        suit("LIGHT"),
      ],
      { inventory: [entry("gun-1"), entry("suit-1", worn)] },
    );
    expect(placed[0]?.body?.weapon?.damage?.dice).toBe(1);
    expect(placed[0]?.body?.weapon?.modes[0]?.traits).toEqual([]);
    expect(placed[1]?.body?.armor?.acBonus).toBe(1);
    expect(run().items.get("gun-1")).toEqual(get("gun-1"));
    expect(run(placed.toReversed()).items.get("gun-1")).toEqual(get("gun-1"));
  });

  it("[BUILD-036] a mode has the condition of a note only when the change reaches the mode", () => {
    const at = (when: JsonObject) =>
      effective(
        [
          origin(change({ dice: 3 }, RANGED, { when, label: "Attunement" })),
          gun({}, [{ name: "thrown", value: "10" }], "axe"),
          gun({ range: 0 }, [{ name: "thrown", value: "10" }], "blade"),
        ],
        { inventory: [entry("blade-1", wielded)] },
      ).get("blade-1");
    const { notes, modes } = at(PLAY);
    expect(notes).toEqual([expect.stringContaining("Attunement")]);
    expect(
      modes.map((m) => [
        m.kind,
        m.notes.map((n) => [n.text, n.condition !== undefined]),
      ]),
    ).toEqual([
      ["melee", [[notes[0], false]]],
      ["thrown", [[notes[0], true]]],
    ]);
  });
});
