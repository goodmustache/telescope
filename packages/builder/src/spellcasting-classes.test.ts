// Whole characters of three made-up spellcasting classes, shaped like the published ones: a spontaneous class whose
// connection sets its tradition, a spontaneous class with two key attributes, and a prepared class with a spell cache.
import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { describe, expect, it } from "vitest";
import {
  feat,
  modifier,
  PASSIVE,
  starterEntities,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { build } from "./build.ts";
import type {
  Attribute,
  Build,
  EntrySpell,
  OpenChoice,
  Pick,
  SpellcastingEntry,
  SpellSource,
  Stat,
} from "./types.ts";

type Tradition = "hymn" | "quill" | "root" | "veil";

// ---- Made-up spells ---------------------------------------------------------------------------------------------

const spell = (
  name: string,
  traditions: readonly Tradition[],
  more: JsonObject = {},
  top: JsonObject = {},
): JsonObject =>
  entity(`spell.${name}`, {
    spell: {
      rank: 1,
      traditions: traditions.map((t) => `tradition.${t}`),
      ...more,
    },
    ...top,
  });

/** The ids of the common spells of rank 1 or cantrips that `letters` name on a tradition's list. */
const cantrips = (tradition: Tradition, letters: string): string[] =>
  letters.split("").map((l) => `spell.${tradition}-cantrip-${l}`);
const ranked = (tradition: Tradition, letters: string): string[] =>
  letters.split("").map((l) => `spell.${tradition}-ranked-${l}`);

const FOCUS = [
  "ledger",
  "gust",
  "mend",
  "beat",
  "shade",
  "warp",
  "fold",
  "overclock",
];

/**
 * Each list has 11 common cantrips and six common spells of rank 1. The veil list also has an uncommon cantrip, which
 * is on the hymn list too, and an uncommon spell of rank 1.
 */
const spells = (): JsonObject[] => [
  ...(["hymn", "quill", "root", "veil"] as const).flatMap((t) => [
    entity(`tradition.${t}`, { tradition: {} }),
    ..."abcdefghijk"
      .split("")
      .map((l) => spell(`${t}-cantrip-${l}`, [t], { cantrip: true })),
    ..."abcdef".split("").map((l) => spell(`${t}-ranked-${l}`, [t])),
    spell(`${t}-second`, [t], { rank: 2 }),
  ]),
  spell(
    "veil-cantrip-z",
    ["veil", "hymn"],
    { cantrip: true },
    { rarity: "RARITY_UNCOMMON" },
  ),
  spell("veil-ranked-z", ["veil"], {}, { rarity: "RARITY_UNCOMMON" }),
  ...FOCUS.map((name) => spell(name, [])),
];

// ---- Made-up classes --------------------------------------------------------------------------------------------

const passive = (id: string, kind: JsonObject): JsonObject => ({
  id,
  activation: PASSIVE,
  ...kind,
});

const trained = (id: string, target: string): JsonObject =>
  passive(id, {
    grantProficiency: {
      selector: { target: `SELECTOR_TARGET_${target}` },
      rank: "PROFICIENCY_RANK_TRAINED",
    },
  });

const pickSpells = (
  id: string,
  count: number,
  entry: string,
  filter: JsonObject = {},
): JsonObject =>
  passive(id, {
    choiceSet: {
      id,
      count: { constant: count },
      filter: {
        kind: "ENTITY_KIND_SPELL",
        ...(id === "cantrips" ? {} : { maxLevel: { constant: 1 } }),
        spell: {
          cantrip: id === "cantrips",
          traditionOf: { entryId: entry },
        },
        ...filter,
      },
    },
  });

const casting = (id: string, kind: string, more: JsonObject = {}): JsonObject =>
  passive(id, {
    grantSpellcasting: { id, kind: `SPELLCASTING_KIND_${kind}`, ...more },
  });

const slot = (rank: number, count: number): JsonObject => ({
  rank,
  count: { constant: count },
});

const adds = (id: string, entry: JsonObject, more: JsonObject): JsonObject =>
  passive(id, { grantSpells: { entry, ...more } });

const setsTradition = (match: JsonObject, tradition: Tradition): JsonObject =>
  passive("tradition", {
    modifySpellcasting: { match, traditionId: `tradition.${tradition}` },
  });

/** A class with one feature at 1st level, a boost of its key attribute and one subclass slot `path`. */
const casterClass = (
  name: string,
  feature: string,
  keyAttributes: readonly string[],
  effects: readonly JsonObject[],
): JsonObject[] => [
  entity(`trait.${name}`),
  entity(`class.${name}`, {
    class: {
      classTrait: name,
      keyAttributes: [...keyAttributes],
      hpPerLevel: 6,
      additionalSkills: { constant: 1 },
      subclassSlots: [{ id: "path", level: 1, subclassKind: "path" }],
      advancement: [{ level: 1, featureIds: [`class-feature.${feature}`] }],
    },
    effects: [
      passive("boost", {
        attributeBoosts:
          keyAttributes.length === 1
            ? { fixed: [...keyAttributes] }
            : { chooseOneOf: [{ attributes: [...keyAttributes] }] },
      }),
      trained("spell-attack", "SPELL_ATTACK"),
      trained("spell-dc", "SPELL_DC"),
    ],
  }),
  entity(`class-feature.${feature}`, {
    classFeature: { classId: `class.${name}`, level: 1 },
    effects: [...effects],
  }),
];

interface Connection {
  readonly name: string;
  readonly tradition: Tradition;
  readonly cantrip: string;
  readonly ranked: string;
  readonly focus: string;
}

/** Balm adds spells of its own tradition only; archive's cantrip and every spell of the others are off their list. */
const CONNECTIONS: readonly Connection[] = [
  {
    name: "archive",
    tradition: "veil",
    cantrip: "spell.quill-cantrip-a",
    ranked: "spell.veil-ranked-a",
    focus: "spell.ledger",
  },
  {
    name: "storm",
    tradition: "root",
    cantrip: "spell.quill-cantrip-b",
    ranked: "spell.quill-ranked-b",
    focus: "spell.gust",
  },
  {
    name: "balm",
    tradition: "hymn",
    cantrip: "spell.hymn-cantrip-a",
    ranked: "spell.hymn-ranked-a",
    focus: "spell.mend",
  },
  {
    name: "pulse",
    tradition: "root",
    cantrip: "spell.veil-cantrip-a",
    ranked: "spell.veil-ranked-b",
    focus: "spell.beat",
  },
  {
    name: "dusk",
    tradition: "hymn",
    cantrip: "spell.veil-cantrip-b",
    ranked: "spell.quill-ranked-a",
    focus: "spell.shade",
  },
];

const PARADOXES = [
  {
    name: "gyre",
    tradition: "quill",
    cantrip: "spell.quill-cantrip-k",
    ranked: "spell.quill-ranked-f",
    focus: "spell.warp",
  },
  {
    name: "echo",
    tradition: "veil",
    cantrip: "spell.veil-cantrip-k",
    ranked: "spell.root-ranked-f",
    focus: "spell.fold",
  },
] as const;

const COMMON: JsonObject = { rarity: "RARITY_COMMON" };

const classes = (): JsonObject[] => [
  ...casterClass(
    "bonded",
    "bond",
    ["ATTRIBUTE_WISDOM"],
    [
      casting("bond", "SPONTANEOUS", {
        slots: [slot(1, 3)],
        choiceIds: ["cantrips", "rank-1"],
      }),
      pickSpells("cantrips", 4, "bond"),
      pickSpells("rank-1", 2, "bond"),
      casting("bond-focus", "FOCUS"),
    ],
  ),
  ...CONNECTIONS.map((c) =>
    entity(`subclass.${c.name}`, {
      subclass: { classId: "class.bonded", subclassKind: "path" },
      effects: [
        setsTradition({ entryIds: ["bond", "bond-focus"] }, c.tradition),
        adds(
          "spells",
          { entryId: "bond" },
          { spells: [{ spellId: c.cantrip }, { spellId: c.ranked }] },
        ),
        adds(
          "focus",
          { entryId: "bond-focus" },
          { spells: [{ spellId: c.focus }] },
        ),
      ],
    }),
  ),
  ...casterClass(
    "rifter",
    "rift",
    ["ATTRIBUTE_INTELLIGENCE", "ATTRIBUTE_CHARISMA"],
    [
      casting("rift", "SPONTANEOUS", {
        slots: [slot(1, 3)],
        choiceIds: ["cantrips", "rank-1"],
      }),
      pickSpells("cantrips", 4, "rift", COMMON),
      pickSpells("rank-1", 2, "rift", COMMON),
      casting("rift-focus", "FOCUS"),
    ],
  ),
  ...PARADOXES.map((p) =>
    entity(`subclass.${p.name}`, {
      subclass: { classId: "class.rifter", subclassKind: "path" },
      effects: [
        setsTradition({ entryIds: ["rift", "rift-focus"] }, p.tradition),
        adds(
          "spells",
          { entryId: "rift" },
          { spells: [{ spellId: p.cantrip }, { spellId: p.ranked }] },
        ),
        adds(
          "focus",
          { entryId: "rift-focus" },
          { spells: [{ spellId: p.focus }] },
        ),
      ],
    }),
  ),
  ...casterClass(
    "coder",
    "compile",
    ["ATTRIBUTE_INTELLIGENCE"],
    [
      casting("compile", "PREPARED", {
        traditionId: "tradition.quill",
        slots: [slot(0, 5), slot(1, 2)],
        choiceIds: ["cantrips", "rank-1"],
      }),
      pickSpells("cantrips", 10, "compile"),
      pickSpells("rank-1", 5, "compile"),
      casting("compile-focus", "FOCUS", { traditionId: "tradition.quill" }),
    ],
  ),
  entity("subclass.dialect", {
    subclass: { classId: "class.coder", subclassKind: "path" },
    effects: [
      adds(
        "cache",
        { entryId: "compile" },
        { spells: [{ spellId: "spell.root-ranked-a" }], cached: true },
      ),
      adds(
        "focus",
        { entryId: "compile-focus" },
        { spells: [{ spellId: "spell.overclock" }] },
      ),
    ],
  }),
];

const ancestryFeat = (id: string, effects: JsonObject[]): JsonObject =>
  feat(id, "ANCESTRY", {}, effects, { traits: [{ name: "fixture" }] });

/** The options outside the classes: feats, and a heritage with an innate cantrip. */
const others = (): JsonObject[] => [
  ancestryFeat("feat.extra-cantrip", [
    adds("slot", { classEntry: true }, { slots: [slot(0, 1)] }),
  ]),
  ancestryFeat("feat.shaken", [
    modifier("shaken", "ALL_CHECKS_AND_DCS", -1, {}),
  ]),
  ancestryFeat("feat.attuned", [
    setsTradition({ kind: "SPELLCASTING_KIND_INNATE" }, "veil"),
    adds(
      "spells",
      { entryId: "gift" },
      { spells: [{ spellId: "spell.veil-ranked-c" }], slots: [slot(1, 1)] },
    ),
  ]),
  entity("heritage.gifted", {
    heritage: { ancestryId: "ancestry.fixture" },
    effects: [
      casting("gift", "INNATE", {
        traditionId: "tradition.quill",
        spellIds: ["spell.quill-cantrip-c"],
      }),
    ],
  }),
];

const allEntities = (): JsonObject[] => [
  ...starterEntities(),
  ...spells(),
  ...classes(),
  ...others(),
];

// ---- Characters -------------------------------------------------------------------------------------------------

interface Caster {
  readonly klass: string;
  readonly feature: string;
  readonly path?: string;
  /** The attribute that takes every boost it can. */
  readonly key: Attribute;
  readonly classBoost?: Attribute;
  /** How many additional skills: 1, plus the Intelligence modifier. */
  readonly skills: number;
  readonly cantrips: readonly string[];
  readonly ranked: readonly string[];
  readonly heritage?: string;
  readonly feat?: string;
}

const at = (slotName: string, ...picks: Pick[]): Choice => ({
  slot: slotName,
  level: 1,
  picks,
});

/** The attributes of the free boosts: the key attribute first, then others up to four. */
const freeBoosts = (key: Attribute): Pick[] =>
  [key, ...(["dexterity", "constitution", "intelligence", "strength"] as const)]
    .filter((a, i, all) => all.indexOf(a) === i)
    .slice(0, 4)
    .map((attribute) => ({ attribute }));

const choicesOf = (c: Caster): Choice[] => [
  at("character/ancestry", "ancestry.fixture"),
  at("character/heritage", c.heritage ?? "heritage.fixture"),
  at("character/background", "background.fixture"),
  at("character/class", `class.${c.klass}`),
  at("ancestry.fixture/boosts", { attribute: c.key }),
  at(
    "background.fixture/boosts",
    { attribute: c.key === "wisdom" ? "wisdom" : "strength" },
    { attribute: c.key === "wisdom" ? "constitution" : c.key },
  ),
  at("character/free-boosts", ...freeBoosts(c.key)),
  ...(c.classBoost === undefined
    ? []
    : [at(`class.${c.klass}/boost`, { attribute: c.classBoost })]),
  ...(c.path === undefined
    ? []
    : [at(`class.${c.klass}/path`, `subclass.${c.path}`)]),
  at(
    "character/additional-skills",
    ...["Docks", "Tides", "Rivets", "Lamps", "Maps"]
      .slice(0, c.skills)
      .map((lore) => ({ lore })),
  ),
  at("character/ancestry-feat-1", c.feat ?? "feat.ancestral"),
  at(`class-feature.${c.feature}/cantrips`, ...c.cantrips),
  at(`class-feature.${c.feature}/rank-1`, ...c.ranked),
];

const make = (c: Caster): Build => {
  const ruleset = fixtureRuleset(fixtureBundle(allEntities()));
  return build(fixtureCharacter(ruleset, { choices: choicesOf(c) }), ruleset);
};

const bonded = (
  path: string | undefined,
  tradition: Tradition,
  more: Partial<Caster> = {},
): Caster => ({
  klass: "bonded",
  feature: "bond",
  ...(path === undefined ? {} : { path }),
  key: "wisdom",
  skills: 2,
  cantrips: cantrips(tradition, "cdef"),
  ranked: ranked(tradition, "cd"),
  ...more,
});

const coder = (more: Partial<Caster> = {}): Caster => ({
  klass: "coder",
  feature: "compile",
  path: "dialect",
  key: "intelligence",
  skills: 5,
  cantrips: cantrips("quill", "abcdefghij"),
  ranked: ranked("quill", "abcde"),
  ...more,
});

// ---- Expected results -------------------------------------------------------------------------------------------

const line = (
  id: string,
  source: SpellSource,
  more: Partial<EntrySpell> = {},
): EntrySpell => ({
  spell: id,
  rank: 1,
  cantrip: id.includes("-cantrip-"),
  castable: true,
  signature: false,
  onSpellList: false,
  cached: false,
  removedTraits: [],
  notes: [],
  sources: [source],
  unverified: false,
  ...more,
});

const fixed = (source: string): SpellSource => ({ source, picked: false });
const picked = (source: string): SpellSource => ({ source, picked: true });

const pickedLines = (c: Caster): EntrySpell[] =>
  [...c.cantrips, ...c.ranked].map((id) =>
    line(id, picked(`class-feature.${c.feature}`)),
  );

const slots = (...counts: readonly (readonly [number, number])[]) =>
  counts.map(([rank, count]) => ({ rank, count, unverified: false }));

const entryOf = (
  id: string,
  kind: SpellcastingEntry["kind"],
  attribute: Attribute,
  source: string,
  more: Partial<SpellcastingEntry>,
): SpellcastingEntry => ({
  id,
  kind,
  attribute,
  attack: `spell-attack.${id}`,
  dc: `spell-dc.${id}`,
  slots: [],
  recharge: "daily",
  spells: [],
  sources: [fixed(source)],
  unverified: false,
  ...more,
});

/** The two entries of a bonded character with a connection. */
const bondedEntries = (c: Caster, connection: Connection) => [
  entryOf("bond", "spontaneous", "wisdom", "class-feature.bond", {
    tradition: `tradition.${connection.tradition}`,
    slots: slots([1, 3]),
    spells: [
      ...pickedLines(c),
      line(connection.cantrip, fixed(`subclass.${connection.name}`)),
      line(connection.ranked, fixed(`subclass.${connection.name}`)),
    ],
  }),
  entryOf("bond-focus", "focus", "wisdom", "class-feature.bond", {
    tradition: `tradition.${connection.tradition}`,
    spells: [line(connection.focus, fixed(`subclass.${connection.name}`))],
  }),
];

const stat = (b: Build, id: string): Stat => {
  const found = b.sheet.stats.get(id);
  if (found === undefined) throw new Error(`no stat ${id}`);
  return found;
};

/** The spell attack and the spell DC of each entry. */
const statistics = (b: Build): [string, number, number][] =>
  b.sheet.spellcasting.map((e) => [
    e.id,
    stat(b, e.attack).total,
    stat(b, e.dc).total,
  ]);

const incomplete = (b: Build): string[] =>
  b.choices.filter((c) => !c.complete).map((c) => c.key);

const choice = (b: Build, key: string): OpenChoice => {
  const found = b.choices.find((c) => c.key === key);
  if (found === undefined) throw new Error(`no choice ${key}`);
  return found;
};

const connectionOf = (name: string): Connection => {
  const found = CONNECTIONS.find((c) => c.name === name);
  if (found === undefined) throw new Error(`no connection ${name}`);
  return found;
};

describe("a spontaneous caster whose connection sets the tradition", () => {
  it.each(CONNECTIONS)(
    "[BUILD-052] [BUILD-053] [BUILD-054] [BUILD-055] $name gives its tradition, spells and focus spell",
    (connection) => {
      const c = bonded(connection.name, connection.tradition);
      const b = make(c);
      expect(b.problems).toEqual([]);
      expect(incomplete(b)).toEqual([]);
      expect(b.sheet.spellcasting).toEqual(bondedEntries(c, connection));
      // Wisdom +4 from the ancestry, background, class and free boosts; trained at level 1 is +3.
      expect(statistics(b)).toEqual([
        ["bond", 7, 17],
        ["bond-focus", 7, 17],
      ]);
      expect(b.sheet.focusPool).toEqual({
        max: 1,
        spells: [connection.focus],
        unverified: false,
      });
    },
  );

  it.each([
    {
      name: "archive",
      tradition: "veil",
      uncommonCantrips: ["spell.veil-cantrip-z"],
      uncommonRanked: ["spell.veil-ranked-z"],
    },
    {
      name: "storm",
      tradition: "root",
      uncommonCantrips: [],
      uncommonRanked: [],
    },
    // The uncommon cantrip is on the hymn list too.
    {
      name: "balm",
      tradition: "hymn",
      uncommonCantrips: ["spell.veil-cantrip-z"],
      uncommonRanked: [],
    },
    {
      name: "dusk",
      tradition: "hymn",
      uncommonCantrips: ["spell.veil-cantrip-z"],
      uncommonRanked: [],
    },
  ] as const)(
    "[BUILD-016] [BUILD-056] $name offers the cantrips and the spells of its tradition",
    ({ name, tradition, uncommonCantrips, uncommonRanked }) => {
      const b = make(bonded(name, tradition));
      expect(choice(b, "class-feature.bond/cantrips@1").options).toEqual([
        ...cantrips(tradition, "abcdefghijk"),
        ...uncommonCantrips,
      ]);
      expect(choice(b, "class-feature.bond/rank-1@1").options).toEqual([
        ...ranked(tradition, "abcdef"),
        ...uncommonRanked,
      ]);
    },
  );

  it("[BUILD-017] [BUILD-056] a cantrip and a spell that the connection already gives are refused", () => {
    const c = bonded("balm", "hymn", {
      cantrips: cantrips("hymn", "acde"),
      ranked: ranked("hymn", "ca"),
    });
    const b = make(c);
    expect(b.problems).toMatchObject([
      {
        kind: "illegal-pick",
        key: "class-feature.bond/cantrips@1",
        pick: 0,
        entityId: "spell.hymn-cantrip-a",
      },
      {
        kind: "illegal-pick",
        key: "class-feature.bond/rank-1@1",
        pick: 1,
        entityId: "spell.hymn-ranked-a",
      },
    ]);
    expect(incomplete(b)).toEqual([
      "class-feature.bond/cantrips@1",
      "class-feature.bond/rank-1@1",
    ]);
    expect(b.sheet.spellcasting).toEqual(
      bondedEntries(
        {
          ...c,
          cantrips: cantrips("hymn", "cde"),
          ranked: ranked("hymn", "c"),
        },
        connectionOf("balm"),
      ),
    );
  });

  it("[BUILD-052] [BUILD-056] without a connection it keeps its picks, has no tradition and its choices are incomplete", () => {
    const c = bonded(undefined, "hymn");
    const b = make(c);
    expect(b.problems).toEqual([]);
    expect(incomplete(b)).toEqual([
      "class-feature.bond/cantrips@1",
      "class-feature.bond/rank-1@1",
      "class.bonded/path@1",
    ]);
    for (const [id, picks] of [
      ["cantrips", c.cantrips],
      ["rank-1", c.ranked],
    ] as const)
      expect(choice(b, `class-feature.bond/${id}@1`)).toMatchObject({
        options: [],
        picks,
      });
    expect(b.sheet.spellcasting).toEqual([
      entryOf("bond", "spontaneous", "wisdom", "class-feature.bond", {
        slots: slots([1, 3]),
        spells: pickedLines(c),
      }),
      entryOf("bond-focus", "focus", "wisdom", "class-feature.bond", {}),
    ]);
    expect(b.sheet.spellcasting.map((e) => "tradition" in e)).toEqual([
      false,
      false,
    ]);
    expect(b.sheet.focusPool).toBeUndefined();
    expect(statistics(b)).toEqual([
      ["bond", 7, 17],
      ["bond-focus", 7, 17],
    ]);
  });

  it("[BUILD-049] [BUILD-056] an uncommon pick is the only unverified spell", () => {
    const c = bonded("balm", "hymn", {
      cantrips: [...cantrips("hymn", "cde"), "spell.veil-cantrip-z"],
    });
    const b = make(c);
    expect(b.problems).toEqual([]);
    expect(incomplete(b)).toEqual([]);
    expect(b.sheet.spellcasting).toEqual(
      bondedEntries(c, connectionOf("balm")).map((e) => ({
        ...e,
        spells: e.spells.map((s) =>
          s.spell === "spell.veil-cantrip-z" ? { ...s, unverified: true } : s,
        ),
      })),
    );
    expect(b.sheet.focusPool?.unverified).toBe(false);
    expect(
      b.sheet.spellcasting.map((e) => [
        stat(b, e.attack).unverified,
        stat(b, e.dc).unverified,
      ]),
    ).toEqual([
      [false, false],
      [false, false],
    ]);
  });

  it("[BUILD-023] [BUILD-055] a −1 to all checks and DCs lowers each spell attack and spell DC once", () => {
    const b = make(bonded("balm", "hymn", { feat: "feat.shaken" }));
    expect(b.problems).toEqual([]);
    expect(statistics(b)).toEqual([
      ["bond", 6, 16],
      ["bond-focus", 6, 16],
    ]);
    for (const e of b.sheet.spellcasting)
      for (const id of [e.attack, e.dc])
        expect(stat(b, id).modifiers).toEqual([
          {
            value: -1,
            bonusType: "untyped",
            source: "feat.shaken",
            effectId: "shaken",
            status: "applied",
          },
        ]);
  });

  it("[BUILD-002] [BUILD-052] file order changes nothing, with a tradition from the connection and a feat that changes an earlier entry", () => {
    const c = bonded("dusk", "hymn", {
      heritage: "heritage.gifted",
      feat: "feat.attuned",
    });
    const b = make(c);
    expect(b.problems).toEqual([]);
    expect(incomplete(b)).toEqual([]);
    const attuned: SpellSource = {
      source: "feat.attuned",
      via: "character/ancestry-feat-1@1",
      picked: false,
    };
    expect(b.sheet.spellcasting).toEqual([
      entryOf("gift", "innate", "charisma", "heritage.gifted", {
        tradition: "tradition.veil",
        slots: slots([1, 1]),
        spells: [
          line("spell.quill-cantrip-c", fixed("heritage.gifted")),
          line("spell.veil-ranked-c", attuned),
        ],
      }),
      ...bondedEntries(c, connectionOf("dusk")),
    ]);
    // Charisma −1 from the ancestry's flaw, and trained.
    expect(statistics(b)).toEqual([
      ["gift", 2, 12],
      ["bond", 7, 17],
      ["bond-focus", 7, 17],
    ]);
    // A ruleset sorts its entities by id, so another order needs another map.
    const ruleset = fixtureRuleset(fixtureBundle(allEntities()));
    const backwards = {
      ...ruleset,
      entities: new Map([...ruleset.entities].toReversed()),
    };
    expect([...backwards.entities.keys()]).not.toEqual([
      ...ruleset.entities.keys(),
    ]);
    const choices = choicesOf(c);
    for (const [rules, stored] of [
      [backwards, choices],
      [ruleset, choices.toReversed()],
      [backwards, choices.toReversed()],
      [ruleset, [...choices.slice(5), ...choices.slice(0, 5)]],
    ] as const)
      expect(
        build(fixtureCharacter(rules, { choices: stored }), rules),
      ).toEqual(b);
  });
});

describe("a spontaneous caster with two key attributes", () => {
  const rifter = (key: "intelligence" | "charisma"): Caster => {
    const smart = key === "intelligence";
    const tradition = smart ? "quill" : "veil";
    return {
      klass: "rifter",
      feature: "rift",
      path: smart ? "gyre" : "echo",
      key,
      classBoost: key,
      skills: smart ? 5 : 2,
      cantrips: cantrips(tradition, "abcd"),
      ranked: ranked(tradition, "ab"),
    };
  };

  it.each([
    // Four boosts of Intelligence.
    { key: "intelligence", paradox: PARADOXES[0], attack: 7, dc: 17 },
    // Four boosts of Charisma less the ancestry's flaw.
    { key: "charisma", paradox: PARADOXES[1], attack: 6, dc: 16 },
  ] as const)(
    "[BUILD-052] [BUILD-053] [BUILD-054] [BUILD-055] casts with $key when the class boosts it",
    ({ key, paradox, attack, dc }) => {
      const c = rifter(key);
      const b = make(c);
      expect(b.problems).toEqual([]);
      expect(incomplete(b)).toEqual([]);
      const tradition = `tradition.${paradox.tradition}`;
      const source = fixed(`subclass.${paradox.name}`);
      expect(b.sheet.spellcasting).toEqual([
        entryOf("rift", "spontaneous", key, "class-feature.rift", {
          tradition,
          slots: slots([1, 3]),
          spells: [
            ...pickedLines(c),
            line(paradox.cantrip, source),
            line(paradox.ranked, source),
          ],
        }),
        entryOf("rift-focus", "focus", key, "class-feature.rift", {
          tradition,
          spells: [line(paradox.focus, source)],
        }),
      ]);
      expect(statistics(b)).toEqual([
        ["rift", attack, dc],
        ["rift-focus", attack, dc],
      ]);
      expect(b.sheet.focusPool).toEqual({
        max: 1,
        spells: [paradox.focus],
        unverified: false,
      });
    },
  );

  it.each([
    { name: "gyre", key: "intelligence", tradition: "quill" },
    { name: "echo", key: "charisma", tradition: "veil" },
  ] as const)(
    "[BUILD-016] [BUILD-056] $name offers only common spells of its tradition",
    ({ key, tradition }) => {
      const b = make(rifter(key));
      expect(choice(b, "class-feature.rift/cantrips@1").options).toEqual(
        cantrips(tradition, "abcdefghijk"),
      );
      expect(choice(b, "class-feature.rift/rank-1@1").options).toEqual(
        ranked(tradition, "abcdef"),
      );
    },
  );
});

describe("a prepared caster with a spell cache", () => {
  const entries = (c: Caster, cantripSlots: number): SpellcastingEntry[] => [
    entryOf("compile", "prepared", "intelligence", "class-feature.compile", {
      tradition: "tradition.quill",
      slots: slots([0, cantripSlots], [1, 2]),
      spells: [
        ...pickedLines(c),
        line("spell.root-ranked-a", fixed("subclass.dialect"), {
          cached: true,
        }),
      ],
    }),
    entryOf("compile-focus", "focus", "intelligence", "class-feature.compile", {
      tradition: "tradition.quill",
      spells: [line("spell.overclock", fixed("subclass.dialect"))],
    }),
  ];

  it("[BUILD-052] [BUILD-053] [BUILD-054] [BUILD-055] can prepare a cache spell that is off its tradition's list", () => {
    const c = coder();
    const b = make(c);
    expect(b.problems).toEqual([]);
    expect(incomplete(b)).toEqual([]);
    expect(b.sheet.spellcasting).toEqual(entries(c, 5));
    expect(statistics(b)).toEqual([
      ["compile", 7, 17],
      ["compile-focus", 7, 17],
    ]);
    expect(b.sheet.focusPool).toEqual({
      max: 1,
      spells: ["spell.overclock"],
      unverified: false,
    });
  });

  it("[BUILD-016] [BUILD-056] offers its tradition's spells, so not the cache spell", () => {
    const b = make(coder());
    expect(choice(b, "class-feature.compile/cantrips@1").options).toEqual(
      cantrips("quill", "abcdefghijk"),
    );
    expect(choice(b, "class-feature.compile/rank-1@1").options).toEqual(
      ranked("quill", "abcdef"),
    );
  });

  it("[BUILD-052] an extra cantrip slot adds one cantrip to prepare and no spell", () => {
    const c = coder({ feat: "feat.extra-cantrip" });
    const b = make(c);
    expect(b.problems).toEqual([]);
    expect(incomplete(b)).toEqual([]);
    expect(b.sheet.spellcasting).toEqual(entries(c, 6));
  });
});
