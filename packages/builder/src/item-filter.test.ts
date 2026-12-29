import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { starterChoices, starterEntities } from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { build } from "./build.ts";
import { item } from "./owned.testing.ts";
import type { Pick } from "./types.ts";

const PASSIVE = "ACTIVATION_PASSIVE";
const DRILL = "class-feature.fixture-drill";
const HERITAGE = "heritage.fixture";

const weapon = (name: string, category: string, body: JsonObject = {}) =>
  item(
    name,
    { weapon: { category: `WEAPON_CATEGORY_${category}` }, ...body },
    category === "ADVANCED" ? { traits: [{ name: "fixture" }] } : {},
  );
const armor = (name: string, category: string) =>
  item(name, { armor: { category: `ARMOR_CATEGORY_${category}` } });
const ITEMS = [
  weapon("blade", "MARTIAL", { level: 2 }),
  weapon("cannon", "ADVANCED"),
  weapon("club", "SIMPLE"),
  weapon("claw", "UNARMED"),
  armor("plate", "HEAVY"),
  armor("vest", "LIGHT"),
  item("lamp"),
];

const weapons = (...categories: string[]) => ({
  weapon: [{ categories: categories.map((c) => `WEAPON_CATEGORY_${c}`) }],
});
const train = (
  kind: "weapon" | "armor",
  match: JsonObject,
  rank = "TRAINED",
) => ({
  id: `train-${kind}-${rank.toLowerCase()}`,
  activation: PASSIVE,
  grantProficiency: {
    selector: {
      target: `SELECTOR_TARGET_${kind.toUpperCase()}_PROFICIENCY`,
      [kind]: match,
    },
    rank: `PROFICIENCY_RANK_${rank}`,
  },
});
const TRAINED = { minRank: "PROFICIENCY_RANK_TRAINED" };

/** The class feature's choice `favorite` with `filter`, after a build with `pick` in it. */
function favorite(
  filter: JsonObject,
  {
    pick,
    before = [],
    after = [],
    inventory = [],
    choice = {},
    items = ITEMS,
    heritage,
  }: {
    readonly pick?: Pick;
    readonly before?: JsonObject[];
    readonly after?: JsonObject[];
    readonly inventory?: CharacterFile["inventory"];
    readonly choice?: JsonObject;
    readonly items?: JsonObject[];
    /** The effects of the heritage, whose own choice `favorite` has the pick `item.club`. */
    readonly heritage?: JsonObject[];
  } = {},
) {
  const effects = [
    ...before,
    {
      id: "favorite",
      activation: PASSIVE,
      choiceSet: {
        id: "favorite",
        filter: { kind: "ENTITY_KIND_ITEM", ...filter },
        ...choice,
      },
    },
    ...after,
  ];
  const ruleset = fixtureRuleset(
    fixtureBundle([
      ...starterEntities().map((e) => {
        if (e["id"] === DRILL)
          return entity(DRILL, { classFeature: {}, effects });
        return e["id"] === HERITAGE && heritage !== undefined
          ? { ...e, effects: heritage }
          : e;
      }),
      ...items,
    ]),
  );
  const file: CharacterFile = {
    ...fixtureCharacter(ruleset, {
      choices: [
        ...starterChoices(),
        ...(heritage === undefined
          ? []
          : [{ slot: `${HERITAGE}/favorite`, level: 1, picks: ["item.club"] }]),
        ...(pick === undefined
          ? []
          : [{ slot: `${DRILL}/favorite`, level: 1, picks: [pick] }]),
      ],
    }),
    inventory: inventory ?? [],
  };
  const b = build(file, ruleset);
  const open = b.choices.find((c) => c.slot === `${DRILL}/favorite`);
  if (open === undefined) throw new Error("the choice is not open");
  return {
    options: open.options,
    picks: open.picks,
    complete: open.complete,
    problems: b.problems.map((p) => [p.kind, p.entityId]),
  };
}

describe("item filters", () => {
  it("[BUILD-016] an item match limits the items, and a second match adds what it fits", () => {
    expect(favorite({ item: weapons("MARTIAL") }).options).toEqual([
      "item.blade",
    ]);
    const two = {
      item: {
        weapon: [...weapons("MARTIAL").weapon, ...weapons("SIMPLE").weapon],
      },
    };
    expect(favorite(two).options).toEqual(["item.blade", "item.club"]);
    expect(favorite({}).options).toHaveLength(ITEMS.length);
  });

  it("[BUILD-017] an item the match refuses is one illegal-pick", () => {
    const filter = { item: weapons("MARTIAL") };
    expect(favorite(filter, { pick: "item.club" })).toMatchObject({
      picks: [],
      complete: false,
      problems: [["illegal-pick", "item.club"]],
    });
    expect(favorite(filter, { pick: "item.blade" })).toMatchObject({
      picks: ["item.blade"],
      complete: true,
      problems: [],
    });
  });

  it("[BUILD-016] maxLevel bounds an item's level, and traits match an item's", () => {
    const low = favorite({
      maxLevel: { constant: 1 },
      ...{ item: weapons("MARTIAL", "SIMPLE") },
    });
    expect(low.options).toEqual(["item.club"]);
    expect(favorite({ traits: ["fixture"] }).options).toEqual(["item.cannon"]);
  });

  it("[BUILD-016] an item of the rules is read at its default grade", () => {
    const graded = item("rifle", {
      weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL", level: 1 },
        { grade: "ITEM_GRADE_ADVANCED", level: 9 },
      ],
    });
    const grade = (g: string) =>
      favorite({ item: { grades: [`ITEM_GRADE_${g}`] } }, { items: [graded] })
        .options;
    expect(grade("COMMERCIAL")).toEqual(["item.rifle"]);
    expect(grade("ADVANCED")).toEqual([]);
  });

  it("[BUILD-016] a choice with no item to offer is complete, unless it waits for another choice", () => {
    const none = favorite({ item: weapons("MARTIAL") }, { items: [] });
    expect(none).toEqual({
      options: [],
      picks: [],
      complete: true,
      problems: [],
    });
    const first = {
      id: "first",
      activation: PASSIVE,
      choiceSet: { id: "first", filter: { kind: "ENTITY_KIND_ITEM" } },
    };
    expect(
      favorite({ matchesChoice: "first" }, { before: [first] }),
    ).toMatchObject({ options: [], complete: false });
    expect(
      favorite({ kind: "ENTITY_KIND_SPELL" }, { items: [] }).complete,
    ).toBe(false);
    expect(
      favorite({}, { items: [], choice: { allowLoreTopic: true } }).complete,
    ).toBe(false);
  });

  it("[BUILD-016] a choice of more items than there are stays incomplete", () => {
    const two = { choice: { count: { constant: 2 } } };
    const filter = { item: weapons("SIMPLE") };
    expect(favorite(filter, two)).toMatchObject({
      options: ["item.club"],
      complete: false,
    });
    expect(favorite(filter, { ...two, pick: "item.club" }).complete).toBe(
      false,
    );
  });

  describe("a choice that waits for another", () => {
    const among = (
      id: string,
      filter: JsonObject,
      choice: JsonObject = {},
    ) => ({
      id,
      activation: PASSIVE,
      choiceSet: {
        id,
        filter: { kind: "ENTITY_KIND_ITEM", ...filter },
        ...choice,
      },
    });
    const none = { item: { itemIds: ["item.none"] } };
    const complete = (matchesChoice: string, ...before: JsonObject[]) => {
      const r = favorite({ matchesChoice }, { before });
      expect(r.options).toEqual([]);
      return r.complete;
    };

    it("[BUILD-016] is complete when that one has no option, through a chain in any order", () => {
      const chain = [
        among("first", none),
        among("second", { matchesChoice: "first" }),
        among("third", { matchesChoice: "second" }),
      ];
      expect(complete("first", ...chain)).toBe(true);
      expect(complete("third", ...chain)).toBe(true);
      expect(complete("third", ...chain.toReversed())).toBe(true);
      expect(
        complete("first", among("first", { kind: "ENTITY_KIND_SPELL" })),
      ).toBe(true);
    });

    it("[BUILD-016] is incomplete while the chain ends in a choice that can take a pick", () => {
      const second = among("second", { matchesChoice: "first" });
      expect(complete("second", among("first", {}), second)).toBe(false);
      expect(
        complete(
          "second",
          among("first", none, { allowLoreTopic: true }),
          second,
        ),
      ).toBe(false);
    });

    it("[BUILD-016] is complete when the chain is a ring or the choice it names is not open", () => {
      expect(complete("favorite")).toBe(true);
      expect(
        complete("first", among("first", { matchesChoice: "favorite" })),
      ).toBe(true);
      expect(complete("absent")).toBe(true);
    });

    it("[BUILD-016] is complete when that one takes no pick: a count of 0, or a budget no option fits", () => {
      breaksRule("choice_set.budget_needs_option_list");
      const second = among("second", { matchesChoice: "first" });
      for (const size of [
        { count: { constant: 0 } },
        { budget: { constant: 0 } },
      ]) {
        const first = among("first", {}, size);
        expect(complete("first", first)).toBe(true);
        expect(complete("second", first, second)).toBe(true);
      }
      for (const size of [
        { count: { constant: 1 } },
        { budget: { constant: 1 } },
      ])
        expect(complete("first", among("first", {}, size))).toBe(false);
      const lore = (budget: number) =>
        among("first", none, {
          allowLoreTopic: true,
          budget: { constant: budget },
        });
      expect(complete("first", lore(1))).toBe(false);
      expect(complete("first", lore(0))).toBe(true);
      const reach = (budget: number) => ({
        id: "first",
        activation: PASSIVE,
        choiceSet: {
          id: "first",
          budget: { constant: budget },
          optionList: { options: [{ id: "reach", label: "Reach", cost: 2 }] },
        },
      });
      expect(complete("first", reach(2))).toBe(false);
      expect(complete("first", reach(1))).toBe(true);
    });

    it("[BUILD-016] is incomplete when a count that cannot be computed keeps that one from opening", () => {
      const ratio = (denominator: number) => ({
        count: {
          op: {
            operator: "OPERATOR_DIV_FLOOR",
            args: [{ constant: 0 }, { constant: denominator }],
          },
        },
      });
      expect(complete("first", among("first", {}, ratio(1)))).toBe(true);
      expect(complete("first", among("first", {}, ratio(0)))).toBe(false);
      expect(
        complete(
          "second",
          among("first", {}, ratio(0)),
          among("second", { matchesChoice: "first" }),
        ),
      ).toBe(false);
    });
  });
});

describe("minRank", () => {
  const martial = train("weapon", weapons("MARTIAL").weapon[0] ?? {});

  it("[BUILD-016] trained lists only the weapons and armor the character is trained in", () => {
    expect(favorite(TRAINED, { before: [martial] }).options).toEqual([
      "item.blade",
    ]);
    const light = train("armor", { categories: ["ARMOR_CATEGORY_LIGHT"] });
    expect(favorite(TRAINED, { before: [martial, light] }).options).toEqual([
      "item.blade",
      "item.vest",
    ]);
  });

  it("[BUILD-016] a higher rank needs that rank or a better one", () => {
    const expert = { minRank: "PROFICIENCY_RANK_EXPERT" };
    const options = (rank: string) =>
      favorite(expert, {
        before: [train("weapon", weapons("MARTIAL").weapon[0] ?? {}, rank)],
      }).options;
    expect(options("TRAINED")).toEqual([]);
    expect(options("EXPERT")).toEqual(["item.blade"]);
    expect(options("MASTER")).toEqual(["item.blade"]);
  });

  it("[BUILD-016] a weapon has the rank of its best mode", () => {
    const hybrid = item("hybrid", {
      weapon: {
        category: "WEAPON_CATEGORY_MARTIAL",
        groupId: "weapon-group.sword",
        modes: [{ id: "shot", label: "Shot", groupId: "weapon-group.laser" }],
      },
    });
    const options = (group: string) =>
      favorite(TRAINED, {
        before: [train("weapon", { groupIds: [`weapon-group.${group}`] })],
        items: [hybrid],
      }).options;
    expect(options("laser")).toEqual(["item.hybrid"]);
    expect(options("sword")).toEqual(["item.hybrid"]);
    expect(options("bow")).toEqual([]);
  });

  it("[BUILD-016] a training granted after the choice counts", () => {
    expect(
      favorite(TRAINED, { pick: "item.blade", after: [martial] }),
    ).toMatchObject({
      options: ["item.blade"],
      picks: ["item.blade"],
      problems: [],
    });
  });

  it("[BUILD-016][BUILD-017] the training the choice's own pick gives does not count", () => {
    const own = train("weapon", { fromChoice: "favorite" });
    expect(
      favorite(TRAINED, {
        pick: "item.cannon",
        before: [martial],
        after: [own],
      }),
    ).toMatchObject({
      options: ["item.blade"],
      problems: [["illegal-pick", "item.cannon"]],
    });
  });

  it("[BUILD-016] familiarity and a mirror that read the choice's own pick do not count", () => {
    const familiar = {
      id: "familiar",
      activation: PASSIVE,
      weaponFamiliarity: { weapon: [{ fromChoice: "favorite" }] },
    };
    const weaponSelector = (match: JsonObject) => ({
      target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
      weapon: match,
    });
    const mirror = {
      id: "mirror",
      activation: PASSIVE,
      mirrorProficiency: {
        from: weaponSelector(weapons("MARTIAL").weapon[0] ?? {}),
        to: weaponSelector({ fromChoice: "favorite" }),
        minRank: "PROFICIENCY_RANK_TRAINED",
      },
    };
    for (const effect of [familiar, mirror])
      expect(
        favorite(TRAINED, {
          pick: "item.cannon",
          before: [martial],
          after: [effect],
        }),
      ).toMatchObject({
        options: ["item.blade"],
        problems: [["illegal-pick", "item.cannon"]],
      });
  });

  it("[BUILD-016] what a mirror gives from the rank of the choice's own pick does not count", () => {
    const selector = (match: JsonObject) => ({
      target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
      weapon: match,
    });
    const mirror = {
      id: "mirror",
      activation: PASSIVE,
      mirrorProficiency: {
        from: selector({ fromChoice: "favorite" }),
        to: selector(weapons("ADVANCED").weapon[0] ?? {}),
        minRank: "PROFICIENCY_RANK_TRAINED",
      },
    };
    expect(
      favorite(TRAINED, {
        pick: "item.blade",
        before: [martial],
        after: [mirror],
      }),
    ).toMatchObject({ options: ["item.blade"], picks: ["item.blade"] });
  });

  it("[BUILD-016] the training another feature's choice of the same id gives counts", () => {
    const heritage = [
      {
        id: "favorite",
        activation: PASSIVE,
        choiceSet: { id: "favorite", explicit: { ids: ["item.club"] } },
      },
      train("weapon", { fromChoice: "favorite" }),
    ];
    expect(favorite(TRAINED, { before: [martial], heritage }).options).toEqual([
      "item.blade",
      "item.club",
    ]);
  });

  it("[BUILD-017] a pick below the rank is one illegal-pick", () => {
    expect(
      favorite(TRAINED, { pick: "item.club", before: [martial] }).problems,
    ).toEqual([["illegal-pick", "item.club"]]);
    expect(favorite(TRAINED, { pick: "item.lamp" }).problems).toEqual([
      ["illegal-pick", "item.lamp"],
    ]);
  });

  it("[BUILD-016] an unarmed attack counts as a weapon only when the filter asks for one", () => {
    const before = [train("weapon", weapons("UNARMED").weapon[0] ?? {})];
    expect(favorite(TRAINED, { before }).options).toEqual([]);
    expect(
      favorite({ ...TRAINED, item: weapons("UNARMED") }, { before }).options,
    ).toEqual(["item.claw"]);
    expect(
      favorite(
        { ...TRAINED, item: { weapon: [{ includeUnarmed: true }] } },
        { before },
      ).options,
    ).toEqual(["item.claw"]);
  });
});

describe("owned items in build", () => {
  const inventory = [
    { id: "club-1", item: "item.club", state: "carried" as const },
    { id: "blade-1", item: "item.blade", state: "carried" as const },
  ];
  const owned = { owned: true, item: weapons("MARTIAL") };

  it("[BUILD-016][BUILD-017] build offers the inventory's entries and judges their picks", () => {
    expect(favorite(owned, { inventory, pick: { owned: "blade-1" } })).toEqual({
      options: [{ owned: "blade-1" }],
      picks: [{ owned: "blade-1" }],
      complete: true,
      problems: [],
    });
    expect(
      favorite(owned, { inventory, pick: { owned: "sold-1" } }).problems,
    ).toEqual([["orphaned-pick", undefined]]);
    expect(
      favorite(owned, { inventory, pick: { owned: "club-1" } }).problems,
    ).toEqual([["illegal-pick", undefined]]);
  });

  it("[BUILD-016] an owned choice of a character with no fitting item is complete", () => {
    expect(favorite(owned)).toMatchObject({ options: [], complete: true });
  });

  it("[BUILD-016] minRank reads the owned item's own category", () => {
    expect(
      favorite(
        { owned: true, ...TRAINED },
        {
          inventory,
          before: [train("weapon", weapons("SIMPLE").weapon[0] ?? {})],
        },
      ).options,
    ).toEqual([{ owned: "club-1" }]);
  });
});
