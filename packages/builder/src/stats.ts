// The statistics and their base parts (BUILD-021, BUILD-024, BUILD-025), and which stats a selector reaches
// (BUILD-022).
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Selector,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { attributeName } from "./expr.ts";
import { compareStrings } from "./keys.ts";
import type { State } from "./state.ts";
import { armorRank, keyedTrainings, type RankWith } from "./training.ts";
import type { Attribute, Part } from "./types.ts";

/** The attributes in the order the sheet lists their checks. */
export const ATTRIBUTES: readonly Attribute[] = [
  "strength",
  "dexterity",
  "constitution",
  "intelligence",
  "wisdom",
  "charisma",
];

/**
 * Each save with its attribute.
 *
 * Rules: Starfinder Player Core › Playing the Game › Checks › Defenses › Saving Throws
 */
const SAVES: readonly (readonly [string, Attribute])[] = [
  ["fortitude", "constitution"],
  ["reflex", "dexterity"],
  ["will", "wisdom"],
];

const RANKS = [
  "untrained",
  "trained",
  "expert",
  "master",
  "legendary",
] as const;

/**
 * The proficiency bonus of a trained or better `rank` (1 trained … 4 legendary) at `level`.
 *
 * Rules: Starfinder Player Core › Playing the Game › Checks › Step 1: Roll d20 › Bonuses
 */
export function proficiencyBonus(rank: number, level: number): number {
  return rank <= 0 ? untrainedBonus() : level + 2 * rank;
}

/**
 * The bonus for an untrained proficiency: the one place a later feature changes it for skill checks.
 *
 * Rules: Starfinder Player Core › Playing the Game › Checks › Step 1: Roll d20 › Bonuses
 */
export function untrainedBonus(): number {
  return 0;
}

/** The proficiency part for the training key `key`: the highest rank, from its first grant in order. */
export function proficiencyPart(state: State, key: string): Part {
  let best: { rank: number; source: string; order: number } | undefined;
  for (const t of keyedTrainings(state)) {
    if (t.selector !== key || t.rank <= 0) continue;
    if (
      best === undefined ||
      t.rank > best.rank ||
      (t.rank === best.rank && t.order < best.order)
    )
      best = t;
  }
  return rankPart(state, best ?? { rank: 0 });
}

/** The proficiency part of a rank. */
function rankPart(state: State, given: RankWith): Part {
  if (given.rank <= 0) return { label: RANKS[0], value: untrainedBonus() };
  const rank = Math.min(given.rank, RANKS.length - 1);
  return {
    label: RANKS[rank] ?? RANKS[0],
    value: proficiencyBonus(rank, state.level),
    ...(given.source === undefined ? {} : { source: given.source }),
  };
}

function attributePart(state: State, attribute: Attribute | undefined): Part {
  return attribute === undefined
    ? { label: "no attribute", value: 0 }
    : { label: attribute, value: state.attributes[attribute] };
}

const TEN: Part = { label: "base", value: 10 };

/** A stat before modifiers. `check` marks the checks a DC derives from (BUILD-022). */
export interface StatBase {
  readonly id: string;
  readonly base: readonly Part[];
  readonly check: boolean;
}

/** The stat ids grouped as the selectors reach them. */
export interface StatIndex {
  readonly saves: readonly string[];
  readonly skills: readonly string[];
  readonly lores: readonly string[];
  readonly checks: readonly string[];
  readonly loreTemplates: ReadonlySet<string>;
}

/**
 * Every stat but the speeds, in sheet order, with its base parts.
 *
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Hit Points
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Hit Points
 * Rules: Starfinder Player Core › Playing the Game › Checks › Perception
 * Rules: Starfinder Player Core › Playing the Game › Checks › Skill Checks
 * Rules: Starfinder Player Core › Skills › Skills › Lore (Int)
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Class DC
 * Rules: Starfinder Player Core › Playing the Game › Checks › Defenses › Armor Class
 * Modelling choice: an attribute check is the attribute modifier with no proficiency (RULING-018).
 * Modelling choice: without equipment, AC uses unarmored defense proficiency.
 */
export function baseStats(
  state: State,
  ancestry: Entity | undefined,
  klass: Entity | undefined,
  skills: readonly Entity[],
): { stats: StatBase[]; index: StatIndex } {
  const stats: StatBase[] = [];
  const hp: Part[] = [];
  if (ancestry?.body.case === "ancestry")
    hp.push({
      label: "ancestry",
      value: ancestry.body.value.hp,
      source: ancestry.id,
    });
  if (klass?.body.case === "class")
    hp.push({
      label: "class",
      value: klass.body.value.hpPerLevel,
      source: klass.id,
    });
  hp.push({ label: "constitution", value: state.attributes.constitution });
  stats.push({ id: "hp.max", base: hp, check: false });

  const check = (
    id: string,
    attribute: Attribute | undefined,
    key: string,
  ): StatBase => ({
    id,
    base: [attributePart(state, attribute), proficiencyPart(state, key)],
    check: true,
  });
  stats.push(check("perception", "wisdom", "perception"));
  const saves = SAVES.map(([save, attribute]) => {
    const s = check(`save.${save}`, attribute, `save.${save}`);
    stats.push(s);
    return s.id;
  });
  const skillIds = skills.map((skill) => {
    const attribute =
      skill.body.case === "skill"
        ? attributeName(skill.body.value.attribute)
        : undefined;
    stats.push(check(skill.id, attribute, skill.id));
    return skill.id;
  });

  const templates = [...state.entities.values()]
    .filter((e) => e.body.case === "skill" && e.body.value.isLoreTemplate)
    .toSorted((a, b) => compareStrings(a.id, b.id));
  const template = templates[0];
  const loreAttribute =
    (template?.body.case === "skill"
      ? attributeName(template.body.value.attribute)
      : undefined) ?? "intelligence";
  const lores = [
    ...new Set(
      keyedTrainings(state)
        .filter((t) => t.rank > 0 && t.selector.startsWith("lore."))
        .map((t) => t.selector),
    ),
  ].toSorted(compareStrings);
  for (const lore of lores) stats.push(check(lore, loreAttribute, lore));

  stats.push({
    id: "class-dc",
    base: [
      TEN,
      attributePart(state, state.keyAttribute),
      proficiencyPart(state, "class-dc"),
    ],
    check: false,
  });
  stats.push({
    id: "ac",
    base: [
      TEN,
      attributePart(state, "dexterity"),
      rankPart(state, armorRank(state, undefined)),
    ],
    check: false,
  });
  const attributeChecks = ATTRIBUTES.map((attribute) => {
    const id = `attribute-check.${attribute}`;
    stats.push({ id, base: [attributePart(state, attribute)], check: false });
    return id;
  });

  return {
    stats,
    index: {
      saves,
      skills: skillIds,
      lores,
      checks: [
        "perception",
        ...saves,
        ...skillIds,
        ...lores,
        ...attributeChecks,
      ],
      loreTemplates: new Set(templates.map((t) => t.id)),
    },
  };
}

/** The base of the DC derived from a check: the fixed 10, then the check's parts. */
export function derivedDcBase(check: readonly Part[]): Part[] {
  return [TEN, ...check];
}

/**
 * The stat ids a modifier's selector reaches; speeds are keyed by movement id. Targets with no stat at level 1
 * without equipment or spellcasting (Strikes, spells, weapon and armor proficiency) reach nothing. `speeds` are the
 * speeds with an always-on value; `ownLores` the Lore stat ids the modifier's own `allowLoreTopic` choices picked,
 * which a `SKILL` selector keyed to the Lore template reaches (sf2e-schema model.md "Selector.key").
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Class DC
 * Rules: Starfinder Player Core › Playing the Game › Checks › Defenses › Armor Class
 * Rules: Starfinder Player Core › Conditions Appendix › List of Conditions › Frightened
 * Rules: Starfinder Player Core › Playing the Game › Checks › Skill Checks › Flat Checks
 */
export function reach(
  selector: Selector | undefined,
  index: StatIndex,
  speeds: readonly string[],
  ownLores: readonly string[],
): string[] {
  if (selector === undefined) return [];
  const { key } = selector;
  switch (selector.target) {
    case SelectorTarget.SAVE:
      return index.saves.filter((id) => id === `save.${key}`);
    case SelectorTarget.SKILL:
      return index.loreTemplates.has(key)
        ? index.lores.filter((id) => ownLores.includes(id))
        : index.skills.filter((id) => id === key);
    case SelectorTarget.PERCEPTION:
      return ["perception"];
    case SelectorTarget.AC:
    case SelectorTarget.UNARMORED:
      return ["ac"];
    case SelectorTarget.CLASS_DC:
      return ["class-dc"];
    case SelectorTarget.HP_MAX:
      return ["hp.max"];
    case SelectorTarget.ALL_SAVES:
      return [...index.saves];
    case SelectorTarget.ALL_SKILLS:
      return [...index.skills, ...index.lores];
    case SelectorTarget.ALL_CHECKS:
      return [...index.checks];
    case SelectorTarget.ALL_CHECKS_AND_DCS:
      return [...index.checks, "class-dc", "ac"];
    case SelectorTarget.ATTRIBUTE_CHECK:
      return ATTRIBUTES.filter(
        (a) => key === "" || key === `ATTRIBUTE_${a.toUpperCase()}`,
      ).map((a) => `attribute-check.${a}`);
    case SelectorTarget.SPEED:
      return speeds.filter((id) => key === "" || id === key);
    default:
      return [];
  }
}
