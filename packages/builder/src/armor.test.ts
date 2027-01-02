import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it, vi } from "vitest";
import { statOf } from "../test/fixtures/activate.ts";
import {
  alter,
  board,
  initiative,
  own,
  ownLines,
  speed,
  speedOf,
  strength,
  suit,
  type Wearer,
  wear,
  wearer,
  WORN,
  worn,
} from "../test/fixtures/armor.ts";
import { feat, grantFixed, modifier } from "../test/fixtures/build.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { armorClass } from "./armor.ts";
import { build } from "./build.ts";
import { item, origin, upgrade, variant } from "./owned.testing.ts";
import type { Build } from "./types.ts";

vi.mock(import("./armor.ts"), async (original) => {
  const { armorClass } = await original();
  return { armorClass: vi.fn(armorClass) };
});

/** The sources the last build took from the armor and shields with the effect id, as whether each is unverified. */
const doubted = (effectId: string): boolean[] => {
  const [result] = vi.mocked(armorClass).mock.results;
  if (result?.type !== "return") throw new Error("no AC was worked out");
  return result.value.value.sources
    .filter((s) => s.effect.id === effectId)
    .map((s) => s.unverified);
};

const ac = (b: Build) => statOf(b, "ac").total;
const athletics = (b: Build) => own(b, "skill.athletics");
const UNARMORED = modifier("bare", "UNARMORED", 1);
/** An item bonus of 1 to AC. */
const itemBonus: JsonObject = {
  id: "m",
  activation: "ACTIVATION_PASSIVE",
  modifier: {
    selector: { target: "SELECTOR_TARGET_AC" },
    bonusType: "BONUS_TYPE_ITEM",
    value: { constant: 1 },
  },
};
const RESCUE = suit(
  "UNARMORED",
  {
    acBonus: 0,
    dexCap: 4,
    checkPenalty: 2,
    speedPenalty: 10,
    strengthRequirement: 0,
  },
  ["ponderous"],
);
/** A suit with a check penalty of 2 and a threshold of +3. */
const HEAVY = { checkPenalty: 2, strengthRequirement: 3 };
const UNCOMMON: JsonObject = { rarity: "RARITY_UNCOMMON" };
const wielded = (name = "board"): Pick<Wearer, "inventory"> => ({
  inventory: [entry(`${name}-1`, { state: "wielded" })],
});
const rare = (...effects: JsonObject[]): JsonObject =>
  feat("feat.rare", "GENERAL", {}, effects, UNCOMMON);
const PLUS: JsonObject = { acBonus: 1 };

/** Every total is its base parts and applied lines, on every stat of the sheet. */
function addsUp(b: Build): void {
  for (const s of [...b.sheet.stats.values(), ...b.sheet.speeds.values()]) {
    const base = s.base.reduce((n, p) => n + p.value, 0);
    const lines = s.modifiers
      .filter((m) => m.status === "applied")
      .reduce((n, m) => n + m.value, 0);
    expect([s.id, s.total]).toEqual([s.id, base + lines]);
  }
}
const wears = (entities: readonly JsonObject[], how: Wearer = {}): Build => {
  vi.mocked(armorClass).mockClear();
  const b = wear(entities, { ...worn("suit"), ...how });
  addsUp(b);
  return b;
};
const holds = (entities: readonly JsonObject[], how: Wearer = {}): Build => {
  const b = wear(entities, { ...wielded(), ...how });
  addsUp(b);
  return b;
};

describe("armor class", () => {
  it("[BUILD-025] [BUILD-041] armor gives its item bonus, its Dexterity cap and its category's proficiency", () => {
    const b = wears([suit("LIGHT", { acBonus: 1, dexCap: 3 })], {
      attributes: { dexterity: 4 },
    });
    expect(statOf(b, "ac")).toMatchObject({
      total: 17,
      base: [
        { label: "base", value: 10 },
        { label: "dexterity", value: 3, source: "item.suit" },
        { label: "trained", value: 3, source: "ancestry.fixture" },
      ],
      unverified: false,
    });
    expect(own(b, "ac")).toEqual(["+1 item item.suit/item:ac-bonus"]);
    expect(b.problems).toEqual([]);
  });

  it("[BUILD-024] [BUILD-041] the proficiency is the one in the category of the armor that counts", () => {
    const expert: JsonObject = {
      id: "expert",
      activation: "ACTIVATION_PASSIVE",
      grantProficiency: {
        selector: {
          target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
          armor: { categories: ["ARMOR_CATEGORY_LIGHT"] },
        },
        rank: "PROFICIENCY_RANK_EXPERT",
      },
    };
    const how = { effects: [expert] };
    expect(ac(wears([suit("LIGHT")], how))).toBe(15);
    expect(ac(wears([suit("HEAVY")], how))).toBe(13);
    expect(ac(wear([], how))).toBe(13);
  });

  it("[BUILD-041] a cap that isn't below the Dexterity modifier changes nothing, and neither does an unset one", () => {
    const dexterity = (armor: JsonObject, value: number) =>
      statOf(
        wears([suit("LIGHT", armor)], { attributes: { dexterity: value } }),
        "ac",
      ).base[1];
    const free = (value: number) => ({ label: "dexterity", value });
    expect(dexterity({ dexCap: 2 }, 2)).toEqual(free(2));
    expect(dexterity({ dexCap: 0 }, -1)).toEqual(free(-1));
    expect(dexterity({}, 4)).toEqual(free(4));
    expect(dexterity({ dexCap: 0 }, 1)).toEqual({
      ...free(0),
      source: "item.suit",
    });
  });

  it("[BUILD-041] armor that isn't worn gives nothing", () => {
    const heavy = suit(
      "HEAVY",
      { ...PLUS, dexCap: 0, checkPenalty: 2, speedPenalty: 10 },
      ["ponderous", "bulwark"],
    );
    const bare = wear([], { attributes: { dexterity: 2 } });
    for (const state of ["held", "carried", "elsewhere"] as const) {
      const b = wears([heavy], {
        attributes: { dexterity: 2 },
        inventory: [entry("suit-1", { state })],
      });
      expect(b.sheet.stats).toEqual(bare.sheet.stats);
      expect(b.sheet.speeds).toEqual(bare.sheet.speeds);
    }
  });

  it("[BUILD-022] [BUILD-041] a modifier of unarmored defense needs no armor, or armor of the unarmored category", () => {
    const how = { attributes: { dexterity: 3 }, effects: [UNARMORED] };
    const flight = suit("UNARMORED", { acBonus: 0, dexCap: 5 });
    expect(ac(wear([], how))).toBe(17);
    expect(ac(wears([flight], how))).toBe(17);
    expect(ac(wears([suit("LIGHT")], how))).toBe(16);
    expect(statOf(wears([suit("LIGHT")], how), "ac").modifiers).toEqual([]);
    expect(own(wears([flight], how), "ac")).toEqual([]);
  });

  it("[BUILD-041] armor that can't be removed counts, whatever is worn over it", () => {
    const scales = suit(
      "MEDIUM",
      {
        acBonus: 3,
        dexCap: 1,
        exclusive: true,
        allowedBeside: { categories: ["ARMOR_CATEGORY_UNARMORED"] },
      },
      [],
      {},
      "scales",
    );
    const flight = suit("UNARMORED", { ...PLUS, dexCap: 5, speedPenalty: 10 });
    const b = wears([scales, flight], {
      attributes: { dexterity: 3 },
      effects: [UNARMORED],
      ...worn("suit", "scales"),
    });
    expect(ac(b)).toBe(17);
    expect(own(b, "ac")).toEqual(["+3 item item.scales/item:ac-bonus"]);
    expect(speedOf(b).total).toBe(25);
    expect(b.problems).toEqual([]);
  });

  it("[BUILD-041] armor worn beside the one that counts adds its traits ponderous and bulwark only", () => {
    const scales = suit(
      "MEDIUM",
      {
        exclusive: true,
        allowedBeside: { categories: ["ARMOR_CATEGORY_UNARMORED"] },
      },
      [],
      {},
      "scales",
    );
    const over = suit(
      "UNARMORED",
      {
        ...PLUS,
        dexCap: 0,
        checkPenalty: 3,
        speedPenalty: 10,
        strengthRequirement: 2,
      },
      ["ponderous", "bulwark"],
    );
    const b = wears([scales, over], {
      attributes: { dexterity: 1 },
      ...worn("scales", "suit"),
    });
    expect(ac(b)).toBe(14);
    expect(athletics(b)).toEqual([]);
    expect(speedOf(b).total).toBe(25);
    expect(initiative(b)).toEqual([
      "Initiative: -3 item from item.suit (item:ponderous)",
    ]);
    expect(own(b, "save.reflex")).toEqual([
      "+2 untyped item.suit/item:bulwark?",
    ]);
  });

  it("[BUILD-041] a second armor that isn't allowed adds nothing, and is one problem", () => {
    const second = suit(
      "HEAVY",
      { acBonus: 5, dexCap: 0, checkPenalty: 3, speedPenalty: 10 },
      ["ponderous", "bulwark"],
      {},
      "plate",
    );
    const b = wears([suit("LIGHT", PLUS), second], worn("suit", "plate"));
    expect(ac(b)).toBe(14);
    expect(own(b, "ac")).toEqual(["+1 item item.suit/item:ac-bonus"]);
    expect(athletics(b)).toEqual([]);
    expect(speedOf(b).total).toBe(25);
    expect(initiative(b)).toEqual([]);
    expect(own(b, "save.reflex")).toEqual([]);
    expect(b.problems.map((p) => [p.kind, p.item])).toEqual([
      ["two-armors", "plate-1"],
    ]);
  });

  it("[BUILD-041] an effect that changes armor changes what it gives", () => {
    const changed = (fields: JsonObject, armor: JsonObject = PLUS) =>
      wears([suit("LIGHT", armor)], {
        attributes: { dexterity: 2, strength: 1 },
        effects: [alter("c", { armor: fields })],
      });
    expect(own(changed({ acBonusIncrease: 1 }), "ac")).toEqual([
      "+2 item item.suit/item:ac-bonus",
    ]);
    expect(ac(changed({ dexCap: 0 }))).toBe(14);
    expect(athletics(changed({ strengthRequirement: 1 }, HEAVY))).toEqual([]);
    expect(athletics(changed({ checkPenalty: 1 }, HEAVY))).toEqual([
      "-1 untyped item.suit/item:check-penalty",
    ]);
  });

  it("[BUILD-041] an item bonus to AC doesn't add to armor's", () => {
    const b = wears([suit("LIGHT", { acBonus: 2 })], {
      effects: [itemBonus],
    });
    expect(ac(b)).toBe(15);
    expect(statOf(b, "ac").modifiers.map((m) => [m.value, m.status])).toEqual([
      [1, "suppressed"],
      [2, "applied"],
    ]);
  });

  it("[BUILD-041] shoddy armor is 2 worse for AC and for the check penalty", () => {
    const shoddy = (armor: JsonObject, traits: string[] = []) =>
      wears([suit("LIGHT", armor, traits)], {
        inventory: [entry("suit-1", { ...WORN, shoddy: true })],
      });
    const b = shoddy({ ...HEAVY, acBonus: 2 }, ["ponderous"]);
    expect(own(b, "ac")).toEqual([
      "+2 item item.suit/item:ac-bonus",
      "-2 item item.suit/item:shoddy",
    ]);
    expect(ac(b)).toBe(13);
    expect(athletics(b)).toEqual(["-4 untyped item.suit/item:check-penalty"]);
    expect(initiative(b)).toEqual([
      "Initiative: -4 item from item.suit (item:ponderous)",
    ]);
    expect(athletics(shoddy({ strengthRequirement: 1 }))).toEqual([
      "-2 untyped item.suit/item:check-penalty",
    ]);
    expect(athletics(shoddy({ strengthRequirement: 0 }))).toEqual([]);
  });
});

describe("armor penalties", () => {
  it("[BUILD-041] a suit of the unarmored category keeps its own penalties", () => {
    const weak = wears([RESCUE], {
      attributes: { strength: -1 },
      effects: [UNARMORED],
    });
    expect(ac(weak)).toBe(14);
    expect(athletics(weak)).toEqual([
      "-2 untyped item.suit/item:check-penalty",
    ]);
    expect(speedOf(weak).total).toBe(15);
    expect(initiative(weak)).toEqual([
      "Initiative: -2 item from item.suit (item:ponderous)",
    ]);
    const able = wears([RESCUE]);
    expect(athletics(able)).toEqual([]);
    expect(ownLines(speedOf(able))).toEqual([
      "-5 untyped item.suit/item:speed-penalty",
    ]);
    expect(initiative(able)).toEqual([
      "Initiative: -1 item from item.suit (item:ponderous)",
    ]);
  });

  it("[BUILD-041] the check penalty is on the skills of Strength and Dexterity, and not on attacks", () => {
    const b = wears([suit("HEAVY", HEAVY)]);
    const penalized = [...b.sheet.stats.values()]
      .filter((s) => s.id.startsWith("skill.") && ownLines(s).length > 0)
      .map((s) => s.id);
    expect(penalized).toEqual([
      "skill.acrobatics",
      "skill.athletics",
      "skill.brawn",
      "skill.finesse",
      "skill.stealth",
    ]);
    expect(own(b, "perception")).toEqual([]);
    expect(own(b, "attribute-check.strength")).toEqual([]);
    expect(own(b, "save.reflex")).toEqual([]);
    expect(statOf(b, "skill.athletics").notes).toEqual([
      'The check penalty of "suit-1" doesn\'t apply to checks of "skill.athletics" that have the attack trait.',
    ]);
    expect(statOf(b, "skill.insight").notes).toEqual([]);
    expect(statOf(wears([suit("HEAVY")]), "skill.athletics").notes).toEqual([]);
  });

  it("[BUILD-041] armor that prints no threshold is met by no score", () => {
    const b = wears(
      [suit("LIGHT", { checkPenalty: 1, speedPenalty: 5 }, ["ponderous"])],
      { attributes: { strength: 4 } },
    );
    expect(athletics(b)).toEqual(["-1 untyped item.suit/item:check-penalty"]);
    expect(speedOf(b).total).toBe(20);
    const worse = wears([suit("LIGHT", { checkPenalty: 3 }, ["ponderous"])], {
      attributes: { strength: 4 },
    });
    expect(initiative(worse)).toEqual([
      "Initiative: -1 item from item.suit (item:ponderous)",
    ]);
  });

  it("[BUILD-041] the Speed penalty reaches every Speed, 5 feet less at the threshold, and leaves 5 feet", () => {
    const armor = { speedPenalty: 10, strengthRequirement: 2 };
    const speeds = (strengthValue: number, change: JsonObject = {}) => {
      const b = wears([suit("HEAVY", { ...armor, ...change })], {
        attributes: { strength: strengthValue },
        effects: [speed("fly", 10)],
      });
      return [speedOf(b).total, speedOf(b, "movement.fly").total];
    };
    expect(speeds(1)).toEqual([15, 5]);
    expect(speeds(2)).toEqual([20, 5]);
    expect(speeds(3, { speedPenalty: 5 })).toEqual([25, 10]);
    expect(speeds(3, { speedPenalty: 3 })).toEqual([25, 10]);
    expect(speeds(1, { speedPenalty: 40 })).toEqual([5, 5]);
  });

  it("[BUILD-041] flexible exempts Acrobatics and Athletics, and noisy keeps Stealth at the threshold", () => {
    const penalized = (trait: string, value: number) => {
      const b = wears([suit("HEAVY", HEAVY, [trait])], {
        attributes: { strength: value },
      });
      return ["acrobatics", "athletics", "brawn", "stealth"].filter(
        (s) => own(b, `skill.${s}`).length > 0,
      );
    };
    expect(penalized("flexible", 0)).toEqual(["brawn", "stealth"]);
    expect(penalized("flexible", 3)).toEqual([]);
    expect(penalized("noisy", 3)).toEqual(["stealth"]);
    expect(penalized("noisy", 2)).toEqual([
      "acrobatics",
      "athletics",
      "brawn",
      "stealth",
    ]);
  });

  it("[BUILD-041] another attribute or a bonus meets the threshold for every penalty", () => {
    const armor = suit("HEAVY", { ...HEAVY, speedPenalty: 10 }, ["ponderous"]);
    const result = (
      effect: JsonObject,
      attributes: Wearer["attributes"] = {},
    ) => {
      const b = wears([armor], { attributes, effects: [effect] });
      return [
        athletics(b).length,
        speedOf(b).total,
        initiative(b)[0]?.slice(12, 14),
      ];
    };
    const met = [0, 20, "-1"];
    const unmet = [1, 15, "-2"];
    const constitution = { penaltyAlternatives: ["ATTRIBUTE_CONSTITUTION"] };
    expect(result(strength("s", constitution), { constitution: 3 })).toEqual(
      met,
    );
    expect(result(strength("s", constitution), { constitution: 2 })).toEqual(
      unmet,
    );
    expect(result(strength("s", { bonus: 2 }), { strength: 1 })).toEqual(met);
    expect(result(strength("s", { bonus: 2 }))).toEqual(unmet);
    // The best of the alternatives counts.
    const two = {
      penaltyAlternatives: ["ATTRIBUTE_CONSTITUTION", "ATTRIBUTE_WISDOM"],
    };
    expect(result(strength("s", two), { constitution: 3 })).toEqual(met);
    expect(result(strength("s", two), { wisdom: 3 })).toEqual(met);
    // The bonus counts as Strength only.
    expect(
      result(strength("s", { ...constitution, bonus: 2 }), { constitution: 2 }),
    ).toEqual(unmet);
    for (const extra of [
      { activation: "ACTIVATION_TOGGLED" },
      {
        when: {
          term: {
            kind: "TERM_KIND_SELF_CONDITION",
            value: "condition.fixture",
          },
        },
      },
    ])
      expect(result(strength("s", { bonus: 3 }, extra))).toEqual(unmet);
  });

  it("[BUILD-041] bonuses to Strength for armor from two effects add up", () => {
    const b = wears([suit("HEAVY", HEAVY)], {
      effects: [strength("a", { bonus: 1 }), strength("b", { bonus: 2 })],
    });
    expect(athletics(b)).toEqual([]);
  });

  it("[BUILD-041] ponderous counts its own check penalty only when that is worse and unmet", () => {
    const ponderous = (armor: JsonObject, value = 0) =>
      initiative(
        wears([suit("HEAVY", armor, ["ponderous"])], {
          attributes: { strength: value },
        }),
      );
    const note = (n: number) => [
      `Initiative: -${n} item from item.suit (item:ponderous)`,
    ];
    expect(ponderous(HEAVY)).toEqual(note(2));
    expect(ponderous(HEAVY, 3)).toEqual(note(1));
    expect(ponderous({ strengthRequirement: 3 })).toEqual(note(1));
  });

  it("[BUILD-041] of two equal ponderous armors the one that counts gives the penalty", () => {
    const b = wear(
      [
        suit(
          "HEAVY",
          {
            exclusive: true,
            allowedBeside: { categories: ["ARMOR_CATEGORY_LIGHT"] },
          },
          ["ponderous"],
        ),
        suit("LIGHT", {}, ["ponderous"], {}, "scales"),
      ],
      worn("scales", "suit"),
    );
    expect(initiative(b)).toHaveLength(1);
    expect(initiative(b)[0]).toContain("item.suit");
  });

  it("[BUILD-041] bulwark is a situational Reflex line instead of Dexterity", () => {
    const bulwark = (traits: string[], dexterity = 1) => {
      const b = wears([suit("HEAVY", { dexCap: 0 }, traits)], {
        attributes: { dexterity },
      });
      expect(statOf(b, "save.reflex").total).toBe(dexterity);
      return own(b, "save.reflex");
    };
    expect(bulwark(["bulwark"])).toEqual([
      "+2 untyped item.suit/item:bulwark?",
    ]);
    expect(bulwark(["bulwark 4"])).toEqual([
      "+3 untyped item.suit/item:bulwark?",
    ]);
    expect(bulwark(["bulwark 4", "bulwark 5"])).toEqual([
      "+4 untyped item.suit/item:bulwark?",
    ]);
    expect(bulwark(["bulwark"], 4)).toEqual([
      "-1 untyped item.suit/item:bulwark?",
    ]);
    expect(bulwark([])).toEqual([]);
  });

  it("[BUILD-041] a trait that an effect adds or removes counts as changed", () => {
    const b = wears([suit("HEAVY", HEAVY, ["ponderous"])], {
      effects: [
        alter("c", {
          removeTraits: [{ name: "ponderous" }],
          addTraits: [{ name: "flexible" }],
        }),
      ],
    });
    expect(initiative(b)).toEqual([]);
    expect(athletics(b)).toEqual([]);
    expect(own(b, "skill.brawn")).toHaveLength(1);
  });
});

describe("shields", () => {
  const SHIELD = { acBonus: 2, coverAcBonus: 4, speedPenalty: 5 };
  const LINES = [
    "+2 circumstance item.board/item:ac-bonus?",
    "+4 circumstance item.board/item:cover-ac-bonus?",
  ];

  it("[BUILD-041] a wielded shield gives situational lines, and its Speed penalty, whatever the Strength", () => {
    const b = holds([board(SHIELD)], {
      attributes: { strength: 4 },
      inventory: [entry("board-1", { state: "wielded" })],
    });
    expect(own(b, "ac")).toEqual(LINES);
    expect(ac(b)).toBe(13);
    expect(ownLines(speedOf(b))).toEqual([
      "-5 untyped item.board/item:speed-penalty",
    ]);
    for (const state of ["worn", "carried", "elsewhere"] as const) {
      const b = holds([board(SHIELD)], {
        inventory: [entry("board-1", { state })],
      });
      expect(own(b, "ac")).toEqual([]);
      expect(speedOf(b).total).toBe(25);
    }
  });

  it("[BUILD-041] a held shield can't be raised and has no note about its hand, but keeps its Speed penalty", () => {
    for (const traits of [[], ["compact"], ["retractable"], ["hefty 2"]]) {
      const b = holds([board(SHIELD, traits)], {
        inventory: [entry("board-1", { state: "held" })],
      });
      expect(own(b, "ac")).toEqual([]);
      expect(statOf(b, "ac").notes).toEqual([]);
      expect(ownLines(speedOf(b))).toEqual([
        "-5 untyped item.board/item:speed-penalty",
      ]);
    }
  });

  it("[BUILD-041] the Take Cover line needs a bonus of the shield's own, which an effect can raise", () => {
    expect(own(holds([board({ acBonus: 1 })]), "ac")).toEqual([
      "+1 circumstance item.board/item:ac-bonus?",
    ]);
    const b = holds([board({ acBonus: 2, coverAcBonus: 2 })], {
      effects: [
        alter(
          "c",
          { shield: { coverAcBonus: 4 } },
          { kinds: ["ITEM_KIND_SHIELD"] },
        ),
      ],
    });
    expect(own(b, "ac")).toEqual(LINES);
  });

  const inArmor = (armor: JsonObject, traits: string[] = []) => [
    suit("LIGHT", { upgradeSlots: 1, ...armor }),
    board(SHIELD, traits, {
      installsInto: ["SLOT_KIND_UPGRADE"],
      installHost: [{ armor: [{}] }],
    }),
  ];
  const PLATING = { installsInto: ["SLOT_KIND_UPGRADE"] };

  it("[BUILD-041] a shield installed in worn armor can be raised, a retractable one too, and has no Speed penalty", () => {
    for (const traits of [[], ["retractable"]]) {
      const at = (state: "worn" | "held" | "carried") =>
        wears(inArmor({}, traits), {
          inventory: [
            entry("suit-1", { state }),
            entry("board-1", { in: "suit-1" }),
          ],
        });
      expect(own(at("worn"), "ac")).toEqual(LINES);
      expect(statOf(at("worn"), "ac").notes).toEqual([]);
      expect(speedOf(at("worn")).total).toBe(25);
      expect(own(at("carried"), "ac")).toEqual([]);
      expect(own(at("held"), "ac")).toEqual([]);
      expect(speedOf(at("held")).total).toBe(25);
      expect(statOf(at("held"), "ac").notes).toEqual([]);
      expect(at("worn").problems).toEqual([]);
    }
  });

  it("[BUILD-041] a shield in armor that doesn't count gives nothing, and one in armor allowed beside it can be raised", () => {
    const at = (allowedBeside: JsonObject) =>
      wear(
        [
          suit(
            "LIGHT",
            { exclusive: true, ...allowedBeside },
            [],
            {},
            "scales",
          ),
          ...inArmor({}, ["hefty 2"]),
        ],
        {
          inventory: [
            entry("scales-1", WORN),
            entry("suit-1", WORN),
            entry("board-1", { in: "suit-1" }),
          ],
        },
      );
    const refused = at({});
    expect(refused.problems.map((p) => p.kind)).toEqual(["two-armors"]);
    expect(own(refused, "ac")).toEqual([]);
    expect(statOf(refused, "ac").notes).toEqual([]);
    const beside = at({
      allowedBeside: { categories: ["ARMOR_CATEGORY_LIGHT"] },
    });
    expect(own(beside, "ac")).toEqual(LINES);
  });

  it("[BUILD-041] a shield in a shield mount has the note about the hand of that arm, and no other about a hand", () => {
    for (const traits of [["compact"], ["retractable"]]) {
      const b = wears(
        [
          item("suit", {
            armor: { category: "ARMOR_CATEGORY_LIGHT" },
            slots: [{ id: "arm", kind: "SLOT_KIND_SHIELD_MOUNT", count: 1 }],
          }),
          board(SHIELD, traits),
        ],
        {
          inventory: [
            entry("suit-1", WORN),
            entry("board-1", { in: "suit-1" }),
          ],
        },
      );
      expect(b.problems).toEqual([]);
      expect(own(b, "ac")).toEqual(LINES);
      expect(statOf(b, "ac").notes).toEqual([
        'Raising "board-1" needs the hand of the arm it is mounted on to be free, or to hold only a light object, which may be a wielded weapon.',
      ]);
    }
  });

  it("[BUILD-041] a shoddy shield that can be raised has one item penalty of 2 to AC, which is the same for cover", () => {
    const at = (state: "wielded" | "carried", shield: JsonObject = SHIELD) =>
      holds([board(shield)], {
        inventory: [entry("board-1", { state, shoddy: true })],
      });
    const b = at("wielded");
    const penalty = "-2 item item.board/item:shoddy?";
    expect(own(b, "ac")).toEqual([...LINES, penalty]);
    expect(ac(b)).toBe(13);
    expect(ownLines(speedOf(b))).toEqual([
      "-5 untyped item.board/item:speed-penalty",
    ]);
    expect(own(at("wielded", { coverAcBonus: 4 }), "ac")).toEqual([
      "+4 circumstance item.board/item:cover-ac-bonus?",
      penalty,
    ]);
    // Raising a shield that adds nothing to AC applies it to no DC.
    expect(own(at("wielded", {}), "ac")).toEqual([]);
    expect(own(at("carried"), "ac")).toEqual([]);
  });

  it("[BUILD-041] a shoddy suit's penalty applies once, beside a shoddy shield's line of the same type", () => {
    const b = wears([suit("LIGHT", PLUS), board(SHIELD)], {
      inventory: [
        entry("suit-1", { ...WORN, shoddy: true }),
        entry("board-1", { state: "wielded", shoddy: true }),
      ],
    });
    expect(ac(b)).toBe(12);
    const penalties = statOf(b, "ac").modifiers.filter((m) => m.value === -2);
    expect(
      penalties.map((m) => `${m.source} ${m.bonusType} ${m.status}`).toSorted(),
    ).toEqual(["item.board item situational", "item.suit item applied"]);
  });

  it("[BUILD-041] a shield in a body slot that stands for armor can be raised", () => {
    const slot = (extra: JsonObject): JsonObject => ({
      id: "gives-rig",
      activation: "ACTIVATION_PASSIVE",
      grantSlot: {
        slot: { id: "rig", kind: "SLOT_KIND_UPGRADE", count: 1, ...extra },
        body: true,
      },
    });
    const at = (extra: JsonObject) =>
      own(
        holds([board(SHIELD, [], PLATING)], {
          effects: [slot(extra)],
          inventory: [entry("board-1", { in: "body", slot: "rig" })],
        }),
        "ac",
      );
    expect(at({ standsFor: "ITEM_KIND_ARMOR" })).toEqual(LINES);
    expect(at({})).toEqual([]);
  });

  it("[BUILD-041] an implanted shield can be raised", () => {
    const b = holds([board(SHIELD, [], { augmentation: true })], {
      inventory: [entry("board-1", { state: "implanted" })],
    });
    expect(own(b, "ac")).toEqual(LINES);
    expect(speedOf(b).total).toBe(25);
  });

  it("[BUILD-041] a granted shield that needs no hands can be raised while it is worn", () => {
    const at = (body: JsonObject, traits: string[] = []) =>
      own(
        wear([board(SHIELD, traits, body)], {
          effects: [
            grantFixed("g", "item.board", { state: "ITEM_STATE_WORN" }),
          ],
        }),
        "ac",
      );
    expect(at({ hands: 0 })).toEqual(LINES);
    expect(at({ hands: 0 }, ["retractable"])).toEqual([]);
    expect(at({ hands: 1 })).toEqual([]);
    expect(at({})).toEqual([]);
    const carried = wear([board(SHIELD, [], { hands: 0 })], {
      effects: [grantFixed("g", "item.board")],
    });
    expect(own(carried, "ac")).toEqual([]);
    const bought = holds([board(SHIELD, [], { hands: 0 })], worn("board"));
    expect(own(bought, "ac")).toEqual([]);
  });

  it("[BUILD-041] a shield in a wielded weapon has the line, the Speed penalty and the note of its parry", () => {
    const gun = item("gun", {
      hands: 1,
      weapon: { category: "WEAPON_CATEGORY_SIMPLE", upgradeSlots: 1 },
    });
    const at = (state: "wielded" | "carried") =>
      wear([gun, board(SHIELD, [], PLATING)], {
        inventory: [
          entry("gun-1", { state }),
          entry("board-1", { in: "gun-1" }),
        ],
      });
    expect(own(at("wielded"), "ac")).toEqual(LINES);
    expect(speedOf(at("wielded")).total).toBe(20);
    expect(statOf(at("wielded"), "ac").notes).toEqual([
      '"board-1" is installed in "gun-1": only the parry action of "gun-1" raises it.',
    ]);
    expect(own(at("carried"), "ac")).toEqual([]);
    expect(statOf(at("carried"), "ac").notes).toEqual([]);
  });

  it("[BUILD-041] a shield on a companion gives nothing", () => {
    const b = holds([board(SHIELD)], {
      inventory: [entry("board-1", { in: "companion:rex", state: "held" })],
    });
    expect(own(b, "ac")).toEqual([]);
    expect(speedOf(b).total).toBe(25);
  });

  it("[BUILD-041] a shield without an AC bonus has no such line, and one whose bonus for cover is 0 has that one", () => {
    expect(own(holds([board({ coverAcBonus: 0 })]), "ac")).toEqual([
      "+0 circumstance item.board/item:cover-ac-bonus?",
    ]);
  });

  it("[BUILD-041] a compact shield that isn't in hand itself needs no note about the hand", () => {
    const gun = item("gun", {
      hands: 1,
      weapon: { category: "WEAPON_CATEGORY_SIMPLE", upgradeSlots: 1 },
    });
    const inGun = wear([gun, board(SHIELD, ["compact"], PLATING)], {
      inventory: [
        entry("gun-1", { state: "wielded" }),
        entry("board-1", { in: "gun-1" }),
      ],
    });
    expect(statOf(inGun, "ac").notes).toHaveLength(1);
    const implanted = holds(
      [board(SHIELD, ["compact"], { augmentation: true })],
      {
        inventory: [entry("board-1", { state: "implanted" })],
      },
    );
    expect(own(implanted, "ac")).toEqual(LINES);
    expect(statOf(implanted, "ac").notes).toEqual([]);
  });

  describe("cover from a hefty shield", () => {
    const COVER = "+4 circumstance item.board/item:greater-cover?";
    const STATS = ["save.reflex", "skill.stealth"] as const;
    const coverOf = (b: Build) => STATS.map((id) => own(b, id));

    it("[BUILD-061] a hefty shield gives situational lines on Reflex and Stealth, outside the totals", () => {
      const b = holds([board(SHIELD, ["hefty 2"])]);
      expect(coverOf(b)).toEqual([[COVER], [COVER]]);
      expect(own(b, "ac")).toEqual(LINES);
      const plain = holds([board(SHIELD)]);
      for (const id of STATS)
        expect(statOf(b, id).total).toBe(statOf(plain, id).total);
      for (const id of ["save.fortitude", "save.will", "skill.acrobatics"])
        expect(own(b, id)).toEqual([]);
    });

    it("[BUILD-061] each of the two stats has a note on what the line applies to", () => {
      const b = holds([board(SHIELD, ["hefty 2"])]);
      expect(STATS.map((id) => statOf(b, id).notes)).toEqual([
        [
          'Taking Cover behind "board-1" helps only Reflex saves against area effects.',
        ],
        [
          'Taking Cover behind "board-1" helps only Stealth checks to Hide or otherwise avoid detection, but not to Sneak, which gets the +2 of standard cover.',
        ],
      ]);
    });

    it("[BUILD-061] the line and its note are on the DC of Stealth, not on that of Reflex", () => {
      const b = holds([board(SHIELD, ["hefty 2"])]);
      const plain = holds([board(SHIELD)]);
      expect(STATS.map((id) => own(b, `dc.${id}`))).toEqual([[], [COVER]]);
      expect(STATS.map((id) => statOf(b, `dc.${id}`).notes)).toEqual([
        [],
        statOf(b, "skill.stealth").notes,
      ]);
      for (const id of STATS) {
        expect(statOf(b, `dc.${id}`).total).toBe(10 + statOf(b, id).total);
        expect(statOf(plain, `dc.${id}`).notes).toEqual([]);
      }
    });

    it("[BUILD-022] [BUILD-061] the DCs keep the other modifiers of their checks, without the other notes", () => {
      const nimble = (target: JsonObject, id: string) => [
        {
          id,
          activation: "ACTIVATION_TOGGLED",
          modifier: {
            selector: target,
            bonusType: "BONUS_TYPE_CIRCUMSTANCE",
            value: { constant: 1 },
          },
        },
        {
          id: `${id}-note`,
          activation: "ACTIVATION_PASSIVE",
          note: {
            selector: target,
            text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Quick." },
          },
        },
      ];
      const b = holds(
        [
          board(SHIELD, ["hefty 2"]),
          feat("feat.nimble", "GENERAL", {}, [
            ...nimble({ target: "SELECTOR_TARGET_SAVE", key: "reflex" }, "r"),
            ...nimble(
              { target: "SELECTOR_TARGET_SKILL", key: "skill.stealth" },
              "s",
            ),
          ]),
        ],
        { feats: ["feat.nimble"] },
      );
      expect(
        STATS.map((id) =>
          statOf(b, `dc.${id}`)
            .modifiers.map((m) => m.effectId)
            .toSorted(),
        ),
      ).toEqual([["r"], ["item:greater-cover", "s"]]);
      expect(statOf(b, "dc.skill.stealth").notes).not.toContain("Quick.");
    });

    it("[BUILD-061] a shield without the trait raises AC only, whatever its bonus for taking cover", () => {
      const b = holds([board(SHIELD)]);
      expect(own(b, "ac")).toEqual(LINES);
      expect(coverOf(b)).toEqual([[], []]);
      expect(STATS.flatMap((id) => statOf(b, id).notes)).toEqual([]);
    });

    it("[BUILD-061] a hefty shield that prints no bonus for taking cover raises AC by 4 as well", () => {
      const b = holds([board({ acBonus: 2 }, ["hefty 3"])]);
      expect(own(b, "ac")).toEqual(LINES);
      expect(coverOf(b)).toEqual([[COVER], [COVER]]);
      expect(own(holds([board({ acBonus: 2 })]), "ac")).toEqual([LINES[0]]);
    });

    it("[BUILD-061] a hefty shield's own bonus for taking cover decides its one line on AC", () => {
      const b = holds([board({ acBonus: 2, coverAcBonus: 5 }, ["hefty 3"])]);
      expect(own(b, "ac")).toEqual([
        LINES[0],
        "+5 circumstance item.board/item:cover-ac-bonus?",
      ]);
    });

    it("[BUILD-061] a hefty shield that can't be raised gives no cover", () => {
      for (const state of ["held", "worn", "carried"] as const) {
        const b = holds([board(SHIELD, ["hefty 2"])], {
          inventory: [entry("board-1", { state })],
        });
        expect(coverOf(b)).toEqual([[], []]);
        expect(STATS.flatMap((id) => statOf(b, id).notes)).toEqual([]);
      }
    });

    it("[BUILD-061] the shield's AC bonuses and its condition don't change the cover", () => {
      const b = holds([board({ coverAcBonus: 5 }, ["hefty 2"])], {
        inventory: [entry("board-1", { state: "wielded", shoddy: true })],
      });
      expect(coverOf(b)).toEqual([[COVER], [COVER]]);
      expect(coverOf(holds([board({}, ["hefty"])]))).toEqual([
        [COVER],
        [COVER],
      ]);
    });

    it("[BUILD-023] [BUILD-061] the line leaves another circumstance bonus applied", () => {
      const b = holds(
        [
          board(SHIELD, ["hefty 2"]),
          feat("feat.nimble", "GENERAL", {}, [
            {
              id: "m",
              activation: "ACTIVATION_PASSIVE",
              modifier: {
                selector: { target: "SELECTOR_TARGET_SAVE", key: "reflex" },
                bonusType: "BONUS_TYPE_CIRCUMSTANCE",
                value: { constant: 1 },
              },
            },
          ]),
        ],
        { feats: ["feat.nimble"] },
      );
      expect(
        statOf(b, "save.reflex")
          .modifiers.map((m) => `${m.value} ${m.bonusType} ${m.status}`)
          .toSorted(),
      ).toEqual(["1 circumstance applied", "4 circumstance situational"]);
    });

    it("[BUILD-061] [BUILD-049] an uncommon shield's cover lines are unverified", () => {
      const marks = (top: JsonObject) => {
        const b = wears([board(SHIELD, ["hefty 2"], {}, top)], wielded());
        // A line and a note on each of the two stats.
        expect(doubted("item:greater-cover")).toEqual(
          Array.from({ length: 4 }, () => top === UNCOMMON),
        );
        return STATS.flatMap((id) =>
          statOf(b, id).modifiers.map((m) => m.unverified ?? false),
        );
      };
      expect(marks(UNCOMMON)).toEqual([true, true]);
      expect(marks({})).toEqual([false, false]);
    });
  });

  it("[BUILD-041] hefty, compact and retractable shields have notes", () => {
    const notes = (trait: string, value = 0) => {
      const b = holds([board(SHIELD, [trait])], {
        attributes: { strength: value },
      });
      const { notes: found } = statOf(b, "ac");
      for (const n of found)
        expect(b.sheet.notes.filter(({ id }) => id === n)).toHaveLength(1);
      return found;
    };
    const cover = 'While "board-1" is raised, its wielder has standard cover.';
    const slow = 'Raising "board-1" takes 2 actions at this Strength modifier.';
    const hand =
      'Raising "board-1" needs its hand to be free, or to hold only a light object that isn\'t wielded.';
    expect(notes("hefty 2", 1)).toEqual([cover, slow]);
    expect(notes("hefty 2", 2)).toEqual([cover]);
    expect(notes("hefty", 4)).toEqual([cover, slow]);
    expect(notes("compact")).toEqual([hand]);
    expect(notes("retractable")).toEqual([hand]);
    expect(notes("tech")).toEqual([]);
  });
});

describe("what is unverified", () => {
  const CHANGE = (fields: JsonObject, extra: JsonObject = {}) =>
    rare(alter("c", { armor: fields }, { armor: [{}] }, extra));
  const RARE = { feats: ["feat.rare"] };
  const flags = (b: Build) =>
    ["ac", "skill.athletics", "skill.insight", "perception"]
      .filter((id) => statOf(b, id).unverified)
      .concat(speedOf(b).unverified ? ["speed"] : []);

  it("[BUILD-041] uncommon armor marks AC and what it penalizes, and nothing else", () => {
    const b = wears([
      suit("HEAVY", { ...HEAVY, ...PLUS, speedPenalty: 5 }, [], UNCOMMON),
    ]);
    expect(flags(b)).toEqual(["ac", "skill.athletics", "speed"]);
    // A suit with no number of its own leaves every total as it is.
    expect(flags(wears([suit("LIGHT", {}, [], UNCOMMON)]))).toEqual([]);
  });

  it("[BUILD-041] an uncommon second suit marks nothing of the one that counts", () => {
    const b = wears([suit("LIGHT", { ...PLUS, dexCap: 0 }, [], UNCOMMON)], {
      attributes: { dexterity: 1 },
      inventory: [entry("suit-1", WORN), entry("suit-2", { state: "carried" })],
      effects: [],
    });
    // The cap takes as much as the bonus gives.
    expect(flags(b)).toEqual([]);
    const other = wears(
      [suit("LIGHT", PLUS), suit("HEAVY", HEAVY, [], UNCOMMON, "plate")],
      {
        inventory: [
          entry("suit-1", WORN),
          entry("plate-1", { state: "carried" }),
        ],
      },
    );
    expect(flags(other)).toEqual([]);
  });

  it("[BUILD-041] a penalty that only an unverified thing removes is a line of 0", () => {
    const armor = suit("HEAVY", { ...HEAVY, speedPenalty: 5 });
    const b = wears([armor, rare(strength("s", { bonus: 3 }))], RARE);
    expect(athletics(b)).toEqual(["+0 untyped item.suit/item:check-penalty"]);
    expect(ownLines(speedOf(b))).toEqual([
      "+0 untyped item.suit/item:speed-penalty",
    ]);
    expect(speedOf(b).modifiers[0]?.value).toBe(0);
    expect(flags(b)).toEqual(["skill.athletics", "speed"]);
    expect(statOf(b, "skill.athletics").notes).toEqual([]);
    const shoddy = wears(
      [
        suit("HEAVY", { strengthRequirement: 3 }),
        CHANGE({ strengthRequirement: 0 }),
      ],
      { ...RARE, inventory: [entry("suit-1", { ...WORN, shoddy: true })] },
    );
    expect(athletics(shoddy)).toEqual([
      "+0 untyped item.suit/item:check-penalty",
    ]);
    const flexible = wears(
      [armor, rare(alter("c", { addTraits: [{ name: "flexible" }] }))],
      RARE,
    );
    expect(athletics(flexible)).toEqual([
      "+0 untyped item.suit/item:check-penalty",
    ]);
    const changed = wears([armor, CHANGE({ strengthRequirement: 0 })], RARE);
    expect(flags(changed)).toEqual(["skill.athletics", "speed"]);
  });

  it("[BUILD-041] an unverified effect that changes no penalty marks none", () => {
    const armor = suit("HEAVY", { ...HEAVY, speedPenalty: 5 });
    const weak = wears([armor, rare(strength("s", { bonus: 1 }))], RARE);
    expect(flags(weak)).toEqual([]);
    const strong = wears([armor, rare(strength("s", { bonus: 1 }))], {
      ...RARE,
      attributes: { strength: 3 },
    });
    expect(flags(strong)).toEqual([]);
    // A suit without penalties has none to doubt.
    const light = wears(
      [suit("LIGHT", PLUS), rare(strength("s", { bonus: 1 }))],
      RARE,
    );
    expect(flags(light)).toEqual([]);
  });

  it("[BUILD-041] an initiative line says when it is unverified, and one of 0 that only something unverified removes", () => {
    const lines = (change: JsonObject, printed: string[]) => {
      const b = wears(
        [suit("HEAVY", HEAVY, printed), rare(alter("c", change))],
        RARE,
      );
      expect(b.sheet.initiative.map((m) => [m.value, m.unverified])).toEqual(
        initiative(b).map((n) => [
          Number(/: ([-+]\d+)/.exec(n)?.[1]),
          n.endsWith("unverified"),
        ]),
      );
      return initiative(b);
    };
    const tail = "item from item.suit (item:ponderous)";
    const removed = { removeTraits: [{ name: "ponderous" }] };
    const added = { addTraits: [{ name: "ponderous" }] };
    expect(lines(removed, ["ponderous"])).toEqual([
      `Initiative: +0 ${tail}, unverified`,
    ]);
    expect(lines(added, [])).toEqual([`Initiative: -2 ${tail}, unverified`]);
    expect(lines(added, ["ponderous"])).toEqual([`Initiative: -2 ${tail}`]);
    expect(lines(removed, [])).toEqual([]);
  });

  const HEAVY_SUIT = { ...HEAVY, ...PLUS, acBonus: 5, speedPenalty: 10 };
  const traits = (change: JsonObject) => rare(alter("c", change));

  it("[BUILD-041] an unverified trait marks only the numbers that differ for it", () => {
    const plain = (change: JsonObject, printed: string[] = ["ponderous"]) =>
      flags(wears([suit("HEAVY", HEAVY_SUIT, printed), traits(change)], RARE));
    expect(plain({ addTraits: [{ name: "bulwark" }] })).toEqual([]);
    expect(plain({ removeTraits: [{ name: "ponderous" }] })).toEqual([]);
    expect(plain({ addTraits: [{ name: "flexible" }] })).toEqual([
      "skill.athletics",
    ]);
    expect(
      plain({ removeTraits: [{ name: "flexible" }] }, ["flexible"]),
    ).toEqual(["skill.athletics"]);
  });

  it("[BUILD-041] an unverified change of one statistic marks only what reads it", () => {
    const at = (change: JsonObject, how: Wearer = {}) =>
      flags(
        wears([suit("HEAVY", HEAVY_SUIT), CHANGE(change)], { ...RARE, ...how }),
      );
    expect(at({ checkPenalty: 1 })).toEqual(["skill.athletics"]);
    expect(at({ speedPenalty: 5 })).toEqual(["speed"]);
    expect(at({ acBonusIncrease: 1 })).toEqual(["ac"]);
    expect(at({ dexCap: 1 })).toEqual([]);
    const capped = suit("HEAVY", { ...HEAVY_SUIT, dexCap: 0 });
    expect(
      flags(
        wears([capped, CHANGE({ dexCap: 1 })], {
          ...RARE,
          attributes: { dexterity: 1 },
        }),
      ),
    ).toEqual(["ac"]);
  });

  it("[BUILD-041] an unverified category marks AC when the rank or a modifier differs for it", () => {
    const at = (effects: JsonObject[] = []) =>
      flags(
        wears(
          [
            suit("LIGHT", PLUS),
            CHANGE({ category: "ARMOR_CATEGORY_UNARMORED" }),
          ],
          { ...RARE, effects },
        ),
      );
    expect(at()).toEqual([]);
    expect(at([UNARMORED])).toEqual(["ac"]);
    const expert: JsonObject = {
      id: "expert",
      activation: "ACTIVATION_PASSIVE",
      grantProficiency: {
        selector: {
          target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
          armor: { categories: ["ARMOR_CATEGORY_LIGHT"] },
        },
        rank: "PROFICIENCY_RANK_EXPERT",
      },
    };
    expect(at([expert])).toEqual(["ac"]);
  });

  it("[BUILD-041] a penalty that a verified change removes has no line, whatever else is unverified", () => {
    const b = wears(
      [
        suit("HEAVY", HEAVY_SUIT),
        rare(alter("c", { addTraits: [{ name: "flexible" }] })),
      ],
      { ...RARE, effects: [alter("v", { armor: { speedPenalty: 0 } })] },
    );
    expect(ownLines(speedOf(b))).toEqual([]);
    expect(flags(b)).toEqual(["skill.athletics"]);
  });

  it("[BUILD-041] a toggled change doesn't count as a verified one", () => {
    const b = wears([suit("HEAVY", HEAVY_SUIT), CHANGE({ checkPenalty: 0 })], {
      ...RARE,
      effects: [
        alter("v", { armor: { checkPenalty: 1 } }, undefined, {
          activation: "ACTIVATION_TOGGLED",
        }),
      ],
    });
    expect(athletics(b)).toEqual(["+0 untyped item.suit/item:check-penalty"]);
    expect(flags(b)).toEqual(["skill.athletics"]);
  });

  it("[BUILD-041] beside a verified change of the same statistic, an unverified one marks what differs from it", () => {
    const at = (value: number) =>
      wears([suit("HEAVY", HEAVY_SUIT), CHANGE({ checkPenalty: value })], {
        ...RARE,
        effects: [alter("v", { armor: { checkPenalty: 1 } })],
      });
    expect(flags(at(3))).toEqual(["skill.athletics"]);
    expect(flags(at(1))).toEqual([]);
    expect(flags(at(0))).toEqual(["skill.athletics"]);
    expect(athletics(at(0))).toEqual([
      "+0 untyped item.suit/item:check-penalty",
    ]);
  });

  it("[BUILD-041] a trait that an unverified choice adds marks only what reads it", () => {
    const kit = item(
      "kit",
      {},
      {
        effects: [
          {
            id: "form",
            activation: "ACTIVATION_PASSIVE",
            choiceSet: {
              id: "form",
              count: { constant: 1 },
              optionList: {
                options: [{ id: "a", label: "A", trait: { name: "flexible" } }],
              },
            },
          },
          alter("c", { traitsChoice: "form" }),
        ],
        ...UNCOMMON,
      },
    );
    const b = wears([suit("HEAVY", HEAVY_SUIT), kit], {
      inventory: [
        entry("suit-1", WORN),
        entry("kit-1", {
          ...WORN,
          choices: [
            { slot: "item.kit/form", level: 0, picks: [{ option: "a" }] },
          ],
        }),
      ],
    });
    expect(athletics(b)).toEqual(["+0 untyped item.suit/item:check-penalty"]);
    expect(flags(b)).toEqual(["skill.athletics"]);
  });

  const scales = (stats: JsonObject, printed: string[], top: JsonObject) =>
    suit(
      "LIGHT",
      {
        exclusive: true,
        allowedBeside: { categories: ["ARMOR_CATEGORY_LIGHT"] },
        ...stats,
      },
      printed,
      top,
      "scales",
    );

  it("[BUILD-041] unverified armor that takes the place of other armor marks the penalties that other armor would give", () => {
    const at = (top: JsonObject, stats: JsonObject = {}) =>
      wears(
        [
          scales(stats, [], top),
          suit("LIGHT", { checkPenalty: 1, speedPenalty: 10 }),
        ],
        worn("suit", "scales"),
      );
    const b = at(UNCOMMON);
    expect(speedOf(b).total).toBe(25);
    expect(ownLines(speedOf(b))).toEqual([
      "+0 untyped item.suit/item:speed-penalty",
    ]);
    expect(athletics(b)).toEqual(["+0 untyped item.suit/item:check-penalty"]);
    expect(flags(b)).toEqual(["skill.athletics", "speed"]);
    expect(flags(at({}))).toEqual([]);
    expect(ownLines(speedOf(at({})))).toEqual([]);
    const own10 = at(UNCOMMON, { speedPenalty: 10 });
    expect(ownLines(speedOf(own10))).toEqual([
      "-10 untyped item.scales/item:speed-penalty",
      "+0 untyped item.suit/item:speed-penalty",
    ]);
    expect(flags(own10)).not.toContain("speed");
  });

  it("[BUILD-041] the initiative penalty and the Reflex line are unverified when they would differ without what is", () => {
    const both = ["ponderous", "bulwark 4"];
    const marks = () => [doubted("item:ponderous"), doubted("item:bulwark")];
    wears([suit("HEAVY", HEAVY_SUIT, both)]);
    expect(marks()).toEqual([[false], [false]]);
    const strong = wears(
      [suit("HEAVY", HEAVY_SUIT, both), rare(strength("s", { bonus: 3 }))],
      RARE,
    );
    expect(initiative(strong)).toEqual([
      "Initiative: -1 item from item.suit (item:ponderous), unverified",
    ]);
    expect(marks()).toEqual([[false], [false]]);
    const slowed = wears(
      [
        suit("HEAVY", HEAVY_SUIT, ["bulwark"]),
        traits({ addTraits: [{ name: "ponderous" }] }),
      ],
      RARE,
    );
    expect(initiative(slowed)).toEqual([
      "Initiative: -2 item from item.suit (item:ponderous), unverified",
    ]);
    wears([suit("HEAVY", HEAVY_SUIT, both, UNCOMMON)]);
    expect(marks()).toEqual([[true], [true]]);
    // Beside the armor that counts too.
    const over = (top: JsonObject) =>
      wears(
        [scales({}, [], {}), suit("LIGHT", HEAVY, both, top)],
        worn("scales", "suit"),
      );
    over(UNCOMMON);
    expect(marks()).toEqual([[true], [true]]);
    over({});
    expect(marks()).toEqual([[false], [false]]);
    // The worse of two, when the other would give less.
    wears(
      [scales({}, both, UNCOMMON), suit("LIGHT", HEAVY, both)],
      worn("scales", "suit"),
    );
    expect(marks()).toEqual([[false], [true]]);
  });

  it("[BUILD-041] what unverified armor and an unverified change each give alone is unverified", () => {
    const b = wears(
      [
        scales({}, [], {}),
        suit("LIGHT", {}, ["ponderous"], UNCOMMON),
        rare(
          alter(
            "c",
            { addTraits: [{ name: "ponderous" }] },
            { itemIds: ["item.scales"] },
          ),
        ),
      ],
      { ...RARE, ...worn("scales", "suit") },
    );
    expect(initiative(b)).toEqual([
      "Initiative: -1 item from item.scales (item:ponderous), unverified",
    ]);
  });

  it("[BUILD-041] what an unverified threshold and an unverified change each take away alone is unverified", () => {
    const b = wears(
      [
        suit("HEAVY", HEAVY),
        rare(
          alter("c", { armor: { strengthRequirement: 0 } }),
          strength("s", { bonus: 3 }),
        ),
      ],
      RARE,
    );
    expect(athletics(b)).toEqual(["+0 untyped item.suit/item:check-penalty"]);
    expect(flags(b)).toEqual(["skill.athletics"]);
  });

  it("[BUILD-041] an unverified threshold leaves lines of 0 beside verified changes", () => {
    const b = wears(
      [
        suit("HEAVY", HEAVY_SUIT, ["ponderous"]),
        rare(
          alter("c", { armor: { speedPenalty: 5 } }),
          strength("s", { bonus: 3 }),
        ),
      ],
      { ...RARE, effects: [alter("v", { armor: { speedPenalty: 5 } })] },
    );
    expect(ownLines(speedOf(b))).toEqual([
      "+0 untyped item.suit/item:speed-penalty",
    ]);
    expect(athletics(b)).toEqual(["+0 untyped item.suit/item:check-penalty"]);
    const weak = wears(
      [suit("HEAVY", HEAVY_SUIT, ["ponderous"]), CHANGE({ speedPenalty: 5 })],
      { ...RARE, effects: [alter("v", { armor: { speedPenalty: 5 } })] },
    );
    expect(flags(weak)).toEqual([]);
    expect(doubted("item:ponderous")).toEqual([false]);
  });

  it("[BUILD-041] a change whose predicate fails, or that is of other armor, doesn't count beside another", () => {
    const at = (unverified: JsonObject[], verified: JsonObject) =>
      flags(
        wears([suit("HEAVY", HEAVY_SUIT), rare(...unverified)], {
          ...RARE,
          effects: [verified],
        }),
      );
    const speedOnly = alter("c", { armor: { speedPenalty: 5 } });
    const check = { armor: { checkPenalty: 1 } };
    const never = {
      when: {
        not: { term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.fixture" } },
      },
    };
    expect(at([speedOnly], alter("v", check))).toEqual(["speed"]);
    expect(
      at([speedOnly, alter("d", check, undefined, never)], alter("v", check)),
    ).toEqual(["speed"]);
    const ofLight = { armor: [{ categories: ["ARMOR_CATEGORY_LIGHT"] }] };
    expect(at([alter("d", check, ofLight)], alter("v", check))).toEqual([]);
  });

  it("[BUILD-041] a trait that a verified change removes stays removed without what is unverified", () => {
    const b = wears(
      [
        suit("HEAVY", HEAVY_SUIT, ["flexible"]),
        traits({ addTraits: [{ name: "bulwark" }] }),
      ],
      {
        ...RARE,
        effects: [alter("v", { removeTraits: [{ name: "flexible" }] })],
      },
    );
    expect(athletics(b)).toEqual(["-2 untyped item.suit/item:check-penalty"]);
    expect(flags(b)).toEqual([]);
  });

  it("[BUILD-041] a cap that only an unverified change sets marks AC", () => {
    const b = wears([suit("HEAVY", HEAVY_SUIT), CHANGE({ dexCap: 0 })], {
      ...RARE,
      attributes: { dexterity: 1 },
    });
    expect(flags(b)).toContain("ac");
  });

  it("[BUILD-041] an unverified change of a shield doesn't mark the Speed penalty it can't change", () => {
    const b = holds(
      [
        board({ acBonus: 2, speedPenalty: 5 }),
        rare(
          alter(
            "c",
            { addTraits: [{ name: "hefty", value: "1" }] },
            { itemIds: ["item.board"] },
          ),
        ),
      ],
      RARE,
    );
    expect(statOf(b, "ac").notes.join()).toContain("standard cover");
    expect(ownLines(speedOf(b))).toEqual([
      "-5 untyped item.board/item:speed-penalty",
    ]);
    expect(flags(b)).toEqual([]);
  });

  it("[BUILD-041] an uncommon shield marks its Speed penalty, and AC not at all", () => {
    const b = holds([board({ acBonus: 2, speedPenalty: 5 }, [], {}, UNCOMMON)]);
    expect(flags(b)).toEqual(["speed"]);
  });

  it("[BUILD-041] an unverified modifier marks AC, and an unverified carried suit of the same kind doesn't", () => {
    const suits = suit("LIGHT", { dexCap: 0 });
    const how = { ...RARE, attributes: { dexterity: 1 } };
    const b = (effect: JsonObject) =>
      wears([suits, rare(effect)], {
        ...how,
        grantedGear: [{ of: "granted:item.suit", state: "carried" }],
      });
    expect(flags(b(modifier("m", "AC", 1)))).toEqual(["ac"]);
    expect(flags(b(grantFixed("g", "item.suit")))).toEqual([]);
  });

  /** Armor that a better grade makes protect more and penalize less. */
  const graded = (printed: string[] = []) => {
    const at = (grade: string, stats: JsonObject) =>
      variant(grade, {
        armor: { category: "ARMOR_CATEGORY_HEAVY", ...HEAVY_SUIT, ...stats },
      });
    return suit("HEAVY", HEAVY_SUIT, printed, {
      item: {
        armor: { category: "ARMOR_CATEGORY_HEAVY", ...HEAVY_SUIT },
        variants: [
          at("COMMERCIAL", { checkPenalty: 3 }),
          at("TACTICAL", { acBonus: 6, speedPenalty: 5 }),
          at("ADVANCED", { acBonus: 7, speedPenalty: 5 }),
        ],
      },
    });
  };
  const EVERY = { armor: [{}] };

  it("[BUILD-041] an unverified change of grade marks AC and every penalty that differs by grade", () => {
    const listed = wears([graded()]);
    expect(own(listed, "ac")).toEqual(["+5 item item.suit/item:ac-bonus"]);
    expect(flags(listed)).toEqual([]);
    const b = wears(
      [graded(["ponderous", "bulwark"]), rare(upgrade("TACTICAL", EVERY))],
      RARE,
    );
    expect(own(b, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
    expect(athletics(b)).toEqual(["-2 untyped item.suit/item:check-penalty"]);
    expect(ownLines(speedOf(b))).toEqual([
      "-5 untyped item.suit/item:speed-penalty",
    ]);
    expect(flags(b)).toEqual(["ac", "skill.athletics", "speed"]);
    expect(initiative(b)).toEqual([
      "Initiative: -2 item from item.suit (item:ponderous), unverified",
    ]);
    expect(doubted("item:bulwark")).toEqual([false]);
    const granted = wears([graded(), rare(upgrade("TACTICAL", EVERY))], {
      ...RARE,
      effects: [grantFixed("g", "item.suit")],
      inventory: [],
      grantedGear: [{ of: "granted:item.suit", state: "worn" }],
    });
    expect(own(granted, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
    expect(flags(granted)).toEqual(["ac", "skill.athletics", "speed"]);
  });

  it("[BUILD-041] an unverified change of grade counts although the item no longer matches it", () => {
    const at = (items: JsonObject) =>
      flags(wears([graded(), rare(upgrade("TACTICAL", items))], RARE));
    expect(at({ ...EVERY, grades: ["ITEM_GRADE_COMMERCIAL"] })).toEqual([
      "ac",
      "skill.athletics",
      "speed",
    ]);
    // A verified change of the grade that the unverified one gave.
    const kit = item(
      "kit",
      {},
      { effects: [upgrade("ADVANCED", { grades: ["ITEM_GRADE_TACTICAL"] })] },
    );
    const chained = wears(
      [
        graded(),
        kit,
        rare(upgrade("TACTICAL", { grades: ["ITEM_GRADE_COMMERCIAL"] })),
      ],
      { ...RARE, ...worn("suit", "kit") },
    );
    expect(own(chained, "ac")).toEqual(["+7 item item.suit/item:ac-bonus"]);
    expect(flags(chained)).toEqual(["ac", "skill.athletics", "speed"]);
  });

  it("[BUILD-041] a change of grade marks nothing when it is verified, is of other items or doesn't apply", () => {
    const tactical = upgrade("TACTICAL", EVERY);
    const verified = wears([graded()], { effects: [tactical] });
    expect(own(verified, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
    expect(flags(verified)).toEqual([]);
    const listed = (grade: string) => ({
      inventory: [entry("suit-1", { ...WORN, grade })],
    });
    const at = (effect: JsonObject, how: Wearer = listed("tactical")) =>
      flags(wears([graded(), rare(effect)], { ...RARE, ...how }));
    expect(at(upgrade("TACTICAL", { itemIds: ["item.other"] }))).toEqual([]);
    expect(
      at(upgrade("TACTICAL", EVERY, { activation: "ACTIVATION_TOGGLED" })),
    ).toEqual([]);
    const when = (term: JsonObject) =>
      at(upgrade("TACTICAL", EVERY, { when: { term } }));
    expect(when({ kind: "TERM_KIND_HAS_ENTITY", value: "item.other" })).toEqual(
      [],
    );
    // A grade can't depend on the loadout, so this one is skipped with a problem.
    expect(
      when({ kind: "TERM_KIND_ARMOR_CATEGORY", value: "ARMOR_CATEGORY_HEAVY" }),
    ).toEqual([]);
    // The suit is listed with a higher grade, which nothing gave it.
    expect(
      at(
        upgrade("TACTICAL", { grades: ["ITEM_GRADE_COMMERCIAL"] }),
        listed("advanced"),
      ),
    ).toEqual([]);
    // The file sets the grade of a granted suit, which then no change reaches.
    const granted = wears([graded(), rare(tactical)], {
      ...RARE,
      effects: [grantFixed("g", "item.suit")],
      inventory: [],
      grantedGear: [
        { of: "granted:item.suit", state: "worn", grade: "tactical" },
      ],
    });
    expect(own(granted, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
    expect(flags(granted)).toEqual([]);
  });

  it("[BUILD-041] an unverified change to the grade that verified ones give marks nothing", () => {
    const tactical = upgrade("TACTICAL", EVERY);
    const at = (unverified: JsonObject, how: Wearer) =>
      flags(wears([graded(), rare(unverified)], { ...RARE, ...how }));
    expect(
      at(tactical, {
        inventory: [entry("suit-1", { ...WORN, grade: "tactical" })],
      }),
    ).toEqual([]);
    expect(at(tactical, { effects: [tactical] })).toEqual([]);
    // The verified change comes after the unverified one, and replaces it.
    const kit = item("kit", {}, { effects: [upgrade("ADVANCED", EVERY)] });
    const last = wears([graded(), kit, rare(tactical)], {
      ...RARE,
      ...worn("suit", "kit"),
    });
    expect(own(last, "ac")).toEqual(["+7 item item.suit/item:ac-bonus"]);
    expect(flags(last)).toEqual([]);
  });

  it("[BUILD-041] a penalty that an unverified grade removes is an unverified line of 0", () => {
    const at = (grade: string, stats: JsonObject) =>
      variant(grade, {
        armor: { category: "ARMOR_CATEGORY_HEAVY", ...HEAVY_SUIT, ...stats },
      });
    const armor = suit("HEAVY", HEAVY_SUIT, [], {
      item: {
        armor: { category: "ARMOR_CATEGORY_HEAVY", ...HEAVY_SUIT },
        variants: [
          at("COMMERCIAL", {}),
          at("TACTICAL", { checkPenalty: 0, speedPenalty: 0 }),
        ],
      },
    });
    const b = wears([armor, rare(upgrade("TACTICAL", EVERY))], RARE);
    expect(athletics(b)).toEqual(["+0 untyped item.suit/item:check-penalty"]);
    expect(ownLines(speedOf(b))).toEqual([
      "+0 untyped item.suit/item:speed-penalty",
    ]);
    expect(flags(b)).toEqual(["skill.athletics", "speed"]);
  });

  it("[BUILD-036] without what is unverified, a change is matched on the grade the item then has", () => {
    const armor = suit("HEAVY", HEAVY_SUIT, [], {
      item: {
        armor: { category: "ARMOR_CATEGORY_HEAVY", ...HEAVY_SUIT },
        variants: [
          variant("COMMERCIAL"),
          variant("TACTICAL", { traits: [{ name: "noisy" }] }),
        ],
      },
    });
    const b = wears([armor, rare(upgrade("TACTICAL", EVERY))], {
      ...RARE,
      effects: [
        alter(
          "v",
          { armor: { checkPenalty: 1 } },
          { traits: [{ name: "noisy" }] },
        ),
      ],
    });
    expect(athletics(b)).toEqual(["-1 untyped item.suit/item:check-penalty"]);
    expect(flags(b)).toEqual(["skill.athletics"]);
  });

  it("[BUILD-049] an effect that an item has only by an unverified grade is unverified", () => {
    const kit = item(
      "kit",
      {
        variants: [
          variant("COMMERCIAL"),
          variant("TACTICAL", {
            effects: [modifier("m", "AC", 1), upgrade("TACTICAL", EVERY)],
          }),
        ],
      },
      {},
    );
    const b = wears(
      [graded(), kit, rare(upgrade("TACTICAL", { itemIds: ["item.kit"] }))],
      { ...RARE, ...worn("suit", "kit") },
    );
    expect(own(b, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
    expect(flags(b)).toEqual(["ac", "skill.athletics", "speed"]);
  });

  it.each([
    ["gives", 0, 1, 1],
    ["takes away", 1, 0, 0],
  ])(
    "[BUILD-036] what a granted upgrade adds is unverified when an unverified grade %s its slot",
    (_, commercial, tactical, worth) => {
      const at = (grade: string, upgradeSlots: number, acBonus: number) =>
        variant(grade, {
          armor: {
            category: "ARMOR_CATEGORY_HEAVY",
            ...HEAVY_SUIT,
            acBonus,
            upgradeSlots,
          },
        });
      const armor = suit("HEAVY", HEAVY_SUIT, [], {
        item: {
          armor: { category: "ARMOR_CATEGORY_HEAVY", ...HEAVY_SUIT },
          variants: [
            at("COMMERCIAL", commercial, 5),
            at("TACTICAL", tactical, 6),
          ],
        },
      });
      const pad = item(
        "pad",
        { installsInto: ["SLOT_KIND_UPGRADE"] },
        { effects: [modifier("grip", "SKILL", 1, {}, "skill.athletics")] },
      );
      const b = wears([armor, pad, rare(upgrade("TACTICAL", EVERY))], {
        ...RARE,
        effects: [grantFixed("g", "item.pad")],
        grantedGear: [{ of: "granted:item.pad", in: "suit-1" }],
      });
      expect(own(b, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
      expect(
        statOf(b, "skill.athletics").modifiers.filter(
          (m) => m.effectId === "grip",
        ),
      ).toMatchObject([{ value: worth, status: "applied" }]);
      expect(flags(b)).toEqual(["ac", "skill.athletics"]);
    },
  );

  it("[BUILD-048] an item without a place changes no grade", () => {
    const charm = (id: string) =>
      item(
        id,
        { installsInto: ["SLOT_KIND_UPGRADE"] },
        { effects: [upgrade("TACTICAL", EVERY)] },
      );
    const b = wears([graded(), charm("pad")], {
      inventory: [entry("suit-1", WORN), entry("pad-1", { in: "suit-1" })],
    });
    expect(own(b, "ac")).toEqual(["+5 item item.suit/item:ac-bonus"]);
    expect(
      b.problems.filter((p) => p.item === "pad-1").map((p) => p.kind),
    ).toEqual(["bad-placement"]);
  });

  it("[BUILD-048] a change of grade whose item has its place only through it doesn't count, with a problem that says so", () => {
    const roomy = suit("HEAVY", HEAVY_SUIT, [], {
      item: {
        armor: { category: "ARMOR_CATEGORY_HEAVY", ...HEAVY_SUIT },
        variants: [
          variant("COMMERCIAL"),
          variant("TACTICAL", {
            armor: {
              category: "ARMOR_CATEGORY_HEAVY",
              ...HEAVY_SUIT,
              acBonus: 6,
              upgradeSlots: 1,
            },
          }),
        ],
      },
    });
    const pad = (id: string, grade: string) =>
      item(
        id,
        { installsInto: ["SLOT_KIND_UPGRADE"], installHost: [{ armor: [{}] }] },
        { effects: [upgrade(grade, EVERY)] },
      );
    const inside = (...ids: string[]) => [
      entry("suit-1", WORN),
      ...ids.map((id) => entry(`${id}-1`, { in: "suit-1" })),
    ];
    const own1 = wears([roomy, pad("pad", "TACTICAL")], {
      inventory: inside("pad"),
    });
    expect(own(own1, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
    expect(own1.problems).toEqual([]);
    // The pad's place is there by its own change. Another takes the slot away, so neither it nor its change stays.
    const other = wears(
      [
        roomy,
        pad("pad", "TACTICAL"),
        item("kit", {}, { effects: [upgrade("COMMERCIAL", EVERY)] }),
      ],
      {
        inventory: [
          ...inside("pad"),
          { ...entry("zkit-1", WORN), item: "item.kit" },
        ],
      },
    );
    expect(own(other, "ac")).toEqual(["+5 item item.suit/item:ac-bonus"]);
    expect(other.problems.map((p) => [p.kind, p.item])).toEqual([
      ["bad-placement", "pad-1"],
    ]);
    // This pad's change takes its own place away. Without the change it has the place, and gives the rest.
    const loop = wears([roomy, pad("pad", "COMMERCIAL")], {
      inventory: [
        entry("suit-1", { ...WORN, grade: "tactical" }),
        entry("pad-1", { in: "suit-1" }),
      ],
    });
    expect(own(loop, "ac")).toEqual(["+6 item item.suit/item:ac-bonus"]);
    expect(loop.problems.map((p) => [p.kind, p.item, p.message])).toEqual([
      [
        "bad-placement",
        "pad-1",
        '"pad-1" has no place once grades change, so the changes of grade it makes don\'t count.',
      ],
    ]);
  });

  it("[BUILD-041] an unverified change of grade marks a shield's Speed penalty", () => {
    const shield = board({ acBonus: 2, speedPenalty: 10 }, [], {
      variants: [
        variant("COMMERCIAL", { shield: { acBonus: 2, speedPenalty: 10 } }),
        variant("TACTICAL", { shield: { acBonus: 2, speedPenalty: 5 } }),
      ],
    });
    const change = upgrade("TACTICAL", { itemIds: ["item.board"] });
    const b = holds([shield, rare(change)], RARE);
    expect(ownLines(speedOf(b))).toEqual([
      "-5 untyped item.board/item:speed-penalty",
    ]);
    expect(flags(b)).toEqual(["speed"]);
    expect(flags(holds([shield], { effects: [change] }))).toEqual([]);
  });
});

describe("the whole character", () => {
  it("[BUILD-041] an upgrade in a worn suit of the unarmored category works, and not while the suit is carried", () => {
    const jacket = suit("UNARMORED", { upgradeSlots: 1 });
    const pad = item(
      "pad",
      {
        installsInto: ["SLOT_KIND_UPGRADE"],
        installHost: [{ armor: [{}] }],
      },
      {
        effects: [
          modifier("m", "AC", 1, {
            when: {
              term: {
                kind: "TERM_KIND_GEAR",
                items: { itemIds: ["item.pad"] },
                states: ["ITEM_STATE_WORN"],
              },
            },
          }),
        ],
      },
    );
    const at = (state: "worn" | "carried") =>
      ac(
        wear([jacket, pad], {
          inventory: [
            entry("suit-1", { state }),
            entry("pad-1", { in: "suit-1" }),
          ],
        }),
      );
    expect(at("worn")).toBe(14);
    expect(at("carried")).toBe(13);
  });

  it("[BUILD-041] the order of unrelated gear changes nothing", () => {
    const entities = [
      suit("HEAVY", { ...HEAVY, ...PLUS, speedPenalty: 10 }, [
        "ponderous",
        "bulwark",
      ]),
      board({ acBonus: 2, speedPenalty: 5 }),
      item("rope", {}),
    ];
    const inventory = [
      entry("suit-1", WORN),
      entry("board-1", { state: "wielded" }),
      entry("rope-1", { state: "carried" }),
    ];
    const sheet = (list: typeof inventory) => {
      const { stats, speeds } = wears(entities, { inventory: list }).sheet;
      return { stats, speeds };
    };
    const turned = [
      inventory[2],
      inventory[0],
      inventory[1],
    ] as typeof inventory;
    expect(sheet(turned)).toEqual(sheet(inventory));
    const notes = wears(entities, { inventory })
      .sheet.notes.map(({ id }) => id)
      .filter((text) => text.includes("attack trait"));
    expect(notes).toHaveLength(5);
    expect(notes).toEqual(notes.toSorted());
    expect(speedOf(wears(entities, { inventory })).total).toBe(10);
  });

  it("[BUILD-023] [BUILD-041] two copies of one shield each have their lines, and take their Speed penalty once (RULING-004)", () => {
    const b = holds([board({ acBonus: 2, speedPenalty: 5 })], {
      inventory: [
        entry("board-1", { state: "wielded" }),
        entry("board-2", { state: "wielded" }),
      ],
    });
    expect(own(b, "ac")).toHaveLength(2);
    expect(speedOf(b).total).toBe(20);
    expect(speedOf(b).modifiers.map((m) => [m.value, m.status])).toEqual([
      [-5, "applied"],
      [-5, "suppressed"],
    ]);
  });

  it("[BUILD-023] [BUILD-041] the Speed penalties of two different shields add", () => {
    const shield = { acBonus: 2, speedPenalty: 5 };
    const b = holds([board(shield), { ...board(shield), id: "item.wall" }], {
      inventory: [
        entry("board-1", { state: "wielded" }),
        entry("wall-1", { state: "wielded" }),
      ],
    });
    expect(speedOf(b).total).toBe(15);
  });

  describe("[BUILD-036] a condition on the armor's category", () => {
    const category = (value: string): JsonObject => ({
      when: {
        term: {
          kind: "TERM_KIND_ARMOR_CATEGORY",
          value: `ARMOR_CATEGORY_${value}`,
        },
      },
    });
    const turned = alter("turned", {
      armor: { category: "ARMOR_CATEGORY_UNARMORED" },
    });
    const when = (value: string): JsonObject => ({
      ...modifier(`as-${value.toLowerCase()}`, "AC", 1, category(value)),
    });
    const applied = (b: Build): string[] =>
      statOf(b, "ac")
        .modifiers.filter((m) => m.status === "applied")
        .map((m) => m.effectId)
        .filter((id) => id.startsWith("as-"));

    it("sees the category after every change", () => {
      const b = wears([suit("LIGHT", PLUS)], {
        effects: [turned, when("UNARMORED"), when("LIGHT")],
      });
      expect(applied(b)).toEqual(["as-unarmored"]);
    });

    it("sees the printed category while statistics are worked out, whatever the order", () => {
      const raised = alter(
        "raised",
        { armor: { acBonusIncrease: 2 } },
        undefined,
        category("LIGHT"),
      );
      for (const effects of [
        [turned, raised],
        [raised, turned],
      ]) {
        const b = wears([suit("LIGHT", PLUS)], { effects });
        expect(own(b, "ac")).toEqual(["+3 item item.suit/item:ac-bonus"]);
      }
    });
  });

  it("[BUILD-041] 500 entries are read in one pass", () => {
    const run = (count: number) => {
      const { file, ruleset } = wearer(
        [board({ acBonus: 1 }), suit("LIGHT", PLUS)],
        {
          inventory: [
            entry("suit-1", WORN),
            ...Array.from({ length: count - 1 }, (_, i) =>
              entry(`board-${i + 1}`, { state: "wielded" }),
            ),
          ],
        },
      );
      return build(file, ruleset);
    };
    expect(own(run(500), "ac")).toHaveLength(500);
  });
});

it("[BUILD-025] without gear AC is 10, Dexterity, unarmored defense and modifiers", () => {
  const b = wear([origin(modifier("m", "AC", 1))], {
    attributes: { dexterity: 2 },
  });
  expect(statOf(b, "ac")).toMatchObject({
    total: 15,
    base: [{ value: 10 }, { label: "dexterity", value: 2 }, { value: 3 }],
    notes: [],
  });
  addsUp(b);
});
