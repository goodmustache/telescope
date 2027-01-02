import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { character } from "../test/fixtures/activate.ts";
import { armorTraining } from "../test/fixtures/training.ts";
import { armorClass } from "./armor.ts";
import {
  type CharacterSheet as Sheet,
  computeSheet,
  computeStat,
  type ModifierSource,
  type SheetExtras,
} from "./pipeline.ts";
import {
  attributeValues,
  eff,
  ent,
  makeState,
  modifier,
  src,
} from "./pipeline.testing.ts";
import type { State, Training } from "./state.ts";
import type { Attribute, SpellcastingEntry, Stat } from "./types.ts";

const ancestry = ent("ancestry.sample", {
  ancestry: { hp: 8, size: "SIZE_MEDIUM" },
});
const klass = ent("class.sample", {
  class: {
    classTrait: "sample",
    hpPerLevel: 10,
    keyAttributes: ["ATTRIBUTE_WISDOM"],
  },
});
const skills = [
  ent("skill.brawn", { skill: { attribute: "ATTRIBUTE_STRENGTH" } }),
  ent("skill.finesse", { skill: { attribute: "ATTRIBUTE_DEXTERITY" } }),
  ent("skill.insight", { skill: { attribute: "ATTRIBUTE_WISDOM" } }),
];
const loreTemplate = ent("skill.lore", {
  skill: { attribute: "ATTRIBUTE_INTELLIGENCE", isLoreTemplate: true },
});

const train = (
  selector: string,
  rank: number,
  source: string,
  order = 0,
): Training => ({
  selector,
  rank,
  source,
  order,
});

const attributes: Partial<Record<Attribute, number>> = {
  strength: 1,
  dexterity: 1,
  constitution: 2,
  intelligence: 1,
  wisdom: 3,
};

function sampleState(
  over: Partial<Parameters<typeof makeState>[0]> = {},
): State {
  return makeState({
    entities: [ancestry, klass, ...skills, loreTemplate],
    attributes,
    keyAttribute: "wisdom",
    trainings: [
      train("perception", 1, "class.sample"),
      train("save.fortitude", 1, "class.sample"),
      train("save.reflex", 1, "class.sample"),
      train("save.will", 2, "class.sample"),
      train("class-dc", 1, "class.sample"),
      train("skill.insight", 1, "background.sample", 1),
      train("lore.spacefaring", 1, "background.sample", 1),
    ],
    gearTrainings: [
      armorTraining({ categories: ["ARMOR_CATEGORY_UNARMORED"] }, 1),
    ],
    ...over,
  });
}

type Extras = Omit<SheetExtras, "armor" | "spellcasting"> &
  Partial<SheetExtras>;

function extras(over: Partial<SheetExtras> = {}): Extras {
  return {
    attributes: attributeValues(attributes),
    reliable: true,
    ancestry,
    class: klass,
    skills,
    worship: [],
    ...over,
  };
}

const sheetOf = (
  sources: readonly ModifierSource[] = [],
  state = sampleState(),
  ex: Extras = extras(),
): Sheet =>
  computeSheet(state, sources, {
    ...ex,
    spellcasting: ex.spellcasting ?? { entries: [], problems: [] },
    armor:
      ex.armor ??
      armorClass({
        file: character([]).file,
        items: new Map(),
        state,
        ranks: ex.ranks ?? state,
        sources,
        loadout: {
          items: [],
          hands: 2,
          handParts: [],
          freeHands: 2,
          beside: [],
          entries: new Map(),
        },
        unverifiedItems: new Set(),
        unverified: ex.unverifiedEntities ?? new Set(),
      }).value,
  });

function stat(sheet: Sheet, id: string): Stat {
  const s = sheet.stats.get(id) ?? sheet.speeds.get(id);
  if (s === undefined) throw new Error(`no stat ${id}`);
  return s;
}
const total = (sheet: Sheet, id: string): number => stat(sheet, id).total;

const CHECKS = [
  "perception",
  "save.fortitude",
  "save.reflex",
  "save.will",
  "skill.brawn",
  "skill.finesse",
  "skill.insight",
  "lore.spacefaring",
  "attribute-check.strength",
  "attribute-check.dexterity",
  "attribute-check.constitution",
  "attribute-check.intelligence",
  "attribute-check.wisdom",
  "attribute-check.charisma",
];

describe("computeSheet", () => {
  it("[BUILD-025] max HP is ancestry 8 + class 10 + Con 2 = 20, with a part for each", () => {
    const hp = stat(sheetOf(), "hp.max");
    expect(hp.total).toBe(20);
    expect(hp.base).toEqual([
      { label: "ancestry", value: 8, source: "ancestry.sample" },
      { label: "class", value: 10, source: "class.sample" },
      { label: "constitution", value: 2 },
    ]);
  });

  it("[BUILD-001] a state with nothing granted computes: attributes +0, max HP 0", () => {
    const empty = sheetOf([], makeState(), {
      attributes: attributeValues(),
      reliable: true,
      skills: [],
      worship: [],
    });
    expect(total(empty, "hp.max")).toBe(0);
    expect(total(empty, "ac")).toBe(10);
    expect(empty.size).toBeUndefined();
  });

  it("[BUILD-025] [BUILD-024] Perception trained at level 1 is Wis + 3", () => {
    const p = stat(sheetOf(), "perception");
    expect(p.total).toBe(6);
    expect(p.base).toEqual([
      { label: "wisdom", value: 3 },
      { label: "trained", value: 3, source: "class.sample" },
    ]);
  });

  it("[BUILD-025] [BUILD-024] an untrained skill is its attribute + 0", () => {
    const s = stat(sheetOf(), "skill.brawn");
    expect(s.total).toBe(1);
    expect(s.base).toEqual([
      { label: "strength", value: 1 },
      { label: "untrained", value: 0 },
    ]);
    expect(total(sheetOf(), "skill.insight")).toBe(6);
    expect(total(sheetOf(), "save.will")).toBe(3 + 5);
  });

  it("[BUILD-021] a trained Lore is a stat on the Lore template's attribute", () => {
    breaksRule("enum.not_in");
    expect(stat(sheetOf(), "lore.spacefaring").base).toEqual([
      { label: "intelligence", value: 1 },
      { label: "trained", value: 3, source: "background.sample" },
    ]);
    const noTemplate = sampleState({ entities: [ancestry, klass, ...skills] });
    expect(total(sheetOf([], noTemplate), "lore.spacefaring")).toBe(4);
    const unsetTemplate = sampleState({
      entities: [
        ancestry,
        klass,
        ...skills,
        ent("skill.lore", {
          skill: { attribute: "ATTRIBUTE_UNSPECIFIED", isLoreTemplate: true },
        }),
      ],
    });
    expect(
      stat(sheetOf([], unsetTemplate), "lore.spacefaring").base[0],
    ).toEqual({
      label: "intelligence",
      value: 1,
    });
  });

  it("[BUILD-025] class DC is 10 + key attribute + proficiency", () => {
    const dc = stat(sheetOf(), "class-dc");
    expect(dc.total).toBe(16);
    expect(dc.base).toEqual([
      { label: "base", value: 10 },
      { label: "wisdom", value: 3 },
      { label: "trained", value: 3, source: "class.sample" },
    ]);
  });

  it("[BUILD-025] unarmored AC is 10 + Dex + unarmored defense proficiency", () => {
    const ac = stat(sheetOf(), "ac");
    expect(ac.total).toBe(14);
    expect(ac.base).toEqual([
      { label: "base", value: 10 },
      { label: "dexterity", value: 1 },
      { label: "trained", value: 3, source: "class.sample" },
    ]);
  });

  it("[BUILD-021] an attribute check is the attribute with no proficiency", () => {
    const s = stat(sheetOf(), "attribute-check.wisdom");
    expect(s.total).toBe(3);
    expect(s.base).toEqual([{ label: "wisdom", value: 3 }]);
  });

  it("[BUILD-022] ALL_SAVES reaches each save and nothing else", () => {
    const base = sheetOf();
    const sheet = sheetOf([src("feat.a", modifier("m", "ALL_SAVES", 1))]);
    for (const [id, s] of sheet.stats) {
      const delta = s.total - (base.stats.get(id)?.total ?? 0);
      expect([id, delta]).toEqual([
        id,
        id.startsWith("save.") || id.startsWith("dc.save.") ? 1 : 0,
      ]);
    }
  });

  it("[BUILD-022] ALL_SKILLS reaches each skill and Lore; a SKILL modifier reaches its skill", () => {
    const sheet = sheetOf([
      src("feat.a", modifier("m", "ALL_SKILLS", 1)),
      src("feat.c", modifier("o", "SKILL", 1, "ITEM", "skill.brawn")),
    ]);
    expect(total(sheet, "skill.finesse")).toBe(2);
    expect(total(sheet, "skill.brawn")).toBe(3);
    expect(total(sheet, "lore.spacefaring")).toBe(4 + 1);
    expect(total(sheet, "perception")).toBe(6);
  });

  const loreFeat = ent("feat.lore-sample", {
    feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
    effects: [
      {
        id: "topic",
        activation: "ACTIVATION_PASSIVE",
        choiceSet: {
          id: "topic",
          count: { constant: 1 },
          allowLoreTopic: true,
          filter: { kind: "ENTITY_KIND_SKILL" },
        },
      },
    ],
  });
  const twoLores = (picks: [string, string][]): State =>
    sampleState({
      entities: [ancestry, klass, ...skills, loreTemplate, loreFeat],
      trainings: [
        train("lore.spacefaring", 1, "background.sample"),
        train("lore.starships", 1, "background.sample"),
      ],
      choicePicks: new Map(
        picks.map(([key, lore]) => [key, [{ lore }]] as const),
      ),
    });

  it("[BUILD-021] a SKILL modifier keyed to the Lore template reaches only its own picked Lore and that Lore's DC", () => {
    const state = twoLores([["feat.lore-sample/topic@1", "Spacefaring"]]);
    const base = sheetOf([], state);
    const sheet = sheetOf(
      [
        src(
          "feat.lore-sample",
          modifier("m", "SKILL", 1, "CIRCUMSTANCE", "skill.lore"),
        ),
      ],
      state,
    );
    for (const [id, s] of sheet.stats) {
      const delta =
        id === "lore.spacefaring" || id === "dc.lore.spacefaring" ? 1 : 0;
      expect([id, s.total]).toEqual([
        id,
        (base.stats.get(id)?.total ?? 0) + delta,
      ]);
    }
  });

  it("[BUILD-021] two instances of one feat keep their Lore topics apart through via", () => {
    const state = twoLores([
      ["a/x@1>feat.lore-sample/topic@1", "Spacefaring"],
      ["b/y@1>feat.lore-sample/topic@1", "Starships"],
    ]);
    const sheet = sheetOf(
      [
        src(
          "feat.lore-sample",
          modifier("m", "SKILL", 1, "CIRCUMSTANCE", "skill.lore"),
          {
            via: "a/x@1",
          },
        ),
        src(
          "feat.lore-sample",
          modifier("m", "SKILL", 1, "CIRCUMSTANCE", "skill.lore"),
          {
            via: "b/y@1",
          },
        ),
      ],
      state,
    );
    expect(
      stat(sheet, "lore.spacefaring").modifiers.map((m) => m.status),
    ).toEqual(["applied"]);
    expect(
      stat(sheet, "lore.starships").modifiers.map((m) => m.status),
    ).toEqual(["applied"]);
    expect(total(sheet, "lore.spacefaring")).toBe(5);
    expect(total(sheet, "lore.starships")).toBe(5);
  });

  it("[BUILD-027] a modifier's choice ref reads the picks of its own instance", () => {
    const counted = eff({
      id: "count",
      modifier: {
        selector: { target: "SELECTOR_TARGET_PERCEPTION" },
        bonusType: "BONUS_TYPE_UNTYPED",
        value: { ref: { kind: "REF_KIND_CHOICE", choiceId: "topic" } },
      },
    });
    const state = twoLores([["a/x@1>feat.lore-sample/topic@1", "Spacefaring"]]);
    expect(
      total(
        sheetOf([src("feat.lore-sample", counted, { via: "a/x@1" })], state),
        "perception",
      ),
    ).toBe(4);
    expect(
      total(sheetOf([src("feat.lore-sample", counted)], state), "perception"),
    ).toBe(3);
  });

  it("[BUILD-022] ALL_CHECKS reaches every check, never AC, class DC or a flat check", () => {
    const base = sheetOf();
    const sheet = sheetOf([src("feat.a", modifier("m", "ALL_CHECKS", 1))]);
    for (const id of CHECKS)
      expect([id, total(sheet, id)]).toEqual([id, total(base, id) + 1]);
    expect(total(sheet, "ac")).toBe(14);
    expect(total(sheet, "class-dc")).toBe(16);
    expect([...sheet.stats.keys()].filter((id) => id.includes("flat"))).toEqual(
      [],
    );
  });

  it("[BUILD-022] a −1 ALL_CHECKS_AND_DCS penalty reaches AC and class DC directly, and each derived DC once", () => {
    const base = sheetOf();
    const sheet = sheetOf([
      src("condition.sample", modifier("m", "ALL_CHECKS_AND_DCS", -1)),
    ]);
    for (const [id, s] of sheet.stats) {
      if (id === "hp.max") continue;
      expect([id, s.total]).toEqual([id, (base.stats.get(id)?.total ?? 0) - 1]);
    }
    expect(stat(sheet, "dc.perception").modifiers).toEqual([
      {
        value: -1,
        bonusType: "status",
        source: "condition.sample",
        effectId: "m",
        status: "applied",
      },
    ]);
  });

  it("[BUILD-022] a derived DC is 10 + its check's applied total, with a checks-only bonus (RULING-003)", () => {
    const sheet = sheetOf([
      src("feat.a", modifier("m", "PERCEPTION", 1, "CIRCUMSTANCE")),
      src("feat.b", modifier("t", "PERCEPTION", 2, "STATUS"), {
        truth: "situational",
      }),
    ]);
    const dc = stat(sheet, "dc.perception");
    expect(dc.total).toBe(10 + 7);
    expect(dc.base).toEqual([
      { label: "base", value: 10 },
      ...stat(sheet, "perception").base,
    ]);
    expect(dc.modifiers.map((m) => m.status)).toEqual([
      "applied",
      "situational",
    ]);
    expect(total(sheet, "dc.save.will")).toBe(18);
    expect(total(sheet, "dc.skill.brawn")).toBe(11);
    expect(total(sheet, "dc.lore.spacefaring")).toBe(14);
  });

  it("[BUILD-021] INITIATIVE modifiers are notes on Perception, skills and Lores, not in totals", () => {
    const sheet = sheetOf([src("feat.a", modifier("m", "INITIATIVE", 2))]);
    const note = "Initiative: +2 status from feat.a (m)";
    expect(stat(sheet, "perception")).toMatchObject({
      total: 6,
      modifiers: [],
      notes: [note],
    });
    expect(stat(sheet, "skill.brawn")).toMatchObject({
      total: 1,
      notes: [note],
    });
    expect(stat(sheet, "lore.spacefaring").notes).toEqual([note]);
    expect(stat(sheet, "save.will").notes).toEqual([]);
    expect(sheet.stats.has("initiative")).toBe(false);
    expect(sheet.initiative).toEqual([
      {
        value: 2,
        bonusType: "status",
        source: "feat.a",
        effectId: "m",
        status: "applied",
        unverified: false,
      },
    ]);
  });

  const noted = (id: string, target: string, markdown: string, key = "") =>
    eff({
      id,
      note: {
        text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown },
        selector: {
          target: `SELECTOR_TARGET_${target}`,
          ...(key === "" ? {} : { key }),
        },
      },
    });

  it("[BUILD-021] a note on initiative is one on Perception, skills and Lores, and on the sheet", () => {
    const sheet = sheetOf([
      src("feat.a", noted("n", "INITIATIVE", "Go early.")),
    ]);
    for (const id of ["perception", "skill.brawn", "lore.spacefaring"])
      expect(stat(sheet, id).notes).toEqual(["Go early."]);
    expect(stat(sheet, "save.will").notes).toEqual([]);
    expect(sheet.notes.map((n) => n.id)).toEqual(["Go early."]);
    expect(sheet.initiative).toEqual([]);
  });

  it("[BUILD-021] the same text from one source is on a stat once", () => {
    const sheet = sheetOf([
      src("feat.a", noted("n", "ALL_SKILLS", "Ask a friend.")),
      src("feat.a", noted("m", "SKILL", "Ask a friend.", "skill.brawn")),
      src("feat.a", noted("o", "ALL_SKILLS", "Ask twice.")),
      src("feat.b", noted("n", "SKILL", "Ask a friend.", "skill.brawn")),
    ]);
    expect(stat(sheet, "skill.brawn").notes).toEqual([
      "Ask a friend.",
      "Ask twice.",
      "Ask a friend.",
    ]);
  });

  it("[BUILD-021] a situational initiative note says so", () => {
    const sheet = sheetOf([
      src("feat.a", modifier("m", "INITIATIVE", 2), { truth: "situational" }),
    ]);
    expect(stat(sheet, "perception").notes).toEqual([
      "Initiative: +2 status from feat.a (m), situational",
    ]);
    expect(sheet.initiative.map((m) => m.status)).toEqual(["situational"]);
  });

  it("[BUILD-021] the sheet lists initiative's lines once, stacked with one another", () => {
    const { initiative } = sheetOf([
      src("feat.a", modifier("m", "INITIATIVE", 2)),
      src("feat.b", modifier("n", "INITIATIVE", 1)),
    ]);
    expect(initiative.map((m) => [m.effectId, m.status])).toEqual([
      ["m", "applied"],
      ["n", "suppressed"],
    ]);
    expect(sheetOf([]).initiative).toEqual([]);
  });

  it("[BUILD-020] [BUILD-023] situational and toggled modifiers are listed, never summed; false ones are absent", () => {
    const toggled = eff({
      id: "tog",
      activation: "ACTIVATION_TOGGLED",
      toggleId: "on",
      label: "On",
      modifier: {
        selector: { target: "SELECTOR_TARGET_AC" },
        bonusType: "BONUS_TYPE_CIRCUMSTANCE",
        value: { constant: 2 },
      },
    });
    const sheet = sheetOf([
      src("feat.a", toggled),
      src("feat.b", modifier("sit", "AC", 1), { truth: "situational" }),
      src("feat.c", modifier("no", "AC", 5), { truth: false }),
      src(
        "feat.d",
        eff({
          id: "grade",
          modifier: {
            selector: { target: "SELECTOR_TARGET_AC" },
            bonusType: "BONUS_TYPE_ITEM",
            value: { ref: { kind: "REF_KIND_ITEM_GRADE" } },
          },
        }),
      ),
    ]);
    const ac = stat(sheet, "ac");
    expect(ac.total).toBe(14);
    expect(ac.modifiers).toEqual([
      {
        value: 2,
        bonusType: "circumstance",
        source: "feat.a",
        effectId: "tog",
        status: "situational",
      },
      {
        value: 1,
        bonusType: "status",
        source: "feat.b",
        effectId: "sit",
        status: "situational",
      },
      {
        value: 0,
        bonusType: "item",
        source: "feat.d",
        effectId: "grade",
        status: "situational",
      },
    ]);
  });

  it("[BUILD-027] a modifier whose expression is an error adds nothing", () => {
    const bad = eff({
      id: "bad",
      modifier: {
        selector: { target: "SELECTOR_TARGET_AC" },
        bonusType: "BONUS_TYPE_ITEM",
        value: {
          op: {
            operator: "OPERATOR_DIV_FLOOR",
            args: [{ constant: 1 }, { constant: 0 }],
          },
        },
      },
    });
    expect(stat(sheetOf([src("feat.a", bad)]), "ac")).toMatchObject({
      total: 14,
      modifiers: [],
    });
  });

  it("[BUILD-023] stacking applies per stat: two status bonuses to AC give +2", () => {
    const ac = stat(
      sheetOf([
        src("feat.a", modifier("m", "AC", 1)),
        src("feat.b", modifier("m", "ALL_CHECKS_AND_DCS", 2)),
      ]),
      "ac",
    );
    expect(ac.total).toBe(16);
    expect(ac.modifiers.map((m) => m.status)).toEqual([
      "suppressed",
      "applied",
    ]);
  });

  it("[BUILD-022] [BUILD-023] UNARMORED reaches AC; a modifier with no bonus type is untyped and adds", () => {
    breaksRule("required");
    const noType = eff({
      id: "bare",
      modifier: {
        selector: { target: "SELECTOR_TARGET_AC" },
        value: { constant: 1 },
      },
    });
    const ac = stat(
      sheetOf([
        src("feat.a", modifier("plain", "UNARMORED", 1, "UNTYPED")),
        src("feat.b", noType),
      ]),
      "ac",
    );
    expect(ac.modifiers.map((m) => [m.source, m.bonusType, m.status])).toEqual([
      ["feat.a", "untyped", "applied"],
      ["feat.b", "untyped", "applied"],
    ]);
    expect(ac.total).toBe(stat(sheetOf(), "ac").total + 2);
  });

  it("[BUILD-024] the highest granted rank per selector wins, sourced from its first grant", () => {
    const state = sampleState({
      trainings: [
        train("perception", 1, "class.sample", 0),
        train("perception", 2, "feat.keen", 3),
        train("perception", 2, "feat.later", 5),
      ],
    });
    expect(stat(sheetOf([], state), "perception").base[1]).toEqual({
      label: "expert",
      value: 5,
      source: "feat.keen",
    });
  });

  it("[BUILD-026] speeds take the highest setSpeed per movement, then SPEED modifiers", () => {
    const speed = (id: string, movementId: string, value: number) =>
      eff({ id, setSpeed: { movementId, value: { constant: value } } });
    const sheet = sheetOf([
      src("ancestry.sample", speed("land", "movement.land", 25)),
      src("feat.a", speed("fast", "movement.land", 30)),
      src("feat.b", speed("fly", "movement.fly", 20)),
      src("feat.c", modifier("quick", "SPEED", 5)),
      src(
        "feat.d",
        modifier("wing", "SPEED", 10, "CIRCUMSTANCE", "movement.fly"),
      ),
    ]);
    expect([...sheet.speeds.keys()]).toEqual(["movement.fly", "movement.land"]);
    expect(stat(sheet, "movement.land")).toMatchObject({
      total: 35,
      base: [{ label: "speed", value: 30, source: "feat.a" }],
    });
    expect(total(sheet, "movement.fly")).toBe(35);
  });

  it("[BUILD-026] [BUILD-049] of equal speeds, resistances and weaknesses a verified one wins", () => {
    const damage = {
      damageTypeId: "damage-type.fire",
      value: { constant: 3 },
    };
    const gives = (source: string, unverified: boolean) =>
      [
        eff({
          id: "s",
          setSpeed: {
            movementId: "movement.land",
            value: { constant: 30 },
          },
        }),
        eff({ id: "r", resistance: damage }),
        eff({ id: "w", weakness: damage }),
      ].map((effect) => src(source, effect, { unverified }));
    const both = [gives("feat.odd", true), gives("feat.known", false)];
    for (const sources of [both, both.toReversed()]) {
      const sheet = sheetOf(sources.flat());
      expect(stat(sheet, "movement.land").base[0]?.source).toBe("feat.known");
      expect(
        [...sheet.resistances, ...sheet.weaknesses].map((g) => [
          g.source,
          g.unverified,
        ]),
      ).toEqual([
        ["feat.known", false],
        ["feat.known", false],
      ]);
    }
  });

  it("[BUILD-020] [BUILD-026] a toggled or situational setSpeed is listed as situational on its speed, never summed", () => {
    const speed = (
      id: string,
      movementId: string,
      value: number,
      activation = "ACTIVATION_PASSIVE",
    ) =>
      eff({
        id,
        activation,
        ...(activation === "ACTIVATION_TOGGLED"
          ? { toggleId: "t", label: "T" }
          : {}),
        setSpeed: { movementId, value: { constant: value } },
      });
    const sheet = sheetOf([
      src("ancestry.sample", speed("land", "movement.land", 25)),
      src("feat.a", speed("dash", "movement.land", 40), {
        truth: "situational",
      }),
      src("feat.b", speed("wings", "movement.fly", 20, "ACTIVATION_TOGGLED")),
      src("feat.c", modifier("quick", "SPEED", 5)),
    ]);
    expect([...sheet.speeds.keys()]).toEqual(["movement.fly", "movement.land"]);
    expect(stat(sheet, "movement.land")).toMatchObject({
      total: 30,
      modifiers: [
        {
          value: 5,
          bonusType: "status",
          source: "feat.c",
          effectId: "quick",
          status: "applied",
        },
        {
          value: 40,
          bonusType: "untyped",
          source: "feat.a",
          effectId: "dash",
          status: "situational",
        },
      ],
    });
    expect(stat(sheet, "movement.fly")).toEqual({
      id: "movement.fly",
      total: 5,
      base: [{ label: "speed", value: 0 }],
      modifiers: [
        {
          value: 5,
          bonusType: "status",
          source: "feat.c",
          effectId: "quick",
          status: "applied",
        },
        {
          value: 20,
          bonusType: "untyped",
          source: "feat.b",
          effectId: "wings",
          status: "situational",
        },
      ],
      notes: [],
      unverified: false,
      situationalOnly: true,
    });
  });

  it("[BUILD-026] a speed is situationalOnly exactly when no always-on effect sets it", () => {
    const speed = (
      id: string,
      movementId: string,
      value: number,
      toggled = false,
    ) =>
      eff({
        id,
        activation: toggled ? "ACTIVATION_TOGGLED" : "ACTIVATION_PASSIVE",
        ...(toggled ? { toggleId: "t", label: "T" } : {}),
        setSpeed: { movementId, value: { constant: value } },
      });
    const sheet = sheetOf([
      src("ancestry.sample", speed("land", "movement.land", 25)),
      src("feat.a", speed("dash", "movement.land", 40), {
        truth: "situational",
      }),
      src("feat.b", speed("wings", "movement.fly", 20, true)),
      src("feat.c", speed("burrow", "movement.burrow", 10)),
    ]);
    expect(sheet.speeds.get("movement.land")?.situationalOnly).toBe(false);
    expect(sheet.speeds.get("movement.burrow")?.situationalOnly).toBe(false);
    const fly = sheet.speeds.get("movement.fly");
    expect(fly).toMatchObject({
      situationalOnly: true,
      total: 0,
      base: [{ label: "speed", value: 0 }],
    });
    expect(fly?.modifiers.map((m) => m.status)).toEqual(["situational"]);
  });

  it("[BUILD-026] resistances and weaknesses keep the highest per damage type", () => {
    const adj = (
      kind: "resistance" | "weakness",
      id: string,
      damageTypeId: string,
      value: number,
    ) => eff({ id, [kind]: { damageTypeId, value: { constant: value } } });
    const sheet = sheetOf([
      src("heritage.a", adj("resistance", "r1", "damage-type.fire", 2)),
      src("feat.b", adj("resistance", "r2", "damage-type.fire", 3)),
      src("feat.b", adj("resistance", "r3", "damage-type.cold", 1)),
      src("feat.c", adj("weakness", "w1", "damage-type.sonic", 2)),
      src("feat.d", adj("weakness", "w2", "damage-type.sonic", 2)),
    ]);
    expect(sheet.resistances).toEqual([
      { id: "damage-type.cold", value: 1, source: "feat.b", unverified: false },
      { id: "damage-type.fire", value: 3, source: "feat.b", unverified: false },
    ]);
    expect(sheet.weaknesses).toEqual([
      {
        id: "damage-type.sonic",
        value: 2,
        source: "feat.c",
        unverified: false,
      },
    ]);
  });

  it("[BUILD-026] immunities, resources, senses, notes, size and traits are collected with sources", () => {
    const sheet = sheetOf(
      [
        src(
          "ancestry.sample",
          eff({ id: "dark", grantSense: { senseId: "sense.darkvision" } }),
        ),
        src(
          "feat.a",
          eff({
            id: "scent",
            grantSense: { senseId: "sense.scent", range: 30 },
          }),
        ),
        src(
          "feat.a",
          eff({ id: "imm", immunity: { conditionId: "condition.sample" } }),
        ),
        src(
          "class.sample",
          eff({
            id: "res",
            resource: {
              id: "points",
              max: { constant: 2 },
              recharge: "RECHARGE_DAILY",
            },
          }),
        ),
        src(
          "feat.b",
          eff({
            id: "n",
            note: {
              text: {
                origin: "TEXT_ORIGIN_ORIGINAL",
                markdown: "Remember this.",
              },
              selector: { target: "SELECTOR_TARGET_PERCEPTION" },
            },
          }),
        ),
        src(
          "feat.c",
          eff({
            id: "n2",
            note: {
              text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Sometimes." },
              selector: { target: "SELECTOR_TARGET_AC" },
            },
          }),
          {
            truth: "situational",
          },
        ),
        src(
          "feat.d",
          eff({
            id: "n3",
            note: {
              text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Never." },
              selector: { target: "SELECTOR_TARGET_AC" },
            },
          }),
          { truth: false },
        ),
        src(
          "feat.e",
          eff({
            id: "tog",
            activation: "ACTIVATION_TOGGLED",
            toggleId: "t",
            label: "T",
            grantSense: { senseId: "sense.x" },
          }),
        ),
      ],
      sampleState({ selfTraits: ["trait.zeta", "trait.alpha"] }),
    );
    expect(sheet.senses).toEqual([
      { id: "sense.darkvision", source: "ancestry.sample", unverified: false },
      { id: "sense.scent", value: 30, source: "feat.a", unverified: false },
    ]);
    expect(sheet.immunities).toEqual([
      { id: "condition.sample", source: "feat.a", unverified: false },
    ]);
    expect(sheet.resources).toEqual([
      { id: "points", value: 2, source: "class.sample", unverified: false },
    ]);
    expect(sheet.notes).toEqual([
      { id: "Remember this.", source: "feat.b", unverified: false },
      { id: "Sometimes.", source: "feat.c", unverified: false },
    ]);
    expect(stat(sheet, "perception").notes).toEqual(["Remember this."]);
    expect(sheet.size).toBe("medium");
    expect(sheet.traits).toEqual(["trait.alpha", "trait.zeta"]);
  });

  it("[BUILD-026] a note without text is collected as an empty note", () => {
    breaksRule("required");
    const sheet = sheetOf(
      [
        src(
          "feat.a",
          eff({
            id: "n",
            note: { selector: { target: "SELECTOR_TARGET_PERCEPTION" } },
          }),
        ),
      ],
      sampleState(),
    );
    expect(sheet.notes).toEqual([
      { id: "", source: "feat.a", unverified: false },
    ]);
    expect(stat(sheet, "perception").notes).toEqual([""]);
  });

  it("[BUILD-026] languages: fixed ones and the picks of the effect's slot; uncommon picks are unverified", () => {
    const langs = [
      ent("language.common-tongue", { language: {} }),
      ent("language.odd-tongue", { language: {}, rarity: "RARITY_UNCOMMON" }),
      ent("language.trade", { language: {} }),
    ];
    const state = sampleState({
      entities: [ancestry, klass, ...skills, loreTemplate, ...langs],
      choicePicks: new Map([
        [
          "c/d@1>ancestry.sample/langs@1",
          ["language.odd-tongue", "language.trade"],
        ],
      ]),
    });
    const sheet = sheetOf(
      [
        src(
          "ancestry.sample",
          eff({
            id: "langs",
            grantLanguage: {
              fixed: ["language.common-tongue"],
              choiceCount: { constant: 2 },
            },
          }),
          { via: "c/d@1" },
        ),
      ],
      state,
    );
    expect(sheet.languages).toEqual([
      {
        id: "language.common-tongue",
        source: "ancestry.sample",
        unverified: false,
      },
      {
        id: "language.odd-tongue",
        source: "ancestry.sample",
        unverified: true,
      },
      { id: "language.trade", source: "ancestry.sample", unverified: false },
    ]);
  });

  it("[BUILD-026] an uncommon pick that the effect allows is only as unverified as the effect's source", () => {
    const state = sampleState({
      entities: [
        ancestry,
        klass,
        ...skills,
        loreTemplate,
        ent("language.odd-tongue", {
          language: {},
          rarity: "RARITY_UNCOMMON",
        }),
      ],
      choicePicks: new Map([
        ["c/d@1>ancestry.sample/langs@1", ["language.odd-tongue"]],
      ]),
    });
    const langs = eff({
      id: "langs",
      grantLanguage: { choiceCount: { constant: 1 }, allowsUncommon: true },
    });
    for (const unverified of [false, true])
      expect(
        sheetOf(
          [src("ancestry.sample", langs, { via: "c/d@1", unverified })],
          state,
        ).languages.map((l) => l.unverified),
      ).toEqual([unverified]);
  });

  it("[BUILD-052] the sheet holds the resolved entries and focus pool", () => {
    const entry: SpellcastingEntry = {
      id: "sample-casting",
      kind: "prepared",
      attack: "spell-attack.sample-casting",
      dc: "spell-dc.sample-casting",
      slots: [],
      recharge: "daily",
      spells: [],
      sources: [{ source: "class.sample", picked: false }],
      unverified: false,
    };
    const focusPool = { max: 1, spells: ["spell.sample"], unverified: false };
    const sheet = sheetOf(
      [],
      makeState(),
      extras({ spellcasting: { entries: [entry], focusPool, problems: [] } }),
    );
    expect(sheet.spellcasting).toEqual([entry]);
    expect(sheet.focusPool).toEqual(focusPool);
    expect(sheetOf([])).not.toHaveProperty("focusPool");
  });

  describe("spell statistics", () => {
    const entry = (
      id: string,
      over: Partial<SpellcastingEntry> = {},
    ): SpellcastingEntry => ({
      id,
      kind: "prepared",
      attribute: "wisdom",
      attack: `spell-attack.${id}`,
      dc: `spell-dc.${id}`,
      slots: [],
      recharge: "daily",
      spells: [],
      sources: [{ source: `feat.${id}`, picked: false }],
      unverified: false,
      ...over,
    });
    const casting = entry("casting");
    const gift = entry("gift", { kind: "innate", attribute: "intelligence" });
    /** Entry `gift` with the statistics of the class entry `casting`. */
    const shared = entry("gift", {
      kind: "innate",
      attack: casting.attack,
      dc: casting.dc,
    });
    const TRAINED = [
      train("spell-attack", 1, "class.sample"),
      train("spell-dc", 1, "class.sample"),
    ];
    const spellSheet = (
      entries: readonly SpellcastingEntry[],
      sources: readonly ModifierSource[] = [],
      trainings: readonly Training[] = TRAINED,
    ): Sheet =>
      sheetOf(
        sources,
        sampleState({ trainings }),
        extras({ spellcasting: { entries, problems: [] } }),
      );
    const spellIds = (sheet: Sheet): string[] =>
      [...sheet.stats.keys()].filter((id) => id.includes("spell"));
    const spellTotals = (sheet: Sheet): Record<string, number> =>
      Object.fromEntries(spellIds(sheet).map((id) => [id, total(sheet, id)]));

    it("[BUILD-055] [BUILD-021] an entry has a spell attack and a spell DC, and no derived DC", () => {
      const sheet = spellSheet([casting]);
      expect(spellTotals(sheet)).toEqual({
        "spell-attack.casting": 6,
        "spell-dc.casting": 16,
      });
      const parts = [
        { label: "wisdom", value: 3 },
        { label: "trained", value: 3, source: "class.sample" },
      ];
      expect(stat(sheet, "spell-attack.casting").base).toEqual(parts);
      expect(stat(sheet, "spell-dc.casting").base).toEqual([
        { label: "base", value: 10 },
        ...parts,
      ]);
      expect(spellIds(spellSheet([]))).toEqual([]);
    });

    it("[BUILD-055] an entry without an attribute or proficiency has neither in its numbers", () => {
      const { attribute, ...bare } = casting;
      expect(attribute).toBe("wisdom");
      const sheet = spellSheet([bare], [], []);
      expect(stat(sheet, "spell-attack.casting").base).toEqual([
        { label: "no attribute", value: 0 },
        { label: "untrained", value: 0 },
      ]);
      expect(total(sheet, "spell-dc.casting")).toBe(10);
    });

    it("[BUILD-055] proficiency is the best of the unkeyed rank and the rank keyed to the entry", () => {
      const other = entry("other");
      const keyed = [
        train("spell-attack.casting", 2, "feat.keyed", 1),
        train("spell-dc.other", 2, "feat.keyed", 1),
      ];
      expect(
        spellTotals(spellSheet([casting, other], [], [...TRAINED, ...keyed])),
      ).toEqual({
        "spell-attack.casting": 8,
        "spell-dc.casting": 16,
        "spell-attack.other": 6,
        "spell-dc.other": 18,
      });
      const expert = [
        train("spell-attack", 2, "class.sample"),
        train("spell-attack.casting", 1, "feat.keyed", 1),
      ];
      expect(
        total(spellSheet([casting], [], expert), "spell-attack.casting"),
      ).toBe(8);
    });

    it("[BUILD-055] an innate entry is trained, or better when a rank is", () => {
      const alone = spellSheet([casting, gift], [], []);
      expect(spellTotals(alone)).toEqual({
        "spell-attack.casting": 3,
        "spell-dc.casting": 13,
        "spell-attack.gift": 4,
        "spell-dc.gift": 14,
      });
      const trained = { label: "trained", value: 3 };
      expect(stat(alone, "spell-attack.gift").base[1]).toEqual({
        ...trained,
        source: "feat.gift",
      });
      expect(stat(spellSheet([gift]), "spell-attack.gift").base[1]).toEqual({
        ...trained,
        source: "class.sample",
      });
      const expert = spellSheet(
        [gift],
        [],
        [train("spell-attack", 2, "class.sample")],
      );
      expect(total(expert, "spell-attack.gift")).toBe(6);
    });

    it("[BUILD-049] an unverified innate entry marks the proficiency it gives", () => {
      const doubted = { ...gift, unverified: true };
      expect(
        stat(spellSheet([doubted], [], []), "spell-dc.gift").base[2],
      ).toEqual({
        label: "trained",
        value: 3,
        source: "feat.gift",
        unverified: true,
      });
      expect(
        stat(spellSheet([doubted]), "spell-dc.gift").base[2],
      ).not.toHaveProperty("unverified");
    });

    it.each([
      ["SPELL_ATTACK", "", [7, 16, 5, 14]],
      ["SPELL_ATTACK", "gift", [6, 16, 5, 14]],
      ["SPELL_DC", "", [6, 17, 4, 15]],
      ["SPELL_DC", "casting", [6, 17, 4, 14]],
      ["SPELL_DC", "absent", [6, 16, 4, 14]],
    ])(
      "[BUILD-022] a +1 to %s with key %j reaches the entry it names, or every entry",
      (target, key, totals) => {
        const sheet = spellSheet(
          [casting, gift],
          [src("feat.a", modifier("m", target, 1, "STATUS", key))],
        );
        expect(Object.values(spellTotals(sheet))).toEqual(totals);
      },
    );

    it.each([
      ["ALL_CHECKS", [5, 16, 3, 14]],
      ["ALL_CHECKS_AND_DCS", [5, 15, 3, 13]],
      ["ALL_SKILLS", [6, 16, 4, 14]],
      ["CLASS_DC", [6, 16, 4, 14]],
    ])("[BUILD-022] what a −1 to %s does to spells", (target, totals) => {
      const sheet = spellSheet(
        [casting, gift],
        [src("condition.sample", modifier("m", target, -1))],
      );
      expect(Object.values(spellTotals(sheet))).toEqual(totals);
    });

    it.each([
      ["after", [casting, shared]],
      ["before", [shared, casting]],
    ])(
      "[BUILD-055] an entry %s the class entry with its statistics adds none, and a penalty reaches them once",
      (_, entries) => {
        // Untyped penalties add up, so a second line would show in the totals.
        const sheet = spellSheet(entries, [
          src(
            "condition.sample",
            modifier("m", "ALL_CHECKS_AND_DCS", -1, "UNTYPED"),
          ),
          src("condition.other", modifier("a", "SPELL_ATTACK", -1, "UNTYPED")),
          src("condition.other", modifier("d", "SPELL_DC", -1, "UNTYPED")),
        ]);
        expect(spellTotals(sheet)).toEqual({
          "spell-attack.casting": 4,
          "spell-dc.casting": 14,
        });
        expect(stat(sheet, "spell-attack.casting").modifiers).toHaveLength(2);
        expect(stat(sheet, "spell-dc.casting").modifiers).toHaveLength(2);
      },
    );

    it("[BUILD-055] the class entry's statistics keep its own proficiency beside an innate entry that shares them", () => {
      expect(
        total(spellSheet([shared, casting], [], []), "spell-attack.casting"),
      ).toBe(3);
    });
  });

  it("[BUILD-049] an unverified source marks its grants, lines and parts, and no total", () => {
    const sheet = sheetOf([
      src("feat.odd", modifier("m", "PERCEPTION", 1), { unverified: true }),
      src("feat.odd", eff({ id: "s", grantSense: { senseId: "sense.x" } }), {
        unverified: true,
      }),
    ]);
    for (const id of ["perception", "dc.perception"])
      expect(stat(sheet, id)).toMatchObject({
        unverified: false,
        modifiers: [{ source: "feat.odd", unverified: true }],
      });
    expect(sheet.senses).toEqual([
      { id: "sense.x", source: "feat.odd", unverified: true },
    ]);
    const trained = sheetOf(
      [
        src(
          "feat.odd",
          eff({
            id: "p",
            grantProficiency: {
              selector: { target: "SELECTOR_TARGET_PERCEPTION" },
              rank: "PROFICIENCY_RANK_TRAINED",
            },
          }),
          { unverified: true },
        ),
      ],
      sampleState({
        trainings: [
          { ...train("perception", 1, "feat.odd"), unverified: true },
        ],
      }),
    );
    expect(stat(trained, "perception").unverified).toBe(false);
    expect(
      stat(trained, "perception").base.filter((p) => p.unverified === true),
    ).toMatchObject([{ source: "feat.odd" }]);
  });

  it("[BUILD-026] worship lists deities and philosophies in order with edicts and anathema, marking the patron", () => {
    const text = (markdown: string) => [
      { origin: "TEXT_ORIGIN_ORIGINAL", markdown },
    ];
    const deity = ent("deity.sample", {
      deity: {
        edicts: text("Be kind."),
        anathema: text("Be cruel."),
        divineAttributes: ["ATTRIBUTE_WISDOM", "ATTRIBUTE_CHARISMA"],
        divineSkillIds: ["skill.insight"],
      },
    });
    const philosophy = ent("philosophy.sample", {
      philosophy: { edicts: text("Think."), anathema: [] },
    });
    const sheet = sheetOf(
      [],
      sampleState(),
      extras({ worship: [philosophy, deity], patronDeity: "deity.sample" }),
    );
    expect(
      sheet.worship.map((w) => [
        w.id,
        w.kind,
        w.patron,
        w.edicts.map((t) => t.markdown),
        w.anathema.length,
      ]),
    ).toEqual([
      ["philosophy.sample", "philosophy", false, ["Think."], 0],
      ["deity.sample", "deity", true, ["Be kind."], 1],
    ]);
  });

  it("[BUILD-021] the sheet carries phase A's attributes and the reliable flag", () => {
    const ex = extras({ reliable: false });
    const sheet = sheetOf([], sampleState(), ex);
    expect(sheet.attributes).toBe(ex.attributes);
    expect(sheet.reliable).toBe(false);
  });

  it("[BUILD-021] the base parts and the applied modifiers sum to the total for every stat", () => {
    const sheet = sheetOf([
      src("feat.a", modifier("a", "ALL_CHECKS_AND_DCS", -1)),
      src("feat.b", modifier("b", "ALL_SKILLS", 2, "UNTYPED")),
      src("feat.c", modifier("c", "ALL_SAVES", 1, "ITEM")),
      src("feat.d", modifier("d", "ALL_SAVES", 2, "ITEM")),
      src("feat.e", modifier("e", "HP_MAX", 3, "UNTYPED")),
      src(
        "feat.f",
        modifier(
          "f",
          "ATTRIBUTE_CHECK",
          1,
          "CIRCUMSTANCE",
          "ATTRIBUTE_STRENGTH",
        ),
      ),
      src(
        "feat.g",
        eff({
          id: "g",
          setSpeed: { movementId: "movement.land", value: { constant: 25 } },
        }),
      ),
      src("feat.h", modifier("h", "SPEED", -5, "STATUS")),
    ]);
    const all = [...sheet.stats.values(), ...sheet.speeds.values()];
    expect(all.length).toBe(26);
    for (const s of all) {
      const sum =
        s.base.reduce((a, p) => a + p.value, 0) +
        s.modifiers
          .filter((m) => m.status === "applied")
          .reduce((a, m) => a + m.value, 0);
      expect([s.id, sum]).toEqual([s.id, s.total]);
    }
    expect(total(sheet, "hp.max")).toBe(23);
    expect(total(sheet, "attribute-check.strength")).toBe(1 + 1 - 1);
    expect(total(sheet, "movement.land")).toBe(20);
  });

  describe("what the armor gives the other stats", () => {
    const land = (value: number) =>
      src(
        "ancestry.sample",
        eff({
          id: "land",
          setSpeed: { movementId: "movement.land", value: { constant: value } },
        }),
      );
    const heavy = (
      value: number,
      over: Partial<ModifierSource> = {},
      type = "UNTYPED",
    ) =>
      src(
        "item.suit",
        modifier("item:speed-penalty", "SPEED", value, type),
        over,
      );
    const wearing = (
      sources: readonly ModifierSource[],
      own: readonly ModifierSource[],
    ): Sheet =>
      sheetOf(sources, sampleState(), {
        ...extras(),
        armor: {
          value: computeStat("ac", [], [], sampleState(), () => false),
          sources: own,
        },
      });

    it("[BUILD-038] each Speed penalty stops at 5 feet, after the other modifiers, and its line says what it takes off", () => {
      // The ids the builder gives an item's own lines.
      breaksRule("string.pattern");
      const lines = (sheet: Sheet) =>
        stat(sheet, "movement.land").modifiers.map((m) => [
          m.effectId,
          m.value,
        ]);
      const slow = wearing([land(10)], [heavy(-10)]);
      expect(total(slow, "movement.land")).toBe(5);
      expect(lines(slow)).toEqual([["item:speed-penalty", -5]]);
      const quick = wearing(
        [land(10), src("feat.a", modifier("quick", "SPEED", 10))],
        [heavy(-5), { ...heavy(-15), source: "item.shield" }],
      );
      expect(total(quick, "movement.land")).toBe(5);
      expect(lines(quick)).toEqual([
        ["quick", 10],
        ["item:speed-penalty", -5],
        ["item:speed-penalty", -10],
      ]);
      // The worse of two penalties that don't stack counts in full.
      const twice = wearing(
        [land(25)],
        [heavy(-5, {}, "STATUS"), heavy(-15, {}, "STATUS")],
      );
      expect(total(twice, "movement.land")).toBe(10);
      expect(lines(twice).map(([, value]) => value)).toEqual([-5, -15]);
      // A Speed that something else takes below 5 feet stays there.
      const stuck = wearing(
        [land(10), src("feat.a", modifier("mired", "SPEED", -8))],
        [heavy(-5)],
      );
      expect(total(stuck, "movement.land")).toBe(2);
    });

    it("[BUILD-020] [BUILD-026] [BUILD-041] a toggled Speed lists what every Speed takes, and its penalty leaves 5 feet of it", () => {
      // The ids the builder gives an item's own lines.
      breaksRule("string.pattern");
      const limbs = (value: JsonObject, movementId = "movement.swim") =>
        src(
          "feat.a",
          eff({
            id: "limbs",
            activation: "ACTIVATION_TOGGLED",
            toggleId: "t",
            label: "T",
            setSpeed: { movementId, value },
          }),
        );
      const swim = (
        sources: readonly ModifierSource[],
        own: readonly ModifierSource[],
        id = "movement.swim",
      ) => {
        const { total: sum, modifiers } = stat(wearing(sources, own), id);
        return [
          sum,
          modifiers.map((m) => `${m.effectId} ${m.value} ${m.status}`),
        ];
      };
      const quick = src("feat.b", modifier("quick", "SPEED", 5));
      const LIMBS = "limbs 20 situational";
      expect(swim([limbs({ constant: 20 }), quick], [heavy(-10)])).toEqual([
        -5,
        ["quick 5 applied", LIMBS, "item:speed-penalty -10 applied"],
      ]);
      // 5 feet are left of 10, then of the higher of 10 and 15.
      const ten = limbs({ constant: 10 });
      expect(swim([ten], [heavy(-10)])[0]).toBe(-5);
      expect(swim([ten, limbs({ constant: 15 })], [heavy(-20)])[0]).toBe(-10);
      expect(swim([limbs({ constant: 15 }), ten], [heavy(-20)])[0]).toBe(-10);
      // Nobody knows what is left of a speed whose value only play gives.
      const unknown = limbs({ ref: { kind: "REF_KIND_FREE_HANDS" } });
      expect(swim([unknown], [heavy(-10)])[0]).toBe(-10);
      // A speed that always applies keeps its one penalty, judged on that speed.
      expect(
        swim(
          [land(10), limbs({ constant: 20 }, "movement.land")],
          [heavy(-10)],
          "movement.land",
        ),
      ).toEqual([5, [LIMBS, "item:speed-penalty -5 applied"]]);
    });

    it("[BUILD-023] [BUILD-049] a Speed penalty from an item that stands unverified is a marked line, and one that holds only sometimes isn't counted", () => {
      // The ids the builder gives an item's own lines.
      breaksRule("string.pattern");
      const doubted = wearing([land(25)], [heavy(-5, { unverified: true })]);
      expect(stat(doubted, "movement.land")).toMatchObject({
        total: 20,
        modifiers: [{ value: -5, unverified: true }],
      });
      const sometimes = wearing(
        [land(25)],
        [heavy(-5, { truth: "situational" }), heavy(-10, { truth: false })],
      );
      expect(stat(sometimes, "movement.land")).toMatchObject({
        total: 25,
        unverified: false,
        modifiers: [{ value: -5, status: "situational" }],
      });
    });

    it("[BUILD-038] its modifiers of other stats reach them through their selectors", () => {
      // The ids the builder gives an item's own lines.
      breaksRule("string.pattern");
      const sheet = wearing(
        [],
        [
          src(
            "item.suit",
            modifier(
              "item:check-penalty",
              "SKILL",
              -2,
              undefined,
              "skill.brawn",
            ),
          ),
        ],
      );
      expect(total(sheet, "skill.brawn")).toBe(
        total(sheetOf(), "skill.brawn") - 2,
      );
      expect(total(sheet, "skill.finesse")).toBe(
        total(sheetOf(), "skill.finesse"),
      );
    });
  });

  it("[BUILD-038] an item's own lines stack with the modifiers of a stat and keep their mark", () => {
    const own = (value: number, unverified: boolean) => ({
      value,
      bonusType: "item" as const,
      source: "item.suit",
      effectId: "item:ac-bonus",
      status: "applied" as const,
      unverified,
    });
    const ac = (value: number, unverified: boolean) =>
      computeStat(
        "ac",
        [{ label: "base", value: 10 }],
        [src("feat.a", modifier("a", "AC", 2, "ITEM"))],
        sampleState(),
        () => true,
        [own(value, unverified)],
      );
    expect(ac(3, true)).toMatchObject({
      total: 13,
      modifiers: [
        { status: "suppressed" },
        { status: "applied", unverified: true },
      ],
    });
    expect(ac(2, true)).toMatchObject({
      total: 12,
      modifiers: [
        { status: "applied" },
        { status: "suppressed", unverified: true },
      ],
    });
    expect(ac(2, false).modifiers.some((m) => "unverified" in m)).toBe(false);
  });

  it("[BUILD-021] holds every stat id, in a fixed order", () => {
    expect([...sheetOf().stats.keys()]).toEqual([
      "hp.max",
      "perception",
      "save.fortitude",
      "save.reflex",
      "save.will",
      "skill.brawn",
      "skill.finesse",
      "skill.insight",
      "lore.spacefaring",
      "class-dc",
      "ac",
      "attribute-check.strength",
      "attribute-check.dexterity",
      "attribute-check.constitution",
      "attribute-check.intelligence",
      "attribute-check.wisdom",
      "attribute-check.charisma",
      "dc.perception",
      "dc.save.fortitude",
      "dc.save.reflex",
      "dc.save.will",
      "dc.skill.brawn",
      "dc.skill.finesse",
      "dc.skill.insight",
      "dc.lore.spacefaring",
    ]);
  });
});
