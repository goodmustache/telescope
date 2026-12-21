// Made-up weapons, and the Strikes of the starter character (Strength +3, Dexterity +2) trained with simple weapons.
import type { JsonObject } from "@bufbuild/protobuf";
import type { Build, Strike } from "../../src/types.ts";
import { type Play, play } from "./activate.ts";
import { PASSIVE } from "./build.ts";
import { entity } from "./index.ts";
import { traits as traitsOf } from "./match.ts";

export const FIRE = "damage-type.fire";
export const COLD = "damage-type.cold";

/** Training with the weapon category, or with what `extra` selects instead. */
export const trained = (
  category: string,
  selector: JsonObject = { key: `WEAPON_CATEGORY_${category}` },
  id = `train-${category.toLowerCase()}`,
): JsonObject => ({
  id,
  activation: PASSIVE,
  grantProficiency: {
    selector: { target: "SELECTOR_TARGET_WEAPON_PROFICIENCY", ...selector },
    rank: "PROFICIENCY_RANK_TRAINED",
  },
});

export interface Weapon {
  /** As `name` or `name:value`. */
  readonly traits?: readonly string[];
  /** Beside the weapon statistics in the item's body. */
  readonly body?: JsonObject;
  /** Beside the body in the entity. */
  readonly rest?: JsonObject;
}

/** A simple, one-handed, ranged weapon of 60 feet that deals 1d6 fire. */
export const gun = (
  name = "gun",
  weapon: JsonObject = {},
  { traits = [], body = {}, rest = {} }: Weapon = {},
): JsonObject =>
  entity(`item.${name}`, {
    item: {
      hands: 1,
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        groupId: "weapon-group.beam",
        range: 60,
        damage: { dice: 1, die: 6, damageTypeId: FIRE },
        ...weapon,
      },
      ...body,
    },
    traits: traitsOf(...traits).map(({ name: trait, value }) => ({
      name: trait,
      ...(value === "" ? {} : { value }),
    })),
    ...rest,
  });

/** The same as a melee weapon. */
export const blade = (
  name = "blade",
  weapon: JsonObject = {},
  more: Weapon = {},
): JsonObject =>
  gun(name, { groupId: "weapon-group.axe", range: 0, ...weapon }, more);

export const claw = (
  name = "claw",
  weapon: JsonObject = {},
  more: Weapon = {},
): JsonObject =>
  blade(
    name,
    {
      category: "WEAPON_CATEGORY_UNARMED",
      groupId: "weapon-group.brawling",
      ...weapon,
    },
    more,
  );

/** `modifyItem` for every weapon, or for what `items` matches. */
export const change = (
  id: string,
  body: JsonObject,
  items: JsonObject = { weapon: [{}] },
  extra: JsonObject = {},
): JsonObject => ({
  id,
  activation: PASSIVE,
  modifyItem: { items, ...body },
  ...extra,
});

/** The build of the character with training for simple weapons and unarmed attacks. */
export const armed = (
  entities: readonly JsonObject[],
  { background = [], ...how }: Play = {},
): Build =>
  play(entities, {
    ...how,
    background: [trained("SIMPLE"), trained("UNARMED"), ...background],
  });

/** A Strike as `<item> <mode?> <kind>`. */
export const nameOf = (s: Strike): string =>
  [s.item, s.modeId, s.kind].filter((p) => p !== undefined).join(" ");

/** A line as `<effect id> <value> <status>`. */
export const lines = (stat: Strike["attack"]): string[] =>
  stat.modifiers.map((m) => `${m.effectId} ${m.value} ${m.status}`);
