import type { JsonObject } from "@bufbuild/protobuf";
import { WeaponCategory } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { TemporaryLimit } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  armorView,
  attackView,
  itemView,
  traits,
  weaponMatch,
  armorMatch,
} from "../test/fixtures/match.ts";
import {
  armorTraining,
  type GearState,
  mirror,
  weaponFamiliarity,
  weaponTraining,
} from "../test/fixtures/training.ts";
import type { AttackView } from "./match.ts";
import { ent, makeState } from "./pipeline.testing.ts";
import { baseStats, proficiencyPart } from "./stats.ts";
import type { State, Training } from "./state.ts";
import { armorRank, covers, trainingsOf, weaponRank } from "./training.ts";

const MARTIAL = { categories: ["WEAPON_CATEGORY_MARTIAL"] };
const SIMPLE = { categories: ["WEAPON_CATEGORY_SIMPLE"] };
const ADVANCED = { categories: ["WEAPON_CATEGORY_ADVANCED"] };
const UNARMED = { categories: ["WEAPON_CATEGORY_UNARMED"] };
const LIGHT = { categories: ["ARMOR_CATEGORY_LIGHT"] };
const MEDIUM = { categories: ["ARMOR_CATEGORY_MEDIUM"] };

const skill = (selector: string, rank: number, order = 0): Training => ({
  selector,
  rank,
  source: "background.sample",
  order,
});

const gear = (
  over: GearState,
  more: Parameters<typeof makeState>[0] = {},
): State => ({
  ...makeState(more),
  ...over,
});

const rank = (
  state: State,
  attack: Partial<AttackView> = {},
  before?: number,
) => weaponRank(state, attackView(attack), before).rank;

const simple = { category: WeaponCategory.SIMPLE };
const advanced = { category: WeaponCategory.ADVANCED };
const unarmed = { category: WeaponCategory.UNARMED };

describe("trainings [BUILD-031]", () => {
  it("[BUILD-031] a ranged analog training covers a pistol and a thrown Strike, not a melee Strike or a tech pistol", () => {
    const state = gear({
      gearTrainings: [
        weaponTraining(
          {
            ...MARTIAL,
            range: "WEAPON_RANGE_RANGED",
            traits: [{ name: "analog" }],
          },
          1,
        ),
      ],
    });
    const analog = traits("analog", "thrown:10");
    expect(rank(state, { traits: traits("analog") })).toBe(1);
    expect(rank(state, { traits: analog, range: "ranged" })).toBe(1);
    expect(rank(state, { traits: analog, range: "melee" })).toBe(0);
    expect(rank(state, { traits: traits("tech") })).toBe(0);
  });

  it("[BUILD-031] without categories a training leaves out unarmed attacks unless it includes them", () => {
    const all = gear({ gearTrainings: [weaponTraining({}, 1)] });
    expect(rank(all, advanced)).toBe(1);
    expect(rank(all, unarmed)).toBe(0);
    const more = gear({
      gearTrainings: [weaponTraining({ includeUnarmed: true }, 1)],
    });
    expect(rank(more, unarmed)).toBe(1);
  });

  it("[BUILD-031] item ids match through the base item", () => {
    const state = gear({
      gearTrainings: [weaponTraining({ itemIds: ["item.base"] }, 1)],
    });
    const item = itemView(
      {},
      { itemId: "item.special", baseItemId: "item.base" },
    );
    expect(rank(state, { item })).toBe(1);
    expect(rank(state)).toBe(0);
  });

  it("[BUILD-031] the highest rank wins, then the earliest in application order", () => {
    const state = gear({
      gearTrainings: [
        weaponTraining({}, 1, { source: "class.low", order: 1 }),
        weaponTraining(MARTIAL, 2, { source: "feat.late", order: 7 }),
        weaponTraining(MARTIAL, 2, { source: "feat.early", order: 3 }),
      ],
    });
    expect(weaponRank(state, attackView())).toEqual({
      rank: 2,
      source: "feat.early",
    });
    expect(weaponRank(state, attackView(), 3)).toEqual({
      rank: 1,
      source: "class.low",
    });
    expect(weaponRank(state, attackView(), 1)).toEqual({ rank: 0 });
    expect(weaponRank(makeState(), attackView())).toEqual({ rank: 0 });
  });

  it("[BUILD-031] [BUILD-049] of equal ranks a verified one wins, then the earliest", () => {
    const given = (source: string, order: number, unverified: boolean) => ({
      ...weaponTraining(MARTIAL, 2, { source, order }),
      ...(unverified ? { unverified } : {}),
    });
    const winner = (...gearTrainings: ReturnType<typeof given>[]) =>
      [gearTrainings, gearTrainings.toReversed()].map(
        (all) => weaponRank(gear({ gearTrainings: all }), attackView()).source,
      );
    expect(
      winner(given("feat.odd", 1, true), given("feat.known", 2, false)),
    ).toEqual(["feat.known", "feat.known"]);
    expect(
      winner(given("feat.known", 1, false), given("feat.odd", 2, true)),
    ).toEqual(["feat.known", "feat.known"]);
    expect(
      winner(given("feat.first", 1, true), given("feat.second", 2, true)),
    ).toEqual(["feat.first", "feat.first"]);
  });

  it("[BUILD-031] a training from a choice reads the picks of its owner", () => {
    const owner = { entityId: "feat.pick", via: "character/general-feat-1@1" };
    const training = {
      ...weaponTraining({ fromChoice: "favorite" }, 1),
      owner,
    };
    const picks = (key: string) =>
      gear(
        { gearTrainings: [training] },
        { choicePicks: new Map([[key, ["item.sample"]]]) },
      );
    expect(rank(picks("character/general-feat-1@1>feat.pick/favorite@1"))).toBe(
      1,
    );
    expect(rank(picks("feat.pick/favorite@1"))).toBe(0);
  });
});

describe("a category lower [BUILD-031]", () => {
  const trainings = [
    weaponTraining(SIMPLE, 3),
    weaponTraining(MARTIAL, 2),
    weaponTraining(ADVANCED, 1),
  ];
  const familiar = [
    weaponFamiliarity({ traits: [{ name: "fixture" }] }, { order: 4 }),
  ];
  const made = { traits: traits("fixture") };

  it("[BUILD-031] familiarity uses the rank one category lower, once its effect applies", () => {
    const state = gear({
      gearTrainings: trainings,
      weaponFamiliarity: familiar,
    });
    expect(rank(state, { ...advanced, ...made })).toBe(2);
    expect(rank(state, made)).toBe(3);
    expect(rank(state, { ...simple, ...made })).toBe(3);
    expect(rank(state, advanced)).toBe(1);
    expect(rank(state, { ...advanced, ...made }, 4)).toBe(1);
  });

  it("[BUILD-031] familiarity reads the printed category, and never lowers unarmed attacks", () => {
    const state = gear({
      gearTrainings: trainings,
      weaponFamiliarity: [
        weaponFamiliarity(MARTIAL),
        weaponFamiliarity(UNARMED),
      ],
    });
    expect(rank(state, advanced)).toBe(1);
    expect(rank(state)).toBe(3);
    expect(rank(state, unarmed)).toBe(0);
  });

  it("[BUILD-031] a better rank at the printed category stays", () => {
    const state = gear({
      gearTrainings: [weaponTraining(SIMPLE, 1), weaponTraining(MARTIAL, 2)],
      weaponFamiliarity: familiar,
    });
    expect(rank(state, made)).toBe(2);
  });

  const professional = { traits: traits("professional:fixture piloting") };

  it.each([
    ["no rank in the skill", [], 1],
    ["a trained skill", [skill("skill.fixture-piloting", 1)], 1],
    ["an expert skill", [skill("skill.fixture-piloting", 2)], 2],
    ["a master skill", [skill("skill.fixture-piloting", 3)], 2],
    ["an expert Lore", [skill("lore.fixture piloting", 2)], 2],
  ])(
    "[BUILD-031] professional lowers an advanced weapon, up to the skill: %s",
    (_, skills, expected) => {
      const state = gear({ gearTrainings: trainings }, { trainings: skills });
      expect(rank(state, { ...advanced, ...professional })).toBe(expected);
    },
  );

  it("[BUILD-031] professional names a Lore with or without the word", () => {
    const state = gear(
      { gearTrainings: [weaponTraining(SIMPLE, 1)] },
      { trainings: [skill("lore.fixture ships", 1)] },
    );
    const named = (value: string) =>
      rank(state, { traits: traits(`professional:${value}`) });
    expect(named("Fixture Ships Lore")).toBe(1);
    expect(named("fixture ships")).toBe(1);
    expect(named("fixture boats")).toBe(0);
    expect(rank(state, { traits: traits("professional") })).toBe(0);
  });

  it("[BUILD-031] familiarity and professional together still lower once", () => {
    const state = gear(
      {
        gearTrainings: [weaponTraining(SIMPLE, 3), weaponTraining(MARTIAL, 1)],
        weaponFamiliarity: [weaponFamiliarity({})],
      },
      { trainings: [skill("skill.fixture-piloting", 4)] },
    );
    expect(rank(state, { ...advanced, ...professional })).toBe(1);
  });

  it("[BUILD-031] armor familiarity lowers heavy to medium and medium to light, and no further", () => {
    const state = gear({
      gearTrainings: [
        armorTraining({ categories: ["ARMOR_CATEGORY_UNARMORED"] }, 3),
        armorTraining(LIGHT, 2),
        armorTraining(MEDIUM, 1),
      ],
      armorFamiliarity: [
        {
          matches: [armorMatch({ traits: [{ name: "fixture" }] })],
          source: "feat.familiar",
          order: 0,
          owner: { entityId: "feat.familiar" },
        },
      ],
    });
    const of = (category: "LIGHT" | "MEDIUM" | "HEAVY", fit = true) =>
      armorRank(
        state,
        armorView(category, fit ? { traits: traits("fixture") } : {}),
      ).rank;
    expect([of("HEAVY"), of("MEDIUM"), of("LIGHT")]).toEqual([1, 2, 2]);
    expect([of("HEAVY", false), of("MEDIUM", false)]).toEqual([0, 1]);
  });
});

describe("armor [BUILD-024]", () => {
  it("[BUILD-024] no armor, and armor of the unarmored category, use unarmored defense", () => {
    const state = gear({
      gearTrainings: [
        armorTraining({ categories: ["ARMOR_CATEGORY_UNARMORED"] }, 2),
        armorTraining(LIGHT, 1),
      ],
    });
    expect(armorRank(state, undefined)).toEqual({
      rank: 2,
      source: "class.sample",
    });
    expect(armorRank(state, armorView("UNARMORED")).rank).toBe(2);
    expect(armorRank(state, armorView("LIGHT")).rank).toBe(1);
    expect(armorRank(state, undefined, 0)).toEqual({ rank: 0 });
  });

  it("[BUILD-031] weapon trainings never reach armor, nor the other way", () => {
    const state = gear({ gearTrainings: [armorTraining({}, 1)] });
    expect(rank(state)).toBe(0);
    expect(armorRank(state, armorView("HEAVY")).rank).toBe(1);
  });
});

describe("mirrors [BUILD-031]", () => {
  const weapons = (match: JsonObject) => ({
    target: "WEAPON_PROFICIENCY",
    weapon: match,
  });
  const armors = (match: JsonObject) => ({
    target: "ARMOR_PROFICIENCY",
    armor: match,
  });

  it("[BUILD-031] a mirror lifts `to` to the rank of `from`, once that reaches the minimum", () => {
    const at = (from: number) =>
      armorRank(
        gear({
          gearTrainings: [
            armorTraining(LIGHT, from, { order: 2 }),
            armorTraining(MEDIUM, 1, { order: 1 }),
          ],
          mirrors: [mirror(armors(LIGHT), armors(MEDIUM), { minRank: 2 })],
        }),
        armorView("MEDIUM"),
      );
    expect(at(1)).toEqual({ rank: 1, source: "class.sample" });
    expect(at(2)).toEqual({ rank: 2, source: "feat.mirror" });
    expect(at(3)).toEqual({ rank: 3, source: "feat.mirror" });
  });

  it("[BUILD-031] [BUILD-049] a mirrored rank is unverified when the mirror is, and when the rank of `from` is", () => {
    const of = (training: boolean, mirrored: boolean) =>
      armorRank(
        gear({
          gearTrainings: [{ ...armorTraining(LIGHT, 2), unverified: training }],
          mirrors: [
            {
              ...mirror(armors(LIGHT), armors(MEDIUM)),
              unverified: mirrored,
            },
          ],
        }),
        armorView("MEDIUM"),
      );
    const mirrored = { rank: 2, source: "feat.mirror" };
    expect(of(false, false)).toEqual(mirrored);
    expect(of(true, false)).toEqual({ ...mirrored, unverified: true });
    expect(of(false, true)).toEqual({ ...mirrored, unverified: true });
  });

  it("[BUILD-058] a mirrored rank has the stricter limit of the mirror and of the rank of `from`", () => {
    const of = (
      training: { temporary?: TemporaryLimit },
      mirrored: { temporary?: TemporaryLimit },
    ) =>
      trainingsOf(
        gear({
          gearTrainings: [{ ...armorTraining(LIGHT, 2), ...training }],
          mirrors: [
            mirror(
              armors(LIGHT),
              { target: "SKILL", key: "skill.sample" },
              mirrored,
            ),
          ],
        }),
        "skill.sample",
      ).map((t) => t.temporary);
    const options = { temporary: TemporaryLimit.PERMANENT_OPTIONS };
    const any = { temporary: TemporaryLimit.ANY_OPTION };
    expect(of({}, {})).toEqual([undefined]);
    expect(of(options, {})).toEqual([options.temporary]);
    expect(of({}, options)).toEqual([options.temporary]);
    expect(of(options, any)).toEqual([any.temporary]);
    expect(of(any, options)).toEqual([any.temporary]);
  });

  it("[BUILD-058] a mirror gives the rank that permanent gains bring, and a better one beside it with its limit", () => {
    const options = { temporary: TemporaryLimit.PERMANENT_OPTIONS };
    const any = { temporary: TemporaryLimit.ANY_OPTION };
    const at = (
      rank: number,
      order: number,
      temporary: { temporary?: TemporaryLimit } = {},
    ) => ({ ...armorTraining(LIGHT, rank, { order }), ...temporary });
    const skillTo = { target: "SKILL", key: "skill.sample" };
    const of = (
      gearTrainings: GearState["gearTrainings"] = [],
      over: Parameters<typeof mirror>[2] = {},
    ) =>
      trainingsOf(
        gear({
          gearTrainings,
          mirrors: [mirror(armors(LIGHT), skillTo, over)],
        }),
        "skill.sample",
      ).map((t) => [t.rank, t.temporary]);
    const lasting = [1, undefined];
    for (const order of [1, 9]) {
      expect(of([at(1, 5), at(2, order, options)])).toEqual([
        lasting,
        [2, options.temporary],
      ]);
      expect(of([at(1, 5), at(1, order, any)])).toContainEqual(lasting);
      expect(of([at(1, 5), at(2, order, options), at(3, 7, any)])).toEqual([
        lasting,
        [2, options.temporary],
        [3, any.temporary],
      ]);
      expect(of([at(2, 5), at(1, order, options)])).toEqual([[2, undefined]]);
    }
    expect(of([at(1, 5), at(2, 6, options)], { minRank: 2 })).toEqual([
      [2, options.temporary],
    ]);
    expect(of([at(1, 5), at(2, 6, options)], any)).toEqual([
      [1, any.temporary],
      [2, any.temporary],
    ]);
    // The rank with armor that a mirror sets reads the better one.
    const state = gear({
      gearTrainings: [at(1, 5), at(2, 6, options)],
      mirrors: [mirror(armors(LIGHT), armors(MEDIUM))],
    });
    expect(armorRank(state, armorView("MEDIUM")).rank).toBe(2);
  });

  it("[BUILD-058] a rank that only temporary familiarity brings to a mirror has its limit", () => {
    const options = { temporary: TemporaryLimit.PERMANENT_OPTIONS };
    const of = (familiar: { temporary?: TemporaryLimit }) =>
      trainingsOf(
        gear(
          {
            gearTrainings: [
              weaponTraining(ADVANCED, 1),
              weaponTraining(MARTIAL, 2),
            ],
            weaponFamiliarity: [
              { ...weaponFamiliarity(ADVANCED), ...familiar },
            ],
            mirrors: [
              mirror(weapons({ itemIds: ["item.lance"] }), {
                target: "SKILL",
                key: "skill.sample",
              }),
            ],
          },
          {
            entities: [
              ent("item.lance", {
                item: { weapon: { category: "WEAPON_CATEGORY_ADVANCED" } },
              }),
            ],
          },
        ),
        "skill.sample",
      ).map((t) => [t.rank, t.temporary]);
    expect(of({})).toEqual([[2, undefined]]);
    expect(of(options)).toEqual([
      [1, undefined],
      [2, options.temporary],
    ]);
    const worn = trainingsOf(
      gear(
        {
          gearTrainings: [armorTraining(MEDIUM, 1), armorTraining(LIGHT, 2)],
          armorFamiliarity: [
            {
              matches: [armorMatch(MEDIUM)],
              source: "feat.familiar",
              order: 0,
              owner: { entityId: "feat.familiar" },
              ...options,
            },
          ],
          mirrors: [
            mirror(armors({ itemIds: ["item.shell"] }), {
              target: "SKILL",
              key: "skill.sample",
            }),
          ],
        },
        {
          entities: [
            ent("item.shell", {
              item: { armor: { category: "ARMOR_CATEGORY_MEDIUM" } },
            }),
          ],
        },
      ),
      "skill.sample",
    );
    expect(worn.map((t) => [t.rank, t.temporary])).toEqual([
      [1, undefined],
      [2, options.temporary],
    ]);
  });

  it("[BUILD-031] an untrained `from` gives nothing", () => {
    const state = gear({
      gearTrainings: [armorTraining(LIGHT, 0)],
      mirrors: [mirror(armors(LIGHT), armors(MEDIUM), { minRank: 0 })],
    });
    expect(armorRank(state, armorView("MEDIUM"))).toEqual({ rank: 0 });
  });

  it("[BUILD-031] a mirror counts from the later of its own order and its source's", () => {
    const state = gear({
      gearTrainings: [armorTraining(LIGHT, 1, { order: 8 })],
      mirrors: [mirror(armors(LIGHT), armors(MEDIUM))],
    });
    const medium = armorView("MEDIUM");
    expect(armorRank(state, medium, 8).rank).toBe(0);
    expect(armorRank(state, medium, 9).rank).toBe(1);
  });

  it("[BUILD-031] class_features_only reads only ranks a class or a class feature gave", () => {
    const entities = [
      ent("class.sample"),
      ent("class-feature.sample"),
      ent("feat.sample"),
    ];
    const at = (source: string) =>
      rank(
        gear(
          {
            gearTrainings: [weaponTraining(MARTIAL, 2, { source })],
            mirrors: [
              mirror(weapons({}), weapons(ADVANCED), {
                classFeaturesOnly: true,
              }),
            ],
          },
          { entities },
        ),
        advanced,
      );
    expect([
      at("class.sample"),
      at("class-feature.sample"),
      at("feat.sample"),
    ]).toEqual([2, 2, 0]);
  });

  it("[BUILD-031] a mirror never reads what another mirror gave", () => {
    const state = gear({
      gearTrainings: [weaponTraining(SIMPLE, 2)],
      mirrors: [
        mirror(weapons(SIMPLE), weapons(MARTIAL)),
        mirror(weapons(MARTIAL), weapons(ADVANCED)),
      ],
    });
    expect(rank(state)).toBe(2);
    expect(rank(state, advanced)).toBe(0);
  });

  it("[BUILD-031] `from` is met by a training in one of its categories that asks for nothing more", () => {
    const at = (training: JsonObject, from: JsonObject) =>
      rank(
        gear({
          gearTrainings: [weaponTraining(training, 2)],
          mirrors: [mirror(weapons(from), weapons(ADVANCED))],
        }),
        advanced,
      );
    const either = {
      categories: ["WEAPON_CATEGORY_SIMPLE", "WEAPON_CATEGORY_MARTIAL"],
    };
    const laser = { groupIds: ["weapon-group.laser"] };
    expect(at(MARTIAL, either)).toBe(2);
    expect(at(UNARMED, either)).toBe(0);
    expect(at({ ...MARTIAL, ...laser }, either)).toBe(0);
    expect(at({ ...MARTIAL, ...laser }, { ...MARTIAL, ...laser })).toBe(2);
    expect(at(MARTIAL, { ...MARTIAL, ...laser })).toBe(2);
  });

  it("[BUILD-031] an empty `from` is met by any training in weapons, unarmed attacks only if included", () => {
    const at = (training: JsonObject, from: JsonObject) =>
      rank(
        gear({
          gearTrainings: [weaponTraining(training, 2)],
          mirrors: [mirror(weapons(from), weapons(ADVANCED))],
        }),
        advanced,
      );
    const one = { ...SIMPLE, traits: [{ name: "fixture" }] };
    expect(at(one, {})).toBe(2);
    expect(at(UNARMED, {})).toBe(0);
    expect(at(UNARMED, { includeUnarmed: true })).toBe(2);
  });

  it("[BUILD-031] `from` with item ids reads the rank with one of those items", () => {
    const state = gear(
      {
        gearTrainings: [weaponTraining(MARTIAL, 2)],
        mirrors: [
          mirror(
            weapons({ itemIds: ["item.gone", "item.blaster"] }),
            weapons(ADVANCED),
          ),
        ],
      },
      {
        entities: [
          ent("item.blaster", {
            item: {
              weapon: { category: "WEAPON_CATEGORY_MARTIAL", range: 30 },
            },
          }),
        ],
      },
    );
    expect(rank(state, advanced)).toBe(2);
  });

  it("[BUILD-031] the other fields of a `from` with items limit the items it reads", () => {
    const at = (from: JsonObject, picks: Record<string, string[]> = {}) =>
      rank(
        {
          ...makeState({
            entities: ["item.blaster", "item.saber"].map((id) =>
              ent(id, {
                item: {
                  weapon: {
                    category: "WEAPON_CATEGORY_MARTIAL",
                    range: id === "item.blaster" ? 30 : 0,
                  },
                },
              }),
            ),
          }),
          gearTrainings: [weaponTraining(MARTIAL, 2)],
          mirrors: [mirror(weapons(from), weapons(ADVANCED))],
          choicePicks: new Map(Object.entries(picks)),
        },
        advanced,
      );
    const blaster = { itemIds: ["item.blaster"] };
    expect(at({ ...blaster, range: "WEAPON_RANGE_RANGED" })).toBe(2);
    expect(at({ ...blaster, range: "WEAPON_RANGE_MELEE" })).toBe(0);
    expect(at({ ...blaster, ...MARTIAL })).toBe(2);
    expect(at({ ...blaster, ...SIMPLE })).toBe(0);
    const picked = { fromChoice: "weapon" };
    const saber = { "feat.mirror/weapon@1": ["item.saber"] };
    expect(at(picked, saber)).toBe(2);
    expect(at({ ...picked, range: "WEAPON_RANGE_RANGED" }, saber)).toBe(0);
    expect(at({ ...picked, ...blaster }, saber)).toBe(0);
    expect(at({ ...picked, itemIds: ["item.saber"] }, saber)).toBe(2);
  });

  it("[BUILD-035] a mirror reads the rank of an owned pick from its entry", () => {
    const body = { weapon: { category: "WEAPON_CATEGORY_MARTIAL" } };
    const at = (owned: string) =>
      rank(
        {
          ...makeState(),
          gearTrainings: [weaponTraining(MARTIAL, 2)],
          mirrors: [
            mirror(weapons({ fromChoice: "weapon" }), weapons(ADVANCED)),
          ],
          owned: new Map([["saber-1", itemView(body, { address: "saber-1" })]]),
          choicePicks: new Map([["feat.mirror/weapon@1", [{ owned }]]]),
        },
        advanced,
      );
    expect(at("saber-1")).toBe(2);
    expect(at("sold-1")).toBe(0);
  });

  it("[BUILD-031] a Lore only a mirror trains is listed with its rank", () => {
    const state = gear({
      gearTrainings: [weaponTraining(MARTIAL, 2)],
      mirrors: [
        mirror(weapons(MARTIAL), { target: "SKILL", key: "lore.duels" }),
      ],
    });
    const lore = baseStats(state, undefined, undefined, []).stats.find(
      (s) => s.id === "lore.duels",
    );
    expect(lore?.base).toContainEqual({
      label: "expert",
      value: 5,
      source: "feat.mirror",
    });
  });

  it("[BUILD-031] a mirror reads and gives the statistics a string key selects", () => {
    const save = { target: "SAVE", key: "fortitude" };
    const state = gear(
      {
        gearTrainings: [weaponTraining(MARTIAL, 2, { order: 1 })],
        mirrors: [
          mirror({ target: "CLASS_DC" }, weapons(ADVANCED)),
          mirror(weapons(MARTIAL), save),
        ],
      },
      {
        trainings: [
          { selector: "class-dc", rank: 3, source: "class.sample", order: 0 },
        ],
      },
    );
    expect(rank(state, advanced)).toBe(3);
    expect(proficiencyPart(state, "save.fortitude")).toEqual({
      label: "expert",
      value: 5,
      source: "feat.mirror",
    });
  });
});

describe("covers [BUILD-031]", () => {
  const of = (training: JsonObject, term: JsonObject) =>
    covers(weaponTraining(training, 1), weaponMatch(term));

  it("[BUILD-031] a training covers the categories it lists, or all but unarmed without any", () => {
    const both = {
      categories: ["WEAPON_CATEGORY_SIMPLE", "WEAPON_CATEGORY_MARTIAL"],
    };
    expect(of(both, MARTIAL)).toBe(true);
    expect(of(MARTIAL, both)).toBe(false);
    expect([of({}, both), of({}, UNARMED)]).toEqual([true, false]);
    expect(of({ includeUnarmed: true }, UNARMED)).toBe(true);
    expect([of({}, {}), of(MARTIAL, {})]).toEqual([true, false]);
    expect(of({}, { includeUnarmed: true })).toBe(false);
  });

  it("[BUILD-031] a field that restricts nothing counts as unset", () => {
    breaksRule("string.pattern", "enum.not_in");
    const agile = { traits: [{ name: "agile" }] };
    for (const nothing of [
      { hands: 0 },
      { host: false },
      { fromChoice: "" },
      { range: "WEAPON_RANGE_UNSPECIFIED" },
      { traitsMatch: "TRAIT_MODE_ANY" },
      { traitsMatch: "TRAIT_MODE_ALL" },
    ])
      expect([
        of({ ...MARTIAL, ...nothing }, MARTIAL),
        of(MARTIAL, { ...MARTIAL, ...nothing }),
      ]).toEqual([true, true]);
    expect(of({ ...agile, traitsMatch: "TRAIT_MODE_ALL" }, agile)).toBe(true);
    expect(of({ traits: [{ name: "agile", value: "" }] }, agile)).toBe(true);
    expect(
      covers(
        armorTraining({ ...LIGHT, removable: false }, 1),
        armorMatch(LIGHT),
      ),
    ).toBe(true);
  });

  it("[BUILD-031] a training that asks for more than the term covers nothing of it", () => {
    const agile = { traits: [{ name: "agile" }] };
    expect(of({ ...MARTIAL, ...agile }, MARTIAL)).toBe(false);
    expect(of({ ...MARTIAL, ...agile }, { ...MARTIAL, ...agile })).toBe(true);
    expect(of({ ...MARTIAL, fromChoice: "x" }, MARTIAL)).toBe(false);
    const both = { traits: [{ name: "agile" }, { name: "tech" }] };
    expect(of({ ...both, traitsMatch: "TRAIT_MODE_ALL" }, both)).toBe(false);
    expect(
      covers(
        armorTraining({}, 1),
        armorMatch({ categories: LIGHT.categories }),
      ),
    ).toBe(true);
  });
});
