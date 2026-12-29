// Whole characters whose ancestry, heritage or background gives innate spells. Every entity is made up; only the shape
// of an option follows a real one.
import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { choose, feat, grantFixed, PASSIVE } from "../test/fixtures/build.ts";
import {
  baseEntities,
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
  FocusPool,
  Pick,
  SpellcastingEntry,
  SpellSource,
} from "./types.ts";

const EMBER = "tradition.ember";
const TIDE = "tradition.tide";
/** The key of the ancestry feat slot, which is the `via` of what a feat picked there opens. */
const FEAT_SLOT = "character/ancestry-feat-1@1";

const passive = (id: string, kind: JsonObject): JsonObject => ({
  id,
  activation: PASSIVE,
  ...kind,
});

const innate = (id: string, more: JsonObject): JsonObject =>
  passive(id, {
    grantSpellcasting: { id, kind: "SPELLCASTING_KIND_INNATE", ...more },
  });

const slot = (rank: number, count: number): JsonObject => ({
  rank,
  count: { constant: count },
});

const explicitChoice = (
  id: string,
  entityIds: string[],
  distinctAcrossInstances = true,
): JsonObject =>
  passive(id, {
    choiceSet: {
      id,
      count: { constant: 1 },
      distinctAcrossInstances,
      explicit: { ids: entityIds },
    },
  });

const ancestryFeats = (...featTraits: string[]): JsonObject => ({
  kind: "SPELLCASTING_KIND_INNATE",
  featCategory: "FEAT_CATEGORY_ANCESTRY",
  featTraits,
});

/** An ancestry that boosts Wisdom and Dexterity, and the trait of its feats. */
const ancestry = (name: string, effects: JsonObject[] = []): JsonObject[] => [
  entity(`trait.${name}`),
  entity(`ancestry.${name}`, {
    ancestry: { hp: 8, size: "SIZE_MEDIUM", featTraits: [name] },
    traits: [{ name }],
    effects: [
      passive("boosts", {
        attributeBoosts: {
          fixed: ["ATTRIBUTE_WISDOM", "ATTRIBUTE_DEXTERITY"],
        },
      }),
      ...effects,
    ],
  }),
];

const heritage = (
  name: string,
  of: string,
  effects: JsonObject[] = [],
): JsonObject =>
  entity(`heritage.${name}`, {
    heritage: { ancestryId: `ancestry.${of}` },
    effects,
  });

const ancestryFeat = (
  name: string,
  of: string,
  effects: JsonObject[],
  extra: JsonObject = {},
): JsonObject =>
  feat(`feat.${name}`, "ANCESTRY", extra, effects, { traits: [{ name: of }] });

const chosen = (
  key: string,
  picks: readonly [Pick, ...Pick[]],
  via?: string,
): Choice => ({
  slot: key,
  level: 1,
  ...(via === undefined ? {} : { via }),
  picks: [...picks],
});

interface Parts {
  readonly entities: readonly JsonObject[];
  readonly ancestry: string;
  readonly heritage?: string;
  readonly background?: string;
  readonly class?: string;
  readonly feat?: string;
  readonly choices?: readonly Choice[];
}

/** Builds a character whose Wisdom is +2 (+3 as a singer) and Charisma +1. Parts without a name give no spells. */
function play(parts: Parts): Build {
  const name = parts.ancestry;
  const ruleset = fixtureRuleset(
    fixtureBundle([
      ...baseEntities(),
      ...casterJson(),
      heritage("quiet", name),
      entity("background.quiet", { background: {} }),
      entity("class.guard", {
        class: { keyAttributes: ["ATTRIBUTE_STRENGTH"], hpPerLevel: 10 },
        effects: [
          passive("key-boost", {
            attributeBoosts: { fixed: ["ATTRIBUTE_STRENGTH"] },
          }),
        ],
      }),
      ancestryFeat("quiet", name, []),
      ...parts.entities,
    ]),
  );
  const choices = [
    chosen("character/ancestry", [`ancestry.${name}`]),
    chosen("character/heritage", [`heritage.${parts.heritage ?? "quiet"}`]),
    chosen("character/background", [
      `background.${parts.background ?? "quiet"}`,
    ]),
    chosen("character/class", [parts.class ?? "class.guard"]),
    chosen("character/free-boosts", [
      { attribute: "wisdom" },
      { attribute: "charisma" },
      { attribute: "dexterity" },
      { attribute: "constitution" },
    ]),
    chosen("character/ancestry-feat-1", [`feat.${parts.feat ?? "quiet"}`]),
    ...(parts.choices ?? []),
  ];
  return build(fixtureCharacter(ruleset, { choices }), ruleset);
}

const unfinished = (b: Build): string[] =>
  b.choices.filter((c) => !c.complete).map((c) => c.key);

const offered = (b: Build, key: string): readonly Pick[] | undefined =>
  b.choices.find((c) => c.key === key)?.options;

const total = (b: Build, id: string): number | undefined =>
  b.sheet.stats.get(id)?.total;

const lineOf = (s: EntrySpell): string => `${s.spell ?? "?"}@${s.rank}`;

/** The entries, each with its spells by name, and the totals of its two statistics. */
const entries = (b: Build) =>
  b.sheet.spellcasting.map((e) => ({
    ...e,
    spells: e.spells.toSorted((x, y) => (lineOf(x) < lineOf(y) ? -1 : 1)),
    totals: [total(b, e.attack), total(b, e.dc)],
  }));

const fixed = (source: string, via?: string): SpellSource => ({
  source,
  ...(via === undefined ? {} : { via }),
  picked: false,
});
const picked = (source: string, via?: string): SpellSource => ({
  ...fixed(source, via),
  picked: true,
});

/** A castable line of rank 1 without marks. */
const line = (
  spell: string,
  sources: readonly SpellSource[],
  more: Partial<EntrySpell> = {},
): EntrySpell => ({
  spell: `spell.${spell}`,
  rank: 1,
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
const cantrip = (
  spell: string,
  sources: readonly SpellSource[],
  more: Partial<EntrySpell> = {},
): EntrySpell => line(spell, sources, { cantrip: true, ...more });

/** An innate entry with its own statistics: Charisma +1, and 3 for trained at level 1. */
const innateEntry = (
  id: string,
  tradition: string,
  sources: readonly SpellSource[],
  spells: readonly EntrySpell[],
  slots: SpellcastingEntry["slots"] = [],
) => ({
  id,
  kind: "innate",
  tradition,
  attribute: "charisma",
  attack: `spell-attack.${id}`,
  dc: `spell-dc.${id}`,
  slots,
  recharge: "daily",
  spells,
  sources,
  unverified: false,
  totals: [4, 14],
});

/** The class's statistics: Wisdom +3, and 3 for trained at level 1. */
const CLASS_STATISTICS = {
  tradition: EMBER,
  attribute: "wisdom",
  attack: "spell-attack.singing",
  dc: "spell-dc.singing",
  totals: [6, 16],
};

/** A background with a fixed innate spell of rank 4, cast once a day. */
const DRIFT_PRIEST = entity("background.drift-priest", {
  background: {},
  effects: [
    innate("drift-priest", {
      traditionId: EMBER,
      slots: [slot(4, 1)],
      spellIds: ["spell.relay"],
      recharge: "RECHARGE_DAILY",
    }),
  ],
});
const RELAY = entity("spell.relay", {
  spell: { rank: 4, cantrip: false, traditions: [EMBER] },
});
const DRIFT_ENTRY = innateEntry(
  "drift-priest",
  EMBER,
  [fixed("background.drift-priest")],
  [line("relay", [fixed("background.drift-priest")], { rank: 4 })],
  [{ rank: 4, count: 1, unverified: false }],
);

/** A background that grants a skill feat with an innate cantrip. */
const KNACK = [
  entity("background.scholar", {
    background: {},
    effects: [grantFixed("knack", "feat.knack")],
  }),
  feat("feat.knack", "SKILL", {}, [
    innate("knack", { traditionId: TIDE, spellIds: ["spell.drip"] }),
  ]),
];
const KNACK_ENTRY = innateEntry(
  "knack",
  TIDE,
  [fixed("feat.knack")],
  [cantrip("drip", [fixed("feat.knack")])],
);

const SINGING = "class-feature.singing";
const CHOIR = "subclass.ember-choir";

/** The class's two entries, with one of its picked cantrips given. */
const singerEntries = (second: string) => [
  {
    id: "singing",
    kind: "spontaneous",
    ...CLASS_STATISTICS,
    slots: [{ rank: 1, count: 2, unverified: false }],
    recharge: "daily",
    spells: [
      cantrip("cinder", [picked(SINGING)]),
      line("flare", [fixed(CHOIR)]),
      line("scald", [picked(SINGING)]),
      line("smolder", [picked(SINGING)]),
      cantrip("spark", [fixed(CHOIR)]),
      cantrip(second, [picked(SINGING)]),
    ],
    sources: [fixed(SINGING)],
    unverified: false,
  },
  {
    id: "singer-focus",
    kind: "focus",
    ...CLASS_STATISTICS,
    attack: "spell-attack.singer-focus",
    dc: "spell-dc.singer-focus",
    slots: [],
    recharge: "daily",
    spells: [line("kindle", [fixed(CHOIR)])],
    sources: [fixed(SINGING)],
    unverified: false,
  },
];

const FOCUS: FocusPool = {
  max: 1,
  spells: ["spell.kindle"],
  unverified: false,
};

const singerChoices = (second: string): Choice[] => [
  chosen("class.singer/connection", [CHOIR]),
  chosen(`${SINGING}/cantrips`, ["spell.cinder", `spell.${second}`]),
  chosen(`${SINGING}/rank-1`, ["spell.smolder", "spell.scald"]),
];

describe("a caster whose ancestry feat gives an innate cantrip", () => {
  /** An ancestry feat with a cantrip of the player's choice, and a heritage that ties such cantrips to the class. */
  const entities = [
    ...ancestry("antler"),
    heritage("ascendant", "antler", [
      passive("class-statistics", {
        modifySpellcasting: { match: ancestryFeats(), classStatistics: true },
      }),
    ]),
    ancestryFeat("talent", "antler", [
      innate("talent", { traditionId: TIDE, choiceIds: ["cantrip"] }),
      choose("cantrip", "SPELL", {
        traditionId: TIDE,
        spell: { cantrip: true },
      }),
    ]),
    DRIFT_PRIEST,
    RELAY,
    ...KNACK,
  ];
  const singer = (
    talent: string,
    second: string,
    parts: Partial<Parts> = {},
  ): Build =>
    play({
      entities,
      ancestry: "antler",
      class: "class.singer",
      feat: "talent",
      choices: [
        ...singerChoices(second),
        chosen("feat.talent/cantrip", [`spell.${talent}`], FEAT_SLOT),
      ],
      ...parts,
    });
  const TALENT = "feat.talent";
  const talentEntry = (talent: string) =>
    innateEntry(
      "talent",
      TIDE,
      [fixed(TALENT, FEAT_SLOT)],
      [cantrip(talent, [picked(TALENT, FEAT_SLOT)])],
    );

  it("[BUILD-052][BUILD-053][BUILD-054][BUILD-055] keeps Charisma for it beside the class's attribute", () => {
    const b = singer("mist", "warmth");
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      ...singerEntries("warmth"),
      talentEntry("mist"),
    ]);
    expect(b.sheet.focusPool).toEqual(FOCUS);
  });

  it("[BUILD-052][BUILD-055] a heritage gives it the class's tradition, attribute and statistics", () => {
    const b = singer("mist", "warmth", { heritage: "ascendant" });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      ...singerEntries("warmth"),
      { ...talentEntry("mist"), ...CLASS_STATISTICS },
    ]);
    expect(total(b, "spell-attack.talent")).toBeUndefined();
    expect(total(b, "spell-dc.talent")).toBeUndefined();
    expect(b.sheet.focusPool).toEqual(FOCUS);
  });

  it("[BUILD-052] that heritage leaves the innate entry of a background alone", () => {
    const b = singer("mist", "warmth", {
      heritage: "ascendant",
      background: "drift-priest",
    });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      DRIFT_ENTRY,
      ...singerEntries("warmth"),
      { ...talentEntry("mist"), ...CLASS_STATISTICS },
    ]);
  });

  it("[BUILD-052] that heritage leaves the innate entry of a skill feat alone", () => {
    const b = singer("mist", "warmth", {
      heritage: "ascendant",
      background: "scholar",
    });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      KNACK_ENTRY,
      ...singerEntries("warmth"),
      { ...talentEntry("mist"), ...CLASS_STATISTICS },
    ]);
  });

  it("[BUILD-056] one cantrip stands as an innate and as a class pick", () => {
    const b = singer("steam", "steam");
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      ...singerEntries("steam"),
      talentEntry("steam"),
    ]);
  });
});

describe("a heritage that sets the tradition of its ancestry's innate spells", () => {
  const HERITAGE = "heritage.crystal";
  const FEAT = "feat.roller-cantrip";
  /** An ancestry feat without the trait of this ancestry. */
  const FOREIGN = "feat.borrowed";
  const b = (background = "quiet") =>
    play({
      entities: [
        ...ancestry("roller"),
        entity("background.fostered", {
          background: {},
          effects: [grantFixed("borrowed", FOREIGN)],
        }),
        ancestryFeat("borrowed", "fixture", [
          innate("borrowed", {
            traditionId: EMBER,
            spellIds: ["spell.cinder"],
          }),
        ]),
        heritage("crystal", "roller", [
          choose("tradition", "TRADITION"),
          innate("crystal", {
            traditionChoice: "tradition",
            choiceIds: ["cantrip"],
          }),
          choose("cantrip", "SPELL", {
            spell: { cantrip: true, traditionChoice: "tradition" },
          }),
          passive("retune", {
            modifySpellcasting: {
              match: ancestryFeats("roller"),
              traditionChoice: "tradition",
            },
          }),
        ]),
        ancestryFeat("roller-cantrip", "roller", [
          innate("roller-cantrip", {
            traditionId: EMBER,
            spellIds: ["spell.warmth"],
          }),
        ]),
      ],
      ancestry: "roller",
      heritage: "crystal",
      background,
      feat: "roller-cantrip",
      choices: [
        chosen(`${HERITAGE}/tradition`, [TIDE]),
        chosen(`${HERITAGE}/cantrip`, ["spell.mist"]),
      ],
    });

  it("[BUILD-052][BUILD-053] both entries are of the picked tradition, and the feat's cantrip off its list stays", () => {
    const built = b();
    expect(built.problems).toEqual([]);
    expect(unfinished(built)).toEqual([]);
    expect(entries(built)).toEqual([
      innateEntry(
        "crystal",
        TIDE,
        [fixed(HERITAGE)],
        [cantrip("mist", [picked(HERITAGE)])],
      ),
      innateEntry(
        "roller-cantrip",
        TIDE,
        [fixed(FEAT, FEAT_SLOT)],
        [cantrip("warmth", [fixed(FEAT, FEAT_SLOT)])],
      ),
    ]);
    expect(built.sheet.focusPool).toBeUndefined();
  });

  it("[BUILD-052] an ancestry feat without that ancestry's trait keeps its own tradition", () => {
    const built = b("fostered");
    expect(built.problems).toEqual([]);
    expect(unfinished(built)).toEqual([]);
    expect(entries(built).map(({ id, tradition }) => [id, tradition])).toEqual([
      ["crystal", TIDE],
      ["borrowed", EMBER],
      ["roller-cantrip", TIDE],
    ]);
  });

  it("[BUILD-056] its own cantrip comes from the list of the picked tradition", () => {
    expect(offered(b(), `${HERITAGE}/cantrip@1`)).toEqual([
      "spell.drip",
      "spell.mist",
      "spell.steam",
    ]);
  });
});

describe("an ancestry whose approach decides the tradition of its cantrip", () => {
  const FEAT = "feat.digger-cantrip";
  const EMPIRICAL = {
    term: {
      kind: "TERM_KIND_CHOICE_OPTION",
      choiceId: "approach",
      value: "empirical",
    },
  };
  const retune = (id: string, traditionId: string, when: JsonObject) => ({
    ...passive(id, {
      modifySpellcasting: {
        match: { entryIds: ["digger-cantrip"] },
        traditionId,
      },
    }),
    when,
  });
  const entities = [
    ...ancestry("digger", [
      passive("approach", {
        choiceSet: {
          id: "approach",
          count: { constant: 1 },
          optionList: {
            options: [
              { id: "empirical", label: "Empirical" },
              { id: "rational", label: "Rational" },
            ],
          },
        },
      }),
      retune("empirical", TIDE, EMPIRICAL),
      retune("otherwise", EMBER, { not: EMPIRICAL }),
    ]),
    heritage("dabbler", "digger", [grantFixed("cantrip", FEAT)]),
    ancestryFeat(
      "digger-cantrip",
      "digger",
      [
        innate("digger-cantrip", { choiceIds: ["cantrip"] }),
        explicitChoice("cantrip", ["spell.spark", "spell.drip", "spell.steam"]),
      ],
      { repeatable: true },
    ),
    ...KNACK,
  ];

  it("[BUILD-052] one tradition for the empirical approach, on the feat that a heritage grants", () => {
    const b = play({
      entities,
      ancestry: "digger",
      heritage: "dabbler",
      choices: [
        chosen("ancestry.digger/approach", [{ option: "empirical" }]),
        chosen(`${FEAT}/cantrip`, ["spell.steam"]),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      innateEntry(
        "digger-cantrip",
        TIDE,
        [fixed(FEAT)],
        [cantrip("steam", [picked(FEAT)])],
      ),
    ]);
  });

  it("[BUILD-052][BUILD-053] the other one for any other approach, on the picked feat with a cantrip off that list", () => {
    const b = play({
      entities,
      ancestry: "digger",
      feat: "digger-cantrip",
      choices: [
        chosen("ancestry.digger/approach", [{ option: "rational" }]),
        chosen(`${FEAT}/cantrip`, ["spell.drip"], FEAT_SLOT),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      innateEntry(
        "digger-cantrip",
        EMBER,
        [fixed(FEAT, FEAT_SLOT)],
        [cantrip("drip", [picked(FEAT, FEAT_SLOT)])],
      ),
    ]);
  });

  it("[BUILD-052][BUILD-053] taken twice, the feat makes one entry of both cantrips beside the entry of another feat", () => {
    const b = play({
      entities,
      ancestry: "digger",
      heritage: "dabbler",
      background: "scholar",
      feat: "digger-cantrip",
      choices: [
        chosen("ancestry.digger/approach", [{ option: "rational" }]),
        chosen(`${FEAT}/cantrip`, ["spell.spark"]),
        chosen(`${FEAT}/cantrip`, ["spell.steam"], FEAT_SLOT),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      innateEntry(
        "digger-cantrip",
        EMBER,
        [fixed(FEAT), fixed(FEAT, FEAT_SLOT)],
        [
          cantrip("spark", [picked(FEAT)]),
          cantrip("steam", [picked(FEAT, FEAT_SLOT)]),
        ],
      ),
      KNACK_ENTRY,
    ]);
  });
});

describe("a repeatable cantrip feat that a heritage grants with its cantrip set", () => {
  const FEAT = "feat.mutant-cantrip";
  const HERITAGE = "heritage.mutant";
  const mutant = (second: string, distinct = true): Build =>
    play({
      entities: [
        ...ancestry("mutant"),
        heritage("mutant", "mutant", [
          grantFixed("cantrip", FEAT, {
            presets: [
              {
                choiceId: "cantrip",
                picks: { picks: [{ entityId: "spell.spark" }] },
              },
            ],
          }),
          passive("no-hands", {
            grantSpells: {
              entry: { entryId: "mutant-cantrip" },
              spells: [{ spellId: "spell.spark", removeTraits: ["fixture"] }],
            },
          }),
        ]),
        ancestryFeat(
          "mutant-cantrip",
          "mutant",
          [
            innate("mutant-cantrip", {
              traditionId: EMBER,
              choiceIds: ["cantrip"],
            }),
            explicitChoice(
              "cantrip",
              ["spell.spark", "spell.cinder", "spell.warmth"],
              distinct,
            ),
          ],
          { repeatable: true },
        ),
      ],
      ancestry: "mutant",
      heritage: "mutant",
      feat: "mutant-cantrip",
      choices: [chosen(`${FEAT}/cantrip`, [`spell.${second}`], FEAT_SLOT)],
    });
  /** The preset fills the heritage's instance, so the player picked nothing there. */
  const PRESET = cantrip("spark", [fixed(FEAT), fixed(HERITAGE)], {
    removedTraits: ["fixture"],
  });
  const SOURCES = [fixed(FEAT), fixed(FEAT, FEAT_SLOT)];

  it("[BUILD-052][BUILD-053] taken again with another cantrip, it adds that to the one entry", () => {
    const b = mutant("cinder");
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      innateEntry("mutant-cantrip", EMBER, SOURCES, [
        cantrip("cinder", [picked(FEAT, FEAT_SLOT)]),
        PRESET,
      ]),
    ]);
  });

  // A feat that asks for distinct picks refuses this one too; without that, only the entry's own spells do.
  it.each([true, false])(
    "[BUILD-056] taken again with the set cantrip, that pick is refused and the set one stays (distinct picks: %s)",
    (distinct) => {
      const b = mutant("spark", distinct);
      const key = `${FEAT_SLOT}>${FEAT}/cantrip@1`;
      expect(b.problems.map((p) => [p.kind, p.key, p.pick])).toEqual([
        ["illegal-pick", key, 0],
      ]);
      expect(unfinished(b)).toEqual([key]);
      expect(entries(b)).toEqual([
        innateEntry("mutant-cantrip", EMBER, SOURCES, [PRESET]),
      ]);
    },
  );
});

describe("a background with an innate spell", () => {
  it("[BUILD-053][BUILD-055][BUILD-056] of a tradition and a rank the player picks, once a day", () => {
    const BACKGROUND = "background.ancient";
    const b = play({
      entities: [
        ...ancestry("antler"),
        entity(BACKGROUND, {
          background: {},
          effects: [
            choose("tradition", "TRADITION"),
            innate("ancient", {
              traditionChoice: "tradition",
              slots: [slot(2, 1)],
              choiceIds: ["spell"],
              recharge: "RECHARGE_DAILY",
            }),
            choose("spell", "SPELL", {
              maxLevel: { constant: 2 },
              spell: {
                cantrip: false,
                traditionChoice: "tradition",
                pickRank: true,
              },
            }),
          ],
        }),
      ],
      ancestry: "antler",
      background: "ancient",
      choices: [
        chosen(`${BACKGROUND}/tradition`, [EMBER]),
        chosen(`${BACKGROUND}/spell`, [{ spell: "spell.flare", rank: 2 }]),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([
      innateEntry(
        "ancient",
        EMBER,
        [fixed(BACKGROUND)],
        [line("flare", [picked(BACKGROUND)], { rank: 2 })],
        [{ rank: 2, count: 1, unverified: false }],
      ),
    ]);
    expect(offered(b, `${BACKGROUND}/spell@1`)).toEqual([
      { spell: "spell.beacon", rank: 2 },
      { spell: "spell.flare", rank: 1 },
      { spell: "spell.flare", rank: 2 },
      { spell: "spell.scald", rank: 1 },
      { spell: "spell.scald", rank: 2 },
      { spell: "spell.smolder", rank: 1 },
      { spell: "spell.smolder", rank: 2 },
    ]);
  });

  it("[BUILD-053][BUILD-055] far above the character's level, castable from its own slot", () => {
    const b = play({
      entities: [...ancestry("antler"), DRIFT_PRIEST, RELAY],
      ancestry: "antler",
      background: "drift-priest",
    });
    expect(b.problems).toEqual([]);
    expect(unfinished(b)).toEqual([]);
    expect(entries(b)).toEqual([DRIFT_ENTRY]);
    expect(b.sheet.focusPool).toBeUndefined();
  });
});

describe("a cantrip that has a trait or is on a tradition's list", () => {
  const FEAT = "feat.spore-mind";
  const b = () =>
    play({
      entities: [
        ...ancestry("colony"),
        entity("trait.spore"),
        entity("spell.mould", {
          spell: { rank: 1, cantrip: true, traditions: [EMBER] },
          traits: [{ name: "spore" }],
        }),
        entity("spell.rot", {
          spell: { rank: 1, cantrip: false, traditions: [EMBER] },
          traits: [{ name: "spore" }],
        }),
        ancestryFeat("spore-mind", "colony", [
          innate("spore-mind", { traditionId: TIDE, choiceIds: ["cantrip"] }),
          choose("cantrip", "SPELL", {
            spell: { cantrip: true },
            anyOf: [{ traits: ["spore"] }, { traditionId: TIDE }],
          }),
        ]),
      ],
      ancestry: "colony",
      feat: "spore-mind",
      choices: [chosen(`${FEAT}/cantrip`, ["spell.mould"], FEAT_SLOT)],
    });

  it("[BUILD-052][BUILD-053] picked for its trait, it is a spell of the entry's tradition", () => {
    const built = b();
    expect(built.problems).toEqual([]);
    expect(unfinished(built)).toEqual([]);
    expect(entries(built)).toEqual([
      innateEntry(
        "spore-mind",
        TIDE,
        [fixed(FEAT, FEAT_SLOT)],
        [cantrip("mould", [picked(FEAT, FEAT_SLOT)])],
      ),
    ]);
  });

  it("[BUILD-016][BUILD-056] the choice offers cantrips that fit either", () => {
    expect(offered(b(), `${FEAT_SLOT}>${FEAT}/cantrip@1`)).toEqual([
      "spell.drip",
      "spell.mist",
      "spell.mould",
      "spell.steam",
    ]);
  });
});
