// Builders for builder test data: invented entities in v0.9 release bundles (made-up names and text,
// TEXT_ORIGIN_ORIGINAL), resolved with @telescope/ruleset, and character files pinned to them.
import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile, Choice } from "@telescope/character";
import {
  createCatalog,
  resolveRuleset,
  type Ruleset,
} from "@telescope/ruleset";
import { bundle, entity } from "../../../ruleset/src/testing.ts";

export { entity };

export const FIXTURE_SOURCE = "fixture";
export const FIXTURE_DATE = "2030-01-01";
export const FIXTURE_SCHEMA = "0.9.0";

/** A made-up standard progression: four free boosts, two alternate boosts, an ancestry feat at 1. */
export const progression = (extra: JsonObject = {}): JsonObject =>
  entity("progression.fixture", {
    progression: {
      level1FreeBoosts: 4,
      alternateAncestryFreeBoosts: 2,
      featSlots: [
        { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
        { level: 2, category: "FEAT_CATEGORY_CLASS" },
        { level: 2, category: "FEAT_CATEGORY_SKILL" },
        { level: 3, category: "FEAT_CATEGORY_GENERAL" },
      ],
      lineageTrait: "fixture-lineage",
      ...extra,
    },
  });

/** A made-up skill keyed to `attribute` (an `Attribute` JSON name). */
export const skill = (name: string, attribute: string): JsonObject =>
  entity(`skill.${name}`, { skill: { attribute } });

/** The entities most fixtures share: a progression, an ancestry, three skills, a Lore template and the traits they name. */
export function baseEntities(): JsonObject[] {
  return [
    progression(),
    entity("ancestry.fixture", {
      ancestry: { hp: 8, size: "SIZE_MEDIUM", featTraits: ["fixture"] },
    }),
    skill("brawn", "ATTRIBUTE_STRENGTH"),
    skill("finesse", "ATTRIBUTE_DEXTERITY"),
    skill("insight", "ATTRIBUTE_WISDOM"),
    entity("skill.lore", {
      skill: { attribute: "ATTRIBUTE_INTELLIGENCE", isLoreTemplate: true },
    }),
    entity("trait.fixture"),
    entity("trait.fixture-lineage"),
  ];
}

/** One v0.9 release bundle of `entities` (default `baseEntities()`). */
export function fixtureBundle(
  entities: readonly JsonObject[] = baseEntities(),
): JsonObject {
  return bundle({
    source: FIXTURE_SOURCE,
    date: FIXTURE_DATE,
    schemaVersion: FIXTURE_SCHEMA,
    entities: [...entities],
  });
}

/** The ruleset that pins every given bundle (default one `fixtureBundle()`). */
export function fixtureRuleset(...bundles: JsonObject[]): Ruleset {
  const catalog = createCatalog(
    bundles.length === 0 ? [fixtureBundle()] : bundles,
  );
  return resolveRuleset(
    catalog,
    catalog.releases.map((r) => r.pin),
  );
}

/** A character file pinned to `ruleset`, at level 1 unless given, with the given choices and variants. */
export function fixtureCharacter(
  ruleset: Ruleset,
  opts: {
    choices?: readonly Choice[];
    level?: number;
    variants?: readonly string[];
  } = {},
): CharacterFile {
  const pins = ruleset.selection.pins;
  return {
    id: "00000000-0000-4000-8000-000000000000",
    name: "Fixture",
    level: opts.level ?? 1,
    details: {},
    ruleset: {
      request: { pins },
      pins,
      added: [],
      variants: opts.variants ?? [],
    },
    choices: opts.choices ?? [],
    inventory: [],
    grantedGear: [],
    credits: [],
    hands: undefined,
    history: [],
  };
}
