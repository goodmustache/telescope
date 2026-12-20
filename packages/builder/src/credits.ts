/** The character's budget and what the owned items cost (BUILD-039). */

import { isFieldSet } from "@bufbuild/protobuf";
import {
  type ItemGrade,
  ItemGradeSchema,
  type Price,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { ItemCharge } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { ItemVariantSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import type { Gear } from "./gear.ts";
import { type Address, listedView } from "./owned.ts";
import { computeStat, type ModifierSource } from "./pipeline.ts";
import type { PlacedItem } from "./place.ts";
import { progressionOf, show } from "./slots.ts";
import { instanceOrder, type State } from "./state.ts";
import type { BuildProblem, CheckedPart, Wealth } from "./types.ts";

/**
 * The budget, what is spent and the problems of both.
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 8: Buy Equipment
 * Rules: Starfinder Player Core › Equipment › Universal Polymer Base (UPB)
 * Modelling choice: UPBs are listed beside the credits, since nothing says which of the two pays for an item.
 */
export function wealth(gear: Gear): {
  value: Wealth;
  problems: readonly BuildProblem[];
} {
  const { items } = gear.loadout;
  const { file, state } = gear;
  const context: Context = {
    state,
    byAddress: new Map(items.map((i) => [i.address, i])),
    asked: new Map([
      ...file.grantedGear.map((g) => [g.of, g.grade] as const),
      ...file.inventory.map((e) => [e.id, e.grade] as const),
    ]),
    first: firstInstances(items, state),
  };
  const problems: BuildProblem[] = [];
  const lines: Wealth["lines"][number][] = [];
  let spent = 0;
  let upb = 0;
  for (const item of items) {
    const cost = costOf(item, context);
    upb +=
      unitCost(cost.price?.upb ?? 0, item) * copiesOf(item, context.byAddress);
    if (cost.notForSale)
      problems.push({
        kind: "not-for-sale",
        severity: "warning",
        item: item.address,
        message: `${show(item.address)} has no price it can be bought for.`,
      });
    if (cost.credits === 0) continue;
    spent += cost.credits;
    lines.push({
      item: item.address,
      credits: cost.credits,
      unverified: gear.unverifiedItems.has(item.address),
    });
  }

  const { parts: budgetParts, known } = budgetOf(gear);
  const budget = budgetParts.reduce((sum, p) => sum + p.value, 0);
  if (known && spent > budget)
    problems.push({
      kind: "over-budget",
      severity: "warning",
      message: `The gear costs ${spent} credits, ${spent - budget} more than the budget of ${budget}.`,
    });
  return {
    value: {
      budget,
      spent,
      left: budget - spent,
      upb,
      unverified: [...budgetParts, ...lines].some((l) => l.unverified),
      budgetParts,
      lines,
    },
    problems,
  };
}

/** The parts of the budget, and whether the data gives a starting wealth at all. */
function budgetOf(gear: Gear): { parts: CheckedPart[]; known: boolean } {
  const { state, sources } = gear;
  const doubted = new Set([
    ...sources
      .filter((s) => s.truth !== false && s.unverified)
      .map((s) => s.source),
    ...gear.unverified,
  ]);
  const progression = progressionOf(state);
  const start =
    progression?.body.case === "progression"
      ? progression.body.value.startingWealth
      : undefined;
  const reaching = (some: readonly ModifierSource[]) =>
    computeStat(
      "starting-wealth",
      [],
      some,
      state,
      (s) => s.target === SelectorTarget.STARTING_WEALTH,
      [],
      doubted,
    );
  // One source at a time says which line is unverified; all of them together say which lines apply.
  const singles = sources
    .map((s) => reaching([s]))
    .filter((s) => s.modifiers.length > 0);
  return {
    known: start !== undefined,
    parts: [
      ...(progression === undefined || start === undefined
        ? []
        : [
            {
              label: "starting wealth",
              value: start.credits,
              source: progression.id,
              unverified: doubted.has(progression.id),
            },
          ]),
      ...reaching(sources).modifiers.flatMap(({ value, source, status }, i) =>
        status === "applied"
          ? [
              {
                label: state.entities.get(source)?.name ?? source,
                value,
                source,
                unverified: singles[i]?.unverified ?? false,
              },
            ]
          : [],
      ),
      ...gear.file.credits.map(({ amount, note }) => ({
        label: note,
        value: amount,
        unverified: false,
      })),
    ],
  };
}

interface Context {
  readonly state: State;
  readonly byAddress: ReadonlyMap<Address, PlacedItem>;
  /** The grade the file names for the item at an address. */
  readonly asked: ReadonlyMap<Address, string | undefined>;
  /** The order of the first instance of each entity that gives an item free the first time only. */
  readonly first: ReadonlyMap<string, number>;
}

interface Cost {
  readonly credits: number;
  /** The price of one at the grade that is paid for. */
  readonly price: Price | undefined;
  /** It is paid for and can't be bought. */
  readonly notForSale: boolean;
}

/**
 * What the character pays for the item.
 *
 * Rules: Starfinder Player Core › Equipment › Price
 * Modelling choice: what a grant gives is free unless the rule charges for it, and replacing it costs what the new
 * item costs more (RULING-056).
 */
function costOf(item: PlacedItem, context: Context): Cost {
  const { custom, entity, original } = item;
  const copies = copiesOf(item, context.byAddress);
  if (custom !== undefined)
    return {
      credits:
        item.acquired === "found"
          ? 0
          : unitCost(custom.price ?? 0, item) * copies,
      price: undefined,
      notForSale: false,
    };
  const grade = paidGrade(item, context);
  const now = entity === undefined ? undefined : listing(entity, grade);
  const price = now?.price;
  const each = creditsOf(price, item);
  /** `credits` is what one costs. */
  const result = (paid: boolean, credits: number): Cost => ({
    credits: paid ? credits * copies : 0,
    price,
    notForSale: paid && price?.notForSale === true,
  });
  if (item.acquired === "found") return result(false, 0);
  if (item.origin === "inventory") return result(true, each);

  const before =
    original === undefined ? now : listing(original.entity, original.grade);
  const given = creditsOf(before?.price, item);
  const charged = isCharged(item, before?.level ?? 0, context);
  const upgraded =
    original !== undefined &&
    (original.entity.id !== entity?.id || original.grade !== grade);
  return result(
    charged || upgraded,
    (charged ? given : 0) + Math.max(0, each - given),
  );
}

/**
 * Whether the character pays for a granted item.
 *
 * Rules: Starfinder Player Core › Feats › Augmented Body
 * Modelling choice: the instance that comes first in application order is the free one, wherever the file lists it
 * (RULING-056).
 */
function isCharged(
  { charge, grantor }: PlacedItem,
  level: number,
  { first, state }: Context,
): boolean {
  if (charge !== ItemCharge.FREE_FIRST_INSTANCE || grantor === undefined)
    return false;
  return (
    level > 1 || instanceOrder(state, grantor) !== first.get(grantor.entityId)
  );
}

/** The order of the first instance of each entity that gives an item free the first time only. */
function firstInstances(
  items: readonly PlacedItem[],
  state: State,
): ReadonlyMap<string, number> {
  const wanted = new Set(
    items
      .filter((i) => i.charge === ItemCharge.FREE_FIRST_INSTANCE)
      .map((i) => i.grantor?.entityId),
  );
  const first = new Map<string, number>();
  if (wanted.size === 0) return first;
  for (const { owner, order } of state.instances?.values() ?? []) {
    const { entityId } = owner;
    if (wanted.has(entityId))
      first.set(entityId, Math.min(order, first.get(entityId) ?? order));
  }
  return first;
}

const GRADES: ReadonlyMap<string, ItemGrade> = new Map(
  ItemGradeSchema.values
    .filter((v) => v.number !== 0)
    .map((v) => [v.localName.toLowerCase(), v.number]),
);

/**
 * The grade whose price counts: the one the file gives, else the one the grant or the host gives, else the item's
 * default.
 *
 * Modelling choice: a grade an effect raises the item to was not bought, so it changes no price (RULING-056).
 */
function paidGrade(
  item: PlacedItem,
  { asked, byAddress, state }: Context,
): ItemGrade | undefined {
  const { address, entity } = item;
  const own = GRADES.get(asked.get(address) ?? "");
  if (own !== undefined) return own;
  const given =
    item.origin === "granted"
      ? state.copies?.get(address)?.grant?.grade
      : partGrade(address, byAddress);
  return (
    given || (entity === undefined ? undefined : listedView(entity)?.grade)
  );
}

/** The grade the host gives the part at the address, 0 when it gives none. */
const partGrade = (
  address: Address,
  byAddress: Context["byAddress"],
): ItemGrade | undefined =>
  hostOf(address, byAddress)?.body?.builtIn.find(
    (part) => part.id === address.slice(address.lastIndexOf("+") + 1),
  )?.grade;

/** The item the part at the address is built into. */
const hostOf = (
  address: Address,
  byAddress: Context["byAddress"],
): PlacedItem | undefined =>
  byAddress.get(address.slice(0, Math.max(0, address.lastIndexOf("+"))));

/**
 * How many of the item there are.
 *
 * Modelling choice: each of a stack has the parts built into it, so a part that is replaced, implanted or invested is
 * so in each.
 */
export function copiesOf(
  item: PlacedItem,
  byAddress: ReadonlyMap<Address, PlacedItem>,
): number {
  const host =
    item.origin === "built-in" ? hostOf(item.address, byAddress) : undefined;
  return item.quantity * (host === undefined ? 1 : copiesOf(host, byAddress));
}

/**
 * The price and level of an item at a grade.
 *
 * Rules: Starfinder Player Core › Equipment › Improving Equipment › Grades of Equipment
 */
function listing(
  { body }: Entity,
  grade: ItemGrade | undefined,
): { price: Price | undefined; level: number } | undefined {
  if (body.case !== "item") return undefined;
  const variant = body.value.variants.find((v) => v.grade === grade);
  return {
    price: variant?.price ?? body.value.price,
    level:
      variant !== undefined &&
      isFieldSet(variant, ItemVariantSchema.field.level)
        ? variant.level
        : body.value.level,
  };
}

const creditsOf = (price: Price | undefined, item: PlacedItem): number =>
  price === undefined || price.notForSale ? 0 : unitCost(price.credits, item);

const SIZE_FACTORS: Partial<Record<Size, number>> = {
  [Size.HUGE]: 4,
  [Size.GARGANTUAN]: 8,
};

/**
 * What one costs, made for its size and in its condition.
 *
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Items of Different Sizes › Differently Sized Items
 * Rules: Starfinder Player Core › Equipment › Shoddy Items
 * Modelling choice: every item made for a Huge or Gargantuan creature costs 4 or 8 times as much, also a costly one
 * of a higher level (RULING-055).
 * Modelling choice: half a credit is rounded down for each item, not for the stack. A price in UPBs changes likewise.
 */
const unitCost = (
  credits: number,
  { size, shoddy }: Pick<PlacedItem, "size" | "shoddy">,
): number =>
  Math.floor((credits * (SIZE_FACTORS[size] ?? 1)) / (shoddy ? 2 : 1));
