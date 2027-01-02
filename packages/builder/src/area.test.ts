import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { statOf } from "../test/fixtures/activate.ts";
import {
  aiming,
  areaOf,
  BURST,
  CONE,
  grenade,
  launcher,
} from "../test/fixtures/area.ts";
import {
  choose,
  feat,
  grantFixed,
  modifier,
  PASSIVE,
} from "../test/fixtures/build.ts";
import { bulk } from "../test/fixtures/bulk.ts";
import { slot } from "../test/fixtures/gear.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import {
  blade,
  claw,
  change,
  COLD,
  FIRE,
  gun,
  lines,
  nameOf,
} from "../test/fixtures/strikes.ts";
import type { Granted } from "./types.ts";

const wielded = { state: "wielded" } as const;
const carried = { state: "carried" } as const;
const worn = { state: "worn" } as const;
const UNCOMMON = { rarity: "RARITY_UNCOMMON" };

type Inventory = CharacterFile["inventory"];

const idOf = ({ id }: JsonObject): string => (typeof id === "string" ? id : "");

/** The character wielding one of each weapon, with effects of a background and of an uncommon feat. */
const wield = (
  weapons: readonly JsonObject[],
  effects: readonly JsonObject[] = [],
  inventory?: Inventory,
  doubtful: JsonObject[] = [],
) =>
  aiming([...weapons, feat("feat.rare", "GENERAL", {}, doubtful, UNCOMMON)], {
    background: effects,
    feats: doubtful.length === 0 ? [] : ["feat.rare"],
    hands: 100,
    inventory:
      inventory ??
      weapons.map((w) => entry(`${idOf(w).slice("item.".length)}-1`, wielded)),
  });

const cone = (weapon: JsonObject = {}, more = {}) =>
  gun("gun", { area: CONE, ...weapon }, more);
/** The notes of the sheet about launchers. */
const launcherNotes = (b: ReturnType<typeof wield>): readonly Granted[] =>
  b.sheet.notes.filter((n) => n.source === "item.launcher");

const areas = (b: ReturnType<typeof wield>) => b.sheet.areaAttacks.map(areaOf);
const only = (b: ReturnType<typeof wield>) => {
  const [a, ...rest] = b.sheet.areaAttacks;
  if (a === undefined || rest.length > 0)
    throw new Error(`${String(b.sheet.areaAttacks.length)} area attacks`);
  return a;
};
const dcOf = (b: ReturnType<typeof wield>) => only(b).dc?.total;
const damageOf = (a: ReturnType<typeof only>) =>
  a.damage && [
    a.damage.dice,
    a.damage.die,
    a.damage.typeId,
    a.damage.bonus.total,
    a.damage.extra.length,
  ];
const errors = (b: ReturnType<typeof wield>) =>
  b.problems
    .filter((p) => p.kind === "data" && !p.message.includes('("reference")'))
    .map((p) => `${p.entityId ?? ""}: ${p.message}`);

const mode = (id: string, more: JsonObject = {}): JsonObject => ({
  id,
  label: id.toUpperCase(),
  ...more,
});
const added = (
  area: JsonObject,
  items: JsonObject = { weapon: [{}] },
  extra: JsonObject = {},
) => change("add", { area }, items, { label: "Wide shot", ...extra });
const condition = {
  term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "angry" },
};
const NEVER = {
  compare: {
    lhs: { ref: { kind: "REF_KIND_LEVEL" } },
    op: "COMPARE_OP_GE",
    rhs: { constant: 20 },
  },
};
/** An error with one weapon die, and situational without an attack. */
const ERROR = {
  op: {
    operator: "OPERATOR_DIV_FLOOR",
    args: [
      { constant: 1 },
      {
        op: {
          operator: "OPERATOR_ADD",
          args: [{ ref: { kind: "REF_KIND_WEAPON_DICE" } }, { constant: -1 }],
        },
      },
    ],
  },
};

describe("which area attacks there are", () => {
  it("[BUILD-043] a cone weapon has one against the class DC and no Strike", () => {
    const b = wield([cone()]);
    expect(errors(b)).toEqual([]);
    expect(statOf(b, "class-dc").total).toBe(17);
    expect(b.sheet.strikes).toEqual([]);
    expect(only(b)).toMatchObject({
      item: "gun-1",
      itemId: "item.gun",
      action: "area",
      actions: 2,
      save: "reflex",
      shape: "cone",
      size: 60,
      traits: [],
      unverified: false,
      notes: [],
      dc: {
        id: "area-dc",
        total: 17,
        base: [
          { label: "base", value: 10 },
          { label: "strength", value: 4 },
          { label: "trained", value: 3, source: "feat.aim" },
        ],
        modifiers: [],
      },
    });
    expect(damageOf(only(b))).toEqual([1, 6, FIRE, 0, 0]);
    for (const key of ["with", "from", "modeId", "range"])
      expect(only(b)).not.toHaveProperty(key);
  });

  it("[BUILD-043] an effect that allows a Strike leaves the area attack beside it", () => {
    const b = wield([cone()], [change("c", { allowAreaStrike: true })]);
    expect(areas(b)).toEqual(["gun-1 area cone 60"]);
    expect(b.sheet.strikes.map(nameOf)).toEqual(["gun-1 ranged"]);
  });

  it("[BUILD-043] an automatic weapon has a cone of half its range beside its Strike", () => {
    const auto = (weapon = {}, ...effects: JsonObject[]) =>
      wield([gun("gun", weapon, { traits: ["automatic"] })], effects);
    const b = auto();
    expect(areas(b)).toEqual(["gun-1 auto cone 30"]);
    expect(only(b)).toMatchObject({ actions: 2, save: "reflex" });
    expect(dcOf(b)).toBe(17);
    expect(b.sheet.strikes.map(nameOf)).toEqual(["gun-1 ranged"]);
    expect(areas(auto({}, change("c", { fullRangeAutoFire: true })))).toEqual([
      "gun-1 auto cone 60",
    ]);
    expect(areas(auto({ range: 25 }))).toEqual(["gun-1 auto cone 12"]);
  });

  it("[BUILD-043] automatic gives nothing without a range, on a thrown Strike or beside an area of its own", () => {
    const traits = ["automatic"];
    expect(areas(wield([blade("blade", {}, { traits })]))).toEqual([]);
    expect(
      areas(
        wield([blade("blade", {}, { traits: ["automatic", "thrown:20"] })]),
      ),
    ).toEqual([]);
    expect(areas(wield([cone({}, { traits })]))).toEqual([
      "gun-1 area cone 60",
    ]);
  });

  it("[BUILD-043] an area mode and a Strike mode give one of each with their own ranges", () => {
    const b = wield([
      gun("gun", {
        modes: [mode("a", { area: CONE, range: 30 }), mode("b", { range: 90 })],
      }),
    ]);
    expect(areas(b)).toEqual(["gun-1 a area cone 30"]);
    expect(only(b).name).toContain("(A)");
    expect(b.sheet.strikes.map((s) => [s.modeId, s.rangeIncrement])).toEqual([
      ["b", 90],
    ]);
  });

  it("[BUILD-043] areas come in the order of the items and the modes, an added one after the mode's own", () => {
    const b = wield(
      [
        gun("gun", {
          modes: [
            mode("b", { area: { ...BURST, size: 5 } }),
            mode("a", { traits: [{ name: "automatic" }] }),
          ],
        }),
      ],
      [added({ shape: "AREA_SHAPE_LINE" })],
      [entry("gun-2", wielded), entry("gun-1", wielded)],
    );
    const each = (item: string) => [
      `${item} b area burst 5 60`,
      `${item} b area line 60`,
      `${item} a auto cone 30`,
      `${item} a area line 60`,
    ];
    const got = areas(b);
    expect(got).toHaveLength(8);
    const firstItem = got[0]?.split(" ")[0] ?? "";
    expect(got).toEqual([
      ...each(firstItem),
      ...each(firstItem === "gun-1" ? "gun-2" : "gun-1"),
    ]);
    const other = wield(
      [
        gun("gun", {
          modes: [
            mode("b", { area: { ...BURST, size: 5 } }),
            mode("a", { traits: [{ name: "automatic" }] }),
          ],
        }),
      ],
      [added({ shape: "AREA_SHAPE_LINE" })],
      [entry("gun-1", wielded), entry("gun-2", wielded)],
    );
    expect(areas(other).toSorted()).toEqual(got.toSorted());
  });

  it("[BUILD-043] a weapon that can be swung and thrown has its area once", () => {
    const thrown = { traits: ["thrown:20"] };
    const allow = [change("allow", { allowAreaStrike: true })];
    const weapons = [
      blade("blade", { area: BURST }, thrown),
      launcher("club", { range: 0, launches: {} }, thrown),
      grenade("shell", { range: 0 }, thrown),
    ];
    const expected = [
      "blade-1 area burst 10",
      "club-1 shell-1 area burst 10",
      "shell-1 area burst 10",
    ];
    expect(areas(wield(weapons))).toEqual(expected);
    expect(areas(wield(weapons, allow))).toEqual(expected);
  });

  it("[BUILD-043] a launcher that is only thrown fires, in each of its modes", () => {
    const at = (weapon: JsonObject) =>
      areas(
        wield(
          [launcher("tube", weapon, { traits: ["thrown:20"] }), grenade()],
          [],
          [entry("tube-1", wielded), entry("grenade-1", carried)],
        ),
      );
    expect(at({})).toEqual(["tube-1 grenade-1 area burst 10 120"]);
    const modes = [mode("a", { range: 0 }), mode("b")];
    expect(at({ modes })).toEqual([
      "tube-1 grenade-1 a area burst 10",
      "tube-1 grenade-1 b area burst 10 120",
    ]);
  });

  it("[BUILD-043] a weapon that can't attack now has none", () => {
    expect(areas(wield([cone()], [], [entry("gun-1", carried)]))).toEqual([]);
  });

  it("[BUILD-043] what only play decides is a note, and a false condition removes the attack", () => {
    const at = (when: JsonObject) =>
      wield(
        [cone()],
        [change("c", { strikeWhen: when })],
      ).sheet.areaAttacks.map((a) => a.notes);
    expect(at(condition)).toEqual([
      ["Only play decides whether you can make this attack."],
    ]);
    expect(at(NEVER)).toEqual([]);
  });

  it("[BUILD-043] only wielding a Large weapon gives the note, and only to a Small or Medium character", () => {
    const at = (size: string) =>
      only(
        wield(
          [cone()],
          [{ id: "size", activation: PASSIVE, setSize: { size } }],
          [entry("gun-1", { ...wielded, size: "large" })],
        ),
      ).notes.length;
    expect(["SIZE_SMALL", "SIZE_MEDIUM", "SIZE_LARGE"].map(at)).toEqual([
      1, 1, 0,
    ]);
    const harness = entity("item.harness", {
      item: { slots: [{ id: "m", kind: "SLOT_KIND_WEAPON_MOUNT" }] },
    });
    const mounted = wield(
      [harness, cone()],
      [],
      [
        entry("harness-1", worn),
        entry("gun-1", { in: "harness-1", slot: "m", size: "large" }),
      ],
    );
    expect(only(mounted).notes).toEqual([]);
    const natural = claw("claw", { area: BURST });
    const b = wield(
      [natural],
      [],
      [entry("claw-1", { ...wielded, size: "large" })],
    );
    const { notes } = only(b);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("works like a free-hand weapon");
  });

  it("[BUILD-043] an attack has the weapon's name", () => {
    const named = cone({}, { rest: { name: "Test cannon" } });
    expect(only(wield([named])).name).toBe("Test cannon");
  });

  it("[BUILD-043] the notes of the item and of a Large weapon stay on the attack", () => {
    const b = wield(
      [cone()],
      [change("c", { dice: 3 }, undefined, { when: condition, label: "Boom" })],
      [entry("gun-1", { ...wielded, size: "large" })],
    );
    const { notes } = only(b);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain("Boom");
    expect(notes[1]).toBe("Wielding this Large weapon makes you clumsy 1.");
    const small = wield([cone()], [], [entry("gun-1", wielded)]);
    expect(only(small).notes).toEqual([]);
  });
});

describe("the DC", () => {
  const areaDc = (value: number, selector: JsonObject = {}, extra = {}) => ({
    id: "dc",
    activation: PASSIVE,
    modifier: {
      selector: { target: "SELECTOR_TARGET_AREA_DC", ...selector },
      bonusType: "BONUS_TYPE_UNTYPED",
      value: { constant: value },
    },
    ...extra,
  });

  it("[BUILD-043] a key or a weapon narrows only a selector of area DCs", () => {
    breaksRule("selector.weapon_target");
    const at = (target: string, narrow: JsonObject) =>
      dcOf(
        wield(
          [cone()],
          [areaDc(1, { target: `SELECTOR_TARGET_${target}`, ...narrow })],
        ),
      );
    for (const narrow of [
      { key: "item.other" },
      { weapon: { range: "WEAPON_RANGE_MELEE" } },
    ]) {
      expect(at("AREA_DC", narrow)).toBe(17);
      expect(at("CLASS_DC", narrow)).toBe(18);
      expect(at("ALL_CHECKS_AND_DCS", narrow)).toBe(18);
    }
  });

  it("[BUILD-043] modifiers on area DCs, the class DC and all checks and DCs add up", () => {
    const b = wield(
      [cone()],
      [
        areaDc(1),
        modifier("class", "CLASS_DC", 2),
        modifier("all", "ALL_CHECKS_AND_DCS", 4),
        modifier("checks", "ALL_CHECKS", 8),
        modifier("attack", "STRIKE_ATTACK", 16),
      ],
    );
    const { dc } = only(b);
    expect(dc?.total).toBe(24);
    expect(dc?.modifiers.map((m) => m.effectId).toSorted()).toEqual([
      "all",
      "class",
      "dc",
    ]);
  });

  it("[BUILD-043] an area DC modifier reaches the weapons its match or key selects", () => {
    const sweep = cone({}, { traits: ["sweep"] });
    const match = { weapon: { traits: [{ name: "sweep" }] } };
    expect(dcOf(wield([sweep], [areaDc(1, match)]))).toBe(18);
    expect(dcOf(wield([cone()], [areaDc(1, match)]))).toBe(17);
    expect(dcOf(wield([cone()], [areaDc(1, { key: "item.gun" })]))).toBe(18);
    expect(dcOf(wield([cone()], [areaDc(1, { key: "item.other" })]))).toBe(17);
  });

  it("[BUILD-043] an upgrade's area DC modifier reaches only the weapon it is installed in", () => {
    const scope = entity("item.scope", {
      item: { installsInto: ["SLOT_KIND_UPGRADE"] },
      effects: [areaDc(1, { weapon: { host: true } })],
    });
    const host = cone(
      {},
      { body: { slots: [{ id: "u", kind: "SLOT_KIND_UPGRADE" }] } },
    );
    const b = wield(
      [host, scope],
      [],
      [
        entry("gun-1", wielded),
        entry("gun-2", wielded),
        entry("scope-1", { in: "gun-1", slot: "u" }),
      ],
    );
    expect(b.sheet.areaAttacks.map((a) => [a.item, a.dc?.total])).toEqual([
      ["gun-1", 18],
      ["gun-2", 17],
    ]);
  });

  const UPGRADES = { id: "up", kind: "SLOT_KIND_UPGRADE" };
  const chip = (weapon: JsonObject) =>
    entity("item.chip", {
      item: { installsInto: ["SLOT_KIND_UPGRADE"] },
      effects: [areaDc(1, { weapon })],
    });

  it("[BUILD-043] an upgrade's modifier reaches what the gear it is installed in lends its upgrades to", () => {
    const at = (
      weapon: JsonObject,
      lends: JsonObject = { categories: ["WEAPON_CATEGORY_UNARMED"] },
      invested?: boolean,
    ) =>
      wield(
        [
          entity("item.wraps", {
            item: { slots: [UPGRADES], upgradesApplyTo: [lends] },
            ...(invested === undefined
              ? {}
              : { traits: [{ name: "invested" }] }),
          }),
          chip(weapon),
          claw("claw", { area: BURST, groupId: "weapon-group.axe" }),
          cone(),
        ],
        [],
        [
          entry("gun-1", wielded),
          entry("claw-1", worn),
          entry("wraps-1", {
            ...worn,
            ...(invested === undefined ? {} : { invested }),
          }),
          entry("chip-1", { in: "wraps-1", slot: "up" }),
        ],
      ).sheet.areaAttacks.map((a) => [a.item, a.dc?.total]);
    const dcs = (gunDc: number, clawDc: number) => [
      ["gun-1", gunDc],
      ["claw-1", clawDc],
    ];
    expect(at({ host: true })).toEqual(dcs(17, 18));
    expect(at({ host: true }, undefined, true)).toEqual(dcs(17, 18));
    expect(at({ host: true }, undefined, false)).toEqual(dcs(17, 17));
    expect(at({})).toEqual(dcs(18, 17));
    const brawling = { host: true, groupIds: ["weapon-group.brawling"] };
    expect(at(brawling)).toEqual(dcs(17, 18));
    const guns = { categories: ["WEAPON_CATEGORY_SIMPLE"] };
    const beam = { host: true, groupIds: ["weapon-group.beam"] };
    expect(at(beam, guns)).toEqual(dcs(18, 17));
    expect(at(brawling, guns)).toEqual(dcs(17, 17));
  });

  it("[BUILD-043] an upgrade in an unarmed attack that lends to itself sees it as it is", () => {
    const at = (groupId: string) =>
      dcOf(
        wield(
          [
            claw(
              "claw",
              { area: BURST, groupId: "weapon-group.axe" },
              {
                body: {
                  slots: [UPGRADES],
                  upgradesApplyTo: [
                    { categories: ["WEAPON_CATEGORY_UNARMED"] },
                  ],
                },
              },
            ),
            chip({ host: true, includeUnarmed: true, groupIds: [groupId] }),
          ],
          [],
          [
            entry("claw-1", worn),
            entry("chip-1", { in: "claw-1", slot: "up" }),
          ],
        ),
      );
    expect(at("weapon-group.axe")).toBe(18);
    expect(at("weapon-group.brawling")).toBe(17);
  });

  it("[BUILD-043] a match by a choice reaches the picked weapon, and a key the base item too", () => {
    const b = aiming([cone(), gun("other", { area: CONE })], {
      background: [
        choose("pick", "ITEM"),
        areaDc(1, { weapon: { fromChoice: "pick" } }),
      ],
      choices: [
        { slot: "background.fixture/pick", level: 1, picks: ["item.gun"] },
      ],
      inventory: [entry("gun-1", wielded), entry("other-1", wielded)],
      hands: 4,
    });
    expect(b.sheet.areaAttacks.map((a) => a.dc?.total)).toEqual([18, 17]);
    const special = gun(
      "special",
      { area: CONE },
      { body: { baseItemId: "item.gun" } },
    );
    expect(
      dcOf(
        wield(
          [gun(), special],
          [areaDc(1, { key: "item.gun" })],
          [entry("special-1", wielded)],
        ),
      ),
    ).toBe(18);
  });

  it("[BUILD-043] a note on area DCs is on the DC", () => {
    const note = {
      id: "n",
      activation: PASSIVE,
      note: {
        text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Push the foe." },
        selector: { target: "SELECTOR_TARGET_AREA_DC" },
      },
    };
    expect(only(wield([cone()], [note])).dc?.notes).toHaveLength(1);
  });

  it("[BUILD-043] a modifier and its condition read the hands from before their own entity", () => {
    const HANDS = { ref: { kind: "REF_KIND_HANDS" } };
    const reads = (effect: JsonObject) =>
      only(
        aiming(
          [
            cone(),
            feat("feat.arms", "GENERAL", {}, [
              { id: "arms", activation: PASSIVE, grantHands: { add: 2 } },
            ]),
          ],
          {
            background: [effect],
            feats: ["feat.arms"],
            inventory: [entry("gun-1", wielded)],
          },
        ),
      ).dc?.total;
    const valued = areaDc(0);
    expect(
      reads({ ...valued, modifier: { ...valued.modifier, value: HANDS } }),
    ).toBe(19);
    const fourHands = {
      compare: { lhs: HANDS, op: "COMPARE_OP_GE", rhs: { constant: 4 } },
    };
    expect(reads(areaDc(1, {}, { when: fourHands }))).toBe(17);
  });

  it("[BUILD-043] a value reads the weapon's dice", () => {
    const m = areaDc(0);
    const value = { ref: { kind: "REF_KIND_WEAPON_DICE" } };
    const b = wield(
      [cone({ damage: { dice: 3, die: 6, damageTypeId: FIRE } })],
      [{ ...m, modifier: { ...m.modifier, value } }],
    );
    expect(dcOf(b)).toBe(20);
  });

  it("[BUILD-043] a condition of a modifier is judged with the attack", () => {
    const when = (groupId: string) =>
      areaDc(
        1,
        {},
        {
          when: { term: { kind: "TERM_KIND_WEAPON_GROUP", value: groupId } },
        },
      );
    const one = (id: string) => only(wield([cone()], [when(id)])).dc;
    expect(one("weapon-group.beam")?.total).toBe(18);
    expect(one("weapon-group.axe")?.modifiers).toEqual([]);
  });

  it("[BUILD-043] each entity whose modifier fails has a problem of its own", () => {
    const m = areaDc(1);
    const bad = { ...m, modifier: { ...m.modifier, value: ERROR } };
    const b = wield([cone()], [bad], undefined, [bad]);
    expect(errors(b)).toHaveLength(2);
  });

  it("[BUILD-043] a modifier that only the attack makes fail is one problem and adds nothing", () => {
    const bad = {
      ...areaDc(1),
      modifier: {
        selector: { target: "SELECTOR_TARGET_AREA_DC" },
        bonusType: "BONUS_TYPE_UNTYPED",
        value: ERROR,
      },
    };
    const b = wield(
      [cone()],
      [bad],
      [entry("gun-1", wielded), entry("gun-2", wielded)],
    );
    expect(errors(b)).toHaveLength(1);
    expect(b.sheet.areaAttacks.map((a) => a.dc?.total)).toEqual([17, 17]);
  });

  it("[BUILD-043] tracking is an item bonus", () => {
    const tracked = cone({}, { traits: ["tracking:2"] });
    const item = areaDc(
      1,
      {},
      {
        modifier: {
          selector: { target: "SELECTOR_TARGET_AREA_DC" },
          bonusType: "BONUS_TYPE_ITEM",
          value: { constant: 1 },
        },
      },
    );
    const { dc } = only(wield([tracked], [item]));
    expect(dc?.total).toBe(19);
    expect(dc && lines(dc).toSorted()).toEqual([
      "dc 1 suppressed",
      "item:tracking 2 applied",
    ]);
    expect(dc?.modifiers.find((m) => m.value === 2)).toMatchObject({
      bonusType: "item",
      source: "item.gun",
    });
  });

  it("[BUILD-043] a shoddy weapon lowers it by 2", () => {
    const b = wield(
      [cone()],
      [],
      [entry("gun-1", { ...wielded, shoddy: true })],
    );
    expect(dcOf(b)).toBe(15);
    expect(lines(only(b).dc ?? statOf(b, "class-dc"))).toEqual([
      "item:shoddy -2 applied",
    ]);
  });

  it("[BUILD-043] an area names its own save, and one without a save has no DC", () => {
    const at = (save: string) =>
      only(wield([cone({ area: { ...CONE, save: `AREA_SAVE_${save}` } })]));
    expect(["REFLEX", "FORTITUDE", "WILL"].map((s) => at(s).save)).toEqual([
      "reflex",
      "fortitude",
      "will",
    ]);
    expect(at("WILL").dc?.total).toBe(17);
    expect(at("NONE")).not.toHaveProperty("save");
    expect(at("NONE")).not.toHaveProperty("dc");
  });

  it("[BUILD-043] a training that an item gives counts", () => {
    const master = entity("item.badge", {
      item: {},
      effects: [
        {
          id: "train",
          activation: "ACTIVATION_WHILE_EQUIPPED",
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_CLASS_DC" },
            rank: "PROFICIENCY_RANK_EXPERT",
          },
        },
      ],
    });
    const b = wield(
      [cone(), master],
      [],
      [entry("gun-1", wielded), entry("badge-1", worn)],
    );
    expect(statOf(b, "class-dc").total).toBe(19);
    expect(dcOf(b)).toBe(19);
  });
});

describe("shape, size and range", () => {
  const areaOfGun = (area: JsonObject) => areas(wield([cone({ area })]));

  it("[BUILD-043] a cone or line without a size is as long as the range increment and has no range", () => {
    expect(areaOfGun(CONE)).toEqual(["gun-1 area cone 60"]);
    expect(areaOfGun({ shape: "AREA_SHAPE_LINE" })).toEqual([
      "gun-1 area line 60",
    ]);
    expect(areaOfGun({ ...CONE, size: 15 })).toEqual(["gun-1 area cone 15"]);
  });

  it("[BUILD-043] a burst has the range increment and the actions its area names", () => {
    const { actions, range, size, shape } = only(
      wield([cone({ area: { ...BURST, actions: 3 } })]),
    );
    expect([actions, range, size, shape]).toEqual([3, 60, 10, "burst"]);
  });

  it("[BUILD-043] the size from reach is the trait's value, 10 without one and 5 without the trait", () => {
    const sweep = (...traits: string[]) =>
      areas(
        wield(
          [blade("blade", {}, { traits })],
          [added({ shape: "AREA_SHAPE_BURST", sizeFromReach: true })],
        ),
      );
    expect(sweep("reach:15")).toEqual(["blade-1 area burst 15"]);
    expect(sweep("reach")).toEqual(["blade-1 area burst 10"]);
    expect(sweep()).toEqual(["blade-1 area burst 5"]);
  });

  it("[BUILD-043] a burst without a size doesn't take the range increment", () => {
    breaksRule("area_stats.burst_size");
    const b = wield([gun("gun", { area: { shape: "AREA_SHAPE_BURST" } })]);
    expect(areas(b)).toEqual([]);
    expect(errors(b)).toHaveLength(1);
  });

  it("[BUILD-043] an item's own area without any size is one problem of each item and no attack", () => {
    const own = { modes: [mode("a", { area: CONE }), mode("b")], area: CONE };
    const b = wield(
      [blade("blade", own), blade("whip", own)],
      [],
      [
        entry("blade-1", wielded),
        entry("blade-2", wielded),
        entry("whip-1", wielded),
      ],
    );
    expect(areas(b)).toEqual([]);
    expect(errors(b)).toEqual([
      expect.stringContaining("item.blade: "),
      expect.stringContaining("item.whip: "),
    ]);
  });

  it("[BUILD-043] an added area without any size is one problem of its effect, whatever it reaches", () => {
    const b = wield(
      [
        blade("blade", { modes: [mode("a"), mode("b")] }),
        blade("whip"),
        gun(),
        launcher("tube", { range: 0 }),
        grenade(),
      ],
      [added(CONE)],
      [
        entry("blade-1", wielded),
        entry("blade-2", wielded),
        entry("whip-1", wielded),
        entry("gun-1", wielded),
        entry("tube-1", wielded),
        entry("grenade-1", carried),
      ],
    );
    expect(areas(b)).toEqual([
      "gun-1 area cone 60",
      "tube-1 grenade-1 area burst 10",
    ]);
    expect(b.sheet.strikes).toHaveLength(6);
    expect(errors(b)).toEqual([
      expect.stringMatching(/^background\.fixture: .*Wide shot/),
    ]);
    expect(b.problems.flatMap((p) => p.part ?? [])).toEqual(["area"]);
  });

  it("[BUILD-043] two effects that add an area without any size are two problems", () => {
    const twice = [added(CONE), { ...added(CONE), id: "more", label: "Fan" }];
    const b = wield([blade()], twice);
    expect(errors(b)).toEqual([
      expect.stringContaining("Wide shot"),
      expect.stringContaining("Fan"),
    ]);
    // An item with the same fault of its own is a third.
    const own = gun("gun", { area: CONE, range: 0 });
    expect(errors(wield([blade(), own], twice))).toHaveLength(3);
  });
});

describe("the damage", () => {
  it("[BUILD-043] a melee weapon with an added burst adds no Strength", () => {
    const b = wield(
      [blade()],
      [
        added({ shape: "AREA_SHAPE_BURST", sizeFromReach: true }),
        modifier("damage", "STRIKE_DAMAGE", 3),
      ],
    );
    expect(b.sheet.strikes[0]?.damage.bonus.total).toBe(7);
    expect(only(b).from).toBe("Wide shot");
    expect(damageOf(only(b))).toEqual([1, 6, FIRE, 0, 0]);
    expect(only(b).damage?.bonus).toMatchObject({
      id: "area-damage",
      base: [],
      modifiers: [],
    });
  });

  it("[BUILD-043] an added burst takes the damage of each mode, not that of the thrown Strike", () => {
    const b = wield(
      [
        blade("blade", {
          modes: [
            mode("stab", {
              damage: { dice: 1, die: 8, damageTypeId: COLD },
              traits: [{ name: "thrown", value: "20" }],
            }),
            mode("hum", { damage: { dice: 2, die: 4, damageTypeId: FIRE } }),
          ],
        }),
      ],
      [
        added({ shape: "AREA_SHAPE_BURST", sizeFromReach: true }),
        change(
          "flung",
          { extraDamage: [{ dice: 1, die: 4 }] },
          { weapon: [{ range: "WEAPON_RANGE_RANGED" }] },
        ),
      ],
    );
    expect(b.sheet.strikes.map(nameOf)).toEqual([
      "blade-1 stab melee",
      "blade-1 stab thrown",
      "blade-1 hum melee",
    ]);
    expect(b.sheet.strikes[1]?.damage.extra).toHaveLength(1);
    expect(areas(b)).toEqual([
      "blade-1 stab area burst 5",
      "blade-1 hum area burst 5",
    ]);
    expect(b.sheet.areaAttacks.map(damageOf)).toEqual([
      [1, 8, COLD, 0, 0],
      [2, 4, FIRE, 0, 0],
    ]);
  });

  it("[BUILD-043] kickback adds 1, and the dice that an upgrade adds count", () => {
    const b = wield(
      [cone({}, { traits: ["kickback"] })],
      [change("c", { extraDamage: [{ dice: 1, die: 4, damageTypeId: COLD }] })],
    );
    const { damage } = only(b);
    expect(damage?.bonus.total).toBe(1);
    expect(damage && lines(damage.bonus)).toEqual(["item:kickback 1 applied"]);
    expect(damage?.extra).toMatchObject([
      { dice: 1, die: 4, typeId: COLD, source: "background.fixture" },
    ]);
  });

  it("[BUILD-043] an attack that deals none has no damage, and one with only added dice has those", () => {
    const smoke = cone({ damage: null }, { traits: ["kickback"] });
    expect(only(wield([smoke]))).not.toHaveProperty("damage");
    const b = wield(
      [smoke],
      [change("c", { extraDamage: [{ dice: 1, die: 4, damageTypeId: COLD }] })],
    );
    expect(damageOf(only(b))).toEqual([0, 0, "", 0, 1]);
  });

  it("[BUILD-043] added damage that fails is one problem", () => {
    const bad = change("c", {
      extraDamage: [
        {
          value: ERROR,
        },
      ],
    });
    const b = wield([cone()], [bad]);
    expect(errors(b)).toHaveLength(1);
    expect(only(b).damage?.extra).toEqual([]);
  });
});

describe("what depends on the action", () => {
  const area = { term: { kind: "TERM_KIND_ACTION_TRAIT", value: "area" } };
  const d4 = { extraDamage: [{ dice: 1, die: 4 }] };
  const dice = (damage?: { extra: readonly { die: number }[] }) =>
    damage?.extra.map((e) => e.die);

  // Rules: Starfinder Player Core › Classes › Operative › Class Features › Sharpshooter › Aim
  it("[BUILD-020][BUILD-043] damage for Strikes only isn't on Auto-Fire, and a module's is on both", () => {
    const machineGun = gun(
      "gun",
      {
        category: "WEAPON_CATEGORY_MARTIAL",
        range: 40,
        damage: { dice: 1, die: 8, damageTypeId: "damage-type.piercing" },
      },
      { traits: ["analog", "automatic"] },
    );
    const b = wield(
      [machineGun],
      [
        change("aim", d4, undefined, { when: { not: area } }),
        change("module", { extraDamage: [{ dice: 1, die: 6 }] }),
      ],
    );
    expect(b.sheet.strikes.map((s) => dice(s.damage))).toEqual([[4, 6]]);
    expect(b.sheet.areaAttacks.map((a) => [a.action, dice(a.damage)])).toEqual([
      ["auto", [6]],
    ]);
  });

  it("[BUILD-020][BUILD-043] an area attack meets a condition on the area trait, on its DC and damage", () => {
    const at = (when: JsonObject) => {
      const a = only(
        wield(
          [cone()],
          [
            modifier("dc", "AREA_DC", 1, { when }),
            change("more", d4, undefined, { when }),
          ],
        ),
      );
      return [a.dc?.total, a.damage?.extra.map((e) => e.situational)];
    };
    expect(at(area)).toEqual([18, [false]]);
    expect(at({ not: area })).toEqual([17, []]);
    expect(
      at({ term: { kind: "TERM_KIND_ACTION_TRAIT", value: "attack" } }),
    ).toEqual([17, [true]]);
  });

  it("[BUILD-020][BUILD-043] firing a launched grenade is an area action", () => {
    const at = (when: JsonObject) => {
      const a = only(
        wield(
          [launcher(), grenade()],
          [
            modifier("dc", "AREA_DC", 1, { when }),
            change("more", d4, { itemIds: ["item.grenade"] }, { when }),
            change(
              "limit",
              { strikeWhen: when },
              { itemIds: ["item.grenade"] },
            ),
          ],
          [entry("launcher-1", wielded), entry("grenade-1", worn)],
        ),
      );
      return [a.dc?.total, dice(a.damage), a.notes];
    };
    expect(at(area)).toEqual([18, [4], []]);
    expect(() => at({ not: area })).toThrow("0 area attacks");
  });
});

describe("launchers", () => {
  const armory = [
    launcher(),
    grenade(),
    grenade("gas", {
      area: { ...BURST, size: 20, actions: 1, save: "AREA_SAVE_FORTITUDE" },
      damage: { dice: 1, die: 4, damageTypeId: COLD },
    }),
  ];
  const held: Inventory = [
    entry("launcher-1", wielded),
    entry("grenade-1", worn),
    entry("gas-1", carried),
  ];
  const fire = (
    effects: readonly JsonObject[] = [],
    inventory: Inventory = held,
    weapons = armory,
    doubtful: JsonObject[] = [],
  ) => wield(weapons, effects, inventory, doubtful);

  it("[BUILD-043] each owned grenade gives one attack with the launcher's range and actions", () => {
    const b = fire();
    expect(areas(b)).toEqual([
      "launcher-1 grenade-1 area burst 10 120",
      "launcher-1 gas-1 area burst 20 120",
    ]);
    expect(b.sheet.strikes).toEqual([]);
    expect(
      b.sheet.areaAttacks.map((a) => [a.save, a.actions, damageOf(a)]),
    ).toEqual([
      ["reflex", 2, [2, 8, FIRE, 0, 0]],
      ["fortitude", 2, [1, 4, COLD, 0, 0]],
    ]);
    expect(b.sheet.areaAttacks[0]).toMatchObject({
      item: "launcher-1",
      itemId: "item.launcher",
      with: "grenade-1",
      traits: ["grenade"],
      dc: { total: 17 },
    });
    expect(b.sheet.areaAttacks[0]?.name).toMatch(/launcher.*: .*grenade/i);
    expect(launcherNotes(b)).toEqual([]);
    const one = [
      launcher("launcher", {
        launches: { items: { traits: [{ name: "grenade" }] }, actions: 1 },
      }),
      grenade(),
    ];
    expect(only(fire([], held.slice(0, 2), one)).actions).toBe(1);
  });

  it("[BUILD-043] an area added to the launcher gives one more for each grenade", () => {
    const toLauncher = { itemIds: ["item.launcher"] };
    const fan = { ...CONE, size: 30, actions: 1, save: "AREA_SAVE_WILL" };
    const b = fire([added(fan, toLauncher)]);
    expect(areas(b)).toEqual([
      "launcher-1 grenade-1 area burst 10 120",
      "launcher-1 grenade-1 area cone 30",
      "launcher-1 gas-1 area burst 20 120",
      "launcher-1 gas-1 area cone 30",
    ]);
    expect(
      b.sheet.areaAttacks.map((a) => [
        a.save,
        a.actions,
        a.from,
        damageOf(a)?.[0],
      ]),
    ).toEqual([
      ["reflex", 2, undefined, 2],
      ["reflex", 2, "Wide shot", 2],
      ["fortitude", 2, undefined, 1],
      ["fortitude", 2, "Wide shot", 1],
    ]);
    expect(areas(fire([added({ ...BURST, size: 5 }, toLauncher)]))).toContain(
      "launcher-1 grenade-1 area burst 5 120",
    );
  });

  it("[BUILD-043] the DC has the notes on area DCs that reach the grenade, each once, but not its modifiers", () => {
    const on = (
      id: string,
      kind: JsonObject,
      weapon?: JsonObject,
      more: JsonObject = {},
    ): JsonObject => ({
      id,
      activation: PASSIVE,
      ...Object.fromEntries(
        Object.entries(kind).map(([name, body]) => [
          name,
          {
            ...(body as JsonObject),
            selector: {
              target: "SELECTOR_TARGET_AREA_DC",
              ...(weapon === undefined ? {} : { weapon }),
            },
          },
        ]),
      ),
      ...more,
    });
    const text = (markdown: string): JsonObject => ({
      note: { text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown } },
    });
    const bonus = {
      modifier: { bonusType: "BONUS_TYPE_STATUS", value: { constant: 1 } },
    };
    const toGrenade = { itemIds: ["item.grenade"] };
    const effects = [
      on("grenade", text("It dazzles."), toGrenade),
      on("launcher", text("It recoils."), { itemIds: ["item.launcher"] }),
      on("all", text("It is loud.")),
      on("bonus", bonus, toGrenade),
    ];
    const fired = fire(effects).sheet.areaAttacks.map(({ dc }) => [
      dc?.total,
      dc?.notes,
    ]);
    expect(fired).toEqual([
      [17, ["It recoils.", "It is loud.", "It dazzles."]],
      [17, ["It recoils.", "It is loud."]],
    ]);
  });

  it("[BUILD-043] of the notes on DCs, only those on area DCs are read with the grenade", () => {
    const thrown = { term: { kind: "TERM_KIND_ITEM_TRAIT", value: "grenade" } };
    const note = (target: string, text: string, when: JsonObject) => ({
      id: text.toLowerCase().replaceAll(/[ _]/g, "-"),
      activation: PASSIVE,
      when,
      note: {
        selector: { target: `SELECTOR_TARGET_${target}` },
        text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: text },
      },
    });
    const both = (target: string) => [
      note(target, `${target} yes`, thrown),
      note(target, `${target} no`, { not: thrown }),
    ];
    const notes = (target: string) =>
      fire(both(target), held.slice(0, 2)).sheet.areaAttacks.map(
        ({ dc }) => dc?.notes,
      );
    expect(notes("AREA_DC")).toEqual([["AREA_DC no", "AREA_DC yes"]]);
    for (const target of ["CLASS_DC", "ALL_CHECKS_AND_DCS"])
      expect(notes(target)).toEqual([[`${target} no`]]);
  });

  it("[BUILD-031] each grade of a grenade has its own notes, fired or thrown", () => {
    const says = (markdown: string, itemIds: string[]): JsonObject => ({
      id: "save-results",
      activation: PASSIVE,
      note: {
        selector: { target: "SELECTOR_TARGET_AREA_DC", weapon: { itemIds } },
        text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown },
      },
    });
    const graded = (also: string[] = []) => {
      const ids = ["item.grenade", ...also];
      const variants = [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        {
          grade: "ITEM_GRADE_TACTICAL",
          effects: [says("Burns for 2.", ids)],
        },
      ];
      return grenade(
        "grenade",
        {},
        { body: { variants }, rest: { effects: [says("Burns for 1.", ids)] } },
      );
    };
    const two = (how: JsonObject): Inventory => [
      entry("grenade-1", how),
      entry("grenade-2", { ...how, grade: "tactical" }),
    ];
    const notes = (b: ReturnType<typeof wield>) =>
      b.sheet.areaAttacks.map((a) => [a.with ?? a.item, a.dc?.notes]);
    const own = [
      ["grenade-1", ["Burns for 1."]],
      ["grenade-2", ["Burns for 2."]],
    ];
    const weapons = [launcher(), graded()];
    const ready = entry("launcher-1", wielded);
    expect(notes(fire([], [ready, ...two(worn)], weapons))).toEqual(own);
    expect(notes(fire([], two(wielded), weapons))).toEqual(own);
    expect(
      notes(
        fire(
          [],
          [...two(wielded), entry("gas-1", wielded)],
          [graded(["item.gas"]), grenade("gas")],
        ),
      ),
    ).toEqual([...own, ["gas-1", ["Burns for 1.", "Burns for 2."]]]);
  });

  it.each([
    ["weapon", { weapon: { itemIds: ["item.grenade"] } }],
    ["key", { key: "item.grenade" }],
  ])(
    "[BUILD-031] each grade of a grenade has its own DC modifier, by %s",
    (_, selector: JsonObject) => {
      const adds = (value: number): JsonObject => ({
        id: "dc",
        activation: PASSIVE,
        modifier: {
          selector: { target: "SELECTOR_TARGET_AREA_DC", ...selector },
          bonusType: "BONUS_TYPE_UNTYPED",
          value: { constant: value },
        },
      });
      const variants = [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        { grade: "ITEM_GRADE_TACTICAL", effects: [adds(2)] },
      ];
      const b = fire(
        [],
        [
          entry("grenade-1", wielded),
          entry("grenade-2", { ...wielded, grade: "tactical" }),
        ],
        [
          grenade(
            "grenade",
            {},
            { body: { variants }, rest: { effects: [adds(1)] } },
          ),
        ],
      );
      expect(
        b.sheet.areaAttacks.map((a) => [
          a.item,
          a.dc?.modifiers.map((m) => m.value),
        ]),
      ).toEqual([
        ["grenade-1", [1]],
        ["grenade-2", [2]],
      ]);
    },
  );

  it("[BUILD-043] a launcher without a grenade has only a note", () => {
    const none: Inventory = [entry("launcher-1", wielded)];
    const at = (inventory: Inventory) => {
      const b = fire([], inventory);
      expect(b.sheet.strikes).toEqual([]);
      expect(errors(b)).toEqual([]);
      expect(areas(b)).toEqual([]);
      return launcherNotes(b);
    };
    const note = [
      {
        id: expect.stringContaining("has nothing to fire"),
        source: "item.launcher",
        unverified: false,
      },
    ];
    expect(at(none)).toEqual(note);
    expect(at([...none, entry("grenade-1", { state: "elsewhere" })])).toEqual(
      note,
    );
    expect(at([entry("launcher-1", carried)])).toEqual([]);
  });

  it("[BUILD-043] an uncommon launcher's note is unverified, and so are its attacks", () => {
    const rare = launcher("launcher", {}, { rest: UNCOMMON });
    const empty = fire([], [entry("launcher-1", wielded)], [rare]);
    expect(launcherNotes(empty).map((n) => n.unverified)).toEqual([true]);
    const b = fire([], held.slice(0, 2), [rare, grenade()]);
    expect(only(b).unverified).toBe(true);
  });

  it("[BUILD-043] it can't fire a weapon without an area, another launcher or a companion's grenade", () => {
    const any = launcher("launcher", { launches: {} });
    const at = (weapon: JsonObject, id: string, how: JsonObject = carried) => {
      const b = fire(
        [],
        [entry("launcher-1", wielded), entry(id, how)],
        [any, weapon],
      );
      return [areas(b), launcherNotes(b).length];
    };
    const trait = { traits: ["grenade"] };
    expect(at(gun("gun", {}, trait), "gun-1")).toEqual([[], 1]);
    const other = launcher("other", { area: BURST }, trait);
    expect(at(other, "other-1")).toEqual([[], 1]);
    const pet = { state: "worn", in: "companion:pet" };
    expect(at(grenade(), "grenade-1", pet)).toEqual([[], 1]);
    expect(at(grenade(), "grenade-1")[1]).toBe(0);
  });

  it("[BUILD-043] its match reads the levels of the character and of the launcher", () => {
    const at = (match: JsonObject, level: number) =>
      areas(
        fire([], held.slice(0, 2), [
          launcher(
            "launcher",
            { launches: { items: match } },
            { body: { level: 3 } },
          ),
          grenade("grenade", {}, { body: { level } }),
        ]),
      ).length;
    const character = { levelAtMostCharacter: true };
    expect([1, 2].map((l) => at(character, l))).toEqual([1, 0]);
    const host = { levelAtMostHost: true };
    expect([3, 4].map((l) => at(host, l))).toEqual([1, 0]);
  });

  it("[BUILD-043] the note for a Large weapon is the launcher's, and one that both have is there once", () => {
    const at = (l: JsonObject, g: JsonObject) =>
      fire(
        [],
        [
          entry("launcher-1", { ...wielded, ...l }),
          entry("grenade-1", { ...wielded, ...g }),
        ],
      ).sheet.areaAttacks[0]?.notes.length;
    expect(at({ size: "large" }, {})).toBe(1);
    expect(at({}, { size: "large" })).toBe(0);
    const both = change("b", { rangeBonus: 10 }, undefined, {
      when: condition,
      label: "Far",
    });
    expect(only(fire([both], held.slice(0, 2))).notes).toHaveLength(1);
  });

  it("[BUILD-043] it fires only grenades, those that its match takes when it has one", () => {
    // Neither the weapon group nor the trait of a launcher makes a grenade.
    const orb = gun(
      "orb",
      { area: BURST, groupId: "weapon-group.grenade", damage: null },
      { traits: ["grenade-launcher"] },
    );
    const held2: Inventory = [
      entry("launcher-1", wielded),
      entry("grenade-1", carried),
      entry("orb-1", carried),
      entry("gun-1", wielded),
      entry("lamp-1", carried),
      entry("launcher-2", carried),
    ];
    const lamp = gun("lamp", { area: BURST }, { traits: ["grenade"] });
    const all = [launcher(), grenade(), orb, cone(), lamp];
    expect(areas(fire([], held2, all))).toEqual([
      "launcher-1 grenade-1 area burst 10 120",
      "launcher-1 lamp-1 area burst 10 120",
      "gun-1 area cone 60",
    ]);
    const any = [launcher("launcher", { launches: {} }), ...all.slice(1)];
    expect(areas(fire([], held2, any))).toEqual([
      "launcher-1 grenade-1 area burst 10 120",
      "launcher-1 lamp-1 area burst 10 120",
      "gun-1 area cone 60",
    ]);
    const some = launcher("launcher", {
      launches: { items: { itemIds: ["item.orb", "item.gun", "item.lamp"] } },
    });
    expect(areas(fire([], held2, [some, ...all.slice(1)]))).toEqual([
      "launcher-1 lamp-1 area burst 10 120",
      "gun-1 area cone 60",
    ]);
  });

  it("[BUILD-043] it has nothing to fire while the only weapon with an area is no grenade, with a match or without", () => {
    for (const launches of [
      {},
      { items: {} },
      { items: { levelAtMostHost: true } },
    ]) {
      const b = fire(
        [],
        [entry("launcher-1", wielded), entry("gun-1", carried)],
        [launcher("launcher", { launches }), cone()],
      );
      expect(areas(b)).toEqual([]);
      expect(launcherNotes(b)).toHaveLength(1);
    }
  });

  it("[BUILD-043] without a match it takes every mode of a weapon with the trait", () => {
    const two = [
      mode("a", { traits: [{ name: "deadly", value: "d8" }] }),
      mode("b", { area: { ...CONE, size: 15 } }),
    ];
    expect(
      areas(
        fire([], held.slice(0, 2), [
          launcher("launcher", { launches: {} }),
          grenade("grenade", { modes: two }),
        ]),
      ),
    ).toEqual([
      "launcher-1 grenade-1 area burst 10 120",
      "launcher-1 grenade-1 area cone 15",
    ]);
  });

  it("[BUILD-043] without a match a trait that an effect adds or removes counts, unverified when it is", () => {
    const at = (
      traits: string[],
      effects: JsonObject[],
      doubtful: JsonObject[] = [],
    ) =>
      fire(
        effects,
        [entry("launcher-1", wielded), entry("orb-1", carried)],
        [
          launcher("launcher", { launches: {} }),
          gun("orb", { area: BURST }, { traits }),
        ],
        doubtful,
      ).sheet.areaAttacks.map((a) => a.unverified);
    const orb = { itemIds: ["item.orb"] };
    const turn = change("c", { addTraits: [{ name: "grenade" }] }, orb);
    const strip = change("c", { removeTraits: [{ name: "grenade" }] }, orb);
    expect(at([], [])).toEqual([]);
    expect(at([], [turn])).toEqual([false]);
    expect(at([], [], [turn])).toEqual([true]);
    expect(at(["grenade"], [])).toEqual([false]);
    expect(at(["trait.grenade"], [])).toEqual([false]);
    expect(at(["grenade"], [strip])).toEqual([]);
  });

  it("[BUILD-043] each mode of a grenade gives its own attack and an area added to the grenade none", () => {
    const two = grenade("grenade", {
      modes: [
        mode("a", { area: BURST }),
        mode("b", { area: { ...CONE, size: 15 } }),
        mode("c", { area: BURST, when: NEVER }),
        mode("d", { area: { shape: "AREA_SHAPE_LINE", size: 20 } }),
      ],
    });
    const b = fire(
      [added({ ...BURST, size: 40 }, { traits: [{ name: "grenade" }] })],
      held.slice(0, 2),
      [launcher(), two],
    );
    expect(areas(b)).toEqual([
      "launcher-1 grenade-1 area burst 10 120",
      "launcher-1 grenade-1 area cone 15",
      "launcher-1 grenade-1 area line 20",
    ]);
    expect(b.sheet.areaAttacks[0]?.name).toContain("(A)");
  });

  it("[BUILD-043] a grenade without a save and damage has neither when launched or thrown", () => {
    const smoke = grenade("smoke", {
      area: { ...BURST, save: "AREA_SAVE_NONE" },
      damage: null,
    });
    const b = fire(
      [],
      [entry("launcher-1", wielded), entry("smoke-1", wielded)],
      [launcher(), smoke],
    );
    expect(areas(b)).toEqual([
      "launcher-1 smoke-1 area burst 10 120",
      "smoke-1 area burst 10 70",
    ]);
    for (const a of b.sheet.areaAttacks)
      for (const key of ["save", "dc", "damage"])
        expect(a).not.toHaveProperty(key);
  });

  it("[BUILD-043] a tactical grenade uses its variant's damage", () => {
    const weapon = (dice: number) => ({
      category: "WEAPON_CATEGORY_SIMPLE",
      groupId: "weapon-group.beam",
      range: 70,
      area: BURST,
      damage: { dice, die: 8, damageTypeId: FIRE },
    });
    const graded = grenade(
      "grenade",
      {},
      {
        body: {
          weapon: weapon(1),
          variants: [
            { grade: "ITEM_GRADE_COMMERCIAL" },
            { grade: "ITEM_GRADE_TACTICAL", weapon: weapon(3) },
          ],
        },
      },
    );
    const b = fire(
      [],
      [
        entry("launcher-1", wielded),
        entry("grenade-1", { ...carried, grade: "tactical" }),
      ],
      [launcher(), graded],
    );
    expect(damageOf(only(b))).toEqual([3, 8, FIRE, 0, 0]);
  });

  it("[BUILD-043] the tracking is the launcher's and the kickback and added damage the grenade's", () => {
    const b = fire(
      [
        change(
          "g",
          { extraDamage: [{ dice: 1, die: 4 }] },
          { itemIds: ["item.grenade"] },
        ),
        change(
          "l",
          { extraDamage: [{ dice: 3, die: 4 }] },
          { itemIds: ["item.launcher"] },
        ),
      ],
      held.slice(0, 2),
      [
        launcher("launcher", {}, { traits: ["tracking:1", "kickback"] }),
        grenade("grenade", {}, { traits: ["tracking:3"] }),
      ],
    );
    expect(dcOf(b)).toBe(18);
    expect(damageOf(only(b))).toEqual([2, 8, FIRE, 0, 1]);
    expect(only(b).damage?.extra[0]).toMatchObject({ dice: 1, typeId: FIRE });
    const kicking = fire([], held.slice(0, 2), [
      launcher(),
      grenade("grenade", {}, { traits: ["kickback"] }),
    ]);
    expect(only(kicking).damage?.bonus.modifiers[0]?.source).toBe(
      "item.grenade",
    );
  });

  it("[BUILD-043] a shoddy launcher and a shoddy grenade each lower the DC, and not twice", () => {
    const at = (l: boolean, g: boolean) =>
      fire(
        [],
        [
          entry("launcher-1", { ...wielded, shoddy: l }),
          entry("grenade-1", { ...carried, shoddy: g }),
          entry("gas-1", carried),
        ],
      ).sheet.areaAttacks.map((a) => a.dc?.total);
    expect(at(true, false)).toEqual([15, 15]);
    expect(at(false, true)).toEqual([15, 17]);
    expect(at(true, true)).toEqual([15, 15]);
  });

  it("[BUILD-043] an area DC modifier is for the launcher, not the grenade", () => {
    const dc = (key: string) => ({
      id: "dc",
      activation: PASSIVE,
      modifier: {
        selector: { target: "SELECTOR_TARGET_AREA_DC", key },
        bonusType: "BONUS_TYPE_UNTYPED",
        value: { constant: 1 },
      },
    });
    expect(dcOf(fire([dc("item.launcher")], held.slice(0, 2)))).toBe(18);
    expect(dcOf(fire([dc("item.grenade")], held.slice(0, 2)))).toBe(17);
  });

  it("[BUILD-043] the conditions and notes of both apply", () => {
    const on = (item: string, when: JsonObject) =>
      fire(
        [change("c", { strikeWhen: when }, { itemIds: [item] })],
        held.slice(0, 2),
      ).sheet.areaAttacks.map((a) => a.notes.length);
    expect(on("item.grenade", condition)).toEqual([1]);
    expect(on("item.launcher", condition)).toEqual([1]);
    expect(on("item.grenade", NEVER)).toEqual([]);
    const b = fire(
      [
        change(
          "g",
          { dice: 3 },
          { itemIds: ["item.grenade"] },
          { when: condition, label: "Boom" },
        ),
        change(
          "l",
          { rangeBonus: 10 },
          { itemIds: ["item.launcher"] },
          { when: condition, label: "Far" },
        ),
      ],
      held.slice(0, 2),
    );
    expect(only(b).notes).toEqual([
      expect.stringContaining("Far"),
      expect.stringContaining("Boom"),
    ]);
  });

  it("[BUILD-043] a grenade without a size is one problem, however many launchers fire it", () => {
    const b = fire(
      [],
      [
        entry("launcher-1", wielded),
        entry("launcher-2", wielded),
        entry("grenade-1", carried),
      ],
      [launcher(), grenade("grenade", { area: CONE, range: 0 })],
    );
    expect(areas(b)).toEqual([]);
    expect(errors(b)).toHaveLength(1);
    expect(errors(b)[0]).toContain("item.grenade: ");
  });

  it("[BUILD-043] it is unverified when the launcher, the grenade or what makes it fit is", () => {
    const flags = (...doubtful: JsonObject[]) =>
      fire([], held, armory, doubtful).sheet.areaAttacks.map(
        (a) => a.unverified,
      );
    const to = (item: string) => ({ itemIds: [item] });
    expect(flags()).toEqual([false, false]);
    expect(flags(change("c", { dice: 3 }, to("item.grenade")))).toEqual([
      true,
      false,
    ]);
    expect(flags(change("c", { rangeBonus: 10 }, to("item.launcher")))).toEqual(
      [true, true],
    );
    expect(flags(added({ ...CONE, size: 5 }, to("item.launcher")))).toEqual([
      false,
      true,
      false,
      true,
    ]);
    const fits = fire(
      [],
      [entry("launcher-1", wielded), entry("orb-1", carried)],
      [launcher(), gun("orb", { area: BURST })],
      [
        change(
          "c",
          { addTraits: [{ name: "grenade" }] },
          { itemIds: ["item.orb"] },
        ),
      ],
    );
    expect(only(fits).unverified).toBe(true);
    // The change reaches the item, not its mode with the area.
    const melee = {
      itemIds: ["item.club"],
      weapon: [{ range: "WEAPON_RANGE_MELEE" }],
    };
    const club = gun("club", {
      range: 0,
      modes: [mode("swing"), mode("blast", { range: 60, area: BURST })],
    });
    const item = fire(
      [],
      [entry("launcher-1", wielded), entry("club-1", carried)],
      [launcher(), club],
      [change("c", { addTraits: [{ name: "grenade" }] }, melee)],
    );
    expect(only(item).unverified).toBe(true);
  });
});

describe("what is unverified", () => {
  it("[BUILD-043] an attack that rests on an unverified change of the weapon is", () => {
    const at = (...doubtful: JsonObject[]) =>
      wield([cone()], [], undefined, doubtful).sheet.areaAttacks.map(
        (a) => a.unverified,
      );
    expect(at()).toEqual([false]);
    expect(at(change("c", { dice: 2 }))).toEqual([true]);
    expect(at(added({ ...BURST }))).toEqual([false, true]);
  });

  it("[BUILD-036] an unverified added area marks the numbers of its attack, and extra damage only itself", () => {
    const at = (doubtful: JsonObject[], effects: JsonObject[] = []) =>
      wield([cone()], effects, undefined, doubtful).sheet.areaAttacks.map(
        ({ unverified, dc, damage }) => [
          unverified,
          dc?.unverified,
          damage?.bonus.unverified,
          damage?.extra.map((e) => e.unverified),
        ],
      );
    const plain = [false, false, false, []];
    const area = added({ ...BURST });
    const extra = change("extra", {
      extraDamage: [{ dice: 1, die: 4, damageTypeId: COLD }],
    });
    expect(at([], [area, extra])).toEqual([
      [false, false, false, [false]],
      [false, false, false, [false]],
    ]);
    expect(at([area])).toEqual([plain, [true, true, true, []]]);
    expect(at([area], [extra])).toEqual([
      [false, false, false, [false]],
      [true, true, true, [true]],
    ]);
    expect(at([extra], [area])).toEqual([
      [false, false, false, [true]],
      [false, false, false, [true]],
    ]);
  });

  it("[BUILD-043] of two added areas with one label, only the unverified one's attack is", () => {
    const b = wield([cone()], [added({ ...BURST })], undefined, [
      added({ ...BURST, size: 30 }),
    ]);
    expect(
      b.sheet.areaAttacks.map((a) => [a.size, a.from, a.source, a.unverified]),
    ).toEqual([
      [60, undefined, undefined, false],
      [10, "Wide shot", "background.fixture", false],
      [30, "Wide shot", "feat.rare", true],
    ]);
  });

  it("[BUILD-043] so is a DC with a line of an unverified source, and the attack isn't", () => {
    const a = only(
      wield([cone()], [], undefined, [modifier("dc", "AREA_DC", 1)]),
    );
    expect([a.dc?.unverified, a.unverified]).toEqual([true, false]);
  });
});

describe("what makes a DC unverified", () => {
  const expert = {
    id: "expert",
    activation: PASSIVE,
    grantProficiency: {
      selector: { target: "SELECTOR_TARGET_CLASS_DC" },
      rank: "PROFICIENCY_RANK_EXPERT",
    },
  };
  const flags = (b: ReturnType<typeof wield>) => {
    const a = only(b);
    return [a.dc?.total, a.dc?.unverified, a.unverified];
  };
  const manual = (rest: JsonObject = {}) =>
    entity("item.manual", { item: {}, effects: [expert], ...rest });
  const library = (extra: JsonObject = {}) =>
    feat(
      "feat.library",
      "GENERAL",
      {},
      [grantFixed("give", "item.manual")],
      extra,
    );
  const inventory = [entry("gun-1", wielded)];

  it("[BUILD-043] a rank from an uncommon feat or item does", () => {
    expect(flags(wield([cone()], [], undefined, [expert]))).toEqual([
      19,
      true,
      false,
    ]);
    const bought = wield(
      [cone(), manual(UNCOMMON)],
      [],
      [...inventory, entry("manual-1", worn)],
    );
    expect(flags(bought)).toEqual([19, true, false]);
  });

  it("[BUILD-043] so does one from an item that an uncommon feat grants, in no place too", () => {
    const at = (place: JsonObject) =>
      flags(
        aiming([cone(), manual(), library(UNCOMMON)], {
          feats: ["feat.library"],
          grantedGear: [{ of: "granted:item.manual", ...place }],
          inventory,
        }),
      );
    expect(at({ state: "worn" })).toEqual([19, true, false]);
    expect(at({ in: "nowhere", slot: "x" })).toEqual([19, true, false]);
  });

  it("[BUILD-043] one from a granted item doesn't, beside a bought uncommon copy that gives none", () => {
    const when = {
      compare: {
        lhs: { ref: { kind: "REF_KIND_HANDS" } },
        op: "COMPARE_OP_LE",
        rhs: { constant: 2 },
      },
    };
    const arms = feat("feat.arms", "GENERAL", {}, [
      { id: "arms", activation: PASSIVE, grantHands: { add: 2 } },
    ]);
    const b = aiming(
      [cone(), manual({ effects: [{ ...expert, when }], ...UNCOMMON }), arms],
      {
        background: [grantFixed("give", "item.manual")],
        feats: ["feat.arms"],
        inventory: [...inventory, entry("manual-1", worn)],
        grantedGear: [{ of: "granted:item.manual", state: "worn" }],
      },
    );
    expect(flags(b)).toEqual([19, false, false]);
  });

  it("[BUILD-043] a tracking trait that only an unverified change gives does", () => {
    const b = wield([cone()], [], undefined, [
      change("c", { addTraits: [{ name: "tracking", value: "+1" }] }),
    ]);
    expect(flags(b)).toEqual([18, true, true]);
  });

  it.each([
    [
      "taken away",
      "tracking:1",
      undefined,
      [17, true, "item:tracking 0 applied"],
    ],
    ["lowered", "tracking:2", "1", [18, true, "item:tracking 1 applied"]],
    ["raised", "tracking:1", "2", [19, true, "item:tracking 2 applied"]],
    [
      "written another way",
      "tracking:1",
      "+1",
      [18, false, "item:tracking 1 applied"],
    ],
  ])(
    "[BUILD-036] tracking %s by an unverified change",
    (_, trait, value, dc) => {
      const a = only(
        wield([cone({}, { traits: [trait] })], [], undefined, [
          change("c", {
            removeTraits: [{ name: "tracking" }],
            ...(value === undefined
              ? {}
              : { addTraits: [{ name: "tracking", value }] }),
          }),
        ]),
      );
      expect([
        a.dc?.total,
        a.dc?.unverified,
        ...(a.dc === undefined ? [] : lines(a.dc)),
      ]).toEqual(dc);
      expect(a.unverified).toBe(true);
      expect(a.damage?.bonus.unverified).toBe(false);
    },
  );

  it("[BUILD-036] kickback that an unverified change adds or takes away marks the damage, not the DC", () => {
    const at = (traits: string[], body: JsonObject) => {
      const { dc, damage } = only(
        wield([cone({}, { traits })], [], undefined, [change("c", body)]),
      );
      const bonus = damage?.bonus;
      return [
        dc?.unverified,
        bonus?.total,
        bonus?.unverified,
        ...(bonus === undefined ? [] : lines(bonus)),
      ];
    };
    const kickback = [{ name: "kickback" }];
    expect(at(["kickback"], { removeTraits: kickback })).toEqual([
      false,
      0,
      true,
      "item:kickback 0 applied",
    ]);
    expect(at([], { addTraits: kickback })).toEqual([
      false,
      1,
      true,
      "item:kickback 1 applied",
    ]);
    // Its penalty is for Strikes only.
    expect(at(["kickback"], { ignoreKickbackPenalty: true })).toEqual([
      false,
      1,
      false,
      "item:kickback 1 applied",
    ]);
  });

  it("[BUILD-036] a launcher's lost tracking marks the DC, and its grenade's lost kickback the damage", () => {
    const of = (id: string, name: string) => {
      const a = only(
        wield(
          [
            launcher("launcher", {}, { traits: ["tracking:1"] }),
            grenade("grenade", {}, { traits: ["tracking:1", "kickback"] }),
          ],
          [],
          [entry("launcher-1", wielded), entry("grenade-1", worn)],
          [
            change(
              "c",
              { removeTraits: [{ name }] },
              { itemIds: [`item.${id}`] },
            ),
          ],
        ),
      );
      return [
        a.dc?.total,
        a.dc?.unverified,
        a.damage?.bonus.total,
        a.damage?.bonus.unverified,
      ];
    };
    expect(of("launcher", "tracking")).toEqual([17, true, 1, false]);
    expect(of("grenade", "tracking")).toEqual([18, false, 1, false]);
    expect(of("grenade", "kickback")).toEqual([18, false, 0, true]);
  });
});

describe("the notes of a grenade that a launcher fires from a container", () => {
  const says = (
    markdown: string,
    activation = "ACTIVATION_WHILE_EQUIPPED",
    more: JsonObject = {},
  ): JsonObject => ({
    id: markdown.toLowerCase().replaceAll(/[ .]+/g, "-").replace(/-$/, ""),
    activation,
    note: {
      selector: {
        target: "SELECTOR_TARGET_AREA_DC",
        weapon: { itemIds: ["item.grenade"] },
      },
      text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown },
    },
    ...more,
  });
  /** A container; nothing works in the chamber. */
  const container = (name: string, ignored: number): JsonObject =>
    entity(`item.${name}`, {
      item: {
        slots: [
          slot("main", "STORAGE", {
            capacityBulk: bulk(4),
            ignoredBulk: bulk(ignored),
          }),
        ],
      },
    });
  const fire = (
    effects: readonly JsonObject[],
    grenades: Inventory,
    background: readonly JsonObject[] = [],
  ) =>
    wield(
      [
        launcher(),
        grenade("grenade", {}, { rest: { effects: [...effects] } }),
        container("pack", 2),
        container("chamber", 4),
      ],
      background,
      [
        entry("launcher-1", wielded),
        entry("pack-1", worn),
        entry("chamber-1", worn),
        ...grenades,
      ],
    );
  const notes = (b: ReturnType<typeof wield>) =>
    b.sheet.areaAttacks.map((a) => a.dc?.notes);
  /** Each with the number of its own notes that the sheet has apart from the attack. */
  const PLACES: readonly (readonly [string, JsonObject, number])[] = [
    ["worn", worn, 2],
    ["in a pack", { in: "pack-1" }, 1],
    ["in a chamber", { in: "chamber-1" }, 0],
  ];

  it.each(PLACES)(
    "[BUILD-043] its own notes are on the DC once: %s",
    (_, place, general) => {
      const effects = [
        says("It dazzles."),
        says("It is loud.", PASSIVE),
        says("It hums.", "ACTIVATION_WHILE_HELD"),
      ];
      const b = fire(effects, [entry("grenade-1", place)]);
      expect(errors(b)).toEqual([]);
      expect(notes(b).map((n) => n?.toSorted())).toEqual([
        ["It dazzles.", "It is loud."],
      ]);
      expect(
        b.sheet.notes.filter((n) => n.source === "item.grenade"),
      ).toHaveLength(general);
      expect(statOf(b, "class-dc").notes).toEqual([]);
    },
  );

  it.each(PLACES.slice(1))(
    "[BUILD-043] no modifier and no other note of it applies %s",
    (_, place) => {
      const on = (id: string, target: string) => ({
        ...modifier(id, target, 1),
        activation: "ACTIVATION_WHILE_EQUIPPED",
      });
      const note = says("It is heavy.");
      const b = fire(
        [
          on("dc", "AREA_DC"),
          on("class", "CLASS_DC"),
          {
            ...note,
            note: {
              ...(note["note"] as JsonObject),
              selector: { target: "SELECTOR_TARGET_CLASS_DC" },
            },
          },
        ],
        [entry("grenade-1", place)],
      );
      expect(only(b).dc).toMatchObject({ total: 17, modifiers: [], notes: [] });
      expect(statOf(b, "class-dc")).toMatchObject({ total: 17, notes: [] });
      expect(b.sheet.notes).toEqual([]);
    },
  );

  it("[BUILD-043] each copy has its own notes, at its own grade", () => {
    const variants = [
      { grade: "ITEM_GRADE_COMMERCIAL" },
      {
        grade: "ITEM_GRADE_TACTICAL",
        effects: [says("Burns for 2.")],
      },
    ];
    const b = wield(
      [
        launcher(),
        grenade(
          "grenade",
          {},
          { body: { variants }, rest: { effects: [says("Burns for 1.")] } },
        ),
        container("pack", 2),
      ],
      [],
      [
        entry("launcher-1", wielded),
        entry("pack-1", worn),
        entry("grenade-1", worn),
        entry("grenade-2", { in: "pack-1" }),
        entry("grenade-3", { in: "pack-1", grade: "tactical" }),
      ],
    );
    expect(notes(b)).toEqual([
      ["Burns for 1."],
      ["Burns for 1."],
      ["Burns for 2."],
    ]);
  });

  it("[BUILD-043] the condition of such a note is judged with the attack, and a failing one is one problem", () => {
    const at = (when: JsonObject) =>
      fire(
        [says("It dazzles.", undefined, { when })],
        [entry("grenade-1", { in: "pack-1" })],
      );
    const trait = (value: string) => ({
      term: { kind: "TERM_KIND_ITEM_TRAIT", value },
    });
    expect(notes(at(trait("grenade")))).toEqual([["It dazzles."]]);
    expect(notes(at(trait("analog")))).toEqual([[]]);
    expect(notes(at(NEVER))).toEqual([[]]);
    const failing = at({
      compare: {
        lhs: {
          op: {
            operator: "OPERATOR_DIV_FLOOR",
            args: [{ constant: 1 }, { constant: 0 }],
          },
        },
        op: "COMPARE_OP_GE",
        rhs: { constant: 1 },
      },
    });
    expect(notes(failing)).toEqual([[]]);
    expect(errors(failing)).toHaveLength(1);
  });

  it("[BUILD-043] a granted grenade has each of its notes once too", () => {
    const b = fire(
      [says("It dazzles."), says("It is loud.", PASSIVE)],
      [],
      [grantFixed("gift", "item.grenade")],
    );
    expect(notes(b)).toEqual([
      expect.arrayContaining(["It dazzles.", "It is loud."]),
    ]);
    expect(only(b).dc?.notes).toHaveLength(2);
  });
});

describe("the printed ammunition of an area attack", () => {
  const PRINTED = { magazine: 10, expend: 2 };
  const printed = (b: ReturnType<typeof wield>) =>
    b.sheet.areaAttacks.map((a) => a.printedAmmunition);

  it("[BUILD-062] is the weapon's for Area Fire, or the mode's own", () => {
    expect(printed(wield([cone(PRINTED)]))).toEqual([PRINTED]);
    expect(only(wield([cone()]))).not.toHaveProperty("printedAmmunition");
    const modes = [
      mode("wide", { area: CONE, range: 30, expend: 4 }),
      mode("narrow", { area: CONE, range: 60 }),
    ];
    expect(printed(wield([gun("gun", { ...PRINTED, modes })]))).toEqual([
      { magazine: 10, expend: 4 },
      PRINTED,
    ]);
    expect(
      printed(wield([gun("gun", PRINTED)], [added({ ...CONE, size: 20 })])),
    ).toEqual([PRINTED]);
  });

  it("[BUILD-062] has 2 for each target in place of the expend for Auto-Fire", () => {
    const auto = (weapon: JsonObject) =>
      wield([gun("gun", weapon, { traits: ["automatic"] })]);
    expect(printed(auto({ magazine: 20, expend: 1 }))).toEqual([
      { magazine: 20, expendPerTarget: 2 },
    ]);
    expect(printed(auto({ expend: 1 }))).toEqual([{ expendPerTarget: 2 }]);
    expect(only(auto({}))).not.toHaveProperty("printedAmmunition");
  });

  it("[BUILD-062] is on no area attack of a melee or thrown weapon", () => {
    for (const weapon of [
      blade("blade", PRINTED),
      grenade("blade", PRINTED, { traits: ["thrown"] }),
    ])
      for (const attack of wield([weapon], [added(BURST)]).sheet.areaAttacks)
        expect(attack).not.toHaveProperty("printedAmmunition");
  });

  it("[BUILD-062] is the launcher's for a launched grenade", () => {
    const fired = (weapon: JsonObject) =>
      printed(
        wield(
          [launcher("launcher", weapon), grenade("grenade", { magazine: 3 })],
          [],
          [entry("launcher-1", wielded), entry("grenade-1", worn)],
        ),
      );
    expect(fired({ range: 280, magazine: 6, expend: 1 })).toEqual([
      { magazine: 6, expend: 1 },
    ]);
    expect(
      fired({
        range: 20,
        magazine: 1,
        expend: 1,
        launches: { items: { traits: [{ name: "grenade" }] }, actions: 1 },
      }),
    ).toEqual([{ magazine: 1, expend: 1 }]);
    expect(fired({})).toEqual([undefined]);
  });
});

describe("large files", () => {
  const time = (run: () => void): number => {
    const start = Date.now();
    run();
    return Date.now() - start;
  };
  const effects = Array.from({ length: 20 }, (_, i) =>
    modifier(`m${String(i)}`, "AREA_DC", 1),
  );
  const copies = (name: string, n: number, how: Parameters<typeof entry>[1]) =>
    Array.from({ length: n }, (_, i) => entry(`${name}-${String(i)}`, how));

  it("[BUILD-043] 500 weapons with effects stay fast", () => {
    const run = (n: number) => () =>
      expect(
        wield([cone()], effects, copies("gun", n, wielded)).sheet.areaAttacks,
      ).toHaveLength(n);
    time(run(50));
    expect(time(run(500))).toBeLessThan(2000);
  });

  it("[BUILD-043] so do many launchers with many grenades", () => {
    const run = (n: number) => () =>
      expect(
        wield([launcher(), grenade()], effects, [
          ...copies("launcher", n, wielded),
          ...copies("grenade", n, { ...carried, shoddy: true }),
        ]).sheet.areaAttacks,
      ).toHaveLength(n * n);
    time(run(20));
    expect(time(run(250))).toBeLessThan(4000);
  });
});

describe("the notes of an attack's conditions and hands", () => {
  const bad = {
    compare: { lhs: ERROR, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
  };
  const UNKNOWN = "Whether you can make this attack couldn't be worked out.";
  const PLAYS = "Only play decides whether you can make this attack.";
  const FREE =
    "This free-hand weapon can attack only while its hand wields and uses nothing else, and each hand has at most one free-hand weapon.";
  const data = (b: ReturnType<typeof wield>) =>
    b.problems
      .filter((p) => p.message.includes("cannot be computed"))
      .map(({ item, entityId, effectId }) => [item, entityId, effectId]);

  it("[BUILD-043] a condition that can't be computed is a note of its own, with one problem", () => {
    const b = wield([cone({}, { body: { strikeWhen: bad } })]);
    expect(only(b).notes).toEqual([UNKNOWN]);
    expect(data(b)).toEqual([["gun-1", "item.gun", undefined]]);
    const play = wield([cone({}, { body: { strikeWhen: condition } })]);
    expect(only(play).notes).toEqual([PLAYS]);
    expect(data(play)).toEqual([]);
  });

  it("[BUILD-030] the problems of the items themselves are in the order of the owned items, before those of effects", () => {
    const swing = gun("swing", {}, { body: { strikeWhen: bad } });
    const b = wield(
      [cone({}, { body: { strikeWhen: bad } }), swing],
      ["d", "c"].map((id) => change(id, { strikeWhen: bad })),
      [
        entry("swing-1", wielded),
        entry("gun-10", wielded),
        entry("gun-9", wielded),
      ],
    );
    expect(data(b)).toEqual([
      ["swing-1", "item.swing", undefined],
      ["gun-10", "item.gun", undefined],
      ["gun-9", "item.gun", undefined],
      [undefined, "background.fixture", "c"],
      [undefined, "background.fixture", "d"],
    ]);
  });

  it("[BUILD-043] a weapon with a Strike and an area attack has the problem once", () => {
    for (const [strikeWhen, effects, found] of [
      [bad, [], ["gun-1", "item.gun", undefined]],
      [
        undefined,
        [change("c", { strikeWhen: bad })],
        [undefined, "background.fixture", "c"],
      ],
    ] as const) {
      const auto = gun(
        "gun",
        {},
        {
          traits: ["automatic"],
          body: strikeWhen === undefined ? {} : { strikeWhen },
        },
      );
      const b = wield([auto], effects);
      expect(b.sheet.strikes.map((s) => s.situational)).toEqual([true]);
      expect(only(b).notes).toEqual([UNKNOWN]);
      expect(data(b)).toEqual([found]);
    }
  });

  const LARGE = { constant: 67108864 };
  /** Outside the safe integers with two dice. */
  const huge = {
    compare: {
      lhs: {
        op: {
          operator: "OPERATOR_MUL",
          args: [LARGE, LARGE, { ref: { kind: "REF_KIND_WEAPON_DICE" } }],
        },
      },
      op: "COMPARE_OP_GE",
      rhs: { constant: 1 },
    },
  };

  it("[BUILD-050] one fault with two reasons is one problem across a Strike and an area attack", () => {
    const holds = {
      compare: { lhs: LARGE, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
    };
    const when = { any: { items: [bad, huge] } };
    const one = gun("gun");
    const two = gun("two", {
      area: CONE,
      damage: { dice: 2, die: 6, damageTypeId: FIRE },
    });
    const agile = { addTraits: [{ name: "agile" }] };
    const found = (
      weapons: JsonObject[],
      effects: JsonObject[],
      ids: string[],
    ) => {
      const b = wield(
        weapons,
        effects,
        ids.map((id) => entry(id, wielded)),
      );
      expect(b.sheet.strikes.length).toBe(1);
      expect(b.sheet.areaAttacks.length).toBe(1);
      return b.problems.filter((p) => p.message.includes("cannot be computed"));
    };
    for (const effect of [
      change("c", { strikeWhen: when }),
      change("c", agile, undefined, { when }),
      change("c", agile, undefined, {
        when: { any: { items: [holds, when] } },
      }),
      change("c", {
        extraDamage: [{ value: bad.compare.lhs }, { value: huge.compare.lhs }],
      }),
      modifier("c", "ALL_CHECKS_AND_DCS", 1, { when }),
    ])
      for (const ids of [
        ["gun-1", "two-1"],
        ["two-1", "gun-1"],
      ])
        expect(found([one, two], [effect], ids)).toMatchObject([
          {
            entityId: "background.fixture",
            message: expect.stringContaining("divides by zero"),
          },
        ]);
    const area = {
      damage: { dice: 2, die: 6, damageTypeId: FIRE },
      area: CONE,
    };
    const modes = [
      { id: "a", label: "a" },
      { id: "b", label: "b", ...area },
    ];
    for (const listed of [modes, modes.toReversed()])
      expect(
        found(
          [gun("gun", { modes: listed }, { body: { strikeWhen: when } })],
          [],
          ["gun-1"],
        ),
      ).toMatchObject([
        { item: "gun-1", message: expect.stringContaining("divides by zero") },
      ]);
  });

  it("[BUILD-050] an effect that holds without an attack adds nothing to an area attack it fails for", () => {
    const always = {
      not: { compare: { lhs: LARGE, op: "COMPARE_OP_LT", rhs: LARGE } },
    };
    const c = change("c", { addTraits: [{ name: "agile" }] }, undefined, {
      when: { any: { items: [always, bad] } },
    });
    const b = wield([cone()], [c]);
    expect([only(b).traits, only(b).notes]).toEqual([[], []]);
    expect(data(b)).toEqual([[undefined, "background.fixture", "c"]]);
    const grenades = wield(
      [launcher(), grenade("grenade", { damage: { dice: 1, die: 8 } })],
      [c],
      [entry("launcher-1", wielded), entry("grenade-1", carried)],
    );
    expect(only(grenades).traits).not.toContain("agile");
    expect(data(grenades)).toEqual([[undefined, "background.fixture", "c"]]);
  });

  it("[BUILD-043] a grenade that can't tell gives the note to what fires it", () => {
    const b = wield(
      [
        launcher("launcher", {}, { body: { strikeWhen: condition } }),
        grenade(
          "grenade",
          { damage: { dice: 1, die: 8, damageTypeId: FIRE } },
          { body: { strikeWhen: bad } },
        ),
      ],
      [],
      [entry("launcher-1", wielded), entry("grenade-1", carried)],
    );
    expect(only(b).notes).toEqual([UNKNOWN]);
    expect(data(b)).toEqual([["grenade-1", "item.grenade", undefined]]);
  });

  it("[BUILD-050] an effect whose condition fails gives the area attack no note", () => {
    const c = change("c", { addTraits: [{ name: "agile" }] }, undefined, {
      when: bad,
    });
    const b = wield([cone()], [c]);
    expect(only(b).notes).toEqual([]);
    expect(data(b)).toEqual([[undefined, "background.fixture", "c"]]);
  });

  it("[BUILD-043] a free-hand weapon has its note, unless it uses no hand", () => {
    const free = (body = {}) => cone({}, { traits: ["free-hand"], body });
    expect(only(wield([free()])).notes).toEqual([FREE]);
    expect(only(wield([free({ hands: 0 })])).notes).toEqual([]);
    const fired = wield(
      [launcher("launcher", {}, { traits: ["free-hand"] }), grenade()],
      [],
      [entry("launcher-1", wielded), entry("grenade-1", carried)],
    );
    expect(only(fired).notes).toEqual([FREE]);
  });
});
