// Invented gear for the match and training tests: item and attack views, and matches from their JSON form.
import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import {
  type ArmorCategory,
  ItemGrade,
  type Trait,
  TraitSchema,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  type ItemBody,
  ItemBodySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  type ArmorMatch,
  ArmorMatchSchema,
  type ItemMatch,
  ItemMatchSchema,
  type WeaponMatch,
  WeaponMatchSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { AttackView, ItemView, MatchContext } from "../../src/match.ts";

export const weaponMatch = (json: JsonObject = {}): WeaponMatch =>
  fromJson(WeaponMatchSchema, json);
export const armorMatch = (json: JsonObject = {}): ArmorMatch =>
  fromJson(ArmorMatchSchema, json);
export const itemMatch = (json: JsonObject = {}): ItemMatch =>
  fromJson(ItemMatchSchema, json);

/** Traits from `name` or `name:value`. */
export const traits = (...names: string[]): Trait[] =>
  names.map((n) => {
    const [name = "", value] = n.split(":");
    return fromJson(TraitSchema, {
      name,
      ...(value === undefined ? {} : { value }),
    });
  });

export const itemBody = (json: JsonObject = {}): ItemBody =>
  fromJson(ItemBodySchema, json);

export function itemView(
  body: JsonObject = {},
  over: Partial<Omit<ItemView, "body">> = {},
): ItemView {
  return {
    itemId: "item.sample",
    body: itemBody(body),
    traits: [],
    level: 1,
    grade: ItemGrade.COMMERCIAL,
    installedIds: [],
    ...over,
  };
}

/** An item without a grade. */
export const ungradedView = (): ItemView => ({
  itemId: "item.ungraded",
  body: itemBody({}),
  traits: [],
  level: 1,
  installedIds: [],
});

/** A martial, one-handed, ranged blaster of the sniper group that deals fire damage. */
export function attackView(over: Partial<AttackView> = {}): AttackView {
  return {
    item: itemView({
      hands: 1,
      weapon: { category: "WEAPON_CATEGORY_MARTIAL", range: 30 },
    }),
    category: WeaponCategory.MARTIAL,
    groupId: "weapon-group.sniper",
    damageTypeId: "damage-type.fire",
    traits: [],
    range: "ranged",
    hands: 1,
    ...over,
  };
}

/** Armor of the category, named without its enum prefix. */
export const armorView = (
  category: keyof typeof ArmorCategory,
  over: Partial<Omit<ItemView, "body">> = {},
): ItemView =>
  itemView({ armor: { category: `ARMOR_CATEGORY_${category}` } }, over);

export const CONTEXT: MatchContext = { characterLevel: 1 };
