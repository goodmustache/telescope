// What the character has on and in hand, for the effects that read it (BUILD-036).
import { create, isFieldSet } from "@bufbuild/protobuf";
import {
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
  readonly freeHands: number;
  /** The armor that counts for AC. */
  readonly armor?: PlacedItem;
  /** Every item that is the character's own and has statistics, by address. */
  readonly entries: ReadonlyMap<Address, LoadoutEntry>;
}

/** What a predicate or an expression reads beyond the build: none of it is there for a prerequisite (RULING-060). */
export interface EvalContext {
  readonly loadout?: Loadout;
  readonly attack?: AttackView;
  /** The attack's number of weapon damage dice. */
  readonly weaponDice?: number;
}

/**
 * The loadout of `items`, whose hands are `fileHands` when the file gives them, else the sum of `handParts`: those of
 * `handsAt(state)`, then those of the placement. `state` has the picks of the choices that configure a weapon.
 */
export function loadoutOf(
  items: readonly PlacedItem[],
  handParts: readonly HandPart[],
  fileHands: number | undefined,
  state: State,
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
  const hands = Math.max(0, fileHands ?? totalHands(handParts, state));
  const { armor } = wornArmor(items);
  const used = items.reduce(
    (sum, item) => sum + handsUsed(item, state, entries),
    0,
  );
  return {
    items,
    hands,
    handParts,
    freeHands: Math.max(0, hands - used),
    ...(armor === undefined ? {} : { armor }),
    entries,
  };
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
 * Modelling choice: an item the rules give no statistics takes one hand while it is in hand.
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
