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
      entity("item.trade", {
        traits: [{ name: "professional", value: "two" }],
        item: { weapon: { category: "WEAPON_CATEGORY_MARTIAL" } },
      }),
      entity("item.plate", {
        item: { armor: { category: "ARMOR_CATEGORY_HEAVY" } },
      }),
      // Skills that nothing else in the fixture trains.
      ...["one", "two", "three", "four", "five", "six"].map((name) =>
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
      entity("trait.professional"),
      entity("trait.unholy"),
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
      [
        passive({
          setSpeed: { movementId: "movement.sample", value: { constant: 20 } },
        }),
      ],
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

describe("what a slot of untrained skills offers and accepts", () => {
  const EARLIER = "character/ancestry-feat-1@1";
  const OUTER = `${GENERAL_FEAT}@1`;
  /** Gives the rank in `from` to `to`. */
  const mirrorSkill = (from: string, to: string, id = "link"): JsonObject => ({
    id,
    activation: PASSIVE,
    mirrorProficiency: {
      from: { target: "SELECTOR_TARGET_SKILL", key: from },
      to: { target: "SELECTOR_TARGET_SKILL", key: to },
    },
  });
  const inOuter = (id: string, ...picks: Choice["picks"]) =>
    pickIn(`feat.outer/${id}`, picks, OUTER);
  const inEarlier = (id: string, ...picks: Choice["picks"]) =>
    pickIn(`feat.earlier/${id}`, picks, EARLIER);
  const slotOf = (b: Build, slot: string) => {
    const found = b.choices.find((c) => c.slot === slot);
    if (found === undefined) throw new Error(`no slot ${slot}`);
    return found;
  };
  /** Which of the skills that only the test trains the slot offers. */
  const offers = (b: Build, slot: string) =>
    slotOf(b, slot).options.filter(
      (o) =>
        typeof o === "string" &&
        ["skill.one", "skill.two", "skill.three"].includes(o),
    );
  const illegal = (b: Build) =>
    b.problems.map((p) => [p.kind, p.key, p.pick, p.entityId]);
  const one = train("x", "skill.one");
  const trainsOne = [train("train", "skill.one")];
  /** `feat.earlier` trains skill one twice, so its slot `b` opens. */
  const twice = [train("a", "skill.one"), train("b", "skill.one")];

  it("[BUILD-014] a training listed later in the entity takes its skill out of the options", () => {
    for (const effects of permutations([one, train("y", "skill.two")])) {
      const given = { earlier: trainsOne };
      const open = outer(effects, given);
      expect(offers(open, "feat.outer/x")).toEqual(["skill.three"]);
      for (const skill of ["skill.two", "skill.three"]) {
        const b = outer(effects, { ...given, picks: [inOuter("x", skill)] });
        expect(offers(b, "feat.outer/x")).toEqual(["skill.three"]);
        expect(illegal(b)).toEqual(
          skill === "skill.three"
            ? []
            : [["illegal-pick", `${OUTER}>feat.outer/x@1`, 0, "skill.two"]],
        );
      }
    }
  });

  it("[BUILD-014] a later entity's training takes its skill out of an earlier slot's options", () => {
    const effects = [train("y", "skill.two")];
    expect(
      offers(outer(effects, { earlier: twice }), "feat.earlier/b"),
    ).toEqual(["skill.three"]);
    const b = outer(effects, {
      earlier: twice,
      picks: [inEarlier("b", "skill.two")],
    });
    expect(offers(b, "feat.earlier/b")).toEqual(["skill.three"]);
    expect(illegal(b)).toEqual([
      ["illegal-pick", `${EARLIER}>feat.earlier/b@1`, 0, "skill.two"],
    ]);
  });

  it("[BUILD-014] one skill in two slots of an entity is one problem, for the later slot", () => {
    const picks = [inOuter("x", "skill.three"), inOuter("y", "skill.three")];
    for (const [effects, later] of [
      [[one, train("y", "skill.one")], "y"],
      [[train("y", "skill.one"), one], "x"],
    ] as const) {
      for (const stored of permutations(picks)) {
        const b = outer([...effects], { earlier: trainsOne, picks: stored });
        expect(illegal(b)).toEqual([
          ["illegal-pick", `${OUTER}>feat.outer/${later}@1`, 0, "skill.three"],
        ]);
        expect(offers(b, `feat.outer/${later}`)).toEqual(["skill.two"]);
        expect(offers(b, `feat.outer/${later === "x" ? "y" : "x"}`)).toEqual([
          "skill.three",
          "skill.two",
        ]);
      }
    }
  });

  it("[BUILD-014] a skill one slot holds is not offered in another slot of its entity", () => {
    const effects = [one, train("y", "skill.one")];
    for (const [filled, empty] of [
      ["x", "y"],
      ["y", "x"],
    ] as const) {
      const b = outer(effects, {
        earlier: trainsOne,
        picks: [inOuter(filled, "skill.three")],
      });
      expect(b.problems).toEqual([]);
      expect(offers(b, `feat.outer/${empty}`)).toEqual(["skill.two"]);
    }
  });

  it("[BUILD-014] a pick that feeds a mirror can be switched to the skill the mirror trains", () => {
    const link = mirrorSkill("skill.two", "skill.three");
    for (const [earlier, effects] of [
      [twice, [link]],
      ...permutations([...twice, link]).map((list) => [list, []] as const),
    ] as [JsonObject[], JsonObject[]][]) {
      const slot = earlier.filter((e) => e["id"] !== "link")[1]?.[
        "id"
      ] as string;
      for (const skill of ["skill.two", "skill.three"]) {
        const b = outer(effects, {
          earlier,
          picks: [inEarlier(slot, skill)],
        });
        expect(b.problems).toEqual([]);
        expect(offers(b, `feat.earlier/${slot}`)).toEqual([
          "skill.three",
          "skill.two",
        ]);
      }
    }
  });

  it("[BUILD-014] a rank another entity mirrors to a skill takes it out", () => {
    const given = { earlier: [...twice, train("c", "skill.two")] };
    const link = [mirrorSkill("skill.two", "skill.three")];
    expect(offers(outer([], given), "feat.earlier/b")).toEqual(["skill.three"]);
    expect(offers(outer(link, given), "feat.earlier/b")).toEqual([]);
    const b = outer(link, {
      ...given,
      picks: [inEarlier("b", "skill.three")],
    });
    expect(illegal(b)).toEqual([
      ["illegal-pick", `${EARLIER}>feat.earlier/b@1`, 0, "skill.three"],
    ]);
  });

  it("[BUILD-014] of two picks that mirrors tie together, only the later one is a problem", () => {
    const picks = [inEarlier("b", "skill.two"), inOuter("x", "skill.three")];
    for (const stored of permutations(picks)) {
      const b = outer(
        [
          one,
          mirrorSkill("skill.two", "skill.three"),
          mirrorSkill("skill.three", "skill.two", "back"),
        ],
        { earlier: twice, picks: stored },
      );
      expect(illegal(b)).toEqual([
        ["illegal-pick", `${OUTER}>feat.outer/x@1`, 0, "skill.three"],
      ]);
    }
  });

  it("[BUILD-014] a training that only the slot's own pick causes does not count", () => {
    const when: JsonObject = {
      term: {
        kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
        selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.two" },
        rank: "PROFICIENCY_RANK_TRAINED",
      },
    };
    const own: JsonObject = {
      term: {
        kind: "TERM_KIND_CHOICE_EQUALS",
        choiceId: "b",
        value: "skill.two",
      },
    };
    for (const given of [
      { earlier: twice, effects: [{ ...train("y", "skill.three"), when }] },
      {
        earlier: [...twice, { ...train("c", "skill.three"), when: own }],
        effects: [],
      },
    ]) {
      const b = outer(given.effects, {
        earlier: given.earlier,
        picks: [inEarlier("b", "skill.two")],
      });
      expect(b.problems).toEqual([]);
      expect(skillBase(b, "skill.three")).toContainEqual([
        "trained",
        given.effects.length > 0 ? "feat.outer" : "feat.earlier",
      ]);
      expect(offers(b, "feat.earlier/b")).toEqual(["skill.three", "skill.two"]);
    }
  });

  const ifTrained = (skillId: string): JsonObject => ({
    term: {
      kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
      selector: { target: "SELECTOR_TARGET_SKILL", key: skillId },
      rank: "PROFICIENCY_RANK_TRAINED",
    },
  });

  it.each([
    ["the picked skill", "skill.two", "feat.earlier"],
    ["another skill", "skill.three", "feat.outer"],
  ])(
    "[BUILD-014] a training that reads the slot's pick through a weapon's professional trait does not count: %s",
    (_, skillId, source) => {
      const simple: JsonObject = {
        id: "simple",
        activation: PASSIVE,
        grantProficiency: {
          selector: {
            target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
            weapon: { categories: ["WEAPON_CATEGORY_SIMPLE"] },
          },
          rank: "PROFICIENCY_RANK_TRAINED",
        },
      };
      const when: JsonObject = {
        term: {
          kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
          selector: {
            target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
            weapon: { itemIds: ["item.trade"] },
          },
          rank: "PROFICIENCY_RANK_TRAINED",
        },
      };
      const b = outer(
        [{ ...trainSkill("y", skillId, "ON_REDUNDANT_NONE"), when }],
        {
          earlier: [...twice, simple],
          picks: [inEarlier("b", "skill.two")],
        },
      );
      expect(b.problems).toEqual([]);
      expect(skillBase(b, skillId)).toContainEqual(["trained", source]);
      expect(offers(b, "feat.earlier/b")).toEqual(["skill.three", "skill.two"]);
    },
  );

  it("[BUILD-014] a refused pick does not come back when an effect reads the pick that applies", () => {
    const reads = { ...train("z", "skill.five"), when: ifTrained("skill.two") };
    const same = outer([one, train("y", "skill.one"), reads], {
      earlier: trainsOne,
      picks: [inOuter("x", "skill.two"), inOuter("y", "skill.two")],
    });
    expect(illegal(same)).toEqual([
      ["illegal-pick", `${OUTER}>feat.outer/y@1`, 0, "skill.two"],
    ]);
    const extra = outer([one, mirrorSkill("skill.three", "skill.two"), reads], {
      earlier: trainsOne,
      picks: [inOuter("x", "skill.two", "skill.three")],
    });
    expect(slotOf(extra, "feat.outer/x").picks).toEqual(["skill.two"]);
    expect(extra.problems.map((p) => p.kind)).toEqual(["too-many-picks"]);
  });

  it("[BUILD-014] a training that reads the slot's pick through a mirror or the slot's id does not count", () => {
    const filled: JsonObject = {
      compare: {
        lhs: { ref: { kind: "REF_KIND_CHOICE", choiceId: "b" } },
        op: "COMPARE_OP_GE",
        rhs: { constant: 1 },
      },
    };
    const again: JsonObject = {
      id: "again",
      activation: PASSIVE,
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL" },
        rank: "PROFICIENCY_RANK_TRAINED",
        choiceId: "b",
        onRedundant: "ON_REDUNDANT_NONE",
      },
    };
    for (const given of [
      {
        earlier: [...twice, mirrorSkill("skill.two", "skill.five")],
        source: "feat.inner",
        effects: [
          {
            ...grantFixed("grant", "feat.inner"),
            when: ifTrained("skill.five"),
          },
        ],
      },
      {
        earlier: [...twice, { ...train("c", "skill.three"), when: filled }],
        source: "feat.earlier",
        effects: [],
      },
      { earlier: [...twice, again], source: undefined, effects: [] },
    ]) {
      const b = outer(given.effects, {
        earlier: given.earlier,
        inner: [train("train", "skill.three")],
        picks: [inEarlier("b", "skill.two")],
      });
      expect(b.problems).toEqual([]);
      if (given.source !== undefined)
        expect(skillBase(b, "skill.three")).toContainEqual([
          "trained",
          given.source,
        ]);
      expect(offers(b, "feat.earlier/b")).toEqual(["skill.three", "skill.two"]);
    }
  });

  it("[BUILD-014] a replacement slot closes when its own entity ends the training's condition", () => {
    const sanctify: JsonObject = {
      id: "given",
      activation: PASSIVE,
      grantSanctification: {},
    };
    const effects = [
      sanctify,
      {
        ...one,
        when: {
          not: { term: { kind: "TERM_KIND_SELF_TRAIT", value: "holy" } },
        },
      },
    ];
    const slots = (option: string) =>
      outer(effects, {
        earlier: trainsOne,
        picks: [
          pickIn("character/deity", ["deity.sample"]),
          inOuter("given", { option }),
        ],
      }).choices.map((c) => c.slot);
    expect(slots("none")).toContain("feat.outer/x");
    expect(slots("holy")).not.toContain("feat.outer/x");
  });

  /** Trains every skill of a local choice; a redundant one opens a replacement in the slot `x`. */
  const several = (extra: JsonObject = {}): JsonObject[] => [
    {
      id: "pair",
      activation: PASSIVE,
      choiceSet: {
        id: "pair",
        count: { constant: 2 },
        explicit: { ids: ["skill.one", "skill.four"] },
        ...extra,
      },
    },
    {
      id: "x",
      activation: PASSIVE,
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL" },
        rank: "PROFICIENCY_RANK_TRAINED",
        choiceId: "pair",
        onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
      },
    },
  ];

  it("[BUILD-014] a slot of several skills offers what its free place takes, or what can replace a pick", () => {
    const given = {
      earlier: [...trainsOne, train("four", "skill.four")],
    };
    const pair = inOuter("pair", "skill.one", "skill.four");
    const link = mirrorSkill("skill.two", "skill.three");
    const with_ = (effects: JsonObject[], ...skills: string[]) =>
      outer([...several(), ...effects], {
        ...given,
        picks: [pair, inOuter("x", ...skills)],
      });
    expect(slotOf(with_([]), "feat.outer/x").count).toBe(2);
    expect(offers(with_([], "skill.two"), "feat.outer/x")).toEqual([
      "skill.three",
      "skill.two",
    ]);
    expect(offers(with_([link], "skill.two"), "feat.outer/x")).toEqual([
      "skill.two",
    ]);
    const full = with_([link], "skill.two", "skill.five");
    expect(full.problems).toEqual([]);
    expect(offers(full, "feat.outer/x")).toEqual(["skill.three", "skill.two"]);
    for (const skills of permutations(["skill.two", "skill.three"])) {
      const b = with_([link], ...skills);
      expect(illegal(b)).toEqual([
        [
          "illegal-pick",
          `${OUTER}>feat.outer/x@1`,
          skills.indexOf("skill.three"),
          "skill.three",
        ],
      ]);
      expect(slotOf(b, "feat.outer/x").picks).toEqual(["skill.two"]);
    }
    const tied = with_(
      [link, mirrorSkill("skill.three", "skill.two", "back")],
      "skill.two",
      "skill.three",
    );
    expect(illegal(tied)).toEqual([
      ["illegal-pick", `${OUTER}>feat.outer/x@1`, 1, "skill.three"],
    ]);
  });

  it("[BUILD-014] a slot of a skill and a Lore topic keeps each pick's place when the other is refused", () => {
    const mining: JsonObject[] = [
      {
        id: "topic",
        activation: PASSIVE,
        choiceSet: {
          id: "topic",
          count: { constant: 1 },
          explicit: { ids: ["skill.lore"] },
          loreTopics: ["Mining"],
          allowLoreTopic: true,
        },
      },
      {
        id: "mining",
        activation: PASSIVE,
        grantProficiency: {
          selector: { target: "SELECTOR_TARGET_SKILL" },
          rank: "PROFICIENCY_RANK_TRAINED",
          choiceId: "topic",
          onRedundant: "ON_REDUNDANT_NONE",
        },
      },
    ];
    const given = {
      earlier: [...trainsOne, ...mining],
    };
    const topic = inEarlier("topic", { lore: "Mining" });
    const lore = several({
      explicit: { ids: ["skill.one"] },
      allowLoreTopic: true,
    });
    const b = outer([...lore, train("y", "skill.two")], {
      ...given,
      picks: [
        topic,
        inOuter("pair", "skill.one", { lore: "Mining" }),
        inOuter("x", "skill.two", { lore: "Piloting" }),
      ],
    });
    expect(slotOf(b, "feat.outer/x")).toMatchObject({
      count: 2,
      picks: [{ lore: "Piloting" }],
    });
    expect(offers(b, "feat.outer/x")).toEqual(["skill.three"]);
    expect(illegal(b)).toEqual([
      ["illegal-pick", `${OUTER}>feat.outer/x@1`, 0, "skill.two"],
    ]);
    const held = outer(lore, {
      ...given,
      picks: [
        topic,
        inOuter("pair", "skill.one", { lore: "Mining" }),
        inOuter("x", "skill.two"),
      ],
    });
    expect(offers(held, "feat.outer/x")).toEqual(["skill.three", "skill.two"]);
    const tied = (from: string, ...picks: Choice["picks"]) =>
      outer([...lore, mirrorSkill(from, "skill.three")], {
        ...given,
        picks: [
          topic,
          inOuter("pair", "skill.one", { lore: "Mining" }),
          inOuter("x", ...picks),
        ],
      });
    // The Lore's place is full, the skill's is free: a skill joins the held Lore.
    expect(
      offers(
        tied("lore.piloting", "skill.one", { lore: "Piloting" }),
        "feat.outer/x",
      ),
    ).toEqual(["skill.two"]);
    // The skill's place is full: another skill takes the place of the held one.
    expect(offers(tied("skill.two", "skill.two"), "feat.outer/x")).toEqual([
      "skill.three",
      "skill.two",
    ]);
  });

  it("[BUILD-013] additional skills offer what they accept when a pick feeds a mirror", () => {
    const additional = (...skills: string[]) =>
      outer([mirrorSkill("skill.two", "skill.three")], {
        picks: [pickIn("character/additional-skills", skills)],
      });
    const slot = "character/additional-skills";
    const count = slotOf(additional(), slot).count ?? 0;
    expect(count).toBeGreaterThan(0);
    const fill = ["skill.one", "skill.four", "skill.five", "skill.six"];
    const full = additional("skill.two", ...fill.slice(0, count - 1));
    expect(full.problems).toEqual([]);
    expect(slotOf(full, slot).complete).toBe(true);
    expect(offers(full, slot)).toContain("skill.three");
  });
});

describe("a slot whose condition reads what its own entity gives", () => {
  const holy = { term: { kind: "TERM_KIND_SELF_TRAIT", value: "holy" } };
  const sanctify: JsonObject = {
    id: "given",
    activation: PASSIVE,
    grantSanctification: {},
  };
  const sanctified = (
    option: string,
    effects: JsonObject[],
    picks: Choice[] = [],
  ) =>
    outer(effects, {
      picks: [
        pickIn("character/deity", ["deity.sample"]),
        pickIn("feat.outer/given", [{ option }], `${GENERAL_FEAT}@1`),
        ...picks,
      ],
    });
  const slot = (when: JsonObject): JsonObject => ({
    id: "slot",
    activation: PASSIVE,
    when,
    grantFeatSlot: { category: "FEAT_CATEGORY_SKILL", level: 1 },
  });

  it("[BUILD-002] a feat slot opens on the condition an entity grant applies on", () => {
    const grant = { ...grantFixed("grant", "feat.inner"), when: holy };
    const pick = pickIn("feat.outer/slot", ["feat.other"], `${GENERAL_FEAT}@1`);
    for (const effects of permutations([sanctify, slot(holy), grant])) {
      const b = sanctified("holy", effects, [pick]);
      expect(b.problems).toEqual([]);
      expect(b.choices.find((c) => c.slot === "feat.outer/slot")).toMatchObject(
        {
          key: `${GENERAL_FEAT}@1>feat.outer/slot@1`,
          picks: ["feat.other"],
          complete: true,
        },
      );
      const none = sanctified("none", effects, [pick]);
      expect(none.problems).toMatchObject([
        { kind: "orphaned-pick", key: `${GENERAL_FEAT}@1>feat.outer/slot@1` },
      ]);
      expect(none.problems).toHaveLength(1);
    }
  });

  it("[BUILD-002] a feat slot stays closed when its own entity ends its condition", () => {
    const closed = slot({ not: holy });
    for (const effects of permutations([sanctify, closed])) {
      const slots = (option: string) =>
        sanctified(option, effects).choices.map((c) => c.slot);
      expect(slots("holy")).not.toContain("feat.outer/slot");
      expect(slots("none")).toContain("feat.outer/slot");
    }
  });

  it("[BUILD-002] list order decides between two effects of the first step", () => {
    const language: JsonObject = {
      id: "language",
      activation: PASSIVE,
      when: holy,
      grantLanguage: { choiceCount: { constant: 1 } },
    };
    const slots = (effects: JsonObject[]) =>
      sanctified("holy", effects).choices.map((c) => c.slot);
    expect(slots([sanctify, language])).toContain("feat.outer/language");
    expect(slots([language, sanctify])).not.toContain("feat.outer/language");
    const again: JsonObject = { ...sanctify, id: "again", when: holy };
    expect(slots([sanctify, again])).toContain("feat.outer/again");
    expect(slots([again, sanctify])).not.toContain("feat.outer/again");
  });

  it("[BUILD-002] a slot that cannot open is one problem, whenever its condition starts to hold", () => {
    const language = (when: JsonObject): JsonObject => ({
      id: "language",
      activation: PASSIVE,
      when,
      grantLanguage: {
        choiceCount: { ref: { kind: "REF_KIND_ITEM_LEVEL" } },
      },
    });
    const always = {
      not: { term: { kind: "TERM_KIND_SELF_TRAIT", value: "unholy" } },
    };
    for (const when of [holy, always])
      expect(
        sanctified("holy", [sanctify, language(when)]).problems.map((p) => [
          p.kind,
          p.key,
        ]),
      ).toEqual([["data", `${GENERAL_FEAT}@1>feat.outer/language@1`]]);
  });
});
