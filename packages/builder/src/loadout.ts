// What the character has on and in hand, for the effects that read it (BUILD-036).
import { create, isFieldSet } from "@bufbuild/protobuf";
import {
  type ArmorCategory,
  type Trait,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { ItemBodySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import { SlotKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import { type HandPart, handsAt } from "./body.ts";
import type { AttackView, ItemView } from "./match.ts";
import type { Address } from "./owned.ts";
import { type PlacedItem, wornArmor } from "./place.ts";
import { itemOf, picksAt } from "./predicate.ts";
import type { Owner, State } from "./state.ts";

/** An owned item and how a match sees it, by its printed statistics. */
export interface LoadoutEntry {
  readonly item: PlacedItem;
  readonly view: ItemView;
}

export interface Loadout {
  readonly items: readonly PlacedItem[];
  /** The total: the file's `hands`, else the sum of the parts. */
  readonly hands: number;
  /** The graph's and those of the placed items, in application order. */
  readonly handParts: readonly HandPart[];
  /** The number follows from a part that is unverified (BUILD-026). */
  readonly handsUnverified: boolean;
  readonly freeHands: number;
  /** `handsUnverified`, or an unverified item takes some of the hands. */
  readonly freeHandsUnverified: boolean;
  /** The armor that counts for AC. */
  readonly armor?: PlacedItem;
  /** The armor's category after every change, unset while items' statistics are worked out (BUILD-036). */
  readonly armorCategory?: ArmorCategory;
  /** Every item that is the character's own and has statistics, by address. */
  readonly entries: ReadonlyMap<Address, LoadoutEntry>;
  /** The loadout whose armor and entries leave out the items that stand unverified, when there are any. */
  readonly verified?: Loadout;
  /** The loadout that decides conditions instead of this one: a condition marks nothing (BUILD-026). */
  readonly judged?: Loadout;
}

/** What a predicate or an expression reads beyond the build: none of it is there for a prerequisite (RULING-060). */
export interface EvalContext {
  readonly loadout?: Loadout;
  readonly attack?: AttackView;
  /** The attack's number of weapon damage dice. */
  readonly weaponDice?: number;
}

/**
 * The loadout of `items`, whose hands are `fileHands` when the file gives them, else the sum of `parts`: those of
 * `handsAt(state)`, then those of the placement. `state` has the picks of the choices that configure a weapon, and
 * `isUnverified` says which items are.
 */
export function loadoutOf(
  items: readonly PlacedItem[],
  parts: readonly HandPart[],
  fileHands: number | undefined,
  state: State,
  isUnverified: (address: Address) => boolean = () => false,
): Loadout {
  const installed = new Map(
    items.map((i) => [
      i.address,
      i.slots
        .filter(({ slot }) => slot.kind !== SlotKind.STORAGE)
        .flatMap(({ occupants }) => occupants),
    ]),
  );
  const ids = new Map(items.map((i) => [i.address, i.entity?.id]));
  const entries = new Map<Address, LoadoutEntry>();
  for (const item of items) {
    if (item.notComputed || item.body === undefined) continue;
    const installedIds = (installed.get(item.address) ?? []).flatMap(
      (address) => ids.get(address) ?? [],
    );
    entries.set(item.address, { item, view: viewOf(item, installedIds) });
  }
  const handParts = parts.toSorted((a, b) => a.order - b.order);
  const hands = Math.max(0, fileHands ?? totalHands(handParts, state));
  const { armor } = wornArmor(items);
  const handsUnverified = fileHands === undefined && unverifiedHands(handParts);
  let used = 0;
  let usedUnverified = false;
  for (const item of items) {
    const n = handsUsed(item, state, entries);
    used += n;
    if (n > 0 && isUnverified(item.address)) usedUnverified = true;
  }
  const armorless: Loadout = {
    items,
    hands,
    handParts,
    handsUnverified,
    freeHands: Math.max(0, hands - used),
    freeHandsUnverified: handsUnverified || usedUnverified,
    entries,
  };
  const loadout = armor === undefined ? armorless : { ...armorless, armor };
  const sure = items.filter((i) => !isUnverified(i.address));
  if (sure.length === items.length) return loadout;
  const { armor: sureArmor } = wornArmor(sure);
  return {
    ...loadout,
    verified: {
      ...armorless,
      ...(sureArmor === undefined ? {} : { armor: sureArmor }),
      entries: new Map(
        [...entries].filter(([address]) => !isUnverified(address)),
      ),
    },
  };
}

/** The loadout as the instance at `order` reads it: with the hands from before it. */
export function loadoutBefore(
  loadout: Loadout,
  state: State,
  order: number,
): Loadout {
  const handsUnverified =
    state.fileHands === undefined &&
    unverifiedHands(
      loadout.handParts.filter((p) => p.item === undefined && p.order < order),
    );
  return withHands(loadout, {
    hands: handsAt(state, order).total,
    handsUnverified,
  });
}

/** The hands a condition reads, which `withHands` puts on a loadout. */
export type HandsRead = Pick<Loadout, "hands" | "handsUnverified" | "judged">;

/**
 * The loadout with other hands, and so every other form of it that it holds. The one that decides conditions has those
 * of the `judged` given with the hands, else the same ones.
 */
export function withHands(
  loadout: Loadout,
  { hands, handsUnverified, judged: deciding }: HandsRead,
): Loadout {
  const { verified, judged } = loadout;
  return {
    ...loadout,
    hands,
    handsUnverified,
    ...(verified && { verified: { ...verified, hands } }),
    ...(judged && { judged: { ...judged, hands: deciding?.hands ?? hands } }),
  };
}

/** Whether one of the parts that make up the total is unverified: those from the last one that sets the number on. */
export function unverifiedHands(parts: readonly HandPart[]): boolean {
  return parts
    .slice(
      Math.max(
        0,
        parts.findLastIndex((p) => p.set),
      ),
    )
    .some((p) => p.unverified);
}

/** The sum of the parts from the last one that sets the number on, with the hands of a character without ancestry. */
function totalHands(parts: readonly HandPart[], state: State): number {
  const from = parts.findLastIndex((p) => p.set);
  const bare = handsAt({ ...state, hands: [] });
  return parts
    .slice(Math.max(0, from))
    .reduce(
      (sum, p) => sum + p.value,
      from === -1 && bare.parts.length === 0 ? bare.total : 0,
    );
}

/** Traits that leave the hand free, and those that do on a shield. */
const FREE_HAND = "free-hand";
const SHIELD_FREE = ["compact", "retractable"];

/**
 * The hands the item takes.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Hands
 * Rules: Starfinder Player Core › Equipment › Tech Gear › Hands
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Rules: Starfinder Player Core › Equipment › Shields › Attacking with a Shield › Shield Traits
 * Modelling choice: a mounted weapon that is out takes the hands its slot says, whatever it prints (RULING-043).
 * Modelling choice: an item without statistics, such as a custom one, takes one hand while it is held or wielded.
 */
function handsUsed(
  item: PlacedItem,
  state: State,
  entries: Loadout["entries"],
): number {
  const { body, effectiveState, hostSlot } = item;
  if (!item.placed) return 0;
  if (effectiveState !== "wielded" && effectiveState !== "held") return 0;
  const has = (names: readonly string[]): boolean =>
    [
      ...item.traits,
      ...(hostSlot?.occupantTraits ?? []),
      ...configTraits(item, state, entries),
    ].some((t) => names.includes(t.name));
  if (
    body?.weapon?.category === WeaponCategory.UNARMED ||
    has([FREE_HAND]) ||
    (body?.shield !== undefined && has(SHIELD_FREE))
  )
    return 0;
  if (item.host !== undefined) return hostSlot?.wieldHands ?? 0;
  if (body === undefined) return 1;
  if (effectiveState === "wielded") return body.hands;
  return isFieldSet(body, ItemBodySchema.field.hands) && body.hands === 0
    ? 0
    : 1;
}

/** The base item as a match sees it. */
export function viewOf(
  item: PlacedItem,
  installedIds: readonly string[],
): ItemView {
  const body = item.body ?? create(ItemBodySchema);
  return {
    address: item.address,
    itemId: item.entity?.id ?? "",
    ...(body.baseItemId === "" ? {} : { baseItemId: body.baseItemId }),
    body,
    traits: item.traits,
    level: body.level,
    ...(item.grade === undefined ? {} : { grade: item.grade }),
    installedIds,
  };
}

/** The traits of the options picked in the choice of `owner`, whose effects are `effects`. */
export function optionTraits(
  choiceId: string,
  owner: Owner,
  effects: readonly Effect[],
  state: State,
): readonly Trait[] {
  if (choiceId === "") return [];
  const picked = new Set(
    picksAt(state, owner, choiceId).flatMap((p) =>
      typeof p === "object" && "option" in p ? [p.option] : [],
    ),
  );
  return effects.flatMap(({ kind }) =>
    kind.case === "choiceSet" &&
    kind.value.id === choiceId &&
    kind.value.options.case === "optionList"
      ? kind.value.options.value.options.flatMap((o) =>
          picked.has(o.id) && o.trait !== undefined ? [o.trait] : [],
        )
      : [],
  );
}

/** The traits picked where the weapon was granted. */
export function configTraits(
  item: PlacedItem,
  state: State,
  entries: Loadout["entries"],
): readonly Trait[] {
  const { grantor, weaponConfig } = item;
  if (grantor === undefined || weaponConfig === undefined) return [];
  const effects =
    itemOf(grantor, state, entries)?.item.effects ??
    state.entities.get(grantor.entityId)?.effects ??
    [];
  return optionTraits(weaponConfig.traitsChoice, grantor, effects, state);
}
