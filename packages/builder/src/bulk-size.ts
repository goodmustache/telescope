// Bulk of gear made for, and counted by, creatures of every size (BUILD-032, BUILD-034).
import { create } from "@bufbuild/protobuf";
import {
  type Bulk,
  BulkKind,
  BulkSchema,
  Size,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { ItemState } from "@telescope/character";
import type { OwnedItem } from "./owned.ts";

/** Bulk in integer tenths, so ten light items are 1 Bulk and ½ is 5. */
export type BulkClass =
  | { readonly kind: "value"; readonly tenths: number }
  | { readonly kind: "light" }
  | { readonly kind: "negligible" };

const LIGHT: BulkClass = { kind: "light" };
const NEGLIGIBLE: BulkClass = { kind: "negligible" };
const value = (tenths: number): BulkClass => ({ kind: "value", tenths });

/** How many times the Bulk of a Medium item one made for the size has, and what its container and creature hold. */
const FACTORS: Partial<Record<Size, number>> = {
  [Size.TINY]: 0.5,
  [Size.LARGE]: 2,
  [Size.HUGE]: 4,
  [Size.GARGANTUAN]: 8,
};

/**
 * What the Bulk limits of a creature, and the capacity of a container made for one, are multiplied by.
 *
 * Rules: Starfinder Player Core › Equipment › Items and Sizes
 * Modelling choice: a container's capacity changes as the creature's limits do (RULING-046).
 */
export const limitFactor = (size: Size): number => FACTORS[size] ?? 1;

/**
 * The Bulk of an item made for a creature of `size`, from what is printed for a Medium one.
 *
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Items of Different Sizes › Differently Sized Items
 * Modelling choice: the table's steps go on for Huge and Gargantuan (RULING-044), Bulk that isn't printed is
 * negligible (RULING-047), and each item is rounded down by itself (RULING-051).
 */
export function bulkMadeFor(bulk: Bulk | undefined, size: Size): BulkClass {
  const factor = limitFactor(size);
  if (bulk?.kind === BulkKind.VALUE && bulk.value > 0) {
    const whole = Math.floor(bulk.value * factor);
    if (factor === 1) return value(Math.round(bulk.value * 10));
    return whole < 1 ? LIGHT : value(whole * 10);
  }
  if (bulk?.kind === BulkKind.LIGHT) {
    if (factor === 1) return LIGHT;
    return factor < 1 ? NEGLIGIBLE : value((factor / 2) * 10);
  }
  if (factor <= 1) return NEGLIGIBLE;
  return factor === 2 ? LIGHT : value((factor / 4) * 10);
}

/**
 * What an item of that Bulk counts as to a creature of size `creature`.
 *
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Bulk Conversions for Different Sizes › Bulk Conversions
 * Modelling choice: a light item is ½ Bulk to a Tiny creature (RULING-045).
 */
export function countedBy(bulk: BulkClass, creature: Size): BulkClass {
  const factor = limitFactor(creature);
  if (factor === 1) return bulk;
  if (factor < 1) {
    if (bulk.kind === "negligible") return LIGHT;
    return bulk.kind === "light" ? value(5) : bulk;
  }
  if (bulk.kind !== "value") return NEGLIGIBLE;
  // What is light to the creature is at most half its factor, and what is negligible at most half of that again.
  const lightest = (factor / 2) * 10;
  if (bulk.tenths > lightest) return bulk;
  return factor === 2 || bulk.tenths > lightest / 2 ? LIGHT : NEGLIGIBLE;
}

/** The tenths of a Bulk an item adds to a sum. */
export const tenthsOf = (bulk: BulkClass): number => {
  if (bulk.kind === "value") return bulk.tenths;
  return bulk.kind === "light" ? 1 : 0;
};

/** The Bulk the item's entry gives, before its size; unset counts as negligible. */
export function printedBulk(item: OwnedItem): Bulk | undefined {
  if (item.custom === undefined) return item.body?.bulk;
  const { bulk } = item.custom;
  if (bulk === undefined) return undefined;
  return bulk === "L"
    ? create(BulkSchema, { kind: BulkKind.LIGHT })
    : create(BulkSchema, { kind: BulkKind.VALUE, value: bulk });
}

/**
 * The Bulk of one such item while it is stowed, made for its size, before any `ModifyItem`.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Bulk
 * Modelling choice: armor's extra Bulk is added before the change for size (RULING-049).
 */
export function stowedBulk(item: OwnedItem): BulkClass {
  const printed = printedBulk(item);
  if (item.body?.lightWhenNotWorn === true)
    return bulkMadeFor(create(BulkSchema, { kind: BulkKind.LIGHT }), item.size);
  const extra =
    item.body?.armor === undefined ||
    printed === undefined ||
    printed.kind === BulkKind.NEGLIGIBLE
      ? undefined
      : create(BulkSchema, {
          kind: BulkKind.VALUE,
          value: printed.kind === BulkKind.LIGHT ? 1 : printed.value + 1,
        });
  return bulkMadeFor(extra ?? printed, item.size);
}

/**
 * Whether the item is a part of the body without Bulk, for a character of any size: an unarmed attack, an implanted
 * augmentation or armor that can't be removed, with negligible Bulk. A placed item's effective state decides whether
 * it is implanted.
 *
 * Modelling choice: a part of the body isn't an item the creature carries (RULING-048).
 */
export function partOfBody(
  item: OwnedItem & { readonly effectiveState?: ItemState },
): boolean {
  const { body } = item;
  if (body === undefined) return false;
  if (body.bulk !== undefined && body.bulk.kind !== BulkKind.NEGLIGIBLE)
    return false;
  const state =
    item.effectiveState ??
    item.state ??
    (item.in === "body" ? "implanted" : undefined);
  return (
    body.weapon?.category === WeaponCategory.UNARMED ||
    (body.augmentation && state === "implanted") ||
    body.armor?.exclusive === true
  );
}
