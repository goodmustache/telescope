import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { bundle, patch } from "../../ruleset/src/testing.ts";
import {
  character,
  linesOf,
  type Play,
  statOf,
} from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  PASSIVE,
  starterEntities,
  withGeneralSlot,
} from "../test/fixtures/build.ts";
import { kinds, spend } from "../test/fixtures/credits.ts";
import {
  entity,
  FIXTURE_SOURCE,
  fixtureBundle,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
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
import { build } from "./build.ts";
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
    expect([s.situational, s.unverified]).toEqual([false, false]);
  });

  it("[BUILD-042] a ranged Strike uses Dexterity and adds no attribute to damage", () => {
    const s = only(gun());
    expect(s.attack.base[0]).toEqual({ label: "dexterity", value: 2 });
    expect(s.damage.bonus.base).toEqual([]);
    expect(totals(s)).toEqual([5, 0]);
    expect(s.rangeIncrement).toBe(60);
    expect(totals(only(claw("spit", { range: 20 })))).toEqual([5, 0]);
  });

  it("[BUILD-042] propulsive adds half of Strength, negative included, rounded down, to a ranged Strike's damage", () => {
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
    expect(at(6)).toEqual([{ label: "half strength", value: -2 }]);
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

  it.each([
    ["melee", blade("sword", {}, { traits: ["tracking:2"] }), [8]],
    ["ranged", gun("gun", {}, { traits: ["tracking:+2"] }), [7]],
    [
      "thrown",
      blade("knife", {}, { traits: ["thrown:20", "tracking:2"] }),
      [8, 7],
    ],
    ["unarmed", claw("claw", {}, { traits: ["tracking:2"] }), [8]],
    ["without a number", gun("gun", {}, { traits: ["tracking"] }), [5]],
  ])(
    "[BUILD-042] tracking is an item bonus to the attack: %s",
    (_, weapon, attack) => {
      const all = strikesOf(weapon);
      expect(all.map((s) => s.attack.total)).toEqual(attack);
      // Its damage has none.
      expect(all.flatMap((s) => lines(s.damage.bonus))).toEqual([]);
    },
  );

  it("[BUILD-042] tracking has one line, of its own weapon only", () => {
    const tracked = gun("gun", {}, { traits: ["tracking:1"] });
    const all = strikesOf(
      tracked,
      { inventory: [entry("gun-1", wielded), entry("other-1", wielded)] },
      {},
      [gun("other")],
    );
    expect(all.map((s) => [s.item, s.attack.modifiers])).toEqual([
      [
        "gun-1",
        [
          {
            value: 1,
            bonusType: "item",
            source: "item.gun",
            effectId: "item:tracking",
            status: "applied",
          },
        ],
      ],
      ["other-1", []],
    ]);
  });

  it("[BUILD-042] tracking is that of the Strike's own mode", () => {
    const attacks = (...args: Parameters<typeof strikesOf>) =>
      strikesOf(...args).map((s) => [s.modeId, s.kind, s.attack.total]);
    const modes = [
      { id: "a", label: "A" },
      { id: "b", label: "B", traits: [{ name: "tracking", value: "2" }] },
    ];
    expect(attacks(gun("gun", { modes }, { traits: ["tracking:1"] }))).toEqual([
      ["a", "ranged", 6],
      ["b", "ranged", 7],
    ]);
    const thrown = change(
      "aims",
      { addTraits: [{ name: "tracking", value: "1" }] },
      { weapon: [{ range: "WEAPON_RANGE_RANGED" }] },
    );
    expect(
      attacks(blade("knife", {}, { traits: ["thrown:20"] }), {
        background: [thrown],
      }),
    ).toEqual([
      [undefined, "melee", 6],
      [undefined, "thrown", 6],
    ]);
  });

  it("[BUILD-042] only the highest item bonus counts beside tracking", () => {
    const tracked = gun("gun", {}, { traits: ["tracking:2"] });
    const attackWith = (value: number, type = "ITEM") => {
      const aim = modifier("aim", "STRIKE_ATTACK", value);
      (aim["modifier"] as JsonObject)["bonusType"] = `BONUS_TYPE_${type}`;
      const { attack } = only(tracked, { background: [aim] });
      return [attack.total, lines(attack).toSorted()];
    };
    expect(attackWith(1)).toEqual([
      7,
      ["aim 1 suppressed", "item:tracking 2 applied"],
    ]);
    expect(attackWith(3)).toEqual([
      8,
      ["aim 3 applied", "item:tracking 2 suppressed"],
    ]);
    expect(attackWith(1, "STATUS")).toEqual([
      8,
      ["aim 1 applied", "item:tracking 2 applied"],
    ]);
  });

  it("[BUILD-042] a shoddy weapon's item penalty applies beside its tracking", () => {
    const { attack } = only(
      gun("gun", {}, { traits: ["tracking:1"] }),
      {},
      { shoddy: true },
    );
    expect(attack.total).toBe(4);
    expect(lines(attack).toSorted()).toEqual([
      "item:shoddy -2 applied",
      "item:tracking 1 applied",
    ]);
  });

  it("[BUILD-028] tracking is an item bonus that a variant takes away, and a shoddy weapon's penalty isn't", () => {
    const variant = entity("variant.plain", {
      automation: "AUTOMATION_FULL",
      variant: { removesItemBonuses: true },
    });
    const trait = entity("trait.tracking", { trait: {} });
    const under = (traits: string[], rest: JsonObject) => {
      const b = spend(
        [
          gun("gun", { damage: { dice: 1, die: 6 } }, { traits }),
          trait,
          entity("weapon-group.beam", { weaponGroup: {} }),
          variant,
        ],
        {
          inventory: [entry("gun-1", { ...wielded, ...rest })],
          variants: ["variant.plain"],
        },
      );
      return [b.sheet.strikes[0]?.attack.total, b.sheet.reliable, kinds(b)];
    };
    // Dexterity 2, untrained.
    const shoddy = { shoddy: true };
    const removed = ["item-bonus-removed"];
    expect(under(["tracking:1"], {})).toEqual([3, false, removed]);
    expect(under(["tracking:1"], shoddy)).toEqual([1, false, removed]);
    expect(under([], shoddy)).toEqual([0, true, []]);
    expect(under([], {})).toEqual([2, true, []]);
  });

  it("[BUILD-042] tracking marks the attack when the trait's value is unverified, and an unverified weapon marks every number", () => {
    const marks = (weapon: JsonObject, ...effects: JsonObject[]) =>
      with1(weapon, { feats: ["feat.rare"] }, {}, [
        feat("feat.rare", "GENERAL", {}, effects, UNCOMMON),
      ]).sheet.strikes.map((s) => [
        s.attack.total,
        s.attack.unverified,
        s.damage.bonus.unverified,
      ]);
    const tracked = (rest = {}) =>
      gun("gun", {}, { traits: ["tracking:1"], rest });
    const add = { addTraits: [{ name: "tracking", value: "1" }] };
    expect(marks(tracked())).toEqual([[6, false, false]]);
    expect(marks(tracked(UNCOMMON))).toEqual([[6, true, true]]);
    expect(marks(gun(), change("c", add))).toEqual([[6, true, false]]);
    // The change leaves the value as it is.
    expect(marks(tracked(), change("c", { rangeBonus: 10 }))).toEqual([
      [6, false, false],
    ]);
  });

  describe("a trait that an unverified change adds, changes or takes away", () => {
    const typed = (id: string, value: number, type: string): JsonObject => {
      const m = modifier(id, "STRIKE_ATTACK", value);
      (m["modifier"] as JsonObject)["bonusType"] = `BONUS_TYPE_${type}`;
      return m;
    };
    /** The change to the trait's value, or without the trait. */
    const to = (name: string, value?: string): JsonObject => ({
      removeTraits: [{ name }],
      ...(value === undefined ? {} : { addTraits: [{ name, value }] }),
    });
    const numbers = (
      weapon: JsonObject,
      body: JsonObject,
      background: readonly JsonObject[] = [],
    ) => {
      const s = only(weapon, { feats: ["feat.rare"], background }, {}, [
        feat("feat.rare", "GENERAL", {}, [change("c", body)], UNCOMMON),
      ]);
      const of = (stat: Stat) => [stat.total, stat.unverified, ...lines(stat)];
      return [s.unverified, of(s.attack), of(s.damage.bonus)];
    };
    const having = (...traits: string[]) => gun("gun", {}, { traits });
    const KICK = { addTraits: [{ name: "kickback" }] };
    const same = [5, false];
    const none = [0, false];

    it.each([
      [
        "taken away",
        having("tracking:1"),
        to("tracking"),
        [5, true, "item:tracking 0 applied"],
      ],
      [
        "lowered",
        having("tracking:3"),
        to("tracking", "1"),
        [6, true, "item:tracking 1 applied"],
      ],
      [
        "raised",
        having("tracking:1"),
        to("tracking", "3"),
        [8, true, "item:tracking 3 applied"],
      ],
      [
        "added",
        having(),
        to("tracking", "2"),
        [7, true, "item:tracking 2 applied"],
      ],
      [
        "written another way",
        having("tracking:1"),
        to("tracking", "+1"),
        [6, false, "item:tracking 1 applied"],
      ],
    ])("[BUILD-036] tracking %s", (_, weapon, body, attack) => {
      expect(numbers(weapon, body)).toEqual([true, attack, none]);
    });

    it.each([
      [
        "taken away below a higher bonus",
        having("tracking:1"),
        to("tracking"),
        2,
        [7, false, "aim 2 applied"],
      ],
      [
        "taken away above a lower bonus",
        having("tracking:3"),
        to("tracking"),
        2,
        [7, true, "aim 2 applied", "item:tracking 0 applied"],
      ],
      [
        "lowered below another bonus",
        having("tracking:3"),
        to("tracking", "1"),
        2,
        [7, true, "aim 2 applied", "item:tracking 1 suppressed"],
      ],
    ])("[BUILD-036] tracking %s", (_, weapon, body, aim, attack) => {
      expect(numbers(weapon, body, [typed("aim", aim, "ITEM")])[1]).toEqual(
        attack,
      );
    });

    it("[BUILD-036] tracking that counts in place of an equal bonus marks nothing", () => {
      const zoom = entity("item.zoom", {
        item: {},
        effects: [typed("aim", 2, "ITEM")],
      });
      const s = with1(
        having(),
        {
          feats: ["feat.rare"],
          inventory: [
            entry("gun-1", wielded),
            entry("zoom-1", { state: "worn" }),
          ],
        },
        {},
        [
          zoom,
          feat(
            "feat.rare",
            "GENERAL",
            {},
            [change("c", to("tracking", "2"))],
            UNCOMMON,
          ),
        ],
      ).sheet.strikes[0];
      expect(s && lines(s.attack)).toEqual([
        "aim 2 suppressed",
        "item:tracking 2 applied",
      ]);
      expect([s?.attack.total, s?.attack.unverified]).toEqual([7, false]);
    });

    it.each([
      [
        "taken away",
        having("kickback"),
        to("kickback"),
        [5, true, "item:kickback 0 applied"],
        [0, true, "item:kickback 0 applied"],
      ],
      [
        "ignored",
        having("kickback"),
        { ignoreKickbackPenalty: true },
        [5, true, "item:kickback 0 applied"],
        [1, false, "item:kickback 1 applied"],
      ],
      [
        "added",
        having(),
        KICK,
        [3, true, "item:kickback -2 applied"],
        [1, true, "item:kickback 1 applied"],
      ],
    ])(
      "[BUILD-036] kickback %s for a weak character",
      (name, weapon, body, attack, damage) => {
        expect(numbers(weapon, body, FRAIL)).toEqual([
          name !== "ignored",
          attack,
          damage,
        ]);
      },
    );

    it("[BUILD-036] kickback marks only the damage of a strong character, and no penalty that another hides", () => {
      const gone = [0, true, "item:kickback 0 applied"];
      const kick = having("kickback");
      expect(numbers(kick, to("kickback"))).toEqual([true, same, gone]);
      expect(numbers(kick, { ignoreKickbackPenalty: true })).toEqual([
        false,
        same,
        [1, false, "item:kickback 1 applied"],
      ]);
      const worse = [...FRAIL, typed("bad", -3, "CIRCUMSTANCE")];
      expect(numbers(kick, to("kickback"), worse)).toEqual([
        true,
        [2, false, "bad -3 applied"],
        gone,
      ]);
    });

    it("[BUILD-036] volley changes no total, so it marks none", () => {
      const line = "item:volley -2 situational";
      const volley = having("volley:30");
      expect(numbers(volley, to("volley"))).toEqual([true, same, none]);
      expect(numbers(volley, to("volley", "50"))).toEqual([
        true,
        [...same, line],
        none,
      ]);
      expect(numbers(having(), to("volley", "30"))).toEqual([
        true,
        [...same, line],
        none,
      ]);
    });

    it("[BUILD-036] a line of 0 stands only for what counted, beside the item's other lines", () => {
      const body = {
        removeTraits: [{ name: "tracking" }, { name: "kickback" }],
      };
      const worse = [...FRAIL, typed("bad", -3, "CIRCUMSTANCE")];
      const weapon = having("tracking:1", "kickback", "volley:30");
      expect(numbers(weapon, body, worse)[1]).toEqual([
        2,
        true,
        "bad -3 applied",
        "item:volley -2 situational",
        "item:tracking 0 applied",
      ]);
    });

    it("[BUILD-036] a trait that decides the attribute marks the number it changes", () => {
      expect(numbers(having("brutal"), to("brutal"))).toEqual([
        true,
        [5, true],
        none,
      ]);
      expect(numbers(having("propulsive"), to("propulsive"))).toEqual([
        true,
        same,
        [0, true],
      ]);
      // Strength is the higher one all the same.
      expect(
        numbers(blade("axe", {}, { traits: ["finesse"] }), to("finesse")),
      ).toEqual([true, [6, false], [3, false]]);
    });

    it("[BUILD-036] what reaches only weapons with the trait marks the number it changes", () => {
      const agile = { weapon: { traits: [{ name: "agile" }] } };
      const on = (id: string, stat: string, value: number): JsonObject => ({
        id,
        activation: PASSIVE,
        modifier: {
          selector: { target: `SELECTOR_TARGET_STRIKE_${stat}`, ...agile },
          bonusType: "BONUS_TYPE_STATUS",
          value: { constant: value },
        },
      });
      const given = [
        on("quick", "ATTACK", 1),
        on("deft", "DAMAGE", 2),
        {
          id: "drill",
          activation: PASSIVE,
          grantProficiency: {
            selector: {
              target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
              ...agile,
            },
            rank: "PROFICIENCY_RANK_EXPERT",
          },
        },
      ];
      const add = { addTraits: [{ name: "agile" }] };
      expect(numbers(having(), add, given)).toEqual([
        true,
        [8, true, "quick 1 applied"],
        [2, true, "deft 2 applied"],
      ]);
      expect(numbers(having("agile"), to("agile"), given)).toEqual([
        true,
        [5, true, "quick 0 applied"],
        [0, true, "deft 0 applied"],
      ]);
      // A higher bonus of the same type hides both.
      const hidden = [
        typed("aim", 2, "STATUS"),
        ...given.filter((e) => e.id === "quick"),
      ];
      expect(numbers(having(), add, hidden)[1]).toEqual([
        7,
        false,
        "aim 2 applied",
        "quick 1 suppressed",
      ]);
    });

    it("[BUILD-036] a Strike that only an unverified trait gives is unverified with its numbers", () => {
      const thrown = { addTraits: [{ name: "thrown", value: "20" }] };
      const all = strikesOf(blade("knife"), { feats: ["feat.rare"] }, {}, [
        feat("feat.rare", "GENERAL", {}, [change("c", thrown)], UNCOMMON),
      ]);
      expect(
        all.map((s) => [
          s.unverified,
          s.attack.unverified,
          s.damage.bonus.unverified,
        ]),
      ).toEqual([
        [true, false, false],
        [true, true, true],
      ]);
    });

    it("[BUILD-036] a trait that a verified change takes away marks nothing", () => {
      const s = only(having("tracking:1", "kickback"), {
        background: [change("a", to("tracking")), change("b", to("kickback"))],
      });
      expect(
        [s.attack, s.damage.bonus].map((n) => [n.unverified, n.modifiers]),
      ).toEqual([
        [false, []],
        [false, []],
      ]);
    });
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
    expect(
      only(claw("claw", {}, { body: { hands: 0 } }), {}, { size: "large" })
        .notes,
    ).toEqual([]);
  });

  it("[BUILD-042] a free-hand weapon says its hand must be empty to attack", () => {
    const NOTE =
      "This free-hand weapon can attack only while its hand wields and uses nothing else, and each hand has at most one free-hand weapon.";
    const glove = gun("glove", {}, { traits: ["free-hand"] });
    expect(only(glove).notes).toEqual([NOTE]);
    expect(only(gun()).notes).toEqual([]);
    const free = { traits: ["free-hand"], body: { hands: 0 } };
    expect(only(gun("glove", {}, free)).notes).toEqual([]);
    expect(only(claw("claw", {}, free)).notes).toEqual([]);
  });

  it("[BUILD-042] a fist or other grasping appendage says it works like a free-hand weapon", () => {
    const NOTE =
      "This attack generally works like a free-hand weapon, so its hand must hold nothing else.";
    expect(only(claw("fist")).notes).toEqual([NOTE]);
    expect(only(claw("jaws", {}, { body: { hands: 0 } })).notes).toEqual([]);
    expect(only(blade()).notes).toEqual([]);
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

describe("what depends on the action", () => {
  const area = { term: { kind: "TERM_KIND_ACTION_TRAIT", value: "area" } };
  const other = { term: { kind: "TERM_KIND_ACTION_TRAIT", value: "attack" } };
  const shot = (when: JsonObject) =>
    only(gun(), {
      background: [
        modifier("hit", "STRIKE_ATTACK", 1, { when }),
        change("more", { extraDamage: [{ dice: 1, die: 4 }] }, undefined, {
          when,
        }),
      ],
    });

  it("[BUILD-020][BUILD-042] a Strike is no area action", () => {
    const plain = shot({ not: area });
    expect(lines(plain.attack)).toEqual(["hit 1 applied"]);
    expect(plain.damage.extra).toMatchObject([
      { dice: 1, die: 4, situational: false },
    ]);
    const never = shot(area);
    expect(lines(never.attack)).toEqual([]);
    expect(never.damage.extra).toEqual([]);
  });

  it("[BUILD-020][BUILD-042] any other trait of the action stays situational", () => {
    const open = shot(other);
    expect(lines(open.attack)).toEqual(["hit 1 situational"]);
    expect(open.damage.extra).toMatchObject([{ situational: true }]);
  });

  it("[BUILD-020][BUILD-042] a condition on the action decides whether there is a Strike", () => {
    const given = (strikeWhen: JsonObject) =>
      strikesOf(gun(), {
        background: [change("limit", { strikeWhen })],
      }).map((s) => s.situational);
    expect(given({ not: area })).toEqual([false]);
    expect(given(area)).toEqual([]);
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
      invested?: boolean,
    ) => {
      const wraps = entity("item.wraps", {
        item: {
          slots: [UPGRADES],
          upgradesApplyTo: [lends],
        },
        ...(invested === undefined ? {} : { traits: [{ name: "invested" }] }),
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
          entry("wraps-1", {
            state: "worn",
            ...(invested === undefined ? {} : { invested }),
          }),
          entry("chip-1", { in: "wraps-1", slot: "up" }),
        ],
      }).sheet.strikes.map((s) => [s.item, s.attack.total]);
    };
    expect(at({ host: true }, undefined, {}, true)).toEqual([
      ["gun-1", 5],
      ["claw-1", 7],
    ]);
    expect(at({ host: true }, undefined, {}, false)).toEqual([
      ["gun-1", 5],
      ["claw-1", 6],
    ]);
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

  it("[BUILD-031] what an item carries for its own id reaches only the copy that carries it", () => {
    const AXE = { groupIds: ["weapon-group.axe"] };
    const both = (selector: JsonObject) => {
      const carried = (value: number) => [
        {
          ...modifier("m", "STRIKE_DAMAGE", value),
          modifier: {
            selector: { target: "SELECTOR_TARGET_STRIKE_DAMAGE", ...selector },
            bonusType: "BONUS_TYPE_UNTYPED",
            value: { constant: value },
          },
        },
        {
          id: "n",
          activation: PASSIVE,
          note: {
            selector: { target: "SELECTOR_TARGET_STRIKE_ATTACK", ...selector },
            text: {
              origin: "TEXT_ORIGIN_ORIGINAL",
              markdown: `Burns for ${String(value)}.`,
            },
          },
        },
      ];
      const graded = blade(
        "blade",
        {},
        {
          body: {
            variants: [
              { grade: "ITEM_GRADE_COMMERCIAL" },
              { grade: "ITEM_GRADE_TACTICAL", effects: carried(2) },
            ],
          },
          rest: { effects: carried(1) },
        },
      );
      return armed([graded, blade("other")], {
        hands: 3,
        inventory: [
          entry("blade-1", wielded),
          entry("blade-2", { ...wielded, grade: "tactical" }),
          entry("other-1", wielded),
        ],
      }).sheet.strikes.map((s) => [
        s.item,
        s.damage.bonus.modifiers.map((m) => m.value),
        s.attack.notes,
      ]);
    };
    const first = ["blade-1", [1], ["Burns for 1."]];
    const second = ["blade-2", [2], ["Burns for 2."]];
    const all = ["other-1", [1, 2], ["Burns for 1.", "Burns for 2."]];
    const none = ["other-1", [], []];
    const alone = [first, second, none];
    expect(both({ key: "item.blade" })).toEqual(alone);
    expect(both({ weapon: { itemIds: ["item.blade"] } })).toEqual(alone);
    expect(both({ weapon: { itemIds: ["item.blade", "item.other"] } })).toEqual(
      [first, second, all],
    );
    const beam = ["weapon-group.beam"];
    expect(
      both({ weapon: { itemIds: ["item.blade"], groupIds: beam } }),
    ).toEqual([["blade-1", [], []], ["blade-2", [], []], none]);
    expect(both({ weapon: AXE })).toEqual([
      ["blade-1", ...all.slice(1)],
      ["blade-2", ...all.slice(1)],
      all,
    ]);
  });

  it("[BUILD-031] so does what granted copies carry, beside a bought one and each other", () => {
    const own = (value: number) => [
      modifier("m", "STRIKE_DAMAGE", value, {}, "item.blade"),
    ];
    const variants = [
      { grade: "ITEM_GRADE_COMMERCIAL" },
      { grade: "ITEM_GRADE_TACTICAL", effects: own(2) },
    ];
    const weapon = blade(
      "blade",
      {},
      { body: { variants }, rest: { effects: own(1) } },
    );
    const gift = (id: string, more: JsonObject = {}) =>
      grantFixed(id, "item.blade", {
        state: "ITEM_STATE_WIELDED",
        separate: true,
        ...more,
      });
    const tactical = gift("b", { grade: "ITEM_GRADE_TACTICAL" });
    const at = (background: readonly JsonObject[], grades: string[] = []) =>
      armed([weapon], {
        hands: 3,
        background,
        inventory: grades.map((grade, i) =>
          entry(`blade-${String(i)}`, { ...wielded, grade }),
        ),
      }).sheet.strikes.map((s) => s.damage.bonus.modifiers.map((m) => m.value));
    expect(at([gift("a")])).toEqual([[1]]);
    expect(at([gift("a")], ["tactical"])).toEqual([[1], [2]]);
    expect(at([tactical], ["commercial"])).toEqual([[2], [1]]);
    expect(at([gift("a"), tactical])).toEqual([[1], [2]]);
    expect(at([gift("a"), gift("b")])).toEqual([[1], [1]]);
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

  it("[BUILD-042] an uncommon weapon is unverified, and so is every number of its Strike", () => {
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
    ]).toEqual([true, true, true]);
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
      { label: "trained", value: 3, source: "feat.drill", unverified: true },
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
      uncommonFeat(change("c", { dice: 2 })),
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

  // ---- What a granted change of items reads and adds ----

  const twoHands = {
    compare: { lhs: HANDS, op: "COMPARE_OP_LE", rhs: { constant: 2 } },
  };
  const every = { weapon: [{ includeUnarmed: true }] };

  it("[BUILD-036] a granted change is judged with the hands from before its own entity", () => {
    const strike = (when: JsonObject) => {
      const b = reads(
        change(
          "c",
          {
            extraDamage: [{ dice: 1, die: 4 }],
            dice: 3,
            addTraits: [{ name: "agile" }],
          },
          every,
          { when },
        ),
      );
      const [s] = b.sheet.strikes;
      return [
        s?.damage.extra.map((d) => d.situational),
        s?.damage.dice,
        s?.traits,
      ];
    };
    expect(strike(twoHands)).toEqual([[false], 3, ["agile"]]);
    expect(strike(fourHands)).toEqual([[], 1, []]);
  });

  it("[BUILD-036] so are those of a granted item, but not those that its state decides", () => {
    const relic = (activation: string) =>
      entity("item.relic", {
        item: {},
        effects: [
          change("c", { dice: 3 }, every, { activation, when: twoHands }),
        ],
      });
    const dice = (activation: string) =>
      with1(
        gun(),
        {
          background: [
            grantFixed("gift", "item.relic", { state: "ITEM_STATE_WORN" }),
          ],
          feats: ["feat.arms"],
        },
        {},
        [...arms, relic(activation)],
      ).sheet.strikes.map((s) => s.damage.dice);
    expect(dice(PASSIVE)).toEqual([3]);
    expect(dice("ACTIVATION_WHILE_EQUIPPED")).toEqual([1]);
  });

  it("[BUILD-036] hands that a later uncommon feat gives don't mark extra damage", () => {
    const marks = (...ids: string[]) => {
      const b = with1(
        gun(),
        {
          background: [
            ...ids.map((id) => grantFixed(`g-${id.slice(5)}`, id)),
            grantFixed("g-last", "feat.arms"),
          ],
        },
        {},
        [
          feat(
            "feat.arms",
            "GENERAL",
            {},
            [{ id: "arms", activation: PASSIVE, grantHands: { add: 2 } }],
            UNCOMMON,
          ),
          feat("feat.hot", "GENERAL", {}, [
            change("c", { extraDamage: [{ value: HANDS }] }),
          ]),
        ],
      );
      return b.sheet.strikes[0]?.damage.extra.map((d) => [
        d.value,
        d.unverified,
      ]);
    };
    expect(marks("feat.hot")).toEqual([[2, false]]);
  });

  it("[BUILD-036] a condition on attacks reads its own effect's choices, entities and hands", () => {
    const pick = {
      id: "pick",
      activation: PASSIVE,
      choiceSet: {
        id: "pick",
        count: { constant: 1 },
        optionList: { options: [{ id: "yes", label: "Yes" }] },
      },
    };
    const strikes = (strikeWhen: JsonObject, picks: string[] = []) =>
      armed([gun(), claw(), ...arms], {
        inventory: [
          entry("gun-1", wielded),
          entry("claw-1", { state: "worn" }),
        ],
        background: [pick, change("c", { strikeWhen }, every)],
        feats: ["feat.arms"],
        choices: [
          {
            slot: "background.fixture/pick",
            level: 1,
            picks: picks.map((option) => ({ option })),
          },
        ],
      })
        .sheet.strikes.map(nameOf)
        .toSorted();
    const both = ["claw-1 melee", "gun-1 ranged"];
    const chosen = {
      term: {
        kind: "TERM_KIND_CHOICE_OPTION",
        choiceId: "pick",
        value: "yes",
      },
    };
    const has = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.arms" } };
    expect(strikes(chosen, ["yes"])).toEqual(both);
    expect(strikes({ not: chosen }, ["yes"])).toEqual([]);
    expect(strikes(twoHands)).toEqual(both);
    expect(strikes(fourHands)).toEqual([]);
    expect(strikes(has)).toEqual([]);
    expect(strikes(group("beam"))).toEqual(["gun-1 ranged"]);
  });

  it("[BUILD-037] an effect that can't be computed adds nothing at all, with one problem", () => {
    const zero = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [{ constant: 1 }, { constant: 0 }],
      },
    };
    const bad = {
      compare: { lhs: zero, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
    };
    const badHere = {
      compare: { lhs: ERROR, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
    };
    const d4 = { dice: 1, die: 4 };
    const body = { dice: 3, addTraits: [{ name: "agile" }] };
    const plain = { dice: 1, extra: [], lines: [], traits: [], notes: [] };
    const at = (...background: JsonObject[]) => {
      const b = with1(gun(), { background });
      const [s] = b.sheet.strikes;
      return [
        {
          dice: s?.damage.dice,
          extra: s?.damage.extra,
          lines: lines(s!.attack),
          traits: s?.traits,
          notes: s?.notes,
        },
        b.problems.filter((p) => p.message.includes("cannot be computed"))
          .length,
      ];
    };
    const hit = modifier("m", "STRIKE_ATTACK", 1, { when: bad });
    expect(at(hit)).toEqual([plain, 1]);
    for (const extra of [{}, { activation: "ACTIVATION_TOGGLED" }]) {
      const when = { when: bad, ...extra };
      expect(
        at(change("c", { ...body, extraDamage: [d4] }, every, when)),
      ).toEqual([plain, 1]);
      expect(
        at(
          change(
            "c",
            { ...body, extraDamage: [d4, { value: zero }, { value: zero }] },
            every,
            extra,
          ),
        ),
      ).toEqual([plain, 1]);
    }
    // Only the attack makes these fail.
    expect(
      at(change("c", { extraDamage: [d4] }, every, { when: badHere })),
    ).toEqual([plain, 1]);
    expect(at(change("c", { extraDamage: [d4, { value: ERROR }] }))).toEqual([
      plain,
      1,
    ]);
  });

  it("[BUILD-036] a larger damage die makes the two-hand die larger too", () => {
    const dice = (die: number, twoHand: string, ...effects: JsonObject[]) => {
      const s = only(
        blade(
          "blade",
          { damage: { dice: 1, die, damageTypeId: FIRE } },
          { traits: [`two-hand:${twoHand}`] },
        ),
        { background: effects },
      );
      return [s.damage.die, s.damage.twoHandDie, s.traits];
    };
    const step = (id: string) => change(id, { dieSteps: 1 });
    expect(dice(6, "d10", step("a"))).toEqual([8, 12, ["two-hand d10"]]);
    expect(dice(6, "d10", step("a"), step("b"))).toEqual([
      8,
      12,
      ["two-hand d10"],
    ]);
    expect(dice(12, "d12", step("a"))).toEqual([12, 12, ["two-hand d12"]]);
    expect(dice(6, "d10", change("a", { die: 8 }))).toEqual([
      8,
      10,
      ["two-hand d10"],
    ]);
  });

  it("[BUILD-036] [BUILD-049] any one thing on the Strike that only an unverified change gives marks it", () => {
    const marked = (body: JsonObject, traits = ["kickback"]) =>
      with1(gun("gun", {}, { traits }), { feats: ["feat.rare"] }, {}, [
        feat("feat.rare", "GENERAL", {}, [change("c", body)], UNCOMMON),
      ]).sheet.strikes.map((s) => s.unverified);
    for (const body of [
      { rangeBonus: 10 },
      { die: 12 },
      { damageTypeId: COLD },
      { removeTraits: [{ name: "kickback" }] },
      { addTraits: [{ name: "volley", value: "30" }] },
    ])
      expect([body, marked(body)]).toEqual([body, [true]]);
    const longer = {
      removeTraits: [{ name: "volley" }],
      addTraits: [{ name: "volley", value: "50" }],
    };
    expect(marked(longer, ["volley:30"])).toEqual([true]);
    // The Strike shows none of these.
    for (const body of [
      { groupId: "weapon-group.axe" },
      { ignoreKickbackPenalty: true },
      { allowAreaStrike: true },
      { fullRangeAutoFire: true },
    ])
      expect([body, marked(body)]).toEqual([body, [false]]);
  });

  it("[BUILD-036] a change that an item has only by an unverified grade is unverified", () => {
    const scope = (effects: JsonObject[]) =>
      entity("item.scope", {
        item: {
          variants: [
            { grade: "ITEM_GRADE_COMMERCIAL" },
            { grade: "ITEM_GRADE_TACTICAL", effects },
          ],
        },
      });
    const raise = {
      id: "raise",
      activation: PASSIVE,
      modifyItem: {
        items: { itemIds: ["item.scope"] },
        grade: "ITEM_GRADE_TACTICAL",
      },
    };
    const strike = (rarity: JsonObject) =>
      armed(
        [
          gun(),
          scope([change("c", { dice: 2, extraDamage: [{ dice: 1, die: 4 }] })]),
          feat("feat.rare", "GENERAL", {}, [raise], rarity),
        ],
        {
          feats: ["feat.rare"],
          inventory: [
            entry("gun-1", wielded),
            entry("scope-1", { state: "worn" }),
          ],
        },
      ).sheet.strikes.map((s) => [
        s.damage.dice,
        s.unverified,
        s.damage.extra.map((d) => d.unverified),
      ]);
    expect(strike(UNCOMMON)).toEqual([[2, true, [true]]]);
    expect(strike({})).toEqual([[2, false, [false]]]);
  });

  /** The gun, which an uncommon feat makes tactical. */
  const regradedSheet = (weapon: JsonObject, ...background: JsonObject[]) =>
    with1(gun("gun", {}, weapon), { background, feats: ["feat.rare"] }, {}, [
      feat(
        "feat.rare",
        "GENERAL",
        {},
        [change("raise", { grade: "ITEM_GRADE_TACTICAL" })],
        UNCOMMON,
      ),
    ]).sheet;
  const regraded = (...how: Parameters<typeof regradedSheet>) =>
    regradedSheet(...how).strikes.map((s) => [s.damage.dice, s.unverified]);

  it("[BUILD-036] a verified change that only the unverified grade lets in marks the Strike", () => {
    const tactical = { weapon: [{}], grades: ["ITEM_GRADE_TACTICAL"] };
    expect(regraded({}, change("c", { dice: 3 }, tactical))).toEqual([
      [3, true],
    ]);
    expect(regraded({}, change("c", { dice: 3 }))).toEqual([[3, false]]);
  });

  it("[BUILD-036] another area of the weapon at that grade marks the area attack and not the Strike", () => {
    const at = (size: number) => ({
      category: "WEAPON_CATEGORY_SIMPLE",
      groupId: "weapon-group.beam",
      range: 60,
      damage: { dice: 1, die: 6, damageTypeId: FIRE },
      area: { ...AREA, size },
    });
    const weapon = (size: number) => ({
      body: {
        weapon: at(15),
        variants: [
          { grade: "ITEM_GRADE_COMMERCIAL" },
          { grade: "ITEM_GRADE_TACTICAL", weapon: at(size) },
        ],
      },
    });
    const allow = change("allow", { allowAreaStrike: true });
    const marks = (size: number) => {
      const { strikes, areaAttacks } = regradedSheet(weapon(size), allow);
      return [strikes, areaAttacks].map((all) => all.map((a) => a.unverified));
    };
    expect(marks(30)).toEqual([[false], [true]]);
    expect(marks(15)).toEqual([[false], [false]]);
  });

  it("[BUILD-036] a bought item's own effect reads all the hands, also those it gives", () => {
    const lens = entity("item.lens", {
      item: {},
      effects: [
        {
          id: "arms",
          activation: "ACTIVATION_WHILE_EQUIPPED",
          grantHands: { add: 2 },
        },
        change("c", { dice: 3 }, every, { when: fourHands }),
      ],
    });
    const b = armed([gun(), lens], {
      inventory: [entry("gun-1", wielded), entry("lens-1", { state: "worn" })],
    });
    expect(b.sheet.strikes.map((s) => s.damage.dice)).toEqual([3]);
  });

  it("[BUILD-036] a Strike whose two-hand die alone is unverified is unverified", () => {
    const b = with1(
      blade(
        "blade",
        { damage: { dice: 1, die: 12, damageTypeId: FIRE } },
        { traits: ["two-hand:d10"] },
      ),
      { feats: ["feat.big"] },
      {},
      [
        feat(
          "feat.big",
          "GENERAL",
          {},
          [change("a", { dieSteps: 1 })],
          UNCOMMON,
        ),
      ],
    );
    const [s] = b.sheet.strikes;
    expect([s?.damage.die, s?.damage.twoHandDie, s?.unverified]).toEqual([
      12,
      12,
      true,
    ]);
  });
});

describe("an effect whose condition only an attack makes fail", () => {
  const bad = {
    compare: { lhs: ERROR, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
  };
  const cold = { dice: 1, die: 4, damageTypeId: COLD };
  const body = { addTraits: [{ name: "agile" }], extraDamage: [cold] };
  const two = gun("two", { damage: { dice: 2, die: 6, damageTypeId: FIRE } });
  const at = (background: JsonObject[], ids = ["gun-1", "two-1"]) => {
    const b = armed([gun(), two], {
      background,
      hands: 10,
      inventory: ids.map((id) => entry(id, wielded)),
    });
    return {
      strikes: Object.fromEntries(
        b.sheet.strikes.map((s) => [
          s.item,
          { extra: s.damage.extra.length, traits: s.traits, notes: s.notes },
        ]),
      ),
      problems: b.problems.filter((p) =>
        p.message.includes("cannot be computed"),
      ),
    };
  };
  const plain = { extra: 0, traits: [], notes: [] };
  const problem = {
    kind: "data",
    severity: "error",
    entityId: "background.fixture",
    effectId: "c",
    part: "when",
    message:
      'The condition of effect "c" of "background.fixture" cannot be computed: "the expression divides by zero".',
  };

  it("[BUILD-050] adds no trait, damage or note to that attack, with one problem, and all to another", () => {
    for (const extra of [{}, { activation: "ACTIVATION_TOGGLED" }]) {
      const c = change("c", body, undefined, { when: bad, ...extra });
      expect(at([c], ["gun-1", "gun-2"])).toEqual({
        strikes: { "gun-1": plain, "gun-2": plain },
        problems: [problem],
      });
      expect(at([c])).toEqual({
        strikes: {
          "gun-1": plain,
          "two-1": {
            extra: 1,
            traits: [],
            notes: [expect.stringContaining('with "agile"')],
          },
        },
        problems: [problem],
      });
    }
  });

  it("[BUILD-050] is a problem without damage too, and none for an attack it doesn't reach", () => {
    const noDamage = { addTraits: body.addTraits };
    const c = (items?: JsonObject) =>
      change("c", noDamage, items, { when: bad });
    expect(at([c()])).toMatchObject({
      strikes: { "gun-1": plain },
      problems: [problem],
    });
    expect(at([c({ itemIds: ["item.two"] })]).problems).toEqual([]);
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
  const holds = {
    compare: { lhs: LARGE, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
  };
  const never = { not: holds };
  const both = (...items: JsonObject[]) => ({ any: { items } });
  const orders = [
    ["gun-1", "two-1"],
    ["two-1", "gun-1"],
  ];

  it("[BUILD-050] so does one that holds without an attack, and it changes the others outright", () => {
    const when = both(holds, bad);
    for (const [fields, extra] of [
      [{ addTraits: body.addTraits }, 0],
      [body, 1],
    ] as const)
      for (const ids of orders)
        expect(at([change("c", fields, undefined, { when })], ids)).toEqual({
          strikes: {
            "gun-1": plain,
            "two-1": { extra, traits: ["agile"], notes: [] },
          },
          problems: [problem],
        });
    expect(
      at([change("c", body, { itemIds: ["item.two"] }, { when })]).problems,
    ).toEqual([]);
  });

  it("[BUILD-050] one that holds without an attack is judged with the dice it gives, in application order", () => {
    const when = both(holds, bad);
    const dice = (...background: JsonObject[]) => {
      const b = armed([two], {
        background,
        inventory: [entry("two-1", wielded)],
      });
      const [s] = b.sheet.strikes;
      return [
        s?.damage.dice,
        s?.traits,
        b.problems
          .filter((p) => p.message.includes("cannot be computed"))
          .map((p) => p.effectId),
      ];
    };
    const agile = { itemIds: ["item.two"], traits: [{ name: "agile" }] };
    const one = change("c", { dice: 1, addTraits: body.addTraits }, undefined, {
      when,
    });
    expect(dice(change("c", { dice: 3 }, undefined, { when }))).toEqual([
      3,
      [],
      [],
    ]);
    expect(dice(one)).toEqual([2, [], ["c"]]);
    // What it doesn't change, a later effect finds unchanged.
    expect(
      dice(
        one,
        change("d", { addTraits: [{ name: "deadly" }] }, agile),
        change("e", { addTraits: [{ name: "backstabber" }] }, undefined, {
          when,
        }),
      ),
    ).toEqual([2, ["backstabber"], ["c"]]);
  });

  /** Can't be computed with `n` dice. */
  const byDice = (n: number): JsonObject => ({
    op: {
      operator: "OPERATOR_DIV_FLOOR",
      args: [
        { constant: 1 },
        {
          op: {
            operator: "OPERATOR_SUB",
            args: [{ ref: { kind: "REF_KIND_WEAPON_DICE" } }, { constant: n }],
          },
        },
      ],
    },
  });
  /** Holds without an attack, and can't be computed for one with any of these numbers of dice. */
  const failsAt = (...dice: number[]) => ({
    when: both(
      holds,
      ...dice.map((n) => ({
        compare: {
          lhs: byDice(n),
          op: "COMPARE_OP_GE",
          rhs: { constant: 1 },
        },
      })),
    ),
  });
  /** A gun with that many dice: its dice, its traits, and the part, effect and message of each problem. */
  const outcome = (dice: number, ...background: JsonObject[]) => {
    const { sheet, problems } = armed(
      [gun("many", { damage: { dice, die: 6, damageTypeId: FIRE } })],
      { background, inventory: [entry("many-1", wielded)] },
    );
    const [s] = sheet.strikes;
    return {
      dice: s?.damage.dice,
      traits: s?.traits,
      problems: problems.flatMap(({ effectId, message, part }) =>
        message.includes("cannot be computed")
          ? [
              [
                part,
                effectId,
                message.includes("for an attack that effects have changed"),
              ],
            ]
          : [],
      ),
    };
  };
  const adds = (id: string, name: string, extra: JsonObject) =>
    change(id, { addTraits: [{ name }] }, undefined, extra);
  const sets = (id: string, dice: number, extra: JsonObject) =>
    change(id, { dice }, undefined, extra);

  it("[BUILD-050] effects that fail only by another that stays left out come back together", () => {
    const e = adds("e", "agile", failsAt(1));
    const d = adds("d", "deadly", failsAt(1));
    const one = sets("one", 1, failsAt(1, 2));
    for (const effects of [
      [e, d, one],
      [one, e, d],
    ])
      expect(outcome(2, ...effects)).toEqual({
        dice: 2,
        traits: ["agile", "deadly"],
        problems: [["when", "one", false]],
      });
  });

  it("[BUILD-050] effects left out stay so together when one fails once all are back", () => {
    const e = adds("e", "agile", failsAt(1));
    const one = sets("one", 1, failsAt(1));
    expect(outcome(2, e, one)).toEqual({
      dice: 2,
      traits: [],
      problems: [
        ["when", "e", true],
        ["when", "one", true],
      ],
    });
    // Once the first is left out, the second doesn't fail.
    expect(outcome(2, one, e)).toEqual({
      dice: 2,
      traits: ["agile"],
      problems: [["when", "one", true]],
    });
    // Without the others the gun has three dice, for which none of them fails.
    const y = adds("y", "agile", failsAt(2));
    const x = sets("x", 2, failsAt(1));
    expect(outcome(3, x, y)).toEqual({
      dice: 2,
      traits: [],
      problems: [["when", "y", false]],
    });
    expect(outcome(3, x, y, sets("z", 1, failsAt(1)))).toEqual({
      dice: 3,
      traits: ["agile"],
      problems: [
        ["when", "x", true],
        ["when", "z", true],
      ],
    });
  });

  it("[BUILD-050] the problems of an effect left out are those it has for the attack in the end", () => {
    const e = (...dice: number[]) =>
      change(
        "e",
        { extraDamage: [{ value: byDice(1), damageTypeId: COLD }] },
        undefined,
        failsAt(...dice),
      );
    const z = sets("z", 1, failsAt(1));
    expect(outcome(2, e(1, 2)).problems).toEqual([["when", "e", false]]);
    expect(outcome(2, e(1, 2), z).problems).toEqual([
      ["when", "e", false],
      ["when", "z", true],
    ]);
    // Nothing of it fails for the attack in the end, so they are those from the last time that it failed.
    expect(outcome(2, e(1), z).problems).toEqual([
      ["value", "e", true],
      ["when", "e", true],
      ["when", "z", true],
    ]);
  });

  describe("an effect that decides which attacks there are", () => {
    /** The names of the Strikes, and the effect of each problem with whether only effects make it fail. */
    const found = (weapon: JsonObject, ...background: JsonObject[]) => {
      const { sheet, problems } = armed([weapon], {
        background,
        inventory: [entry("one-1", wielded)],
      });
      return {
        strikes: sheet.strikes.map(nameOf),
        problems: problems.flatMap(({ effectId, message }) =>
          message.includes("cannot be computed")
            ? [[effectId, message.includes("effects have changed")]]
            : [],
        ),
      };
    };
    const thrown = [{ name: "thrown", value: "20" }];
    const all = { weapon: [{}] };

    it("[BUILD-050] gives no thrown Strike where another effect fails for the attack it makes", () => {
      const makes = change("makes", { addTraits: thrown }, all, failsAt(2));
      const two = change("two", { dice: 2 }, all, failsAt(1, 2));
      expect(found(blade("one"), makes, two)).toEqual({
        strikes: ["one-1 melee"],
        problems: [
          ["makes", true],
          ["two", false],
        ],
      });
      expect(found(blade("one"), makes).strikes).toEqual([
        "one-1 melee",
        "one-1 thrown",
      ]);
    });

    it("[BUILD-050] allows no Strike with an area weapon where another effect fails for the attack it allows", () => {
      // The thrown Strike of a mode with an area is there only by `allowAreaStrike`.
      const weapon = blade(
        "one",
        { modes: [{ id: "a", label: "A", range: 0, area: AREA }] },
        { traits: ["thrown:20"] },
      );
      const allow = { allowAreaStrike: true };
      const first = change("first", allow, undefined, failsAt(2));
      const two = sets("two", 2, failsAt(1, 2));
      const second = change("second", allow, undefined, failsAt(1));
      const e = adds("e", "agile", failsAt(1));
      expect(found(weapon, first, two, second, e)).toEqual({
        strikes: [],
        problems: [
          ["e", false],
          ["first", true],
          ["second", false],
          ["two", false],
        ],
      });
      expect(found(weapon, first, two, second).strikes).toEqual([
        "one-1 a melee",
        "one-1 a thrown",
      ]);
    });
  });

  it("[BUILD-050] of the messages for several attacks, one that says that effects changed them comes last", () => {
    const e = change(
      "e",
      {
        addTraits: body.addTraits,
        extraDamage: [{ value: byDice(1), damageTypeId: COLD }],
      },
      undefined,
      failsAt(1),
    );
    // It fails for the second gun too, and only it makes the first effect fail there.
    const z = change("z", { dice: 1 }, { itemIds: ["item.two"] }, failsAt(1));
    const messages = (ids: string[]) =>
      at([e, z], ids).problems.map((p) => [
        p.part,
        p.effectId,
        p.message.includes("for an attack that effects have changed"),
      ]);
    for (const ids of orders)
      expect(messages(ids)).toEqual([
        ["value", "e", false],
        ["when", "e", false],
        ["when", "z", true],
      ]);
    expect(messages(["two-1"])).toEqual([
      ["value", "e", true],
      ["when", "e", true],
      ["when", "z", true],
    ]);
  });

  it("[BUILD-050] many effects whose conditions read what the others change don't exhaust the stack", () => {
    const n = 600;
    const many = Array.from({ length: n }, (_, i) =>
      change(`c${i}`, { dice: 1 }, undefined, { when: both(holds, bad) }),
    );
    // Arguments stay on the stack during the call. These take about 720 of the 984 KB that Node gives it, so few
    // effects are enough to exhaust the rest.
    const problems: (...held: readonly number[]) => unknown[] = () =>
      at(many, ["gun-1"]).problems;
    expect(problems(...Array<number>(90_000).fill(0))).toHaveLength(n);
  });

  it("[BUILD-036] a condition that is false for the attack gives it no note and no problem", () => {
    const enough = {
      compare: {
        lhs: { ref: { kind: "REF_KIND_WEAPON_DICE" } },
        op: "COMPARE_OP_GE",
        rhs: { constant: 2 },
      },
    };
    const note = [expect.stringContaining('with "agile"')];
    for (const extra of [{}, { activation: "ACTIVATION_TOGGLED" }]) {
      const c = change("c", { addTraits: body.addTraits }, undefined, {
        when: enough,
        ...extra,
      });
      expect(at([c])).toEqual({
        strikes: { "gun-1": plain, "two-1": { ...plain, notes: note } },
        problems: [],
      });
    }
    const c = change("c", body, undefined, {
      when: { all: { items: [enough, bad] } },
    });
    expect(at([c], ["gun-1"])).toEqual({
      strikes: { "gun-1": plain },
      problems: [],
    });
    expect(
      at(
        [
          change("c", body, undefined, {
            when: { all: { items: [never, bad] } },
          }),
        ],
        ["gun-1"],
      ),
    ).toEqual({ strikes: { "gun-1": plain }, problems: [] });
  });

  it("[BUILD-050] reasons that differ between attacks are one problem in any inventory order", () => {
    for (const fields of [body, { addTraits: body.addTraits }])
      for (const when of [both(bad, huge), both(holds, bad, huge)])
        for (const ids of orders)
          expect(
            at([change("c", fields, undefined, { when })], ids).problems,
          ).toEqual([problem]);
    const value = (kind: { lhs: JsonObject }) => ({ value: kind.lhs });
    const c = change("c", {
      extraDamage: [value(bad.compare), value(huge.compare)],
    });
    const [first, second] = orders.map((ids) => at([c], ids).problems);
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it("[BUILD-050] a value and a condition that fail are a problem each", () => {
    const value = huge.compare.lhs;
    const kinds = (background: JsonObject[], ids: string[]) =>
      at(background, ids).problems.map((p) => [
        p.effectId,
        p.message.split(" cannot")[0],
      ]);
    const OF = '"c" of "background.fixture"';
    for (const ids of orders) {
      // The condition fails with one die, the value with two.
      for (const when of [bad, both(holds, bad)])
        expect(
          kinds(
            [change("c", { extraDamage: [{ value }] }, undefined, { when })],
            ids,
          ),
        ).toEqual([
          ["c", `Effect ${OF}`],
          ["c", `The condition of effect ${OF}`],
        ]);
      expect(
        kinds(
          [change("c", { strikeWhen: bad, extraDamage: [{ value }] })],
          ids,
        ),
      ).toEqual([
        ["c", `The attack condition of effect ${OF}`],
        ["c", `Effect ${OF}`],
      ]);
    }
    // Both fail with one die.
    for (const when of [bad, both(holds, bad)])
      expect(
        kinds(
          [
            change("c", { extraDamage: [{ value: ERROR }] }, undefined, {
              when,
            }),
          ],
          ["gun-1"],
        ),
      ).toHaveLength(2);
    expect(
      kinds(
        [
          {
            ...modifier("c", "STRIKE_ATTACK", 1, { when: bad }),
            modifier: {
              selector: { target: "SELECTOR_TARGET_STRIKE_ATTACK" },
              bonusType: "BONUS_TYPE_UNTYPED",
              value: ERROR,
            },
          },
        ],
        ["gun-1"],
      ),
    ).toHaveLength(2);
  });

  it("[BUILD-036] hides no note that another effect gives in the same words", () => {
    const more = (id: string, when: JsonObject) =>
      change(id, { dice: 3 }, undefined, { when, label: "Focus" });
    const { strikes } = at([more("c", bad), more("d", PLAY)], ["gun-1"]);
    expect(strikes["gun-1"]?.notes).toEqual([expect.stringContaining("Focus")]);
  });
});

describe("the printed ammunition of a Strike", () => {
  const allow = change("allow", { allowAreaStrike: true });
  const PISTOL = { magazine: 10, expend: 2 };
  const flamethrower = gun("flamethrower", {
    ...PISTOL,
    category: "WEAPON_CATEGORY_MARTIAL",
    range: 0,
    area: AREA,
    damage: { dice: 1, die: 10, damageTypeId: FIRE },
  });

  it("[BUILD-062] is the weapon's magazine and expend, each only when it has one", () => {
    const printed = (weapon: JsonObject) =>
      only(gun("gun", weapon)).printedAmmunition;
    expect(printed(PISTOL)).toEqual(PISTOL);
    expect(printed({ magazine: 1 })).toEqual({ magazine: 1 });
    expect(printed({ expend: 1 })).toEqual({ expend: 1 });
    expect(only(gun())).not.toHaveProperty("printedAmmunition");
  });

  it("[BUILD-062] is the mode's own where it has one", () => {
    const modes = [
      mode("both", { magazine: 4, expend: 3 }),
      mode("expend", { expend: 5 }),
      mode("none"),
    ];
    const printed = (weapon: JsonObject) =>
      strikesOf(gun("gun", { ...weapon, modes })).map(
        (s) => s.printedAmmunition,
      );
    expect(printed(PISTOL)).toEqual([
      { magazine: 4, expend: 3 },
      { magazine: 10, expend: 5 },
      PISTOL,
    ]);
    expect(printed({})).toEqual([
      { magazine: 4, expend: 3 },
      { expend: 5 },
      undefined,
    ]);
  });

  it("[BUILD-062] is on no melee or thrown Strike", () => {
    const weapon = blade("blade", PISTOL, { traits: ["thrown:20"] });
    expect(
      strikesOf(weapon).map((s) => [s.kind, "printedAmmunition" in s]),
    ).toEqual([
      ["melee", false],
      ["thrown", false],
    ]);
  });

  it("[BUILD-062] has no expend for the Strike of an area weapon, and an automatic weapon's keeps it", () => {
    const b = armed([flamethrower], {
      background: [allow],
      inventory: [entry("flamethrower-1", wielded)],
    });
    expect(b.sheet.strikes.map((s) => s.printedAmmunition)).toEqual([
      { magazine: 10 },
    ]);
    expect(b.sheet.areaAttacks.map((a) => a.printedAmmunition)).toEqual([
      PISTOL,
    ]);
    const automatic = gun(
      "gun",
      { magazine: 20, expend: 1 },
      { traits: ["automatic"] },
    );
    expect(only(automatic, { background: [allow] }).printedAmmunition).toEqual({
      magazine: 20,
      expend: 1,
    });
    const bare = gun("gun", { area: AREA, expend: 2 });
    expect(only(bare, { background: [allow] })).not.toHaveProperty(
      "printedAmmunition",
    );
  });

  it("[BUILD-062] is what the errata print", () => {
    const pistol = gun("zero", PISTOL);
    const { file, ruleset } = character([pistol], {
      inventory: [entry("zero-1", wielded)],
    });
    const errata = bundle({
      source: "fixture-errata",
      date: "2030-02-01",
      kind: "SOURCE_KIND_ERRATA",
      amends: FIXTURE_SOURCE,
      overrides: [
        patch("item.zero", "item.weapon.magazine", {
          item: { weapon: { magazine: 8 } },
        }),
      ],
    });
    const printed = (rules: typeof ruleset) =>
      build(file, rules).sheet.strikes.map((s) => s.printedAmmunition);
    expect(printed(ruleset)).toEqual([PISTOL]);
    expect(
      printed(
        fixtureRuleset(
          fixtureBundle([...withGeneralSlot(starterEntities()), pistol]),
          errata,
        ),
      ),
    ).toEqual([{ magazine: 8, expend: 2 }]);
  });
});
