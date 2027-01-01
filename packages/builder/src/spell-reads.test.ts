import { describe, expect, test } from "vitest";
import { create, type JsonObject } from "@bufbuild/protobuf";
import {
  type SpellcastingRef,
  SpellcastingRefSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { entity } from "../test/fixtures/index.ts";
import type { SlotDef } from "./slots.ts";
import { testState } from "./slots.testing.ts";
import {
  entryTradition,
  entryTraditions,
  grantedSpellEffects,
  repeatsBefore,
  repertoireChoices,
  spellsBefore,
} from "./spell-reads.ts";
import { casterJson, spellChoice } from "./spellcasting.testing.ts";
import { instanceKey, type Owner, type State } from "./state.ts";
import type { Pick } from "./types.ts";

const EMBER = "tradition.ember";
const TIDE = "tradition.tide";
const SINGER = ["class.singer", "class-feature.singing"] as const;
const ENGRAVER = ["class.engraver", "class-feature.engraving"] as const;
const CANTRIPS = "class-feature.singing/cantrips@1";
const RANK_1 = "class-feature.singing/rank-1@1";
const ENGRAVED = "class-feature.engraving/cantrips@1";

const byId = (id: string): SpellcastingRef =>
  create(SpellcastingRefSchema, { ref: { case: "entryId", value: id } });
const classEntry = create(SpellcastingRefSchema, {
  ref: { case: "classEntry", value: true },
});

const passive = (id: string, kind: JsonObject): JsonObject => ({
  id,
  activation: "ACTIVATION_PASSIVE",
  ...kind,
});

const feat = (
  name: string,
  effects: JsonObject[],
  extra: JsonObject = {},
): JsonObject =>
  entity(`feat.${name}`, {
    feat: { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
    effects,
    ...extra,
  });

const innate = (id: string, more: JsonObject = {}): JsonObject =>
  passive(id, {
    grantSpellcasting: { id, kind: "SPELLCASTING_KIND_INNATE", ...more },
  });

const modify = (
  id: string,
  match: JsonObject,
  change: JsonObject,
): JsonObject => passive(id, { modifySpellcasting: { match, ...change } });

const traditionChoice = (id: string): JsonObject =>
  passive(id, {
    choiceSet: {
      id,
      prompt: "Pick a made-up tradition.",
      count: { constant: 1 },
      filter: { kind: "ENTITY_KIND_TRADITION" },
    },
  });

/** The caster data and `extra`, with `granted` granted in that order. */
const stateOf = (
  granted: readonly string[],
  picks: Readonly<Record<string, readonly Pick[]>> = {},
  extra: readonly JsonObject[] = [],
): State =>
  testState({
    entities: [...casterJson(), ...extra],
    granted: Object.fromEntries(granted.map((id, order) => [id, { order }])),
    picks,
  });

/** `state` with exactly the instances `owners`, in that order. */
const withInstances = (state: State, owners: readonly Owner[]): State => ({
  ...state,
  instances: new Map(
    owners.map((owner, order) => [instanceKey(owner), { owner, order }]),
  ),
});

const traditionsOf = (state: State) =>
  entryTraditions(grantedSpellEffects(state), state);

const sorted = (set: ReadonlySet<string>): string[] => [...set].sort();

describe("grantedSpellEffects", () => {
  test("[BUILD-056] lists the applying effects in application order with their carriers", () => {
    const effects = grantedSpellEffects(
      stateOf(["subclass.ember-choir", ...SINGER]),
    );
    expect(effects.map((e) => [e.source, e.effect.id, e.order])).toEqual([
      ["subclass.ember-choir", "tradition", 0],
      ["subclass.ember-choir", "spells", 0],
      ["subclass.ember-choir", "focus-spell", 0],
      ["class-feature.singing", "singing", 2],
      ["class-feature.singing", "focus", 2],
    ]);
  });

  test("[BUILD-056] sorts the instances by order, whatever their place in the map", () => {
    const state = stateOf([...SINGER, "subclass.ember-choir"]);
    const instances = new Map([
      [
        "late",
        { owner: { entityId: "class-feature.singing" }, order: 4 },
      ] as const,
      [
        "early",
        { owner: { entityId: "subclass.ember-choir" }, order: 3 },
      ] as const,
    ]);
    const sources = grantedSpellEffects({ ...state, instances }).map(
      (e) => e.source,
    );
    expect([...new Set(sources)]).toEqual([
      "subclass.ember-choir",
      "class-feature.singing",
    ]);
  });

  test("[BUILD-058] leaves out an instance that doesn't apply", () => {
    const state = stateOf(["feat.copied"], {}, [
      feat("copied", [innate("copied")]),
    ]);
    const owner = { entityId: "feat.copied" };
    const read = (unapplied: boolean) =>
      grantedSpellEffects({
        ...state,
        instances: new Map([["copied", { owner, order: 0, unapplied }]]),
      });
    expect(read(false)).toHaveLength(1);
    expect(read(true)).toEqual([]);
  });

  test("[BUILD-056] leaves out an effect whose `when` is false, one that isn't passive and a skipped copy", () => {
    const state = stateOf(["feat.off", "feat.toggled", "feat.copied"], {}, [
      feat("off", [
        {
          ...innate("off"),
          when: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.absent" },
          },
        },
      ]),
      feat("toggled", [
        { ...innate("toggled"), activation: "ACTIVATION_TOGGLED" },
      ]),
      feat("copied", [innate("copied")]),
    ]);
    expect(grantedSpellEffects(state).map((e) => e.effect.id)).toEqual([
      "copied",
    ]);
    const copied = state.entities.get("feat.copied");
    if (copied === undefined) throw new Error("no copied feat");
    const owner = { entityId: copied.id };
    const skipped: State = {
      ...state,
      copies: new Map([
        [
          "copied",
          {
            address: "copied",
            entity: copied,
            owner,
            grantor: { entityId: "feat.off" },
            skipped: true,
          },
        ],
      ]),
    };
    expect(grantedSpellEffects(skipped)).toEqual([]);
  });
});

describe("entryTradition", () => {
  test("[BUILD-056] reads an entry by its id and as the class entry", () => {
    const state = stateOf([...SINGER, "subclass.tide-choir"]);
    expect(entryTradition(byId("singing"), state)).toEqual({ tradition: TIDE });
    expect(entryTradition(byId("singer-focus"), state)).toEqual({
      tradition: TIDE,
    });
    expect(entryTradition(classEntry, state)).toEqual({ tradition: TIDE });
    expect(entryTradition(classEntry, stateOf(ENGRAVER))).toEqual({
      tradition: EMBER,
    });
  });

  test("[BUILD-056] is unset before the connection is picked", () => {
    expect(entryTradition(classEntry, stateOf(SINGER))).toEqual({});
  });

  test("[BUILD-056] is undefined for an entry the character lacks", () => {
    const state = stateOf(["feat.gift"], {}, [
      feat("gift", [innate("gift", { traditionId: TIDE })]),
    ]);
    expect(entryTradition(byId("singing"), state)).toBeUndefined();
    expect(entryTradition(classEntry, state)).toBeUndefined();
    expect(
      entryTradition(create(SpellcastingRefSchema), stateOf(SINGER)),
    ).toBeUndefined();
  });

  test("[BUILD-052] the class entry isn't a feat's entry or a class's focus entry", () => {
    const state = stateOf(["feat.study", ...SINGER], {}, [
      feat("study", [
        passive("study", {
          grantSpellcasting: {
            id: "study",
            kind: "SPELLCASTING_KIND_PREPARED",
            traditionId: TIDE,
          },
        }),
      ]),
    ]);
    expect(entryTradition(classEntry, state)).toEqual({});
  });

  test("[BUILD-052] the class entry isn't one that a feature of another class grants", () => {
    const feature = "class-feature.engraving";
    expect(entryTradition(classEntry, stateOf([feature]))).toBeUndefined();
    expect(entryTradition(classEntry, stateOf([feature, ...SINGER]))).toEqual(
      {},
    );
  });

  test("[BUILD-052] the class entry may come from the class itself, after its focus entry", () => {
    const reciter = entity("class.reciter", {
      class: {
        classTrait: "singer",
        keyAttributes: ["ATTRIBUTE_WISDOM"],
        hpPerLevel: 6,
      },
      effects: ["focus", "prepared"].map((id) =>
        passive(id, {
          grantSpellcasting: {
            id,
            kind: `SPELLCASTING_KIND_${id.toUpperCase()}`,
            traditionId: id === "focus" ? EMBER : TIDE,
          },
        }),
      ),
    });
    expect(
      entryTradition(classEntry, stateOf(["class.reciter"], {}, [reciter])),
    ).toEqual({ tradition: TIDE });
  });
});

describe("entryTraditions", () => {
  test("[BUILD-052] two different changes keep the first in application order and list both", () => {
    const both = ["subclass.tide-choir", "subclass.ember-choir"];
    expect(traditionsOf(stateOf([...SINGER, ...both])).get("singing")).toEqual({
      tradition: TIDE,
      conflict: [TIDE, EMBER],
    });
    expect(
      traditionsOf(stateOf([...both.toReversed(), ...SINGER])).get("singing"),
    ).toEqual({ tradition: EMBER, conflict: [EMBER, TIDE] });
  });

  test("[BUILD-052] two equal changes are no conflict", () => {
    const again = feat("again", [
      modify("again", { entryIds: ["singing"] }, { traditionId: TIDE }),
    ]);
    const state = stateOf(
      [...SINGER, "subclass.tide-choir", "feat.again"],
      {},
      [again],
    );
    expect(traditionsOf(state).get("singing")).toEqual({ tradition: TIDE });
  });

  test("[BUILD-052] a change by choice takes the choice's pick and leaves the entry open without one", () => {
    const turn = feat("turn", [
      traditionChoice("new-tradition"),
      modify(
        "turn",
        { entryIds: ["engraving"] },
        { traditionChoice: "new-tradition" },
      ),
    ]);
    const granted = [...ENGRAVER, "feat.turn"];
    expect(traditionsOf(stateOf(granted, {}, [turn])).get("engraving")).toEqual(
      {},
    );
    expect(
      traditionsOf(
        stateOf(granted, { "feat.turn/new-tradition@1": [TIDE] }, [turn]),
      ).get("engraving"),
    ).toEqual({ tradition: TIDE });
  });

  test("[BUILD-052] an entry's own tradition choice decides, by the instance's own pick", () => {
    const gift = feat("gift", [
      traditionChoice("source"),
      innate("gift", { traditionChoice: "source" }),
    ]);
    const via = "class-feature.singing/extra@1";
    const at = (picks: Readonly<Record<string, readonly Pick[]>>) =>
      traditionsOf(
        withInstances(stateOf(["feat.gift"], picks, [gift]), [
          { entityId: "feat.gift", via },
        ]),
      ).get("gift");
    expect(at({})).toEqual({});
    expect(at({ "feat.gift/source@1": [EMBER] })).toEqual({});
    expect(at({ [`${via}>feat.gift/source@1`]: [TIDE] })).toEqual({
      tradition: TIDE,
    });
  });

  describe("a match by kind", () => {
    const own = { traditionId: EMBER };
    const extra = [
      feat("plain", [innate("plain", own)]),
      feat("marked", [innate("marked", own)], { traits: [{ name: "moon" }] }),
      feat("twice", [innate("twice", own)], {
        traits: [{ name: "moon" }, { name: "sun" }],
      }),
      feat("general", [innate("general", own)], {
        feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
        traits: [{ name: "moon" }, { name: "sun" }],
      }),
      entity("background.drifter", {
        background: {},
        effects: [innate("drifter", own)],
        traits: [{ name: "moon" }, { name: "sun" }],
      }),
    ];
    const changed = (match: JsonObject): string[] => {
      const state = stateOf(
        [
          ...ENGRAVER,
          "feat.plain",
          "feat.marked",
          "feat.twice",
          "feat.general",
          "background.drifter",
          "feat.change",
        ],
        {},
        [...extra, feat("change", [modify("c", match, { traditionId: TIDE })])],
      );
      return [...traditionsOf(state)]
        .filter(([, t]) => t.tradition === TIDE)
        .map(([id]) => id);
    };
    const kind = "SPELLCASTING_KIND_INNATE";

    test("[BUILD-052] takes every entry of the kind and no other", () => {
      expect(changed({ kind })).toEqual([
        "plain",
        "marked",
        "twice",
        "general",
        "drifter",
      ]);
    });

    test("[BUILD-052] takes only the entries of feats of the named category", () => {
      expect(changed({ kind, featCategory: "FEAT_CATEGORY_ANCESTRY" })).toEqual(
        ["plain", "marked", "twice"],
      );
    });

    test("[BUILD-052] takes only the entries of feats with every named trait", () => {
      expect(changed({ kind, featTraits: ["moon", "sun"] })).toEqual([
        "twice",
        "general",
      ]);
      expect(
        changed({
          kind,
          featCategory: "FEAT_CATEGORY_ANCESTRY",
          featTraits: ["moon"],
        }),
      ).toEqual(["marked", "twice"]);
    });
  });

  test("[BUILD-052] class statistics give the class entry's final tradition, whichever comes first", () => {
    const gift = feat("gift", [
      innate("gift", { traditionId: EMBER }),
      modify("stats", { entryIds: ["gift"] }, { classStatistics: true }),
    ]);
    const all = ["feat.gift", ...SINGER, "subclass.tide-choir"];
    for (const granted of [all, all.toReversed()])
      expect(traditionsOf(stateOf(granted, {}, [gift])).get("gift")).toEqual({
        tradition: TIDE,
      });
    expect(
      traditionsOf(stateOf(["feat.gift"], {}, [gift])).get("gift"),
    ).toEqual({ tradition: EMBER });
  });
});

describe("spellsBefore", () => {
  /** What the entries that take the choice `key` have before it. */
  const before = (key: string, state: State): string[] =>
    sorted(new Set(spellsBefore(key, state).flatMap((e) => [...e.spells])));

  test("[BUILD-056] holds the entry's own spells and the grants of class, class feature and subclass, whatever the keys", () => {
    const extra = [
      entity("class.reciter", {
        class: {
          classTrait: "singer",
          keyAttributes: ["ATTRIBUTE_WISDOM"],
          hpPerLevel: 6,
        },
        effects: [
          passive("taught", {
            grantSpells: {
              entry: { classEntry: true },
              spells: [{ spellId: "spell.warmth" }],
            },
          }),
        ],
      }),
      entity("class-feature.reciting", {
        classFeature: { classId: "class.reciter", level: 1 },
        effects: [
          passive("reciting", {
            grantSpellcasting: {
              id: "singing",
              kind: "SPELLCASTING_KIND_SPONTANEOUS",
              spellIds: ["spell.cinder"],
              choiceIds: ["a-first"],
            },
          }),
          spellChoice("a-first", 1, true, "singing"),
          passive("more", {
            grantSpells: {
              entry: { entryId: "singing" },
              spells: [{ spellId: "spell.smolder" }],
            },
          }),
        ],
      }),
    ];
    const state = stateOf(
      ["class.reciter", "class-feature.reciting", "subclass.ember-choir"],
      {},
      extra,
    );
    expect(before("class-feature.reciting/a-first@1", state)).toEqual([
      "spell.cinder@1",
      "spell.flare@1",
      "spell.smolder@1",
      "spell.spark@1",
      "spell.warmth@1",
    ]);
  });

  test("[BUILD-056] holds an earlier pick and not a later or its own one", () => {
    const state = stateOf(SINGER, {
      [CANTRIPS]: ["spell.spark"],
      [RANK_1]: ["spell.flare"],
    });
    expect(before(RANK_1, state)).toEqual(["spell.spark@1"]);
    expect(before(CANTRIPS, state)).toEqual([]);
  });

  test("[BUILD-056] a preset comes first, whatever its key", () => {
    const zeal = feat("zeal", [
      passive("more", {
        grantSpells: { entry: { classEntry: true }, choiceIds: ["more"] },
      }),
      spellChoice("more", 1, true, "singing"),
    ]);
    const key = "feat.zeal/more@1";
    const state = stateOf([...SINGER, "feat.zeal"], {}, [zeal]);
    const preset: SlotDef["preset"] = {
      picks: ["spell.steam"],
      complete: true,
    };
    const def = (d: Partial<SlotDef>) => ({ key, ...d }) as SlotDef;
    const open = (d: Partial<SlotDef>): State => ({
      ...state,
      choicePicks: new Map([[key, ["spell.steam"]]]),
      openDefs: new Map([[key, def(d)]]),
    });
    expect(before(CANTRIPS, open({}))).toEqual([]);
    expect(before(CANTRIPS, open({ preset }))).toEqual(["spell.steam@1"]);
  });

  test("[BUILD-056] keeps a pick that a later choice of the entry replaced", () => {
    const swap = feat("swap", [
      passive("swap", {
        grantSpells: {
          entry: { classEntry: true },
          choiceIds: ["new"],
          replacesChoice: "old",
        },
      }),
      passive("old", {
        choiceSet: {
          id: "old",
          prompt: "Pick a made-up cantrip to replace.",
          count: { constant: 1 },
          filter: {
            kind: "ENTITY_KIND_SPELL",
            spell: { pickedIn: { classEntry: true } },
          },
        },
      }),
      spellChoice("new", 1, true, "singing"),
    ]);
    const state = stateOf(
      [...SINGER, "feat.swap"],
      {
        [CANTRIPS]: ["spell.spark", "spell.cinder"],
        "feat.swap/old@1": ["spell.spark"],
      },
      [swap],
    );
    expect(before("feat.swap/new@1", state)).toEqual([
      "spell.cinder@1",
      "spell.spark@1",
    ]);
  });

  test("[BUILD-056] leaves out a feat's grant, also when a class grants the feat", () => {
    const bonus = feat("bonus", [
      passive("bonus", {
        grantSpells: {
          entry: { classEntry: true },
          spells: [{ spellId: "spell.spark" }],
        },
      }),
    ]);
    const state = testState({
      entities: [...casterJson(), bonus],
      granted: {
        "class.singer": { order: 0 },
        "class-feature.singing": { grantor: "class.singer", order: 1 },
        "feat.bonus": { grantor: "class.singer", order: 2 },
      },
    });
    expect(before(CANTRIPS, state)).toEqual([]);
  });

  test("[BUILD-056] leaves out what other entries have", () => {
    const gift = feat("a-gift", [
      innate("gift", { traditionId: EMBER, choiceIds: ["gift"] }),
      spellChoice("gift", 1, true, "gift"),
    ]);
    const state = stateOf(
      [...SINGER, "subclass.ember-choir", "feat.a-gift"],
      { "feat.a-gift/gift@1": ["spell.cinder"] },
      [gift],
    );
    expect(before(CANTRIPS, state)).toEqual(["spell.flare@1", "spell.spark@1"]);
    expect(before("feat.a-gift/gift@1", state)).toEqual([]);
  });

  test("[BUILD-056] is empty for a choice that joins no entry", () => {
    const lost = feat("lost", [
      passive("lost", {
        grantSpells: { entry: { entryId: "absent" }, choiceIds: ["lost"] },
      }),
      spellChoice("lost", 1, true, "absent"),
    ]);
    const state = stateOf(
      [...SINGER, "subclass.ember-choir", "feat.lost"],
      {},
      [lost],
    );
    expect(before("feat.lost/lost@1", state)).toEqual([]);
    expect(before("class.singer/absent@1", state)).toEqual([]);
  });

  test("[BUILD-052] [BUILD-056] two instances of one entity make one entry with the picks and spells of both", () => {
    const gift = feat("gift", [
      innate("gift", {
        traditionId: EMBER,
        spellIds: ["spell.warmth"],
        choiceIds: ["pick"],
      }),
      spellChoice("pick", 1, true, "gift"),
    ]);
    const first = "a/x@1>feat.gift/pick@1";
    const second = "b/x@1>feat.gift/pick@1";
    const state = withInstances(
      stateOf(
        ["feat.gift"],
        { [first]: ["spell.spark"], [second]: ["spell.cinder"] },
        [gift],
      ),
      [
        { entityId: "feat.gift", via: "b/x@1" },
        { entityId: "feat.gift", via: "a/x@1" },
      ],
    );
    expect(traditionsOf(state).size).toBe(1);
    expect(before(first, state)).toEqual(["spell.warmth@1"]);
    expect(before(second, state)).toEqual(["spell.spark@1", "spell.warmth@1"]);
  });

  test("[BUILD-053] a spell counts at the rank its grant or pick names, else at its own", () => {
    const lore = entity("subclass.lore", {
      subclass: { classId: "class.singer", subclassKind: "connection" },
      effects: [
        passive("lore", {
          grantSpells: {
            entry: { classEntry: true },
            spells: [
              { spellId: "spell.flare", rank: 3 },
              { spellId: "spell.beacon" },
              { spellId: "spell.spark", rank: 2 },
              { spellId: "spell.unknown" },
            ],
          },
        }),
      ],
    });
    const state = stateOf(
      [...SINGER, "subclass.lore"],
      { [CANTRIPS]: [{ spell: "spell.smolder", rank: 2 }] },
      [lore],
    );
    expect(before(RANK_1, state)).toEqual([
      "spell.beacon@2",
      "spell.flare@3",
      "spell.smolder@2",
      "spell.spark@2",
    ]);
  });

  test("[BUILD-053] a cantrip counts at half the level rounded up, whatever rank its pick names", () => {
    const high = entity("spell.high", {
      spell: { rank: 3, cantrip: true, traditions: [EMBER] },
    });
    const state = stateOf(
      SINGER,
      { [CANTRIPS]: ["spell.high", { spell: "spell.spark", rank: 5 }] },
      [high],
    );
    expect(before(RANK_1, state)).toEqual(["spell.high@1", "spell.spark@1"]);
    expect(before(RANK_1, { ...state, level: 3 as 1 })).toEqual([
      "spell.high@2",
      "spell.spark@2",
    ]);
  });

  test("[BUILD-053] a focus entry's spell counts at half the level rounded up unless its grant fixes the rank", () => {
    const zeal = entity("class-feature.zeal", {
      classFeature: { classId: "class.singer", level: 1 },
      effects: [
        passive("zeal", {
          grantSpells: {
            entry: { entryId: "singer-focus" },
            choiceIds: ["a", "b"],
            spells: [
              { spellId: "spell.beacon" },
              { spellId: "spell.undertow", rank: 4 },
            ],
          },
        }),
        spellChoice("a", 1, false, "singer-focus"),
        spellChoice("b", 1, false, "singer-focus"),
      ],
    });
    const state = stateOf(
      [...SINGER, "class-feature.zeal"],
      { "class-feature.zeal/a@1": [{ spell: "spell.kindle", rank: 3 }] },
      [zeal],
    );
    expect(before("class-feature.zeal/b@1", state)).toEqual([
      "spell.beacon@1",
      "spell.kindle@1",
      "spell.undertow@4",
    ]);
  });

  test("[BUILD-053][BUILD-056] holds the patron deity's spells that a subclass grants, a cantrip at the rank its grant fixes", () => {
    const devout = entity("subclass.devout", {
      subclass: { classId: "class.singer", subclassKind: "connection" },
      effects: [
        passive("devout", {
          grantSpells: { entry: { classEntry: true }, deitySpells: true },
        }),
      ],
    });
    const beam = entity("deity.beam", {
      deity: { spells: [{ spellId: "spell.spark", rank: 2 }] },
    });
    const granted = [...SINGER, "subclass.devout"];
    expect(before(RANK_1, stateOf(granted, {}, [devout]))).toEqual([]);
    expect(
      before(
        RANK_1,
        stateOf(granted, { "character/deity@1": ["deity.lantern"] }, [devout]),
      ),
    ).toEqual(["spell.beacon@2", "spell.flare@1"]);
    expect(
      before(
        RANK_1,
        stateOf(granted, { "character/deity@1": ["deity.beam"] }, [
          devout,
          beam,
        ]),
      ),
    ).toEqual(["spell.spark@2"]);
  });
});

describe("repeatsBefore", () => {
  test("[BUILD-056] judges a choice for entries of different kinds by each entry's own rank and spells", () => {
    const both = feat("both", [
      passive("class", {
        grantSpells: { entry: { classEntry: true }, choiceIds: ["both"] },
      }),
      passive("focus", {
        grantSpells: {
          entry: { entryId: "singer-focus" },
          choiceIds: ["both", "a"],
        },
      }),
      spellChoice("both", 1, false, "singing"),
      spellChoice("a", 1, false, "singer-focus"),
    ]);
    const state: State = {
      ...stateOf(
        [...SINGER, "feat.both"],
        {
          [RANK_1]: [{ spell: "spell.kindle", rank: 3 }],
          "feat.both/a@1": ["spell.undertow"],
        },
        [both],
      ),
      level: 5 as 1,
    };
    const repeats = repeatsBefore("feat.both/both@1", state);
    expect(repeats("spell.kindle", 3)).toBe(true);
    expect(repeats("spell.kindle", 1)).toBe(false);
    expect(repeats("spell.undertow", 1)).toBe(true);
    expect(repeats("spell.unknown", 1)).toBe(false);
  });
});

describe("repertoireChoices", () => {
  test("[BUILD-056] lists the choices that join a spontaneous entry", () => {
    const more = feat("more", [
      passive("more", {
        grantSpells: { entry: { classEntry: true }, choiceIds: ["more"] },
      }),
      spellChoice("more", 1, true, "singing"),
    ]);
    const state = stateOf([...SINGER, "feat.more"], {}, [more]);
    const keys = [CANTRIPS, RANK_1, "feat.more/more@1"];
    expect(repertoireChoices(classEntry, state)).toEqual(keys);
    expect(repertoireChoices(byId("singing"), state)).toEqual(keys);
  });

  test("[BUILD-056] leaves out a choice that a preset fills and one that replaces picks", () => {
    const more = feat("more", [
      passive("more", {
        grantSpells: { entry: { classEntry: true }, choiceIds: ["more"] },
      }),
      spellChoice("more", 1, true, "singing"),
      passive("swap", {
        grantSpells: {
          entry: { classEntry: true },
          choiceIds: ["new"],
          replacesChoice: "old",
        },
      }),
      spellChoice("new", 1, true, "singing"),
    ]);
    const key = "feat.more/more@1";
    const state = stateOf([...SINGER, "feat.more"], {}, [more]);
    expect(repertoireChoices(classEntry, state)).toEqual([
      CANTRIPS,
      RANK_1,
      key,
    ]);
    const preset: SlotDef["preset"] = {
      picks: ["spell.steam"],
      complete: true,
    };
    const filled: State = {
      ...state,
      openDefs: new Map([[key, { key, preset } as SlotDef]]),
    };
    expect(repertoireChoices(classEntry, filled)).toEqual([CANTRIPS, RANK_1]);
  });

  test("[BUILD-056] is empty for a prepared and for an absent class entry", () => {
    const prepared = stateOf(ENGRAVER, { [ENGRAVED]: ["spell.spark"] });
    expect(repertoireChoices(classEntry, prepared)).toEqual([]);
    expect(repertoireChoices(classEntry, stateOf([]))).toEqual([]);
  });
});
