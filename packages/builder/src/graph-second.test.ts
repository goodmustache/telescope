import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile, Choice, Pick } from "@telescope/character";
import { Rarity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { TemporaryLimit } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Ruleset } from "@telescope/ruleset";
import { describe, expect, it, vi } from "vitest";
import { character, type Play } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  temporarily,
  trainSkill,
} from "../test/fixtures/build.ts";
import { bulk } from "../test/fixtures/bulk.ts";
import {
  FAILS,
  type Gift,
  graphOf,
  isTrained,
  LINEAGE,
  TEXT_ONLY,
  UNSETTLED,
  without,
} from "../test/fixtures/grant-graphs.ts";
import { entity, skill } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { randomSkills, shuffled } from "../test/fixtures/speed.ts";
import { claw, COLD, FIRE, gun } from "../test/fixtures/strikes.ts";
import { activate, applyLoadout } from "./activate.ts";
import { build } from "./build.ts";
import { type GraphRun, runGraph } from "./graph.ts";
import { unverifiedAfter, verifiedRun } from "./graph-second.ts";
import { withItemPicks } from "./item-choices.ts";
import { collectOwned } from "./owned.ts";
import { item, upgrade } from "./owned.testing.ts";
import { fixedPoint } from "./prerequisites.ts";
import { effectLimit } from "./slots.ts";
import { instanceKey } from "./state.ts";
import { keyedTrainings, trainingsOf } from "./training.ts";
import { worship } from "./worship.ts";

vi.mock(import("./graph.ts"), async (original) => {
  const actual = await original();
  return { ...actual, runGraph: vi.fn(actual.runGraph) };
});
vi.mock(import("./activate.ts"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    activate: vi.fn(actual.activate),
    applyLoadout: vi.fn(actual.applyLoadout),
  };
});
vi.mock(import("./prerequisites.ts"), async (original) => {
  const actual = await original();
  return { ...actual, fixedPoint: vi.fn(actual.fixedPoint) };
});

/** Both walks of a character, with what `build` settles between them. */
function walks(file: CharacterFile, ruleset: Ruleset) {
  vi.mocked(runGraph).mockClear();
  vi.mocked(fixedPoint).mockClear();
  const { items, sheet, problems } = build(file, ruleset);
  const input = vi.mocked(runGraph).mock.calls[0]?.[0];
  if (input === undefined) throw new Error("no walk");
  const rounds = vi
    .mocked(fixedPoint)
    .mock.results.flatMap((r) => (r.type === "return" ? [r.value] : []));
  const dropped = new Set(rounds.flatMap((r) => [...r.dropped.keys()]));
  const unverified = rounds.at(-1)?.unverified ?? new Set<string>();
  const first = runGraph(input, dropped);
  const second = verifiedRun(input, first, { dropped, unverified });
  const marks = unverifiedAfter(first, second, unverified);
  return {
    first,
    second,
    dropped,
    unverified,
    /** Whether each instance of `id` in the first walk is unverified, in application order. */
    marks: (id: string): (boolean | undefined)[] =>
      first.instances.flatMap((inst, i) =>
        inst.entity.id === id ? [marks[i]] : [],
      ),
    allMarks: marks,
    /** The addresses of the items that `build` lists, by whether they are unverified. */
    itemMarks: Object.fromEntries(items.map((i) => [i.address, i.unverified])),
    sheet,
    problems,
  };
}

type Walks = ReturnType<typeof walks>;

/** The second walk, which must be there. */
function secondOf({ second }: Walks): GraphRun {
  if (second === undefined) throw new Error("no second walk");
  return second;
}

const instancesOf = (run: GraphRun, id: string) =>
  run.instances.filter((i) => i.entity.id === id);
const viasOf = (run: GraphRun, id: string) =>
  instancesOf(run, id).map((i) => i.owner.via);
const has = (run: GraphRun, id: string): boolean =>
  instancesOf(run, id).length > 0;
const addressesOf = (run: GraphRun): string[] => [
  ...(run.state.copies?.keys() ?? []),
];
const trained = (run: GraphRun, name: string): boolean =>
  run.state.trainings.some((t) => t.selector === `skill.${name}`);

const run = (entities: readonly JsonObject[], how?: Play): Walks => {
  const { file, ruleset } = character(entities, how);
  return walks(file, ruleset);
};

const MARTIAL_WEAPON = { weapon: { category: "WEAPON_CATEGORY_MARTIAL" } };
const UNCOMMON = { rarity: "RARITY_UNCOMMON" };

const doubt = (effects: JsonObject[] = [], top: JsonObject = {}) =>
  feat("feat.doubt", "GENERAL", TEXT_ONLY, effects, top);
const sure = (effects: JsonObject[] = []) =>
  feat("feat.sure", "GENERAL", {}, effects);
const DOUBT = grantFixed("doubt", "feat.doubt");
const SURE = grantFixed("sure", "feat.sure");

/** Trains what choice `choiceId` picks. */
const trainPicked = (id: string, choiceId: string, onRedundant: string) => ({
  id,
  activation: "ACTIVATION_PASSIVE",
  grantProficiency: {
    selector: { target: "SELECTOR_TARGET_SKILL" },
    choiceId,
    rank: "PROFICIENCY_RANK_TRAINED",
    onRedundant,
  },
});
const topic: JsonObject = {
  id: "topic",
  activation: "ACTIVATION_PASSIVE",
  choiceSet: {
    id: "topic",
    count: { constant: 1 },
    explicit: { ids: ["skill.lore"] },
    allowLoreTopic: true,
  },
};

/** `check` for the background's `grants` in list order and in the reverse order. */
function inBothOrders(
  grants: readonly JsonObject[],
  check: (background: readonly JsonObject[], reversed: boolean) => void,
): void {
  check(grants, false);
  check(grants.toReversed(), true);
}

describe("the second walk", () => {
  it("[BUILD-045] a character with nothing unverified has no second walk", () => {
    const w = run([sure(), feat("feat.fails", "GENERAL", FAILS)], {
      background: [SURE, grantFixed("fails", "feat.fails")],
    });
    expect(w.second).toBeUndefined();
    expect(w.allMarks).toEqual(w.first.instances.map(() => false));
  });

  it("[BUILD-045] the second walk isn't there to judge picks", () => {
    const w = run(
      [
        skill("alpha", "ATTRIBUTE_WISDOM"),
        doubt(),
        sure([
          choose("pick", "SKILL"),
          trainPicked("t", "pick", "ON_REDUNDANT_NONE"),
        ]),
      ],
      {
        background: [DOUBT, SURE],
        choices: [{ slot: "feat.sure/pick", level: 1, picks: ["skill.alpha"] }],
      },
    );
    const without = (r: GraphRun) =>
      r.state.withoutSkillPick?.("feat.sure/pick@1", "skill.alpha");
    expect(without(w.first)).toBeDefined();
    expect(without(secondOf(w))).toBeUndefined();
  });

  it("[BUILD-045] one copy that a verified grant gives too is verified", () => {
    const orb = grantFixed("orb", "item.orb");
    inBothOrders([DOUBT, orb], (background) => {
      const w = run([item("orb"), doubt([orb])], { background });
      expect(addressesOf(w.first)).toEqual(["granted:item.orb"]);
      expect(addressesOf(secondOf(w))).toEqual(["granted:item.orb"]);
      expect(w.marks("item.orb")).toEqual([false]);
      expect(w.marks("feat.doubt")).toEqual([true]);
    });
  });

  it("[BUILD-045] separate copies keep the addresses of the first walk, the doubted one unverified", () => {
    const orb = grantFixed("orb", "item.orb", { separate: true });
    inBothOrders([DOUBT, orb], (background, reversed) => {
      const w = run([item("orb"), doubt([orb])], { background });
      const copies = [...(w.first.state.copies?.values() ?? [])];
      expect(copies).toHaveLength(2);
      const kept = copies.find(
        (c) => c.grantor.entityId === "background.fixture",
      );
      expect(addressesOf(secondOf(w))).toEqual([kept?.address]);
      expect(viasOf(secondOf(w), "item.orb")).toEqual([kept?.owner.via]);
      expect(w.marks("item.orb")).toEqual(
        reversed ? [false, true] : [true, false],
      );
    });
  });

  it("[BUILD-045] a feat that a verified grant gives too is verified with what it gives", () => {
    const gift = grantFixed("gift", "feat.gift");
    inBothOrders([DOUBT, gift], (background) => {
      const w = run(
        [
          skill("alpha", "ATTRIBUTE_WISDOM"),
          doubt([gift]),
          feat("feat.gift", "GENERAL", {}, [trainSkill("t", "skill.alpha")]),
        ],
        { background },
      );
      expect(w.marks("feat.gift")).toEqual([false]);
      expect(trained(secondOf(w), "alpha")).toBe(true);
    });
  });

  it("[BUILD-017] [BUILD-045] a feat that has a maxTimes counts apart in each walk", () => {
    const often = feat("feat.often", "GENERAL", {
      repeatable: true,
      maxTimes: 2,
    });
    const gifts = ["a", "b"].map((id) => grantFixed(id, "feat.often"));
    const w = run([doubt([grantFixed("gift", "feat.often")]), often], {
      background: [DOUBT, ...gifts],
    });
    // The third grant stands where the doubted one isn't there to count.
    expect(
      w.first.instances.filter((i) => i.entity.id === "feat.often"),
    ).toHaveLength(2);
    expect(instancesOf(secondOf(w), "feat.often")).toHaveLength(2);
    expect(w.problems.map((p) => [p.kind, p.entityId])).toContainEqual([
      "data",
      "feat.often",
    ]);
  });

  it("[BUILD-017] [BUILD-045] a pick past maxTimes stands in no walk", () => {
    const w = run(
      [
        doubt(),
        feat("feat.often", "GENERAL", { repeatable: true, maxTimes: 2 }),
        sure([choose("pick", "FEAT"), grantPicks("give", "pick")]),
      ],
      {
        background: [
          DOUBT,
          SURE,
          grantFixed("a", "feat.often"),
          grantFixed("b", "feat.often"),
        ],
        choices: [{ slot: "feat.sure/pick", level: 1, picks: ["feat.often"] }],
      },
    );
    expect(instancesOf(w.first, "feat.often")).toHaveLength(2);
    expect(instancesOf(secondOf(w), "feat.often")).toHaveLength(2);
    expect(w.problems.map((p) => p.kind)).toContain("duplicate-feat");
  });

  it("[BUILD-045] a feat that a merged feat grants is judged by its own prerequisite", () => {
    const a = grantFixed("a", "feat.a");
    inBothOrders([DOUBT, SURE], (background) => {
      for (const [prerequisite, marks] of [
        [TEXT_ONLY, [true]],
        [FAILS, []],
      ] as const) {
        const w = run(
          [
            doubt([a]),
            sure([a]),
            feat("feat.a", "GENERAL", {}, [grantFixed("c", "feat.c")]),
            feat("feat.c", "GENERAL", prerequisite),
          ],
          { background },
        );
        expect(w.marks("feat.a")).toEqual([false]);
        expect(w.marks("feat.c")).toEqual(marks);
        expect(has(secondOf(w), "feat.c")).toBe(false);
      }
    });
  });

  it("[BUILD-045] a lineage feat refused beside an unverified one stands in the second walk, when its prerequisite is met", () => {
    for (const [prerequisite, stands] of [
      [{}, true],
      [FAILS, false],
      [TEXT_ONLY, false],
    ] as const) {
      const w = run(
        [
          doubt([grantFixed("a", "feat.a")]),
          sure([grantFixed("b", "feat.b")]),
          feat("feat.a", "GENERAL", {}, [], LINEAGE),
          feat("feat.b", "GENERAL", prerequisite, [], LINEAGE),
        ],
        { background: [DOUBT, SURE] },
      );
      const second = secondOf(w);
      expect(w.marks("feat.a")).toEqual([true]);
      expect(has(w.first, "feat.b")).toBe(false);
      expect(has(second, "feat.b")).toBe(stands);
      const names = new Set(w.first.instances.map((i) => i.name));
      for (const { name } of instancesOf(second, "feat.b"))
        expect(names.has(name)).toBe(false);
    }
    const w = run(
      [
        doubt([grantFixed("a", "feat.a")]),
        sure([grantFixed("b", "feat.b")]),
        feat("feat.a", "GENERAL", {}, [], LINEAGE),
        feat("feat.b", "GENERAL", {}, [], LINEAGE),
      ],
      { background: [SURE, DOUBT] },
    );
    expect(w.marks("feat.b")).toEqual([false]);
    expect(has(secondOf(w), "feat.a")).toBe(false);
  });

  it("[BUILD-045] a merged grant whose own prerequisite isn't settled gives nothing in the second walk", () => {
    const a = grantFixed("a", "feat.doubt");
    inBothOrders([SURE, grantFixed("other", "feat.other")], (background) => {
      const w = run(
        [
          skill("alpha", "ATTRIBUTE_WISDOM"),
          sure([a]),
          feat("feat.other", "GENERAL", {}, [a]),
          doubt([trainSkill("t", "skill.alpha")]),
        ],
        { background },
      );
      expect(w.marks("feat.doubt")).toEqual([true]);
      expect(w.marks("feat.sure")).toEqual([false]);
      expect(trained(w.first, "alpha")).toBe(true);
      expect(trained(secondOf(w), "alpha")).toBe(false);
      expect(w.first.merged.size).toBe(1);
    });
  });

  it("[BUILD-045] a grant that ignores prerequisites verifies a feat that another grant leaves unverified", () => {
    const plain = grantFixed("plain", "feat.doubt");
    const free = grantFixed("free", "feat.doubt", {
      ignorePrerequisites: true,
    });
    inBothOrders([plain, free], (background) => {
      const w = run([doubt()], { background });
      expect(w.marks("feat.doubt")).toEqual([false]);
    });
  });

  it("[BUILD-045] an uncommon language alone gives a second walk without it", () => {
    const w = run(
      [
        entity("language.common", { language: {} }),
        entity("language.rare", { language: {}, ...UNCOMMON }),
      ],
      {
        background: [
          {
            id: "speak",
            activation: "ACTIVATION_PASSIVE",
            grantLanguage: { choiceCount: { constant: 2 } },
          },
        ],
        choices: [
          {
            slot: "background.fixture/speak",
            level: 1,
            picks: ["language.rare", "language.common"],
          },
        ],
      },
    );
    expect(w.first.state.grantedIds?.has("language.rare")).toBe(true);
    const second = secondOf(w);
    expect(second.state.grantedIds?.has("language.rare")).toBe(false);
    expect(second.state.grantedIds?.has("language.common")).toBe(true);
    expect(w.allMarks).not.toContain(true);
  });

  describe("languages", () => {
    const speak = (grant: JsonObject = {}) => ({
      id: "speak",
      activation: "ACTIVATION_PASSIVE",
      grantLanguage: { choiceCount: { constant: 1 }, ...grant },
    });
    const allowing = speak({ allowsUncommon: true });
    const secret = entity("language.secret", { language: {}, ...UNCOMMON });
    const marks = (w: Walks) =>
      w.sheet.languages.map((l) => [l.id, l.unverified]);

    it("[BUILD-026] [BUILD-045] an uncommon language that the effect allows asks for no second walk, and stays in one", () => {
      const how = {
        background: [allowing],
        choices: [
          {
            slot: "background.fixture/speak",
            level: 1,
            picks: ["language.secret"],
          },
        ],
      };
      const w = run([secret], how);
      expect(w.second).toBeUndefined();
      expect(marks(w)).toEqual([["language.secret", false]]);
      const doubted = run([secret, doubt()], {
        ...how,
        background: [allowing, DOUBT],
      });
      expect(
        secondOf(doubted).state.choicePicks.get("background.fixture/speak@1"),
      ).toEqual(["language.secret"]);
      expect(marks(doubted)).toEqual([["language.secret", false]]);
    });

    it("[BUILD-026] an allowed uncommon language of an unverified feat is unverified", () => {
      const w = run([secret, doubt([allowing])], {
        background: [DOUBT],
        choices: [
          { slot: "feat.doubt/speak", level: 1, picks: ["language.secret"] },
        ],
      });
      expect(secondOf(w).state.grantedIds?.has("language.secret")).toBe(false);
      expect(marks(w)).toEqual([["language.secret", true]]);
    });

    it("[BUILD-049] [BUILD-063] a language of an unverified feat alone refuses an item's pick only in the first state", () => {
      const { file, ruleset } = character(
        [
          entity("language.hum", { language: {} }),
          doubt([
            {
              id: "gift",
              activation: "ACTIVATION_PASSIVE",
              grantLanguage: { fixed: ["language.hum"] },
            },
          ]),
          item("charm", {}, { effects: [speak()] }),
        ],
        {
          background: [DOUBT],
          inventory: [
            entry("charm-1", {
              choices: [
                { slot: "item.charm/speak", level: 0, picks: ["language.hum"] },
              ],
            }),
          ],
        },
      );
      const w = walks(file, ruleset);
      expect(w.problems.map((p) => p.kind)).toContain("illegal-pick");
      const picked = ({ state }: GraphRun, onlyVerified: boolean) =>
        withItemPicks(
          collectOwned(file, state).items,
          state,
          onlyVerified,
        ).choicePicks.get("charm-1>item.charm/speak@1");
      expect(picked(w.first, false)).toEqual([]);
      expect(picked(secondOf(w), true)).toEqual(["language.hum"]);
    });
  });

  it("[BUILD-045] an uncommon class goes with the additional skills, an uncommon deity with its divine skill", () => {
    const { file, ruleset } = character(
      [
        skill("alpha", "ATTRIBUTE_WISDOM"),
        entity("deity.rare", { deity: { divineSkillIds: ["skill.alpha"] } }),
      ],
      {
        background: [
          {
            id: "divine",
            activation: "ACTIVATION_PASSIVE",
            grantProficiency: {
              selector: { target: "SELECTOR_TARGET_SKILL" },
              deityDivineSkill: true,
              rank: "PROFICIENCY_RANK_TRAINED",
              onRedundant: "ON_REDUNDANT_NONE",
            },
          },
        ],
        choices: [{ slot: "character/deity", level: 1, picks: ["deity.rare"] }],
      },
    );
    const rare = (id: string): Ruleset => {
      const found = ruleset.entities.get(id);
      if (found === undefined) throw new Error(id);
      return {
        ...ruleset,
        entities: new Map(ruleset.entities).set(id, {
          ...found,
          entity: { ...found.entity, rarity: Rarity.UNCOMMON },
        }),
      };
    };
    const klass = walks(file, rare("class.fixture"));
    expect(trained(klass.first, "finesse")).toBe(true);
    expect(trained(secondOf(klass), "finesse")).toBe(false);
    expect(trained(secondOf(klass), "brawn")).toBe(false);
    expect(trained(secondOf(klass), "alpha")).toBe(true);
    const deity = walks(file, rare("deity.rare"));
    expect(trained(deity.first, "alpha")).toBe(true);
    expect(trained(secondOf(deity), "alpha")).toBe(false);
    expect(trained(secondOf(deity), "finesse")).toBe(true);
  });

  it("[BUILD-045] a training on the condition of one that only an unverified feat gives goes with it", () => {
    const w = run(
      [
        skill("alpha", "ATTRIBUTE_WISDOM"),
        skill("beta", "ATTRIBUTE_WISDOM"),
        doubt([trainSkill("t", "skill.alpha")]),
        sure([{ ...trainSkill("t", "skill.beta"), when: isTrained("alpha") }]),
      ],
      { background: [DOUBT, SURE] },
    );
    expect(trained(w.first, "beta")).toBe(true);
    expect(trained(secondOf(w), "beta")).toBe(false);
    expect(w.marks("feat.sure")).toEqual([false]);
  });

  it("[BUILD-045] a replacement for a training that only an unverified feat made redundant goes with it", () => {
    const w = run(
      [
        skill("alpha", "ATTRIBUTE_WISDOM"),
        skill("beta", "ATTRIBUTE_WISDOM"),
        doubt([trainSkill("t", "skill.alpha")]),
        sure([trainSkill("t", "skill.alpha", "ON_REDUNDANT_CHOOSE_SKILL")]),
      ],
      {
        background: [DOUBT, SURE],
        choices: [{ slot: "feat.sure/t", level: 1, picks: ["skill.beta"] }],
      },
    );
    expect(trained(w.first, "beta")).toBe(true);
    const second = secondOf(w);
    expect(trained(second, "beta")).toBe(false);
    expect(trained(second, "alpha")).toBe(true);
    expect(second.state.choicePicks.has("feat.sure/t@1")).toBe(false);
  });

  it.each<[string, string, Pick[]]>([
    [
      "skills and Lore apart",
      "ON_REDUNDANT_CHOOSE_SKILL",
      ["skill.gamma", { lore: "Ports" }],
    ],
    [
      "whatever they are where a place takes either",
      "ON_REDUNDANT_CHOOSE_ANY_SKILL",
      ["skill.gamma", "skill.delta"],
    ],
  ])(
    "[BUILD-045] with fewer places left, the first applying picks in stored order stand, %s",
    (_, onRedundant, left) => {
      const names = ["alpha", "beta", "gamma", "delta"];
      const w = run(
        [
          ...names.map((n) => skill(n, "ATTRIBUTE_WISDOM")),
          doubt([trainSkill("t", "skill.beta")]),
          sure([
            trainSkill("own", "skill.alpha"),
            topic,
            trainPicked("l", "topic", "ON_REDUNDANT_NONE"),
            grantFixed("both", "feat.both"),
          ]),
          feat("feat.both", "GENERAL", {}, [
            {
              id: "t",
              activation: "ACTIVATION_PASSIVE",
              choiceSet: {
                id: "t",
                count: { constant: 3 },
                filter: { kind: "ENTITY_KIND_SKILL" },
                allowLoreTopic: true,
              },
            },
            trainPicked("r", "t", onRedundant),
          ]),
        ],
        {
          background: [DOUBT, SURE],
          choices: [
            {
              slot: "feat.both/t",
              level: 1,
              picks: ["skill.alpha", "skill.beta", { lore: "Tides" }],
            },
            {
              slot: "feat.both/r",
              level: 1,
              picks: ["skill.gamma", "skill.delta", { lore: "Ports" }],
            },
            { slot: "feat.sure/topic", level: 1, picks: [{ lore: "Tides" }] },
          ],
        },
      );
      expect(w.first.state.choicePicks.get("feat.both/r@1")).toEqual([
        "skill.gamma",
        "skill.delta",
        { lore: "Ports" },
      ]);
      expect(secondOf(w).state.choicePicks.get("feat.both/r@1")).toEqual(left);
    },
  );

  it("[BUILD-045] a copy that only the second walk makes gets an address of its own", () => {
    const orb = grantFixed("orb", "item.orb", { separate: true });
    const w = run(
      [
        item("orb"),
        doubt([orb]),
        sure([{ ...orb, when: without("feat.doubt") }]),
      ],
      {
        background: [DOUBT, SURE],
        grantedGear: [{ of: "granted:item.orb" }],
      },
    );
    expect(addressesOf(w.first)).toEqual(["granted:item.orb"]);
    const addresses = addressesOf(secondOf(w));
    expect(addresses).toHaveLength(1);
    expect(addresses).not.toContain("granted:item.orb");
    expect(w.marks("item.orb")).toEqual([true]);
    const vias = viasOf(secondOf(w), "item.orb");
    for (const via of viasOf(w.first, "item.orb"))
      expect(vias).not.toContain(via);
  });

  it("[BUILD-045] a host that only an unverified feat grants isn't in the second walk", () => {
    const w = run(
      [
        item("host", {
          slots: [{ id: "main", kind: "SLOT_KIND_STORAGE" }],
        }),
        item("orb"),
        doubt([grantFixed("host", "item.host")]),
      ],
      {
        background: [DOUBT],
        inventory: [entry("orb", { in: "granted:item.host" })],
      },
    );
    expect(addressesOf(w.first)).toEqual(["granted:item.host"]);
    expect(addressesOf(secondOf(w))).toEqual([]);
  });

  it("[BUILD-045] an unverified pick is left out with its grants, the pick after it keeps its name", () => {
    const w = run(
      [
        item("orb", {}, UNCOMMON),
        item("cog"),
        sure([
          {
            ...choose("pick", "ITEM"),
            choiceSet: {
              id: "pick",
              count: { constant: 2 },
              filter: { kind: "ENTITY_KIND_ITEM" },
            },
          },
          grantPicks("give", "pick"),
        ]),
      ],
      {
        background: [SURE],
        choices: [
          {
            slot: "feat.sure/pick",
            level: 1,
            picks: ["item.orb", "item.cog"],
          },
        ],
      },
    );
    expect(w.marks("item.orb")).toEqual([true]);
    expect(w.marks("item.cog")).toEqual([false]);
    expect(addressesOf(secondOf(w))).toEqual(["granted:item.cog"]);
  });

  it("[BUILD-045] a preset fills a slot in the second walk as its own grant says", () => {
    const gift = (id: string, picked: string) =>
      grantFixed(id, "feat.gift", {
        presets: [
          { choiceId: "skill", picks: { picks: [{ entityId: picked }] } },
        ],
      });
    inBothOrders(
      [DOUBT, gift("gift", "skill.beta")],
      (background, reversed) => {
        const w = run(
          [
            skill("alpha", "ATTRIBUTE_WISDOM"),
            skill("beta", "ATTRIBUTE_WISDOM"),
            doubt([gift("gift", "skill.alpha")]),
            feat("feat.gift", "GENERAL", {}, [
              choose("skill", "SKILL"),
              trainPicked("t", "skill", "ON_REDUNDANT_NONE"),
            ]),
          ],
          { background },
        );
        expect(trained(w.first, "alpha")).toBe(!reversed);
        expect(trained(w.first, "beta")).toBe(reversed);
        expect(trained(secondOf(w), "beta")).toBe(true);
        expect(trained(secondOf(w), "alpha")).toBe(false);
      },
    );
  });

  it("[BUILD-045] two effects with one id give grants with names of their own", () => {
    const w = run(
      [
        item("orb"),
        doubt(),
        sure([grantFixed("g", "feat.doubt"), grantFixed("g", "item.orb")]),
      ],
      { background: [SURE] },
    );
    expect(w.marks("feat.doubt")).toEqual([true]);
    expect(w.marks("item.orb")).toEqual([false]);
  });

  it("[BUILD-045] two grants of one pick are told apart by the effect that grants", () => {
    const w = run(
      [
        skill("alpha", "ATTRIBUTE_WISDOM"),
        item("orb"),
        doubt([trainSkill("t", "skill.alpha")]),
        sure([
          choose("pick", "ITEM"),
          {
            ...grantPicks("one", "pick", { separate: true }),
            when: isTrained("alpha"),
          },
          grantPicks("two", "pick", { separate: true }),
        ]),
      ],
      {
        background: [DOUBT, SURE],
        choices: [{ slot: "feat.sure/pick", level: 1, picks: ["item.orb"] }],
      },
    );
    expect(w.marks("item.orb")).toEqual([true, false]);
    expect(viasOf(secondOf(w), "item.orb")).toEqual([
      viasOf(w.first, "item.orb")[1],
    ]);
  });

  it("[BUILD-045] two grants merged with one stand apart when the second walk makes both", () => {
    const x = grantFixed("x", "feat.x");
    const p = grantFixed("p", "feat.p");
    const q = grantFixed("q", "feat.q");
    const alpha = { when: isTrained("alpha") };
    const w = run(
      [
        skill("alpha", "ATTRIBUTE_WISDOM"),
        doubt([trainSkill("t", "skill.alpha"), x]),
        sure([p, q]),
        feat("feat.x", "GENERAL", { repeatable: true }, [
          { ...p, ...alpha },
          { ...q, ...alpha },
        ]),
        feat("feat.p", "GENERAL", {}, [x]),
        feat("feat.q", "GENERAL", {}, [x]),
      ],
      { background: [DOUBT, SURE] },
    );
    expect(instancesOf(w.first, "feat.x")).toHaveLength(1);
    const names = instancesOf(secondOf(w), "feat.x").map((i) => i.name);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(w.marks("feat.x")).toEqual([false]);
  });

  it("[BUILD-045] copies that differ by picks of the first walk stay two in the second", () => {
    const form = (id: string) => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      when: isTrained("alpha"),
      choiceSet: {
        id,
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "glove", label: "Glove", trait: { name: "free-hand" } },
            { id: "blade", label: "Blade", trait: { name: "analog" } },
          ],
        },
      },
    });
    const gun = (traitsChoice: string) =>
      grantFixed(`gun-${traitsChoice}`, "item.gun", {
        weaponConfig: { traitsChoice },
      });
    const w = run(
      [
        skill("alpha", "ATTRIBUTE_WISDOM"),
        item("gun", { weapon: { category: "WEAPON_CATEGORY_SIMPLE" } }),
        doubt([trainSkill("t", "skill.alpha")]),
        sure([form("one"), form("two"), gun("one"), gun("two")]),
      ],
      {
        background: [DOUBT, SURE],
        choices: [
          { slot: "feat.sure/one", level: 1, picks: [{ option: "glove" }] },
          { slot: "feat.sure/two", level: 1, picks: [{ option: "blade" }] },
        ],
      },
    );
    expect(addressesOf(w.first)).toHaveLength(2);
    expect(secondOf(w).state.choicePicks.has("feat.sure/one@1")).toBe(false);
    expect(addressesOf(secondOf(w))).toEqual(addressesOf(w.first));
    expect(w.marks("item.gun")).toEqual([false, false]);
  });

  it("[BUILD-045] a count or budget that counts the picks of another choice shrinks with them", () => {
    const names = ["a", "b", "c", "d"];
    const counted = { ref: { kind: "REF_KIND_CHOICE", choiceId: "source" } };
    const many = (id: string, count: JsonObject): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      choiceSet: { id, count, filter: { kind: "ENTITY_KIND_ITEM" } },
    });
    const w = run(
      [
        item("rare", {}, UNCOMMON),
        item("odd", {}, UNCOMMON),
        ...names.map((n) => item(n)),
        sure([
          many("source", { constant: 4 }),
          many("counted", counted),
          {
            id: "traits",
            activation: "ACTIVATION_PASSIVE",
            choiceSet: {
              id: "traits",
              budget: counted,
              optionList: {
                options: [
                  { id: "keen", label: "Keen" },
                  { id: "reach", label: "Reach", cost: 2 },
                  { id: "heavy", label: "Heavy" },
                ],
              },
            },
          },
        ]),
      ],
      {
        background: [SURE],
        choices: [
          {
            slot: "feat.sure/source",
            level: 1,
            picks: ["item.rare", "item.a", "item.odd", "item.b"],
          },
          {
            slot: "feat.sure/counted",
            level: 1,
            picks: names.map((n) => `item.${n}`),
          },
          {
            slot: "feat.sure/traits",
            level: 1,
            picks: [
              { option: "keen" },
              { option: "reach" },
              { option: "heavy" },
            ],
          },
        ],
      },
    );
    const picksOf = (r: GraphRun, id: string) =>
      r.state.choicePicks.get(`feat.sure/${id}@1`);
    expect(picksOf(w.first, "counted")).toHaveLength(4);
    expect(picksOf(w.first, "traits")).toHaveLength(3);
    const second = secondOf(w);
    expect(picksOf(second, "source")).toEqual(["item.a", "item.b"]);
    expect(picksOf(second, "counted")).toEqual(["item.a", "item.b"]);
    expect(picksOf(second, "traits")).toEqual([{ option: "keen" }]);
  });

  /** A gift feat that grants what its choice of `kind` picks, by a grant whose preset makes that pick. */
  const giving = (kind: string) =>
    feat("feat.gift", "GENERAL", {}, [
      choose("pick", kind),
      grantPicks("give", "pick"),
    ]);
  const presetGift = (picked?: string) =>
    grantFixed(
      "gift",
      "feat.gift",
      picked === undefined
        ? {}
        : {
            presets: [
              { choiceId: "pick", picks: { picks: [{ entityId: picked }] } },
            ],
          },
    );

  it("[BUILD-045] a pick of an unverified grant's preset doesn't fill the slot of a grant without that preset", () => {
    for (const other of [undefined, "item.b"]) {
      const w = run(
        [
          item("a"),
          item("b"),
          doubt([presetGift("item.a")]),
          sure([presetGift(other)]),
          giving("ITEM"),
        ],
        { background: [DOUBT, SURE] },
      );
      expect(w.marks("item.a")).toEqual([true]);
      expect(w.marks("feat.gift")).toEqual([false]);
      expect(has(secondOf(w), "item.a")).toBe(false);
      expect(has(secondOf(w), "item.b")).toBe(other !== undefined);
    }
  });

  it("[BUILD-045] [BUILD-058] a preset pick new to the second walk needs a permanent prerequisite", () => {
    const base = grantFixed("base", "feat.base");
    for (const [grant, stands] of [
      [temporarily(base), false],
      [base, true],
    ] as const) {
      const w = run(
        [
          feat("feat.base", "GENERAL"),
          feat("feat.first", "GENERAL"),
          feat("feat.needy", "GENERAL", {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.base" },
            },
          }),
          doubt([presetGift("feat.first")]),
          sure([presetGift("feat.needy")]),
          giving("FEAT"),
        ],
        { background: [grant, DOUBT, SURE] },
      );
      expect(has(w.first, "feat.needy")).toBe(false);
      expect(has(secondOf(w), "feat.needy")).toBe(stands);
    }
  });

  it("[BUILD-045] a preset pick new to the second walk is left out when uncommon or without its prerequisite", () => {
    for (const [kind, id, stands] of [
      ["ITEM", "item.rare", false],
      ["ITEM", "item.b", true],
      ["FEAT", "feat.fails", false],
      ["FEAT", "feat.text", false],
      ["FEAT", "feat.fine", true],
    ] as const) {
      const w = run(
        [
          item("a"),
          item("b"),
          item("rare", {}, UNCOMMON),
          feat("feat.first", "GENERAL"),
          feat("feat.fails", "GENERAL", FAILS),
          feat("feat.text", "GENERAL", TEXT_ONLY),
          feat("feat.fine", "GENERAL"),
          doubt([presetGift(kind === "ITEM" ? "item.a" : "feat.first")]),
          sure([presetGift(id)]),
          giving(kind),
        ],
        { background: [DOUBT, SURE] },
      );
      expect(has(w.first, id)).toBe(false);
      expect(has(secondOf(w), id)).toBe(stands);
    }
  });

  it("[BUILD-045] a preset pick that the first walk drops or leaves unverified stays out of the second", () => {
    for (const [prerequisite, marks] of [
      [FAILS, []],
      [TEXT_ONLY, [true]],
    ] as const) {
      const w = run(
        [
          feat("feat.stray", "GENERAL", prerequisite),
          doubt(),
          sure([presetGift("feat.stray")]),
          giving("FEAT"),
        ],
        { background: [DOUBT, SURE] },
      );
      expect(w.marks("feat.stray")).toEqual(marks);
      expect(has(secondOf(w), "feat.stray")).toBe(false);
    }
  });

  it("[BUILD-045] the second walk takes the stored divine skill that applies, not a refused one before it", () => {
    const w = run(
      [
        ...["alpha", "beta", "gamma"].map((n) => skill(n, "ATTRIBUTE_WISDOM")),
        entity("deity.two", {
          deity: { divineSkillIds: ["skill.alpha", "skill.beta"] },
        }),
        doubt(),
      ],
      {
        background: [
          DOUBT,
          {
            id: "divine",
            activation: "ACTIVATION_PASSIVE",
            grantProficiency: {
              selector: { target: "SELECTOR_TARGET_SKILL" },
              deityDivineSkill: true,
              rank: "PROFICIENCY_RANK_TRAINED",
              onRedundant: "ON_REDUNDANT_NONE",
            },
          },
        ],
        choices: [
          { slot: "character/deity", level: 1, picks: ["deity.two"] },
          {
            slot: "character/divine-skill",
            level: 1,
            picks: ["skill.gamma", "skill.alpha"],
          },
        ],
      },
    );
    for (const r of [w.first, secondOf(w)]) {
      expect(trained(r, "gamma")).toBe(false);
      expect(trained(r, "alpha")).toBe(true);
    }
  });

  it("[BUILD-045] an unverified pick leaves its slot, and a refused pick before it moves no name", () => {
    const w = run(
      [
        item("orb"),
        doubt(),
        feat("feat.fine", "GENERAL"),
        sure([
          {
            ...choose("pick", "FEAT"),
            choiceSet: {
              id: "pick",
              count: { constant: 3 },
              filter: { kind: "ENTITY_KIND_FEAT" },
            },
          },
          grantPicks("give", "pick"),
        ]),
      ],
      {
        background: [SURE],
        choices: [
          {
            slot: "feat.sure/pick",
            level: 1,
            picks: ["item.orb", "feat.doubt", "feat.fine"],
          },
        ],
      },
    );
    expect(w.first.state.choicePicks.get("feat.sure/pick@1")).toEqual([
      "feat.doubt",
      "feat.fine",
    ]);
    expect(w.marks("feat.doubt")).toEqual([true]);
    expect(w.marks("feat.fine")).toEqual([false]);
    expect(secondOf(w).state.choicePicks.get("feat.sure/pick@1")).toEqual([
      "feat.fine",
    ]);
  });

  it("[BUILD-045] two instances of a class feature give an unverified feat twice, and both are left out", () => {
    const w = run(
      [
        sure([
          grantFixed("one", "class-feature.twin"),
          grantFixed("two", "class-feature.twin"),
        ]),
        entity("class-feature.twin", {
          classFeature: { classId: "class.fixture", level: 1 },
          effects: [DOUBT],
        }),
        feat("feat.doubt", "GENERAL", { repeatable: true, ...TEXT_ONLY }),
      ],
      { background: [SURE] },
    );
    expect(w.marks("class-feature.twin")).toEqual([false, false]);
    expect(w.marks("feat.doubt")).toEqual([true, true]);
  });

  const inA = grantFixed("a", "feat.a");
  const gaveA = grantFixed("c", "feat.c");
  const ALPHA = skill("alpha", "ATTRIBUTE_WISDOM");
  const trainAlpha = trainSkill("t", "skill.alpha");

  it("[BUILD-045] what only the second walk grants is judged on the final state of the first", () => {
    for (const [prerequisite, doubtGives, stands] of [
      [FAILS, false, false],
      [TEXT_ONLY, false, false],
      [TEXT_ONLY, true, false],
      [{}, false, true],
    ] as const) {
      const w = run(
        [
          ALPHA,
          doubt([inA, ...(doubtGives ? [gaveA] : [])]),
          sure([grantFixed("b", "feat.b")]),
          feat("feat.a", "GENERAL", {}, [], LINEAGE),
          feat("feat.b", "GENERAL", {}, [gaveA], LINEAGE),
          feat("feat.c", "GENERAL", prerequisite, [trainAlpha]),
        ],
        { background: [DOUBT, SURE] },
      );
      expect(has(secondOf(w), "feat.b")).toBe(true);
      expect(has(secondOf(w), "feat.c")).toBe(stands);
      expect(trained(secondOf(w), "alpha")).toBe(stands);
    }
  });

  it("[BUILD-045] a grant whose condition opens only without the unverified feat is judged too", () => {
    const opens = { ...gaveA, when: without("feat.doubt") };
    for (const [prerequisite, stands] of [
      [FAILS, false],
      [TEXT_ONLY, false],
      [{}, true],
    ] as const) {
      inBothOrders([DOUBT, SURE], (background, reversed) => {
        const w = run(
          [
            ALPHA,
            doubt(),
            sure([opens]),
            feat("feat.c", "GENERAL", prerequisite, [
              grantFixed("d", "feat.d"),
            ]),
            feat("feat.d", "GENERAL", {}, [trainAlpha]),
          ],
          { background },
        );
        if (!reversed) expect(has(w.first, "feat.c")).toBe(false);
        expect(has(secondOf(w), "feat.c")).toBe(stands);
        expect(trained(secondOf(w), "alpha")).toBe(stands);
      });
    }
  });

  it("[BUILD-045] a grant that only the second walk makes stands as the first walk's one instance of its entity", () => {
    const orb = grantFixed("o", "item.orb");
    for (const [name, lineages, sureGrants] of [
      ["a condition", {}, [{ ...gaveA, when: without("feat.doubt") }]],
      ["a refused lineage feat", LINEAGE, [gaveA]],
    ] as const) {
      const marks = [
        [DOUBT, grantFixed("plain", "feat.c"), SURE],
        [DOUBT, SURE, grantFixed("plain", "feat.c")],
        [grantFixed("plain", "feat.c"), DOUBT, SURE],
        [DOUBT, SURE],
      ].map((background) => {
        const w = run(
          [
            ALPHA,
            item("orb"),
            feat("feat.c", "GENERAL", {}, [trainAlpha, orb]),
            feat("feat.doubt", "GENERAL", TEXT_ONLY, [gaveA], lineages),
            feat("feat.sure", "GENERAL", {}, [...sureGrants], lineages),
          ],
          { background },
        );
        const second = secondOf(w);
        expect(addressesOf(second), name).toEqual(["granted:item.orb"]);
        expect(trained(second, "alpha"), name).toBe(true);
        expect(viasOf(second, "feat.c"), name).toEqual(
          viasOf(w.first, "feat.c"),
        );
        return [w.marks("feat.c"), w.marks("item.orb")];
      });
      for (const mark of marks) expect(mark, name).toEqual([[false], [false]]);
    }
  });

  it("[BUILD-045] a grant that only the second walk makes stands as the first walk's one copy of its item", () => {
    const orb = grantFixed("orb", "item.orb");
    inBothOrders([DOUBT, SURE], (background) => {
      const w = run(
        [
          item("orb"),
          doubt([orb]),
          sure([{ ...orb, when: without("feat.doubt") }]),
        ],
        {
          background,
        },
      );
      expect(w.marks("item.orb")).toEqual([false]);
      expect(addressesOf(secondOf(w))).toEqual(["granted:item.orb"]);
    });
  });

  it("[BUILD-045] a grant is its source: what never merges stays unverified when only the second walk grants it from elsewhere", () => {
    for (const [id, gift] of [
      ["feat.gift", grantFixed("gift", "feat.gift")],
      ["item.orb", grantFixed("gift", "item.orb", { separate: true })],
    ] as const) {
      const w = run(
        [
          doubt([gift]),
          sure([{ ...gift, when: without("feat.doubt") }]),
          feat("feat.gift", "GENERAL", { repeatable: true }),
          item("orb"),
        ],
        { background: [DOUBT, SURE] },
      );
      expect(w.marks(id), id).toEqual([true]);
      expect(instancesOf(secondOf(w), id), id).toHaveLength(1);
      expect(unstable(w.first, secondOf(w)), id).toEqual([]);
    }
  });

  it("[BUILD-045] a grant cycle brings no unverified feat back", () => {
    inBothOrders([DOUBT, SURE], (background) => {
      for (const prerequisite of [TEXT_ONLY, FAILS]) {
        const gift = grantFixed("gift", "feat.gift");
        const w = run(
          [
            ALPHA,
            feat("feat.doubt", "GENERAL", prerequisite, [trainAlpha, gift]),
            sure([gift]),
            feat("feat.other", "GENERAL", TEXT_ONLY),
            feat("feat.gift", "GENERAL", {}, [DOUBT]),
          ],
          { background: [...background, grantFixed("other", "feat.other")] },
        );
        expect(has(secondOf(w), "feat.doubt")).toBe(false);
        expect(trained(secondOf(w), "alpha")).toBe(false);
        expect(w.marks("feat.gift")).toEqual([false]);
      }
    });
  });

  it("[BUILD-045] a pick through its own feat's grants brings no unverified feat back", () => {
    for (const prerequisite of [TEXT_ONLY, FAILS]) {
      const gift = grantFixed("gift", "feat.gift");
      const w = run(
        [
          feat("feat.doubt", "GENERAL", { ...prerequisite, repeatable: true }, [
            gift,
          ]),
          feat("feat.other", "GENERAL", TEXT_ONLY),
          sure([gift]),
          feat("feat.gift", "GENERAL", {}, [
            choose("pick", "FEAT"),
            grantPicks("give", "pick"),
          ]),
        ],
        {
          background: [
            DOUBT,
            grantFixed("other", "feat.other"),
            choose("two", "FEAT"),
            grantPicks("give", "two"),
          ],
          choices: [
            { slot: "background.fixture/two", level: 1, picks: ["feat.sure"] },
            { slot: "feat.gift/pick", level: 1, picks: ["feat.doubt"] },
          ],
        },
      );
      expect(w.marks("feat.gift")).toEqual([false]);
      expect(has(secondOf(w), "feat.doubt")).toBe(false);
    }
  });

  it("[BUILD-045] a merged grant whose non-monotone prerequisite fails stands, as a feat granted once does", () => {
    const not = (p: JsonObject): JsonObject => ({ not: p });
    for (const [prerequisites, marks] of [
      [not(isTrained("alpha")), [false]],
      [without("class.fixture"), [false]],
      [not(UNSETTLED), [true]],
    ] as const)
      inBothOrders([DOUBT, SURE], (background) => {
        const w = run(
          [
            ALPHA,
            doubt([inA]),
            sure([inA]),
            feat("feat.a", "GENERAL", { prerequisites }, [trainAlpha]),
          ],
          { background },
        );
        expect(w.first.merged.size).toBe(1);
        expect(w.marks("feat.a")).toEqual(marks);
      });
  });

  it("[BUILD-045] the marks of a feat that two picks grant don't depend on the order of the picks", () => {
    for (const prerequisites of [
      { not: isTrained("alpha") },
      without("class.fixture"),
    ])
      for (const picks of [
        ["feat.doubt", "feat.sure"],
        ["feat.sure", "feat.doubt"],
      ]) {
        const two = choose("two", "FEAT");
        const w = run(
          [
            ALPHA,
            doubt([inA]),
            sure([inA]),
            feat("feat.a", "GENERAL", { prerequisites }, [trainAlpha]),
          ],
          {
            background: [
              {
                ...two,
                choiceSet: {
                  ...(two["choiceSet"] as JsonObject),
                  count: { constant: 2 },
                },
              },
              grantPicks("give", "two"),
            ],
            choices: [{ slot: "background.fixture/two", level: 1, picks }],
          },
        );
        expect(w.marks("feat.doubt")).toEqual([true]);
        expect(w.marks("feat.a")).toEqual([false]);
      }
  });

  it("[BUILD-045] a new grant whose non-monotone prerequisite fails stands, one that can't be settled doesn't", () => {
    for (const [prerequisites, stands] of [
      [without("class.fixture"), true],
      [{ not: UNSETTLED }, false],
    ] as const) {
      const w = run(
        [
          doubt([inA]),
          sure([grantFixed("b", "feat.b")]),
          feat("feat.a", "GENERAL", {}, [], LINEAGE),
          feat("feat.b", "GENERAL", { prerequisites }, [gaveA], LINEAGE),
          feat("feat.c", "GENERAL", { prerequisites }),
        ],
        { background: [DOUBT, SURE] },
      );
      expect(has(secondOf(w), "feat.b")).toBe(stands);
      expect(has(secondOf(w), "feat.c")).toBe(stands);
    }
  });

  it("[BUILD-045] a check on the final state sees what the feat itself gives", () => {
    const free = grantFixed("a", "feat.a", { ignorePrerequisites: true });
    inBothOrders([DOUBT, SURE], (background) => {
      const w = run(
        [
          ALPHA,
          doubt([free]),
          sure([inA]),
          feat("feat.a", "GENERAL", { prerequisites: isTrained("alpha") }, [
            trainAlpha,
          ]),
        ],
        { background },
      );
      expect(w.marks("feat.a")).toEqual([false]);
    });
  });

  it("[BUILD-045] a preset pick that the first walk drops stays out, though the final state meets its prerequisite", () => {
    const free = grantFixed("free", "feat.a", { ignorePrerequisites: true });
    inBothOrders([SURE, free], (background) => {
      const w = run(
        [
          ALPHA,
          doubt(),
          sure([presetGift("feat.a")]),
          giving("FEAT"),
          feat(
            "feat.a",
            "GENERAL",
            { prerequisites: isTrained("alpha"), repeatable: true },
            [trainAlpha],
          ),
        ],
        { background: [DOUBT, ...background] },
      );
      expect(instancesOf(w.first, "feat.a")).toHaveLength(1);
      expect(instancesOf(secondOf(w), "feat.a")).toHaveLength(1);
      expect(w.marks("feat.a")).toEqual([false]);
    });
  });

  it("[BUILD-045] a preset that lists one entity twice gives both picks their own names", () => {
    const list = (...ids: string[]) =>
      grantFixed("gift", "feat.gift", {
        presets: [
          {
            choiceId: "pick",
            picks: { picks: ids.map((entityId) => ({ entityId })) },
          },
        ],
      });
    const pick = choose("pick", "ITEM");
    const gift = feat("feat.gift", "GENERAL", {}, [
      {
        ...pick,
        choiceSet: {
          ...(pick["choiceSet"] as JsonObject),
          count: { constant: 3 },
        },
      },
      grantPicks("give", "pick", { separate: true }),
    ]);
    const twice = run([item("orb"), doubt(), gift], {
      background: [DOUBT, list("item.orb", "item.orb")],
    });
    expect(twice.marks("item.orb")).toEqual([false, false]);
    inBothOrders([DOUBT, SURE], (background) => {
      const w = run(
        [
          item("orb"),
          doubt([list("item.orb", "item.orb")]),
          sure([list("item.orb", "item.orb", "item.orb")]),
          gift,
        ],
        { background },
      );
      expect(instancesOf(secondOf(w), "item.orb")).toHaveLength(3);
      expect(w.marks("item.orb").every((mark) => mark === false)).toBe(true);
    });
  });

  it("[BUILD-045] a pick that only the second walk's preset gives takes no address of an unverified grant", () => {
    const list = (...ids: string[]) =>
      grantFixed("gift", "feat.gift", {
        presets: [
          {
            choiceId: "pick",
            picks: { picks: ids.map((entityId) => ({ entityId })) },
          },
        ],
      });
    inBothOrders([DOUBT, SURE], (background) => {
      const w = run(
        [
          doubt([list("feat.other", "feat.between")]),
          feat("feat.other", "GENERAL", TEXT_ONLY, [
            grantFixed("extra", "feat.extra"),
          ]),
          feat("feat.extra", "GENERAL"),
          feat("feat.between", "GENERAL", TEXT_ONLY, [SURE]),
          sure([list("feat.extra")]),
          feat("feat.gift", "GENERAL", { repeatable: true }, [
            {
              ...choose("pick", "FEAT"),
              choiceSet: {
                ...(choose("pick", "FEAT")["choiceSet"] as JsonObject),
                count: { constant: 2 },
              },
            },
            grantPicks("give", "pick"),
          ]),
        ],
        { background },
      );
      const second = secondOf(w);
      expect(instancesOf(second, "feat.extra")).toHaveLength(1);
      expect(unstable(w.first, second)).toEqual([]);
    });
  });

  it("[BUILD-045] with an uncommon patron left out no other deity becomes the patron", () => {
    const deity = (id: string, skillId: string, top: JsonObject = {}) =>
      entity(id, { deity: { divineSkillIds: [skillId] }, ...top });
    for (const patron of ["deity.rare", "deity.plain", undefined])
      for (const picks of [
        ["deity.rare", "deity.plain"],
        ["deity.plain", "deity.rare"],
      ]) {
        const w = run(
          [
            ALPHA,
            skill("beta", "ATTRIBUTE_WISDOM"),
            deity("deity.rare", "skill.alpha", UNCOMMON),
            deity("deity.plain", "skill.beta"),
          ],
          {
            background: [
              {
                id: "divine",
                activation: "ACTIVATION_PASSIVE",
                grantProficiency: {
                  selector: { target: "SELECTOR_TARGET_SKILL" },
                  deityDivineSkill: true,
                  rank: "PROFICIENCY_RANK_TRAINED",
                  onRedundant: "ON_REDUNDANT_NONE",
                },
              },
            ],
            choices: [
              { slot: "character/deity", level: 1, picks },
              ...(patron === undefined
                ? []
                : [
                    {
                      slot: "character/patron-deity",
                      level: 1,
                      picks: [patron],
                    },
                  ]),
            ],
          },
        );
        const second = secondOf(w);
        expect(trained(w.first, "alpha")).toBe(patron === "deity.rare");
        expect(worship(second.state).patron?.id).toBe(
          patron === "deity.plain" ? patron : undefined,
        );
        expect(trained(second, "alpha")).toBe(false);
        expect(trained(second, "beta")).toBe(patron === "deity.plain");
        expect(second.state.granted.has("deity.plain")).toBe(true);
        expect(second.state.granted.has("deity.rare")).toBe(false);
      }
  });

  it("[BUILD-045] a pick of an uncommon item of the inventory is left out, with the training that mirrors its rank", () => {
    for (const [top, second] of [
      [UNCOMMON, false],
      [{}, undefined],
    ] as const) {
      const w = run([ALPHA, item("rare", MARTIAL_WEAPON, top)], {
        inventory: [entry("rare-1")],
        background: [
          choose("which", "ITEM", { owned: true }),
          {
            id: "rank",
            activation: "ACTIVATION_PASSIVE",
            grantProficiency: {
              selector: {
                target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
                weapon: { categories: ["WEAPON_CATEGORY_MARTIAL"] },
              },
              rank: "PROFICIENCY_RANK_TRAINED",
              onRedundant: "ON_REDUNDANT_NONE",
            },
          },
          {
            id: "mirror",
            activation: "ACTIVATION_PASSIVE",
            mirrorProficiency: {
              from: {
                target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
                weapon: { fromChoice: "which" },
              },
              to: { target: "SELECTOR_TARGET_SKILL", key: "skill.alpha" },
            },
          },
        ],
        choices: [
          {
            slot: "background.fixture/which",
            level: 1,
            picks: [{ owned: "rare-1" }],
          },
        ],
      });
      const slot = "background.fixture/which@1";
      expect(w.first.state.choicePicks.get(slot)).toEqual([
        { owned: "rare-1" },
      ]);
      expect(trainingsOf(w.first.state, "skill.alpha")).toHaveLength(1);
      if (second === undefined) expect(w.second).toBeUndefined();
      else {
        expect(secondOf(w).state.choicePicks.get(slot)).toEqual([]);
        expect(trainingsOf(secondOf(w).state, "skill.alpha")).toHaveLength(0);
      }
    }
  });

  it("[BUILD-045] grants in a loop end, and what a verified feat also reaches in the loop is verified", () => {
    const w = run(
      [
        doubt([grantFixed("x", "feat.x")]),
        sure([grantFixed("y", "feat.y")]),
        feat("feat.x", "GENERAL", {}, [grantFixed("y", "feat.y")]),
        feat("feat.y", "GENERAL", {}, [grantFixed("x", "feat.x")]),
      ],
      { background: [DOUBT, SURE] },
    );
    expect(w.marks("feat.x")).toEqual([false]);
    expect(w.marks("feat.y")).toEqual([false]);
    expect(w.marks("feat.doubt")).toEqual([true]);
    expect(secondOf(w).instances.filter((i) => i.name === "")).toEqual([]);
  });

  /** A grant of a feat with a choice `pick`, which a preset fills with `picks`. */
  const picking = (id: string, to: string, picks: string[]) =>
    grantFixed(id, to, {
      presets: [
        {
          choiceId: "pick",
          picks: { picks: picks.map((entityId) => ({ entityId })) },
        },
      ],
    });
  /** A feat that grants up to three picks of its choice `pick`, as `how` says. */
  const chooser = (id: string, how: JsonObject = {}) =>
    feat(id, "GENERAL", {}, [
      {
        id: "pick",
        activation: "ACTIVATION_PASSIVE",
        choiceSet: {
          id: "pick",
          count: { constant: 3 },
          filter: { kind: "ENTITY_KIND_FEAT" },
        },
      },
      grantPicks("give", "pick", how),
    ]);

  it("[BUILD-045] of two lineage feats that a grant clashes with, it gives way to the one that goes before the other", () => {
    // `e` is granted again by the background, and that grant leads to `a`, which must not take the place of `e`.
    const w = run(
      [
        chooser("feat.gift"),
        chooser("feat.once"),
        feat("feat.a", "GENERAL", {}, [], LINEAGE),
        feat("feat.b", "GENERAL", {}, [grantFixed("c", "feat.c")], UNCOMMON),
        feat("feat.c", "GENERAL", {}, [], LINEAGE),
        feat("feat.d", "GENERAL", {}, [grantFixed("a", "feat.a")]),
        feat(
          "feat.e",
          "GENERAL",
          {},
          [picking("once", "feat.once", ["feat.a"])],
          LINEAGE,
        ),
      ],
      {
        background: [
          picking("gift", "feat.gift", ["feat.b"]),
          grantFixed("e", "feat.e"),
          picking("once", "feat.once", ["feat.e"]),
          choose("two", "FEAT"),
          grantPicks("give", "two"),
        ],
        choices: [
          { slot: "background.fixture/two", level: 1, picks: ["feat.d"] },
        ],
      },
    );
    expect(w.marks("feat.b")).toEqual([true]);
    expect(w.marks("feat.c")).toEqual([true]);
    expect(w.marks("feat.e")).toEqual([false]);
  });

  describe("a pick that only the second walk has, above a fixed grant of its feat", () => {
    /**
     * `feat.outer` grants `feat.inner` by `inners`, and `feat.inner` grants `feat.outer` and `gives`. In the first walk
     * `feat.once` stands through `feat.doubt`, without the preset that picks `feat.inner`.
     */
    const loop = (
      inners: readonly string[],
      gives: readonly JsonObject[] = [],
      how: Play = {},
      orb: JsonObject = {},
    ): Walks =>
      run(
        [
          doubt([grantFixed("once", "feat.once")]),
          chooser("feat.once"),
          feat(
            "feat.outer",
            "GENERAL",
            {},
            inners.map((id) => grantFixed(id, "feat.inner")),
          ),
          feat("feat.inner", "GENERAL", { repeatable: inners.length > 1 }, [
            ...gives,
            grantFixed("outer", "feat.outer"),
          ]),
          feat("feat.gift", "GENERAL", { repeatable: true }, [
            grantFixed("last", "feat.last"),
          ]),
          feat("feat.last", "GENERAL", { repeatable: true }),
          item("orb", { builtIn: [{ id: "lamp", itemId: "item.lamp" }] }, orb),
          item("lamp"),
        ],
        {
          ...how,
          background: [
            DOUBT,
            picking("once", "feat.once", ["feat.inner"]),
            grantFixed("outer", "feat.outer"),
          ],
        },
      );

    it("[BUILD-045] the fixed grant isn't unverified, nor is what it grants", () => {
      const w = loop(
        ["inner"],
        [
          grantFixed("gift", "feat.gift"),
          grantFixed("orb", "item.orb", { separate: true }),
        ],
      );
      expect(viasOf(w.first, "feat.inner")).toEqual([undefined]);
      expect(viasOf(secondOf(w), "feat.inner")).toEqual([
        expect.stringContaining("feat.once/pick"),
      ]);
      expect(w.marks("feat.doubt")).toEqual([true]);
      expect(w.marks("feat.outer")).toEqual([false]);
      expect(w.marks("feat.inner")).toEqual([false]);
      expect(w.marks("feat.gift")).toEqual([false]);
      expect(w.marks("feat.last")).toEqual([false]);
      expect(w.marks("item.orb")).toEqual([false]);
    });

    const ORB = grantFixed("orb", "item.orb", { separate: true });

    it("[BUILD-033] [BUILD-045] an item that the fixed grant gives isn't unverified, nor is what is built into it", () => {
      const w = loop(["inner"], [ORB]);
      expect(addressesOf(secondOf(w))).toEqual([
        expect.stringContaining("granted:item.orb@"),
      ]);
      expect(w.itemMarks).toEqual({
        "granted:item.orb": false,
        "granted:item.orb+lamp": false,
      });
    });

    it("[BUILD-033] [BUILD-045] such an item is unverified when the second build has it otherwise", () => {
      const upgraded = loop(["inner"], [ORB], {
        grantedGear: [{ of: "granted:item.orb", grade: "tactical" }],
      });
      expect(upgraded.itemMarks["granted:item.orb"]).toBe(true);
      expect(upgraded.itemMarks["granted:item.orb+lamp"]).toBe(true);

      const part = loop(["inner"], [ORB], {
        grantedGear: [{ of: "granted:item.orb+lamp", grade: "tactical" }],
      });
      expect(part.itemMarks).toEqual({
        "granted:item.orb": false,
        "granted:item.orb+lamp": true,
      });

      const picked = loop(
        ["inner"],
        [ORB],
        {
          choices: [{ slot: "item.orb/own", level: 1, picks: ["feat.gift"] }],
        },
        { effects: [choose("own", "FEAT")] },
      );
      expect(picked.itemMarks["granted:item.orb"]).toBe(true);
    });

    it.each<{
      field: string;
      choice: JsonObject;
      /** What `feat.inner` picks in the first build. */
      pick: string | { option: string };
      same: JsonObject;
      other: JsonObject;
    }>([
      {
        field: "damageTypeChoice",
        choice: choose("config", "DAMAGE_TYPE"),
        pick: COLD,
        same: { entityId: COLD },
        other: { entityId: FIRE },
      },
      {
        field: "groupChoice",
        choice: choose("config", "WEAPON_GROUP"),
        pick: "weapon-group.axe",
        same: { entityId: "weapon-group.axe" },
        other: { entityId: "weapon-group.beam" },
      },
      {
        field: "traitsChoice",
        choice: {
          id: "config",
          activation: "ACTIVATION_PASSIVE",
          choiceSet: {
            id: "config",
            count: { constant: 1 },
            optionList: {
              options: [
                { id: "long", label: "Long", trait: { name: "reach" } },
                { id: "light", label: "Light", trait: { name: "agile" } },
              ],
            },
          },
        },
        pick: { option: "long" },
        same: { option: "long" },
        other: { option: "light" },
      },
    ])(
      "[BUILD-033] such a weapon is unverified when what its grantor picked for its $field differs",
      ({ field, choice, pick, same, other }) => {
        /** `picks` are those of the grantor below a pick of `feat.once`. */
        const config = (picks: readonly JsonObject[]) =>
          run(
            [
              claw("orb"),
              entity(FIRE, { damageType: {} }),
              entity(COLD, { damageType: {} }),
              entity("weapon-group.axe", { weaponGroup: {} }),
              entity("weapon-group.beam", { weaponGroup: {} }),
              doubt([grantFixed("once", "feat.once")]),
              chooser(
                "feat.once",
                picks.length === 0
                  ? {}
                  : {
                      presets: [
                        { choiceId: "config", picks: { picks: [...picks] } },
                      ],
                    },
              ),
              feat("feat.outer", "GENERAL", {}, [
                grantFixed("inner", "feat.inner"),
              ]),
              feat("feat.inner", "GENERAL", {}, [
                choice,
                grantFixed("orb", "item.orb", {
                  separate: true,
                  weaponConfig: { [field]: "config" },
                }),
                grantFixed("outer", "feat.outer"),
              ]),
            ],
            {
              background: [
                DOUBT,
                picking("once", "feat.once", ["feat.inner"]),
                grantFixed("outer", "feat.outer"),
              ],
              choices: [{ slot: "feat.inner/config", level: 1, picks: [pick] }],
            },
          );
        for (const [name, picks, unverified] of [
          ["no pick", [], true],
          ["another pick", [other], true],
          ["the same pick", [same], false],
        ] as const) {
          const w = config(picks);
          expect(w.marks("item.orb"), name).toEqual([false]);
          expect(w.itemMarks, name).toEqual({ "granted:item.orb": unverified });
        }
      },
    );

    it("[BUILD-033] a known limit: the Strikes, area attacks and Bulk line of such an item stay unverified", () => {
      const weapon = claw("orb", { range: 60 }, { body: { bulk: bulk(1) } });
      const w = loop(
        ["inner"],
        [ORB],
        {},
        {
          item: weapon["item"] as JsonObject,
          traits: [{ name: "automatic" }],
        },
      );
      expect(w.itemMarks).toEqual({ "granted:item.orb": false });
      const ofOrb = (list: readonly { item: string; unverified: boolean }[]) =>
        list.flatMap((l) =>
          l.item === "granted:item.orb" ? [l.unverified] : [],
        );
      expect(ofOrb(w.sheet.strikes)).toEqual([true]);
      expect(ofOrb(w.sheet.areaAttacks)).toEqual([true]);
      expect(
        w.sheet.bulk.lines.filter((l) => l.item === "granted:item.orb"),
      ).toEqual([expect.objectContaining({ bulk: 1, unverified: true })]);
      expect(w.sheet.bulk).toMatchObject({ carried: 1, unverified: false });
    });

    it("[BUILD-033] a known limit: a problem of such an item stays unverified", () => {
      const w = loop(
        ["inner"],
        [ORB, grantFixed("second", "item.orb", { separate: true })],
        {},
        { item: { armor: { category: "ARMOR_CATEGORY_LIGHT" } } },
      );
      expect(Object.values(w.itemMarks)).toEqual([false, false]);
      expect(w.problems.filter((p) => p.kind === "two-armors")).toEqual([
        expect.objectContaining({ unverified: true }),
      ]);
    });

    it.each<[string, Play]>([
      [
        "a grantedGear entry",
        { grantedGear: [{ of: "granted:item.orb", state: "worn" }] },
      ],
      [
        "a stored pick",
        { choices: [{ slot: "item.orb/own", level: 1, picks: ["feat.gift"] }] },
      ],
      [
        "an item placed in it",
        {
          inventory: [entry("lamp-1", { in: "granted:item.orb" })],
        },
      ],
    ])(
      "[BUILD-033] [BUILD-049] a known limit: such an item is unverified through %s, but not the modifier it gives",
      (_, how) => {
        const w = loop(["inner"], [ORB], how, {
          item: {
            slots: [
              {
                id: "main",
                kind: "SLOT_KIND_STORAGE",
                capacityBulk: bulk(4),
              },
            ],
          },
          effects: [choose("own", "FEAT"), modifier("keen", "PERCEPTION", 2)],
        });
        expect(w.itemMarks["granted:item.orb"]).toBe(true);
        const perception = w.sheet.stats.get("perception");
        expect(perception?.unverified).toBe(false);
        const lines = perception?.modifiers.filter(
          (m) => m.source === "item.orb",
        );
        expect(lines).toHaveLength(1);
        expect(lines?.[0]).toMatchObject({ value: 2 });
        expect(lines?.[0]?.unverified).toBeUndefined();
      },
    );

    it("[BUILD-045] a grant of the fixed grant that a second such pick takes in isn't unverified", () => {
      const w = run(
        [
          doubt([grantFixed("once", "feat.once")]),
          chooser("feat.once"),
          chooser("feat.d"),
          feat("feat.outer", "GENERAL", {}, [
            grantFixed("inner", "feat.inner"),
          ]),
          feat("feat.inner", "GENERAL", {}, [
            grantFixed("c", "feat.c"),
            grantFixed("outer", "feat.outer"),
          ]),
          feat("feat.c", "GENERAL", {}, [
            {
              ...picking("d", "feat.d", ["feat.inner"]),
              when: without("feat.doubt"),
            },
          ]),
        ],
        {
          background: [
            DOUBT,
            picking("once", "feat.once", ["feat.c"]),
            grantFixed("outer", "feat.outer"),
          ],
        },
      );
      expect(w.marks("feat.inner")).toEqual([false]);
      expect(w.marks("feat.c")).toEqual([false]);
    });

    it("[BUILD-045] what the fixed grant gives stays unverified when its own prerequisite isn't settled", () => {
      const w = run(
        [
          skill("alpha", "ATTRIBUTE_WISDOM"),
          doubt([grantFixed("once", "feat.once")]),
          chooser("feat.once"),
          feat("feat.outer", "GENERAL", {}, [
            grantFixed("inner", "feat.inner"),
          ]),
          feat("feat.inner", "GENERAL", {}, [
            grantFixed("gift", "feat.gift"),
            grantFixed("outer", "feat.outer"),
          ]),
          // The final state meets the prerequisite, by what the feat itself trains.
          feat(
            "feat.gift",
            "GENERAL",
            {
              repeatable: true,
              prerequisites: {
                any: { items: [UNSETTLED, isTrained("alpha")] },
              },
            },
            [trainSkill("t", "skill.alpha")],
          ),
        ],
        {
          background: [
            DOUBT,
            picking("once", "feat.once", ["feat.inner"]),
            grantFixed("outer", "feat.outer"),
          ],
        },
      );
      expect(has(secondOf(w), "feat.gift")).toBe(true);
      expect(w.marks("feat.inner")).toEqual([false]);
      expect(w.marks("feat.gift")).toEqual([true]);
    });

    it("[BUILD-045] of two fixed grants of the feat one pick vouches for one, with what that grants", () => {
      const w = loop(["one", "two"], [grantFixed("gift", "feat.gift")]);
      expect(instancesOf(secondOf(w), "feat.inner")).toHaveLength(1);
      expect(w.marks("feat.inner")).toEqual([false, true]);
      expect(w.marks("feat.gift")).toEqual([false, true]);
      expect(w.marks("feat.last")).toEqual([false, true]);
    });

    it("[BUILD-045] a pick that the first walk has too vouches for no other grant", () => {
      const w = run(
        [
          doubt(),
          feat("feat.outer", "GENERAL", {}, [
            grantFixed("inner", "feat.inner"),
          ]),
          feat("feat.inner", "GENERAL", { repeatable: true }, [
            {
              ...grantFixed("outer", "feat.outer"),
              when: without("feat.doubt"),
            },
          ]),
        ],
        {
          background: [
            DOUBT,
            choose("two", "FEAT"),
            grantPicks("give", "two"),
            grantFixed("outer", "feat.outer"),
          ],
          choices: [
            { slot: "background.fixture/two", level: 1, picks: ["feat.inner"] },
          ],
        },
      );
      expect(instancesOf(secondOf(w), "feat.inner")).toHaveLength(1);
      expect(instancesOf(w.first, "feat.inner")).toHaveLength(2);
      expect(w.marks("feat.inner").filter((mark) => mark)).toHaveLength(1);
    });

    it("[BUILD-045] a known limit: a pick of the first walk in the loop stays unverified", () => {
      const w = run(
        [
          doubt([grantFixed("once", "feat.once")]),
          chooser("feat.once"),
          chooser("feat.gift"),
          feat("feat.outer", "GENERAL", {}, [
            picking("gift", "feat.gift", ["feat.inner"]),
          ]),
          feat("feat.inner", "GENERAL", {}, [
            grantFixed("outer", "feat.outer"),
          ]),
        ],
        {
          background: [
            DOUBT,
            picking("once", "feat.once", ["feat.inner"]),
            grantFixed("outer", "feat.outer"),
          ],
        },
      );
      expect(instancesOf(secondOf(w), "feat.inner")).toHaveLength(1);
      expect(w.marks("feat.inner")).toEqual([true]);
    });

    it("[BUILD-045] a known limit: what a choice of that feat gives stays unverified", () => {
      const w = loop(
        ["inner"],
        [choose("own", "FEAT"), grantPicks("give", "own")],
        {
          choices: [{ slot: "feat.inner/own", level: 1, picks: ["feat.gift"] }],
        },
      );
      expect(w.marks("feat.inner")).toEqual([false]);
      expect(w.marks("feat.gift")).toEqual([true]);
    });
  });

  it("[BUILD-045] a known limit: what is missing for a time can stay left out", () => {
    const preset = (id: string, feat: string, entityId: string) =>
      grantFixed(id, feat, {
        presets: [{ choiceId: "pick", picks: { picks: [{ entityId }] } }],
      });
    const given = [choose("pick", "FEAT"), grantPicks("give", "pick")];
    const entities = [
      skill("alpha", "ATTRIBUTE_WISDOM"),
      feat("feat.gift", "GENERAL", { repeatable: true }, given),
      feat("feat.once", "GENERAL", {}, given),
      doubt([grantFixed("m", "feat.once")]),
      feat("feat.e", "GENERAL", {}, [
        { ...preset("i", "feat.gift", "feat.b"), when: without("feat.doubt") },
      ]),
      feat("feat.b", "GENERAL", {}, [grantFixed("g", "feat.g")]),
      feat("feat.g", "GENERAL", {}, [preset("i", "feat.gift", "feat.f")]),
      feat("feat.f", "GENERAL", {}, [
        trainSkill("t", "skill.alpha"),
        grantFixed("a", "feat.doubt", { ignorePrerequisites: true }),
      ]),
    ];
    const once = preset("o", "feat.once", "feat.g");
    const late = grantFixed("e", "feat.e");
    const picked = [choose("two", "FEAT"), grantPicks("give", "two")];
    for (const [background, isLeftOut] of [
      [[once, late, ...picked], true],
      [[late, once, ...picked], false],
      [[...picked, once, late], false],
    ] as const) {
      const w = run(entities, {
        background: [DOUBT, ...background],
        choices: [
          { slot: "background.fixture/two", level: 1, picks: ["feat.b"] },
        ],
      });
      expect(trained(w.first, "alpha")).toBe(true);
      expect(w.marks("feat.f")).toEqual([isLeftOut]);
      expect(trained(secondOf(w), "alpha")).toBe(!isLeftOut);
    }
  });

  /** What both walks give, without the order of the file's own lists. */
  const resultOf = (w: Walks) => ({
    marks: w.first.instances.map((inst, i) => [inst.name, w.allMarks[i]]),
    second: w.second?.instances.map((i) => [i.name, i.owner, i.skipped]),
    copies: w.second === undefined ? [] : addressesOf(w.second),
    trainings: w.second?.state.trainings,
    picks: [...(w.second?.state.choicePicks ?? [])],
  });

  /** A generated character, some of whose feats and picked entities are unverified. */
  function doubtful(seed: number) {
    const { file, ruleset } = randomSkills(seed);
    let n = seed;
    const entities = new Map(
      [...ruleset.entities].map(([id, r]) => {
        n = (n * 48271 + 11) % 2147483647;
        const { body } = r.entity;
        const text = {
          $typeName: "sf2e.v1.TextBlock",
          markdown: "A made-up deed.",
          origin: 1,
        };
        const entity =
          body.case === "feat" && n % 3 === 0
            ? {
                ...r.entity,
                body: {
                  case: body.case,
                  value: { ...body.value, prerequisitesText: text },
                },
              }
            : n % 4 === 0
              ? { ...r.entity, rarity: Rarity.UNCOMMON }
              : r.entity;
        return [id, { ...r, entity }];
      }),
    ) as unknown as Ruleset["entities"];
    return { file, ruleset: { ...ruleset, entities } };
  }

  it("[BUILD-045] generated characters: both walks end, names are unique, no file order matters", () => {
    let seconds = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const { file, ruleset } = doubtful(seed);
      const w = walks(file, ruleset);
      if (w.second !== undefined) seconds++;
      for (const r of [w.first, ...(w.second ? [w.second] : [])])
        expect(new Set(r.instances.map((i) => i.name)).size).toBe(
          r.instances.length,
        );
      const other = walks(
        {
          ...file,
          choices: shuffled(file.choices, seed),
          inventory: shuffled(file.inventory, seed),
        },
        {
          ...ruleset,
          entities: new Map(shuffled([...ruleset.entities], seed)),
        },
      );
      expect(resultOf(other)).toEqual(resultOf(w));
    }
    expect(seconds).toBeGreaterThan(200);
  });

  describe("a grant that only the second walk makes, beside a pick", () => {
    const X = grantFixed("x", "feat.x");
    const lateX = { ...X, when: without("feat.doubt") };
    const Y = grantFixed("y", "feat.y");
    const PICKED = [choose("two", "FEAT"), grantPicks("give", "two")];
    const OTHER = grantFixed("other", "feat.other");
    const TWO = "background.fixture/two@1";
    const pickOf = (...picks: string[]) => [
      { slot: "background.fixture/two", level: 1, picks },
    ];
    /**
     * `feat.doubt` and then `grants` in both orders, with the pick's own grant before, between and after them. What a
     * condition on `feat.doubt` opens stands in the second walk alone only after that feat.
     */
    const everyOrder = (
      grants: readonly JsonObject[],
      check: (background: readonly JsonObject[]) => void,
    ): void =>
      inBothOrders(grants, (background) => {
        check([...PICKED, DOUBT, ...background]);
        check([DOUBT, ...PICKED, ...background]);
        check([DOUBT, ...background, ...PICKED]);
      });

    it("[BUILD-045] the pick stands and a new grant of the same feat gives nothing", () => {
      for (const [name, lineages, late] of [
        ["a condition", {}, lateX],
        ["a refused lineage feat", LINEAGE, X],
      ] as const)
        everyOrder([SURE], (background) => {
          const w = run(
            [
              ALPHA,
              feat("feat.doubt", "GENERAL", TEXT_ONLY, [inA], lineages),
              feat("feat.a", "GENERAL", {}, [], lineages),
              feat("feat.sure", "GENERAL", {}, [grantFixed("b", "feat.b")]),
              feat("feat.b", "GENERAL", {}, [late], lineages),
              feat("feat.x", "GENERAL", {}, [trainAlpha, Y]),
              feat("feat.y", "GENERAL"),
            ],
            { background, choices: pickOf("feat.x") },
          );
          const second = secondOf(w);
          expect(viasOf(w.first, "feat.x"), name).toEqual([TWO]);
          expect(viasOf(second, "feat.x"), name).toEqual([TWO]);
          expect(instancesOf(second, "feat.y"), name).toHaveLength(1);
          expect(
            second.state.trainings.filter((t) => t.selector === "skill.alpha"),
            name,
          ).toHaveLength(1);
          expect([...w.marks("feat.x"), ...w.marks("feat.y")], name).toEqual([
            false,
            false,
          ]);
          expect(second.problems, name).toEqual([]);
        });
    });

    it("[BUILD-045] a pick of the general feat slot stands before a new grant of the same feat", () => {
      const w = run([doubt(), sure([lateX]), feat("feat.x", "GENERAL")], {
        background: [DOUBT, SURE],
        feats: ["feat.x"],
      });
      expect(viasOf(secondOf(w), "feat.x")).toEqual([
        "character/general-feat-1@1",
      ]);
      expect(w.marks("feat.x")).toEqual([false]);
    });

    it("[BUILD-045] the picked lineage feat stands and new ones beside it give nothing", () => {
      everyOrder([SURE], (background) => {
        const w = run(
          [
            doubt(),
            sure([lateX, { ...Y, when: without("feat.doubt") }]),
            feat("feat.x", "GENERAL", {}, [grantFixed("z", "feat.z")], LINEAGE),
            feat("feat.y", "GENERAL", {}, [grantFixed("z", "feat.z")], LINEAGE),
            feat("feat.z", "GENERAL"),
            feat("feat.p", "GENERAL", {}, [], LINEAGE),
          ],
          { background, choices: pickOf("feat.p") },
        );
        const second = secondOf(w);
        for (const id of ["feat.x", "feat.y", "feat.z"])
          expect(has(second, id)).toBe(false);
        expect(w.marks("feat.p")).toEqual([false]);
      });
    });

    it("[BUILD-045] a new grant stands where the pick is left out", () => {
      const free = {
        ...grantFixed("x", "feat.x", { ignorePrerequisites: true }),
      };
      for (const [prerequisite, top] of [
        [TEXT_ONLY, {}],
        [{}, UNCOMMON],
      ] as const)
        everyOrder([SURE], (background) => {
          const w = run(
            [
              doubt(),
              sure([{ ...free, when: without("feat.doubt") }]),
              feat("feat.x", "GENERAL", prerequisite, [Y], top),
              feat("feat.y", "GENERAL"),
            ],
            { background, choices: pickOf("feat.x") },
          );
          expect(viasOf(w.first, "feat.x")).toEqual([TWO]);
          expect(viasOf(secondOf(w), "feat.x")).toEqual([undefined]);
          expect(instancesOf(secondOf(w), "feat.y")).toHaveLength(1);
        });
    });

    it("[BUILD-045] a repeatable feat stands for the pick and for a new grant", () => {
      for (const lineages of [{}, LINEAGE])
        everyOrder([SURE], (background) => {
          const w = run(
            [
              doubt(),
              sure([lateX]),
              feat("feat.x", "GENERAL", { repeatable: true }, [], lineages),
            ],
            { background, choices: pickOf("feat.x") },
          );
          expect(instancesOf(secondOf(w), "feat.x")).toHaveLength(2);
        });
    });

    it("[BUILD-045] a pick that stands only through the new grant gives way to it", () => {
      everyOrder([SURE], (background) => {
        const w = run(
          [
            doubt(),
            sure([lateX]),
            feat("feat.x", "GENERAL", {}, [presetGift("feat.p")], LINEAGE),
            giving("FEAT"),
            feat("feat.p", "GENERAL", {}, [], LINEAGE),
          ],
          { background },
        );
        expect(has(secondOf(w), "feat.x")).toBe(true);
        expect(has(secondOf(w), "feat.gift")).toBe(true);
        expect(has(secondOf(w), "feat.p")).toBe(false);
      });
    });

    it("[BUILD-045] a grant refused for a feat that then gives nothing itself stands", () => {
      // `x` loses to the picked lineage feat `p`, and with it goes the pick of `y` that stood before the grant of `y`.
      everyOrder([SURE, OTHER], (background) => {
        const w = run(
          [
            doubt(),
            sure([lateX]),
            feat("feat.other", "GENERAL", {}, [
              { ...Y, when: without("feat.doubt") },
            ]),
            feat("feat.x", "GENERAL", {}, [presetGift("feat.y")], LINEAGE),
            giving("FEAT"),
            feat("feat.y", "GENERAL"),
            feat("feat.p", "GENERAL", {}, [], LINEAGE),
          ],
          { background, choices: pickOf("feat.p") },
        );
        const second = secondOf(w);
        expect(has(second, "feat.p")).toBe(true);
        expect(has(second, "feat.x")).toBe(false);
        expect(viasOf(second, "feat.y")).toEqual([undefined]);
      });
    });

    it("[BUILD-045] a pick that only the second walk's preset gives makes way for what the first walk has", () => {
      const late = { ...presetGift("feat.x"), when: without("feat.doubt") };
      everyOrder([SURE], (background) => {
        const entities = [
          doubt(),
          sure([late]),
          giving("FEAT"),
          feat("feat.x", "GENERAL"),
        ];
        const picked = run(entities, { background, choices: pickOf("feat.x") });
        expect(viasOf(secondOf(picked), "feat.x")).toEqual([TWO]);
        expect(picked.marks("feat.x")).toEqual([false]);
        const fixed = run(entities, { background: [...background, X] });
        expect(viasOf(secondOf(fixed), "feat.x")).toEqual([undefined]);
        expect(fixed.marks("feat.x")).toEqual([false]);
      });
    });

    it("[BUILD-045] a pick stands before a fixed grant where only the second walk makes both", () => {
      const pick = { ...presetGift("feat.x"), when: without("feat.doubt") };
      // The names of the grants sort either way.
      for (const [inSure, inOther] of [
        [pick, lateX],
        [lateX, pick],
      ] as const)
        everyOrder([SURE, OTHER], (background) => {
          const w = run(
            [
              doubt(),
              sure([inSure]),
              feat("feat.other", "GENERAL", {}, [inOther]),
              giving("FEAT"),
              feat("feat.x", "GENERAL"),
            ],
            { background },
          );
          expect(viasOf(secondOf(w), "feat.x")).toEqual([
            expect.stringContaining("feat.gift/pick"),
          ]);
        });
    });

    it("[BUILD-045] of two picks that only the second walk makes one stands", () => {
      const late = { ...presetGift("feat.x"), when: without("feat.doubt") };
      const keepers = new Set<string | undefined>();
      everyOrder([DOUBT, SURE, OTHER], (background) => {
        const w = run(
          [
            doubt(),
            sure([late]),
            feat("feat.other", "GENERAL", {}, [late]),
            feat("feat.gift", "GENERAL", { repeatable: true }, [
              choose("pick", "FEAT"),
              grantPicks("give", "pick"),
            ]),
            feat("feat.x", "GENERAL"),
          ],
          { background },
        );
        expect(instancesOf(secondOf(w), "feat.gift")).toHaveLength(2);
        expect(instancesOf(secondOf(w), "feat.x")).toHaveLength(1);
        keepers.add(
          instancesOf(secondOf(w), "feat.x")[0]?.parent?.parent?.entity.id,
        );
      });
      expect(keepers.size).toBe(1);
    });

    it("[BUILD-045] two copies that the first walk has too both stand", () => {
      everyOrder([X, presetGift("feat.x")], (background) => {
        const w = run([doubt(), giving("FEAT"), feat("feat.x", "GENERAL")], {
          background,
        });
        expect(w.marks("feat.x")).toEqual([false, false]);
      });
    });

    describe("what gives way is one grant, whatever takes its place", () => {
      /** A new grant `id` of `to`, whose choice a preset fills with `picks`. */
      const filled = (id: string, to: string, ...picks: string[]) =>
        grantFixed(id, to, {
          presets: [
            {
              choiceId: "pick",
              picks: { picks: picks.map((entityId) => ({ entityId })) },
            },
          ],
        });
      const late = (grant: JsonObject) => ({
        ...grant,
        when: without("feat.doubt"),
      });
      const chooses = (id: string, count: number, top: JsonObject = {}) => {
        const pick = choose("pick", "FEAT");
        return feat(id, "GENERAL", top, [
          {
            ...pick,
            choiceSet: {
              ...(pick["choiceSet"] as JsonObject),
              count: { constant: count },
            },
          },
          grantPicks("give", "pick"),
        ]);
      };
      const two = (id: string) => {
        const pick = choose(id, "FEAT");
        return {
          ...pick,
          choiceSet: {
            ...(pick["choiceSet"] as JsonObject),
            count: { constant: 2 },
          },
        };
      };
      /**
       * The lineage feat `w` loses to the picked `p`, and the pick of `x` that its grant of `chooser` makes loses to
       * the picked `x`. Another new grant of `chooser` then stands in its place, with the pick of `q` that trains
       * alpha.
       */
      const placeTaken = (
        chooser: string,
        doubtGives: readonly JsonObject[],
        check: (w: Walks, label: string) => void,
      ): void => {
        const inW = late(grantFixed("w", "feat.w"));
        const inH = late(filled("h", chooser, "feat.q"));
        const common = [
          ALPHA,
          doubt([trainAlpha, ...doubtGives]),
          chooses("feat.gift", 1, { repeatable: true }),
          chooses("feat.once", 1),
          feat("feat.p", "GENERAL", {}, [], LINEAGE),
          feat(
            "feat.w",
            "GENERAL",
            {},
            [filled("g", chooser, "feat.x")],
            LINEAGE,
          ),
          feat("feat.x", "GENERAL"),
          feat("feat.q", "GENERAL", {}, [trainAlpha]),
        ];
        const picked = [two("two"), grantPicks("give", "two")];
        inBothOrders([inW, inH], (grants, reversed) => {
          const w = run([...common, sure([...grants])], {
            background: [DOUBT, ...picked, SURE],
            choices: pickOf("feat.p", "feat.x"),
          });
          check(w, `the grants of one feat, reversed: ${reversed}`);
        });
        for (const order of [
          ["feat.with-w", "feat.with-h"],
          ["feat.with-h", "feat.with-w"],
        ]) {
          const w = run(
            [
              ...common,
              feat("feat.with-w", "GENERAL", {}, [inW]),
              feat("feat.with-h", "GENERAL", {}, [inH]),
            ],
            {
              background: [
                DOUBT,
                two("sources"),
                grantPicks("give-sources", "sources"),
                ...picked,
              ],
              choices: [
                { slot: "background.fixture/sources", level: 1, picks: order },
                ...pickOf("feat.p", "feat.x"),
              ],
            },
          );
          check(w, `the picks ${order.join(", ")}`);
        }
      };
      const keepsQ = (w: Walks, label: string): void => {
        const second = secondOf(w);
        expect(has(second, "feat.w"), label).toBe(false);
        expect(viasOf(second, "feat.x"), label).toEqual([TWO]);
        expect(instancesOf(second, "feat.q"), label).toHaveLength(1);
        expect(trained(second, "alpha"), label).toBe(true);
      };

      it("[BUILD-045] a repeatable feat granted beside the one that gives way keeps its own pick", () => {
        placeTaken("feat.gift", [], keepsQ);
      });

      it("[BUILD-045] a feat that stands once, granted by another once the first gives way, keeps its own pick", () => {
        placeTaken("feat.once", [], keepsQ);
        // The first walk has it too, so either grant takes the name and the owner that it has there.
        placeTaken(
          "feat.once",
          [grantFixed("once", "feat.once")],
          (w, label) => {
            expect(has(w.first, "feat.once"), label).toBe(true);
            keepsQ(w, label);
            expect(instancesOf(secondOf(w), "feat.once")[0]?.name, label).toBe(
              instancesOf(w.first, "feat.once")[0]?.name,
            );
          },
        );
      });

      it("[BUILD-045] what a pick gives doesn't make both it and the grant that gave way to it give nothing", () => {
        // `e` is in the first walk, so the pick of `f` gives way to it, but in the second only that pick grants it.
        const lineage = (id: string, grants: JsonObject[] = []) =>
          feat(id, "GENERAL", {}, grants, LINEAGE);
        const inB = late(grantFixed("b", "feat.b"));
        const inF = late(filled("f", "feat.gift", "feat.f"));
        inBothOrders([inB, inF], (grants, reversed) => {
          const w = run(
            [
              doubt([grantFixed("e", "feat.e")]),
              sure([...grants]),
              chooses("feat.gift", 1, { repeatable: true }),
              lineage("feat.b"),
              lineage("feat.e"),
              lineage("feat.f", [grantFixed("e", "feat.e")]),
            ],
            { background: [DOUBT, SURE] },
          );
          const second = secondOf(w);
          const stand = ["feat.b", "feat.e", "feat.f"].filter((id) =>
            has(second, id),
          );
          expect(stand, `reversed: ${reversed}`).toEqual(["feat.f"]);
        });
      });

      it("[BUILD-045] a grant that gave way to what a feat leads to waits until that feat is settled", () => {
        // `f` gives way to `e`, which only `f` grants, so for a while the pick of `x` further on is gone too.
        const inX = late(grantFixed("x", "feat.x"));
        const inF = late(filled("f", "feat.gift", "feat.f"));
        inBothOrders([inX, inF], (grants, reversed) => {
          const w = run(
            [
              doubt([grantFixed("e", "feat.e")]),
              sure([...grants]),
              chooses("feat.gift", 1, { repeatable: true }),
              chooses("feat.once", 1),
              feat("feat.x", "GENERAL"),
              feat("feat.e", "GENERAL", {}, [], LINEAGE),
              feat(
                "feat.f",
                "GENERAL",
                {},
                [grantFixed("e", "feat.e"), filled("g", "feat.once", "feat.x")],
                LINEAGE,
              ),
            ],
            { background: [DOUBT, SURE] },
          );
          const second = secondOf(w);
          expect(
            instancesOf(second, "feat.x").map((i) => i.parent?.entity.id),
            `reversed: ${reversed}`,
          ).toEqual(["feat.once"]);
          expect(has(second, "feat.f"), `reversed: ${reversed}`).toBe(true);
        });
      });

      it("[BUILD-045] a grant gives way to a pick that it leads to when another grant makes that pick too", () => {
        const inW = late(grantFixed("w", "feat.w"));
        const inH = late(filled("h", "feat.once", "feat.p"));
        inBothOrders([inW, inH], (grants, reversed) => {
          const second = secondOf(
            run(
              [
                doubt(),
                sure([...grants]),
                chooses("feat.once", 1),
                feat("feat.p", "GENERAL", {}, [], LINEAGE),
                feat(
                  "feat.w",
                  "GENERAL",
                  {},
                  [filled("g", "feat.once", "feat.p")],
                  LINEAGE,
                ),
              ],
              { background: [DOUBT, SURE] },
            ),
          );
          expect(has(second, "feat.w"), `reversed: ${reversed}`).toBe(false);
          expect(has(second, "feat.p"), `reversed: ${reversed}`).toBe(true);
        });
      });

      it("[BUILD-045] of a preset that lists one feat twice one pick stands, whichever gives way", () => {
        // The tenth pick goes before the ninth, as their names sort.
        const others = Array.from({ length: 9 }, () => "feat.many");
        const w = run(
          [
            doubt(),
            sure([
              late(filled("g", "feat.gift", ...others, "feat.x", "feat.x")),
            ]),
            chooses("feat.gift", 11),
            feat("feat.many", "GENERAL", { repeatable: true }),
            feat("feat.x", "GENERAL"),
          ],
          { background: [DOUBT, SURE] },
        );
        expect(instancesOf(secondOf(w), "feat.many")).toHaveLength(9);
        expect(instancesOf(secondOf(w), "feat.x")).toHaveLength(1);
      });

      it("[BUILD-045] a pick that gives way leaves its choice, unless another effect still grants it", () => {
        const ifPicked = {
          ...trainAlpha,
          when: {
            term: {
              kind: "TERM_KIND_CHOICE_EQUALS",
              choiceId: "pick",
              value: "feat.x",
            },
          },
        };
        for (const [effects, picks, stays] of [
          [[grantPicks("give", "pick")], ["feat.x"], false],
          [
            [grantPicks("give", "pick"), grantPicks("again", "pick")],
            ["feat.x"],
            false,
          ],
          [[grantPicks("give", "pick"), grantPicks("again", "pick")], [], true],
        ] as const) {
          const w = run(
            [
              ALPHA,
              doubt([trainAlpha]),
              sure([late(filled("g", "feat.gift", "feat.x"))]),
              feat("feat.gift", "GENERAL", {}, [
                choose("pick", "FEAT"),
                ...effects,
                ifPicked,
              ]),
              feat("feat.x", "GENERAL"),
            ],
            {
              background: [DOUBT, SURE, ...PICKED],
              choices: pickOf(...picks),
            },
          );
          expect(instancesOf(secondOf(w), "feat.x")).toHaveLength(1);
          expect(trained(secondOf(w), "alpha")).toBe(stays);
        }
      });
    });
  });
});

type Generated = ReturnType<typeof graphOf>;
type Inst = GraphRun["instances"][number];

const sorted = (values: Iterable<string>): string[] =>
  [...new Set(values)].toSorted();
const idsOf = (r: GraphRun): string[] =>
  sorted(r.instances.map((i) => i.entity.id));
/** Every instance by its entity, one that stands twice listed twice. */
const copiesOf = (r: GraphRun): string[] =>
  r.instances.map((i) => i.entity.id).toSorted();
const trainedIn = (r: GraphRun): string[] =>
  sorted(r.state.trainings.map((t) => String(t.selector)));
const lineOf = (inst: Inst): string =>
  inst.parent === undefined
    ? inst.entity.id
    : `${lineOf(inst.parent)}>${inst.entity.id}`;
const addressByOwner = (r: GraphRun): Map<string, string> =>
  new Map(
    [...(r.state.copies?.values() ?? [])].map((c) => [
      instanceKey(c.owner),
      c.address,
    ]),
  );

/** The feats of a generated graph with a choice that presets fill. */
const FILLED = ["feat.gift", "feat.once"];

/** Whether a grant of one of these merges into another; the order of the grants decides which of the presets is lost. */
const cutsGift = (r: GraphRun): boolean => {
  const names = new Set(r.merged.values());
  return r.instances.some(
    (i) => names.has(i.name) && FILLED.includes(i.entity.id),
  );
};

/** The repeatable feats at which a loop of grants is cut; the order of the grants decides where, and so how many copies stand. */
const cutAt = ({ made }: Generated, r: GraphRun): string[] => {
  const repeatable = new Set(made.filter((f) => f.repeatable).map((f) => f.id));
  const names = new Set(r.merged.values());
  return r.instances
    .filter((i) => names.has(i.name) && repeatable.has(i.entity.id))
    .map((i) => i.entity.id);
};

/** Whether a condition is on a feat that has one too: of two that wait on each other, the first in order opens. */
function waits({ made, roots }: Generated): boolean {
  const gifts = [...roots, ...made.flatMap((f) => f.gifts)];
  const conditional = gifts.filter((g) => g.when !== undefined);
  return conditional.some((g) => conditional.some((o) => o.to === g.when));
}

/** Whether a feat that a condition is on stands; what comes before it in order opens, what comes after it doesn't. */
const holdsBack = ({ made, roots }: Generated, r: GraphRun): boolean =>
  [...roots, ...made.flatMap((f) => f.gifts)].some(
    (g) => g.when !== undefined && has(r, g.when),
  );

/** Reads the walks of one generated character. */
function reader({ made, roots, plain }: Generated) {
  const byId = new Map(made.map((f) => [f.id, f]));
  const meets = (id: string, r: GraphRun): boolean =>
    byId.get(id)?.need.meets({
      has: (other) => has(r, other),
      trained: (name) => trained(r, name),
    }) ?? true;
  /** The gift that granted `inst`; undefined for a pick. */
  const giftOf = ({ parent, placement }: Inst): Gift | undefined => {
    const gifts: readonly Gift[] =
      parent?.entity.id === "background.fixture"
        ? roots
        : (byId.get(parent?.entity.id ?? "")?.gifts ?? []);
    const by = placement?.match(/\/(g\d)#0$/)?.[1];
    return gifts.find((g) => g.id === by);
  };
  const ignoresPrerequisites = (inst: Inst): boolean =>
    giftOf(inst)?.free === true;
  /** Whether `id` and `other` can't stand beside each other. */
  const clash = (id: string, other: string): boolean =>
    id === other
      ? byId.get(id)?.repeatable === false
      : byId.get(id)?.lineage === true && byId.get(other)?.lineage === true;
  /** The preset picks that the gifts of `id` bring. */
  const picksOf = (id: string): readonly string[] =>
    (byId.get(id)?.gifts ?? []).flatMap((g) => g.preset ?? []);
  const generated = (id: string): boolean =>
    byId.has(id) || FILLED.includes(id) || id === "item.orb";
  return {
    generated,
    /** The final state doesn't bear out what the fixed point (BUILD-019) settled, so the second walk can't either. */
    misjudged: ({ first, unverified }: Walks): boolean =>
      first.instances.some(
        (i) =>
          i.placement !== undefined &&
          !unverified.has(i.placement) &&
          !ignoresPrerequisites(i) &&
          !meets(i.entity.id, first),
      ),
    /** What the first walk settles; the order of the file can decide it, which is no matter of the second. */
    settledFirst: ({ first, unverified }: Walks): string =>
      JSON.stringify([
        copiesOf(first),
        sorted(
          first.instances
            .filter((i) => i.placement && unverified.has(i.placement))
            .map((i) => i.entity.id),
        ),
        first.instances
          .filter(
            (i) =>
              i.entity.id === "item.orb" ||
              byId.get(i.entity.id)?.repeatable === true,
          )
          .map(lineOf)
          .toSorted(),
        [...first.applying]
          .map(([key, picks]) => [key, picks.map(String).toSorted()].join())
          .toSorted(),
        trainedIn(first),
      ]),
    /** The feats of the second walk whose prerequisite the final state doesn't bear out. */
    unsound: ({ first }: Walks, second: GraphRun): string[] =>
      second.instances
        .filter((i) => !ignoresPrerequisites(i) && !meets(i.entity.id, first))
        .map((i) => i.entity.id),
    /**
     * The preset picks of what only the second walk grants that are missing though no pick, and nothing of the first
     * walk, takes their place. Where that place holds a feat with a pick that clashes with a grantor of the missing
     * one, each of the two picks needs what the other would replace, so neither can stand.
     */
    lostPicks: ({ first }: Walks, second: GraphRun): string[] => {
      const by = (i: Inst): string =>
        [i.name, i.parent?.name, giftOf(i)?.id].join();
      const known = new Set(first.instances.map(by));
      return second.instances
        .filter((i) => !known.has(by(i)) && FILLED.includes(i.entity.id))
        .flatMap((inst) => {
          const through = lineOf(inst).split(">");
          return (giftOf(inst)?.preset ?? [])
            .filter(
              (id) =>
                meets(id, first) &&
                !through.some((o) => o === id || clash(id, o)) &&
                !second.instances.some(
                  (i) =>
                    clash(id, i.entity.id) &&
                    (giftOf(i) === undefined ||
                      has(first, i.entity.id) ||
                      picksOf(i.entity.id).some((pick) =>
                        through.some((o) => clash(pick, o)),
                      )),
                ) &&
                !second.instances.some(
                  (i) => i.entity.id === id && i.parent?.name === inst.name,
                ),
            )
            .map((id) => `${id} of ${inst.name}`);
        });
    },
    /** What a chain of verified grants leads to; undefined where something else decides too. */
    expected: ({ first, dropped }: Walks, second: GraphRun) => {
      const droppedThoughMet = [...dropped].some((p) => {
        const id = first.placements.get(p)?.check.featId;
        return id !== undefined && meets(id, first);
      });
      if (!plain || cutsGift(second) || droppedThoughMet) return undefined;
      const reached = new Set<string>();
      const add = (id: string, free = false): void => {
        if (reached.has(id) || (!free && !meets(id, first))) return;
        reached.add(id);
        for (const gift of byId.get(id)?.gifts ?? []) give(gift);
      };
      const give = ({ to, free, preset }: Gift): void => {
        add(to, free);
        for (const id of preset ?? []) add(id);
      };
      for (const root of roots) give(root);
      for (const pick of first.applying.get("background.fixture/two@1") ?? [])
        if (typeof pick === "string") add(pick);
      return [...reached].filter(generated).toSorted();
    },
  };
}

/** The feats that stand more often in `second` than once and than in `first`, though they aren't repeatable; "lineage" for more lineage feats. */
function doubled({ made }: Generated, first: GraphRun, second: GraphRun) {
  const lineages = new Set(made.filter((f) => f.lineage).map((f) => f.id));
  const lineagesOf = (r: GraphRun): number =>
    idsOf(r).filter((id) => lineages.has(id)).length;
  return [
    ...[
      ...made.filter((f) => !f.repeatable).map((f) => f.id),
      "feat.once",
    ].filter(
      (id) =>
        instancesOf(second, id).length >
        Math.max(1, instancesOf(first, id).length),
    ),
    ...(lineagesOf(second) > Math.max(1, lineagesOf(first)) ? ["lineage"] : []),
  ];
}

/** What names, owners or addresses of `second` aren't unique, or aren't those that `first` gives the same grants. */
function unstable(first: GraphRun, second: GraphRun): string[] {
  const wrong: string[] = [];
  const known = new Map(first.instances.map((i) => [i.name, i]));
  const standing = new Map(second.instances.map((i) => [i.name, i]));
  const owners = new Set(first.instances.map((i) => instanceKey(i.owner)));
  const [before, after] = [addressByOwner(first), addressByOwner(second)];
  const taken = new Set(before.values());
  if (standing.size !== second.instances.length) wrong.push("a shared name");
  if (new Set(after.values()).size !== after.size)
    wrong.push("a shared address");
  for (const inst of second.instances) {
    const key = instanceKey(inst.owner);
    const was = known.get(inst.name);
    const address = after.get(key);
    if (inst.parent !== undefined && !standing.has(inst.parent.name))
      wrong.push(`${inst.name} without its grantor`);
    if (was === undefined) {
      if (owners.has(key)) wrong.push(`${inst.name} with a known owner`);
      if (address !== undefined && taken.has(address))
        wrong.push(`${inst.name} at a known address`);
    } else if (
      was.entity.id !== inst.entity.id ||
      instanceKey(was.owner) !== key ||
      before.get(key) !== address
    )
      wrong.push(`${inst.name} differs`);
  }
  return wrong;
}

describe("the second walk of generated grant graphs", () => {
  // Further seeds, as few graphs have it: a grant takes over the name or the placement of one that gave way, or one
  // gives way to a grant that it came through, or each waits for the other.
  const SEEDS = [
    ...Array.from({ length: 300 }, (_, i) => i + 1),
    ...[613, 1534, 2056, 2174, 2251, 2627, 2893, 7868],
  ];
  type Walked = ReturnType<typeof walks> & {
    readonly graph: ReturnType<typeof graphOf>;
  };
  const known = new Map<string, Walked>();
  /** The graph of the seed in an order and its walks, made once for all tests. */
  const walkedOf = (seed: number, order?: number): Walked => {
    const key = `${seed}/${order}`;
    let walked = known.get(key);
    if (walked === undefined) {
      const graph = graphOf(seed, order);
      walked = { graph, ...walks(graph.file, graph.ruleset) };
      known.set(key, walked);
    }
    return walked;
  };

  it("[BUILD-045] names, owners and addresses are unique and those of the first walk", () => {
    let seconds = 0;
    for (const seed of SEEDS) {
      const { first, second } = walkedOf(seed);
      if (second === undefined) continue;
      seconds++;
      expect(unstable(first, second), `seed ${seed}`).toEqual([]);
    }
    expect(seconds).toBeGreaterThan(200);
  });

  it("[BUILD-045] a feat that isn't repeatable, and a lineage feat, stands once unless the first walk has more", () => {
    let [seconds, once] = [0, 0];
    for (const seed of SEEDS) {
      for (const order of [undefined, seed + 1, seed + 7]) {
        const { graph, first, second } = walkedOf(seed, order);
        if (second === undefined) continue;
        seconds++;
        if (doubled(graph, { ...first, instances: [] }, first).length === 0)
          once++;
        const label = `seed ${seed}, order ${order}`;
        expect(doubled(graph, first, second), label).toEqual([]);
        expect(unstable(first, second), label).toEqual([]);
      }
    }
    expect(seconds).toBeGreaterThan(600);
    expect(once).toBeGreaterThan(300);
  });

  it("[BUILD-045] exactly what a chain of verified grants leads to stands", () => {
    let [checked, complete] = [0, 0];
    for (const seed of SEEDS) {
      const w = walkedOf(seed);
      const { graph } = w;
      const { generated, misjudged, unsound, expected } = reader(graph);
      if (w.second === undefined || misjudged(w)) continue;
      checked++;
      expect(unsound(w, w.second), `seed ${seed}`).toEqual([]);
      const ids = expected(w, w.second);
      if (ids === undefined) continue;
      complete++;
      const stands = idsOf(w.second).filter(generated);
      expect(stands, `seed ${seed}`).toEqual(ids);
    }
    expect(checked).toBeGreaterThan(200);
    expect(complete).toBeGreaterThan(60);
  });

  it("[BUILD-045] what only the second walk grants keeps each preset pick whose place nothing takes", () => {
    let checked = 0;
    for (const seed of SEEDS) {
      for (const order of [undefined, seed + 1, seed + 7]) {
        const w = walkedOf(seed, order);
        const { misjudged, lostPicks } = reader(w.graph);
        if (w.second === undefined || misjudged(w)) continue;
        checked++;
        const label = `seed ${seed}, order ${order}`;
        expect(lostPicks(w, w.second), label).toEqual([]);
      }
    }
    expect(checked).toBeGreaterThan(600);
  });

  it("[BUILD-045] the order of grants, picks and entities decides nothing where it decides nothing in the first walk", () => {
    let [compared, counted] = [0, 0];
    for (const seed of SEEDS) {
      const w = walkedOf(seed);
      const { graph } = w;
      if (waits(graph)) continue;
      const { misjudged, settledFirst } = reader(graph);
      for (const order of [seed + 1, seed + 7]) {
        const x = walkedOf(seed, order);
        if (misjudged(w) || misjudged(x)) continue;
        if (settledFirst(w) !== settledFirst(x)) continue;
        // Which of two lineage feats takes the one place follows the order of the grants.
        if ([w, x].some(({ second }) => second?.refusedChecks.size)) continue;
        const [one, two] = [w.second ?? w.first, x.second ?? x.first];
        if (cutsGift(one) || cutsGift(two)) continue;
        if (w.second && holdsBack(graph, one)) continue;
        compared++;
        const cut = new Set([...cutAt(graph, one), ...cutAt(graph, two)]);
        const uncut = (r: GraphRun): string[] =>
          copiesOf(r).filter((id) => !cut.has(id));
        counted += cut.size === 0 ? 1 : 0;
        expect(idsOf(two), `seed ${seed}`).toEqual(idsOf(one));
        expect(uncut(two), `seed ${seed}`).toEqual(uncut(one));
        expect(trainedIn(two), `seed ${seed}`).toEqual(trainedIn(one));
      }
    }
    expect(compared).toBeGreaterThan(200);
    expect(counted).toBeGreaterThan(150);
  });
});

describe("temporary gains", () => {
  const OPTIONS = TemporaryLimit.PERMANENT_OPTIONS;
  const ANY = TemporaryLimit.ANY_OPTION;
  const given = (id: string, effects: JsonObject[] = [], extra = {}) =>
    feat(id, "GENERAL", extra, effects);
  /** Both walks, the second there because of a feat to doubt. */
  const bothWalks = (entities: JsonObject[], how: Play = {}) =>
    run([...entities, doubt()], {
      ...how,
      background: [...(how.background ?? []), DOUBT],
    });
  /** The same for both walks: the limit of each instance of `id`, and the limit it is held under, if only so. */
  const limits = (w: Walks, id: string) => {
    const [a, b] = [w.first, secondOf(w)].map((r) => ({
      copies: instancesOf(r, id).map((i) => i.temporary),
      held: r.state.onlyTemporary?.get(id),
    }));
    expect(b).toEqual(a);
    return a;
  };
  const temporary = (limit: TemporaryLimit) => ({
    copies: [limit],
    held: limit,
  });
  const permanent = { copies: [undefined], held: undefined };
  const training = (w: Walks, name: string) => {
    const [a, b] = [w.first, secondOf(w)].map((r) =>
      r.state.trainings
        .filter((t) => t.selector === `skill.${name}`)
        .map((t) => t.temporary),
    );
    expect(b).toEqual(a);
    return a;
  };
  const skills = ["one", "two", "three"].map((n) =>
    skill(n, "ATTRIBUTE_WISDOM"),
  );
  const pickIn = (slot: string, ...picks: Pick[]) => ({
    slot,
    level: 1,
    picks,
  });
  const chosen = (id: string, kind = "FEAT"): JsonObject => ({
    ...choose(id, kind),
  });

  it("[BUILD-058] what a temporary grant gives is temporary at any depth, and what a permanent one gives is not", () => {
    const w = bothWalks(
      [
        ...skills,
        given("feat.outer", [
          grantFixed("inner", "feat.inner"),
          trainSkill("train", "skill.one"),
        ]),
        given("feat.inner", [trainSkill("train", "skill.two")]),
        given("feat.plain", [trainSkill("train", "skill.three")]),
      ],
      {
        background: [
          temporarily(grantFixed("outer", "feat.outer")),
          grantFixed("plain", "feat.plain"),
        ],
      },
    );
    expect(limits(w, "feat.outer")).toEqual(temporary(OPTIONS));
    expect(limits(w, "feat.inner")).toEqual(temporary(OPTIONS));
    expect(limits(w, "feat.plain")).toEqual(permanent);
    expect(training(w, "one")).toEqual([OPTIONS]);
    expect(training(w, "two")).toEqual([OPTIONS]);
    expect(training(w, "three")).toEqual([undefined]);
  });

  it("[BUILD-045] [BUILD-058] an unverified permanent copy beside a verified temporary one isn't unverified, nor what it grants", () => {
    const both = given("feat.both", [
      grantFixed("below", "feat.below"),
      grantFixed("loose", "feat.loose"),
    ]);
    const entities = [
      both,
      given("feat.below"),
      feat("feat.loose", "GENERAL", TEXT_ONLY),
      doubt([grantFixed("give", "feat.both")]),
    ];
    const lent = temporarily(grantFixed("lent", "feat.both"));
    const marks = (...background: JsonObject[]) => {
      const w = run(entities, { background });
      return ["feat.both", "feat.below", "feat.loose"].map(w.marks);
    };
    expect(marks(lent, DOUBT)).toEqual([[false, false], [false], [true]]);
    expect(marks(DOUBT, lent)).toEqual([[false, false], [false], [true]]);
    expect(marks(DOUBT)).toEqual([[true], [true], [true]]);
  });

  it("[BUILD-045] [BUILD-058] each copy of a repeatable feat is unverified by its own source", () => {
    const pick = { slot: "feat.both/skill", level: 1, picks: ["skill.one"] };
    const w = run(
      [
        ...skills,
        given(
          "feat.both",
          [
            {
              id: "skill",
              activation: "ACTIVATION_PASSIVE",
              choiceSet: {
                id: "skill",
                count: { constant: 1 },
                filter: { kind: "ENTITY_KIND_SKILL" },
                distinctAcrossInstances: true,
              },
            },
          ],
          { repeatable: true },
        ),
        doubt([grantFixed("give", "feat.both")]),
      ],
      {
        background: [temporarily(grantFixed("lent", "feat.both")), DOUBT],
        choices: [pick, { ...pick, slot: "feat.doubt/give@1>feat.both/skill" }],
      },
    );
    const states = [...(w.first.state.instances?.values() ?? [])];
    expect(
      states.filter((i) => i.owner.entityId === "feat.both" && i.unapplied),
    ).toHaveLength(1);
    expect(w.marks("feat.both")).toEqual([false, true]);
  });

  it("[BUILD-058] the stricter of two nested limits holds, whichever is the outer one", () => {
    const nested = (
      outer: "PERMANENT_OPTIONS" | "ANY_OPTION",
      inner: "PERMANENT_OPTIONS" | "ANY_OPTION",
    ) =>
      bothWalks(
        [
          ...skills,
          given("feat.outer", [
            temporarily(grantFixed("inner", "feat.inner"), inner),
            temporarily(trainSkill("train", "skill.one"), inner),
          ]),
          given("feat.inner"),
        ],
        { background: [temporarily(grantFixed("o", "feat.outer"), outer)] },
      );
    const strictOutside = nested("ANY_OPTION", "PERMANENT_OPTIONS");
    expect(limits(strictOutside, "feat.outer")).toEqual(temporary(ANY));
    expect(limits(strictOutside, "feat.inner")).toEqual(temporary(ANY));
    expect(training(strictOutside, "one")).toEqual([ANY]);
    const strictInside = nested("PERMANENT_OPTIONS", "ANY_OPTION");
    expect(limits(strictInside, "feat.outer")).toEqual(temporary(OPTIONS));
    expect(limits(strictInside, "feat.inner")).toEqual(temporary(ANY));
    expect(training(strictInside, "one")).toEqual([ANY]);
  });

  it("[BUILD-058] a temporary training is temporary, whatever its owner is", () => {
    const w = bothWalks(skills, {
      background: [
        temporarily(trainSkill("a", "skill.one")),
        trainSkill("b", "skill.two"),
      ],
    });
    expect(training(w, "one")).toEqual([OPTIONS]);
    expect(training(w, "two")).toEqual([undefined]);
  });

  it("[BUILD-058] the picks of a temporary choice are temporary, whatever effect reads them", () => {
    const w = bothWalks(
      [
        ...skills,
        given("feat.picked", [trainSkill("train", "skill.two")]),
        given("feat.other"),
      ],
      {
        background: [
          temporarily(chosen("feats"), "ANY_OPTION"),
          grantPicks("grant", "feats"),
          chosen("more"),
          grantPicks("grant-more", "more"),
          temporarily(chosen("skills", "SKILL")),
          trainPicked("train-it", "skills", "ON_REDUNDANT_NONE"),
        ],
        choices: [
          pickIn("background.fixture/feats", "feat.picked"),
          pickIn("background.fixture/more", "feat.other"),
          pickIn("background.fixture/skills", "skill.one"),
        ],
      },
    );
    expect(limits(w, "feat.picked")).toEqual(temporary(ANY));
    expect(limits(w, "feat.other")).toEqual(permanent);
    expect(training(w, "one")).toEqual([OPTIONS]);
    expect(training(w, "two")).toEqual([ANY]);
  });

  it("[BUILD-058] a Lore topic is temporary when only temporary choices give it", () => {
    const topicOf = (id: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id,
        count: { constant: 1 },
        filter: { kind: "ENTITY_KIND_SKILL" },
        allowLoreTopic: true,
      },
    });
    const w = bothWalks([], {
      background: [
        temporarily(topicOf("passing"), "ANY_OPTION"),
        topicOf("lasting"),
        trainSkill("train", "skill.lore"),
      ],
      choices: [
        pickIn("background.fixture/passing", { lore: "Moss" }),
        pickIn("background.fixture/lasting", { lore: "Rust" }),
      ],
    });
    const topics = w.first.state.trainings
      .filter((t) => ["lore.moss", "lore.rust"].includes(t.selector))
      .map((t) => [t.selector, t.temporary]);
    expect(topics).toEqual([
      ["lore.moss", ANY],
      ["lore.rust", undefined],
    ]);
    // Two choices that pick one topic: the least strict limit holds, and none when one choice is permanent.
    const shared = (first: JsonObject, second: JsonObject) =>
      bothWalks([], {
        background: [first, second, trainSkill("train", "skill.lore")],
        choices: ["passing", "lasting"].map((id) =>
          pickIn(`background.fixture/${id}`, { lore: "Moss" }),
        ),
      })
        .first.state.trainings.filter((t) => t.selector === "lore.moss")
        .map((t) => t.temporary);
    const passing = temporarily(topicOf("passing"), "ANY_OPTION");
    expect(shared(passing, temporarily(topicOf("lasting")))).toContain(OPTIONS);
    expect(shared(passing, temporarily(topicOf("lasting")))).not.toContain(ANY);
    expect(shared(passing, topicOf("lasting"))).toContain(undefined);
    expect(shared(passing, topicOf("lasting"))).not.toContain(ANY);
  });

  it("[BUILD-058] a replacement has the strictest limit of the redundant topics", () => {
    const topicOf = (id: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id,
        count: { constant: 1 },
        filter: { kind: "ENTITY_KIND_SKILL" },
        allowLoreTopic: true,
      },
    });
    const strict = temporarily(topicOf("strict"), "ANY_OPTION");
    const mild = temporarily(topicOf("mild"));
    for (const choices of [
      [strict, mild],
      [mild, strict],
    ]) {
      // The first grant trains both topics, so the second is redundant on each.
      const w = bothWalks(skills, {
        background: [
          ...choices,
          trainSkill("train", "skill.lore"),
          trainSkill("again", "skill.lore", "ON_REDUNDANT_CHOOSE_ANY_SKILL"),
        ],
        choices: [
          pickIn("background.fixture/strict", { lore: "Moss" }),
          pickIn("background.fixture/mild", { lore: "Rust" }),
          pickIn("background.fixture/again", "skill.one", "skill.two"),
        ],
      });
      expect(training(w, "one")).toEqual([ANY]);
      expect(training(w, "two")).toEqual([ANY]);
    }
  });

  it("[BUILD-058] an entity in place of a redundant topic has the limit of the topic's choice, fixed or picked", () => {
    const topicOf = (id: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id,
        count: { constant: 1 },
        filter: { kind: "ENTITY_KIND_SKILL" },
        allowLoreTopic: true,
      },
    });
    const spare = (topic: JsonObject, redundantGrant: JsonObject) => {
      const again = trainSkill("again", "skill.lore");
      return limits(
        bothWalks([given("feat.spare")], {
          background: [
            topic,
            chosen("spares"),
            trainSkill("train", "skill.lore"),
            {
              ...again,
              grantProficiency: {
                ...(again["grantProficiency"] as JsonObject),
                onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
                redundantGrant,
              },
            },
          ],
          choices: [
            pickIn("background.fixture/topic", { lore: "Moss" }),
            pickIn("background.fixture/spares", "feat.spare"),
          ],
        }),
        "feat.spare",
      );
    };
    for (const grant of [{ entityId: "feat.spare" }, { choiceId: "spares" }]) {
      expect(spare(topicOf("topic"), grant)).toEqual(permanent);
      expect(spare(temporarily(topicOf("topic"), "ANY_OPTION"), grant)).toEqual(
        temporary(ANY),
      );
    }
  });

  it("[BUILD-058] a preset from a temporary choice keeps its limit, at any depth", () => {
    const skillChoice = (id: string) => chosen(id, "SKILL");
    const topicChoice = (id: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id,
        count: { constant: 1 },
        filter: { kind: "ENTITY_KIND_SKILL" },
        allowLoreTopic: true,
      },
    });
    const preset = (id: string, feature: string, fromChoice: string) =>
      grantFixed(id, feature, { presets: [{ choiceId: "in", fromChoice }] });
    const marks = (
      choice: (id: string) => JsonObject,
      train: JsonObject,
      pick: Pick,
      key: string,
      limit?: "PERMANENT_OPTIONS" | "ANY_OPTION",
    ) => {
      const day = choice("day");
      const w = bothWalks(
        [
          ...skills,
          given("feat.outer", [
            choice("in"),
            preset("next", "feat.inner", "in"),
          ]),
          given("feat.inner", [choice("in"), train]),
        ],
        {
          background: [
            limit === undefined ? day : temporarily(day, limit),
            preset("outer", "feat.outer", "day"),
          ],
          choices: [pickIn("background.fixture/day", pick)],
        },
      );
      expect(limits(w, "feat.inner")).toEqual(permanent);
      return [w.first, secondOf(w)].map(({ state }) =>
        state.trainings
          .filter((x) => x.selector === key)
          .map((x) => x.temporary),
      );
    };
    const picks = trainPicked("train", "in", "ON_REDUNDANT_NONE");
    const topics = trainSkill("train", "skill.lore");
    for (const [name, limit] of [
      ["PERMANENT_OPTIONS", OPTIONS],
      ["ANY_OPTION", ANY],
      [undefined, undefined],
    ] as const) {
      expect(marks(skillChoice, picks, "skill.one", "skill.one", name)).toEqual(
        [[limit], [limit]],
      );
      expect(
        marks(topicChoice, topics, { lore: "Moss" }, "lore.moss", name),
      ).toEqual([[limit], [limit]]);
    }
  });

  it("[BUILD-058] a mirror gives the rank of a permanent training as permanent beside a temporary one, in either order", () => {
    const at = (key: string) => ({ target: "SELECTOR_TARGET_SKILL", key });
    const follows: JsonObject = {
      id: "follows",
      activation: "ACTIVATION_PASSIVE",
      mirrorProficiency: {
        from: at("skill.one"),
        to: at("skill.two"),
        minRank: "PROFICIENCY_RANK_TRAINED",
      },
    };
    const train = (id: string, rank: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      grantProficiency: {
        selector: at("skill.one"),
        rank: `PROFICIENCY_RANK_${rank}`,
        onRedundant: "ON_REDUNDANT_NONE",
      },
    });
    const marks = (background: JsonObject[]) => {
      const w = bothWalks(skills, { background });
      return [w.first, secondOf(w)].map(({ state }) => [
        trainingsOf(state, "skill.two").map((t) => [t.rank, t.temporary]),
        keyedTrainings(state)
          .filter((t) => t.selector === "skill.two")
          .map((t) => [t.rank, t.temporary]),
      ]);
    };
    const lasting = train("lasting", "TRAINED");
    const better = temporarily(train("better", "EXPERT"));
    const same = temporarily(train("same", "TRAINED"));
    for (const flip of [false, true]) {
      const both = (passing: JsonObject) =>
        flip ? [passing, lasting, follows] : [lasting, passing, follows];
      for (const found of marks(both(better)).flat())
        expect(found).toEqual([
          [1, undefined],
          [2, OPTIONS],
        ]);
      for (const found of marks(both(same)).flat())
        expect(found).toContainEqual([1, undefined]);
    }
    for (const found of marks([better, follows]).flat())
      expect(found).toEqual([[2, OPTIONS]]);
  });

  it("[BUILD-058] the feat in a temporary slot is temporary, and so is what it gives", () => {
    const slot = (id: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      grantFeatSlot: { category: "FEAT_CATEGORY_GENERAL", level: 1 },
    });
    const w = bothWalks(
      [
        ...skills,
        given("feat.slotted", [trainSkill("train", "skill.one")]),
        given("feat.kept"),
      ],
      {
        background: [temporarily(slot("passing")), slot("lasting")],
        choices: [
          pickIn("background.fixture/passing", "feat.slotted"),
          pickIn("background.fixture/lasting", "feat.kept"),
        ],
      },
    );
    expect(limits(w, "feat.slotted")).toEqual(temporary(OPTIONS));
    expect(training(w, "one")).toEqual([OPTIONS]);
    expect(limits(w, "feat.kept")).toEqual(permanent);
  });

  it("[BUILD-058] what replaces a redundant temporary training is temporary", () => {
    const w = bothWalks([...skills, given("feat.instead")], {
      background: [
        trainSkill("first", "skill.one"),
        temporarily(
          trainSkill("again", "skill.one", "ON_REDUNDANT_CHOOSE_ANY_SKILL"),
        ),
        temporarily({
          ...trainSkill("third", "skill.one"),
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.one" },
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
            redundantGrant: { entityId: "feat.instead" },
          },
        }),
      ],
      choices: [pickIn("background.fixture/again", "skill.two")],
    });
    expect(training(w, "two")).toEqual([OPTIONS]);
    expect(limits(w, "feat.instead")).toEqual(temporary(OPTIONS));
  });

  it("[BUILD-058] the picks of a temporary choice that replace a redundant permanent training are temporary", () => {
    const marks = (day: JsonObject) => {
      const w = bothWalks(
        [...skills, given("feat.instead", [trainSkill("train", "skill.two")])],
        {
          background: [
            day,
            trainSkill("first", "skill.one"),
            {
              ...trainSkill("again", "skill.one"),
              grantProficiency: {
                selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.one" },
                rank: "PROFICIENCY_RANK_TRAINED",
                onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
                redundantGrant: { choiceId: "day" },
              },
            },
          ],
          choices: [pickIn("background.fixture/day", "feat.instead")],
        },
      );
      expect(training(w, "one")).not.toContain(OPTIONS);
      return [limits(w, "feat.instead"), training(w, "two")];
    };
    expect(marks(temporarily(chosen("day")))).toEqual([
      temporary(OPTIONS),
      [OPTIONS],
    ]);
    expect(marks(chosen("day"))).toEqual([permanent, [undefined]]);
  });

  describe("an effect whose `when` reads the pick of a temporary choice", () => {
    const way: JsonObject = {
      id: "way",
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id: "way",
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "x", label: "x" },
            { id: "y", label: "y" },
          ],
        },
      },
    };
    const reading = (kind: string, choiceId: string, value: string) => ({
      term: { kind: `TERM_KIND_CHOICE_${kind}`, choiceId, value },
    });
    const ofOption = reading("OPTION", "way", "x");
    const ofEntity = reading("EQUALS", "feats", "feat.picked");
    // Each holds for the picks below; the last two read the choice under a negation and at depth.
    const forms: JsonObject[] = [
      ofOption,
      ofEntity,
      { not: reading("OPTION", "way", "y") },
      { any: { items: [{ all: { items: [ofEntity] } }] } },
    ];
    const slot: JsonObject = {
      id: "slot",
      activation: "ACTIVATION_PASSIVE",
      grantFeatSlot: { category: "FEAT_CATEGORY_GENERAL", level: 1 },
    };
    const walks = (
      lent: boolean,
      effects: JsonObject[],
      slots: ReturnType<typeof pickIn>[] = [],
    ) => {
      const day = (choice: JsonObject) =>
        lent ? temporarily(choice, "ANY_OPTION") : choice;
      return bothWalks(
        [
          ...skills,
          given("feat.picked"),
          given("feat.given"),
          given("feat.needy", [], {
            prerequisites: {
              term: {
                kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
                selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.one" },
                rank: "PROFICIENCY_RANK_TRAINED",
              },
            },
          }),
        ],
        {
          background: [day(way), day(chosen("feats")), ...effects],
          choices: [
            pickIn("background.fixture/way", { option: "x" }),
            pickIn("background.fixture/feats", "feat.picked"),
            ...slots,
          ],
        },
      );
    };

    it("[BUILD-058] gives a training with the limit of the choice", () => {
      for (const when of forms) {
        const effects = [{ ...trainSkill("t", "skill.one"), when }];
        expect(training(walks(true, effects), "one")).toEqual([ANY]);
        expect(training(walks(false, effects), "one")).toEqual([undefined]);
      }
    });

    it("[BUILD-058] grants an entity with the limit of the choice", () => {
      for (const when of forms) {
        const effects = [{ ...grantFixed("g", "feat.given"), when }];
        expect(limits(walks(true, effects), "feat.given")).toEqual(
          temporary(ANY),
        );
        expect(limits(walks(false, effects), "feat.given")).toEqual(permanent);
      }
    });

    it("[BUILD-058] opens a feat slot with the limit of the choice", () => {
      const pick = pickIn("background.fixture/slot", "feat.given");
      for (const when of forms) {
        const effects = [{ ...slot, when }];
        expect(limits(walks(true, effects, [pick]), "feat.given")).toEqual(
          temporary(ANY),
        );
        expect(limits(walks(false, effects, [pick]), "feat.given")).toEqual(
          permanent,
        );
      }
    });

    it("[BUILD-058] opens a choice whose picks have the limit of the choice it reads", () => {
      const pick = pickIn("background.fixture/more", "feat.given");
      const effects = [
        { ...chosen("more"), when: ofOption },
        grantPicks("grant-more", "more"),
      ];
      expect(limits(walks(true, effects, [pick]), "feat.given")).toEqual(
        temporary(ANY),
      );
      expect(limits(walks(false, effects, [pick]), "feat.given")).toEqual(
        permanent,
      );
    });

    it("[BUILD-058] supports no permanent feat's prerequisite", () => {
      for (const when of forms) {
        const effects = [
          { ...trainSkill("t", "skill.one"), when },
          { ...slot, id: "free" },
        ];
        const pick = pickIn("background.fixture/free", "feat.needy");
        const needs = (lent: boolean) =>
          walks(lent, effects, [pick]).problems.filter(
            ({ kind }) => kind === "prerequisite-not-met",
          ).length;
        expect(needs(true)).toBe(1);
        expect(needs(false)).toBe(0);
      }
    });

    it("[BUILD-058] has the strictest limit of the choices it reads, and ends when choices read each other", () => {
      const { state } = bothWalks([...skills, given("feat.picked")], {
        background: [
          temporarily({ ...way, when: reading("OPTION", "other", "x") }),
          {
            ...way,
            id: "other",
            choiceSet: { ...(way["choiceSet"] as JsonObject), id: "other" },
            when: ofOption,
          },
          temporarily(chosen("feats"), "ANY_OPTION"),
          {
            ...trainSkill("both", "skill.one"),
            when: { all: { items: forms } },
          },
          {
            ...trainSkill("one", "skill.one"),
            when: reading("OPTION", "other", "x"),
          },
          {
            id: "pool",
            activation: "ACTIVATION_PASSIVE",
            grantFeatPool: { traits: ["faraway"] },
            when: ofEntity,
          },
        ],
      }).first;
      const owner = { entityId: "background.fixture" };
      const background = state.entities.get(owner.entityId);
      const limitOf = (id: string) => {
        const effect = background?.effects.find((e) => e.id === id);
        if (background === undefined || effect === undefined)
          throw new Error(`The background has no effect ${id}.`);
        return effectLimit(background, effect, state, owner);
      };
      expect(limitOf("both")).toBe(ANY);
      expect(limitOf("one")).toBe(OPTIONS);
      expect(limitOf("pool")).toBe(ANY);
    });
  });

  it("[BUILD-058] a feat pool from a temporary choice has the limit of the choice", () => {
    const limitOf = (day: JsonObject) => {
      const { state } = bothWalks([], {
        background: [
          day,
          {
            id: "pool",
            activation: "ACTIVATION_PASSIVE",
            grantFeatPool: { fromChoice: "day" },
          },
        ],
      }).first;
      const owner = { entityId: "background.fixture" };
      const background = state.entities.get(owner.entityId);
      const pool = background?.effects.find(({ id }) => id === "pool");
      if (background === undefined || pool === undefined)
        throw new Error("The background has no feat pool.");
      return effectLimit(background, pool, state, owner);
    };
    expect(limitOf(temporarily(chosen("day", "ANCESTRY"), "ANY_OPTION"))).toBe(
      ANY,
    );
    expect(limitOf(chosen("day", "ANCESTRY"))).toBeUndefined();
  });

  it("[BUILD-058] an entity with a permanent grant as well is not held only temporarily, in either order", () => {
    const passing = temporarily(grantFixed("passing", "feat.both"));
    const lasting = grantFixed("lasting", "feat.both");
    for (const background of [
      [passing, lasting],
      [lasting, passing],
    ]) {
      for (const extra of [{}, { repeatable: true }]) {
        const w = bothWalks([given("feat.both", [], extra)], { background });
        for (const r of [w.first, secondOf(w)])
          expect(r.state.onlyTemporary?.has("feat.both")).toBe(false);
      }
    }
  });

  it("[BUILD-058] an entity held only through temporary grants is under the least strict of their limits, in either order", () => {
    const passing = [
      temporarily(grantFixed("a", "feat.both")),
      temporarily(grantFixed("b", "feat.both"), "ANY_OPTION"),
    ];
    for (const background of [passing, passing.toReversed()]) {
      for (const extra of [{}, { repeatable: true }]) {
        const w = bothWalks([given("feat.both", [], extra)], { background });
        expect(limits(w, "feat.both")?.held).toBe(OPTIONS);
      }
    }
  });

  it("[BUILD-058] a grant whose feat is dropped or refused holds nothing", () => {
    const w = bothWalks(
      [
        given("feat.need", [], { prerequisites: FAILS.prerequisites }),
        feat("feat.line-a", "GENERAL", {}, [], LINEAGE),
        feat("feat.line-b", "GENERAL", {}, [], LINEAGE),
      ],
      {
        background: [
          temporarily(grantFixed("lost", "feat.need")),
          grantFixed("line", "feat.line-a"),
          temporarily(grantFixed("refused", "feat.line-b")),
        ],
      },
    );
    for (const id of ["feat.need", "feat.line-b"])
      expect(limits(w, id)).toEqual({ copies: [], held: undefined });
  });

  it("[BUILD-058] an item that a temporary grant gives is temporary, and a permanent like grant holds it for good", () => {
    const lamp = item(
      "lamp",
      {},
      { effects: [trainSkill("train", "skill.one")] },
    );
    const passing = temporarily(grantFixed("a", "item.lamp"));
    const alone = bothWalks([...skills, lamp], { background: [passing] });
    expect(limits(alone, "item.lamp")).toEqual(temporary(OPTIONS));
    expect(training(alone, "one")).toEqual([OPTIONS]);
    const both = bothWalks([...skills, lamp], {
      background: [passing, grantFixed("b", "item.lamp")],
    });
    expect(limits(both, "item.lamp")?.held).toBeUndefined();
    const stricterFirst = bothWalks([...skills, lamp], {
      background: [
        temporarily(grantFixed("a", "item.lamp"), "ANY_OPTION"),
        temporarily(grantFixed("b", "item.lamp")),
      ],
    });
    expect(limits(stricterFirst, "item.lamp")?.held).toBe(OPTIONS);
  });

  it("[BUILD-058] a sense that only a temporary feat gives is held only temporarily", () => {
    const sense = (id: string): JsonObject => ({
      id: "sense",
      activation: "ACTIVATION_PASSIVE",
      grantSense: { senseId: id },
    });
    const senses = ["sense.hum", "sense.tap"].map((id) =>
      entity(id, { sense: {} }),
    );
    const grants = [
      temporarily(grantFixed("a", "feat.hum")),
      temporarily(grantFixed("b", "feat.tap")),
      grantFixed("c", "feat.tap-too"),
    ];
    for (const background of [grants, grants.toReversed()]) {
      const w = bothWalks(
        [
          ...senses,
          given("feat.hum", [sense("sense.hum")]),
          given("feat.tap", [sense("sense.tap")]),
          given("feat.tap-too", [sense("sense.tap")]),
        ],
        { background },
      );
      expect(limits(w, "sense.hum")).toEqual({ copies: [], held: OPTIONS });
      expect(limits(w, "sense.tap")).toEqual({ copies: [], held: undefined });
    }
  });

  it("[BUILD-058] so are the movements and languages that only a temporary feat gives", () => {
    const passive = { activation: "ACTIVATION_PASSIVE" };
    const w = bothWalks(
      [
        entity("movement.drift", { movement: {} }),
        entity("language.hum", { language: {} }),
        entity("language.tap", { language: {} }),
        given("feat.guest", [
          {
            id: "speed",
            ...passive,
            setSpeed: {
              movementId: "movement.drift",
              value: { constant: 10 },
            },
          },
          {
            id: "talk",
            ...passive,
            grantLanguage: {
              fixed: ["language.hum"],
              choiceCount: { constant: 1 },
            },
          },
        ]),
      ],
      {
        background: [temporarily(grantFixed("guest", "feat.guest"))],
        choices: [pickIn("feat.guest/talk", "language.tap")],
      },
    );
    for (const id of ["movement.drift", "language.hum", "language.tap"])
      expect(limits(w, id)).toEqual({ copies: [], held: OPTIONS });
  });

  it("[BUILD-014] a later permanent grant of a temporarily trained skill opens no replacement, and one of a permanently trained skill does", () => {
    const replacement = (first: JsonObject) => {
      const w = bothWalks(
        [
          ...skills,
          given("feat.first", [trainSkill("train", "skill.one")]),
          given("feat.second", [
            trainSkill("again", "skill.one", "ON_REDUNDANT_CHOOSE_SKILL"),
          ]),
        ],
        { background: [first, grantFixed("second", "feat.second")] },
      );
      const [a, b] = [w.first, secondOf(w)].map((r) =>
        r.defs
          .filter((d) => d.slot === "feat.second/again")
          .map((d) => d.options()),
      );
      expect(b).toEqual(a);
      return a;
    };
    const first = grantFixed("first", "feat.first");
    expect(replacement(temporarily(first))).toEqual([]);
    expect(replacement(first)).toEqual([["skill.three", "skill.two"]]);
  });

  it("[BUILD-058] a philosophy that the character worships is not held only temporarily", () => {
    const creed = entity("philosophy.creed", { philosophy: {} });
    const background = [temporarily(grantFixed("creed", "philosophy.creed"))];
    const held = (how: Play) =>
      limits(bothWalks([creed], { background, ...how }), "philosophy.creed")
        ?.held;
    expect(held({})).toBe(OPTIONS);
    expect(
      held({ choices: [pickIn("character/deity", "philosophy.creed")] }),
    ).toBeUndefined();
  });

  it("[BUILD-058] weapon and armor trainings, familiarity and mirrors of a temporary feat are temporary", () => {
    const passive = { activation: "ACTIVATION_PASSIVE" };
    const martial = { categories: ["WEAPON_CATEGORY_MARTIAL"] };
    const weapon = {
      target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
      weapon: martial,
    };
    const effects: JsonObject[] = [
      {
        id: "gear",
        ...passive,
        grantProficiency: {
          selector: weapon,
          rank: "PROFICIENCY_RANK_TRAINED",
          onRedundant: "ON_REDUNDANT_NONE",
        },
      },
      { id: "known", ...passive, weaponFamiliarity: { weapon: [martial] } },
      {
        id: "worn",
        ...passive,
        armorFamiliarity: {
          armor: [{ categories: ["ARMOR_CATEGORY_MEDIUM"] }],
        },
      },
      {
        id: "follows",
        ...passive,
        mirrorProficiency: {
          from: weapon,
          to: { target: "SELECTOR_TARGET_SKILL", key: "skill.one" },
          minRank: "PROFICIENCY_RANK_TRAINED",
        },
      },
    ];
    const marks = (grant: JsonObject) => {
      const w = bothWalks([...skills, given("feat.arms", effects)], {
        background: [grant],
      });
      const { state } = secondOf(w);
      const own = <T extends { source: string; temporary?: TemporaryLimit }>(
        all: readonly T[] | undefined,
      ) => all?.filter((t) => t.source === "feat.arms").map((t) => t.temporary);
      return [
        own(state.gearTrainings),
        own(state.weaponFamiliarity),
        own(state.armorFamiliarity),
        own(state.mirrors),
        trainingsOf(state, "skill.one").map((t) => t.temporary),
      ];
    };
    const grant = grantFixed("arms", "feat.arms");
    expect(marks(temporarily(grant))).toEqual(
      Array.from({ length: 5 }, () => [OPTIONS]),
    );
    expect(marks(grant)).toEqual(Array.from({ length: 5 }, () => [undefined]));
  });

  it("[BUILD-058] a proficiency that reads a temporary choice of weapons is temporary, but not one beside it", () => {
    const passive = { activation: "ACTIVATION_PASSIVE" };
    const picked = (id: string): JsonObject => ({ fromChoice: id });
    const weapon = (match: JsonObject) => ({
      target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
      weapon: match,
    });
    const reads = (id: string): JsonObject[] => [
      {
        id: `gear-${id}`,
        ...passive,
        grantProficiency: {
          selector: weapon(picked(id)),
          rank: "PROFICIENCY_RANK_TRAINED",
          onRedundant: "ON_REDUNDANT_NONE",
        },
      },
      {
        id: `to-${id}`,
        ...passive,
        mirrorProficiency: {
          from: weapon({ categories: ["WEAPON_CATEGORY_SIMPLE"] }),
          to: weapon(picked(id)),
          minRank: "PROFICIENCY_RANK_TRAINED",
        },
      },
      {
        id: `from-${id}`,
        ...passive,
        mirrorProficiency: {
          from: weapon(picked(id)),
          to: { target: "SELECTOR_TARGET_SKILL", key: "skill.one" },
          minRank: "PROFICIENCY_RANK_TRAINED",
        },
      },
    ];
    const grantOfArms = grantFixed("arms", "feat.arms");
    for (const [grant, choice, rest] of [
      [grantOfArms, "ANY_OPTION", undefined],
      [temporarily(grantOfArms), "ANY_OPTION", OPTIONS],
      [temporarily(grantOfArms, "ANY_OPTION"), "PERMANENT_OPTIONS", ANY],
    ] as const) {
      const { state } = bothWalks(
        [
          ...skills,
          given("feat.arms", [
            temporarily(chosen("passing", "ITEM"), choice),
            chosen("lasting", "ITEM"),
            {
              id: "known",
              ...passive,
              weaponFamiliarity: {
                weapon: [picked("passing"), picked("lasting")],
              },
            },
            ...reads("passing"),
            ...reads("lasting"),
          ]),
        ],
        { background: [grant] },
      ).first;
      const own = (
        all: readonly { source: string; temporary?: unknown }[] = [],
      ) => all.filter((t) => t.source === "feat.arms").map((t) => t.temporary);
      expect(own(state.gearTrainings)).toEqual([ANY, rest]);
      expect(
        Object.fromEntries(
          (state.mirrors ?? []).map(({ from, to, temporary }) => [
            `${from.weapon?.fromChoice}/${to.weapon?.fromChoice}`,
            temporary,
          ]),
        ),
      ).toEqual({
        "/passing": ANY,
        "passing/undefined": ANY,
        "/lasting": rest,
        "lasting/undefined": rest,
      });
      expect(own(state.weaponFamiliarity)).toEqual([...new Set([ANY, rest])]);
    }
  });

  describe("what a temporary gain supports", () => {
    const trainedIn = (name: string): JsonObject => ({
      term: {
        kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
        selector: { target: "SELECTOR_TARGET_SKILL", key: `skill.${name}` },
        rank: "PROFICIENCY_RANK_TRAINED",
      },
    });
    const holding = (id: string): JsonObject => ({
      term: { kind: "TERM_KIND_HAS_ENTITY", value: id },
    });
    const slot = (id: string, category = "GENERAL"): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      grantFeatSlot: { category: `FEAT_CATEGORY_${category}`, level: 1 },
    });
    const inSlot = (id: string, ...picks: Pick[]) =>
      pickIn(`background.fixture/${id}`, ...picks);
    const copies = (w: Walks, id: string) => limits(w, id)?.copies;
    const passingTraining = temporarily(trainSkill("t", "skill.one"));
    const lastingTraining = trainSkill("p", "skill.one");

    it("[BUILD-058] a permanent pick or grant needs a permanent training, a temporary one any but the strictest", () => {
      const needy = given("feat.needy", [], {
        prerequisites: trainedIn("one"),
      });
      const kept = (
        trainings: JsonObject[],
        lent: boolean,
        picked: boolean,
      ) => {
        const effect = picked ? slot("s") : grantFixed("s", "feat.needy");
        return copies(
          bothWalks([...skills, needy], {
            background: [...trainings, lent ? temporarily(effect) : effect],
            choices: picked ? [inSlot("s", "feat.needy")] : [],
          }),
          "feat.needy",
        );
      };
      const strict = temporarily(trainSkill("t", "skill.one"), "ANY_OPTION");
      for (const picked of [true, false]) {
        expect(kept([passingTraining], false, picked)).toEqual([]);
        expect(kept([passingTraining], true, picked)).toEqual([OPTIONS]);
        expect(kept([strict], true, picked)).toEqual([]);
        expect(kept([strict, passingTraining], true, picked)).toEqual([
          OPTIONS,
        ]);
        inBothOrders([passingTraining, lastingTraining], (background) => {
          expect(kept([...background], false, picked)).toEqual([undefined]);
        });
      }
    });

    it("[BUILD-058] a temporary feat supports a temporary feat and no permanent one", () => {
      const next = (id: string) =>
        given(id, [], { prerequisites: holding("feat.base") });
      const w = bothWalks(
        [given("feat.base"), next("feat.lent"), next("feat.kept")],
        {
          background: [
            temporarily(grantFixed("base", "feat.base")),
            temporarily(slot("lent")),
            slot("kept"),
          ],
          choices: [inSlot("lent", "feat.lent"), inSlot("kept", "feat.kept")],
        },
      );
      expect(copies(w, "feat.lent")).toEqual([OPTIONS]);
      expect(copies(w, "feat.kept")).toEqual([]);
    });

    it("[BUILD-058] a sense that a temporary feat gives supports a temporary feat and no permanent one", () => {
      const next = given("feat.next", [], {
        prerequisites: holding("sense.far"),
      });
      const seer = given("feat.seer", [
        {
          id: "far",
          activation: "ACTIVATION_PASSIVE",
          grantSense: { senseId: "sense.far" },
        },
      ]);
      const kept = (s: JsonObject) =>
        copies(
          bothWalks([entity("sense.far", { sense: {} }), seer, next], {
            background: [temporarily(grantFixed("seer", "feat.seer")), s],
            choices: [inSlot("s", "feat.next")],
          }),
          "feat.next",
        );
      expect(kept(slot("s"))).toEqual([]);
      expect(kept(temporarily(slot("s")))).toEqual([OPTIONS]);
    });

    const passive = { activation: "ACTIVATION_PASSIVE" };
    const way: JsonObject = {
      id: "way",
      ...passive,
      choiceSet: {
        id: "way",
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "x", label: "x" },
            { id: "y", label: "y" },
          ],
        },
      },
    };
    const ofX = {
      term: { kind: "TERM_KIND_CHOICE_OPTION", choiceId: "way", value: "x" },
    };
    const trait = (value: string): JsonObject => ({
      term: { kind: "TERM_KIND_SELF_TRAIT", value },
    });
    const large = { term: { kind: "TERM_KIND_SIZE", size: "SIZE_LARGE" } };
    const arms: JsonObject = {
      target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
      key: "WEAPON_CATEGORY_ADVANCED",
    };
    const handsAtLeast = (constant: number): JsonObject => ({
      compare: {
        lhs: { ref: { kind: "REF_KIND_HANDS" } },
        op: "COMPARE_OP_GE",
        rhs: { constant },
      },
    });
    /** Each kind of fact that a predicate reads and an effect gives: the effect's kind and what reads it. */
    const facts: [string, JsonObject, JsonObject][] = [
      [
        "an entity",
        { grantEntity: { entityId: "feat.base" } },
        holding("feat.base"),
      ],
      [
        "a kind of entity",
        { grantEntity: { entityId: "damage-type.new" } },
        {
          term: {
            kind: "TERM_KIND_HAS_KIND",
            entityKind: "ENTITY_KIND_DAMAGE_TYPE",
          },
        },
      ],
      [
        "a sense",
        { grantSense: { senseId: "sense.far" } },
        holding("sense.far"),
      ],
      [
        "a language",
        { grantLanguage: { fixed: ["language.new"] } },
        holding("language.new"),
      ],
      [
        "a picked language",
        { grantLanguage: { choiceCount: { constant: 1 } } },
        holding("language.new"),
      ],
      [
        "a movement",
        { setSpeed: { movementId: "movement.fly", value: { constant: 20 } } },
        holding("movement.fly"),
      ],
      [
        "a skill's rank",
        {
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.one" },
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_NONE",
          },
        },
        trainedIn("one"),
      ],
      [
        "a weapon's rank",
        {
          grantProficiency: {
            selector: arms,
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_NONE",
          },
        },
        {
          term: {
            kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
            selector: arms,
            rank: "PROFICIENCY_RANK_TRAINED",
          },
        },
      ],
      [
        "a rank that mirrors a permanent one",
        {
          mirrorProficiency: {
            from: { target: "SELECTOR_TARGET_SKILL", key: "skill.three" },
            to: { target: "SELECTOR_TARGET_SKILL", key: "skill.two" },
            minRank: "PROFICIENCY_RANK_TRAINED",
          },
        },
        trainedIn("two"),
      ],
      ["a size", { setSize: { size: "SIZE_LARGE" } }, large],
      ["hands", { grantHands: { add: 1 } }, handsAtLeast(3)],
      ["a trait of the character", { grantSanctification: {} }, trait("holy")],
    ];

    it.each(facts)(
      "[BUILD-058] %s held only temporarily supports a temporary pick and no permanent one",
      (_, kind, needed) => {
        const next = given("feat.next", [], { prerequisites: needed });
        const lent: JsonObject = { id: "lent", ...passive, ...kind };
        const lasting: JsonObject = { id: "lasting", ...passive, ...kind };
        const lasts = temporarily(slot("s"));
        const picked =
          kind.grantSanctification === undefined
            ? "language.new"
            : { option: "holy" };
        const supports = (background: readonly JsonObject[], s: JsonObject) => {
          const w = bothWalks(
            [
              ...skills,
              entity("sense.far", { sense: {} }),
              entity("language.new", { language: {} }),
              entity("movement.fly", { movement: {} }),
              entity("damage-type.new", { damageType: {} }),
              entity("deity.sample", {
                deity: { sanctification: "SANCTIFICATION_CAN_HOLY" },
              }),
              entity("trait.holy", { trait: {} }),
              given("feat.base", [], { repeatable: true }),
              given("feat.lender", [lent]),
              next,
            ],
            {
              background: [
                trainSkill("three", "skill.three"),
                ...background,
                s,
              ],
              choices: [
                inSlot("way", { option: "x" }),
                inSlot("s", "feat.next"),
                ...(kind.grantSanctification === undefined
                  ? []
                  : [
                      {
                        slot: "character/deity",
                        level: 1,
                        picks: ["deity.sample"],
                      },
                    ]),
                inSlot("lent", picked),
                inSlot("lasting", picked),
                pickIn("feat.lender/lent", picked),
              ],
            },
          );
          // A pick whose prerequisite can also stop holding stays, with a problem.
          return w.problems.some((p) => p.kind === "prerequisite-not-met")
            ? []
            : copies(w, "feat.next");
        };
        // A temporary grant gives it, or an effect whose `when` reads the pick of a temporary choice.
        const gives = (limit?: "ANY_OPTION"): JsonObject[][] => [
          [temporarily(grantFixed("lend", "feat.lender"), limit)],
          [temporarily(way, limit), { ...lent, when: ofX }],
        ];
        for (const background of gives()) {
          expect(supports(background, slot("s"))).toEqual([]);
          expect(supports(background, lasts)).toEqual([OPTIONS]);
          expect(supports([...background, lasting], slot("s"))).toEqual([
            undefined,
          ]);
          expect(supports([lasting, ...background], slot("s"))).toEqual([
            undefined,
          ]);
        }
        for (const background of gives("ANY_OPTION"))
          expect(supports(background, lasts)).toEqual([]);
      },
    );

    it("[BUILD-058] so do the traits of a heritage held only temporarily, its own and those of its feats", () => {
      const heritage = entity("heritage.lent", {
        heritage: { featTraits: ["afar"] },
        traits: [{ name: "starry" }],
      });
      const next = given("feat.next", [], { prerequisites: trait("starry") });
      const kin = feat("feat.kin", "ANCESTRY", {}, [], {
        traits: [{ name: "afar" }],
      });
      const both = (grant: JsonObject, lent: boolean) => {
        const slots = [slot("s"), slot("a", "ANCESTRY")];
        const w = bothWalks([heritage, next, kin], {
          background: [
            grant,
            ...(lent ? slots.map((s) => temporarily(s)) : slots),
          ],
          choices: [inSlot("s", "feat.next"), inSlot("a", "feat.kin")],
        });
        return [copies(w, "feat.next"), copies(w, "feat.kin")];
      };
      const grant = grantFixed("h", "heritage.lent");
      expect(both(temporarily(grant), false)).toEqual([[], []]);
      expect(both(temporarily(grant), true)).toEqual([[OPTIONS], [OPTIONS]]);
      expect(both(grant, false)).toEqual([[undefined], [undefined]]);
    });

    it("[BUILD-058] [BUILD-020] a permanent effect's condition reads no temporary size", () => {
      const reader = given("feat.reader", [
        { ...trainSkill("train", "skill.one"), when: large },
      ]);
      const giant = given("feat.giant", [
        { id: "size", ...passive, setSize: { size: "SIZE_LARGE" } },
      ]);
      const size = grantFixed("size", "feat.giant");
      const trained = (by: JsonObject, grant: JsonObject) =>
        training(
          bothWalks([...skills, reader, giant], { background: [by, grant] }),
          "one",
        );
      const grant = grantFixed("r", "feat.reader");
      expect(trained(temporarily(size), grant)).toEqual([]);
      expect(trained(temporarily(size), temporarily(grant))).toEqual([OPTIONS]);
      expect(trained(size, grant)).toEqual([undefined]);
    });

    it("[BUILD-058] an option's condition reads no pick of a temporary choice for a permanent choice", () => {
      const more = (extra: JsonObject): JsonObject => ({
        id: "more",
        ...passive,
        choiceSet: {
          id: "more",
          count: { constant: 1 },
          optionList: { options: [{ id: "z", label: "z", when: ofX }] },
        },
        ...extra,
      });
      const picked = (first: JsonObject, second: JsonObject) =>
        bothWalks([], {
          background: [first, second],
          choices: [
            inSlot("way", { option: "x" }),
            inSlot("more", { option: "z" }),
          ],
        }).first.applying.get("background.fixture/more@1") ?? [];
      const z = [{ option: "z" }];
      expect(picked(way, more({}))).toEqual(z);
      expect(picked(temporarily(way), more({}))).toEqual([]);
      expect(picked(temporarily(way), temporarily(more({})))).toEqual(z);
      expect(
        picked(temporarily(way, "ANY_OPTION"), temporarily(more({}))),
      ).toEqual([]);
    });

    it("[BUILD-058] a choice that matches a temporary choice is temporary", () => {
      const grants = [
        choose("b", "FEAT", { matchesChoice: "a" }),
        {
          id: "both",
          ...passive,
          grantEntity: { choiceId: "b" },
        },
      ];
      const givenBy = (first: JsonObject) =>
        copies(
          bothWalks([given("feat.base", [], { repeatable: true })], {
            background: [first, ...grants],
            choices: [inSlot("a", "feat.base"), inSlot("b", "feat.base")],
          }),
          "feat.base",
        );
      expect(givenBy(chosen("a"))).toEqual([undefined]);
      expect(givenBy(temporarily(chosen("a"), "ANY_OPTION"))).toEqual([ANY]);
    });

    it("[BUILD-058] [BUILD-020] what is held both ways supports a permanent effect from its permanent copy on", () => {
      const reader = given("feat.reader", [
        { ...trainSkill("train", "skill.one"), when: holding("feat.base") },
      ]);
      const lent = temporarily(grantFixed("t", "feat.base"));
      const lasting = grantFixed("p", "feat.base");
      const trained = (a: JsonObject, b: JsonObject) =>
        training(
          bothWalks([...skills, given("feat.base"), reader], {
            background: [a, grantFixed("r", "feat.reader"), b],
          }),
          "one",
        );
      expect(trained(lent, lasting)).toEqual([]);
      expect(trained(lasting, lent)).toEqual([undefined]);
    });

    it("[BUILD-058] a permanent pick whose prerequisite is only temporary is no duplicate of a temporary copy", () => {
      const { file, ruleset } = character(
        [
          ...skills,
          given("feat.needy", [], { prerequisites: trainedIn("one") }),
        ],
        {
          background: [
            passingTraining,
            temporarily(grantFixed("t", "feat.needy")),
            slot("p"),
          ],
          choices: [inSlot("p", "feat.needy")],
        },
      );
      expect(
        build(file, ruleset)
          .problems.map(({ kind }) => kind)
          .filter((kind) => /duplicate|prerequisite/.test(kind)),
      ).toEqual(["prerequisite-not-met"]);
    });

    it("[BUILD-058] a prerequisite that isn't monotone reads no temporary gain for a permanent feat", () => {
      const needy = given("feat.needy", [], {
        prerequisites: { not: trainedIn("one") },
      });
      const { problems } = bothWalks([...skills, needy], {
        background: [passingTraining],
        feats: ["feat.needy"],
      });
      expect(
        problems.filter(({ kind }) => kind === "prerequisite-not-met"),
      ).toEqual([]);
    });

    it("[BUILD-058] nor does a temporary feat's such prerequisite read a gain that lasts until anything else is chosen", () => {
      const needy = given("feat.needy", [], {
        prerequisites: { not: trainedIn("one") },
      });
      const unmet = (training: JsonObject) =>
        bothWalks([...skills, needy], {
          background: [training, temporarily(slot("s"))],
          choices: [inSlot("s", "feat.needy")],
        }).problems.filter(({ kind }) => kind === "prerequisite-not-met")
          .length;
      const train = trainSkill("t", "skill.one");
      expect(unmet(temporarily(train, "ANY_OPTION"))).toBe(0);
      expect(unmet(temporarily(train))).toBe(1);
      expect(unmet(train)).toBe(1);
    });

    it("[BUILD-058] a permanent feat with a temporary copy as well is a permanent prerequisite, in either order", () => {
      const grants = [
        temporarily(grantFixed("a", "feat.base")),
        grantFixed("b", "feat.base"),
      ];
      inBothOrders(grants, (background) => {
        for (const extra of [{}, { repeatable: true }]) {
          const w = bothWalks(
            [
              given("feat.base", [], extra),
              given("feat.needy", [], { prerequisites: holding("feat.base") }),
            ],
            { background, feats: ["feat.needy"] },
          );
          expect(copies(w, "feat.needy")).toEqual([undefined]);
        }
      });
    });

    it("[BUILD-058] trained, or expert if already trained: a temporary training doesn't raise a permanent one", () => {
      const step = given("feat.step", [
        trainSkill("trained", "skill.one"),
        {
          id: "expert",
          activation: "ACTIVATION_PASSIVE",
          when: trainedIn("one"),
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.one" },
            rank: "PROFICIENCY_RANK_EXPERT",
          },
        },
      ]);
      const ranks = (background: JsonObject[]) => {
        const w = bothWalks([...skills, step], { background });
        const [a, b] = [w.first, secondOf(w)].map((r) =>
          r.state.trainings
            .filter((t) => t.source === "feat.step")
            .map((t) => [t.rank, t.temporary]),
        );
        expect(b).toEqual(a);
        return a;
      };
      const lasting = grantFixed("step", "feat.step");
      expect(ranks([passingTraining, lasting])).not.toContainEqual([
        2,
        undefined,
      ]);
      expect(ranks([passingTraining, lasting])).toContainEqual([1, undefined]);
      expect(ranks([lastingTraining, lasting])).toContainEqual([2, undefined]);
      expect(ranks([passingTraining, temporarily(lasting)])).toContainEqual([
        2,
        OPTIONS,
      ]);
    });

    it("[BUILD-058] an effect that is temporary itself reads what is held temporarily, and so does a modifier", () => {
      const reader = given("feat.reader", [
        { ...trainSkill("lent", "skill.two"), when: trainedIn("one") },
        temporarily({
          ...trainSkill("own", "skill.three"),
          when: trainedIn("one"),
        }),
        modifier("m", "AC", 1, { when: trainedIn("one") }),
      ]);
      const background = [passingTraining, grantFixed("r", "feat.reader")];
      const w = bothWalks([...skills, reader], { background });
      expect(training(w, "two")).toEqual([]);
      expect(training(w, "three")).toEqual([OPTIONS]);
      const { file, ruleset } = character([...skills, reader], { background });
      expect(
        build(file, ruleset)
          .sheet.stats.get("ac")
          ?.modifiers.filter((m) => m.source === "feat.reader")
          .map((m) => m.status),
      ).toEqual(["applied"]);
    });

    it("[BUILD-058] a choice set of a permanent feat opens only on a permanent gain", () => {
      const chooser = given("feat.chooser", [
        { ...chosen("pick", "SKILL"), when: trainedIn("one") },
      ]);
      const isOpen = (trainings: JsonObject[], grant: JsonObject) =>
        bothWalks([...skills, chooser], {
          background: [...trainings, grant],
        }).first.defs.some((d) => d.slot === "feat.chooser/pick");
      const grant = grantFixed("c", "feat.chooser");
      expect(isOpen([passingTraining], grant)).toBe(false);
      expect(isOpen([passingTraining], temporarily(grant))).toBe(true);
      expect(isOpen([passingTraining, lastingTraining], grant)).toBe(true);
    });

    it("[BUILD-058] an option's condition reads no temporary gain for a permanent choice", () => {
      const options = (extra: JsonObject): JsonObject => ({
        id: "way",
        activation: "ACTIVATION_PASSIVE",
        choiceSet: {
          id: "way",
          count: { constant: 1 },
          optionList: {
            options: [
              { id: "free", label: "free" },
              { id: "skilled", label: "skilled", when: trainedIn("one") },
            ],
          },
        },
        ...extra,
      });
      const picksOf = (choice: JsonObject) => {
        const w = bothWalks(skills, {
          background: [passingTraining, choice],
          choices: [inSlot("way", { option: "skilled" })],
        });
        const def = w.first.defs.find(
          (d) => d.slot === "background.fixture/way",
        );
        return [
          w.first.applying.get("background.fixture/way@1") ?? [],
          def?.options(),
        ];
      };
      expect(picksOf(options({}))).toEqual([[], [{ option: "free" }]]);
      expect(picksOf(temporarily(options({})))).toEqual([
        [{ option: "skilled" }],
        [{ option: "free" }, { option: "skilled" }],
      ]);
      const offeredBy = (grant: JsonObject) =>
        bothWalks([...skills, given("feat.way", [options({})])], {
          background: [passingTraining, grant],
        })
          .first.defs.find((d) => d.slot === "feat.way/way")
          ?.options();
      const way = grantFixed("w", "feat.way");
      expect(offeredBy(way)).toEqual([{ option: "free" }]);
      expect(offeredBy(temporarily(way))).toEqual([
        { option: "free" },
        { option: "skilled" },
      ]);
    });

    it("[BUILD-058] [BUILD-017] a temporary feat's pool opens an ancestry slot only to a temporary pick", () => {
      const afar = feat("feat.afar", "ANCESTRY", {}, [], {
        traits: [{ name: "faraway" }],
      });
      const pools = ["feat.pool", "feat.more"].map((id) =>
        given(id, [
          {
            id: "pool",
            activation: "ACTIVATION_PASSIVE",
            grantFeatPool: { traits: ["faraway"] },
          },
        ]),
      );
      const taken = (grants: readonly JsonObject[], lent: boolean) => {
        const s = slot("s", "ANCESTRY");
        const w = bothWalks([afar, ...pools], {
          background: [...grants, lent ? temporarily(s) : s],
          choices: [inSlot("s", "feat.afar")],
        });
        const offered = w.first.defs
          .find((d) => d.slot === "background.fixture/s")
          ?.options()
          .includes("feat.afar");
        const kept = copies(w, "feat.afar");
        expect(offered).toBe(kept?.length === 1);
        return kept;
      };
      const lasting = grantFixed("p", "feat.pool");
      const passing = temporarily(grantFixed("t", "feat.pool"));
      const strict = temporarily(grantFixed("t", "feat.pool"), "ANY_OPTION");
      expect(taken([passing], false)).toEqual([]);
      expect(taken([passing], true)).toEqual([OPTIONS]);
      expect(taken([strict], true)).toEqual([]);
      expect(taken([lasting], false)).toEqual([undefined]);
      inBothOrders([passing, lasting], (grants) => {
        expect(taken(grants, false)).toEqual([undefined]);
      });
      inBothOrders([strict, { ...passing, id: "u" }], (grants) => {
        expect(taken(grants, true)).toEqual([OPTIONS]);
      });
      const more = grantFixed("m", "feat.more");
      inBothOrders([strict, temporarily(more)], (grants) => {
        expect(taken(grants, true)).toEqual([OPTIONS]);
      });
      for (const lent of [passing, strict])
        inBothOrders([lent, more], (grants) => {
          expect(taken(grants, false)).toEqual([undefined]);
        });
    });

    it("[BUILD-058] a temporary and a permanent fixed grant of a feat both stand, and the feat applies once, for good", () => {
      const both = given("feat.both", [
        trainSkill("train", "skill.one"),
        grantFixed("inner", "feat.inner"),
        modifier("m", "AC", 1),
      ]);
      inBothOrders(
        [
          temporarily(grantFixed("a", "feat.both")),
          grantFixed("b", "feat.both"),
        ],
        (background, reversed) => {
          const all = [...skills, both, given("feat.inner")];
          const w = bothWalks(all, { background });
          expect(limits(w, "feat.both")).toEqual({
            copies: reversed ? [undefined, OPTIONS] : [OPTIONS, undefined],
            held: undefined,
          });
          expect(training(w, "one")).toEqual([undefined]);
          expect(limits(w, "feat.inner")).toEqual(permanent);
          expect(w.problems).toEqual([]);
          const { file, ruleset } = character(all, { background });
          const b = build(file, ruleset);
          expect(
            b.sheet.stats
              .get("ac")
              ?.modifiers.filter((m) => m.source === "feat.both"),
          ).toHaveLength(1);
        },
      );
    });

    it("[BUILD-058] a feat held both ways is what the grantor of its permanent copy gives, in either order", () => {
      const lender = given("feat.lender", [
        temporarily(grantFixed("a", "feat.both")),
      ]);
      const giver = given("feat.giver", [grantFixed("b", "feat.both")]);
      inBothOrders(
        [grantFixed("l", "feat.lender"), grantFixed("g", "feat.giver")],
        (background) => {
          const w = bothWalks([lender, giver, given("feat.both")], {
            background,
          });
          for (const r of [w.first, secondOf(w)])
            expect(r.state.granted.get("feat.both")?.grantor).toBe(
              "feat.giver",
            );
        },
      );
    });

    it("[BUILD-058] [BUILD-045] what the temporary copy grants is verified too where an unverified feat grants it as well", () => {
      const bonus = modifier("m", "AC", 1);
      const top = given("feat.top", [bonus, grantFixed("l", "feat.low")]);
      const verified = (
        own: JsonObject[],
        low: JsonObject = {},
        lowest: JsonObject = {},
      ) => {
        const seen: string[][] = [];
        inBothOrders(
          [
            grantFixed("d", "feat.doubt"),
            temporarily(grantFixed("t", "feat.top")),
          ],
          (background) => {
            const { file, ruleset } = character(
              [
                given("feat.least", [bonus], lowest),
                given("feat.low", [bonus, grantFixed("g", "feat.least")], low),
                top,
                given("feat.doubt", own, TEXT_ONLY),
              ],
              { background },
            );
            seen.push(
              (build(file, ruleset).sheet.stats.get("ac")?.modifiers ?? [])
                .flatMap((m) =>
                  m.source?.startsWith("feat.") === true &&
                  m.unverified !== true
                    ? [m.source]
                    : [],
                )
                .toSorted(),
            );
          },
        );
        expect(seen[0]).toEqual(seen[1]);
        return seen[0];
      };
      const all = ["feat.least", "feat.low", "feat.top"];
      const a = grantFixed("a", "feat.top");
      const b = grantFixed("b", "feat.low");
      const c = grantFixed("c", "feat.least");
      for (const own of [
        [a, b],
        [b, a],
        [c, b, a],
        [b, c, a],
        [c, a, b],
      ]) {
        expect(verified(own)).toEqual(all);
        expect(verified(own, TEXT_ONLY)).toEqual(["feat.top"]);
        expect(verified(own, {}, TEXT_ONLY)).toEqual(["feat.low", "feat.top"]);
      }
      expect(verified([b, c])).toEqual(all);
    });

    it("[BUILD-058] [BUILD-045] what the temporary copy grants only because of something unverified stays unverified", () => {
      const bonus = modifier("m", "AC", 1);
      const { file, ruleset } = character(
        [
          given("feat.low", [bonus]),
          given("feat.top", [
            bonus,
            { ...grantFixed("l", "feat.low"), when: holding("feat.doubt") },
          ]),
          given(
            "feat.doubt",
            [grantFixed("b", "feat.low"), grantFixed("a", "feat.top")],
            TEXT_ONLY,
          ),
        ],
        {
          background: [
            grantFixed("d", "feat.doubt"),
            temporarily(grantFixed("t", "feat.top")),
          ],
        },
      );
      const ac = build(file, ruleset).sheet.stats.get("ac")?.modifiers ?? [];
      expect(
        ac
          .filter((m) => m.source?.startsWith("feat."))
          .map((m) => [m.source, m.unverified === true]),
      ).toEqual([
        ["feat.low", true],
        ["feat.top", false],
      ]);
    });

    it("[BUILD-058] a permanent pick stands beside a temporary copy, picked or granted, and applies once", () => {
      const both = given("feat.both", [trainSkill("train", "skill.one")]);
      for (const lent of [
        temporarily(grantFixed("t", "feat.both")),
        temporarily(slot("t")),
      ]) {
        inBothOrders([lent, slot("p")], (background) => {
          const w = bothWalks([...skills, both], {
            background,
            choices: [
              inSlot("p", "feat.both"),
              ...("grantFeatSlot" in lent ? [inSlot("t", "feat.both")] : []),
            ],
          });
          expect(w.problems).toEqual([]);
          expect(copies(w, "feat.both")?.toSorted()).toEqual([
            OPTIONS,
            undefined,
          ]);
          expect(training(w, "one")).toEqual([undefined]);
        });
      }
    });

    it("[BUILD-058] [BUILD-039] a temporary copy that a permanent one replaces regrades none of what it chose", () => {
      const favorite = {
        id: "weapon",
        ...passive,
        choiceSet: {
          id: "weapon",
          count: { constant: 1 },
          explicit: { ids: ["item.gun", "item.rifle"] },
        },
      };
      const grades = (effect: JsonObject) => {
        const { file, ruleset } = character(
          [gun("gun"), gun("rifle"), given("feat.temper", [favorite, effect])],
          {
            background: [
              temporarily(grantFixed("t", "feat.temper")),
              slot("p"),
            ],
            inventory: [entry("gun"), entry("rifle")],
            choices: [
              pickIn("feat.temper/weapon", "item.gun"),
              inSlot("p", "feat.temper"),
              {
                ...pickIn("feat.temper/weapon", "item.rifle"),
                via: "background.fixture/p@1",
              },
            ],
          },
        );
        const { items, problems, sheet } = build(file, ruleset);
        // The ruleset has no group or damage type of the weapons, and no statistics of another grade.
        expect(
          problems.every((p) => /^(data|not-computed)$/.test(p.kind)),
        ).toBe(true);
        return {
          grades: items.map(({ grade }) => grade),
          notes: sheet.notes.filter((n) => n.source === "feat.temper").length,
        };
      };
      const temper = upgrade("TACTICAL", {
        weapon: [{ fromChoice: "weapon" }],
      });
      expect(grades(temper)).toEqual({
        grades: ["commercial", "tactical"],
        notes: 0,
      });
      expect(
        grades({ ...temper, activation: "ACTIVATION_TOGGLED", toggleId: "on" })
          .notes,
      ).toBe(1);
    });

    it("[BUILD-058] [BUILD-005] a temporary copy that a permanent one replaces reads no deity", () => {
      const vow = given("feat.vow", [
        {
          id: "path",
          ...passive,
          choiceSet: {
            id: "path",
            count: { constant: 1 },
            optionList: {
              options: ["holy", "own"].map((id) => ({ id, label: id })),
            },
          },
        },
        {
          id: "sanctify",
          ...passive,
          grantSanctification: {},
          when: {
            term: {
              kind: "TERM_KIND_CHOICE_OPTION",
              choiceId: "path",
              value: "holy",
            },
          },
        },
      ]);
      const needsDeity = (temporary: string, lasting: string) => {
        const { file, ruleset } = character([vow], {
          background: [temporarily(grantFixed("t", "feat.vow")), slot("p")],
          choices: [
            pickIn("feat.vow/path", { option: temporary }),
            inSlot("p", "feat.vow"),
            {
              ...pickIn("feat.vow/path", { option: lasting }),
              via: "background.fixture/p@1",
            },
          ],
        });
        return !build(file, ruleset).choices.find(
          (c) => c.slot === "character/deity",
        )?.optional;
      };
      expect(needsDeity("holy", "own")).toBe(false);
      expect(needsDeity("own", "holy")).toBe(true);
    });

    it("[BUILD-058] [BUILD-001] the choices of a temporary copy that a permanent one replaces aren't open", () => {
      const at = "background.fixture/p@1";
      const opened = (
        extra: JsonObject,
        distinct: boolean,
        ...lent: [id: string, pick: string][]
      ) => {
        const { file, ruleset } = character(
          [
            ...skills,
            given(
              "feat.both",
              [
                {
                  id: "skill",
                  ...passive,
                  choiceSet: {
                    id: "skill",
                    count: { constant: 1 },
                    filter: { kind: "ENTITY_KIND_SKILL" },
                    distinctAcrossInstances: distinct,
                  },
                },
                choose("other", "SKILL"),
              ],
              extra,
            ),
          ],
          {
            background: [temporarily(grantFixed("t", "feat.both")), slot("p")],
            choices: [
              ...lent.map(([id, pick]) => pickIn(`feat.both/${id}`, pick)),
              inSlot("p", "feat.both"),
              { ...pickIn("feat.both/skill", "skill.one"), via: at },
              { ...pickIn("feat.both/other", "skill.two"), via: at },
            ],
          },
        );
        const { choices, problems } = build(file, ruleset);
        return {
          problems: problems.map(({ kind }) => kind),
          lent: choices
            .filter((c) => c.grantor === "feat.both" && c.via === undefined)
            .map((c) => [c.slot, c.complete]),
        };
      };
      const closed = { problems: [], lent: [] };
      expect(opened({}, false)).toEqual(closed);
      expect(
        opened({}, false, ["skill", "skill.one"], ["other", "skill.none"]),
      ).toEqual(closed);
      // Another pick here makes the copy one of its own.
      expect(
        opened({ repeatable: true }, true, ["skill", "skill.one"]),
      ).toEqual({
        problems: [],
        lent: [["feat.both/skill", true]],
      });
    });

    it("[BUILD-058] [BUILD-001] an option that only a replaced temporary copy picks is no problem, whatever its condition", () => {
      const at = "background.fixture/p@1";
      const expert: JsonObject = {
        kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
        selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.two" },
        rank: "PROFICIENCY_RANK_EXPERT",
      };
      const problemsOf = (lent: string, own: string) => {
        const { file, ruleset } = character(
          [
            ...skills,
            given("feat.both", [
              {
                id: "more",
                ...passive,
                choiceSet: {
                  id: "more",
                  count: { constant: 1 },
                  optionList: {
                    options: [
                      { id: "x", label: "x", when: { term: expert } },
                      { id: "y", label: "y" },
                    ],
                  },
                },
              },
            ]),
          ],
          {
            background: [temporarily(grantFixed("t", "feat.both")), slot("p")],
            choices: [
              pickIn("feat.both/more", { option: lent }),
              inSlot("p", "feat.both"),
              { ...pickIn("feat.both/more", { option: own }), via: at },
            ],
          },
        );
        return build(file, ruleset).problems.map(({ kind }) => kind);
      };
      expect(problemsOf("x", "y")).toEqual([]);
      expect(problemsOf("y", "x")).toEqual(["illegal-pick"]);
    });

    it("[BUILD-058] [BUILD-003] a pick for a choice that a replaced temporary copy doesn't have stays a problem", () => {
      const at = "background.fixture/p@1";
      const problemsOf = (
        stored: Choice | Choice[],
        {
          lent = true,
          extra = {},
        }: { lent?: boolean; extra?: JsonObject } = {},
      ) => {
        const { file, ruleset } = character(
          [
            ...skills,
            given("feat.inner", [choose("skill", "SKILL")]),
            given("feat.fixed", [choose("skill", "SKILL")]),
            given("feat.none", []),
            given(
              "feat.both",
              [
                {
                  id: "which",
                  ...passive,
                  choiceSet: {
                    id: "which",
                    count: { constant: 1 },
                    filter: { kind: "ENTITY_KIND_FEAT" },
                    distinctAcrossInstances: extra["repeatable"] === true,
                  },
                },
                grantPicks("give", "which"),
                grantFixed("fixed", "feat.fixed"),
                {
                  ...choose("unmet", "SKILL"),
                  when: holding("feat.none"),
                },
              ],
              extra,
            ),
          ],
          {
            background: [
              ...(lent ? [temporarily(grantFixed("t", "feat.both"))] : []),
              slot("p"),
            ],
            choices: [
              ...[stored].flat(),
              inSlot("p", "feat.both"),
              { ...pickIn("feat.both/which", "feat.inner"), via: at },
              {
                ...pickIn("feat.inner/skill", "skill.one"),
                via: `${at}>feat.both/which@1`,
              },
              { ...pickIn("feat.fixed/skill", "skill.two"), via: at },
            ],
          },
        );
        return build(file, ruleset).problems.map(({ kind }) => kind);
      };
      const none = pickIn("feat.both/none", "skill.one");
      expect(problemsOf(none, { lent: false })).toEqual(["orphaned-pick"]);
      expect(problemsOf(none)).toEqual(["orphaned-pick"]);
      const unmet = pickIn("feat.both/unmet", "skill.one");
      expect(problemsOf(unmet, { lent: false })).toEqual(["orphaned-pick"]);
      expect(problemsOf(unmet)).toEqual([]);
      expect(
        problemsOf({
          ...pickIn("feat.inner/skill", "skill.one"),
          via: "feat.both/none@1",
        }),
      ).toEqual(["bad-via"]);
      expect(problemsOf(pickIn("feat.fixed/skill", "skill.one"))).toEqual([
        "bad-via",
      ]);
      const under = {
        ...pickIn("feat.inner/skill", "skill.one"),
        via: "feat.both/which@1",
      };
      const held = [pickIn("feat.both/which", "feat.inner"), under];
      expect(problemsOf(held)).toEqual([]);
      expect(problemsOf(under)).toEqual([]);
      expect(problemsOf(held, { extra: { repeatable: true } })).toEqual([]);
    });

    it("[BUILD-058] [BUILD-016] a permanent copy may repeat the pick of a temporary one, and then applies alone", () => {
      const often = given(
        "feat.often",
        [
          {
            id: "which",
            activation: "ACTIVATION_PASSIVE",
            choiceSet: {
              id: "which",
              count: { constant: 1 },
              filter: { kind: "ENTITY_KIND_SKILL" },
              distinctAcrossInstances: true,
            },
          },
          grantFixed("inner", "feat.inner"),
        ],
        { repeatable: true },
      );
      const walked = (
        a: JsonObject,
        b: JsonObject,
        first?: string,
        second?: string,
      ) => {
        const w = bothWalks(
          [...skills, often, given("feat.inner", [], { repeatable: true })],
          {
            background: [a, b],
            choices: [
              inSlot("a", "feat.often"),
              inSlot("b", "feat.often"),
              ...Object.entries({ a: first, b: second }).flatMap(([s, pick]) =>
                pick === undefined
                  ? []
                  : [
                      {
                        ...pickIn("feat.often/which", pick),
                        via: `background.fixture/${s}@1`,
                      },
                    ],
              ),
            ],
          },
        );
        return [w.problems.map((p) => p.kind), copies(w, "feat.inner")];
      };
      const [a, b] = [slot("a"), slot("b")];
      expect(walked(temporarily(a), b, "skill.one", "skill.one")).toEqual([
        [],
        [undefined],
      ]);
      expect(walked(a, temporarily(b), "skill.one", "skill.one")).toEqual([
        [],
        [undefined],
      ]);
      expect(walked(temporarily(a), b, "skill.one", "skill.two")).toEqual([
        [],
        [OPTIONS, undefined],
      ]);
      expect(walked(temporarily(a), b)[1]).toEqual([OPTIONS, undefined]);
      expect(walked(a, b, "skill.one", "skill.one")[0]).toEqual([
        "illegal-pick",
      ]);
      expect(
        walked(temporarily(a), temporarily(b), "skill.one", "skill.one")[0],
      ).toEqual(["illegal-pick"]);
    });

    it("[BUILD-058] what is merged into one copy has the laxest limit, and so has what it gives", () => {
      const lamp = item(
        "lamp",
        {},
        { effects: [trainSkill("train", "skill.one")] },
      );
      const marks = (id: string, ...grants: JsonObject[]) => {
        const out: unknown[] = [];
        inBothOrders(grants, (background) => {
          const w = bothWalks(
            [
              ...skills,
              lamp,
              given("feat.lamp", [trainSkill("train", "skill.one")]),
            ],
            { background },
          );
          out.push([limits(w, id), training(w, "one")]);
        });
        expect(out[1]).toEqual(out[0]);
        return out[0];
      };
      const lent = (id: string, limit: "PERMANENT_OPTIONS" | "ANY_OPTION") => [
        temporarily(grantFixed("a", id), limit),
      ];
      expect(
        marks(
          "item.lamp",
          ...lent("item.lamp", "PERMANENT_OPTIONS"),
          grantFixed("b", "item.lamp"),
        ),
      ).toEqual([permanent, [undefined]]);
      for (const id of ["item.lamp", "feat.lamp"])
        expect(
          marks(
            id,
            ...lent(id, "ANY_OPTION"),
            temporarily(grantFixed("b", id)),
          ),
        ).toEqual([temporary(OPTIONS), [OPTIONS]]);
    });
  });

  describe("what applies with the loadout", () => {
    const advanced: JsonObject = {
      id: "arms",
      activation: "ACTIVATION_PASSIVE",
      grantProficiency: {
        selector: {
          target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
          key: "WEAPON_CATEGORY_ADVANCED",
        },
        rank: "PROFICIENCY_RANK_TRAINED",
        onRedundant: "ON_REDUNDANT_NONE",
      },
    };
    const both = [trainSkill("train", "skill.one"), advanced];
    /** The limits of what `source` trains with the loadout: of the skills, then of the weapons. */
    const marks = (
      source: string,
      entities: JsonObject[],
      background: JsonObject[],
      how: Play = {},
    ) => {
      const { file, ruleset } = character([...skills, ...entities], {
        ...how,
        background,
      });
      vi.mocked(activate).mockClear();
      vi.mocked(applyLoadout).mockClear();
      build(file, ruleset);
      return [activate, applyLoadout].flatMap((step) => {
        const result = vi.mocked(step).mock.results.at(-1);
        return result?.type !== "return"
          ? []
          : [...result.value.itemTrainings, ...result.value.gearTrainings]
              .filter((t) => t.source === source)
              .map((t) => t.temporary);
      });
    };
    const charm = item(
      "charm",
      {},
      {
        effects: both.map((e) => ({
          ...e,
          activation: "ACTIVATION_WHILE_EQUIPPED",
        })),
      },
    );

    it("[BUILD-058] what a granted item trains while worn is temporary when its grant is", () => {
      const grant = grantFixed("charm", "item.charm");
      expect(marks("item.charm", [charm], [temporarily(grant)])).toEqual([
        OPTIONS,
        OPTIONS,
      ]);
      expect(marks("item.charm", [charm], [grant])).toEqual([
        undefined,
        undefined,
      ]);
      expect(
        marks("item.charm", [charm], [], {
          inventory: [entry("charm-1", { state: "worn" })],
        }),
      ).toEqual([undefined, undefined]);
    });

    it("[BUILD-058] so is what a part built into that item trains, at any depth", () => {
      const frame = item("frame", {
        builtIn: [{ id: "part", itemId: "item.core" }],
      });
      const core = item("core", {
        builtIn: [{ id: "part", itemId: "item.charm" }],
      });
      const grant = grantFixed("frame", "item.frame");
      const parts = [charm, core, frame];
      expect(
        marks("item.charm", parts, [temporarily(grant, "ANY_OPTION")]),
      ).toEqual([ANY, ANY]);
      expect(marks("item.charm", parts, [grant])).toEqual([
        undefined,
        undefined,
      ]);
    });

    it("[BUILD-058] a temporary training of a lasting item is temporary", () => {
      const lens = item(
        "lens",
        {},
        {
          effects: both.map((e) =>
            temporarily({ ...e, activation: "ACTIVATION_WHILE_EQUIPPED" }),
          ),
        },
      );
      expect(
        marks("item.lens", [lens], [], {
          inventory: [entry("lens-1", { state: "worn" })],
        }),
      ).toEqual([OPTIONS, OPTIONS]);
    });

    const free: JsonObject = {
      compare: {
        lhs: { ref: { kind: "REF_KIND_FREE_HANDS" } },
        op: "COMPARE_OP_GE",
        rhs: { constant: 2 },
      },
    };

    it("[BUILD-058] so is a Lore topic of a temporary choice", () => {
      const topic: JsonObject = {
        id: "topic",
        activation: "ACTIVATION_PASSIVE",
        choiceSet: {
          id: "topic",
          count: { constant: 1 },
          filter: { kind: "ENTITY_KIND_SKILL" },
          allowLoreTopic: true,
        },
      };
      const train = { ...trainSkill("train", "skill.lore"), when: free };
      const of = (choice: JsonObject) =>
        marks(
          "feat.study",
          [given("feat.study", [choice, train])],
          [grantFixed("study", "feat.study")],
          { choices: [pickIn("feat.study/topic", { lore: "Moss" })] },
        );
      expect(of(temporarily(topic, "ANY_OPTION"))).toContain(ANY);
      expect(of(topic)).not.toContain(ANY);
    });

    /** The limits of what a feat trains for good while the loadout and `needed` allow it, with `background`. */
    const readyWith = (
      needed: JsonObject,
      background: JsonObject[],
      how: Play = {},
      extra: JsonObject[] = [],
    ) =>
      marks(
        "feat.ready",
        [
          given(
            "feat.ready",
            both.map((e) => ({
              ...e,
              when: { all: { items: [free, needed] } },
            })),
          ),
          given("feat.arms", [
            {
              id: "arms",
              activation: "ACTIVATION_PASSIVE",
              grantHands: { add: 1 },
            },
          ]),
          ...extra,
        ],
        background,
        how,
      );
    const ready = grantFixed("ready", "feat.ready");

    it("[BUILD-058] [BUILD-020] what a permanent feat trains while the loadout allows it reads nothing temporary beside the loadout", () => {
      const two: JsonObject = {
        term: {
          kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
          selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.two" },
          rank: "PROFICIENCY_RANK_TRAINED",
        },
      };
      const three: JsonObject = {
        compare: {
          lhs: { ref: { kind: "REF_KIND_HANDS" } },
          op: "COMPARE_OP_GE",
          rhs: { constant: 3 },
        },
      };
      for (const [needed, lent] of [
        [two, trainSkill("two", "skill.two")],
        [three, grantFixed("lent", "feat.arms")],
      ] as const) {
        expect(readyWith(needed, [temporarily(lent), ready])).toEqual([]);
        expect(
          readyWith(needed, [temporarily(lent), temporarily(ready)]),
        ).toEqual([OPTIONS, OPTIONS]);
        expect(readyWith(needed, [lent, ready])).toEqual([
          undefined,
          undefined,
        ]);
      }
    });

    it("[BUILD-058] a training that waits for the loadout is as temporary as the choice it reads", () => {
      const which = (extra: JsonObject = {}): JsonObject => ({
        id: "which",
        activation: "ACTIVATION_PASSIVE",
        choiceSet: {
          id: "which",
          count: { constant: 1 },
          filter: { kind: "ENTITY_KIND_SKILL" },
        },
        ...extra,
      });
      const named: JsonObject = {
        id: "named",
        activation: "ACTIVATION_PASSIVE",
        when: free,
        grantProficiency: {
          selector: { target: "SELECTOR_TARGET_SKILL" },
          choiceId: "which",
          rank: "PROFICIENCY_RANK_TRAINED",
          onRedundant: "ON_REDUNDANT_NONE",
        },
      };
      const read: JsonObject = {
        ...trainSkill("read", "skill.one"),
        when: {
          all: {
            items: [
              free,
              {
                term: {
                  kind: "TERM_KIND_CHOICE_EQUALS",
                  choiceId: "which",
                  value: "skill.two",
                },
              },
            ],
          },
        },
      };
      for (const training of [named, read]) {
        const of = (choice: JsonObject) =>
          marks(
            "feat.study",
            [given("feat.study", [choice, training])],
            [grantFixed("study", "feat.study")],
            { choices: [pickIn("feat.study/which", "skill.two")] },
          );
        expect(of(temporarily(which(), "ANY_OPTION"))).toEqual([ANY]);
        expect(of(which())).toEqual([undefined]);
      }
    });

    it("[BUILD-058] what a temporary feat trains while the loadout allows it is temporary", () => {
      const ready = given(
        "feat.ready",
        both.map((e) => ({ ...e, when: free })),
      );
      const grant = grantFixed("ready", "feat.ready");
      expect(marks("feat.ready", [ready], [temporarily(grant)])).toEqual([
        OPTIONS,
        OPTIONS,
      ]);
      expect(marks("feat.ready", [ready], [grant])).toEqual([
        undefined,
        undefined,
      ]);
    });
  });
});
