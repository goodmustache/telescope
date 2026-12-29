// Whole characters whose feats and heritages add spells, over made-up entities.
import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { describe, expect, it } from "vitest";
import {
  choose,
  feat,
  grantPicks,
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
import { casterJson } from "./spellcasting.testing.ts";
import type {
  Build,
  EntrySpell,
  OpenChoice,
  Pick,
  SpellcastingEntry,
  SpellSource,
} from "./types.ts";

const EMBER = "tradition.ember";
const TIDE = "tradition.tide";

const ANCESTRY_FEAT = "character/ancestry-feat-1@1";
const CLASS_FEAT = `${ANCESTRY_FEAT}>feat.ambition/class-feat@1`;
const GIFT = "heritage.gifted/gift@1";
const ENGRAVED_CANTRIPS = "class-feature.engraving/cantrips@1";

const passive = (id: string, kind: JsonObject): JsonObject => ({
  id,
  activation: PASSIVE,
  ...kind,
});

const spell = (
  name: string,
  rank: number,
  traditions: string[],
  more: JsonObject = {},
): JsonObject =>
  entity(`spell.${name}`, {
    spell: { rank, cantrip: false, traditions },
    ...more,
  });

const deity = (name: string, spells: JsonObject[]): JsonObject =>
  entity(`deity.${name}`, {
    deity: {
      divineAttributes: ["ATTRIBUTE_WISDOM", "ATTRIBUTE_CHARISMA"],
      divineSkillIds: ["skill.brawn"],
      spells,
    },
  });

const has = (id: string): JsonObject => ({
  term: { kind: "TERM_KIND_HAS_ENTITY", value: id },
});

const ofFixture: JsonObject = { traits: [{ name: "fixture" }] };
const ofSinger: JsonObject = { traits: [{ name: "singer" }] };
const upToFirst: JsonObject = { maxLevel: { constant: 1 } };

const NOTE = "A made-up spell that only its deity names.";

const DEITIES: JsonObject[] = [
  deity("hearth", [
    { spellId: "spell.eddy", rank: 1 },
    { rank: 3, note: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: NOTE } },
  ]),
  deity("pyre", [
    { spellId: "spell.smolder", rank: 1 },
    { spellId: "spell.beacon", rank: 2 },
  ]),
  deity("summit", [
    { spellId: "spell.eddy", rank: 1 },
    { spellId: "spell.beacon", rank: 2 },
    { spellId: "spell.blaze", rank: 4 },
  ]),
];

/** Its first spell has no entity: a ruleset with this deity has a `data` problem. */
const HOLLOW = deity("hollow", [
  { spellId: "spell.absent", rank: 1 },
  { spellId: "spell.beacon", rank: 2 },
]);

/** Rules: Starfinder Player Core › Ancestries & Backgrounds › Human › Human Ancestry Feats › 1st Level › Natural Ambition */
const AMBITION = feat(
  "feat.ambition",
  "ANCESTRY",
  {},
  [
    choose("class-feat", "FEAT", { traits: ["singer"], ...upToFirst }),
    grantPicks("grant", "class-feat"),
  ],
  ofFixture,
);

/** Rules: Starfinder Player Core › Classes › Mystic › Mystic Feats › 1st Level › Divine Bond */
const PATRON_BOND = feat(
  "feat.patron-bond",
  "CLASS",
  {
    prerequisites: {
      all: {
        items: [
          has("subclass.ember-choir"),
          {
            term: {
              kind: "TERM_KIND_HAS_KIND",
              entityKind: "ENTITY_KIND_DEITY",
            },
          },
        ],
      },
    },
  },
  [
    passive("skill", {
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL" },
        rank: "PROFICIENCY_RANK_TRAINED",
        onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
        deityDivineSkill: true,
      },
    }),
    passive("spells", {
      grantSpells: {
        entry: { entryId: "singing" },
        deitySpells: true,
        signature: true,
        onSpellList: true,
      },
    }),
  ],
  ofSinger,
);

/** Trains the Lore of the one topic `topic`; `onRedundant` says what replaces it if it is already trained. */
const trainLore = (
  id: string,
  topic: string,
  onRedundant = "ON_REDUNDANT_CHOOSE_SKILL",
  more: JsonObject = {},
): JsonObject[] => [
  {
    ...passive(`${id}-topic`, {
      choiceSet: {
        id: `${id}-topic`,
        count: { constant: 1 },
        allowLoreTopic: true,
        loreTopics: [topic],
        filter: { kind: "ENTITY_KIND_SKILL" },
      },
    }),
    ...more,
  },
  {
    ...passive(id, {
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL" },
        rank: "PROFICIENCY_RANK_TRAINED",
        choiceId: `${id}-topic`,
        onRedundant,
      },
    }),
    ...more,
  },
];

interface Order {
  /** The topic of the Lore that the order trains. */
  readonly lore: string;
  /** Its spells of ranks 1, 2 and 5. */
  readonly spells: readonly [string, string, string];
}

const ORDERS: Readonly<Record<string, Order>> = {
  beast: { lore: "Herds", spells: ["burrow", "stampede", "carapace"] },
  bloom: { lore: "Groves", spells: ["sprout", "thicket", "canopy"] },
  blight: { lore: "Plagues", spells: ["fever", "contagion", "miasma"] },
};

/** Rules: Starfinder Player Core › Classes › Mystic › Mystic Feats › 1st Level › Xenodruid Bond */
const GROVE_BOND = feat(
  "feat.grove-bond",
  "CLASS",
  { prerequisites: has("subclass.tide-choir") },
  [
    passive("order", {
      choiceSet: {
        id: "order",
        count: { constant: 1 },
        optionList: {
          options: Object.keys(ORDERS).map((id) => ({ id, label: id })),
        },
      },
    }),
    ...Object.entries(ORDERS).flatMap(([order, { lore, spells }]) => {
      const [first, second, fifth] = spells;
      const when: JsonObject = {
        term: {
          kind: "TERM_KIND_CHOICE_OPTION",
          choiceId: "order",
          value: order,
        },
      };
      return [
        ...trainLore(`${order}-lore`, lore, "ON_REDUNDANT_CHOOSE_ANY_SKILL", {
          when,
        }),
        {
          ...passive(`${order}-spells`, {
            grantSpells: {
              entry: { entryId: "singing" },
              spells: [
                { spellId: `spell.${first}`, rank: 1 },
                { spellId: `spell.${second}`, rank: 2 },
                { spellId: `spell.${fifth}`, rank: 5 },
              ],
              signature: true,
              onSpellList: true,
            },
          }),
          when,
        },
      ];
    }),
  ],
  ofSinger,
);

/** The blight order has the one uncommon spell, and the one that is off the tradition's list. */
const ORDER_SPELLS: JsonObject[] = [
  spell("burrow", 1, [TIDE]),
  spell("stampede", 2, [TIDE]),
  spell("carapace", 5, [TIDE]),
  spell("sprout", 1, [TIDE]),
  spell("thicket", 2, [TIDE]),
  spell("canopy", 5, [TIDE]),
  spell("fever", 1, [TIDE], { rarity: "RARITY_UNCOMMON" }),
  spell("contagion", 2, [EMBER]),
  spell("miasma", 5, [TIDE]),
];

/** Rules: Starfinder Player Core › Ancestries & Backgrounds › Human › Human Ancestry Feats › 1st Level › Adapted Cantrip */
const BORROWED_CANTRIP = feat(
  "feat.borrowed-cantrip",
  "ANCESTRY",
  {
    prerequisites: {
      any: {
        items: [has("class-feature.singing"), has("class-feature.engraving")],
      },
    },
  },
  [
    choose("tradition", "TRADITION", {
      notTraditionOf: { classEntry: true },
    }),
    choose("cantrip", "SPELL", {
      spell: { cantrip: true, traditionChoice: "tradition" },
    }),
    choose("replaced", "SPELL", {
      spell: { cantrip: true, pickedIn: { classEntry: true } },
    }),
    passive("spells", {
      grantSpells: {
        entry: { classEntry: true },
        choiceIds: ["cantrip"],
        replacesChoice: "replaced",
      },
    }),
  ],
  ofFixture,
);

/**
 * Rules: Starfinder Galaxy Guide › Ancestries › Contemplative › Contemplative Heritages › Thoughtseeker Contemplative
 * Rules: Starfinder Galaxy Guide Errata › Starfinder Galaxy Guide Errata
 */
const LISTENER = entity("heritage.listener", {
  heritage: { ancestryId: "ancestry.fixture" },
  effects: [
    passive("listening", {
      grantSpellcasting: {
        id: "listening",
        kind: "SPELLCASTING_KIND_INNATE",
        traditionId: TIDE,
        spellIds: ["spell.overhear"],
        slots: [{ rank: 2, count: { constant: 1 } }],
        recharge: "RECHARGE_TEN_MINUTES",
      },
    }),
  ],
});

/** Trains the Lore of the blight order before any feat does. */
const PLAGUED = entity("heritage.plagued", {
  heritage: { ancestryId: "ancestry.fixture" },
  effects: trainLore("lore", "Plagues"),
});

/** Rules: Starfinder Player Core › Ancestries & Backgrounds › Borai › Borai Ancestry Feats › 1st Level › Death-Touched Caster */
const GRAVE_WHISPER = feat(
  "feat.grave-whisper",
  "ANCESTRY",
  { repeatable: true },
  [
    passive("cantrip", {
      choiceSet: {
        id: "cantrip",
        count: { constant: 1 },
        explicit: { ids: ["spell.spark", "spell.cinder"] },
        distinctAcrossInstances: true,
      },
    }),
    passive("whisper", {
      grantSpellcasting: {
        id: "grave-whisper",
        kind: "SPELLCASTING_KIND_INNATE",
        traditionId: EMBER,
        choiceIds: ["cantrip"],
      },
    }),
  ],
  ofFixture,
);

const GIFTED = entity("heritage.gifted", {
  heritage: { ancestryId: "ancestry.fixture" },
  effects: [
    choose("gift", "FEAT", { traits: ["fixture"], ...upToFirst }),
    grantPicks("grant", "gift"),
  ],
});

const ENTITIES: JsonObject[] = [
  ...starterEntities(),
  ...casterJson(),
  ...DEITIES,
  ...ORDER_SPELLS,
  spell("blaze", 4, [EMBER]),
  spell("overhear", 2, [TIDE]),
  AMBITION,
  PATRON_BOND,
  GROVE_BOND,
  BORROWED_CANTRIP,
  LISTENER,
  PLAGUED,
  GRAVE_WHISPER,
  GIFTED,
];

const pick = (slot: string, picks: readonly Pick[], via?: string): Choice => ({
  slot,
  level: 1,
  ...(via === undefined ? {} : { via }),
  picks: [...picks],
});

const boosts = (
  ...names: (
    "constitution" | "dexterity" | "intelligence" | "wisdom" | "charisma"
  )[]
) => names.map((attribute) => ({ attribute }));

/**
 * Str +0, Dex +2, Con +2, Int +1, Wis +2, Cha +0 before the class's boost: a singer has Wis +3, an engraver Int +2.
 * `skills` holds one additional skill for each +1 of Int.
 */
const common = (heritage: string, skills: readonly string[]): Choice[] => [
  pick("character/ancestry", ["ancestry.fixture"]),
  pick("character/heritage", [heritage]),
  pick("character/background", ["background.fixture"]),
  pick("ancestry.fixture/boosts", boosts("constitution")),
  pick("background.fixture/boosts", boosts("wisdom", "constitution")),
  pick(
    "character/free-boosts",
    boosts("dexterity", "intelligence", "wisdom", "charisma"),
  ),
  pick("character/additional-skills", skills),
];

const singer = (
  choir: "ember-choir" | "tide-choir",
  cantrips: readonly string[],
  ranked: readonly string[],
  heritage = "heritage.fixture",
): Choice[] => [
  ...common(heritage, ["skill.finesse"]),
  pick("character/class", ["class.singer"]),
  pick("class.singer/connection", [`subclass.${choir}`]),
  pick("class-feature.singing/cantrips", cantrips),
  pick("class-feature.singing/rank-1", ranked),
];

const engraver = (
  cantrips: readonly string[],
  ranked: readonly string[],
): Choice[] => [
  ...common("heritage.fixture", ["skill.finesse", "skill.brawn"]),
  pick("character/class", ["class.engraver"]),
  pick("class-feature.engraving/cantrips", cantrips),
  pick("class-feature.engraving/rank-1", ranked),
];

const EMBER_SINGER = singer(
  "ember-choir",
  ["spell.cinder", "spell.warmth"],
  ["spell.smolder", "spell.scald"],
);

const ambitious = (classFeat: string): Choice[] => [
  pick("character/ancestry-feat-1", ["feat.ambition"]),
  pick("feat.ambition/class-feat", [classFeat], ANCESTRY_FEAT),
];

const bonded = (patron: string): Choice[] => [
  ...EMBER_SINGER,
  ...ambitious("feat.patron-bond"),
  pick("character/deity", [patron]),
];

const borrowed = (...picks: (readonly [string, string])[]): Choice[] => [
  pick("character/ancestry-feat-1", ["feat.borrowed-cantrip"]),
  ...picks.map(([id, value]) =>
    pick(`feat.borrowed-cantrip/${id}`, [value], ANCESTRY_FEAT),
  ),
];

const builtFrom = (
  choices: readonly Choice[],
  more: readonly JsonObject[] = [],
): Build => {
  const ruleset = fixtureRuleset(fixtureBundle([...ENTITIES, ...more]));
  return build(fixtureCharacter(ruleset, { choices }), ruleset);
};

const total = (b: Build, id: string): number | undefined =>
  b.sheet.stats.get(id)?.total;

const incomplete = (b: Build): string[] =>
  b.choices.filter((c) => !c.complete).map((c) => c.key);

const choiceAt = (b: Build, key: string): OpenChoice => {
  const found = b.choices.find((c) => c.key === key);
  if (found === undefined) throw new Error(`no choice ${key}`);
  return found;
};

type Line = Omit<EntrySpell, "notes"> & { readonly notes: readonly string[] };

const byText = <T>(values: readonly T[]): T[] =>
  values.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

/** Lines and their sources in an order of their own: neither has one in the rules. */
const inOrder = (lines: readonly Line[]): Line[] =>
  lines
    .map((l) => ({ ...l, sources: byText(l.sources) }))
    .toSorted((a, b) => {
      const [x, y] = [a, b].map((l) => `${l.rank} ${l.spell ?? ""}`);
      return (x ?? "") < (y ?? "") ? -1 : 1;
    });

/** What the sheet says of entry `id`, with its two statistics. */
const cast = (b: Build, id: string) => {
  const entry = b.sheet.spellcasting.find((e) => e.id === id);
  if (entry === undefined) throw new Error(`no entry ${id}`);
  const { kind, tradition, attribute, recharge, slots, spells } = entry;
  return {
    kind,
    tradition,
    attribute,
    recharge,
    slots,
    attack: total(b, entry.attack),
    dc: total(b, entry.dc),
    sources: byText(entry.sources),
    unverified: entry.unverified,
    spells: inOrder(
      spells.map((s) => ({ ...s, notes: s.notes.map((n) => n.markdown) })),
    ),
  };
};

const fixed = (source: string, via?: string): SpellSource => ({
  source,
  ...(via === undefined ? {} : { via }),
  picked: false,
});
const chosen = (source: string, via?: string): SpellSource => ({
  ...fixed(source, via),
  picked: true,
});

const known = (
  name: string | undefined,
  rank: number,
  sources: readonly SpellSource[],
  more: Partial<Line> = {},
): Line => ({
  ...(name === undefined ? {} : { spell: `spell.${name}` }),
  rank,
  cantrip: false,
  castable: true,
  signature: false,
  onSpellList: false,
  cached: false,
  removedTraits: [],
  notes: [],
  sources,
  unverified: false,
  ...more,
});
const cantrip = (name: string, ...sources: SpellSource[]): Line =>
  known(name, 1, sources, { cantrip: true });

/** The marks of a spell that a bond adds. */
const BOND: Partial<Line> = { signature: true, onSpellList: true };
const WAITING: Partial<Line> = { ...BOND, castable: false };

const slot = (
  rank: number,
  count: number,
): SpellcastingEntry["slots"][number] => ({
  rank,
  count,
  unverified: false,
});

const SUNG = chosen("class-feature.singing");
const ENGRAVED = chosen("class-feature.engraving");
const EMBER_CHOIR = fixed("subclass.ember-choir");
const TIDE_CHOIR = fixed("subclass.tide-choir");
const BORROWED = chosen("feat.borrowed-cantrip", ANCESTRY_FEAT);

/** Attack: Wis 3 + trained at level 1 (3). */
const singing = (tradition: string, spells: readonly Line[]) => ({
  kind: "spontaneous",
  tradition,
  attribute: "wisdom",
  recharge: "daily",
  slots: [slot(1, 2)],
  attack: 6,
  dc: 16,
  sources: [fixed("class-feature.singing")],
  unverified: false,
  spells: inOrder(spells),
});

/** The focus entry with the connection's one focus spell. */
const singerFocus = (tradition: string, spells: readonly Line[]) => ({
  ...singing(tradition, spells),
  kind: "focus",
  slots: [],
});

/** Attack: Int 2 + trained at level 1 (3). */
const engraving = (spells: readonly Line[]) => ({
  kind: "prepared",
  tradition: EMBER,
  attribute: "intelligence",
  recharge: "daily",
  slots: [slot(0, 5), slot(1, 2)],
  attack: 5,
  dc: 15,
  sources: [fixed("class-feature.engraving")],
  unverified: false,
  spells: inOrder(spells),
});

const entryIds = (b: Build): string[] =>
  b.sheet.spellcasting.map((e) => e.id).sort();

describe("a singer whose bond adds the deity's spells", () => {
  const BONDED = fixed("feat.patron-bond", CLASS_FEAT);
  /** The repertoire of `EMBER_SINGER` but for `smolder`, which one deity lists too. */
  const repertoire: readonly Line[] = [
    cantrip("spark", EMBER_CHOIR),
    cantrip("cinder", SUNG),
    cantrip("warmth", SUNG),
    known("flare", 1, [EMBER_CHOIR]),
    known("scald", 1, [SUNG]),
  ];
  const smolder = known("smolder", 1, [SUNG]);

  /** What holds whatever the deity lists. */
  const expectRest = (b: Build): void => {
    expect(entryIds(b)).toEqual(["singer-focus", "singing"]);
    expect(cast(b, "singer-focus")).toEqual(
      singerFocus(EMBER, [known("kindle", 1, [EMBER_CHOIR])]),
    );
    expect(b.sheet.focusPool).toEqual({
      max: 1,
      spells: ["spell.kindle"],
      unverified: false,
    });
    // The deity's divine skill: Str 0 + trained at level 1 (3).
    expect(total(b, "skill.brawn")).toBe(3);
    expect(choiceAt(b, "character/deity@1")).toMatchObject({
      optional: false,
      complete: true,
    });
    expect(incomplete(b)).toEqual([]);
  };

  it("[BUILD-053] lists a spell that only a note names on its own line, with its rank", () => {
    const b = builtFrom(bonded("deity.hearth"));
    expect(b.problems).toEqual([]);
    const unnamed = known(undefined, 3, [BONDED], {
      ...WAITING,
      notes: [NOTE],
    });
    // `eddy` is off the entry's tradition list and is listed all the same.
    expect(cast(b, "singing")).toEqual(
      singing(EMBER, [
        ...repertoire,
        smolder,
        known("eddy", 1, [BONDED], BOND),
        unnamed,
      ]),
    );
    expectRest(b);
  });

  it("[BUILD-053] leaves out a deity's spell that the ruleset lacks, with one data problem", () => {
    const b = builtFrom(bonded("deity.hollow"), [HOLLOW]);
    expect(b.problems.map((p) => p.kind)).toEqual(["data"]);
    expect(b.problems[0]?.message).toContain("spell.absent");
    expect(cast(b, "singing")).toEqual(
      singing(EMBER, [
        ...repertoire,
        smolder,
        known("beacon", 2, [BONDED], WAITING),
      ]),
    );
    expectRest(b);
  });

  it("[BUILD-053] merges a deity's spell with the player's pick of it", () => {
    const b = builtFrom(bonded("deity.pyre"));
    expect(b.problems).toEqual([]);
    expect(choiceAt(b, "class-feature.singing/rank-1@1").picks).toEqual([
      "spell.smolder",
      "spell.scald",
    ]);
    expect(cast(b, "singing")).toEqual(
      singing(EMBER, [
        ...repertoire,
        known("smolder", 1, [SUNG, BONDED], BOND),
        known("beacon", 2, [BONDED], WAITING),
      ]),
    );
    expectRest(b);
  });

  it("[BUILD-053] keeps a deity's spells above the slots on the spell list, not castable", () => {
    const b = builtFrom(bonded("deity.summit"));
    expect(b.problems).toEqual([]);
    expect(cast(b, "singing")).toEqual(
      singing(EMBER, [
        ...repertoire,
        smolder,
        known("eddy", 1, [BONDED], BOND),
        known("beacon", 2, [BONDED], WAITING),
        known("blaze", 4, [BONDED], WAITING),
      ]),
    );
    expectRest(b);
  });
});

describe("a singer whose bond adds the spells of an order", () => {
  const inOrderOf = (
    order: string,
    lore: string,
    heritage?: string,
  ): Choice[] => [
    ...singer(
      "tide-choir",
      ["spell.mist", "spell.steam"],
      ["spell.eddy", "spell.scald"],
      heritage,
    ),
    ...ambitious("feat.grove-bond"),
    pick("feat.grove-bond/order", [{ option: order }], CLASS_FEAT),
    pick(`feat.grove-bond/${order}-lore-topic`, [{ lore }], CLASS_FEAT),
  ];
  /** The trained Lores, each with its total. */
  const lores = (b: Build) =>
    [...b.sheet.stats]
      .filter(([id]) => id.startsWith("lore."))
      .map(([id, stat]) => [id, stat.total]);

  it.each(Object.entries(ORDERS))(
    "[BUILD-053] the %s order gives its three spells and no other order's",
    (order, { lore, spells: [first, second, fifth] }) => {
      const b = builtFrom(inOrderOf(order, lore));
      const bond = fixed("feat.grove-bond", CLASS_FEAT);
      expect(b.problems).toEqual([]);
      expect(entryIds(b)).toEqual(["singer-focus", "singing"]);
      expect(cast(b, "singing")).toEqual(
        singing(TIDE, [
          cantrip("drip", TIDE_CHOIR),
          cantrip("mist", SUNG),
          cantrip("steam", SUNG),
          known("wave", 1, [TIDE_CHOIR]),
          known("eddy", 1, [SUNG]),
          known("scald", 1, [SUNG]),
          known(first, 1, [bond], BOND),
          known(second, 2, [bond], WAITING),
          known(fifth, 5, [bond], WAITING),
        ]),
      );
      expect(cast(b, "singer-focus")).toEqual(
        singerFocus(TIDE, [known("undertow", 1, [TIDE_CHOIR])]),
      );
      expect(b.sheet.focusPool).toEqual({
        max: 1,
        spells: ["spell.undertow"],
        unverified: false,
      });
      expect(incomplete(b)).toEqual([]);
    },
  );

  it.each(Object.entries(ORDERS))(
    "[BUILD-021] the %s order trains its own Lore and no other order's",
    (order, { lore }) => {
      const b = builtFrom(inOrderOf(order, lore));
      expect(b.problems).toEqual([]);
      // Int 1 + trained at level 1 (3).
      expect(lores(b)).toEqual([[`lore.${lore.toLowerCase()}`, 4]]);
    },
  );

  it("[BUILD-014] an order whose Lore is already trained trains another skill or Lore", () => {
    const choices = [
      ...inOrderOf("blight", "Plagues", "heritage.plagued"),
      pick("heritage.plagued/lore-topic", [{ lore: "Plagues" }]),
    ];
    const replacement = `${CLASS_FEAT}>feat.grove-bond/blight-lore@1`;
    const unpicked = builtFrom(choices);
    expect(unpicked.problems).toEqual([]);
    expect(incomplete(unpicked)).toEqual([replacement]);
    const replacedBy = (by: Pick) =>
      builtFrom([
        ...choices,
        pick("feat.grove-bond/blight-lore", [by], CLASS_FEAT),
      ]);
    const lore = replacedBy({ lore: "Mining" });
    expect(lore.problems).toEqual([]);
    expect(incomplete(lore)).toEqual([]);
    expect(byText(lores(lore))).toEqual([
      ["lore.mining", 4],
      ["lore.plagues", 4],
    ]);
    const options = unpicked.choices.find(
      (c) => c.key === replacement,
    )?.options;
    const other = options?.[0];
    if (typeof other !== "string") throw new Error("no skill is offered");
    const skill = replacedBy(other);
    expect(skill.problems).toEqual([]);
    expect(incomplete(skill)).toEqual([]);
    expect(lores(skill)).toEqual([["lore.plagues", 4]]);
    expect(skill.sheet.stats.get(other)?.base.map((p) => p.source)).toContain(
      "feat.grove-bond",
    );
  });
});

describe("a cantrip borrowed from another tradition", () => {
  const at = (id: string): string =>
    `${ANCESTRY_FEAT}>feat.borrowed-cantrip/${id}@1`;

  const SINGER_BORROWS = [
    ...EMBER_SINGER,
    ...borrowed(
      ["tradition", TIDE],
      ["cantrip", "spell.mist"],
      ["replaced", "spell.cinder"],
    ),
  ];

  const ENGRAVER_BORROWS = [
    ...engraver(
      ["spell.spark", "spell.cinder"],
      ["spell.flare", "spell.smolder"],
    ),
    ...borrowed(["tradition", TIDE], ["cantrip", "spell.mist"]),
  ];

  it("[BUILD-053] takes the place of a cantrip in a singer's repertoire", () => {
    const b = builtFrom(SINGER_BORROWS);
    expect(b.problems).toEqual([]);
    expect(entryIds(b)).toEqual(["singer-focus", "singing"]);
    expect(cast(b, "singing")).toEqual(
      singing(EMBER, [
        cantrip("spark", EMBER_CHOIR),
        cantrip("warmth", SUNG),
        cantrip("mist", BORROWED),
        known("flare", 1, [EMBER_CHOIR]),
        known("smolder", 1, [SUNG]),
        known("scald", 1, [SUNG]),
      ]),
    );
    expect(cast(b, "singer-focus")).toEqual(
      singerFocus(EMBER, [known("kindle", 1, [EMBER_CHOIR])]),
    );
    expect(b.sheet.focusPool?.max).toBe(1);
    expect(incomplete(b)).toEqual([]);
  });

  it("[BUILD-056] offers a singer the other tradition, its cantrips, and the picked cantrips to replace", () => {
    const b = builtFrom(SINGER_BORROWS);
    expect(choiceAt(b, at("tradition")).options).toEqual([TIDE]);
    expect(choiceAt(b, at("cantrip")).options).toEqual([
      "spell.drip",
      "spell.mist",
      "spell.steam",
    ]);
    // Never `spark`, which the connection gives.
    expect(choiceAt(b, at("replaced")).options).toEqual([
      "spell.cinder",
      "spell.warmth",
    ]);
  });

  it("[BUILD-056] a singer can't replace the connection's cantrip", () => {
    const b = builtFrom([
      ...EMBER_SINGER,
      ...borrowed(
        ["tradition", TIDE],
        ["cantrip", "spell.mist"],
        ["replaced", "spell.spark"],
      ),
    ]);
    expect(b.problems).toMatchObject([
      { kind: "illegal-pick", key: at("replaced"), pick: 0 },
    ]);
    expect(incomplete(b)).toEqual([at("replaced")]);
  });

  it("[BUILD-053] joins what an engraver can prepare", () => {
    const b = builtFrom(ENGRAVER_BORROWS);
    expect(b.problems).toEqual([]);
    expect(entryIds(b)).toEqual(["engraving"]);
    expect(cast(b, "engraving")).toEqual(
      engraving([
        cantrip("spark", ENGRAVED),
        cantrip("cinder", ENGRAVED),
        cantrip("mist", BORROWED),
        known("flare", 1, [ENGRAVED]),
        known("smolder", 1, [ENGRAVED]),
      ]),
    );
    expect(b.sheet.focusPool).toBeUndefined();
  });

  it("[BUILD-056] an engraver replaces nothing, and the character is complete", () => {
    const b = builtFrom(ENGRAVER_BORROWS);
    expect(b.problems).toEqual([]);
    expect(choiceAt(b, at("tradition")).options).toEqual([TIDE]);
    expect(choiceAt(b, at("replaced"))).toMatchObject({
      picks: [],
      complete: true,
    });
    expect(incomplete(b)).toEqual([]);
  });

  it("[BUILD-056] a cantrip picked for the feat and for the class stands where it comes first", () => {
    const b = builtFrom([
      ...engraver(
        ["spell.steam", "spell.cinder"],
        ["spell.flare", "spell.smolder"],
      ),
      ...borrowed(["tradition", TIDE], ["cantrip", "spell.steam"]),
    ]);
    // The feat's choice key sorts before the class feature's.
    expect(b.problems).toMatchObject([
      { kind: "illegal-pick", key: ENGRAVED_CANTRIPS, pick: 0 },
    ]);
    expect(choiceAt(b, at("cantrip")).picks).toEqual(["spell.steam"]);
    expect(choiceAt(b, ENGRAVED_CANTRIPS).picks).toEqual(["spell.cinder"]);
    expect(cast(b, "engraving")).toEqual(
      engraving([
        cantrip("steam", BORROWED),
        cantrip("cinder", ENGRAVED),
        known("flare", 1, [ENGRAVED]),
        known("smolder", 1, [ENGRAVED]),
      ]),
    );
    expect(incomplete(b)).toEqual([ENGRAVED_CANTRIPS]);
  });
});

describe("innate spells of a heritage and a feat", () => {
  /** A singer has two entries of the class; Cha 0 + trained at level 1 (3) for the innate one. */
  const innate = { kind: "innate", attribute: "charisma", attack: 3, dc: 13 };

  it("[BUILD-052] a heritage's spell of rank 2 is castable at level 1, once in ten minutes", () => {
    const b = builtFrom([
      ...singer(
        "ember-choir",
        ["spell.cinder", "spell.warmth"],
        ["spell.smolder", "spell.scald"],
        "heritage.listener",
      ),
      pick("character/ancestry-feat-1", ["feat.ancestral"]),
    ]);
    expect(b.problems).toEqual([]);
    expect(entryIds(b)).toEqual(["listening", "singer-focus", "singing"]);
    expect(cast(b, "listening")).toEqual({
      ...innate,
      tradition: TIDE,
      recharge: "ten-minutes",
      slots: [slot(2, 1)],
      sources: [fixed("heritage.listener")],
      unverified: false,
      spells: [known("overhear", 2, [fixed("heritage.listener")])],
    });
    expect(total(b, "spell-attack.singing")).toBe(6);
    expect(b.sheet.focusPool?.spells).toEqual(["spell.kindle"]);
    expect(incomplete(b)).toEqual([]);
  });

  const whispers = (first: string, second: string): Choice[] => [
    ...singer(
      "tide-choir",
      ["spell.mist", "spell.steam"],
      ["spell.eddy", "spell.scald"],
      "heritage.gifted",
    ),
    pick("character/ancestry-feat-1", ["feat.grave-whisper"]),
    pick("heritage.gifted/gift", ["feat.grave-whisper"]),
    pick("feat.grave-whisper/cantrip", [first], ANCESTRY_FEAT),
    pick("feat.grave-whisper/cantrip", [second], GIFT),
  ];
  const whispering = (spells: readonly Line[]) => ({
    ...innate,
    tradition: EMBER,
    recharge: "daily",
    slots: [],
    sources: [
      fixed("feat.grave-whisper", ANCESTRY_FEAT),
      fixed("feat.grave-whisper", GIFT),
    ],
    unverified: false,
    spells: inOrder(spells),
  });

  it("[BUILD-052] a feat taken twice makes one entry with both cantrips", () => {
    const b = builtFrom(whispers("spell.spark", "spell.cinder"));
    expect(b.problems).toEqual([]);
    expect(entryIds(b)).toEqual(["grave-whisper", "singer-focus", "singing"]);
    expect(cast(b, "grave-whisper")).toEqual(
      whispering([
        cantrip("spark", chosen("feat.grave-whisper", ANCESTRY_FEAT)),
        cantrip("cinder", chosen("feat.grave-whisper", GIFT)),
      ]),
    );
    expect(incomplete(b)).toEqual([]);
  });

  it("[BUILD-016] a feat taken twice needs another cantrip the second time", () => {
    const b = builtFrom(whispers("spell.spark", "spell.spark"));
    const second = `${GIFT}>feat.grave-whisper/cantrip@1`;
    expect(b.problems).toMatchObject([
      { kind: "illegal-pick", key: second, pick: 0 },
    ]);
    expect(cast(b, "grave-whisper")).toEqual(
      whispering([
        cantrip("spark", chosen("feat.grave-whisper", ANCESTRY_FEAT)),
      ]),
    );
    expect(incomplete(b)).toEqual([second]);
  });
});
