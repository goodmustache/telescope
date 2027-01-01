// A bare level-1 character for the tests of armor and shields: attributes as given, trained in all armor, Speed 25.
import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile } from "@telescope/character";
import { build } from "../../src/build.ts";
import { item } from "../../src/owned.testing.ts";
import type { Build, Stat } from "../../src/types.ts";
import { statOf } from "./activate.ts";
import {
  baseEntities,
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
  skill,
} from "./index.ts";
import { entry } from "./loadout.ts";

const PASSIVE = "ACTIVATION_PASSIVE";

export interface Wearer {
  /** The attribute modifiers that aren't 0, from −1 to 4. */
  readonly attributes?: Readonly<Record<string, number>>;
  /** More effects of the ancestry. */
  readonly effects?: readonly JsonObject[];
  readonly inventory?: CharacterFile["inventory"];
  readonly grantedGear?: CharacterFile["grantedGear"];
  /** Picks of the open general feat slot. */
  readonly feats?: readonly string[];
}

const train = (id: string, category: string): JsonObject => ({
  id,
  activation: PASSIVE,
  grantProficiency: {
    selector: {
      target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
      armor: { categories: [`ARMOR_CATEGORY_${category}`] },
    },
    rank: "PROFICIENCY_RANK_TRAINED",
  },
});

const TRAITS = [
  "bulwark",
  "compact",
  "flexible",
  "hefty",
  "noisy",
  "ponderous",
  "retractable",
];

/** The entities that boost, each to a different attribute at most once: the first has the flaws. */
const BOOSTERS = ["ancestry", "heritage", "background", "class"] as const;
const boosts = (
  attributes: Readonly<Record<string, number>>,
  booster: number,
): JsonObject => {
  const named = (wanted: (value: number) => boolean): string[] =>
    Object.entries(attributes)
      .filter(([, value]) => wanted(value))
      .map(([name]) => `ATTRIBUTE_${name.toUpperCase()}`);
  return {
    id: "boost",
    activation: PASSIVE,
    attributeBoosts: {
      fixed: named((value) => value > booster),
      flaws: booster === 0 ? named((value) => value < 0) : [],
    },
  };
};

export const speed = (id: string, feet: number): JsonObject => ({
  id,
  activation: PASSIVE,
  setSpeed: { movementId: `movement.${id}`, value: { constant: feet } },
});

/** The file and ruleset of the character that wears or holds what `how` says. */
export function wearer(entities: readonly JsonObject[], how: Wearer = {}) {
  const attributes = how.attributes ?? {};
  const ruleset = fixtureRuleset(
    fixtureBundle([
      ...baseEntities().filter(
        ({ id }) => id !== "ancestry.fixture" && id !== "progression.fixture",
      ),
      entity("progression.fixture", {
        progression: {
          featSlots: [{ level: 1, category: "FEAT_CATEGORY_GENERAL" }],
        },
      }),
      entity("ancestry.fixture", {
        ancestry: { hp: 8, size: "SIZE_MEDIUM" },
        effects: [
          boosts(attributes, 0),
          ...["UNARMORED", "LIGHT", "MEDIUM", "HEAVY"].map((c) =>
            train(`train-${c.toLowerCase()}`, c),
          ),
          speed("land", 25),
          ...(how.effects ?? []),
        ],
      }),
      ...TRAITS.map((name) => entity(`trait.${name}`)),
      entity("movement.land", { movement: {} }),
      entity("movement.fly", { movement: {} }),
      skill("athletics", "ATTRIBUTE_STRENGTH"),
      skill("acrobatics", "ATTRIBUTE_DEXTERITY"),
      skill("stealth", "ATTRIBUTE_DEXTERITY"),
      entity("heritage.fixture", {
        heritage: { ancestryId: "ancestry.fixture" },
        effects: [boosts(attributes, 1)],
      }),
      entity("background.fixture", {
        background: {},
        effects: [boosts(attributes, 2)],
      }),
      entity("class.fixture", {
        class: {},
        effects: [boosts(attributes, 3)],
      }),
      ...entities,
    ]),
  );
  const file: CharacterFile = {
    ...fixtureCharacter(ruleset, {
      choices: [
        ...BOOSTERS.map((kind) => ({
          slot: `character/${kind}`,
          level: 1,
          picks: [`${kind}.fixture`],
        })),
        ...(how.feats === undefined
          ? []
          : [
              {
                slot: "character/general-feat-1",
                level: 1,
                picks: [...how.feats],
              },
            ]),
      ],
    }),
    inventory: how.inventory ?? [],
    grantedGear: how.grantedGear ?? [],
  };
  return { file, ruleset };
}

export const wear = (entities: readonly JsonObject[], how?: Wearer): Build => {
  const { file, ruleset } = wearer(entities, how);
  return build(file, ruleset);
};

/** `item.suit`, armor of `category` (an `ArmorCategory` suffix), with traits as `name` or `name value`. */
export const suit = (
  category: string,
  armor: JsonObject = {},
  traits: readonly string[] = [],
  top: JsonObject = {},
  name = "suit",
): JsonObject =>
  item(
    name,
    { armor: { category: `ARMOR_CATEGORY_${category}`, ...armor } },
    { traits: traits.map(trait), ...top },
  );

/** `item.board`, a shield. */
export const board = (
  shield: JsonObject,
  traits: readonly string[] = [],
  body: JsonObject = {},
  top: JsonObject = {},
): JsonObject =>
  item("board", { shield, ...body }, { traits: traits.map(trait), ...top });

function trait(text: string): JsonObject {
  const [name = "", value] = text.split(" ");
  return value === undefined ? { name } : { name, value };
}

export const WORN = { state: "worn" } as const;
/** One of each named item, worn. */
export const worn = (...names: string[]): Pick<Wearer, "inventory"> => ({
  inventory: names.map((n) => entry(`${n}-1`, WORN)),
});

/** A change of the items `items` matches. */
export const alter = (
  id: string,
  fields: JsonObject,
  items: JsonObject = { armor: [{}] },
  extra: JsonObject = {},
): JsonObject => ({
  id,
  activation: PASSIVE,
  modifyItem: { items, ...fields },
  ...extra,
});

export const strength = (
  id: string,
  armorStrength: JsonObject,
  extra: JsonObject = {},
): JsonObject => ({ id, activation: PASSIVE, armorStrength, ...extra });

const signed = (n: number): string => (n < 0 ? `${n}` : `+${n}`);
/** The lines of armor's and shields' own statistics, as `<value> <type> <source>/<effect id>`, marked `?` or `!`. */
export const ownLines = (s: Stat): string[] =>
  s.modifiers
    .filter((m) => m.effectId.startsWith("item:"))
    .map(
      (m) =>
        `${signed(m.value)} ${m.bonusType} ${m.source}/${m.effectId}${{ applied: "", situational: "?", suppressed: "!" }[m.status]}`,
    );
export const own = (b: Build, id: string): string[] => ownLines(statOf(b, id));
export const speedOf = (b: Build, id = "movement.land") => {
  const s = b.sheet.speeds.get(id);
  if (s === undefined) throw new Error(`no speed ${id}`);
  return s;
};
/** The initiative notes of Perception, which every check for initiative has. */
export const initiative = (b: Build): string[] =>
  statOf(b, "perception").notes.filter((n) => n.startsWith("Initiative: "));

/** A made-up armor group, `armor-group.<name>`. */
export const armorGroup = (name: string): JsonObject =>
  entity(`armor-group.${name}`, { armorGroup: {} });

/** The `armor` fields of a `suit` in the group `armor-group.<name>`. */
export const inArmorGroup = (name: string): JsonObject => ({
  groupId: `armor-group.${name}`,
});
