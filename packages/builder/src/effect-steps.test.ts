import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { describe, expect, it } from "vitest";
import {
  feat,
  grantFixed,
  PASSIVE,
  starterChoices,
  starterEntities,
  trainSkill,
  withGeneralSlot,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { build } from "./build.ts";
import type { Build } from "./types.ts";

const GENERAL_FEAT = "character/general-feat-1";
const INNER_SLOT = `${GENERAL_FEAT}@1>feat.inner/train@1`;
const MARTIAL = {
  target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
  weapon: { categories: ["WEAPON_CATEGORY_MARTIAL"] },
};

const pickIn = (
  slot: string,
  picks: Choice["picks"],
  via?: string,
): Choice => ({ slot, level: 1, picks, ...(via === undefined ? {} : { via }) });

const martial: JsonObject = {
  id: "martial",
  activation: PASSIVE,
  grantProficiency: { selector: MARTIAL, rank: "PROFICIENCY_RANK_TRAINED" },
};

/** Gives the rank in martial weapons to `skillId`. */
const mirrorTo = (skillId: string): JsonObject => ({
  id: "mirror",
  activation: PASSIVE,
  mirrorProficiency: {
    from: MARTIAL,
    to: { target: "SELECTOR_TARGET_SKILL", key: skillId },
  },
});

/** Trains `skillId`; a redundant training opens a replacement slot. */
const train = (id: string, skillId: string): JsonObject =>
  trainSkill(id, skillId, "ON_REDUNDANT_CHOOSE_SKILL");

/** Trains `skillId`; a redundant training grants `entityId` instead. */
const trainOr = (
  id: string,
  skillId: string,
  entityId: string,
): JsonObject => ({
  id,
  activation: PASSIVE,
  grantProficiency: {
    selector: { target: "SELECTOR_TARGET_SKILL", key: skillId },
    rank: "PROFICIENCY_RANK_TRAINED",
    onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
    redundantGrant: { entityId },
  },
});

/** A build whose general feat, `feat.outer`, has `effects`; the ancestry feat before it has those of `earlier`. */
const outer = (
  effects: JsonObject[],
  {
    earlier = [],
    inner = [],
    other = [],
    picks = [],
  }: {
    earlier?: JsonObject[];
    inner?: JsonObject[];
    other?: JsonObject[];
    picks?: Choice[];
  } = {},
): Build => {
  const ruleset = fixtureRuleset(
    fixtureBundle([
      ...withGeneralSlot(starterEntities()),
      entity("item.blade", {
        item: { weapon: { category: "WEAPON_CATEGORY_ADVANCED" } },
      }),
      entity("item.plate", {
        item: { armor: { category: "ARMOR_CATEGORY_HEAVY" } },
      }),
      // Skills that nothing else in the fixture trains.
      ...["one", "two", "three"].map((name) =>
        entity(`skill.${name}`, {
          skill: { attribute: "ATTRIBUTE_INTELLIGENCE" },
        }),
      ),
      feat("feat.earlier", "ANCESTRY", {}, earlier, {
        traits: [{ name: "fixture" }],
      }),
      entity("deity.sample", {
        deity: { sanctification: "SANCTIFICATION_CAN_HOLY" },
      }),
      entity("trait.holy"),
      feat("feat.outer", "GENERAL", {}, effects),
      feat("feat.inner", "SKILL", {}, inner),
      feat("feat.other", "SKILL", {}, other),
    ]),
  );
  const ancestry = "character/ancestry-feat-1";
  const choices = [
    ...starterChoices().filter((c) => c.slot !== ancestry),
    pickIn(ancestry, ["feat.earlier"]),
    pickIn(GENERAL_FEAT, ["feat.outer"]),
    ...picks,
  ];
  return build(fixtureCharacter(ruleset, { choices }), ruleset);
};

function permutations<T>(list: readonly T[]): T[][] {
  if (list.length === 0) return [[]];
  return list.flatMap((first, i) =>
    permutations(list.filter((_, j) => j !== i)).map((rest) => [
      first,
      ...rest,
    ]),
  );
}

/** The replacement slots a build opens, as the slot id and the number of picks. */
const replacements = (b: Build) =>
  b.choices
    .filter((c) => /^feat\.(outer|inner|other)\//.test(c.slot))
    .map((c) => [c.slot, c.count]);

const skillBase = (b: Build, id: string) =>
  b.sheet.stats.get(id)?.base.map((p) => [p.label, p.source]);

describe("the order of an entity's effects across steps", () => {
  it("[BUILD-002][BUILD-014] (RULING-014) every list order of effects in different steps gives one build", () => {
    const builds = permutations([
      martial,
      train("train", "skill.one"),
      mirrorTo("skill.two"),
      grantFixed("grant", "feat.inner"),
    ]).map((effects) =>
      outer(effects, {
        earlier: [mirrorTo("skill.one")],
        inner: [train("train", "skill.two")],
      }),
    );
    expect(builds).toHaveLength(24);
    const [first] = builds;
    if (first === undefined) throw new Error("no build");
    expect(first.problems).toEqual([]);
    expect(replacements(first)).toEqual([
      ["feat.inner/train", 1],
      ["feat.outer/train", 1],
    ]);
    for (const b of builds) expect(b).toEqual(first);
  });

  it("[BUILD-014] a skill training reads the weapon rank its own entity gives, through an earlier mirror", () => {
    for (const effects of permutations([martial, train("train", "skill.one")]))
      expect(
        replacements(outer(effects, { earlier: [mirrorTo("skill.one")] })),
      ).toEqual([["feat.outer/train", 1]]);
  });

  it("[BUILD-014] a mirror of the same entity never makes its skill training redundant", () => {
    for (const effects of permutations([
      martial,
      mirrorTo("skill.one"),
      train("train", "skill.one"),
    ])) {
      const b = outer(effects);
      expect(b.problems).toEqual([]);
      expect(replacements(b)).toEqual([]);
      expect(skillBase(b, "skill.one")).toContainEqual([
        "trained",
        "feat.outer",
      ]);
    }
  });

  const hasId = (value: string): JsonObject => ({
    term: { kind: "TERM_KIND_HAS_ENTITY", value },
  });
  const trained = (target: string, selector: JsonObject): JsonObject => ({
    term: {
      kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
      selector: {
        target: `SELECTOR_TARGET_${target}_PROFICIENCY`,
        ...selector,
      },
      rank: "PROFICIENCY_RANK_TRAINED",
    },
  });
  const heavy = { armor: { categories: ["ARMOR_CATEGORY_HEAVY"] } };
  const passive = (kind: JsonObject): JsonObject => ({
    id: "given",
    activation: PASSIVE,
    ...kind,
  });

  it.each<[string, JsonObject[], JsonObject]>([
    ["a weapon rank", [martial], trained("WEAPON", { weapon: MARTIAL.weapon })],
    [
      "an armor rank a mirror gives",
      [
        martial,
        passive({
          mirrorProficiency: {
            from: MARTIAL,
            to: { target: "SELECTOR_TARGET_ARMOR_PROFICIENCY", ...heavy },
          },
        }),
      ],
      trained("ARMOR", heavy),
    ],
    [
      "a weapon familiarity",
      [
        martial,
        passive({
          weaponFamiliarity: { weapon: [{ itemIds: ["item.blade"] }] },
        }),
      ],
      trained("WEAPON", { weapon: { itemIds: ["item.blade"] } }),
    ],
    [
      "an armor familiarity",
      [
        passive({
          grantProficiency: {
            selector: {
              target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
              armor: { categories: ["ARMOR_CATEGORY_MEDIUM"] },
            },
            rank: "PROFICIENCY_RANK_TRAINED",
          },
        }),
        {
          ...passive({
            armorFamiliarity: { armor: [{ itemIds: ["item.plate"] }] },
          }),
          id: "familiarity",
        },
      ],
      trained("ARMOR", { armor: { itemIds: ["item.plate"] } }),
    ],
    [
      "a language",
      [passive({ grantLanguage: { fixed: ["language.sample"] } })],
      hasId("language.sample"),
    ],
    [
      "a Speed",
      [passive({ setSpeed: { movementId: "movement.sample" } })],
      hasId("movement.sample"),
    ],
  ])(
    "[BUILD-002] a granted entity reads %s its grantor gives",
    (_, given, when) => {
      // The condition gates a training, which reads the state when it applies; a modifier would read the final state.
      const inner = [{ ...train("gated", "skill.one"), when }];
      const grant = grantFixed("grant", "feat.inner");
      const gated = ["trained", "feat.inner"];
      expect(
        skillBase(outer([grant], { inner }), "skill.one"),
      ).not.toContainEqual(gated);
      for (const effects of permutations([...given, grant]))
        expect(
          skillBase(outer(effects, { inner }), "skill.one"),
        ).toContainEqual(gated);
    },
  );

  it("[BUILD-014] a replacement slot does not offer a skill its own entity mirrors a rank to", () => {
    for (const effects of permutations([
      martial,
      mirrorTo("skill.two"),
      train("train", "skill.one"),
    ])) {
      const b = outer(effects, { earlier: [train("train", "skill.one")] });
      const slot = b.choices.find((c) => c.slot === "feat.outer/train");
      expect(slot?.options).toContain("skill.three");
      expect(slot?.options).not.toContain("skill.two");
    }
  });

  it("[BUILD-002] a granted entity reads the sanctification its grantor gives", () => {
    const holy = { term: { kind: "TERM_KIND_SELF_TRAIT", value: "holy" } };
    const sanctified = (option: string, effects: JsonObject[]) =>
      skillBase(
        outer(effects, {
          inner: [{ ...train("gated", "skill.one"), when: holy }],
          picks: [
            pickIn("character/deity", ["deity.sample"]),
            pickIn("feat.outer/given", [{ option }], `${GENERAL_FEAT}@1`),
          ],
        }),
        "skill.one",
      );
    const gated = ["trained", "feat.inner"];
    for (const effects of permutations([
      passive({ grantSanctification: {} }),
      grantFixed("grant", "feat.inner"),
    ])) {
      expect(sanctified("none", effects)).not.toContainEqual(gated);
      expect(sanctified("holy", effects)).toContainEqual(gated);
    }
  });

  it("[BUILD-014] a granted entity's training is redundant with a skill its grantor trains, and its replacement takes the stored pick", () => {
    const inner = [train("train", "skill.one")];
    const replace = (skillId: string) =>
      pickIn("feat.inner/train", [skillId], `${GENERAL_FEAT}@1`);
    for (const effects of permutations([
      train("train", "skill.one"),
      grantFixed("grant", "feat.inner"),
    ])) {
      const open = outer(effects, { inner });
      expect(open.problems).toEqual([]);
      expect(open.choices.map((c) => c.key)).toContain(INNER_SLOT);
      expect(replacements(open)).toEqual([["feat.inner/train", 1]]);

      const filled = outer(effects, {
        inner,
        picks: [replace("skill.two")],
      });
      expect(filled.problems).toEqual([]);
      expect(skillBase(filled, "skill.two")).toContainEqual([
        "trained",
        "feat.inner",
      ]);

      const illegal = outer(effects, {
        inner,
        picks: [replace("skill.one")],
      });
      expect(illegal.problems).toMatchObject([
        { kind: "illegal-pick", key: INNER_SLOT, pick: 0 },
      ]);
    }
  });

  it("[BUILD-014] a feat picked in a granted slot trains after its grantor's trainings and mirrors", () => {
    const slot: JsonObject = {
      id: "slot",
      activation: PASSIVE,
      grantFeatSlot: { category: "FEAT_CATEGORY_SKILL", level: 1 },
    };
    for (const effects of permutations([
      martial,
      train("train", "skill.one"),
      mirrorTo("skill.two"),
      slot,
    ])) {
      const b = outer(effects, {
        inner: [train("train", "skill.one"), train("two", "skill.two")],
        picks: [pickIn("feat.outer/slot", ["feat.inner"], `${GENERAL_FEAT}@1`)],
      });
      expect(b.problems).toEqual([]);
      expect(
        replacements(b).filter(([id]) => id !== "feat.outer/slot"),
      ).toEqual([
        ["feat.inner/train", 1],
        ["feat.inner/two", 1],
      ]);
    }
  });

  it("[BUILD-014] a granted entity's training is redundant with a rank its grantor mirrors to the skill", () => {
    for (const effects of permutations([
      martial,
      mirrorTo("skill.one"),
      grantFixed("grant", "feat.inner"),
    ]))
      expect(
        replacements(outer(effects, { inner: [train("train", "skill.one")] })),
      ).toEqual([["feat.inner/train", 1]]);
  });

  it("[BUILD-014] the entity a redundant training grants reads what the grantor's other effects give", () => {
    for (const effects of permutations([
      trainOr("again", "skill.one", "feat.inner"),
      train("train", "skill.three"),
      martial,
      mirrorTo("skill.two"),
    ])) {
      const b = outer(effects, {
        earlier: [train("train", "skill.one")],
        inner: [train("train", "skill.three"), train("two", "skill.two")],
      });
      expect(replacements(b)).toEqual([
        ["feat.inner/train", 1],
        ["feat.inner/two", 1],
      ]);
    }
  });

  it("[BUILD-002] a grant cycle through a redundant training is one data problem", () => {
    for (const effects of permutations([
      trainOr("again", "skill.one", "feat.inner"),
      train("train", "skill.two"),
    ])) {
      const b = outer(effects, {
        earlier: [train("train", "skill.one")],
        inner: [grantFixed("back", "feat.outer")],
      });
      expect(b.problems).toMatchObject([
        { kind: "data", entityId: "feat.outer" },
      ]);
      expect(replacements(b)).toEqual([]);
    }
  });
});

describe("the order of an entity's effects within a step", () => {
  it("[BUILD-014] of two trainings of one skill, the one listed second is redundant", () => {
    for (const [first, second] of [
      ["a", "b"],
      ["b", "a"],
    ] as const)
      expect(
        replacements(
          outer([train(first, "skill.one"), train(second, "skill.one")]),
        ),
      ).toEqual([[`feat.outer/${second}`, 1]]);
  });

  it("[BUILD-002][BUILD-014] grants apply in list order, a redundant training's entity in the place of the training", () => {
    const grant = grantFixed("grant", "feat.inner");
    const again = trainOr("again", "skill.one", "feat.other");
    const trains = [train("train", "skill.two")];
    const open = (effects: JsonObject[]) =>
      replacements(
        outer(effects, {
          earlier: [train("train", "skill.one")],
          inner: trains,
          other: trains,
        }),
      );
    expect(open([grant, again])).toEqual([["feat.other/train", 1]]);
    expect(open([again, grant])).toEqual([["feat.inner/train", 1]]);
  });
});
