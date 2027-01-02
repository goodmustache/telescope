import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile, Choice } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  choose,
  feat,
  grantFixed,
  starterChoices,
  starterEntities,
  temporarily,
  trainSkill,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
  skill,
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

/** What a build may have beside the filter of the class feature's choice `favorite`. */
interface Setup {
  readonly pick?: Pick;
  readonly before?: JsonObject[];
  readonly after?: JsonObject[];
  readonly inventory?: CharacterFile["inventory"];
  readonly grantedGear?: CharacterFile["grantedGear"];
  readonly choice?: JsonObject;
  readonly items?: JsonObject[];
  /** The effects of the heritage, whose own choice `favorite` has the pick `item.club`. */
  readonly heritage?: JsonObject[];
  /** The picks of other choices. */
  readonly choices?: Choice[];
  /** Whether the choice is temporary. */
  readonly temporary?: boolean;
}

/** A build with `pick` in the class feature's choice `favorite`, which has `filter`. */
function built(
  filter: JsonObject,
  {
    pick,
    before = [],
    after = [],
    inventory = [],
    grantedGear = [],
    choice = {},
    items = ITEMS,
    heritage,
    choices = [],
    temporary = false,
  }: Setup = {},
) {
  const effects = [
    ...before,
    {
      id: "favorite",
      activation: PASSIVE,
      choiceSet: {
        id: "favorite",
        ...("explicit" in choice
          ? {}
          : { filter: { kind: "ENTITY_KIND_ITEM", ...filter } }),
        ...choice,
      },
      ...(temporary ? { temporary: "TEMPORARY_LIMIT_PERMANENT_OPTIONS" } : {}),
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
        ...choices,
        ...(heritage === undefined
          ? []
          : [{ slot: `${HERITAGE}/favorite`, level: 1, picks: ["item.club"] }]),
        ...(pick === undefined
          ? []
          : [{ slot: `${DRILL}/favorite`, level: 1, picks: [pick] }]),
      ],
    }),
    inventory: inventory ?? [],
    grantedGear,
  };
  return build(file, ruleset);
}

/** The class feature's choice `favorite` with `filter`, after a build with `pick` in it. */
function favorite(filter: JsonObject, setup?: Setup) {
  const b = built(filter, setup);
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

  const weaponOf = (category: string) => weapons(category).weapon[0] ?? {};
  const weaponSelector = (category: string) => ({
    target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
    weapon: weaponOf(category),
  });
  it.each<[string, JsonObject, string?]>([
    ["training", train("weapon", weaponOf("ADVANCED"))],
    [
      "armor familiarity",
      {
        id: "familiar",
        activation: PASSIVE,
        armorFamiliarity: { armor: [{ itemIds: ["item.plate"] }] },
      },
      "item.plate",
    ],
    [
      "weapon familiarity",
      {
        id: "familiar",
        activation: PASSIVE,
        weaponFamiliarity: { weapon: [{ itemIds: ["item.cannon"] }] },
      },
    ],
    [
      "a mirror",
      {
        id: "mirror",
        activation: PASSIVE,
        mirrorProficiency: {
          from: weaponSelector("MARTIAL"),
          to: weaponSelector("ADVANCED"),
          minRank: "PROFICIENCY_RANK_TRAINED",
        },
      },
    ],
  ])(
    "[BUILD-016][BUILD-064] %s that only the choice's own pick lets apply does not count",
    (_, effect, pick = "item.cannon") => {
      const judged = (when: JsonObject) =>
        favorite(TRAINED, {
          pick,
          before: [
            { ...martial, id: "martial" },
            train("armor", { categories: ["ARMOR_CATEGORY_MEDIUM"] }),
          ],
          after: [{ ...effect, when }],
        });
      const picked = (value: string) => ({
        term: {
          kind: "TERM_KIND_CHOICE_EQUALS",
          choiceId: "favorite",
          value,
        },
      });
      expect(judged(picked(pick))).toMatchObject({
        options: ["item.blade"],
        problems: [["illegal-pick", pick]],
      });
      expect(judged({ not: picked("item.blade") })).toMatchObject({
        options: ["item.blade", pick],
        picks: [pick],
        problems: [],
      });
    },
  );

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

  it("[BUILD-016][BUILD-058] a temporary training supports only a temporary pick of an item", () => {
    const offered = (temporary: boolean) =>
      favorite(
        { ...TRAINED, item: weapons("ADVANCED") },
        {
          before: [
            temporarily(train("weapon", weapons("ADVANCED").weapon[0] ?? {})),
          ],
          temporary,
        },
      ).options;
    expect(offered(true)).toEqual(["item.cannon"]);
    expect(offered(false)).toEqual([]);
  });
});

describe("minRank on skills", () => {
  const SKILL = { kind: "ENTITY_KIND_SKILL", ...TRAINED };
  const items = [skill("guile", "ATTRIBUTE_CHARISMA")];
  /** The skills the standard character is trained in. */
  const KNOWN = ["skill.brawn", "skill.finesse", "skill.insight"];
  const guile = trainSkill("train-guile", "skill.guile");
  /** Trains what the choice `favorite` of its own entity picks, to `rank`. */
  const trainPick = (rank = "TRAINED", selector: JsonObject = {}) => ({
    id: "train-pick",
    activation: PASSIVE,
    grantProficiency: {
      selector: { target: "SELECTOR_TARGET_SKILL", ...selector },
      rank: `PROFICIENCY_RANK_${rank}`,
      onRedundant: "ON_REDUNDANT_NONE",
      ...("key" in selector ? {} : { choiceId: "favorite" }),
    },
  });
  const LORE = { allowLoreTopic: true };

  it("[BUILD-064] offers and accepts only the skills with the rank", () => {
    expect(favorite(SKILL, { pick: "skill.guile", items })).toMatchObject({
      options: KNOWN,
      problems: [["illegal-pick", "skill.guile"]],
    });
    expect(favorite(SKILL, { pick: "skill.brawn", items })).toMatchObject({
      options: KNOWN,
      picks: ["skill.brawn"],
      complete: true,
      problems: [],
    });
  });

  it("[BUILD-064] a higher rank needs that rank or a better one", () => {
    const expert = { ...SKILL, minRank: "PROFICIENCY_RANK_EXPERT" };
    const raised = (rank: string) =>
      favorite(expert, {
        items,
        before: [
          {
            ...guile,
            grantProficiency: {
              ...(guile["grantProficiency"] as JsonObject),
              rank: `PROFICIENCY_RANK_${rank}`,
            },
          },
        ],
      }).options;
    expect(raised("TRAINED")).toEqual([]);
    expect(raised("EXPERT")).toEqual(["skill.guile"]);
    expect(raised("MASTER")).toEqual(["skill.guile"]);
  });

  it("[BUILD-064] a training that applies after the choice counts", () => {
    const later = [
      {
        id: "other",
        activation: PASSIVE,
        choiceSet: {
          id: "other",
          explicit: { ids: ["skill.guile"] },
        },
      },
      {
        ...trainPick(),
        grantProficiency: {
          ...trainPick().grantProficiency,
          choiceId: "other",
        },
      },
    ];
    const made = (picks: Pick[]) =>
      favorite(SKILL, {
        pick: "skill.guile",
        items,
        after: later,
        choices: [{ slot: `${DRILL}/other`, level: 1, picks }],
      });
    expect(made(["skill.guile"])).toMatchObject({
      options: ["skill.brawn", "skill.finesse", "skill.guile", "skill.insight"],
      picks: ["skill.guile"],
      problems: [],
    });
    expect(made([]).problems).toEqual([["illegal-pick", "skill.guile"]]);
  });

  it("[BUILD-064] a rank that a mirror gives counts", () => {
    const mirror = {
      id: "mirror",
      activation: PASSIVE,
      mirrorProficiency: {
        from: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
        to: { target: "SELECTOR_TARGET_SKILL", key: "skill.guile" },
        minRank: "PROFICIENCY_RANK_TRAINED",
      },
    };
    expect(favorite(SKILL, { items, after: [mirror] }).options).toContain(
      "skill.guile",
    );
  });

  it("[BUILD-064] what the choice's own pick trains does not count", () => {
    expect(
      favorite(SKILL, { pick: "skill.guile", items, after: [trainPick()] }),
    ).toMatchObject({
      options: KNOWN,
      problems: [["illegal-pick", "skill.guile"]],
    });
  });

  it("[BUILD-064] what a mirror gives from the training of the choice's own pick does not count", () => {
    const mirror = {
      id: "mirror",
      activation: PASSIVE,
      mirrorProficiency: {
        from: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
        to: { target: "SELECTOR_TARGET_SKILL", key: "skill.guile" },
        minRank: "PROFICIENCY_RANK_EXPERT",
      },
    };
    expect(
      favorite(SKILL, {
        pick: "skill.brawn",
        items,
        after: [trainPick("EXPERT"), mirror],
      }),
    ).toMatchObject({ options: KNOWN, picks: ["skill.brawn"], problems: [] });
  });

  it("[BUILD-064] a pick that raises its skill keeps the rank it had without it", () => {
    const expert = { ...SKILL, minRank: "PROFICIENCY_RANK_EXPERT" };
    const raise = { pick: "skill.brawn", items, after: [trainPick("EXPERT")] };
    expect(favorite(SKILL, raise)).toMatchObject({
      picks: ["skill.brawn"],
      problems: [],
    });
    expect(favorite(expert, raise).problems).toEqual([
      ["illegal-pick", "skill.brawn"],
    ]);
  });

  it("[BUILD-064] a training that the choice's own pick only repeats counts", () => {
    const pick = { pick: "skill.guile", items };
    const kept = { picks: ["skill.guile"], problems: [] };
    expect(
      favorite(SKILL, { ...pick, after: [guile, trainPick()] }),
      "another grant of the same entity",
    ).toMatchObject(kept);
    expect(
      favorite(SKILL, { ...pick, after: [guile, trainPick("EXPERT")] }),
      "another grant of the same entity, at a lower rank",
    ).toMatchObject(kept);
    expect(
      favorite(SKILL, {
        ...pick,
        items: [
          ...items,
          feat("feat.tutor", "SKILL", {}, [{ ...guile, id: "train-pick" }]),
        ],
        after: [grantFixed("tutor", "feat.tutor"), trainPick()],
      }),
      "another entity",
    ).toMatchObject(kept);
  });

  const when = (effect: JsonObject, term: JsonObject) => ({
    ...effect,
    when: { term },
  });
  const ifPicked = (effect: JsonObject, id: string) =>
    when(effect, {
      kind: "TERM_KIND_CHOICE_EQUALS",
      choiceId: "favorite",
      value: id,
    });
  const ifHeld = (effect: JsonObject, id: string) =>
    when(effect, { kind: "TERM_KIND_HAS_ENTITY", value: id });
  const mirrorTo = (key: string) => ({
    id: "mirror",
    activation: PASSIVE,
    mirrorProficiency: {
      from: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
      to: { target: "SELECTOR_TARGET_SKILL", key },
      minRank: "PROFICIENCY_RANK_TRAINED",
    },
  });

  it.each<[string, JsonObject[]]>([
    ["a grant that doesn't apply", [ifHeld(guile, "feat.spare"), trainPick()]],
    ["a grant that the pick lets apply", [ifPicked(guile, "skill.guile")]],
    ["a temporary grant", [temporarily(guile), trainPick()]],
    [
      "a mirror that the pick lets apply",
      [ifPicked(mirrorTo("skill.guile"), "skill.guile")],
    ],
  ])("[BUILD-064] %s does not support the choice's own pick", (_, after) => {
    expect(
      favorite(SKILL, {
        pick: "skill.guile",
        items: [...items, feat("feat.spare", "SKILL")],
        after,
      }),
    ).toMatchObject({
      options: KNOWN,
      problems: [["illegal-pick", "skill.guile"]],
    });
  });

  it("[BUILD-064] a grant of the same entity whose when is true without the pick counts", () => {
    const kept = { picks: ["skill.guile"], problems: [] };
    for (const grant of [
      ifHeld(guile, HERITAGE),
      {
        ...guile,
        when: { not: ifPicked({}, "skill.brawn").when },
      },
      ifHeld(mirrorTo("skill.guile"), HERITAGE),
    ])
      expect(
        favorite(SKILL, {
          pick: "skill.guile",
          items,
          after: [grant, trainPick()],
        }),
      ).toMatchObject(kept);
  });

  it("[BUILD-064] a mirror reads what the same entity trains beside the pick", () => {
    const selector = (target: string) => ({
      target: `SELECTOR_TARGET_${target}`,
    });
    expect(
      favorite(SKILL, {
        pick: "skill.guile",
        items,
        after: [
          {
            id: "notice",
            activation: PASSIVE,
            grantProficiency: {
              selector: selector("PERCEPTION"),
              rank: "PROFICIENCY_RANK_MASTER",
            },
          },
          {
            id: "mirror",
            activation: PASSIVE,
            mirrorProficiency: {
              from: selector("PERCEPTION"),
              to: { ...selector("SKILL"), key: "skill.guile" },
              minRank: "PROFICIENCY_RANK_MASTER",
            },
          },
        ],
      }),
    ).toMatchObject({ picks: ["skill.guile"], problems: [] });
  });

  it("[BUILD-058][BUILD-064] a temporary grant of the same entity supports a temporary pick, whatever lets it apply", () => {
    expect(
      favorite(SKILL, {
        pick: "skill.guile",
        items: [...items, item("club"), feat("feat.spare", "SKILL")],
        heritage: [
          choose("favorite", "ITEM"),
          temporarily(grantFixed("spare", "feat.spare"), "ANY_OPTION"),
        ],
        after: [temporarily(ifHeld(guile, "feat.spare"))],
        temporary: true,
      }),
    ).toMatchObject({ picks: ["skill.guile"], problems: [] });
  });

  it("[BUILD-064] what replaces a training counts only if it is redundant without the pick", () => {
    const replaced = (id: string, effect: JsonObject) =>
      favorite(SKILL, {
        pick: "skill.brawn",
        items,
        after: [
          {
            ...effect,
            grantProficiency: {
              ...(effect["grantProficiency"] as JsonObject),
              onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
            },
          },
        ],
        choices: [
          {
            slot: `${DRILL}/${id}`,
            level: 1,
            picks: ["skill.guile"],
          },
        ],
      });
    expect(replaced("train-pick", trainPick())).toMatchObject({
      options: KNOWN,
      picks: ["skill.brawn"],
      problems: [],
    });
    expect(
      replaced("train-brawn", trainSkill("train-brawn", "skill.brawn")),
    ).toMatchObject({
      options: ["skill.brawn", "skill.finesse", "skill.guile", "skill.insight"],
      picks: ["skill.brawn"],
      problems: [],
    });
  });

  it("[BUILD-064] what replaces a fixed skill counts only if it is redundant without the pick", () => {
    const replaced = (before: JsonObject[]) =>
      favorite(SKILL, {
        pick: "skill.stealthy",
        items: [...items, skill("stealthy", "ATTRIBUTE_DEXTERITY")],
        before,
        after: [
          trainPick(),
          trainSkill("ts", "skill.stealthy", "ON_REDUNDANT_CHOOSE_SKILL"),
        ],
        choices: [{ slot: `${DRILL}/ts`, level: 1, picks: ["skill.guile"] }],
      });
    // The fixed grant itself still trains the pick.
    expect(replaced([])).toMatchObject({
      options: [...KNOWN, "skill.stealthy"],
      picks: ["skill.stealthy"],
      problems: [],
    });
    expect(replaced([trainSkill("first", "skill.stealthy")]).options).toContain(
      "skill.guile",
    );
  });

  it("[BUILD-064] Lore topics need the rank, listed ones to be offered too", () => {
    const pick = (lore: string, choice: JsonObject = LORE) =>
      favorite(SKILL, { pick: { lore }, items, choice });
    expect(pick("docking")).toMatchObject({
      picks: [{ lore: "docking" }],
      problems: [],
    });
    expect(pick("Baking").problems).toEqual([["illegal-pick", undefined]]);
    const listed = { ...LORE, loreTopics: ["Baking", "Docking"] };
    expect(pick("Docking", listed)).toMatchObject({
      options: [...KNOWN, { lore: "Docking" }],
      picks: [{ lore: "Docking" }],
      problems: [],
    });
    expect(
      favorite(
        { kind: "ENTITY_KIND_SKILL" },
        { pick: { lore: "Baking" }, items, choice: listed },
      ).problems,
    ).toEqual([]);
  });

  it("[BUILD-064] the training a Lore pick of the choice gives itself does not count", () => {
    expect(
      favorite(SKILL, {
        pick: { lore: "Baking" },
        items,
        choice: LORE,
        after: [trainPick("TRAINED", { key: "skill.lore" })],
      }).problems,
    ).toEqual([["illegal-pick", undefined]]);
  });

  it("[BUILD-064] a skill that a preset names is not judged", () => {
    const assured = feat("feat.assured", "SKILL", {}, [
      choose("skill", "SKILL", TRAINED),
    ]);
    const grant = grantFixed("assure", "feat.assured", {
      presets: [
        {
          choiceId: "skill",
          picks: { picks: [{ entityId: "skill.guile" }] },
        },
      ],
    });
    const { choices, problems } = built(SKILL, {
      items: [...items, assured],
      after: [grant],
    });
    expect(problems).toEqual([]);
    expect(choices.find((c) => c.slot === "feat.assured/skill")).toMatchObject({
      picks: ["skill.guile"],
      complete: true,
    });
  });

  it("[BUILD-058][BUILD-064] a temporary training supports only a temporary pick (RULING-085)", () => {
    const judged = (
      limit: "PERMANENT_OPTIONS" | "ANY_OPTION",
      temporary: boolean,
    ) =>
      favorite(SKILL, {
        pick: "skill.guile",
        items,
        before: [temporarily(guile, limit)],
        temporary,
      });
    expect(judged("PERMANENT_OPTIONS", true)).toMatchObject({
      options: ["skill.brawn", "skill.finesse", "skill.guile", "skill.insight"],
      picks: ["skill.guile"],
      problems: [],
    });
    for (const refused of [
      judged("PERMANENT_OPTIONS", false),
      judged("ANY_OPTION", true),
    ])
      expect(refused).toMatchObject({
        options: KNOWN,
        problems: [["illegal-pick", "skill.guile"]],
      });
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

describe("an item that goes where a grant puts it", () => {
  const upgrade = (name: string, body: JsonObject = {}) =>
    item(name, { installsInto: ["SLOT_KIND_UPGRADE"], ...body });
  const UPGRADES = [
    upgrade("any"),
    upgrade("for-armor", { installHost: [{ armor: [{}] }] }),
    upgrade("for-trait", {
      installHost: [{ armor: [{}], traits: [{ name: "fixture" }] }],
    }),
    upgrade("for-weapon", { installHost: [{ weapon: [{}] }] }),
  ];
  const ALL = [
    "item.any",
    "item.for-armor",
    "item.for-trait",
    "item.for-weapon",
  ];
  const slot = (id: string, extra: JsonObject = {}) => ({
    id,
    kind: "SLOT_KIND_UPGRADE",
    count: 1,
    ...extra,
  });
  const gives = (given: JsonObject, target: JsonObject = { body: true }) => ({
    id: "gives",
    activation: PASSIVE,
    grantSlot: { slot: given, ...target },
  });
  const SKIN = slot("skin", { standsFor: "ITEM_KIND_ARMOR" });
  /** Grants the pick, where `place` says. */
  const put = (place?: JsonObject, id = "put") => ({
    id,
    activation: PASSIVE,
    grantEntity: {
      choiceId: "favorite",
      ...(place === undefined ? {} : { place }),
    },
  });
  const inSkin = put({ body: true, slot: "skin" });
  const upgrades = { item: { kinds: ["ITEM_KIND_UPGRADE"] } };
  const offered = (
    after: JsonObject[],
    more: Parameters<typeof favorite>[1] = {},
  ) => favorite(upgrades, { items: UPGRADES, after, ...more }).options;
  it("[BUILD-016] is offered only if the body's slot can ever take it", () => {
    const fits = ["item.any", "item.for-armor"];
    expect(offered([gives(SKIN), inSkin])).toEqual(fits);
    expect(offered([gives(SKIN), put({ body: true })])).toEqual(fits);
    expect(
      offered([gives(SKIN), inSkin], {
        choice: { explicit: { ids: ALL } },
      }),
    ).toEqual(fits);
  });

  it("[BUILD-016] [BUILD-034] is one illegal-pick, not a bad-placement, when a saved pick can't go there", () => {
    const pick = (id: string) =>
      favorite(upgrades, {
        items: UPGRADES,
        after: [gives(SKIN), inSkin],
        pick: id,
      });
    expect(pick("item.for-trait")).toMatchObject({
      picks: [],
      complete: false,
      problems: [["illegal-pick", "item.for-trait"]],
    });
    expect(pick("item.for-armor")).toMatchObject({
      picks: ["item.for-armor"],
      complete: true,
      problems: [],
    });
  });

  it("[BUILD-016] [BUILD-034] is an illegal-pick and an orphaned-pick when the file moved it to worn armor", () => {
    const suit = item(
      "suit",
      { armor: { category: "ARMOR_CATEGORY_LIGHT", upgradeSlots: 1 } },
      { traits: [{ name: "fixture" }] },
    );
    const moved = (id: string) =>
      favorite(upgrades, {
        items: [...UPGRADES, suit],
        after: [gives(SKIN), inSkin],
        inventory: [{ id: "suit-1", item: "item.suit", state: "worn" }],
        grantedGear: [{ of: `granted:${id}`, in: "suit-1" }],
        pick: id,
      });
    const refused = moved("item.for-trait");
    expect(refused.picks).toEqual([]);
    expect(refused.problems).toEqual([
      ["orphaned-pick", undefined],
      ["illegal-pick", "item.for-trait"],
    ]);
    expect(moved("item.for-armor")).toMatchObject({
      picks: ["item.for-armor"],
      problems: [],
    });
  });

  it("[BUILD-016] reads what the slot accepts, its giver's choice taken as the pick itself", () => {
    const accepting = (match: JsonObject) =>
      offered([gives({ ...SKIN, accepts: [match] }), inSkin]);
    expect(accepting({ itemIds: ["item.for-armor"] })).toEqual([
      "item.for-armor",
    ]);
    const mount = {
      id: "mount",
      kind: "SLOT_KIND_WEAPON_MOUNT",
      accepts: [{ weapon: [{ fromChoice: "favorite" }] }],
    };
    expect(
      favorite(
        {},
        { after: [gives(mount), put({ body: true, slot: "mount" })] },
      ).options,
    ).toEqual(["item.blade", "item.cannon", "item.club"]);
  });

  it("[BUILD-016] is offered for the slot that any entity may give", () => {
    const weaponSkin = entity("feat.skin", {
      feat: { level: 1 },
      effects: [gives(slot("skin", { standsFor: "ITEM_KIND_WEAPON" }))],
    });
    const other = entity("feat.other", {
      feat: { level: 1 },
      effects: [gives(slot("other", { standsFor: "ITEM_KIND_WEAPON" }))],
    });
    const items = [...UPGRADES, weaponSkin, other];
    expect(offered([gives(SKIN), inSkin], { items })).toEqual([
      "item.any",
      "item.for-armor",
      "item.for-weapon",
    ]);
    expect(
      offered([gives(SKIN), inSkin], { items: [...UPGRADES, other] }),
    ).toEqual(["item.any", "item.for-armor"]);
    const graded = item("implant", {
      variants: [
        {
          grade: "ITEM_GRADE_ADVANCED",
          effects: [gives(slot("skin", { standsFor: "ITEM_KIND_WEAPON" }))],
        },
      ],
    });
    expect(
      offered([gives(SKIN), inSkin], { items: [...UPGRADES, graded] }),
    ).toEqual(["item.any", "item.for-armor", "item.for-weapon"]);
  });

  it("[BUILD-016] is offered when a grant puts it nowhere, or no slot is there", () => {
    expect(offered([gives(SKIN), put()])).toEqual(ALL);
    expect(offered([gives(SKIN), inSkin, put(undefined, "loose")])).toEqual(
      ALL,
    );
    expect(offered([gives(SKIN)])).toEqual(ALL);
    const other = { choiceId: "other", place: { body: true, slot: "skin" } };
    expect(offered([gives(SKIN), { ...inSkin, grantEntity: other }])).toEqual(
      ALL,
    );
    expect(offered([inSkin])).toEqual(ALL);
    expect(offered([gives(SKIN, { wornArmor: true }), inSkin])).toEqual(ALL);
    expect(offered([put({ itemId: "item.missing" })])).toEqual(ALL);
  });

  it("[BUILD-016] is offered if the slot takes it at any grade", () => {
    const graded = upgrade("graded", {
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        { grade: "ITEM_GRADE_ADVANCED" },
      ],
    });
    const advanced = {
      ...SKIN,
      accepts: [{ grades: ["ITEM_GRADE_ADVANCED"] }],
    };
    const r = favorite(upgrades, {
      items: [graded],
      after: [gives(advanced), inSkin],
      pick: "item.graded",
      grantedGear: [{ of: "granted:item.graded", grade: "advanced" }],
    });
    expect(r).toMatchObject({
      options: ["item.graded"],
      picks: ["item.graded"],
      problems: [],
    });
  });

  it("[BUILD-016] [BUILD-034] is left to placement when it goes in an item", () => {
    const into = (
      rig: JsonObject,
      pick: string,
      gear: CharacterFile["grantedGear"] = [],
      more: JsonObject[] = [],
    ) =>
      favorite(upgrades, {
        items: [...UPGRADES, rig, ...more],
        after: [
          {
            id: "rig",
            activation: PASSIVE,
            grantEntity: { entityId: "item.rig" },
          },
          gives(SKIN),
          put({ itemId: "item.rig" }),
        ],
        pick,
        grantedGear: gear,
      });
    const suit = (name: string, extra: JsonObject = {}) =>
      item(
        name,
        { armor: { category: "ARMOR_CATEGORY_LIGHT", upgradeSlots: 1 } },
        extra,
      );
    expect(into(suit("rig"), "item.for-trait")).toMatchObject({
      options: ALL,
      picks: ["item.for-trait"],
      problems: [["bad-placement", undefined]],
    });
    // The file can replace the item that the grant names.
    expect(
      into(
        suit("rig"),
        "item.for-trait",
        [{ of: "granted:item.rig", item: "item.open" }],
        [suit("open", { traits: [{ name: "fixture" }] })],
      ),
    ).toMatchObject({
      options: ALL,
      picks: ["item.for-trait"],
      problems: [],
    });
    // It can also give the item a grade that it doesn't list.
    const advanced = upgrade("advanced", {
      variants: [{ grade: "ITEM_GRADE_ADVANCED" }],
    });
    const gun = item("rig", {
      weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
      slots: [slot("a", { accepts: [{ gradeAtMostHost: true }] })],
    });
    expect(
      into(
        gun,
        "item.advanced",
        [{ of: "granted:item.rig", grade: "advanced" }],
        [advanced],
      ),
    ).toMatchObject({
      options: ["item.advanced", ...ALL],
      picks: ["item.advanced"],
      problems: [["not-computed", undefined]],
    });
  });
});
