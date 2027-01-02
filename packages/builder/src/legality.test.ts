import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { play } from "../test/fixtures/activate.ts";
import { grantFixed, temporarily } from "../test/fixtures/build.ts";
import { entity, progression, skill } from "../test/fixtures/index.ts";
import { checkPicks, judgePicks, pickLimit } from "./legality.ts";
import { inFeatPool } from "./pools.ts";
import {
  entitySlots,
  openCharacterSlots,
  openSlotsFor,
  type SlotDef,
} from "./slots.ts";
import { type StateInput, testState } from "./slots.testing.ts";
import type { State } from "./state.ts";
import type { OpenChoice } from "./types.ts";

const PASSIVE = "ACTIVATION_PASSIVE";
const feat = (
  id: string,
  category: string,
  extra: JsonObject = {},
  traits: string[] = [],
  level = 1,
) =>
  entity(id, {
    traits: traits.map((name) => ({ name })),
    feat: { level, category: `FEAT_CATEGORY_${category}`, ...extra },
  });

function entities(): JsonObject[] {
  return [
    progression({
      featSlots: [
        { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
        { level: 1, category: "FEAT_CATEGORY_GENERAL" },
        { level: 1, category: "FEAT_CATEGORY_GENERAL" },
      ],
    }),
    skill("brawn", "ATTRIBUTE_STRENGTH"),
    feat("feat.own", "ANCESTRY", {}, ["fixture"]),
    feat("feat.foreign", "ANCESTRY", {}, ["other"]),
    feat("feat.versatile", "ANCESTRY", {}, ["versatile"]),
    feat("feat.adopted-pool", "ANCESTRY", {}, ["adopted"]),
    feat("feat.lineage-a", "ANCESTRY", {}, ["fixture", "fixture-lineage"]),
    feat("feat.lineage-b", "ANCESTRY", {}, ["fixture", "fixture-lineage"]),
    feat("feat.toughness", "GENERAL"),
    feat("feat.again", "GENERAL", { repeatable: true }),
    feat("feat.high", "GENERAL", {}, [], 2),
    feat("feat.talisman", "GENERAL", {}, [], 7),
    feat("feat.adopted", "GENERAL"),
    entity("heritage.versatile", { heritage: { featTraits: ["versatile"] } }),
    entity("background.picker", {
      background: {},
      effects: [
        {
          id: "skill",
          activation: PASSIVE,
          choiceSet: {
            id: "skill",
            count: { constant: 1 },
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
        {
          id: "gift",
          activation: PASSIVE,
          choiceSet: {
            id: "gift",
            count: { constant: 1 },
            explicit: { ids: ["feat.talisman"] },
          },
        },
        {
          id: "two",
          activation: PASSIVE,
          choiceSet: {
            id: "two",
            count: { constant: 2 },
            filter: { kind: "ENTITY_KIND_FEAT", traits: ["fixture"] },
          },
        },
      ],
    }),
    entity("feat.strike", {
      feat: { level: 1, category: "FEAT_CATEGORY_CLASS", repeatable: true },
      effects: [
        {
          id: "attack",
          activation: PASSIVE,
          choiceSet: {
            id: "attack",
            count: { constant: 1 },
            distinctAcrossInstances: true,
            optionList: {
              options: [
                { id: "melee", label: "Melee" },
                { id: "ranged", label: "Ranged" },
              ],
            },
          },
        },
      ],
    }),
  ];
}

const state = (input: Partial<StateInput> = {}) =>
  testState({ ...input, entities: [...entities(), ...(input.entities ?? [])] });

function slot(choices: readonly OpenChoice[], key: string): OpenChoice {
  const c = choices.find((x) => x.key === key);
  expect(c).toBeDefined();
  return c as OpenChoice;
}

const ANCESTRY = "character/ancestry-feat-1@1";
const GENERAL_1 = "character/general-feat-1@1";
const GENERAL_2 = "character/general-feat-2@1";

describe("pick legality", () => {
  it("[BUILD-017] a pick of the wrong kind, or that misses the filter, is illegal-pick", () => {
    const s = state();
    const [skillChoice, , two] = openSlotsFor("background.picker", s);
    expect(
      checkPicks(
        slot([skillChoice as OpenChoice], "background.picker/skill@1"),
        ["feat.toughness", { option: "x" }],
        s,
      ),
    ).toEqual({
      legal: [],
      problems: [
        {
          kind: "illegal-pick",
          severity: "error",
          key: "background.picker/skill@1",
          pick: 0,
          entityId: "feat.toughness",
          message:
            'Pick "feat.toughness" is not legal in slot "background.picker/skill": it is not of the slot\'s kind.',
        },
        {
          kind: "illegal-pick",
          severity: "error",
          key: "background.picker/skill@1",
          pick: 1,
          message:
            'Pick {"option":"x"} is not legal in slot "background.picker/skill": the slot does not take an option.',
        },
      ],
    });
    expect(
      checkPicks(two as OpenChoice, ["feat.foreign"], s).problems.map(
        (p) => p.message,
      ),
    ).toEqual([
      'Pick "feat.foreign" is not legal in slot "background.picker/two": it lacks the slot\'s traits.',
    ]);
  });

  it("[BUILD-017] a picked feat above level 1 is illegal-pick, from a feat slot or an explicit list", () => {
    const s = state();
    expect(
      checkPicks(slot(openCharacterSlots(s), GENERAL_1), ["feat.high"], s)
        .problems,
    ).toEqual([
      {
        kind: "illegal-pick",
        severity: "error",
        key: GENERAL_1,
        pick: 0,
        entityId: "feat.high",
        message:
          'Pick "feat.high" is not legal in slot "character/general-feat-1": its level is above the character\'s.',
      },
    ]);
    const gift = slot(
      openSlotsFor("background.picker", s),
      "background.picker/gift@1",
    );
    expect(gift.options).toEqual([]);
    expect(checkPicks(gift, ["feat.talisman"], s)).toEqual({
      legal: [],
      problems: [
        {
          kind: "illegal-pick",
          severity: "error",
          key: "background.picker/gift@1",
          pick: 0,
          entityId: "feat.talisman",
          message:
            'Pick "feat.talisman" is not legal in slot "background.picker/gift": its level is above the character\'s.',
        },
      ],
    });
  });

  it("[BUILD-017] inFeatPool: outside the pool false; inside a versatile heritage's or an Adopted-Ancestry pool true", () => {
    const s = state({ featPoolTraits: ["fixture", "versatile", "adopted"] });
    expect(inFeatPool("feat.foreign", s)).toBe(false);
    expect(inFeatPool("feat.own", s)).toBe(true);
    expect(inFeatPool("feat.versatile", s)).toBe(true);
    expect(inFeatPool("feat.adopted-pool", s)).toBe(true);
    expect(
      inFeatPool("feat.versatile", state({ featPoolTraits: ["fixture"] })),
    ).toBe(false);
    expect(inFeatPool("skill.brawn", s)).toBe(false);
  });

  it("[BUILD-017] checkPicks accepts an out-of-pool ancestry feat: pools are the fixed point's", () => {
    const s = state({ featPoolTraits: ["fixture"] });
    const ancestry = slot(openCharacterSlots(s), ANCESTRY);
    expect(ancestry.options).not.toContain("feat.foreign");
    expect(checkPicks(ancestry, ["feat.foreign"], s)).toEqual({
      legal: ["feat.foreign"],
      problems: [],
    });
  });

  it("[BUILD-017] a second lineage feat is lineage-limit", () => {
    const TWO = "background.picker/two@1";
    // `background.picker/two@1` sorts before `character/ancestry-feat-1@1`, so its lineage feat comes first.
    const s = state({
      picks: { [TWO]: ["feat.lineage-a"], [ANCESTRY]: ["feat.lineage-b"] },
    });
    expect(
      checkPicks(slot(openCharacterSlots(s), ANCESTRY), ["feat.lineage-b"], s)
        .problems,
    ).toEqual([
      {
        kind: "lineage-limit",
        severity: "error",
        key: ANCESTRY,
        pick: 0,
        entityId: "feat.lineage-b",
        message:
          'Feat "feat.lineage-b" is a second lineage feat; a character has at most one.',
      },
    ]);
    expect(
      checkPicks(
        slot(openSlotsFor("background.picker", s), TWO),
        ["feat.lineage-a"],
        s,
      ).problems,
    ).toEqual([]);
    const fresh = state();
    expect(
      checkPicks(
        slot(openSlotsFor("background.picker", fresh), TWO),
        ["feat.lineage-a", "feat.lineage-b"],
        fresh,
      ).problems.map((p) => [p.kind, p.pick]),
    ).toEqual([["lineage-limit", 1]]);
  });

  it("[BUILD-017] the same non-repeatable feat twice is duplicate-feat; a repeatable one twice is legal", () => {
    const s = state({
      picks: {
        [GENERAL_1]: ["feat.toughness"],
        [GENERAL_2]: ["feat.toughness"],
      },
    });
    const choices = openCharacterSlots(s);
    expect(
      checkPicks(slot(choices, GENERAL_1), ["feat.toughness"], s).problems,
    ).toEqual([]);
    expect(
      checkPicks(slot(choices, GENERAL_2), ["feat.toughness"], s).problems,
    ).toEqual([
      {
        kind: "duplicate-feat",
        severity: "error",
        key: GENERAL_2,
        pick: 0,
        entityId: "feat.toughness",
        message:
          'Feat "feat.toughness" is already taken and cannot be taken again.',
      },
    ]);
    const again = state({
      picks: { [GENERAL_1]: ["feat.again"], [GENERAL_2]: ["feat.again"] },
    });
    expect(
      checkPicks(
        slot(openCharacterSlots(again), GENERAL_2),
        ["feat.again"],
        again,
      ).problems,
    ).toEqual([]);
  });

  it("[BUILD-017] a feat a fixed grant gave is held first, so picking it is duplicate-feat", () => {
    const giver = entity("background.giver", {
      background: {},
      effects: [
        {
          id: "gift",
          activation: PASSIVE,
          grantEntity: { entityId: "feat.toughness" },
        },
      ],
    });
    // As the contract builds it: the pick is in choicePicks, and the feat has one granted entry.
    const s = state({
      entities: [giver],
      granted: {
        "background.giver": { order: 2 },
        "feat.toughness": { grantor: "background.giver", order: 3 },
      },
      picks: { [GENERAL_1]: ["feat.toughness"] },
      fixedFeats: ["feat.toughness"],
    });
    expect(
      checkPicks(slot(openCharacterSlots(s), GENERAL_1), ["feat.toughness"], s)
        .problems,
    ).toEqual([
      {
        kind: "duplicate-feat",
        severity: "error",
        key: GENERAL_1,
        pick: 0,
        entityId: "feat.toughness",
        message:
          'Feat "feat.toughness" is already taken and cannot be taken again.',
      },
    ]);
    // A fixed grant that gave nothing (its placement dropped) holds nothing.
    const dropped = state({
      entities: [giver],
      granted: { "background.giver": { order: 2 } },
      picks: { [GENERAL_1]: ["feat.toughness"] },
      fixedFeats: [],
    });
    expect(
      checkPicks(
        slot(openCharacterSlots(dropped), GENERAL_1),
        ["feat.toughness"],
        dropped,
      ).problems,
    ).toEqual([]);
  });

  it("[BUILD-017] a repeatable feat is legal up to maxTimes, its fixed grants counted", () => {
    const taking = (extra: Record<string, unknown>, fixed: number) => {
      const s = state({
        entities: [feat("feat.often", "GENERAL", extra as never)],
        picks: { [GENERAL_1]: ["feat.often"], [GENERAL_2]: ["feat.often"] },
        fixedFeats: Array.from({ length: fixed }, () => "feat.often"),
      });
      return [GENERAL_1, GENERAL_2].map((key) =>
        checkPicks(
          slot(openCharacterSlots(s), key),
          ["feat.often"],
          s,
        ).problems.map((p) => [p.kind, p.key, p.message]),
      );
    };
    const refused = (key: string, times: number) => [
      [
        "duplicate-feat",
        key,
        `Feat "feat.often" is already taken ${String(times)} times and cannot be taken again.`,
      ],
    ];
    const upTo = (maxTimes: number) => ({ repeatable: true, maxTimes });
    expect(taking(upTo(2), 0)).toEqual([[], []]);
    expect(taking(upTo(2), 1)).toEqual([[], refused(GENERAL_2, 2)]);
    expect(taking(upTo(3), 2)).toEqual([[], refused(GENERAL_2, 3)]);
    expect(taking(upTo(2), 2)).toEqual([
      refused(GENERAL_1, 2),
      refused(GENERAL_2, 2),
    ]);
    expect(taking({ repeatable: true }, 5)).toEqual([[], []]);
  });

  it("[BUILD-017] a fixed grant, temporary or not, is judged by the fixed grants before it", () => {
    const often = feat("feat.often", "GENERAL", {
      repeatable: true,
      maxTimes: 2,
    });
    const lent = temporarily(grantFixed("lent", "feat.often"));
    const kept = ["one", "two"].map((id) => grantFixed(id, "feat.often"));
    const given = (background: readonly JsonObject[]) =>
      play([often], { background }).problems.map((p) => p.kind);
    expect(given([lent, ...kept])).toEqual([]);
    expect(given([...kept, lent])).toEqual(["data"]);
  });

  it("[BUILD-017] a temporary pick counts only the temporary picks of earlier choices", () => {
    const slots = ["one", "two"];
    const s = state({
      entities: [
        feat("feat.often", "GENERAL", { repeatable: true, maxTimes: 2 }),
        entity("background.lender", {
          background: {},
          effects: slots.map((id) =>
            temporarily({
              id,
              activation: PASSIVE,
              grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
            }),
          ),
        }),
      ],
      picks: Object.fromEntries(
        slots.map((id) => [`background.lender/${id}@1`, ["feat.often"]]),
      ),
      fixedFeats: ["feat.often"],
    });
    const { defs } = entitySlots("background.lender", s);
    const judged = { ...s, openDefs: new Map(defs.map((d) => [d.key, d])) };
    expect(
      openSlotsFor("background.lender", judged).map((choice) =>
        checkPicks(choice, ["feat.often"], judged).problems.map((p) => p.kind),
      ),
    ).toEqual([[], ["duplicate-feat"]]);
  });

  it("[BUILD-063] a known language takes none of the count and is refused only in a language slot", () => {
    const s = state({
      entities: [
        entity("background.speaker", {
          background: {},
          effects: [
            {
              id: "talk",
              activation: PASSIVE,
              grantLanguage: { choiceCount: { constant: 1 } },
            },
            {
              id: "pick-favorite",
              activation: PASSIVE,
              choiceSet: {
                id: "favorite",
                count: { constant: 1 },
                filter: { kind: "ENTITY_KIND_LANGUAGE" },
              },
            },
            {
              id: "favorite",
              activation: PASSIVE,
              grantLanguage: { fixed: ["language.hum"] },
            },
          ],
        }),
        ...["hum", "tap"].map((name) =>
          entity(`language.${name}`, { language: {} }),
        ),
      ],
      fixedLanguages: {
        permanent: ["language.hum"],
        temporary: ["language.tap"],
      },
    });
    const choices = openSlotsFor("background.speaker", s);
    const judge = (key: string, ...picks: string[]) => {
      const r = checkPicks(slot(choices, key), picks, s);
      return [r.legal, r.problems.map((p) => [p.kind, p.pick])];
    };
    expect(
      judge("background.speaker/talk@1", "language.hum", "language.tap"),
    ).toEqual([["language.tap"], [["illegal-pick", 0]]]);
    expect(judge("background.speaker/favorite@1", "language.hum")).toEqual([
      ["language.hum"],
      [],
    ]);
  });

  it("[BUILD-058] [BUILD-063] a temporary fixed language with the id of a choice leaves the picks of the choice permanent", () => {
    const s = state({
      entities: [
        entity("background.speaker", {
          background: {},
          effects: [
            {
              id: "pick-favorite",
              activation: PASSIVE,
              choiceSet: {
                id: "favorite",
                count: { constant: 1 },
                filter: { kind: "ENTITY_KIND_LANGUAGE" },
              },
            },
            temporarily({
              id: "mood",
              activation: PASSIVE,
              choiceSet: {
                id: "mood",
                count: { constant: 1 },
                optionList: { options: [{ id: "on", label: "On" }] },
              },
            }),
            {
              id: "favorite",
              activation: PASSIVE,
              grantLanguage: { fixed: ["language.hum"] },
              when: {
                term: {
                  kind: "TERM_KIND_CHOICE_OPTION",
                  choiceId: "mood",
                  value: "on",
                },
              },
            },
          ],
        }),
        entity("language.hum", { language: {} }),
      ],
    });
    const { defs } = entitySlots("background.speaker", s);
    expect(
      defs.map((def) => [def.slot, pickLimit(def, s) === undefined]),
    ).toEqual([
      ["background.speaker/favorite", true],
      ["background.speaker/mood", false],
    ]);
  });

  it("[BUILD-063] a language picked in a choice that is no language slot is not known", () => {
    const favorite = "background.speaker/favorite@1";
    const s = state({
      entities: [
        entity("background.speaker", {
          background: {},
          effects: [
            {
              id: "favorite",
              activation: PASSIVE,
              choiceSet: {
                id: "favorite",
                count: { constant: 1 },
                filter: { kind: "ENTITY_KIND_LANGUAGE" },
              },
            },
            {
              id: "talk",
              activation: PASSIVE,
              grantLanguage: { choiceCount: { constant: 1 } },
            },
          ],
        }),
        entity("language.hum", { language: {} }),
      ],
      picks: { [favorite]: ["language.hum"] },
    });
    const { defs } = entitySlots("background.speaker", s);
    const judged = { ...s, openDefs: new Map(defs.map((d) => [d.key, d])) };
    expect(
      checkPicks(
        slot(
          openSlotsFor("background.speaker", judged),
          "background.speaker/talk@1",
        ),
        ["language.hum"],
        judged,
      ).problems,
    ).toEqual([]);
  });

  it("[BUILD-063] only the later of two language slots is refused the same pick", () => {
    const keys = ["background.speaker/talk-1@1", "background.speaker/talk-2@1"];
    const s = state({
      entities: [
        entity("background.speaker", {
          background: {},
          effects: ["talk-1", "talk-2"].map((id) => ({
            id,
            activation: PASSIVE,
            grantLanguage: { choiceCount: { constant: 1 } },
          })),
        }),
        entity("language.hum", { language: {} }),
      ],
      picks: Object.fromEntries(keys.map((key) => [key, ["language.hum"]])),
    });
    const { defs } = entitySlots("background.speaker", s);
    const judged = { ...s, openDefs: new Map(defs.map((d) => [d.key, d])) };
    const choices = openSlotsFor("background.speaker", judged);
    expect(
      keys.map((key) =>
        checkPicks(slot(choices, key), ["language.hum"], judged).problems.map(
          (p) => p.kind,
        ),
      ),
    ).toEqual([[], ["illegal-pick"]]);
  });

  it("[BUILD-016] a distinct_across_instances pick repeated by another instance is illegal-pick", () => {
    const first = "character/general-feat-1@1>feat.strike/attack@1";
    const second = "character/general-feat-2@1>feat.strike/attack@1";
    const s = state({
      picks: {
        [first]: [{ option: "melee" }],
        [second]: [{ option: "melee" }],
      },
    });
    const a = slot(openSlotsFor("feat.strike", s, GENERAL_1), first);
    const b = slot(openSlotsFor("feat.strike", s, GENERAL_2), second);
    expect(checkPicks(a, [{ option: "melee" }], s).problems).toEqual([]);
    expect(checkPicks(b, [{ option: "melee" }], s).problems).toEqual([
      {
        kind: "illegal-pick",
        severity: "error",
        key: second,
        pick: 0,
        message:
          'Pick {"option":"melee"} of slot "feat.strike/attack" is already picked by another instance.',
      },
    ]);
    expect(checkPicks(b, [{ option: "ranged" }], s).problems).toEqual([]);
  });

  describe("a distinct_across_instances pick shared with a preset", () => {
    const first = "character/general-feat-1@1>feat.strike/attack@1";
    const second = "character/general-feat-2@1>feat.strike/attack@1";
    const melee = { option: "melee" };
    const base = state({ picks: { [first]: [melee], [second]: [melee] } });
    const open = (via: string) =>
      entitySlots("feat.strike", base, via).defs.find(
        (d) => d.slot === "feat.strike/attack",
      ) as SlotDef;
    const filled = (via: string): SlotDef => ({
      ...open(via),
      preset: { picks: [melee], complete: true },
    });
    const kinds = (def: SlotDef, s: State) =>
      judgePicks(def, [melee], s).problems.map((p) => p.kind);

    it("[BUILD-016] stays with the choice the preset fills, whatever the keys", () => {
      for (const [preset, picked] of [
        [GENERAL_1, GENERAL_2],
        [GENERAL_2, GENERAL_1],
      ] as const) {
        const def = open(picked);
        const other = filled(preset);
        const s = {
          ...base,
          openDefs: new Map([def, other].map((d) => [d.key, d])),
        };
        expect(kinds(def, s)).toEqual(["illegal-pick"]);
        expect(judgePicks(other, [], s)).toEqual({
          legal: [melee],
          problems: [],
        });
      }
    });

    it("[BUILD-016] stays with both choices when presets fill the two", () => {
      const defs = [filled(GENERAL_1), filled(GENERAL_2)];
      const s = { ...base, openDefs: new Map(defs.map((d) => [d.key, d])) };
      for (const def of defs)
        expect(judgePicks(def, [], s)).toEqual({
          legal: [melee],
          problems: [],
        });
    });

    it("[BUILD-016] follows the order of choices alone when they are owned items'", () => {
      const def = open(GENERAL_1);
      const other = filled(GENERAL_2);
      const s = {
        ...base,
        openDefs: new Map([def, other].map((d) => [d.key, d])),
        itemAddresses: new Map([
          [first, "a"],
          [second, "b"],
        ]),
      };
      expect(kinds(def, s)).toEqual([]);
    });
  });

  it("[BUILD-017] excess picks apply in pick order up to the count, the rest too-many-picks; illegal picks use no count", () => {
    const s = state();
    const two = slot(
      openSlotsFor("background.picker", s),
      "background.picker/two@1",
    );
    const r = checkPicks(
      two,
      [
        "feat.foreign",
        "feat.own",
        "feat.versatile",
        "feat.lineage-a",
        "feat.lineage-b",
      ],
      s,
    );
    expect(r.legal).toEqual(["feat.own", "feat.lineage-a"]);
    expect(r.problems.map((p) => [p.kind, p.pick])).toEqual([
      ["illegal-pick", 0],
      ["illegal-pick", 2],
      ["lineage-limit", 4],
    ]);
    const over = checkPicks(
      two,
      ["feat.own", "feat.lineage-a", "feat.lineage-b"].reverse(),
      s,
    );
    expect(over.problems.map((p) => [p.kind, p.pick])).toEqual([
      ["lineage-limit", 1],
    ]);
    const three = checkPicks(
      slot(openCharacterSlots(s), GENERAL_1),
      ["feat.toughness", "feat.again"],
      s,
    );
    expect(three).toEqual({
      legal: ["feat.toughness"],
      problems: [
        {
          kind: "too-many-picks",
          severity: "error",
          key: GENERAL_1,
          pick: 1,
          entityId: "feat.again",
          message:
            'Pick "feat.again" is more than slot "character/general-feat-1" takes.',
        },
      ],
    });
  });

  it("[BUILD-003] picks of a slot that is not open are orphaned-pick", () => {
    const s = state();
    const gone: OpenChoice = {
      ...slot(openCharacterSlots(s), GENERAL_1),
      key: "character/general-feat-9@1",
      slot: "character/general-feat-9",
    };
    expect(
      checkPicks(gone, ["feat.toughness"], s).problems.map((p) => [
        p.kind,
        p.key,
        p.message,
      ]),
    ).toEqual([
      [
        "orphaned-pick",
        "character/general-feat-9@1",
        'Pick "feat.toughness" is in slot "character/general-feat-9", which is not open.',
      ],
    ]);
  });
});
